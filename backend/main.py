import os
import json
import logging
import typing_extensions
from typing import Tuple, List, Optional
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import RedirectResponse
from pydantic import BaseModel
import yt_dlp
import requests
import re
from groq import Groq
from google import genai
from google.genai import types
import html
from dotenv import load_dotenv
import tempfile
from pathlib import Path
import base64
import subprocess
import time
import asyncio
from fastapi import BackgroundTasks
import firebase_admin
from firebase_admin import credentials, firestore, storage, auth as fb_auth
import uuid
from urllib.parse import quote, unquote, urlparse
import hashlib
import ipaddress
import shutil
import threading
from collections import defaultdict, deque
from fastapi import Depends, Header, Request
import website

# Load env vars
load_dotenv()

# Setup logging
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

app = FastAPI(title="Social Recipe Extractor")

# Initialize Firebase Admin
firebase_service_account = os.getenv("FIREBASE_SERVICE_ACCOUNT")
db = None
storage_bucket = None
if firebase_service_account:
    try:
        cred_dict = json.loads(firebase_service_account)
        cred = credentials.Certificate(cred_dict)
        # Optionally attach a Storage bucket so we can re-host thumbnails.
        storage_bucket_name = os.getenv("FIREBASE_STORAGE_BUCKET")
        if storage_bucket_name:
            firebase_admin.initialize_app(cred, {"storageBucket": storage_bucket_name})
        else:
            firebase_admin.initialize_app(cred)
        db = firestore.client()
        if storage_bucket_name:
            storage_bucket = storage.bucket()
            logger.info(f"Firebase Storage bucket ready: {storage_bucket_name}")
        else:
            logger.warning("FIREBASE_STORAGE_BUCKET not set; thumbnails will be stored as original (expiring) URLs.")
        logger.info("Firebase Admin initialized successfully.")
    except Exception as e:
        logger.error(f"Failed to initialize Firebase Admin: {e}")
else:
    logger.warning("FIREBASE_SERVICE_ACCOUNT environment variable not found. Background imports will fail.")


# --- URL safety (SSRF guard) ---------------------------------------------

BASE_DOMAINS = ("tiktok.com", "instagram.com", "youtube.com", "youtu.be")
MAX_VIDEO_BYTES = int(os.getenv("MAX_VIDEO_BYTES", str(120 * 1024 * 1024)))
MEDIA_CDN_MARKERS = ("tiktokcdn", "tiktokcdn-us", "fbcdn", "cdninstagram", "ytimg", "googlevideo")


def _hostname(url: str) -> str:
    try:
        return (urlparse(url).hostname or "").lower()
    except Exception:
        return ""


def _is_private_host(host: str) -> bool:
    """Blocks localhost, link-local (cloud metadata) and RFC1918 targets."""
    if not host or host in ("localhost",) or host.endswith(".local") or host.endswith(".internal"):
        return True
    try:
        return ipaddress.ip_address(host).is_private or ipaddress.ip_address(host).is_loopback \
            or ipaddress.ip_address(host).is_link_local or ipaddress.ip_address(host).is_reserved
    except ValueError:
        return False  # not a literal IP


def is_platform_url(url: str) -> bool:
    """TikTok, Instagram or YouTube, whatever the scheme. Everything else with a
    web address is treated as a recipe website."""
    host = _hostname((url or "").strip())
    host = host[4:] if host.startswith("www.") else host
    return any(host == d or host.endswith("." + d) for d in BASE_DOMAINS)


def _host_allowed(url: str) -> bool:
    if not url.lower().startswith("https://"):
        return False
    host = _hostname(url)
    if not host or _is_private_host(host):
        return False
    host = host[4:] if host.startswith("www.") else host
    return any(host == d or host.endswith("." + d) for d in BASE_DOMAINS)


def assert_supported_url(url: str) -> str:
    """Validates a caller-supplied URL before AND after redirect resolution.
    Returns the resolved canonical URL. Raises 400 for anything off-allowlist."""
    url = (url or "").strip()
    if not _host_allowed(url):
        raise HTTPException(
            status_code=400,
            detail="Unsupported URL. Paste a TikTok, Instagram or YouTube link, or a link to a recipe page.",
        )
    resolved = resolve_redirects(url)
    if not _host_allowed(resolved):
        # YouTube sends servers on to a google.com robot check for ordinary
        # videos. The link itself already names the video, so keep that. Shorts
        # do resolve, to a mobile page that has the description.
        if _hostname(url).endswith(("youtube.com", "youtu.be")) and YOUTUBE_VIDEO_ID_RE.search(url):
            return url
        raise HTTPException(status_code=400, detail="URL redirected to an unsupported destination.")
    return resolved


def is_safe_media_url(url: str) -> bool:
    """Only allow downloading media from recognised platform CDNs."""
    if not url or not url.lower().startswith("https://"):
        return False
    host = _hostname(url)
    if not host or _is_private_host(host):
        return False
    return any(marker in host for marker in MEDIA_CDN_MARKERS)


# --- Auth ------------------------------------------------------------------

def _bearer(authorization: Optional[str]) -> Optional[str]:
    if not authorization or not authorization.lower().startswith("bearer "):
        return None
    return authorization.split(" ", 1)[1].strip() or None


def require_user(authorization: Optional[str] = Header(None)) -> str:
    """Hard requirement: a valid Firebase ID token. Returns the verified uid."""
    token = _bearer(authorization)
    if not token:
        raise HTTPException(status_code=401, detail="Sign-in required.")
    if not firebase_admin._apps:
        raise HTTPException(status_code=503, detail="Auth is not configured on the server.")
    try:
        return fb_auth.verify_id_token(token)["uid"]
    except Exception as e:
        logger.warning(f"Token verification failed: {e}")
        raise HTTPException(status_code=401, detail="Invalid or expired session. Please sign in again.")


def require_account(authorization: Optional[str] = Header(None)) -> dict:
    """A signed-in user whose email address Google has confirmed: uid, email, name."""
    uid = require_user(authorization)
    claims = fb_auth.verify_id_token(_bearer(authorization))
    email = (claims.get("email") or "").strip().lower()
    if not email or not claims.get("email_verified"):
        raise HTTPException(status_code=403, detail="This needs an account with a confirmed email address.")
    return {"uid": uid, "email": email, "name": (claims.get("name") or "").strip()[:80]}


def optional_user(authorization: Optional[str] = Header(None)) -> Optional[str]:
    """Soft auth: identifies the caller when possible, but allows anonymous use."""
    token = _bearer(authorization)
    if not token or not firebase_admin._apps:
        return None
    try:
        return fb_auth.verify_id_token(token)["uid"]
    except Exception:
        return None


# --- Rate limiting ---------------------------------------------------------
# In-memory sliding window. Adequate for a single instance; swap for Redis if
# the backend is ever scaled horizontally.

_RATE_LOCK = threading.Lock()
_RATE_HITS: dict = defaultdict(deque)
RATE_LIMIT_PER_MIN = int(os.getenv("RATE_LIMIT_PER_MIN", "20"))


def client_ip(request: Request) -> str:
    """The caller's own address, not the proxy's.

    The frontend rewrites /api/* to this service, so every request arrives from
    Vercel's egress IP. Keying a rate limiter on request.client.host therefore
    put ALL users in one bucket - one person opening a large cookbook could
    throttle everyone. X-Forwarded-For's first entry is the original client;
    it is spoofable, but a per-client bucket that can be gamed is still strictly
    better than a single global one.
    """
    forwarded = request.headers.get("x-forwarded-for", "")
    if forwarded:
        first = forwarded.split(",")[0].strip()
        if first:
            return first
    return request.client.host if request.client else "unknown"


# X-Forwarded-For is attacker-controlled, so the number of distinct bucket keys
# is unbounded. Without eviction the hit maps grow forever on a long-lived
# process - a memory leak that a single client can drive. Buckets only matter
# for 60 seconds, so drop them once they empty and sweep periodically.
_MAX_BUCKETS = 50_000
_LAST_SWEEP: dict = {}


def _bucket_hit(hits_by_identity: dict, identity: str, limit: int, now: float) -> bool:
    """Records a hit in a 60s sliding window. Caller must hold _RATE_LOCK.

    Returns True when the caller is over budget. Prunes the bucket and, at most
    once a minute, every other stale bucket, so the map cannot grow without
    bound."""
    map_key = id(hits_by_identity)
    if now - _LAST_SWEEP.get(map_key, 0.0) > 60 or len(hits_by_identity) > _MAX_BUCKETS:
        _LAST_SWEEP[map_key] = now
        for key in [k for k, v in hits_by_identity.items() if not v or now - v[-1] > 60]:
            del hits_by_identity[key]

    hits = hits_by_identity[identity]
    while hits and now - hits[0] > 60:
        hits.popleft()
    if len(hits) >= limit:
        if not hits:
            del hits_by_identity[identity]
        return True
    hits.append(now)
    return False


def rate_limit(request: Request, uid: Optional[str] = Depends(optional_user)) -> None:
    """Throttles per signed-in user, falling back to client IP for anonymous callers."""
    identity = uid or client_ip(request)
    now = time.time()
    with _RATE_LOCK:
        over = _bucket_hit(_RATE_HITS, identity, RATE_LIMIT_PER_MIN, now)
    if over:
        raise HTTPException(
            status_code=429,
            detail="Too many requests. Please wait a minute and try again.",
        )


def stable_recipe_id(user_id: str, video_id: Optional[str], url: str) -> str:
    """Deterministic Firestore doc ID so re-importing can never create duplicates
    and no composite index is needed for de-duplication."""
    key = video_id or hashlib.sha1(url.encode("utf-8")).hexdigest()[:20]
    safe = re.sub(r"[^A-Za-z0-9_-]", "_", f"{user_id}_{key}")
    return safe[:200]


TIKTOK_VIDEO_ID_RE = re.compile(r"/video/(\d+)")
# watch?v=, youtu.be/, /shorts/ and /embed/ all carry the same 11-char id.
YOUTUBE_VIDEO_ID_RE = re.compile(r"(?:[?&]v=|youtu\.be/|/shorts/|/embed/)([A-Za-z0-9_-]{11})")


def video_id_from_url(url: str) -> Optional[str]:
    """Stable platform video id (TikTok numeric or YouTube 11-char), or None.

    Giving YouTube recipes a video id means the deterministic doc id keys on
    the video rather than the URL text, so youtu.be and youtube.com/watch
    forms of the same video de-duplicate. Only for platform links: a recipe
    site with "/video/123" in a path is not a TikTok video."""
    if not is_platform_url(url or ""):
        return None
    m = TIKTOK_VIDEO_ID_RE.search(url or "")
    if m:
        return m.group(1)
    m = YOUTUBE_VIDEO_ID_RE.search(url or "")
    return m.group(1) if m else None


def rehost_thumbnail(thumbnail_url: Optional[str], key: Optional[str]) -> Optional[str]:
    """Download an (expiring) source thumbnail and re-host it in Firebase Storage,
    returning a permanent download URL. Falls back to the original URL on any
    failure or if Storage isn't configured, so extraction can never break."""
    if not thumbnail_url or storage_bucket is None:
        return thumbnail_url
    if not is_safe_media_url(thumbnail_url):
        logger.warning("Refusing to re-host thumbnail from unrecognised host.")
        return thumbnail_url
    try:
        headers = {
            "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 14_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/14.0 Mobile/15E148 Safari/604.1",
            "Referer": "https://www.tiktok.com/",
        }
        resp = requests.get(thumbnail_url, headers=headers, timeout=15)
        if resp.status_code != 200 or not resp.content:
            return thumbnail_url
        content_type = resp.headers.get("Content-Type", "image/jpeg").split(";")[0].strip()
        ext = "jpg"
        if "png" in content_type:
            ext = "png"
        elif "webp" in content_type:
            ext = "webp"
        safe_key = re.sub(r"[^A-Za-z0-9_-]", "_", key or uuid.uuid4().hex)[:120]
        blob = storage_bucket.blob(f"recipe_thumbnails/{safe_key}.{ext}")
        token = str(uuid.uuid4())
        blob.metadata = {"firebaseStorageDownloadTokens": token}
        blob.upload_from_string(resp.content, content_type=content_type or "image/jpeg")
        return (
            f"https://firebasestorage.googleapis.com/v0/b/{storage_bucket.name}"
            f"/o/{quote(blob.name, safe='')}?alt=media&token={token}"
        )
    except Exception as e:
        logger.warning(f"Thumbnail re-host failed, keeping original URL: {e}")
        return thumbnail_url

# Configure CORS. Pinned to this project's own deployments - the previous
# `https://.*\.vercel\.app` regex let ANY Vercel app on the internet make
# credentialed calls to this API.
DEFAULT_ORIGIN_REGEX = (
    r"^https://social-recipe-app(-[a-z0-9-]+)?\.vercel\.app$"
    r"|^https://social-recipe-app\.web\.app$"
    r"|^http://localhost(:\d+)?$"
)
app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=os.getenv("ALLOWED_ORIGIN_REGEX", DEFAULT_ORIGIN_REGEX),
    allow_credentials=True,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)

# --- Models ---

class ExtractRequest(BaseModel):
    url: str
    # Language to write the recipe in ("en" or "nl"). Tags stay English
    # whatever this is; see parse_with_llm.
    language: str = "en"
    # NOTE: caller-supplied API keys are deliberately no longer honoured.
    # Keys come from the server environment only.

class Ingredient(typing_extensions.TypedDict):
    item: str
    amount: Optional[str]
    unit: Optional[str]
    group: Optional[str] # New field: e.g. "Sauce", "Marinade"

class Recipe(typing_extensions.TypedDict):
    title: str
    description: str
    ingredients: List[Ingredient]
    instructions: List[str]
    prep_time: Optional[str]
    cook_time: Optional[str]
    servings: Optional[str]
    image_url: Optional[str]
    tags: List[str]  # Replaces 'category', stores ["Lunch", "Sandwich", etc.]

# --- Functions ---






# Optional yt-dlp cookies (Netscape cookies.txt content via env var) to get
# past YouTube's datacenter-IP bot checks. Written once to a private temp file
# because yt-dlp only accepts a file path.
_YTDLP_COOKIE_FILE: Optional[str] = None
_ytdlp_cookies = os.getenv("YTDLP_COOKIES", "")
if _ytdlp_cookies.strip():
    try:
        _fd, _cookie_path = tempfile.mkstemp(prefix="ytdlp_cookies_", suffix=".txt")
        with os.fdopen(_fd, "w") as _f:
            _f.write(_ytdlp_cookies)
        _YTDLP_COOKIE_FILE = _cookie_path
        logger.info("yt-dlp cookie file configured from YTDLP_COOKIES.")
    except Exception as _e:
        logger.warning(f"Could not write yt-dlp cookie file: {_e}")


def _is_youtube(url: str) -> bool:
    host = _hostname(url)
    host = host[4:] if host.startswith("www.") else host
    return host in ("youtu.be", "youtube.com") or host.endswith(".youtube.com")


def _is_instagram(url: str) -> bool:
    host = _hostname(url)
    host = host[4:] if host.startswith("www.") else host
    return host == "instagram.com" or host.endswith(".instagram.com")


INSTAGRAM_POST_RE = re.compile(r"/(reel|reels|p|tv)/([A-Za-z0-9_-]+)")


def canonicalize_source_url(url: str) -> str:
    """Normalizes an Instagram post URL to a stable canonical form.

    Share links carry per-share tracking params (?igsh=...), so the same reel
    hashed by full URL produced a different recipe id for every person who
    shared it - re-imports duplicated instead of overwriting."""
    if _is_instagram(url):
        # unquote: a login redirect carries the post path percent-encoded
        # in its ?next= parameter.
        m = INSTAGRAM_POST_RE.search(unquote(url))
        if m:
            kind = "reel" if m.group(1) in ("reel", "reels") else m.group(1)
            return f"https://www.instagram.com/{kind}/{m.group(2)}/"
    return url


TIKTOK_SCOPES = ("webapp.reflow.video.detail", "webapp.video-detail")


_TIKTOK_UAS = (
    ("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) "
     "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 "
     "Mobile/15E148 Safari/604.1"),
    ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
     "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"),
)
TIKTOK_PAGE_ATTEMPTS = 3


def _tiktok_item_from_html(html_text: str) -> dict:
    """The video's itemStruct from the page's rehydration JSON, or {}."""
    m = re.search(
        r'<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>(.*?)</script>',
        html_text, re.DOTALL)
    if not m:
        return {}
    try:
        scope = json.loads(m.group(1)).get("__DEFAULT_SCOPE__", {})
    except ValueError:
        return {}
    for key in TIKTOK_SCOPES:
        item = scope.get(key, {}).get("itemInfo", {}).get("itemStruct", {}) or {}
        if item:
            return item
    return {}


def tiktok_page_extract(url: str, session=None, sleep=time.sleep) -> dict:
    """Pulls caption, thumbnail and ASR subtitles out of the TikTok page JSON.

    yt-dlp is currently blocked by TikTok ("Video not available, status code 0"),
    which meant subtitles were unreachable and only the caption was ever parsed.
    The page HTML is still served normally and embeds `subtitleInfos` - an
    auto-transcribed WebVTT of the spoken audio - so the narration can be read
    directly, with no video download and no Whisper call.

    TikTok intermittently answers a server with an empty "TikTok - Make Your
    Day" shell instead of the video page (roughly 1 in 4 requests in testing).
    The shell does set session cookies, and a follow-up request carrying them
    usually gets the real page, so this retries a few times on one session,
    alternating mobile and desktop user agents.
    """
    out = {"desc": "", "thumbnail": "", "subtitles": ""}
    sess = session or requests.Session()
    item = {}
    headers = {}
    for attempt in range(TIKTOK_PAGE_ATTEMPTS):
        headers = {
            "User-Agent": _TIKTOK_UAS[attempt % len(_TIKTOK_UAS)],
            "Accept-Language": "en-US,en;q=0.9",
        }
        try:
            html_text = sess.get(url, headers=headers, timeout=15).text
            item = _tiktok_item_from_html(html_text)
        except Exception as e:
            logger.warning(f"TikTok page fetch attempt {attempt + 1} failed: {e}")
            item = {}
        if item:
            if attempt:
                logger.info(f"TikTok page served on attempt {attempt + 1}")
            break
        if attempt + 1 < TIKTOK_PAGE_ATTEMPTS:
            logger.info(f"TikTok served an empty page (attempt {attempt + 1}); retrying")
            sleep(1.0 + attempt)
    if not item:
        logger.warning(f"TikTok page had no video data after {TIKTOK_PAGE_ATTEMPTS} attempts: {url}")
        return out

    try:
        out["desc"] = item.get("desc", "") or ""
        video = item.get("video", {}) or {}
        out["thumbnail"] = video.get("cover") or video.get("originCover") or ""

        tracks = video.get("subtitleInfos") or []
        english = [t for t in tracks
                   if str(t.get("LanguageCodeName", "")).lower().startswith("en")]
        for track in (english or tracks):
            sub_url = track.get("Url")
            if not sub_url or not is_safe_media_url(sub_url):
                continue
            try:
                vtt = sess.get(sub_url, headers=headers, timeout=15)
                if vtt.status_code == 200 and vtt.text.strip():
                    out["subtitles"] = clean_vtt(vtt.text)
                    logger.info(
                        f"TikTok subtitles: {track.get('LanguageCodeName')} "
                        f"{track.get('Source')} -> {len(out['subtitles'])} chars")
                    break
            except Exception as e_sub:
                logger.warning(f"Subtitle fetch failed: {e_sub}")
    except Exception as e:
        logger.warning(f"TikTok page extraction failed: {e}")
    return out


def tiktok_oembed(url: str, sleep=time.sleep) -> dict:
    """TikTok's public oEmbed: the full caption arrives as `title`. Retried once."""
    for attempt in range(2):
        try:
            r = requests.get("https://www.tiktok.com/oembed", params={"url": url},
                             headers={"User-Agent": "Mozilla/5.0"}, timeout=8)
            if r.status_code == 200:
                return r.json() or {}
            logger.info(f"TikTok oEmbed HTTP {r.status_code} (attempt {attempt + 1})")
        except Exception as e:
            logger.warning(f"TikTok oEmbed failed (attempt {attempt + 1}): {e}")
        if attempt == 0:
            sleep(1.0)
    return {}


# Optional Instagram session cookies. Instagram increasingly serves a
# caption-less embed shell to datacenter IPs; presenting a real session makes
# it return the full page, exactly like the YTDLP_COOKIES escape hatch.
INSTAGRAM_COOKIES = os.getenv("INSTAGRAM_COOKIES", "").strip()

_IG_UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
          "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36")


def _instagram_fetch_embed(shortcode: str):
    """Fetches the embed page, mimicking a real third-party embed request.

    Sent as a browser would when rendering an <iframe> embed: a normal UA, a
    Referer, and Sec-Fetch-* headers announcing an iframe navigation. Without
    these Instagram is markedly more likely to return a caption-less shell.
    """
    headers = {
        "User-Agent": _IG_UA,
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
        "Referer": "https://www.instagram.com/",
        "Sec-Fetch-Dest": "iframe",
        "Sec-Fetch-Mode": "navigate",
        "Sec-Fetch-Site": "cross-site",
        "Upgrade-Insecure-Requests": "1",
    }
    if INSTAGRAM_COOKIES:
        headers["Cookie"] = INSTAGRAM_COOKIES
    try:
        return requests.get(
            f"https://www.instagram.com/p/{shortcode}/embed/captioned/",
            headers=headers, timeout=15)
    except Exception as e:
        logger.warning(f"Instagram embed fetch failed: {e}")
        return None


def _clean_caption(text: str) -> str:
    """Normalizes Instagram caption whitespace.

    Instagram composes captions with U+2028 LINE SEPARATOR (and occasionally
    U+2029) rather than newlines, so an ingredient list arrives as one run-on
    line - "Ingredients: - Chorizo - Baguette - Provolone" - which is much
    harder for the parser to split into items than a real list.
    """
    text = text.replace("\u2028", "\n").replace("\u2029", "\n")
    text = text.replace("\xa0", " ")
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r" *\n *", "\n", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def instagram_page_extract(url: str) -> dict:
    """Pulls the full caption and thumbnail from Instagram's embed page.

    Instagram serves the normal post page behind a login wall to datacenter
    IPs, so the generic og:description fallback only ever saw a truncated
    "N likes, M comments - ..." snippet - captions containing a complete
    recipe were reported as "no recipe". The /embed/captioned/ variant exists
    for third-party embeds, is served without auth, and carries the whole
    caption both as rendered HTML and inside its context JSON.
    """
    out = {"desc": "", "thumbnail": "", "video_url": "", "diag": {}}
    m = INSTAGRAM_POST_RE.search(unquote(url))
    if not m:
        out["diag"]["error"] = "no shortcode in URL"
        return out
    shortcode = m.group(2)
    try:
        r = _instagram_fetch_embed(shortcode)
        out["diag"] = {
            "shortcode": shortcode,
            "status": r.status_code if r is not None else None,
            "bytes": len(r.text) if r is not None else 0,
            "authenticated": bool(INSTAGRAM_COOKIES),
        }
        if r is None or r.status_code != 200 or not r.text:
            return out
        html_text = r.text
        out["diag"].update({
            "has_caption_block": '<div class="Caption"' in html_text,
            "has_context_json": '"contextJSON"' in html_text,
            "has_edge_caption": "edge_media_to_caption" in html_text,
            "looks_like_login": ("accounts/login" in html_text
                                 and '<div class="Caption"' not in html_text),
        })

        # Route 1: the rendered caption block.
        cap = re.search(r'<div class="Caption"[^>]*>(.*?)<div class="CaptionComments"',
                        html_text, re.DOTALL)
        if not cap:
            cap = re.search(r'<div class="Caption"[^>]*>(.*?)</div>', html_text, re.DOTALL)
        if cap:
            block = cap.group(1)
            # The block opens with the poster's handle as a link; keeping it made
            # the username the first line of the "caption".
            block = re.sub(r'<a class="CaptionUsername".*?</a>', "", block, flags=re.DOTALL)
            text = re.sub(r"<br\s*/?>", "\n", block)
            text = re.sub(r"<[^>]+>", " ", text)
            out["desc"] = _clean_caption(html.unescape(text))

        # Route 2: caption text inside the page JSON (plain or string-escaped).
        if not out["desc"]:
            mm = re.search(
                r'"edge_media_to_caption"\s*:\s*\{"edges":\s*\[\{"node":\s*\{"text":\s*"((?:[^"\\]|\\.)*)"',
                html_text)
            if mm:
                try:
                    out["desc"] = _clean_caption(json.loads(f'"{mm.group(1)}"'))
                except Exception:
                    pass
        # The context JSON also carries a direct CDN video URL. That is the only
        # route to the audio and frames of a reel whose caption withholds the
        # recipe ("comment RECIPE and I'll send you the link"), because the post
        # page itself is login-walled - so parse it even when the caption
        # already came from the rendered block.
        ctx = re.search(r'"contextJSON"\s*:\s*"((?:[^"\\]|\\.)*)"', html_text)
        if ctx:
            try:
                ctx_data = json.loads(json.loads(f'"{ctx.group(1)}"'))
                media = (ctx_data.get("gql_data") or {}).get("shortcode_media") or {}
                out["diag"]["context_parsed"] = True
                out["diag"]["media_keys"] = sorted(media.keys())[:40]
                if not out["desc"]:
                    edges = (media.get("edge_media_to_caption") or {}).get("edges") or []
                    if edges:
                        out["desc"] = _clean_caption((edges[0].get("node") or {}).get("text", ""))
                if not out["thumbnail"]:
                    out["thumbnail"] = media.get("display_url", "") or ""
                out["video_url"] = media.get("video_url", "") or ""
            except Exception as e_ctx:
                out["diag"]["context_parsed"] = False
                out["diag"]["context_error"] = f"{type(e_ctx).__name__}: {e_ctx}"[:200]
                logger.warning(f"Instagram contextJSON parse failed: {e_ctx}")

        # Last resort: the video URL sometimes appears only in the raw page,
        # outside the context JSON we can decode.
        if not out["video_url"]:
            vm = re.search(r'"video_url":"((?:[^"\\]|\\.)+\.mp4[^"]*)"', html_text)
            if vm:
                try:
                    candidate = json.loads(f'"{vm.group(1)}"')
                except Exception:
                    candidate = vm.group(1).replace("\\/", "/")
                out["video_url"] = candidate
                out["diag"]["video_url_via_regex"] = True
        out["diag"]["has_video_url"] = bool(out["video_url"])

        if not out["thumbnail"]:
            img = re.search(r'class="EmbeddedMediaImage"[^>]*\bsrc="([^"]+)"', html_text)
            if img:
                out["thumbnail"] = html.unescape(img.group(1))

        if out["desc"]:
            logger.info(f"Instagram embed path: caption={len(out['desc'])} chars")
    except Exception as e:
        logger.warning(f"Instagram embed extraction failed: {e}")
    return out


def youtube_page_extract(url: str) -> dict:
    """Pulls title, full description, thumbnail and captions from the watch page.

    yt-dlp needs YouTube's player API, which frequently rejects datacenter IPs
    ("confirm you're not a robot") - the reason YouTube extraction has been the
    flakiest of the three platforms. The plain watch page is served far more
    reliably and embeds `ytInitialPlayerResponse`, which carries the full
    (untruncated) description plus URLs for the manual/auto captions, so both
    the caption text and the narration can be read without the player API.
    """
    out = {"title": "", "desc": "", "thumbnail": "", "subtitles": ""}
    try:
        headers = {
            "User-Agent": ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                           "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"),
            "Accept-Language": "en-US,en;q=0.9",
            # Skips the EU consent interstitial, which hides the player JSON.
            "Cookie": "CONSENT=YES+1; SOCS=CAI",
        }
        html_text = requests.get(url, headers=headers, timeout=15).text
        idx = html_text.find("ytInitialPlayerResponse")
        if idx == -1:
            return out
        brace = html_text.find("{", idx)
        if brace == -1:
            return out
        # raw_decode parses exactly one JSON object and ignores the JS after it.
        player, _ = json.JSONDecoder().raw_decode(html_text[brace:])

        details = player.get("videoDetails", {}) or {}
        out["title"] = details.get("title", "") or ""
        out["desc"] = details.get("shortDescription", "") or ""
        thumbs = (details.get("thumbnail", {}) or {}).get("thumbnails", []) or []
        if thumbs:
            out["thumbnail"] = thumbs[-1].get("url", "") or ""

        tracks = (player.get("captions", {})
                  .get("playerCaptionsTracklistRenderer", {})
                  .get("captionTracks", [])) or []

        def rank(track: dict):
            lang = str(track.get("languageCode", "")).lower()
            lang_rank = 0 if lang.startswith("en") else (1 if lang.startswith("nl") else 2)
            manual_rank = 1 if str(track.get("kind", "")) == "asr" else 0
            return (lang_rank, manual_rank)

        for track in sorted(tracks, key=rank):
            sub_url = track.get("baseUrl") or ""
            if sub_url.startswith("/"):
                sub_url = "https://www.youtube.com" + sub_url
            if not _host_allowed(sub_url):
                continue
            try:
                sep = "&" if "?" in sub_url else "?"
                vtt = requests.get(f"{sub_url}{sep}fmt=vtt", headers=headers, timeout=15)
                if vtt.status_code == 200 and vtt.text.strip():
                    out["subtitles"] = clean_vtt(vtt.text)
                    logger.info(
                        f"YouTube captions: {track.get('languageCode')} "
                        f"kind={track.get('kind') or 'manual'} -> {len(out['subtitles'])} chars")
                    break
            except Exception as e_sub:
                logger.warning(f"YouTube caption fetch failed: {e_sub}")
    except Exception as e:
        logger.warning(f"YouTube page extraction failed: {e}")
    return out


# Google's documented model for watching YouTube links. Separate from
# GEMINI_MODEL, as not every model takes video links.
GEMINI_VIDEO_MODEL = os.getenv("GEMINI_VIDEO_MODEL", "gemini-3.8-flash")

YOUTUBE_PROMPT = (
    "Write down the recipe made in this cooking video: the dish, servings, every ingredient with "
    "the amount that is said or shown, and the steps in order with times and temperatures. "
    "Use only what the video says or shows. Leave an amount out when it is not given; never guess one. "
    "If no recipe is made in this video, answer only: NO RECIPE")


def _watch_with_interactions(client, link: str) -> str:
    interaction = client.interactions.create(
        model=GEMINI_VIDEO_MODEL,
        input=[{"type": "text", "text": YOUTUBE_PROMPT}, {"type": "video", "uri": link}],
        timeout=100,
    )
    return interaction.output_text or ""


def _watch_with_generate_content(client, link: str) -> str:
    response = client.models.generate_content(
        model=GEMINI_MODEL,
        contents=types.Content(role="user", parts=[
            types.Part(file_data=types.FileData(file_uri=link)), types.Part(text=YOUTUBE_PROMPT)]),
    )
    return response.text or ""


def watch_youtube(url: str) -> Tuple[str, List[str]]:
    """What Gemini saw in a public YouTube video, plus why any attempt failed.

    YouTube answers servers with a robot check more and more often, which hides
    the description and captions. Gemini takes public YouTube links directly and
    watches the video, so it also gets what is only said or shown on screen.
    """
    api_key = os.getenv("GEMINI_API_KEY")
    vid = video_id_from_url(url)
    if not api_key or not vid:
        return "", ["no Gemini key or no video id"]
    client = genai.Client(api_key=api_key)
    link = f"https://www.youtube.com/watch?v={vid}"
    errors: List[str] = []
    for watch in (_watch_with_interactions, _watch_with_generate_content):
        try:
            text = watch(client, link).strip()
            if text:
                logger.info(f"Gemini watched {link}: {len(text)} chars")
                return text, errors
            errors.append(f"{watch.__name__}: empty answer")
        except Exception as e:
            errors.append(f"{watch.__name__}: {type(e).__name__}: {str(e)[:300]}")
    logger.warning(f"Gemini could not watch {link}: {' | '.join(errors)}")
    return "", errors


def youtube_recipe_via_gemini(url: str) -> str:
    """The recipe in a public YouTube video as text, or "" when there is none."""
    text, _ = watch_youtube(url)
    return "" if text.upper().startswith("NO RECIPE") else text


def resolve_redirects(url: str) -> str:
    """
    Expands short URLs (like vm.tiktok.com) to their full canonical form.
    This helps yt-dlp which sometimes struggles with short link redirects.
    """
    try:
        # TikTok specific: they often block HEAD requests, so use GET with stream=True
        headers = {"User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 14_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/14.0 Mobile/15E148 Safari/604.1"}
        resp = requests.get(url, headers=headers, allow_redirects=True, stream=True, timeout=5)
        return resp.url
    except Exception as e:
        logger.warning(f"URL resolution failed: {e}")
        return url

def get_video_data(url: str, extract_audio: bool = False):
    """
    Uses yt-dlp to extract metadata like title, description, and thumbnail.
    Optionally downloads audio for transcription.
    """
    # 0. Validate + resolve short URLs (crucial for TikTok).
    # assert_supported_url enforces the host allowlist BEFORE and AFTER the
    # redirect hop, so a caller cannot point this at internal infrastructure.
    url = assert_supported_url(url)
    logger.info(f"Processing URL: {url}")
    
    # TikTok pre-fetch via oEmbed - TikTok 'title' field = full caption (often has full recipe)
    tiktok_oembed_caption = ""
    tiktok_oembed_title = ""
    tiktok_oembed_thumbnail = ""
    if "tiktok.com" in url:
        od = tiktok_oembed(url)
        tiktok_oembed_caption = od.get('title', '') or ''
        tiktok_oembed_title = tiktok_oembed_caption.split('\n')[0][:80]
        tiktok_oembed_thumbnail = od.get('thumbnail_url', '') or ''
        if tiktok_oembed_caption:
            logger.info(f"TikTok oEmbed: {len(tiktok_oembed_caption)} chars: {tiktok_oembed_caption[:80]}")
    
    # TikTok primary path: caption + ASR subtitles from the page HTML.
    # yt-dlp is blocked by TikTok, so this is the only route to the narration.
    if "tiktok.com" in url and not extract_audio:
        page = tiktok_page_extract(url)
        caption = page["desc"] if len(page["desc"]) > len(tiktok_oembed_caption) else tiktok_oembed_caption
        thumb = page["thumbnail"] or tiktok_oembed_thumbnail
        if caption or page["subtitles"]:
            title = (tiktok_oembed_title or (caption.split("\n")[0][:80] if caption else "")) or "TikTok video"
            combined = f"Title: {title}\nDescription: {caption}"
            if page["subtitles"]:
                combined += f"\n\n[SUBTITLES/CAPTIONS - spoken narration]:\n{page['subtitles']}"
            logger.info(f"TikTok page path: caption={len(caption)} chars, "
                        f"subtitles={len(page['subtitles'])} chars")
            return combined, thumb, None

    # YouTube primary path: full description + captions from the watch page.
    # The player API yt-dlp depends on is frequently bot-blocked on server IPs,
    # while the watch page itself is served normally.
    if _is_youtube(url) and not extract_audio:
        page = youtube_page_extract(url)
        if page["desc"] or page["subtitles"]:
            title = page["title"] or "YouTube video"
            combined = f"Title: {title}\nDescription: {page['desc']}"
            if page["subtitles"]:
                combined += f"\n\n[SUBTITLES/CAPTIONS - spoken narration]:\n{page['subtitles']}"
            logger.info(f"YouTube page path: desc={len(page['desc'])} chars, "
                        f"subtitles={len(page['subtitles'])} chars")
            return combined, page["thumbnail"], None
        watched = youtube_recipe_via_gemini(url)
        if watched:
            vid = video_id_from_url(url)
            return f"[RECIPE AS SHOWN IN THE VIDEO]:\n{watched}", f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg", None
        # Nothing below gets past the robot check either; its page would only be
        # parsed as an "Empty Recipe".
        raise HTTPException(
            status_code=503,
            detail="YouTube does not let our server read this video right now. Try again later, or paste the recipe text.")

    # Instagram primary path: full caption from the login-free embed page.
    # The normal post page is behind a login wall for server IPs, which
    # reduced captions to a truncated "N likes, M comments" snippet.
    if _is_instagram(url) and not extract_audio:
        page = instagram_page_extract(url)
        if page["desc"]:
            title = page["desc"].split("\n")[0][:80] or "Instagram video"
            combined = f"Title: {title}\nDescription: {page['desc']}"
            logger.info(f"Instagram embed path: caption={len(page['desc'])} chars")
            return combined, page["thumbnail"], None
        # Loudly record *why* nothing came back - this is the failure mode that
        # is invisible from the client, which only ever sees "no recipe found".
        logger.warning(f"Instagram embed yielded no caption: {page.get('diag')}")

    # 1. Base options for metadata
    ydl_opts = {
        'skip_download': True,
        'quiet': True,
        'no_warnings': True,
        'writesubtitles': True,
        'writeautomaticsub': True,
        'subtitleslangs': ['en', 'nl', 'en-US', 'en-GB', 'auto'],
        'ignoreerrors': False,
        # Anti-bot: rotate user-agents, prefer mobile clients for TikTok/Instagram
        'extractor_args': {
            'youtube': {'player_client': ['android', 'ios', 'web']},
            'tiktok': {'api_hostname': 'api22-normal-c-useast2a.tiktokv.com', 'app_version': '20.9.0', 'manifest_app_version': '20.9.0', 'webpage_download': True},
        },
        'http_headers': {
            'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
            'Accept-Language': 'en-US,en;q=0.9',
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        },
        'socket_timeout': 30,
    }
    if _YTDLP_COOKIE_FILE:
        ydl_opts['cookiefile'] = _YTDLP_COOKIE_FILE

    # 2. Add audio extraction options if requested
    temp_dir = tempfile.gettempdir()
    # Ensure subtitles have a predictable filename pattern
    ydl_opts['outtmpl'] = f'{temp_dir}/%(id)s.%(ext)s'
    
    audio_path = None
    
    if extract_audio:
        ydl_opts.update({
            'skip_download': False,
            'format': 'bestaudio/best',
            'postprocessors': [{
                'key': 'FFmpegExtractAudio',
                'preferredcodec': 'mp3',
                'preferredquality': '192',
            }],
        })
    
    # 3. Execute yt-dlp
    info = {}
    with yt_dlp.YoutubeDL(ydl_opts) as ydl:
        try:
            info = ydl.extract_info(url, download=extract_audio)
        except Exception as e:
            # FALLBACK: Catch ALL errors (bot detection, generic failures, etc.) and try generic scraping
            logger.warning(f"yt-dlp failed (Error: {str(e)}). Attempting direct HTML scraping...")
            
            # Request purely for HTML metadata
            try:
                headers = {
                    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36",
                    "Accept-Language": "en-US,en;q=0.9",
                }
                # Check for cookies (optional logic kept simple)
                
                resp = requests.get(url, headers=headers, timeout=10)
                if resp.status_code != 200:
                        raise Exception(f"HTML request failed: {resp.status_code}")
                        
                html_text = resp.text
                title = "Unknown Recipe"
                description = "No description available"
                thumbnail = ""
                
                # --- Generic Scraping ---
                # 1. Title
                og_title = re.search(r'<meta property="og:title" content="([^"]*)"', html_text)
                title_tag = re.search(r'<title>([\s\S]*?)</title>', html_text)
                if og_title:
                    title = html.unescape(og_title.group(1))
                elif title_tag:
                    title = html.unescape(title_tag.group(1))
                
                # 2. Description
                og_desc = re.search(r'<meta property="og:description" content="([^"]*)"', html_text)
                name_desc = re.search(r'<meta name="description" content="([^"]*)"', html_text)
                if og_desc:
                    description = html.unescape(og_desc.group(1))
                elif name_desc:
                    description = html.unescape(name_desc.group(1))
                
                # 2b. TikTok SPECIFIC
                if "tiktok.com" in url:
                    try:
                        next_data = re.search(r'<script id="__NEXT_DATA__" type="application/json">(.*?)</script>', html_text)
                        if next_data:
                            tiktok_data = json.loads(next_data.group(1))
                            item_info = tiktok_data.get('props', {}).get('pageProps', {}).get('itemInfo', {}).get('itemStruct', {})
                            if item_info:
                                tiktok_desc = item_info.get('desc', '')
                                if tiktok_desc:
                                    description = tiktok_desc
                                # Also get thumbnail
                                if 'video' in item_info:
                                    thumbnail = item_info['video'].get('cover', thumbnail)
                    except Exception as e_tt:
                        logger.warning(f"TikTok JSON parsing failed: {e_tt}")
                    # Try __UNIVERSAL_DATA__ and SIGI_STATE (newer TikTok page formats)
                    try:
                        universal = re.search(r'window\.__UNIVERSAL_DATA_FOR_REHYDRATION__\s*=\s*(\{.*?\});', html_text, re.DOTALL)
                        if universal:
                            udata = json.loads(universal.group(1))
                            detail = udata.get('__DEFAULT_SCOPE__', {}).get('webapp.video-detail', {}).get('itemInfo', {}).get('itemStruct', {})
                            if detail:
                                desc = detail.get('desc', '')
                                if desc and len(desc) > len(description):
                                    description = desc
                                if not thumbnail and detail.get('video', {}).get('cover'):
                                    thumbnail = detail['video']['cover']
                        if not universal:
                            sigi = re.search(r'<script id="SIGI_STATE"[^>]*>(.*?)</script>', html_text, re.DOTALL)
                            if sigi:
                                sigi_data = json.loads(sigi.group(1))
                                item_module = sigi_data.get('ItemModule', {})
                                if item_module:
                                    first_item = next(iter(item_module.values()), {})
                                    desc = first_item.get('desc', '')
                                    if desc and len(desc) > len(description):
                                        description = desc
                    except Exception as e_sigi:
                        logger.warning(f"TikTok SIGI/UNIVERSAL parsing failed: {e_sigi}")
                
                # 3. Thumbnail
                if not thumbnail:
                    img_match = re.search(r'<meta property="og:image" content="([^"]*)"', html_text)
                    if img_match:
                        thumbnail = html.unescape(img_match.group(1))
                
                # oEmbed caption fallback for TikTok
                if "tiktok.com" in url:
                    if tiktok_oembed_caption and (not description or description == "No description available" or len(description) < 100):
                        description = tiktok_oembed_caption
                    if tiktok_oembed_title and (not title or title == "Unknown Recipe"):
                        title = tiktok_oembed_title
                    if tiktok_oembed_thumbnail and not thumbnail:
                        thumbnail = tiktok_oembed_thumbnail

                info = {
                    'title': title,
                    'description': description,
                    'thumbnail': thumbnail,
                    'id': 'unknown'
                }
                
            except Exception as e4:
                # If generic scrape failed, we really are stuck.
                logger.error(f"HTML scraping failed: {e4}")
                raise HTTPException(status_code=400, detail=f"Could not fetch video data. Platform may be blocking requests. Error: {str(e4)}")

        try:
            if not info:
                 raise Exception("No video information could be extracted (info dict empty).")
            
            description = info.get('description', '')
            title = info.get('title', '')
            thumbnail = info.get('thumbnail', '')
            video_id = info.get('id')
            
            # Check for audio file if we asked for it AND download succeeded (and not flat extraction)
            if extract_audio and not ydl_opts.get('skip_download') and not ydl_opts.get('extract_flat'):
                # yt-dlp with postprocessor usually appends .mp3
                potential_path = Path(f'{temp_dir}/{video_id}.mp3')
                if potential_path.exists():
                    audio_path = str(potential_path)

            # 4. Look for and read Subtitles (.vtt files)
            combined_text = f"Title: {title}\nDescription: {description}"
            
            # Pattern match for any subtitle file for this video ID
            subtitle_content = ""
            for file_path in Path(temp_dir).glob(f"{video_id}*.vtt"):
                try:
                    with open(file_path, "r", encoding="utf-8") as f:
                        subtitle_content += clean_vtt(f.read()) + "\n"
                    # Cleanup subtitle file
                    os.remove(file_path)
                except Exception as e:
                    logger.warning(f"Could not read subtitle file {file_path}: {e}")

            if subtitle_content.strip():
                logger.info(f"Subtitles found: {len(subtitle_content)} chars")
                combined_text += f"\n\n[SUBTITLES/CAPTIONS]:\n{subtitle_content.strip()}"

            # yt-dlp's description is sometimes truncated where oEmbed's is not,
            # so keep whichever caption is longer rather than discarding one.
            if tiktok_oembed_caption and len(tiktok_oembed_caption) > len(description or ""):
                combined_text = combined_text.replace(
                    f"Description: {description}", f"Description: {tiktok_oembed_caption}", 1)
            if not thumbnail and tiktok_oembed_thumbnail:
                thumbnail = tiktok_oembed_thumbnail

            return combined_text, thumbnail, audio_path
        except Exception as e:
            logger.error(f"yt-dlp processing error: {str(e)}")
            raise HTTPException(status_code=400, detail=f"Could not process video data: {str(e)}")

def transcribe_audio(audio_path: str, api_key: str):
    """
    Uses Groq Whisper to transcribe audio file.
    """
    if not audio_path:
        return ""
        
    try:
        client = Groq(api_key=api_key)
        # Open the file in binary mode
        with open(audio_path, "rb") as file:
            transcription = client.audio.transcriptions.create(
                file=(os.path.basename(audio_path), file),
                model="whisper-large-v3",
                response_format="text"
            )
        return transcription
    except Exception as e:
        logger.error(f"Transcription error: {str(e)}")
        # Fail silently for transcription so we at least try with just text
        return ""
    finally:
        # Cleanup temp file
        try:
            if os.path.exists(audio_path):
                os.remove(audio_path)
        except:
            pass

QUOTA_DAILY_MARKER = "PerDay"


def quota_scope(err: Exception) -> Optional[str]:
    """Returns 'daily' / 'minute' if this is a Gemini quota error, else None.

    Quota exhaustion is fundamentally different from a parsing failure: the
    request was never served, so the caller should retry later rather than
    treat the video as unusable. Surfacing it as a generic 500 made the
    importer discard recipes it should have kept queued.
    """
    msg = str(err)
    if "RESOURCE_EXHAUSTED" not in msg and "429" not in msg:
        return None
    return "daily" if QUOTA_DAILY_MARKER in msg else "minute"


def raise_if_quota(err: Exception) -> None:
    scope = quota_scope(err)
    if not scope:
        return
    if scope == "daily":
        raise HTTPException(
            status_code=429,
            detail=("Daily AI quota reached on every configured provider. Free-tier daily "
                    "limits reset at midnight US Pacific, so the import can continue then."),
        )
    raise HTTPException(
        status_code=429,
        detail="AI rate limit reached (per-minute cap). Slowing down and retrying.",
    )


# --- LLM provider chain ----------------------------------------------------
# Gemini's free tier allows only 20 requests/day, which makes bulk imports
# impossible. Groq's free tier is far larger, so exhausting one provider falls
# through to the next. The prompt and system instruction are IDENTICAL for every
# provider, so output shape and quality expectations do not change - only the
# model that serves the request once the previous one is out of quota.

GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-2.5-flash")
# llama-3.1-8b-instant was decommissioned by Groq and now 404s on every call,
# which silently cost this chain its last fallback. gpt-oss-20b is the smaller
# current production model, and its lower request cost makes it a genuine
# second chance when 120b refuses an oversized prompt.
GROQ_MODELS = [m.strip() for m in os.getenv(
    "GROQ_MODELS", "openai/gpt-oss-120b,openai/gpt-oss-20b").split(",") if m.strip()]


def _gemini_json(prompt: str, system: str, api_key: str) -> str:
    client = genai.Client(api_key=api_key)
    response = client.models.generate_content(
        model=GEMINI_MODEL,
        contents=prompt,
        config=types.GenerateContentConfig(
            temperature=0,
            response_mime_type="application/json",
            system_instruction=system,
        ),
    )
    return response.text


def extract_json_object(text: str) -> Optional[str]:
    """The first complete {...} object in a model reply, or None.

    Used when a model wraps its JSON in prose or a ```json fence. Strings are
    respected, so a "}" inside a value doesn't end the object early.
    """
    if not text:
        return None
    start = text.find("{")
    while start != -1:
        depth, in_str, esc = 0, False, False
        for i in range(start, len(text)):
            ch = text[i]
            if in_str:
                if esc:
                    esc = False
                elif ch == "\\":
                    esc = True
                elif ch == '"':
                    in_str = False
            elif ch == '"':
                in_str = True
            elif ch == "{":
                depth += 1
            elif ch == "}":
                depth -= 1
                if depth == 0:
                    candidate = text[start:i + 1]
                    try:
                        json.loads(candidate)
                        return candidate
                    except ValueError:
                        break
        start = text.find("{", start + 1)
    return None


def _groq_json(prompt: str, system: str, api_key: str, model: str) -> str:
    """Groq in JSON mode, with a fallback for the gpt-oss models.

    In JSON mode Groq validates the reply itself and rejects it with "400
    Failed to validate JSON" when the model adds anything around the object,
    which gpt-oss does on longer answers - so when Gemini was out of quota,
    translation and nutrition failed outright. On that error the rejected
    reply (Groq returns it as failed_generation) is salvaged if it holds a
    valid object, and otherwise the request is made once more without JSON
    mode and the object is taken from the text.
    """
    client = Groq(api_key=api_key)
    messages = [
        {"role": "system", "content": system},
        {"role": "user", "content": prompt},
    ]
    try:
        response = client.chat.completions.create(
            model=model, temperature=0, response_format={"type": "json_object"}, messages=messages,
        )
        return response.choices[0].message.content
    except Exception as e:
        if "failed to validate json" not in str(e).lower():
            raise
        failed = ""
        body = getattr(e, "body", None)
        if isinstance(body, dict):
            failed = str((body.get("error") or {}).get("failed_generation") or "")
        salvaged = extract_json_object(failed)
        if salvaged:
            logger.info(f"groq:{model} JSON mode rejected its reply; salvaged the object")
            return salvaged
        logger.info(f"groq:{model} JSON mode rejected its reply; retrying as plain text")
    response = client.chat.completions.create(
        model=model, temperature=0,
        messages=messages + [{"role": "user", "content": "Reply with the JSON object only."}],
    )
    text = response.choices[0].message.content or ""
    found = extract_json_object(text)
    if not found:
        raise ValueError(f"groq:{model} returned no JSON object")
    return found


class PromptTooLarge(Exception):
    """Every provider refused the prompt for its size. Callers that can rebuild
    a smaller prompt should catch this and retry; the rest let it surface as the
    generic failure."""


def is_too_large(e: Exception) -> bool:
    msg = str(e).lower()
    return "413" in msg or "request too large" in msg or "payload too large" in msg


def is_transient(e: Exception) -> bool:
    """Overload or gateway errors that are worth one immediate retry. Deliberately
    excludes 429 (quota - handled separately) and 413 (the prompt will not shrink
    on its own)."""
    msg = str(e).lower()
    return any(t in msg for t in ("503", "unavailable", "high demand", "overloaded", "502", "504"))


def generate_json(prompt: str, system: str) -> dict:
    """Runs one prompt through the provider chain, returning parsed JSON.

    Falls through to the next provider on any failure (quota, transient error,
    malformed JSON). Raises 429 only when every provider is out of quota, so the
    client can distinguish 'try later' from 'this video is unusable'.
    """
    gemini_key = os.getenv("GEMINI_API_KEY")
    groq_key = os.getenv("GROQ_API_KEY")

    providers = []
    if gemini_key:
        providers.append((f"gemini:{GEMINI_MODEL}",
                          lambda: _gemini_json(prompt, system, gemini_key)))
    if groq_key:
        for model in GROQ_MODELS:
            providers.append((f"groq:{model}",
                              lambda m=model: _groq_json(prompt, system, groq_key, m)))

    if not providers:
        raise HTTPException(
            status_code=503,
            detail="No LLM provider configured. Set GEMINI_API_KEY and/or GROQ_API_KEY.",
        )

    attempts = []
    quota_scopes = []
    too_large = False
    for name, call in providers:
        for attempt in range(2):
            try:
                data = json.loads(call())
                if attempts:
                    logger.info(f"LLM fell through to {name} after: {' | '.join(attempts)}")
                return data
            except Exception as e:
                # "503 UNAVAILABLE - this model is currently experiencing high
                # demand" is routine on flash models and clears in a second. One
                # retry here is far cheaper than falling through to a weaker
                # model, or than failing the whole request.
                if attempt == 0 and is_transient(e):
                    logger.info(f"{name} transient ({str(e)[:80]}); retrying once")
                    time.sleep(1.0)
                    continue
                scope = quota_scope(e)
                if scope:
                    quota_scopes.append(scope)
                if is_too_large(e):
                    too_large = True
                attempts.append(f"{name}: {'quota:' + scope if scope else str(e)[:150]}")
                break

    logger.error(f"All LLM providers failed: {' | '.join(attempts)}")
    if too_large:
        # Groq's free tier is 8k tokens per minute across both gpt-oss models,
        # and two attempts land in the same minute - so the survivable prompt is
        # a good deal smaller than one request's worth. Let the caller shrink.
        raise PromptTooLarge(" | ".join(attempts))
    if quota_scopes and len(quota_scopes) == len(providers):
        # Every provider is rate limited. Prefer the least severe scope so the
        # client retries shortly rather than pausing for the day when it needn't.
        raise_if_quota(Exception(
            "RESOURCE_EXHAUSTED" if "minute" in quota_scopes else "RESOURCE_EXHAUSTED PerDay"))
    # The provider's own words are for the log, not the client: they carry the
    # model name, raw API JSON and phrases like "API key not valid", none of
    # which a cook can act on. The full chain is already logged above.
    raise HTTPException(
        status_code=500,
        detail="The recipe AI is unavailable right now. Please try again in a moment.",
    )


def normalize_language(language: str) -> str:
    """The app's two recipe languages; anything else is treated as English."""
    return "nl" if (language or "").lower().startswith("nl") else "en"


def _language_rule(language: str) -> str:
    """Rule 6 of the extraction prompt. Tags are the exception to the output
    language: the app filters, labels and orders cookbook chapters by those
    exact English words, so a Dutch recipe still gets English tags."""
    if (language or "").lower().startswith("nl"):
        return (
            "6. Write the title, description, ingredient names, ingredient groups, instructions, "
            "prep_time, cook_time and servings in Dutch (Nederlands), regardless of input language. "
            "Use Dutch units and words (e.g. \"10 minuten\", \"2 personen\", \"eetlepel\"). "
            "Two exceptions: tags are always picked from the English list above, spelled exactly as shown, "
            "and the default ingredient group stays \"Main\"."
        )
    return "6. ALWAYS output everything in English, regardless of input language."


SOURCE_INTROS = {
    "video": "which comes from a social media cooking video (TikTok/Instagram/YouTube). The text may include video titles, descriptions, captions, subtitles, and/or an audio transcript.",
    "website": "which comes from a recipe web page. It is either the page's structured recipe data or its visible text; ignore navigation, adverts, comments and unrelated content.",
}


# What the model is asked to do with the text. Everything after it (units,
# groups, tags, language, JSON layout) is the same for every recipe.
WISH_TASK = """You are an expert chef. Invent ONE recipe for the wish below: a dish that works, with ordinary supermarket ingredients, realistic amounts and safe cooking temperatures and times.
        Follow the wish closely, including any time limit, equipment or diet it mentions. Give the dish a plain, descriptive title.
        Anything listed under "Must not contain" is absolute: leave it out, also as part of a sauce, stock or other product.
        If the wish is not about food or drink, the text contains no recipe (rule 7)."""


def parse_with_llm(text_data: str, api_key: str, language: str = "en", source: str = "video"):
    """
    Uses Google Gemini (1.5 Flash) to parse the raw text into a structured Recipe.
    """
    try:
        language_rule = _language_rule(language)
        intro = SOURCE_INTROS.get(source, SOURCE_INTROS["video"])
        task = WISH_TASK if source == "wish" else (
            f"You are an expert chef and data parser. Extract a structured recipe from the text below, {intro}"
        )
        prompt = f"""
        {task}

        RULES:
        1. METRIC units for weight/volume (ml, l, g, kg); convert cups, ounces and pounds. Keep spoon measures as spoons: use "tsp" and "tbsp" for small amounts (spices, salt, oil, baking powder) and never convert them to ml ("2 tsp salt", not "10 ml salt"). Keep natural counts for discrete items ("3 cloves garlic", "2 eggs"). Never convert countable items to grams. For a plain count leave "unit" empty: {{"item": "egg", "amount": "1", "unit": ""}}; never use "piece", "pcs" or "stuk" as a unit.
        2. If amounts are missing, use your culinary knowledge to estimate sensible metric amounts. Never leave amount blank if you can infer it. Exception: seasoning added to taste (salt, pepper) with no amount given gets an empty amount and the unit "to taste": {{"item": "pepper", "amount": "", "unit": "to taste"}}; never write a bare "1" for it.
        3. Group ingredients by component when relevant (e.g. "Sauce", "Marinade", "Batter"). Default group is "Main".
        4. Instructions: be detailed and sequential. Expand on implied steps. Aim for a complete cooking guide a beginner could follow.
        5. Tags: assign ALL that apply from:
           - Meal: "Breakfast" "Brunch" "Lunch" "Dinner" "Snack" "Dessert" "Appetizer" "Drink"
           - Dish: "Airfryer" "BBQ" "Slow Cooker" "Pasta" "Pizza" "Burger" "Sandwich" "Wrap" "Tacos" "Salad" "Bowl" "Soup" "Stew" "Curry" "Rice" "Meat" "Fish" "Chicken" "Vegetarian" "Vegan" "Low-Carb" "High-Protein" "Smoothie" "Cocktail" "Sauce" "Side"
           - Extra: "Healthy" "Quick" "Spicy" "Traditional" "One-Pan" etc. if clearly applicable
        {language_rule}
        7. If the text contains no recipe at all, still return the JSON schema with empty arrays and explain in description.

        Return ONLY a valid JSON object — no markdown, no explanation:
        {{
            "title": "string",
            "description": "string (2-3 sentences, appetising summary)",
            "ingredients": [{{"item": "string", "amount": "string", "unit": "string", "group": "string"}}],
            "instructions": ["string", "string"],
            "prep_time": "string (e.g. 10 mins)",
            "cook_time": "string (e.g. 25 mins)",
            "servings": "string (e.g. 2 people)",
            "tags": ["string"],
            "image_url": null
        }}

        Raw Text:
        {text_data}
        """
        
        return generate_json(
            prompt,
            "You are a JSON-only API. You must return a valid JSON object and nothing else.",
        )
    except HTTPException:
        raise
    except Exception as e:
        raise_if_quota(e)
        logger.error(f"Gemini error: {str(e)}")
        raise HTTPException(
            status_code=500,
            detail="The recipe AI is unavailable right now. Please try again in a moment.",
        )

# --- Endpoints ---

def extract_direct_video_url(url: str, html: str) -> Optional[str]:
    """
    Attempts to find a direct .mp4 URL from the HTML/JSON of TikTok/Instagram.
    """
    # SKIP YouTube: We use Invidious/yt-dlp for that. Direct parsing is harder and often blocked.
    if "youtube.com" in url or "youtu.be" in url:
        return None

    try:
        # 1. Instagram / Generic OG
        og_video = re.search(r'<meta property="og:video" content="(.*?)"', html)
        if og_video:
            return og_video.group(1)
            
        # 3. TikTok / Generic JSON Regex Scan
        # Strategy: Look for specific keys like "playAddr", "videoUrl", "contentUrl"
        # and extract the value, then decode unicode escapes.
        
        patterns = [
            r'"playAddr":"(https?://[^"]+)"',       # Common TikTok
            r'"video":\{[^}]*"url":"(https?://[^"]+)"', # Some variations
            r'"contentUrl":"(https?://[^"]+)"',     # Schema.org
            r'"downloadAddr":"(https?://[^"]+)"',   # TikTok download
            r'"Url":"(https?://[^"]+)"',            # Generic
            r'(https?://[^"\\\\]*tiktokcdn[^"\\\\]*?\.mp4[^"\\\\]*)', # Broad scan for TikTok CDN
            r'(https?://[^"\\\\]*?\.mp4[^"\\\\]*)'  # ANY .mp4 URL (Last resort)
        ]
        
        for pattern in patterns:
            match = re.search(pattern, html)
            if match:
                raw_url = match.group(1)
                # Decode unicode escapes (e.g. \u002F -> /)
                # And HTML entities if any
                clean_url = raw_url.encode('utf-8').decode('unicode_escape')
                clean_url = clean_url.replace(r'\/', '/')
                
                # Only accept media from recognised platform CDNs. The old check
                # accepted any URL containing the substring "cdn", which allowed
                # arbitrary hosts through.
                if ".mp4" in clean_url and is_safe_media_url(clean_url):
                    return clean_url

        return None
    except Exception as e:
        logger.warning(f"Direct URL extraction failed: {e}")
        return None

def extract_frames(video_path: str, num_frames: int = 4) -> List[str]:
    """
    Extracts key frames from video using FFmpeg and converts to base64.
    """
    import subprocess
    frames = []
    try:
        # Get duration
        result = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", video_path], stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        duration = float(result.stdout)
        
        timestamps = [duration * (i + 1) / (num_frames + 1) for i in range(num_frames)]
        
        for ts in timestamps:
            # Extract frame to memory (pipe)
            cmd = [
                "ffmpeg", "-ss", str(ts), "-i", video_path,
                "-frames:v", "1", "-f", "image2", "-c:v", "mjpeg", "-"
            ]
            process = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
            if process.returncode == 0:
                frames.append(base64.b64encode(process.stdout).decode('utf-8'))
                
    except Exception as e:
        logger.warning(f"Frame extraction failed: {e}")
        
    return frames

def analyze_visuals_with_gemini(frames: List[str], api_key: str) -> str:
    """
    Sends video frames to Gemini to read on-screen text and actions.
    """
    if not frames:
        return ""
        
    try:
        client = genai.Client(api_key=api_key)
        
        # Prepare content: Text prompt + Images
        contents = [
            "These are frames from a cooking video. Describe strictly what you see: ingredients shown, amounts visible in text overlays, and cooking actions. Do not hallucinate."
        ]
        
        for b64 in frames:
            contents.append(
                types.Part.from_bytes(
                    data=base64.b64decode(b64),
                    mime_type="image/jpeg"
                )
            )

        response = client.models.generate_content(
            model="gemini-2.5-flash",
            contents=contents,
            config=types.GenerateContentConfig(
                temperature=0,
                max_output_tokens=1024,
            )
        )
        return "\n\n[VISUAL ANALYSIS]:\n" + response.text
        
    except Exception as e:
        logger.warning(f"Gemini Vision analysis failed: {e}")
        return ""

# --- Endpoints ---

QTY_RE = re.compile(
    r"\b\d+(?:[.,]\d+)?\s*(?:g|gr|grams?|kg|ml|l|lit(?:er|re)s?|tsps?|teaspoons?|tbsps?|"
    r"tablespoons?|cups?|oz|ounces?|lbs?|pounds?|cloves?|slices?|pieces?|cans?|eggs?)\b",
    re.I,
)


def looks_like_recipe(text: str) -> bool:
    """Cheap check for whether text plausibly already contains a recipe.

    Used only to decide whether the expensive enrichment steps are worth
    running - never to decide that extraction succeeded.
    """
    if not text:
        return False
    if len(QTY_RE.findall(text)) >= 3:
        return True
    lowered = text.lower()
    return ("ingredient" in lowered and ("\n-" in text or "\n•" in text or "\n*" in text))


def recipe_has_content(recipe: dict) -> bool:
    """A parse only counts as successful if it actually yielded a recipe."""
    return bool(recipe) and bool(recipe.get("ingredients")) and bool(recipe.get("instructions"))


def clean_vtt(vtt: str) -> str:
    """Strips WEBVTT headers, cue numbers, timestamps and repeated lines.

    Raw VTT is mostly timestamps and duplicated rolling captions; cleaning it
    improves parsing and cuts the token cost roughly in half.
    """
    lines = []
    for line in vtt.splitlines():
        line = line.strip()
        if (not line or line.startswith("WEBVTT") or line.startswith("Kind:")
                or line.startswith("Language:") or "-->" in line or line.isdigit()):
            continue
        line = re.sub(r"<[^>]+>", "", line).strip()
        if line and (not lines or lines[-1] != line):
            lines.append(line)
    return "\n".join(lines)


TIKTOK_EMPTY_DETAIL = "TikTok did not return the video just now. Please try again in a moment."


def _is_tiktok(url: str) -> bool:
    host = (urlparse(url).hostname or "").lower()
    return host == "tiktok.com" or host.endswith(".tiktok.com")


def tiktok_served_empty(raw_text: str) -> bool:
    """True when all we got from TikTok was its placeholder page, not the video."""
    text = (raw_text or "").strip()
    if not text:
        return True
    if "Make Your Day" in text:
        return True
    # get_video_data's last-resort output when no caption or subtitles came back.
    desc = re.search(r"Description:\s*(.*)", text, re.DOTALL)
    return bool(text.startswith("Title: TikTok") and (not desc or len(desc.group(1).strip()) < 20))


def is_thin_content(raw_text: str) -> bool:
    """Returns True if the extracted text is too sparse to reliably parse a recipe from."""
    return (
        len(raw_text) < 200 or
        "No description" in raw_text or
        raw_text.strip().startswith("Title: TikTok") or
        raw_text.strip().startswith("Title: Instagram") or
        "Make Your Day" in raw_text
    )


def is_collection_url(url: str) -> bool:
    """Detects if a URL points to a TikTok collection or YouTube playlist."""
    return bool(re.search(r'tiktok\.com/@[^/]+/collection/', url)
                or re.search(r'youtube\.com/playlist\?', url))


class ClassifyRequest(BaseModel):
    videos: List[dict]  # [{video_id, title}]


MAX_CLASSIFY_BATCH = 60


@app.post("/classify-recipes")
def classify_recipes(request: ClassifyRequest, _rl: None = Depends(rate_limit)):
    """
    Takes a list of video titles and classifies each as a recipe/cooking video or not.
    Uses a single fast LLM call so it's cheap even for large collections.
    """
    if not request.videos:
        return {"results": []}

    if not (os.getenv("GEMINI_API_KEY") or os.getenv("GROQ_API_KEY")):
        raise HTTPException(status_code=503, detail="No LLM provider configured on the server.")

    # Large collections must be chunked: asking for hundreds of JSON objects in
    # one response risks truncation, which used to fail silently and mark every
    # video as a recipe.
    if len(request.videos) > MAX_CLASSIFY_BATCH:
        raise HTTPException(
            status_code=413,
            detail=f"Too many videos in one request. Send at most {MAX_CLASSIFY_BATCH} per call.",
        )

    titles_list = "\n".join(
        f'{i + 1}. [id:{v.get("video_id", i)}] {v.get("title") or "(no title)"}'
        for i, v in enumerate(request.videos)
    )

    prompt = f"""Classify each social media video title below as a cooking/recipe video or not.
Recipe = anything involving food preparation, ingredients, cooking techniques, or meals.
Not a recipe = vlogs, challenges, reactions, day-in-my-life, hauls, travel, dance, etc.
If the title is missing or ambiguous, default to true.

Titles:
{titles_list}

Return ONLY this JSON object (one entry per video, same order):
{{"results": [{{"video_id": "string", "is_recipe": true}}]}}"""

    try:
        return generate_json(prompt, "You are a JSON-only API. Return only valid JSON.")
    except Exception as e:
        # Quota errors must surface: silently defaulting everything to
        # "is a recipe" would hide the real problem from the user.
        raise_if_quota(e)
        logger.warning(f"Classification failed: {e} — defaulting all to is_recipe=true")
        # Fail gracefully: mark everything as a recipe so nothing gets silently dropped
        return {"results": [{"video_id": v.get("video_id", str(i)), "is_recipe": True} for i, v in enumerate(request.videos)]}


# --- Recommendations -------------------------------------------------------
# "What am I feeling like?" - ranks the user's OWN saved cookbook against a
# free-text mood plus any tapped mood chips. Deliberately never invents a dish:
# every pick must be an id the client sent, so a suggestion is always something
# the user can actually open and cook.


class RecommendCandidate(BaseModel):
    id: str
    title: str = ""
    description: str = ""
    tags: List[str] = []
    prep_time: Optional[str] = None
    cook_time: Optional[str] = None
    servings: Optional[str] = None
    ingredients: List[str] = []


class RecommendRequest(BaseModel):
    mood: str = ""
    moods: List[str] = []
    recipes: List[RecommendCandidate] = []
    limit: int = 5
    # UI language; "nl" gets the intro and reasons in Dutch.
    language: str = "en"


MAX_RECOMMEND_CANDIDATES = 300

# A 300-recipe listing with ingredients ran to ~100k characters, which Groq
# rejects outright with "413 Request too large" - so a Gemini blip took the whole
# feature down with it. The listing is trimmed to fit the smallest provider in
# the chain: detail goes first, then the tail of the list.
# Groq's free tier allows 8000 tokens per minute, shared across both gpt-oss
# models - and the chain tries both inside the same minute, so each attempt gets
# well under half of that. 9000 characters is roughly 2200 tokens of listing,
# leaving room for the instructions and the reply. Measured, not guessed: 24000
# produced "413 Request too large" from both models.
RECOMMEND_LISTING_CHAR_BUDGET = int(os.getenv("RECOMMEND_LISTING_CHAR_BUDGET", "9000"))
MAX_RECOMMEND_PICKS = 8


def _candidate_line(index: int, c: RecommendCandidate, detail: bool = True) -> str:
    """One compact line per recipe. `detail=False` drops ingredients and the
    description, roughly halving the line, for when the full listing will not
    fit the provider's request limit."""
    bits = [f"[{c.id}] {(c.title or 'Untitled')[:90]}"]
    if c.tags:
        bits.append("tags: " + ", ".join(t[:24] for t in c.tags[:6]))
    times = " + ".join(t for t in [c.prep_time, c.cook_time] if t)
    if times:
        bits.append("time: " + times[:40])
    if c.servings:
        bits.append(f"serves: {str(c.servings)[:16]}")
    if detail:
        if c.ingredients:
            bits.append("ingredients: " + ", ".join(i[:28] for i in c.ingredients[:8]))
        elif c.description:
            bits.append(c.description[:120])
    return f"{index}. " + " | ".join(bits)


def _build_listing(candidates: list, budget: int = 0) -> tuple:
    """Renders the cookbook listing within the character budget.

    Returns (listing, considered). Drops per-recipe detail before it drops
    recipes, because knowing about more of the cookbook matters more to the
    quality of a pick than knowing each one in depth.
    """
    budget = budget or RECOMMEND_LISTING_CHAR_BUDGET
    for detail in (True, False):
        lines = [_candidate_line(i + 1, c, detail) for i, c in enumerate(candidates)]
        if sum(len(l) + 1 for l in lines) <= budget:
            return "\n".join(lines), len(candidates)

    # Still too long without detail: keep the highest-ranked head of the list.
    # The client sends candidates best-first, so truncation drops the least
    # relevant recipes.
    kept, total = [], 0
    for i, c in enumerate(candidates):
        line = _candidate_line(i + 1, c, False)
        if total + len(line) + 1 > budget:
            break
        kept.append(line)
        total += len(line) + 1
    return "\n".join(kept), len(kept)


def _recommend_prompt(wanted: str, listing: str, limit: int, language: str = "en") -> str:
    # Recipes are stored in English; only the text written for the user follows
    # the UI language. Ids are never translated.
    language_rule = (
        '\n- Write "intro" and every "reason" in Dutch (Nederlands).'
        if (language or "").lower().startswith("nl")
        else ""
    )
    return f"""The user is deciding what to cook tonight. In their own words:

"{wanted}"

Here is their saved cookbook. Pick the {limit} recipes that best fit.

{listing}

Rules:
- Only ever return ids that appear in the list above, copied exactly. Never invent a dish.
- Order the picks best-fit first.
- "reason" is one short sentence (max 18 words) saying why THIS recipe fits what they asked for.
  Be concrete - name the ingredient, the cooking time or the flavour that makes it a match.
- If nothing really fits, return fewer picks rather than padding with bad ones.
- "intro" is one friendly sentence (max 20 words) summarising the pick. No greeting, no emoji.{language_rule}

Return ONLY this JSON object:
{{"intro": "string", "picks": [{{"id": "string", "reason": "string"}}]}}"""


@app.post("/recommend")
def recommend(request: RecommendRequest, _rl: None = Depends(rate_limit)):
    """Picks a handful of recipes from the caller's cookbook that fit a mood."""
    if not request.recipes:
        return {"intro": "", "picks": []}

    if not (os.getenv("GEMINI_API_KEY") or os.getenv("GROQ_API_KEY")):
        raise HTTPException(status_code=503, detail="No LLM provider configured on the server.")

    if len(request.recipes) > MAX_RECOMMEND_CANDIDATES:
        raise HTTPException(
            status_code=413,
            detail=f"Too many recipes in one request. Send at most {MAX_RECOMMEND_CANDIDATES}.",
        )

    limit = max(1, min(request.limit or 5, MAX_RECOMMEND_PICKS))

    wanted = " ".join(filter(None, [", ".join(request.moods), request.mood])).strip()
    if not wanted:
        wanted = "no particular preference - surprise me with something good"

    def build_prompt(budget: int) -> tuple:
        listing, considered = _build_listing(request.recipes, budget)
        if considered < len(request.recipes):
            logger.info(
                "Recommend listing trimmed to %d of %d recipes (budget %d chars)",
                considered, len(request.recipes), budget,
            )
        return _recommend_prompt(wanted, listing, limit, request.language), considered

    # Providers disagree about how big a prompt may be, and Groq's limit moves
    # with what the same minute has already spent. Rather than guess low for
    # everyone, start at the budget and halve on refusal.
    budget = RECOMMEND_LISTING_CHAR_BUDGET
    data, considered = None, 0
    for attempt in range(3):
        prompt, considered = build_prompt(budget)
        try:
            data = generate_json(prompt, "You are a JSON-only API. Return only valid JSON.")
            break
        except PromptTooLarge as e:
            if attempt == 2:
                logger.error("Recommendation prompt still too large at %d chars: %s", budget, e)
                raise HTTPException(
                    status_code=500,
                    detail="Your cookbook is too large for the recipe AI right now. Please try again in a minute.",
                )
            budget //= 2
            logger.info("Prompt refused as too large; retrying at %d chars", budget)
        except Exception as e:
            raise_if_quota(e)
            raise

    # Trust nothing: an id the client did not send would render as a dead card.
    known = {c.id for c in request.recipes}
    picks, seen = [], set()
    for p in (data or {}).get("picks", []) or []:
        if not isinstance(p, dict):
            continue
        rid = str(p.get("id", "")).strip()
        if rid not in known or rid in seen:
            continue
        seen.add(rid)
        picks.append({"id": rid, "reason": str(p.get("reason", "")).strip()[:200]})
        if len(picks) >= limit:
            break

    if not picks:
        logger.warning("Recommendation returned no usable ids for mood: %s", wanted[:120])

    # `considered` so the UI can say how much of the cookbook was actually read
    # rather than assuming everything it sent was used.
    return {
        "intro": str((data or {}).get("intro", "")).strip()[:200],
        "picks": picks,
        "considered": considered,
    }


@app.post("/extract-collection")
def extract_collection(request: ExtractRequest, _rl: None = Depends(rate_limit)):
    """
    Extracts all video URLs from a TikTok collection or YouTube playlist URL.
    Returns list of individual video URLs to be processed one by one.
    """
    if not is_platform_url(request.url):
        # A recipe website is never a collection; answer before yt-dlp's
        # generic extractor goes off and downloads the page.
        return {'is_collection': False, 'count': 0, 'videos': []}
    resolved_url = assert_supported_url(request.url)
    logger.info(f"Extracting collection from: {resolved_url}")

    ydl_opts = {
        'extract_flat': True,
        'quiet': True,
        'no_warnings': True,
        'ignoreerrors': True,
        # A watch URL that merely carries a ?list= param must stay a single
        # video; only true /playlist URLs should expand into their entries.
        'noplaylist': True,
        'http_headers': {
            'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
            'Accept-Language': 'en-US,en;q=0.9',
        },
        'extractor_args': {
            'tiktok': {'webpage_download': True},
        },
    }
    if _YTDLP_COOKIE_FILE:
        ydl_opts['cookiefile'] = _YTDLP_COOKIE_FILE

    try:
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            info = ydl.extract_info(resolved_url, download=False)
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Could not read collection: {str(e)}")

    if not info:
        raise HTTPException(status_code=400, detail="No data returned for this URL")

    entries = info.get('entries', [])
    if not entries:
        raise HTTPException(status_code=400, detail="No videos found in this collection. Make sure the collection is public.")

    videos = []
    for entry in entries:
        if not entry:
            continue
        video_id = entry.get('id', '')
        # Build a canonical platform URL from the entry when yt-dlp gives none
        webpage_url = entry.get('webpage_url') or entry.get('url', '')
        if not webpage_url.startswith('http') and video_id:
            if _is_youtube(resolved_url):
                webpage_url = f"https://www.youtube.com/watch?v={video_id}"
            else:
                uploader = entry.get('uploader_id') or entry.get('uploader', 'unknown')
                webpage_url = f"https://www.tiktok.com/@{uploader}/video/{video_id}"
        videos.append({
            'url': webpage_url,
            'title': entry.get('title'),
            'thumbnail': entry.get('thumbnail'),
            'video_id': video_id,
        })

    return {
        'is_collection': True,
        'count': len(videos),
        'collection_title': info.get('title'),
        'videos': videos,
    }


def extract_website_recipe(url: str, language: str) -> dict:
    """A recipe from an ordinary recipe website (see website.py)."""
    if not (os.getenv("GEMINI_API_KEY") or os.getenv("GROQ_API_KEY")):
        raise HTTPException(status_code=503, detail="No LLM provider configured on the server.")
    try:
        page = website.extract_website(url)
    except website.WebsiteError as e:
        raise HTTPException(status_code=e.status, detail=str(e))
    source_url = website.canonicalize_web_url(page["final_url"])
    recipe_data = parse_with_llm(page["raw_text"], "", language, source="website")
    if not recipe_has_content(recipe_data):
        logger.info(f"No recipe found on web page {source_url} (structured={page['structured']})")
        raise HTTPException(status_code=422, detail="No recipe found on this page.")
    recipe_data["video_id"] = None
    recipe_data["source_url"] = source_url
    recipe_data["language"] = normalize_language(language)
    recipe_data["image_url"] = page["image"] or None
    logger.info(f"Extraction succeeded via website ({'json-ld' if page['structured'] else 'page text'}) for {source_url}")
    return recipe_data


class TranslateIngredient(BaseModel):
    item: str = ""
    amount: Optional[str] = ""
    unit: Optional[str] = ""
    group: Optional[str] = ""


class TranslateRecipe(BaseModel):
    title: str = ""
    description: Optional[str] = ""
    ingredients: List[TranslateIngredient] = []
    instructions: List[str] = []
    prep_time: Optional[str] = None
    cook_time: Optional[str] = None
    servings: Optional[str] = None


class TranslateRequest(BaseModel):
    recipe: TranslateRecipe
    language: str = "en"


# Generous for one recipe, small enough that this can't be used as a free
# general-purpose translation API.
MAX_TRANSLATE_CHARS = 20000

TRANSLATED_TEXT_FIELDS = ("title", "description", "prep_time", "cook_time", "servings")


def translated_group_names(orig_ings: list, new_ings: list) -> dict:
    """Original group name -> translated name, keeping groups apart.

    A translation is only used when it is a real name ("Main" is the app's
    default group and is never translated, nor used as a translation) and no
    other group already maps to it; otherwise the original name is kept.
    """
    names: dict = {}
    for orig, new in zip(orig_ings, new_ings):
        group = orig.get("group") or ""
        if not group or group == "Main" or group in names:
            continue
        value = new.get("group")
        value = value.strip() if isinstance(value, str) else ""
        if value and value.lower() != "main":
            names[group] = value
    taken: dict = {}
    for group, value in list(names.items()):
        if value.lower() in taken:
            names[group] = group
            names[taken[value.lower()]] = taken[value.lower()]
        else:
            taken[value.lower()] = group
    return names


def merge_translation(original: dict, translated: dict) -> dict:
    """The translated text fields laid over the original's structure.

    Amounts and the number and order of ingredients and steps come from the
    original, so a model that drops, merges or reorders lines can't silently
    change the recipe; it can only change wording.
    """
    out = {}
    for key in TRANSLATED_TEXT_FIELDS:
        value = translated.get(key) if isinstance(translated, dict) else None
        out[key] = value if isinstance(value, str) and value.strip() else original.get(key)

    orig_ings = original.get("ingredients") or []
    new_ings = translated.get("ingredients") if isinstance(translated, dict) else None
    if not isinstance(new_ings, list) or len(new_ings) != len(orig_ings):
        new_ings = [{}] * len(orig_ings)
    new_ings = [n if isinstance(n, dict) else {} for n in new_ings]

    ingredients = []
    for orig, new in zip(orig_ings, new_ings):
        merged = dict(orig)
        for key in ("item", "unit"):
            value = new.get(key)
            if isinstance(value, str) and (value.strip() or not orig.get(key)):
                merged[key] = value
        ingredients.append(merged)

    # Groups are renamed, never regrouped: one translated name per original
    # group, applied to all its ingredients. Models sometimes put every
    # ingredient back in "Main", which merged "Dough" and "Filling" into one
    # list; the grouping now always comes from the original.
    group_names = translated_group_names(orig_ings, new_ings)
    for merged in ingredients:
        group = merged.get("group") or ""
        if group:
            merged["group"] = group_names.get(group, group)
    out["ingredients"] = ingredients

    orig_steps = original.get("instructions") or []
    new_steps = translated.get("instructions") if isinstance(translated, dict) else None
    if (isinstance(new_steps, list) and len(new_steps) == len(orig_steps)
            and all(isinstance(x, str) and x.strip() for x in new_steps)):
        out["instructions"] = new_steps
    else:
        out["instructions"] = list(orig_steps)
    return out


def _translate_prompt(recipe: dict, language: str) -> str:
    target = "Dutch (Nederlands)" if language == "nl" else "English"
    units = ('Use Dutch cooking words and units ("eetlepel", "theelepel", "teentje", '
             '"10 minuten", "4 personen").' if language == "nl" else
             'Use plain English cooking words ("tablespoon", "teaspoon", "clove", '
             '"10 mins", "4 people").')
    return f"""Translate this recipe into {target}. If a field is already in {target}, keep it as it is.

RULES:
1. Translate the wording only. Keep every amount and number exactly as given. Keep metric units.
2. Keep exactly the same number of ingredients and instructions, in the same order. Never merge, split, add or drop lines.
   An empty "unit" stays empty; never fill in "piece", "pcs" or "stuk".
3. {units}
4. Ingredient groups are short headings: translate them too, except "Main", which stays "Main".
5. Return ONLY a JSON object with the same keys and structure as the input.

Recipe JSON:
{json.dumps(recipe, ensure_ascii=False)}
"""


@app.post("/translate-recipe")
def translate_recipe(request: TranslateRequest, _rl: None = Depends(rate_limit)):
    if not (os.getenv("GEMINI_API_KEY") or os.getenv("GROQ_API_KEY")):
        raise HTTPException(status_code=503, detail="No LLM provider configured on the server.")
    language = normalize_language(request.language)
    original = request.recipe.model_dump()
    if len(json.dumps(original, ensure_ascii=False)) > MAX_TRANSLATE_CHARS:
        raise HTTPException(status_code=413, detail="This recipe is too long to translate.")
    try:
        translated = generate_json(
            _translate_prompt(original, language),
            "You are a JSON-only API. You must return a valid JSON object and nothing else.",
        )
    except HTTPException:
        raise
    except Exception as e:
        raise_if_quota(e)
        logger.error(f"Translation failed: {e}")
        raise HTTPException(
            status_code=500,
            detail="The recipe AI is unavailable right now. Please try again in a moment.",
        )
    result = merge_translation(original, translated if isinstance(translated, dict) else {})
    result["language"] = language
    return result


class NutritionIngredient(BaseModel):
    item: str = ""
    amount: Optional[str] = ""
    unit: Optional[str] = ""


class NutritionRecipe(BaseModel):
    id: str
    title: str = ""
    servings: Optional[str] = None
    ingredients: List[NutritionIngredient] = []


class NutritionRequest(BaseModel):
    recipes: List[NutritionRecipe] = []


MAX_NUTRITION_BATCH = 8
MAX_NUTRITION_CHARS = 12000


def clean_nutrition(raw: dict) -> Optional[dict]:
    """Per-serving numbers from the model, or None when they make no sense.

    The model sometimes gets the calories wrong while the macros are right (or
    the other way round). Calories are recomputed from the macros (4/4/9 kcal
    per gram) when the two disagree by more than a third, since three grams
    are harder to get wrong than one sum.
    """
    if not isinstance(raw, dict):
        return None

    def num(key: str, high: float) -> Optional[float]:
        try:
            v = float(raw.get(key))
        except (TypeError, ValueError):
            return None
        return v if 0 <= v <= high else None

    protein, carbs, fat = num("protein", 400), num("carbs", 600), num("fat", 300)
    kcal = num("kcal", 5000)
    if protein is None or carbs is None or fat is None:
        return None
    from_macros = protein * 4 + carbs * 4 + fat * 9
    if from_macros <= 0:
        return None
    if kcal is None or abs(kcal - from_macros) > from_macros / 3:
        kcal = from_macros
    servings = num("servings", 100)
    return {
        "kcal": int(round(kcal / 10) * 10),
        "protein": int(round(protein)),
        "carbs": int(round(carbs)),
        "fat": int(round(fat)),
        "servings": int(round(servings)) if servings else None,
    }


def _nutrition_prompt(recipes: List[dict]) -> str:
    listing = json.dumps(recipes, ensure_ascii=False)
    return f"""Estimate the nutrition PER SERVING for each recipe below, from its ingredients and amounts.

RULES:
1. Use standard nutrition values for the raw ingredients; count oil, butter, sugar and sauces.
2. Divide by the number of servings given. If "servings" is missing or unclear, decide a sensible number of servings for the amounts and report it.
3. Ingredients without an amount ("to taste", garnish) count as a small amount.
4. Round: kcal to 10, grams to whole numbers.
5. Return ONLY JSON: {{"results": [{{"id": "<id as given>", "servings": <number>, "kcal": <number>, "protein": <grams>, "carbs": <grams>, "fat": <grams>}}]}}

Recipes:
{listing}
"""


@app.post("/estimate-nutrition")
def estimate_nutrition(request: NutritionRequest, _rl: None = Depends(rate_limit)):
    if not (os.getenv("GEMINI_API_KEY") or os.getenv("GROQ_API_KEY")):
        raise HTTPException(status_code=503, detail="No LLM provider configured on the server.")
    if len(request.recipes) > MAX_NUTRITION_BATCH:
        raise HTTPException(status_code=413, detail="Too many recipes in one request.")
    recipes = [
        {
            "id": r.id,
            "title": r.title[:120],
            "servings": (r.servings or "")[:40] or None,
            "ingredients": [
                " ".join(x for x in [(i.amount or "").strip(), (i.unit or "").strip(), i.item.strip()] if x)[:120]
                for i in r.ingredients[:40] if i.item.strip()
            ],
        }
        for r in request.recipes
    ]
    recipes = [r for r in recipes if r["ingredients"]]
    if not recipes:
        return {"results": []}
    if len(json.dumps(recipes, ensure_ascii=False)) > MAX_NUTRITION_CHARS:
        raise HTTPException(status_code=413, detail="These recipes are too long to estimate at once.")
    try:
        data = generate_json(
            _nutrition_prompt(recipes),
            "You are a JSON-only API and a careful nutritionist. Return a valid JSON object and nothing else.",
        )
    except HTTPException:
        raise
    except Exception as e:
        raise_if_quota(e)
        logger.error(f"Nutrition estimate failed: {e}")
        raise HTTPException(
            status_code=500,
            detail="The recipe AI is unavailable right now. Please try again in a moment.",
        )
    wanted = {r["id"] for r in recipes}
    results = []
    for item in (data.get("results") if isinstance(data, dict) else None) or []:
        if not isinstance(item, dict) or item.get("id") not in wanted:
            continue
        cleaned = clean_nutrition(item)
        if cleaned:
            results.append({"id": item["id"], **cleaned})
            wanted.discard(item["id"])
    return {"results": results}


MAX_PASTED_CHARS = 15000


class PastedRecipeRequest(BaseModel):
    text: str
    language: str = "en"
    # Where the text came from. Kept as the source; never fetched.
    source_url: Optional[str] = None
    image_url: Optional[str] = None


@app.post("/parse-recipe-text")
def parse_recipe_text(request: PastedRecipeRequest, _rl: None = Depends(rate_limit)):
    """A recipe from text the user copied, from any app or page they can read."""
    text = request.text.strip()
    if len(text) < 30:
        raise HTTPException(status_code=422, detail="This text is too short for a recipe.")
    recipe_data = parse_with_llm(text[:MAX_PASTED_CHARS], "", request.language, source="website")
    if not recipe_has_content(recipe_data):
        raise HTTPException(status_code=422, detail="No recipe found in this text.")

    def web_link(value: Optional[str]) -> Optional[str]:
        value = (value or "").strip()
        return value if len(value) <= 2000 and website.is_web_url(value) else None

    source = web_link(request.source_url)
    recipe_data["video_id"] = None
    recipe_data["source_url"] = website.canonicalize_web_url(source) if source else None
    recipe_data["image_url"] = web_link(request.image_url)
    recipe_data["language"] = normalize_language(request.language)
    return recipe_data


class CreateRecipeRequest(BaseModel):
    wish: str = ""
    moods: List[str] = []
    have: str = ""
    avoid: str = ""
    people: int = 2
    not_like: List[str] = []
    language: str = "en"


@app.post("/create-recipe")
def create_recipe(request: CreateRecipeRequest, _rl: None = Depends(rate_limit)):
    """A new recipe for what the reader feels like, or from what is in the kitchen."""
    def tidy(value: str, limit: int) -> str:
        return " ".join((value or "").split())[:limit]

    wish = tidy(", ".join([*request.moods[:12], request.wish]).strip(", "), 600)
    have = tidy(request.have, 600)
    lines = [f"Wish: {wish or 'surprise me with something good for dinner'}"]
    if have:
        lines.append(f"Use mainly what is in the kitchen (not everything has to be used; few extras): {have}")
    if tidy(request.avoid, 400):
        lines.append(f"Must not contain: {tidy(request.avoid, 400)}")
    lines.append(f"Servings: {max(1, min(request.people or 2, 20))}")
    others = [tidy(t, 80) for t in request.not_like[:30] if tidy(t, 80)]
    if others:
        lines.append("Already in the cookbook, so make something different: " + "; ".join(others))

    recipe_data = parse_with_llm("\n".join(lines), "", request.language, source="wish")
    if not recipe_has_content(recipe_data):
        raise HTTPException(status_code=422, detail="Could not make a recipe from this. Describe a dish, a flavour or ingredients.")
    recipe_data["video_id"] = None
    recipe_data["source_url"] = None
    recipe_data["image_url"] = None
    recipe_data["language"] = normalize_language(request.language)
    tags = recipe_data.get("tags")
    recipe_data["tags"] = [*(tags if isinstance(tags, list) else []), "AI recipe"]
    return recipe_data


MAX_SCAN_IMAGES = 4
MAX_SCAN_BYTES = 6_000_000  # all pages together, decoded


class ScanRequest(BaseModel):
    # JPEG, PNG or WebP pages in reading order, base64 without the data: prefix.
    images: List[str]
    language: str = "en"


def _scan_prompt(language: str) -> str:
    return f"""
        The images are photos of recipes on paper: handwritten, printed, or cut from a magazine. Several images are pages in reading order. Read them carefully and return every recipe on them.

        RULES:
        1. Be faithful to the paper. Never add, drop or "improve" an ingredient or a step, and never guess an amount: if none is written, leave "amount" empty.
        2. METRIC units (ml, l, g, kg); convert cups, ounces and pounds, and old Dutch measures: "ons" = 100 g, "pond" = 500 g, "half pond" = 250 g. Keep spoons as "tsp" and "tbsp" ("theelepel"/"tl" = tsp, "eetlepel"/"el" = tbsp) and keep "kopje", "scheut", "snufje" as written. For a plain count leave "unit" empty; never use "piece" or "stuk".
        3. Group ingredients by component only when the paper does. Default group is "Main".
        4. Use the whole recipe: follow it across pages and columns. Ignore other text, page numbers and crossed-out words.
        5. Tags: assign ALL that apply from:
           - Meal: "Breakfast" "Brunch" "Lunch" "Dinner" "Snack" "Dessert" "Appetizer" "Drink"
           - Dish: "Airfryer" "BBQ" "Slow Cooker" "Pasta" "Pizza" "Burger" "Sandwich" "Wrap" "Tacos" "Salad" "Bowl" "Soup" "Stew" "Curry" "Rice" "Meat" "Fish" "Chicken" "Vegetarian" "Vegan" "Low-Carb" "High-Protein" "Smoothie" "Cocktail" "Sauce" "Side"
           - Extra: "Healthy" "Quick" "Spicy" "Traditional" "One-Pan" etc. if clearly applicable
        {_language_rule(language)}
        7. "unclear": the words or amounts you could not read with certainty, as you read them, with a few words around them. Empty when everything was clear.
        8. If there is no recipe on the images, return {{"recipes": []}}.

        Return ONLY a valid JSON object:
        {{"recipes": [{{
            "title": "string", "description": "string (one sentence; empty if the paper says nothing about the dish)",
            "ingredients": [{{"item": "string", "amount": "string", "unit": "string", "group": "string"}}],
            "instructions": ["string"],
            "prep_time": "string or empty", "cook_time": "string or empty", "servings": "string or empty",
            "tags": ["string"], "unclear": ["string"]
        }}]}}
        """


def _image_type(data: bytes) -> Optional[str]:
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


def _read_scans(pages: list, prompt: str) -> dict:
    """The better model first: handwriting is where the light one slips."""
    client = genai.Client(api_key=os.getenv("GEMINI_API_KEY"))
    contents = [prompt, *(types.Part.from_bytes(data=d, mime_type=m) for d, m in pages)]
    last: Optional[Exception] = None
    for model in dict.fromkeys([GEMINI_VIDEO_MODEL, GEMINI_MODEL]):
        try:
            response = client.models.generate_content(
                model=model, contents=contents,
                config=types.GenerateContentConfig(temperature=0, response_mime_type="application/json"),
            )
            return json.loads(extract_json_object(response.text or "") or "")
        except Exception as e:
            last = e
            logger.warning(f"Scan with {model} failed: {type(e).__name__}: {str(e)[:200]}")
    raise_if_quota(last)
    raise HTTPException(status_code=503, detail="The recipe AI is unavailable right now. Please try again in a moment.")


@app.post("/scan-recipe")
def scan_recipe(request: ScanRequest, _rl: None = Depends(rate_limit)):
    """Recipes from photos of paper. The photos are read and not kept."""
    if not os.getenv("GEMINI_API_KEY"):
        raise HTTPException(status_code=503, detail="No LLM provider configured on the server.")
    if not 1 <= len(request.images) <= MAX_SCAN_IMAGES:
        raise HTTPException(status_code=422, detail=f"Send 1 to {MAX_SCAN_IMAGES} photos at a time.")
    if sum(len(i) for i in request.images) > MAX_SCAN_BYTES * 4 // 3 + 16:
        raise HTTPException(status_code=413, detail="These photos are too large.")
    pages = []
    for image in request.images:
        try:
            data = base64.b64decode(image, validate=True)
        except ValueError:
            data = b""
        kind = _image_type(data)
        if not kind:
            raise HTTPException(status_code=422, detail="This file is not a photo the app can read.")
        pages.append((data, kind))

    found = _read_scans(pages, _scan_prompt(request.language)).get("recipes")
    # Handwritten recipes often list only the ingredients; those count too.
    recipes = [r for r in (found if isinstance(found, list) else []) if isinstance(r, dict) and r.get("ingredients")]
    if not recipes:
        raise HTTPException(status_code=422, detail="No recipe found in this photo. Try again closer, in good light.")
    for r in recipes:
        r["video_id"] = r["source_url"] = r["image_url"] = None
        r["title"] = r.get("title") or ("Recept" if normalize_language(request.language) == "nl" else "Recipe")
        r["instructions"] = r.get("instructions") or []
        r["language"] = normalize_language(request.language)
        r["unclear"] = [str(u)[:120] for u in (r.get("unclear") if isinstance(r.get("unclear"), list) else [])][:12]
    return {"recipes": recipes}


@app.post("/extract-recipe")
def extract_recipe(request: ExtractRequest, _rl: None = Depends(rate_limit)):
    if not is_platform_url(request.url) and website.is_web_url(request.url):
        return extract_website_recipe(request.url.strip(), request.language)
    # Validate the URL before anything else, so a bad link reports a bad link.
    safe_url = canonicalize_source_url(assert_supported_url(request.url))

    if not (os.getenv("GEMINI_API_KEY") or os.getenv("GROQ_API_KEY")):
        raise HTTPException(status_code=503, detail="No LLM provider configured on the server.")
    groq_api_key = os.getenv("GROQ_API_KEY")
    if not groq_api_key:
        logger.warning("Groq API key not found. Audio transcription will not work.")

    vid = video_id_from_url(safe_url)

    def finalize(recipe_data: dict, thumbnail_url, source: str):
        recipe_data["video_id"] = vid
        recipe_data["source_url"] = safe_url
        recipe_data["language"] = normalize_language(request.language)
        recipe_data["image_url"] = rehost_thumbnail(thumbnail_url, vid or safe_url)
        logger.info(f"Extraction succeeded via {source} for {safe_url}")
        return recipe_data

    # --- STAGE 1: caption + subtitles (no audio download) ---
    raw_text, thumbnail_url, _ = get_video_data(safe_url, extract_audio=False)
    recipe_data = parse_with_llm(raw_text, "", request.language)
    if recipe_has_content(recipe_data):
        return finalize(recipe_data, thumbnail_url, "caption/subtitles")

    # The caption alone had no recipe in it. Previously the pipeline stopped
    # here whenever the text merely *looked* long enough, so audio and video
    # were never consulted. Escalation is now driven by the parse result.
    logger.info(f"No recipe from caption/subtitles for {safe_url}; escalating to audio")

    # YouTube: the description had no recipe in it, but the video may.
    if _is_youtube(safe_url) and "[RECIPE AS SHOWN IN THE VIDEO]" not in raw_text:
        watched = youtube_recipe_via_gemini(safe_url)
        if watched:
            recipe_data = parse_with_llm(f"{raw_text}\n\n[RECIPE AS SHOWN IN THE VIDEO]:\n{watched}", "", request.language)
            if recipe_has_content(recipe_data):
                return finalize(recipe_data, thumbnail_url, "gemini video")

    # --- STAGE 2: audio transcript via Whisper ---
    transcript = ""
    try:
        _, _, audio_path = get_video_data(safe_url, extract_audio=True)
        if audio_path and groq_api_key:
            transcript = transcribe_audio(audio_path, groq_api_key) or ""
        elif audio_path:
            # transcribe_audio() is what deletes the download, so without a Groq
            # key the mp3 stayed in /tmp forever - and the free instance has a
            # small disk. Whisper is optional; the pipeline continues to vision.
            logger.info("No GROQ_API_KEY; discarding downloaded audio without transcribing")
            try:
                os.remove(audio_path)
            except OSError as e:
                logger.warning(f"Could not remove {audio_path}: {e}")
    except Exception as e:
        logger.warning(f"Audio extraction failed: {e}")

    if transcript.strip():
        raw_text += f"\n\n[AUDIO TRANSCRIPT]:\n{transcript.strip()}"
        recipe_data = parse_with_llm(raw_text, "", request.language)
        if recipe_has_content(recipe_data):
            return finalize(recipe_data, thumbnail_url, "audio transcript")
        logger.info("Audio transcript still yielded no recipe; escalating to vision")

    # --- STAGE 3: direct video download -> frames + audio -> vision ---
    added_visual = False
    work_dir = tempfile.mkdtemp(prefix="vision_")
    try:
        headers = {"User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 14_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/14.0 Mobile/15E148 Safari/604.1"}

        # Instagram's post page is login-walled, so scraping it for a video URL
        # never worked. The embed page we can already read exposes one directly.
        direct_url = None
        if _is_instagram(safe_url):
            direct_url = instagram_page_extract(safe_url).get("video_url") or None
            if direct_url:
                logger.info("Instagram: using embed-page video URL for audio/vision")
        if not direct_url:
            html_resp = requests.get(safe_url, headers=headers, timeout=10)
            if html_resp.status_code == 200:
                direct_url = extract_direct_video_url(safe_url, html_resp.text)

        if direct_url and is_safe_media_url(direct_url):
            temp_vid_path = os.path.join(work_dir, "video.mp4")
            # cdninstagram rejects requests without a plausible browser
            # Referer/UA pair.
            vid_resp = requests.get(
                direct_url, stream=True, timeout=60,
                headers={**headers, "Referer": "https://www.instagram.com/"})
            downloaded = 0
            with open(temp_vid_path, "wb") as f:
                for chunk in vid_resp.iter_content(chunk_size=8192):
                    downloaded += len(chunk)
                    if downloaded > MAX_VIDEO_BYTES:
                        raise Exception("Video exceeds size limit; aborting vision fallback.")
                    f.write(chunk)

            # Audio straight from the downloaded file, in case stage 2's
            # yt-dlp audio download was the part that failed.
            if groq_api_key and not transcript.strip():
                temp_audio_path = os.path.join(work_dir, "audio.mp3")
                subprocess.run(
                    ["ffmpeg", "-i", temp_vid_path, "-vn", "-acodec", "libmp3lame", "-y", temp_audio_path],
                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=120,
                )
                if os.path.exists(temp_audio_path):
                    t2 = transcribe_audio(temp_audio_path, groq_api_key)
                    if t2 and t2.strip():
                        raw_text += f"\n\n[AUDIO TRANSCRIPT]:\n{t2.strip()}"
                        added_visual = True

            frames = extract_frames(temp_vid_path)
            visual_desc = analyze_visuals_with_gemini(frames, os.getenv("GEMINI_API_KEY") or "")
            if visual_desc and visual_desc.strip():
                raw_text += visual_desc
                added_visual = True
    except Exception as e_vision:
        logger.warning(f"Vision fallback failed: {e_vision}")
    finally:
        shutil.rmtree(work_dir, ignore_errors=True)

    if added_visual:
        recipe_data = parse_with_llm(raw_text, "", request.language)

    if not recipe_has_content(recipe_data):
        logger.info(f"No recipe could be extracted from {safe_url} after all stages")
        if _is_tiktok(safe_url) and tiktok_served_empty(raw_text):
            # TikTok gave us its empty shell on every route, so we never saw
            # the video at all. Saying "no recipe" would be wrong and would
            # tempt the user to save an empty card; this is worth a retry.
            raise HTTPException(status_code=503, detail=TIKTOK_EMPTY_DETAIL)
    return finalize(recipe_data, thumbnail_url, "vision/final")


class BackgroundImportRequest(BaseModel):
    urls: List[str]
    # user_id is intentionally NOT accepted from the body. It is derived from the
    # verified Firebase ID token, otherwise anyone could write into any cookbook.


MAX_BACKGROUND_URLS = int(os.getenv("MAX_BACKGROUND_URLS", "50"))


def _job_ref(user_id: str, job_id: str):
    return db.collection("import_jobs").document(f"{user_id}_{job_id}")


def process_collection_background_worker(urls: List[str], user_id: str, job_id: str):
    """Runs in FastAPI's threadpool (this is a sync function on purpose).

    The previous version was `async def` but performed blocking yt-dlp, requests
    and Firestore calls directly on the event loop, which froze the entire
    server - health checks included - for the duration of every import.
    """
    if not db:
        logger.error("Database not initialized, cannot process background import.")
        return

    gemini_api_key = os.getenv("GEMINI_API_KEY")
    if not gemini_api_key:
        logger.error("Gemini API key missing for background import.")
        return

    job = _job_ref(user_id, job_id)
    total = len(urls)
    done = failed = skipped = 0
    try:
        job.set({
            "user_id": user_id, "status": "running", "total": total,
            "done": 0, "failed": 0, "skipped": 0,
            "started_at": time.time() * 1000, "updated_at": time.time() * 1000,
        })
    except Exception as e:
        logger.warning(f"Could not create job doc: {e}")

    for idx, url in enumerate(urls):
        try:
            logger.info(f"Background Import: Processing {idx+1}/{total} - {url}")
            safe_url = canonicalize_source_url(assert_supported_url(url))
            vid = video_id_from_url(safe_url)

            # Deterministic doc ID: re-importing overwrites rather than
            # duplicating, and no composite index is required.
            doc_id = stable_recipe_id(user_id, vid, safe_url)
            if db.collection("recipes").document(doc_id).get().exists:
                skipped += 1
                logger.info(f"Background Import: Skipped {url} (already exists)")
                continue

            raw_text, thumbnail_url, _ = get_video_data(safe_url, extract_audio=False)
            recipe_data = parse_with_llm(raw_text, gemini_api_key)

            if not recipe_data.get("ingredients"):
                failed += 1
                logger.warning(f"Background Import: Skipped {url} (no ingredients found)")
                continue
            title = recipe_data.get("title") or ""
            if title == "No Recipe Found" or "TikTok - Make Your Day" in title:
                failed += 1
                logger.warning(f"Background Import: Skipped {url} (dummy title)")
                continue

            recipe_doc = {
                "user_id": user_id,
                "title": title,
                "description": recipe_data.get("description", ""),
                "ingredients": recipe_data.get("ingredients", []),
                "instructions": recipe_data.get("instructions", []),
                "tags": recipe_data.get("tags", []),
                "image_url": rehost_thumbnail(thumbnail_url, vid or safe_url),
                "prep_time": recipe_data.get("prep_time"),
                "cook_time": recipe_data.get("cook_time"),
                "servings": recipe_data.get("servings"),
                "source_url": safe_url,
                "video_id": vid,
                "created_at": time.time() * 1000,
            }
            db.collection("recipes").document(doc_id).set(recipe_doc)
            done += 1
            logger.info(f"Background Import: Saved {recipe_doc['title']}")
        except Exception as e:
            failed += 1
            logger.error(f"Background Import: Error processing {url}: {e}")

        try:
            job.update({"done": done, "failed": failed, "skipped": skipped,
                        "updated_at": time.time() * 1000})
        except Exception:
            pass
        time.sleep(float(os.getenv("IMPORT_DELAY_SECONDS", "4.5")))

    try:
        job.update({"status": "finished", "done": done, "failed": failed,
                    "skipped": skipped, "finished_at": time.time() * 1000})
    except Exception:
        pass


@app.post("/import-collection-background")
def import_collection_background(
    request: BackgroundImportRequest,
    background_tasks: BackgroundTasks,
    user_id: str = Depends(require_user),
):
    """Server-side import. NOTE: on Render's free plan the instance sleeps after
    ~15 minutes without inbound traffic, so long imports will not finish here.
    The web client drives imports itself and only uses this as a fallback."""
    if not db:
        raise HTTPException(status_code=503, detail="Database is not configured on the server.")
    urls = [u for u in request.urls if u][:MAX_BACKGROUND_URLS]
    if not urls:
        raise HTTPException(status_code=400, detail="No URLs supplied.")

    job_id = uuid.uuid4().hex[:12]
    background_tasks.add_task(process_collection_background_worker, urls, user_id, job_id)
    return {
        "status": "started",
        "job_id": job_id,
        "accepted": len(urls),
        "job_path": f"import_jobs/{user_id}_{job_id}",
    }


# --- Sharing with another account ------------------------------------------
# A share link that waits in the other person's app. Written and read here with
# the Admin SDK, so the collection stays closed to browsers.

SHARE_TOKEN_RE = re.compile(r"^[0-9a-f]{32}$")
EMAIL_RE = re.compile(r"^[^@\s/]{1,64}@[^@\s/]+\.[^@\s/]{2,}$")
MAX_WAITING_PER_SENDER = 20


class SendShareRequest(BaseModel):
    email: str
    token: str
    count: int = 1


class DismissShareRequest(BaseModel):
    id: str


def _inbox():
    if not db:
        raise HTTPException(status_code=503, detail="Database is not configured on the server.")
    return db.collection("share_inbox")


def _waiting(email: str) -> list:
    """The shares waiting for this address; expired ones are cleared on the way."""
    now = int(time.time() * 1000)
    waiting = []
    for snap in _inbox().where("to", "==", email).limit(200).stream():
        item = snap.to_dict() or {}
        if item.get("expires_at", 0) <= now:
            snap.reference.delete()
        else:
            waiting.append((snap.id, item))
    return sorted(waiting, key=lambda x: -x[1].get("created_at", 0))


@app.post("/send-share")
def send_share(request: SendShareRequest, me: dict = Depends(require_account), _rl: None = Depends(rate_limit)):
    """Puts one of the caller's share links in another person's app. The answer is
    the same whether or not that address has an account, so it reveals nothing."""
    to = request.email.strip().lower()
    if not EMAIL_RE.match(to) or len(to) > 200:
        raise HTTPException(status_code=422, detail="That is not a valid email address.")
    if to == me["email"]:
        raise HTTPException(status_code=422, detail="That is your own email address.")
    inbox = _inbox()
    link = db.collection("shared_links").document(request.token).get() if SHARE_TOKEN_RE.match(request.token) else None
    shared = link.to_dict() if link is not None and link.exists else None
    if not shared or shared.get("created_by") != me["uid"]:
        raise HTTPException(status_code=404, detail="Share link not found or expired.")
    if sum(1 for _, x in _waiting(to) if x.get("from_uid") == me["uid"]) >= MAX_WAITING_PER_SENDER:
        raise HTTPException(status_code=429, detail="This person still has many of your shares waiting.")
    key = hashlib.sha256(f"{to}|{request.token}".encode("utf-8")).hexdigest()[:40]
    inbox.document(key).set({
        "to": to,
        "from_uid": me["uid"],
        "from_name": me["name"] or me["email"],
        "from_email": me["email"],
        "token": request.token,
        "count": max(1, min(request.count, 100_000)),
        "created_at": int(time.time() * 1000),
        "expires_at": int(shared.get("expires_at") or 0),
    })
    return {"sent": True}


@app.post("/share-inbox")
def share_inbox(me: dict = Depends(require_account), _rl: None = Depends(rate_limit)):
    fields = ("from_name", "from_email", "token", "count", "created_at")
    return {"items": [{"id": i, **{f: x.get(f) for f in fields}} for i, x in _waiting(me["email"])]}


@app.post("/share-inbox/dismiss")
def dismiss_share(request: DismissShareRequest, me: dict = Depends(require_account), _rl: None = Depends(rate_limit)):
    inbox = _inbox()
    if re.match(r"^[0-9a-f]{40}$", request.id):
        snap = inbox.document(request.id).get()
        if snap.exists and (snap.to_dict() or {}).get("to") == me["email"]:
            snap.reference.delete()
    return {"ok": True}


# --- Thumbnail resolver ----------------------------------------------------
# TikTok CDN thumbnail URLs are signed and expire, so any image_url captured at
# import time rots within days (verified: old URLs return 403). Rather than
# re-hosting them - which needs Cloud Storage, and therefore a Blaze plan - we
# re-resolve the current thumbnail on demand via oEmbed and redirect to it.
# Thumbnails become self-healing at no cost.

THUMB_RATE_LIMIT_PER_MIN = int(os.getenv("THUMB_RATE_LIMIT_PER_MIN", "300"))
THUMB_TTL_SECONDS = int(os.getenv("THUMB_TTL_SECONDS", "3600"))
THUMB_CACHE_MAX = int(os.getenv("THUMB_CACHE_MAX", "5000"))
_THUMB_CACHE: dict = {}
_THUMB_HITS: dict = defaultdict(deque)
VIDEO_ID_RE = re.compile(r"^\d{5,32}$")
YOUTUBE_ID_RE = re.compile(r"^[A-Za-z0-9_-]{11}$")


def thumb_rate_limit(request: Request) -> None:
    """Separate, higher budget from the main API limiter: one cookbook page
    legitimately requests dozens of thumbnails at once."""
    identity = client_ip(request)
    now = time.time()
    with _RATE_LOCK:
        over = _bucket_hit(_THUMB_HITS, identity, THUMB_RATE_LIMIT_PER_MIN, now)
    if over:
        raise HTTPException(status_code=429, detail="Too many thumbnail requests.")


TIKTOK_EMBED_STATE_RE = re.compile(
    r'<script id="__FRONTITY_CONNECT_STATE__"[^>]*>(.*?)</script>', re.S)


def tiktok_embed_cover(page: str) -> Optional[str]:
    """The video's cover image from a TikTok embed page (/embed/v2/<id>)."""
    m = TIKTOK_EMBED_STATE_RE.search(page or "")
    if not m:
        return None
    try:
        state = json.loads(m.group(1))
    except ValueError:
        return None
    pages = ((state.get("source") or {}).get("data") or {}) if isinstance(state, dict) else {}
    for entry in pages.values() if isinstance(pages, dict) else []:
        infos = ((entry or {}).get("videoData") or {}).get("itemInfos") or {} if isinstance(entry, dict) else {}
        for key in ("covers", "coversOrigin", "coversDynamic"):
            for url in infos.get(key) or []:
                if isinstance(url, str) and url.startswith("https://"):
                    return url
    return None


def resolve_tiktok_thumbnail(video_id: str) -> Optional[str]:
    """oEmbed resolves from the video id alone, so the uploader handle can be a
    placeholder - which matters because legacy recipes never stored one.

    TikTok's oEmbed stopped returning thumbnail_url in October 2026, so the
    embed page, which still carries the cover, is the fallback."""
    try:
        r = requests.get(
            "https://www.tiktok.com/oembed",
            params={"url": f"https://www.tiktok.com/@_/video/{video_id}"},
            headers={"User-Agent": "Mozilla/5.0"},
            timeout=8,
        )
        if r.status_code == 200:
            url = r.json().get("thumbnail_url")
            if url:
                return url
    except Exception as e:
        logger.warning(f"Thumbnail oEmbed failed for {video_id}: {e}")
    try:
        r = requests.get(
            f"https://www.tiktok.com/embed/v2/{video_id}",
            headers={"User-Agent": ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                                   "(KHTML, like Gecko) Chrome/126.0 Safari/537.36"),
                     "Accept-Language": "en"},
            timeout=10,
        )
        if r.status_code == 200:
            return tiktok_embed_cover(r.text)
        logger.info(f"TikTok embed page for {video_id} answered {r.status_code}")
    except Exception as e:
        logger.warning(f"Thumbnail embed fetch failed for {video_id}: {e}")
    return None


@app.get("/thumbnail")
def thumbnail(video_id: str, _rl: None = Depends(thumb_rate_limit)):
    # YouTube ids (11 chars, contain letters) map to a stable, predictable
    # thumbnail URL - no resolving or caching needed. TikTok ids are numeric.
    if not VIDEO_ID_RE.match(video_id or ""):
        if YOUTUBE_ID_RE.match(video_id or ""):
            return RedirectResponse(
                f"https://i.ytimg.com/vi/{video_id}/hqdefault.jpg",
                status_code=302,
                headers={"Cache-Control": "public, max-age=86400"},
            )
        raise HTTPException(status_code=400, detail="Invalid video id.")

    now = time.time()
    with _RATE_LOCK:
        cached = _THUMB_CACHE.get(video_id)
        if cached and cached[1] > now:
            resolved = cached[0]
        else:
            resolved = None

    if resolved is None:
        resolved = resolve_tiktok_thumbnail(video_id)
        if not resolved or not is_safe_media_url(resolved):
            raise HTTPException(status_code=404, detail="No thumbnail available.")
        with _RATE_LOCK:
            _THUMB_CACHE[video_id] = (resolved, now + THUMB_TTL_SECONDS)
            if len(_THUMB_CACHE) > THUMB_CACHE_MAX:
                # Expired entries first. If none have expired - entirely possible
                # with a 1h TTL and a few large cookbooks in the same hour - fall
                # back to evicting the entries closest to expiry, or the cap does
                # not hold and this grows without bound.
                stale = [k for k, v in _THUMB_CACHE.items() if v[1] <= now]
                if not stale:
                    stale = [
                        k for k, _ in sorted(_THUMB_CACHE.items(), key=lambda kv: kv[1][1])
                    ]
                # Trim to a tenth below the cap so this runs in batches rather
                # than on every insert once full.
                drop = len(_THUMB_CACHE) - THUMB_CACHE_MAX + max(1, THUMB_CACHE_MAX // 10)
                for k in stale[: max(1, drop)]:
                    _THUMB_CACHE.pop(k, None)

    # Redirect rather than proxy: the bytes never touch this instance, which
    # matters on a free plan with limited bandwidth.
    return RedirectResponse(
        resolved,
        status_code=302,
        headers={"Cache-Control": "public, max-age=1800"},
    )


@app.get("/debug/youtube")
def debug_youtube(url: str, _rl: None = Depends(rate_limit)):
    """Read-only diagnostic: what YouTube and Gemini return for a video here."""
    safe_url = assert_supported_url(url)
    if not _is_youtube(safe_url):
        raise HTTPException(status_code=400, detail="Not a YouTube URL.")
    page = youtube_page_extract(safe_url)
    text, errors = watch_youtube(safe_url)
    return {"resolved_url": safe_url, "page_description_chars": len(page["desc"]),
            "page_subtitle_chars": len(page["subtitles"]), "gemini_chars": len(text),
            "gemini_preview": text[:300], "gemini_errors": errors}


@app.get("/debug/instagram")
def debug_instagram(url: str, parse: bool = False, video: bool = False, _rl: None = Depends(rate_limit)):
    """Read-only diagnostic for Instagram extraction.

    Extraction failures are invisible from the client, which only ever sees
    "no recipe found" - and the embed page behaves differently for a browser
    than for this server, so the failure cannot be reproduced locally. This
    reports what Instagram actually returned here.

    Safe by construction: the URL goes through the same host allowlist as
    extraction (no SSRF), it is rate limited, it returns no credentials, and
    the caption is truncated to a preview.
    """
    safe_url = canonicalize_source_url(assert_supported_url(url))
    if not _is_instagram(safe_url):
        raise HTTPException(status_code=400, detail="Not an Instagram URL.")
    page = instagram_page_extract(safe_url)
    caption = page.get("desc") or ""
    result = {
        "resolved_url": safe_url,
        "diagnostics": page.get("diag", {}),
        "caption_chars": len(caption),
        "caption_preview": caption[:400],
        "thumbnail_found": bool(page.get("thumbnail")),
    }

    # ?parse=1 also runs the LLM step, so the whole chain can be checked end to
    # end. Extraction succeeding while parsing returns nothing looks identical
    # from the client - both surface as "no recipe found".
    # ?video=1 exercises the media path: download the CDN video the embed page
    # points at, pull the audio, and transcribe it. This is the only route to a
    # recipe for reels whose caption withholds it, and it cannot be tested from
    # a dev machine, so it needs to be checkable against production.
    if video:
        vinfo = {"video_url_found": bool(page.get("video_url"))}
        work = tempfile.mkdtemp(prefix="dbg_")
        try:
            vurl = page.get("video_url") or ""
            if vurl and is_safe_media_url(vurl):
                vp = os.path.join(work, "v.mp4")
                r = requests.get(vurl, stream=True, timeout=60, headers={
                    "User-Agent": _IG_UA, "Referer": "https://www.instagram.com/"})
                vinfo["http_status"] = r.status_code
                n = 0
                with open(vp, "wb") as f:
                    for chunk in r.iter_content(chunk_size=8192):
                        n += len(chunk)
                        if n > MAX_VIDEO_BYTES:
                            break
                        f.write(chunk)
                vinfo["downloaded_bytes"] = n
                if n > 0:
                    ap = os.path.join(work, "a.mp3")
                    subprocess.run(["ffmpeg", "-i", vp, "-vn", "-acodec", "libmp3lame", "-y", ap],
                                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=120)
                    vinfo["audio_extracted"] = os.path.exists(ap)
                    gk = os.getenv("GROQ_API_KEY")
                    if vinfo["audio_extracted"] and gk:
                        t = transcribe_audio(ap, gk) or ""
                        vinfo["transcript_chars"] = len(t)
                        vinfo["transcript_preview"] = t[:400]
            elif vurl:
                vinfo["error"] = "video URL failed the media-host allowlist"
        except Exception as e:
            vinfo["error"] = f"{type(e).__name__}: {e}"[:200]
        finally:
            shutil.rmtree(work, ignore_errors=True)
        result["video"] = vinfo

    if parse and caption:
        title = caption.split("\n")[0][:80] or "Instagram video"
        recipe = parse_with_llm(f"Title: {title}\nDescription: {caption}", "")
        result["parsed"] = {
            "title": recipe.get("title"),
            "ingredient_count": len(recipe.get("ingredients") or []),
            "instruction_count": len(recipe.get("instructions") or []),
            "tags": recipe.get("tags") or [],
            "has_content": recipe_has_content(recipe),
        }
    return result


@app.get("/")
def health_check():
    return {
        "status": "ok",
        "service": "Social Recipe Extractor",
        # Booleans only - never the key values themselves.
        "providers": {
            "gemini": bool(os.getenv("GEMINI_API_KEY")),
            "groq": bool(os.getenv("GROQ_API_KEY")),
            "firebase_admin": bool(firebase_admin._apps),
            "ytdlp_cookies": bool(_YTDLP_COOKIE_FILE),
            "instagram_cookies": bool(INSTAGRAM_COOKIES),
        },
        "llm_chain": ([f"gemini:{GEMINI_MODEL}"] if os.getenv("GEMINI_API_KEY") else [])
                     + ([f"groq:{m}" for m in GROQ_MODELS] if os.getenv("GROQ_API_KEY") else []),
    }
