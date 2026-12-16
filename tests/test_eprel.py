import json
import tempfile
import unittest
from pathlib import Path

from data_quality import DataQualityError
from eprel import annotate_eprel


def device(*models, brand="Apple", **extra):
    return {"brand": brand, "model_identification": {"model_numbers": list(models)}, **extra}


def label(model="A3520", registration=2402623, grade="C", index=2.82):
    return {
        "brand": "Apple",
        "model_number": model,
        "registration_id": registration,
        "repairability_class": grade,
        "index": index,
        "evidence_url": "https://www.apple.com/de/iphone-17/specs/",
    }


class EprelTests(unittest.TestCase):
    def annotate(self, devices, *records):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "eprel.json"
            path.write_text(json.dumps({"checked_on": "2026-12-16", "records": records}), encoding="utf-8")
            return annotate_eprel(devices, path)

    def test_exact_brand_and_model_only(self):
        rows = [device("a3520", "A3521"), device("A3520", brand="Another"), device("A3520/DS"), device()]
        report = self.annotate(rows, label(), label("A3522", 2402624))
        rating = rows[0]["eprel_repairability"]
        self.assertEqual((rating["repairability_class"], rating["index"]), ("C", 2.82))
        self.assertEqual(rating["sources"][0]["source_url"], "https://eprel.ec.europa.eu/qr/2402623")
        self.assertTrue(all("eprel_repairability" not in row for row in rows[1:]))
        self.assertEqual(report["match_statuses"], {"matched": 1, "not_found": 3})
        self.assertEqual(report["unmatched_registrations"], [2402624])

    def test_inconsistent_variant_scores_are_only_available_as_evidence(self):
        row = device("A3520", "A3521")
        self.annotate([row], label(), label("A3521", 2402624, "B", 3.5))
        rating = row["eprel_repairability"]
        self.assertEqual(rating["status"], "variant_specific")
        self.assertIsNone(rating["repairability_class"])
        self.assertIsNone(rating["index"])
        self.assertEqual(len(rating["sources"]), 2)

    def test_registration_shared_by_multiple_devices_is_ambiguous(self):
        rows = [device("A3520"), device("A3520"), device("A3520", source_status="not_found")]
        report = self.annotate(rows, label())
        self.assertEqual(report["match_statuses"], {"ambiguous": 2})
        self.assertTrue(all(row["eprel_repairability"]["index"] is None for row in rows[:2]))
        self.assertNotIn("eprel_repairability", rows[2])

    def test_eu_class_thresholds_include_the_lower_bound(self):
        for grade, index in (("A", 4), ("B", 3.35), ("C", 2.55), ("D", 1.75), ("E", 1)):
            with self.subTest(grade=grade, index=index):
                row = device("A3520")
                self.annotate([row], label(grade=grade, index=index))
                self.assertEqual(row["eprel_repairability"]["repairability_class"], grade)

    def test_invalid_or_duplicate_source_does_not_modify_devices(self):
        for records in ((label(index=True),), (label(grade="G"),), (label(grade="B"),), (label(), label())):
            with self.subTest(records=records), self.assertRaises(DataQualityError):
                row = device("A3520")
                try:
                    self.annotate([row], *records)
                finally:
                    self.assertNotIn("eprel_repairability", row)
