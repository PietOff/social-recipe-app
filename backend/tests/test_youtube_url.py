import os
import unittest
from unittest import mock

import main


class YouTubeLinks(unittest.TestCase):
    def test_a_robot_check_keeps_the_original_link(self):
        with mock.patch.object(main, "resolve_redirects", return_value="https://www.google.com/sorry/index"):
            for url in ("https://www.youtube.com/watch?v=WFVO5uUlPhU", "https://youtu.be/WFVO5uUlPhU",
                        "https://m.youtube.com/watch?v=WFVO5uUlPhU"):
                self.assertEqual(main.assert_supported_url(url), url)

    def test_shorts_still_resolve_to_the_page_that_works(self):
        mobile = "https://m.youtube.com/shorts/ZfIlyBFB_Ns"
        with mock.patch.object(main, "resolve_redirects", return_value=mobile):
            self.assertEqual(main.assert_supported_url("https://www.youtube.com/shorts/ZfIlyBFB_Ns"), mobile)

    def test_other_links_are_still_checked_after_redirects(self):
        with mock.patch.object(main, "resolve_redirects", return_value="https://evil.example/x"):
            for url in ("https://vm.tiktok.com/abc/", "https://notyoutube.com/watch?v=WFVO5uUlPhU"):
                with self.assertRaises(main.HTTPException):
                    main.assert_supported_url(url)


class WatchedByGemini(unittest.TestCase):
    URL = "https://m.youtube.com/watch?v=WFVO5uUlPhU"
    EMPTY = {"title": "", "desc": "", "thumbnail": "", "subtitles": ""}

    def watch(self, first, second=None):
        client = mock.Mock()
        client.interactions.create.side_effect = [first] if isinstance(first, Exception) else None
        client.interactions.create.return_value = mock.Mock(output_text=first)
        client.models.generate_content.return_value = mock.Mock(text=second)
        with mock.patch.dict(os.environ, {"GEMINI_API_KEY": "t"}), \
                mock.patch.object(main.genai, "Client", return_value=client):
            return main.youtube_recipe_via_gemini(self.URL), client

    def test_sends_the_plain_video_link(self):
        text, client = self.watch("Pasta: 250 g pasta")
        self.assertEqual(text, "Pasta: 250 g pasta")
        self.assertIn({"type": "video", "uri": "https://www.youtube.com/watch?v=WFVO5uUlPhU"},
                      client.interactions.create.call_args.kwargs["input"])
        client.models.generate_content.assert_not_called()

    def test_tries_the_other_route_when_the_first_fails(self):
        self.assertEqual(self.watch(RuntimeError("400"), "250 g pasta")[0], "250 g pasta")

    def test_no_recipe_in_the_video(self):
        self.assertEqual(self.watch("NO RECIPE")[0], "")

    def test_says_so_when_nothing_works(self):
        with mock.patch.object(main, "youtube_page_extract", return_value=self.EMPTY), \
                mock.patch.object(main, "resolve_redirects", side_effect=lambda u: u), \
                mock.patch.object(main, "youtube_recipe_via_gemini", return_value=""):
            with self.assertRaises(main.HTTPException) as caught:
                main.get_video_data(self.URL)
        self.assertEqual(caught.exception.status_code, 503)

    def test_is_used_when_youtube_shows_a_robot_check(self):
        with mock.patch.object(main, "youtube_page_extract", return_value=self.EMPTY), \
                mock.patch.object(main, "resolve_redirects", side_effect=lambda u: u), \
                mock.patch.object(main, "youtube_recipe_via_gemini", return_value="250 g pasta"):
            text, thumb, _ = main.get_video_data(self.URL)
        self.assertIn("250 g pasta", text)
        self.assertEqual(thumb, "https://i.ytimg.com/vi/WFVO5uUlPhU/hqdefault.jpg")

    def test_is_not_used_when_the_page_has_the_text(self):
        page = {**self.EMPTY, "title": "Pasta", "desc": "250 g pasta"}
        with mock.patch.object(main, "youtube_page_extract", return_value=page), \
                mock.patch.object(main, "resolve_redirects", side_effect=lambda u: u), \
                mock.patch.object(main, "youtube_recipe_via_gemini") as gemini:
            main.get_video_data(self.URL)
        gemini.assert_not_called()


if __name__ == "__main__":
    unittest.main()
