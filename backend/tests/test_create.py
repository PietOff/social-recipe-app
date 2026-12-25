import unittest
from unittest import mock

from fastapi.testclient import TestClient

import main
import website

RECIPE = {"title": "Noodles", "ingredients": [{"item": "noodles"}], "instructions": ["Cook."], "tags": ["Dinner"]}


class CreateRecipe(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(main.app)
        main._RATE_HITS.clear()

    def post(self, body, result=RECIPE):
        with mock.patch.object(main, "generate_json", return_value=dict(result)) as ai:
            return self.client.post("/create-recipe", json=body), ai

    def test_passes_the_wish_and_what_to_leave_out(self):
        r, ai = self.post({"wish": "something warm", "moods": ["Spicy"], "avoid": "peanut", "people": 3, "not_like": ["Chili"], "language": "nl"})
        prompt = ai.call_args[0][0]
        for part in ("Invent ONE recipe", "Spicy, something warm", "Must not contain: peanut", "Servings: 3", "Chili"):
            self.assertIn(part, prompt)
        self.assertNotIn("Extract a structured recipe", prompt)
        self.assertEqual(r.json()["language"], "nl")
        self.assertIsNone(r.json()["source_url"])
        self.assertIn("AI recipe", r.json()["tags"])

    def test_says_when_the_wish_is_not_food(self):
        r, _ = self.post({"wish": "a bicycle"}, {"title": "", "ingredients": [], "instructions": []})
        self.assertEqual(r.status_code, 422)


class MembersOnly(unittest.TestCase):
    def test_paid_recipes_are_left_to_the_readers_own_browser(self):
        self.assertTrue(website._members_only({"isAccessibleForFree": "False"}))
        self.assertTrue(website._members_only({"isAccessibleForFree": False}))
        self.assertFalse(website._members_only({"isAccessibleForFree": True}))
        self.assertFalse(website._members_only({}))
        self.assertFalse(website._members_only(None))


if __name__ == "__main__":
    unittest.main()
