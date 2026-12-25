import base64
import json
import os
import unittest
from unittest import mock

from fastapi.testclient import TestClient

import main

JPEG = base64.b64encode(b"\xff\xd8\xff" + b"0" * 50).decode()
RECIPE = {"title": "Oma's boterkoek", "ingredients": [{"item": "boter", "amount": "250", "unit": "g"}],
          "instructions": ["Bak."], "unclear": ["1 of 7 eieren"]}


class Scan(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(main.app)
        main._RATE_HITS.clear()
        env = mock.patch.dict(os.environ, {"GEMINI_API_KEY": "x"})
        env.start()
        self.addCleanup(env.stop)

    def post(self, images, *replies):
        with mock.patch.object(main.genai, "Client") as client:
            ask = client.return_value.models.generate_content
            ask.side_effect = [r if isinstance(r, Exception) else mock.Mock(text=json.dumps(r)) for r in replies]
            return self.client.post("/scan-recipe", json={"images": images, "language": "nl"}), ask

    def test_returns_every_recipe_and_what_was_unclear(self):
        r, ask = self.post([JPEG, JPEG], {"recipes": [RECIPE, {"title": "leeg"}]})
        body = r.json()["recipes"]
        self.assertEqual([x["title"] for x in body], ["Oma's boterkoek"])
        self.assertEqual(body[0]["unclear"], ["1 of 7 eieren"])
        self.assertEqual(body[0]["language"], "nl")
        contents = ask.call_args.kwargs["contents"]
        self.assertEqual(len(contents), 3)
        self.assertIn('"ons" = 100 g', contents[0])
        self.assertIn('{"recipes": [{', contents[0])

    def test_falls_back_when_the_first_model_is_busy(self):
        r, ask = self.post([JPEG], RuntimeError("503 high demand"), {"recipes": [RECIPE]})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(ask.call_count, 2)

    def test_refuses_what_is_not_a_photo(self):
        for images in ([], [JPEG] * 5, ["%%%"], [base64.b64encode(b"<html>").decode()]):
            self.assertEqual(self.post(images)[0].status_code, 422, images)

    def test_says_when_there_is_no_recipe(self):
        self.assertEqual(self.post([JPEG], {"recipes": []})[0].status_code, 422)


if __name__ == "__main__":
    unittest.main()
