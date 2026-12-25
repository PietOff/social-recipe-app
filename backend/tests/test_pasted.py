import unittest
from unittest import mock

from fastapi.testclient import TestClient

import main

TEXT = "Pannenkoeken voor 4 personen: 250 g bloem, 500 ml melk, 2 eieren. Meng alles en bak."
RECIPE = {"title": "Pannenkoeken", "ingredients": [{"item": "bloem"}], "instructions": ["Bak."]}


class PastedText(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(main.app)
        main._RATE_HITS.clear()

    def post(self, body, result=RECIPE):
        with mock.patch.object(main, "parse_with_llm", return_value=dict(result)) as parse:
            return self.client.post("/parse-recipe-text", json=body), parse

    def test_parses_and_keeps_the_source_without_fetching_it(self):
        with mock.patch.object(main.requests, "get", side_effect=AssertionError("fetched")):
            r, parse = self.post({"text": TEXT, "language": "nl", "source_url": "https://www.ah.nl/r/1?utm_source=x",
                                  "image_url": "https://static.ah.nl/a.jpg"})
        self.assertEqual(r.json()["source_url"], "https://www.ah.nl/r/1")
        self.assertEqual(r.json()["image_url"], "https://static.ah.nl/a.jpg")
        self.assertEqual(r.json()["language"], "nl")
        self.assertIn("250 g bloem", parse.call_args[0][0])

    def test_drops_links_that_are_not_web_links(self):
        r, _ = self.post({"text": TEXT, "source_url": "javascript:alert(1)", "image_url": "http://127.0.0.1/a"})
        self.assertIsNone(r.json()["source_url"])
        self.assertIsNone(r.json()["image_url"])

    def test_says_when_there_is_no_recipe(self):
        self.assertEqual(self.post({"text": "hoi"})[0].status_code, 422)
        self.assertEqual(self.post({"text": TEXT}, {"title": "Empty Recipe", "ingredients": [], "instructions": []})[0].status_code, 422)


if __name__ == "__main__":
    unittest.main()
