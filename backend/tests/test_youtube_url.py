import os
import unittest
from unittest import mock

import main


class YouTubeLinks(unittest.TestCase):
    def test_links_with_a_video_id_are_not_resolved(self):
        with mock.patch.object(main, "resolve_redirects", side_effect=AssertionError("resolved")):
            for url in ("https://www.youtube.com/watch?v=WFVO5uUlPhU", "https://youtu.be/WFVO5uUlPhU",
                        "https://m.youtube.com/watch?v=WFVO5uUlPhU", "https://www.youtube.com/shorts/ZfIlyBFB_Ns"):
                self.assertEqual(main.assert_supported_url(url), url)

    def test_other_links_are_still_checked_after_redirects(self):
        with mock.patch.object(main, "resolve_redirects", return_value="https://evil.example/x"):
            for url in ("https://vm.tiktok.com/abc/", "https://notyoutube.com/watch?v=WFVO5uUlPhU"):
                with self.assertRaises(main.HTTPException):
                    main.assert_supported_url(url)


class WatchedByGemini(unittest.TestCase):
    URL = "https://m.youtube.com/watch?v=WFVO5uUlPhU"
    EMPTY = {"title": "", "desc": "", "thumbnail": "", "subtitles": ""}

    def watch(self, text):
        client = mock.Mock()
        client.models.generate_content.return_value = mock.Mock(text=text)
        with mock.patch.dict(os.environ, {"GEMINI_API_KEY": "t"}), \
                mock.patch.object(main.genai, "Client", return_value=client):
            return main.youtube_recipe_via_gemini(self.URL), client

    def test_sends_the_plain_video_link(self):
        text, client = self.watch("Pasta: 250 g pasta")
        self.assertEqual(text, "Pasta: 250 g pasta")
        part = client.models.generate_content.call_args.kwargs["contents"].parts[0]
        self.assertEqual(part.file_data.file_uri, "https://www.youtube.com/watch?v=WFVO5uUlPhU")

    def test_no_recipe_in_the_video(self):
        self.assertEqual(self.watch("NO RECIPE")[0], "")

    def test_is_used_when_youtube_shows_a_robot_check(self):
        with mock.patch.object(main, "youtube_page_extract", return_value=self.EMPTY), \
                mock.patch.object(main, "youtube_recipe_via_gemini", return_value="250 g pasta"):
            text, thumb, _ = main.get_video_data(self.URL)
        self.assertIn("250 g pasta", text)
        self.assertEqual(thumb, "https://i.ytimg.com/vi/WFVO5uUlPhU/hqdefault.jpg")

    def test_is_not_used_when_the_page_has_the_text(self):
        page = {**self.EMPTY, "title": "Pasta", "desc": "250 g pasta"}
        with mock.patch.object(main, "youtube_page_extract", return_value=page), \
                mock.patch.object(main, "youtube_recipe_via_gemini") as gemini:
            main.get_video_data(self.URL)
        gemini.assert_not_called()


if __name__ == "__main__":
    unittest.main()
