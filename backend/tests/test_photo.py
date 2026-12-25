import os
import unittest
from unittest import mock

from fastapi import HTTPException
from fastapi.testclient import TestClient

import main

BODY = {"title": "Naan", "ingredients": ["300 g bloem", "150 g yoghurt"]}


def answer(status, payload):
    return mock.Mock(status_code=status, text="", json=lambda: payload)


class RecipePhoto(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(main.app)
        main._RATE_HITS.clear()
        main.app.dependency_overrides[main.require_user] = lambda: "u"
        self.addCleanup(main.app.dependency_overrides.clear)
        env = mock.patch.dict(os.environ, {"GEMINI_API_KEY": "t"})
        env.start()
        self.addCleanup(env.stop)

    def test_returns_the_image_and_prompts_with_the_ingredients(self):
        reply = {"candidates": [{"content": {"parts": [{"text": "x"}, {"inlineData": {"mimeType": "image/png", "data": "QUJD"}}]}}]}
        with mock.patch.object(main, "_reserve_photo") as reserve, \
                mock.patch.object(main.requests, "post", return_value=answer(200, reply)) as post:
            r = self.client.post("/recipe-photo", json=BODY)
        self.assertEqual(r.json(), {"mime": "image/png", "data": "QUJD"})
        reserve.assert_called_once()
        self.assertIn("150 g yoghurt", post.call_args.kwargs["json"]["contents"][0]["parts"][0]["text"])

    def test_spends_nothing_over_the_limit_or_without_ingredients(self):
        with mock.patch.object(main.requests, "post") as post:
            with mock.patch.object(main, "_reserve_photo", side_effect=HTTPException(429, "Daily quota")):
                self.assertEqual(self.client.post("/recipe-photo", json=BODY).status_code, 429)
            self.assertEqual(self.client.post("/recipe-photo", json={"title": "x"}).status_code, 422)
            with mock.patch.object(main, "db", None):
                self.assertEqual(self.client.post("/recipe-photo", json=BODY).status_code, 503)
        post.assert_not_called()

    def test_needs_a_signed_in_user(self):
        main.app.dependency_overrides.clear()
        with mock.patch.object(main.requests, "post") as post:
            self.assertIn(self.client.post("/recipe-photo", json=BODY).status_code, (401, 403, 503))
        post.assert_not_called()

    def test_refused_image_is_502(self):
        with mock.patch.object(main, "_reserve_photo"), \
                mock.patch.object(main.requests, "post", return_value=answer(200, {"candidates": []})):
            self.assertEqual(self.client.post("/recipe-photo", json=BODY).status_code, 502)


if __name__ == "__main__":
    unittest.main()
