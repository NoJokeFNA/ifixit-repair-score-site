"""Match reviewed EU repairability labels to exact iFixit model numbers."""

import math
from collections import Counter, defaultdict
from datetime import date
from pathlib import Path
from urllib.parse import urlsplit

from data_quality import DataQualityError, read_object_snapshot

EPREL_SNAPSHOT = Path(__file__).resolve().parent.parent / "data/eprel_smartphones.json"
# Commission Delegated Regulation (EU) 2023/1669, Annex II, Table 4.
CLASS_MINIMUM_INDEX = (("A", 4.00), ("B", 3.35), ("C", 2.55), ("D", 1.75), ("E", 1.00))


def annotate_eprel(devices: list[dict], snapshot_path: Path = EPREL_SNAPSHOT) -> dict:
    snapshot = read_object_snapshot(snapshot_path)
    if not snapshot or not isinstance(snapshot.get("records"), list) or not snapshot["records"]:
        raise DataQualityError("EPREL pilot requires a nonempty reviewed snapshot")
    if any(not isinstance(record, dict) or not record.get("evidence_url") for record in snapshot["records"]):
        raise DataQualityError("EPREL pilot records require a manufacturer source")
    return match_eprel_records(devices, snapshot["records"], snapshot.get("checked_on"))


def match_eprel_records(devices: list[dict], records: list[dict], checked_on: str) -> dict:
    try:
        if date.fromisoformat(checked_on).isoformat() != checked_on:
            raise ValueError
    except (TypeError, ValueError) as error:
        raise DataQualityError("EPREL snapshot requires an ISO review date") from error

    registrations = set()
    by_model = defaultdict(list)
    for record in records:
        if not isinstance(record, dict):
            raise DataQualityError("Invalid EPREL snapshot record")
        brand, model = record.get("brand"), record.get("model_number")
        registration = record.get("registration_id")
        grade, index = record.get("repairability_class"), record.get("index")
        evidence = record.get("evidence_url")
        parsed = urlsplit(evidence) if isinstance(evidence, str) else None
        if (
            not isinstance(brand, str)
            or not brand.strip()
            or not isinstance(model, str)
            or not model.strip()
            or not model.isprintable()
            or type(registration) is not int
            or registration <= 0
            or registration in registrations
            or type(index) not in (int, float)
            or not math.isfinite(index)
            or not 1 <= index <= 5
            or grade != next(grade for grade, lower in CLASS_MINIMUM_INDEX if index >= lower)
            or (
                evidence is not None
                and (parsed is None or parsed.scheme != "https" or not parsed.hostname or parsed.username is not None)
            )
        ):
            raise DataQualityError(f"Invalid or duplicate EPREL record: {registration!r}")
        registrations.add(registration)
        by_model[brand.strip().casefold(), model].append(
            {
                "model_number": model,
                "registration_id": registration,
                "repairability_class": grade,
                "index": index,
                "source_url": f"https://eprel.ec.europa.eu/qr/{registration}",
                **({"evidence_url": evidence} if evidence else {}),
            }
        )

    statuses = Counter()
    used_registrations = set()
    candidates = []
    owners = defaultdict(set)
    for position, device in enumerate(devices):
        brand = (device.get("brand") or "").strip().casefold()
        identity = device.get("model_identification") or {}
        codes = sorted({code.strip().upper() for code in identity.get("model_numbers") or []})
        sources = (
            []
            if device.get("source_status") == "not_found"
            else [source for code in codes for source in by_model.get((brand, code), [])]
        )
        for source in sources:
            owners[source["registration_id"]].add(position)
        candidates.append(sources)

    for device, sources in zip(devices, candidates, strict=True):
        device.pop("eprel_repairability", None)
        if device.get("source_status") == "not_found":
            continue
        if not sources:
            statuses["not_found"] += 1
            continue
        ratings = {(source["repairability_class"], source["index"]) for source in sources}
        status = "matched"
        if any(len(owners[source["registration_id"]]) > 1 for source in sources):
            status = "ambiguous"
        elif len(ratings) > 1:
            status = "variant_specific"
        grade, index = next(iter(ratings)) if status == "matched" else (None, None)
        device["eprel_repairability"] = {
            "status": status,
            "repairability_class": grade,
            "index": index,
            "checked_on": checked_on,
            "sources": sorted(sources, key=lambda source: (source["model_number"], source["registration_id"])),
        }
        statuses[status] += 1
        used_registrations.update(source["registration_id"] for source in sources)

    return {
        "checked_on": checked_on,
        "reviewed_registrations": len(registrations),
        "unmatched_registrations": sorted(registrations - used_registrations),
        "match_statuses": dict(sorted(statuses.items())),
    }
