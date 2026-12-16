import os
import unittest
from datetime import UTC, datetime
from unittest.mock import Mock, patch

import requests

from data_quality import DataQualityError
from eprel_api import GROUP, EprelClient, build_snapshot

NOW = datetime(2026, 12, 16, tzinfo=UTC)


def product(number=2402623, model="A3520", **overrides):
    return {
        "eprelRegistrationNumber": str(number),
        "productGroup": GROUP,
        "deviceType": "SMARTPHONE",
        "supplierOrTrademark": "APPLE",
        "modelIdentifier": model,
        "repairabilityClass": "C",
        "repairabilityIndex": 2.82,
        "status": "PUBLISHED",
        "contactDetails": {"email": "unused@example.test"},
        **overrides,
    }


def response(payload, status=200):
    return Mock(status_code=status, **{"json.return_value": payload})


def read_catalog(client):
    return client.catalog(page_size=1, max_pages=2, page_delay=0.1)


class EprelApiTests(unittest.TestCase):
    def setUp(self):
        self.session = Mock()
        self.client = EprelClient(self.session, "fixture-secret")

    def test_check_validates_detail_and_has_an_optional_one_record_list_probe(self):
        self.session.get.side_effect = [response(product()), response({"size": 20, "hits": [product()]})]
        self.client.check_detail()
        self.client.check_catalog()
        detail, catalog = self.session.get.call_args_list
        self.assertTrue(detail.args[0].endswith("/product/2402623"))
        self.assertEqual(detail.kwargs["headers"]["X-Api-Key"], "fixture-secret")
        self.assertFalse(detail.kwargs["allow_redirects"])
        self.assertEqual(catalog.kwargs["params"], {"_page": 1, "_limit": 1})

    def test_access_failure_does_not_log_response_body_or_credentials(self):
        self.session.get.return_value = response({"message": "fixture-secret"}, 429)
        with self.assertRaisesRegex(DataQualityError, "429") as error:
            self.client.check_detail()
        self.assertNotIn("fixture-secret", str(error.exception))
        self.session.get.side_effect = requests.RequestException("fixture-secret")
        with self.assertRaises(DataQualityError) as error:
            self.client.check_detail()
        self.assertNotIn("fixture-secret", str(error.exception))

    @patch("eprel_api.time.sleep")
    def test_catalog_requires_complete_pages_and_unique_registration_numbers(self, sleep):
        first, second = product(), product(2402624, "A3521")
        self.session.get.side_effect = [
            response({"size": 2, "hits": [first]}),
            response({"size": 2, "hits": [second]}),
        ]
        self.assertEqual(read_catalog(self.client), [first, second])
        sleep.assert_called_once_with(0.1)
        for last in (
            {"size": 2, "hits": []},
            {"size": 2, "hits": [first]},
            {"size": 3, "hits": [second]},
        ):
            with self.subTest(last=last), self.assertRaises(DataQualityError):
                self.session.get.side_effect = [response({"size": 2, "hits": [first]}), response(last)]
                read_catalog(self.client)

    def test_missing_key_stops_before_network(self):
        with patch.dict(os.environ, {}, clear=True), self.assertRaises(DataQualityError):
            EprelClient(self.session, os.environ.get("EPREL_API_KEY"))
        self.session.get.assert_not_called()

    def test_snapshot_replaces_old_matches_and_keeps_only_current_public_fields(self):
        rows = [
            {
                "title": "iPhone_17",
                "brand": "Apple",
                "model_identification": {"model_numbers": ["A3520"]},
                "eprel_repairability": {"status": "obsolete"},
            }
        ]
        snapshot, quality = build_snapshot(rows, [product()], checked_at=NOW, ttl_hours=24)
        self.assertEqual(quality["match_statuses"], {"matched": 1})
        self.assertEqual(snapshot["expires_at"], "2026-12-17T00:00:00+00:00")
        self.assertEqual(snapshot["attribution"], "EPREL, European Commission")
        rating = snapshot["devices"]["iPhone_17"]
        self.assertEqual(rating["brand"], "Apple")
        self.assertEqual(rating["sources"][0]["source_url"], "https://eprel.ec.europa.eu/qr/2402623")
        self.assertNotIn("contactDetails", str(snapshot))
        updated, _ = build_snapshot(
            rows,
            [
                product(blocked=True),
                product(2402624, deviceType="SLATE_TABLET"),
                product(2402625, status="INACTIVE"),
            ],
            checked_at=NOW,
            ttl_hours=24,
        )
        self.assertEqual(updated["devices"], {})
        self.assertNotIn("eprel_repairability", rows[0])
