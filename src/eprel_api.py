"""Validate EPREL access and build a replaceable public device-rating snapshot."""

import argparse
import json
import math
import os
import time
from datetime import UTC, datetime, timedelta
from pathlib import Path
from tempfile import NamedTemporaryFile

import requests

from data_quality import DataQualityError, read_snapshot
from eprel import match_eprel_records

BASE_URL = "https://eprel.ec.europa.eu/api"
GROUP = "smartphonestablets20231669"
PROBE_REGISTRATION = 2402623


class EprelClient:
    def __init__(self, session, key):
        if not key or not key.strip():
            raise DataQualityError("Set the EPREL_API_KEY secret before contacting EPREL")
        self.session = session
        self.headers = {"Accept": "application/json", "X-Api-Key": key.strip()}

    def get(self, path, *, params=None) -> dict:
        try:
            response = self.session.get(
                f"{BASE_URL}/{path}", params=params, headers=self.headers, timeout=30, allow_redirects=False
            )
        except requests.RequestException:
            raise DataQualityError("EPREL request failed before a response was received") from None
        if response.status_code != 200:
            hint = " Check the granted access." if response.status_code in (401, 403) else ""
            if response.status_code == 429:
                hint = " Check the API limits and Retry-After before retrying."
            raise DataQualityError(f"EPREL returned HTTP {response.status_code}.{hint}")
        try:
            payload = response.json()
        except ValueError:
            raise DataQualityError("EPREL returned invalid JSON") from None
        if not isinstance(payload, dict):
            raise DataQualityError("EPREL returned an unexpected response")
        return payload

    def check_detail(self) -> None:
        row = self.get(f"product/{PROBE_REGISTRATION}")
        rating = smartphone_rating(row)
        if registration_id(row) != PROBE_REGISTRATION or rating is None:
            raise DataQualityError("The reference EPREL record could not be verified")
        match_eprel_records([], [rating], datetime.now(UTC).date().isoformat())

    def check_catalog(self) -> None:
        payload = self.get(f"products/{GROUP}", params={"_page": 1, "_limit": 1})
        size, hits = payload.get("size"), payload.get("hits")
        if type(size) is not int or size < 1 or not isinstance(hits, list) or len(hits) != 1:
            raise DataQualityError("The EPREL catalog probe returned an unexpected response")
        registration_id(hits[0])

    def catalog(self, *, page_size, page_delay, max_pages) -> list[dict]:
        """Read a complete catalog using the candidate EPREL pagination contract."""
        rows, seen, total = [], set(), None
        for page in range(1, max_pages + 1):
            if page > 1:
                time.sleep(page_delay)
            payload = self.get(f"products/{GROUP}", params={"_page": page, "_limit": page_size})
            size, hits = payload.get("size"), payload.get("hits")
            if (
                type(size) is not int
                or size < 0
                or (total is not None and size != total)
                or not isinstance(hits, list)
                or len(hits) != min(page_size, size - len(rows))
            ):
                raise DataQualityError(f"Invalid or incomplete EPREL catalog page {page}")
            total = size
            for hit in hits:
                number = registration_id(hit)
                if number in seen:
                    raise DataQualityError(f"Duplicate EPREL registration on catalog page {page}")
                seen.add(number)
                rows.append(hit)
            if len(rows) == total:
                if not rows:
                    raise DataQualityError("EPREL returned an empty product-group catalog")
                return rows
        raise DataQualityError("EPREL catalog exceeded the configured page limit")


def registration_id(row) -> int:
    value = row.get("eprelRegistrationNumber") if isinstance(row, dict) else None
    if type(value) is int and value > 0:
        return value
    if isinstance(value, str) and value.isascii() and value.isdecimal() and len(value) <= 16 and int(value) > 0:
        return int(value)
    raise DataQualityError("EPREL record is missing a valid registration number")


def smartphone_rating(row) -> dict | None:
    number = registration_id(row)
    if row.get("productGroup") not in (GROUP, None):
        raise DataQualityError("Unexpected product group in the EPREL catalog")
    device_type = row.get("deviceType")
    if device_type not in ("SMARTPHONE", "TABLET", "SLATE_TABLET"):
        raise DataQualityError("Unrecognized device type in the EPREL catalog")
    if device_type != "SMARTPHONE" or row.get("blocked") is True or row.get("status") not in (None, "PUBLISHED"):
        return None
    grade, index = row.get("repairabilityClass"), row.get("repairabilityIndex")
    if grade is None and index is None:
        return None
    model = row.get("modelIdentifier")
    return {
        "brand": row.get("supplierOrTrademark"),
        "model_number": model.strip().upper() if isinstance(model, str) else None,
        "registration_id": number,
        "repairability_class": grade,
        "index": index,
    }


def build_snapshot(devices, catalog, *, checked_at, ttl_hours):
    records = [rating for row in catalog if (rating := smartphone_rating(row)) is not None]
    quality = match_eprel_records(devices, records, checked_at.date().isoformat())
    entries = {}
    for device in devices:
        if rating := device.get("eprel_repairability"):
            title = device["title"]
            if title in entries:
                raise DataQualityError("Duplicate device title in the EPREL export")
            entries[title] = {"brand": device["brand"], **rating}
    return {
        "schema_version": 1,
        "checked_at": checked_at.isoformat(),
        "expires_at": (checked_at + timedelta(hours=ttl_hours)).isoformat(),
        "attribution": "EPREL, European Commission",
        "devices": entries,
    }, quality


def write_snapshot(target, payload) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(dir=target.parent, mode="w", encoding="utf-8", delete=False) as stream:
        temporary = Path(stream.name)
        try:
            json.dump(payload, stream, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
            stream.write("\n")
            stream.flush()
            temporary.replace(target)
        finally:
            temporary.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_subparsers(dest="mode", required=True)
    check = modes.add_parser("check", help="Check a known EPREL record with the configured key")
    check.add_argument(
        "--catalog", action="store_true", help="Also test one listing result after confirming the contract"
    )
    build = modes.add_parser("build", help="Build a snapshot after confirming the catalog API contract")
    build.add_argument("--devices", type=Path, required=True, help="Current iFixit device JSON")
    build.add_argument("--output", type=Path, required=True, help="Local staging path outside gh-pages")
    build.add_argument("--page-size", type=int, required=True)
    build.add_argument("--max-pages", type=int, required=True)
    build.add_argument("--page-delay", type=float, required=True, help="Seconds between catalog calls")
    build.add_argument("--ttl-hours", type=int, required=True, help="Maximum age of a publicly displayed snapshot")
    args = parser.parse_args()
    if args.mode == "build" and (
        min(args.page_size, args.max_pages, args.ttl_hours) <= 0
        or not math.isfinite(args.page_delay)
        or args.page_delay <= 0
        or args.devices.resolve() == args.output.resolve()
    ):
        parser.error("Use positive limits and distinct input and output files")
    try:
        with requests.Session() as session:
            client = EprelClient(session, os.environ.get("EPREL_API_KEY"))
            if args.mode == "check":
                client.check_detail()
                print("EPREL reference response verified.")
                if args.catalog:
                    client.check_catalog()
                    print("EPREL catalog returned one result with the configured key.")
                return
            devices = read_snapshot(args.devices)
            if not devices:
                raise DataQualityError("A nonempty current device dataset is required")
            checked_at = datetime.now(UTC)
            catalog = client.catalog(page_size=args.page_size, page_delay=args.page_delay, max_pages=args.max_pages)
            snapshot, quality = build_snapshot(devices, catalog, checked_at=checked_at, ttl_hours=args.ttl_hours)
            if datetime.fromisoformat(snapshot["expires_at"]) <= datetime.now(UTC):
                raise DataQualityError("EPREL snapshot expired while fetching the catalog")
            write_snapshot(args.output, snapshot)
            print("EPREL catalog registrations:", len(catalog))
            print("EPREL device counts:", quality["match_statuses"])
    except (DataQualityError, OSError, ValueError, OverflowError) as error:
        parser.exit(1, f"EPREL: {error}\n")


if __name__ == "__main__":
    main()
