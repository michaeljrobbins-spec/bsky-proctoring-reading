"""Minimal authenticated Bluesky (AT Protocol) client for search and profiles."""
import logging
import time
from datetime import datetime, timedelta

import requests

from . import config

log = logging.getLogger(__name__)

ENTRYWAY = "https://bsky.social"
APPVIEW_PROXY = "did:web:api.bsky.app#bsky_appview"


class BlueskyClient:
    def __init__(self, handle: str, password: str, pds: str | None = None):
        self.http = requests.Session()
        self.http.headers["User-Agent"] = "bsky-proctoring-research/1.0"
        self.pds = (pds or ENTRYWAY).rstrip("/")
        # secrets pasted into GitHub often carry stray whitespace or a leading "@"
        handle = handle.strip().lstrip("@")
        password = password.strip()
        self._login(handle, password, explicit_pds=bool(pds))

    # --- auth -------------------------------------------------------------
    def _create_session(self, base: str, handle: str, password: str):
        return self.http.post(
            f"{base}/xrpc/com.atproto.server.createSession",
            json={"identifier": handle, "password": password},
            timeout=30,
        )

    def _resolve_pds(self, handle: str) -> str | None:
        """Find the PDS hosting an account (for accounts not on bsky.social)."""
        try:
            did = handle
            if not handle.startswith("did:"):
                r = self.http.get(f"{ENTRYWAY}/xrpc/com.atproto.identity.resolveHandle",
                                  params={"handle": handle}, timeout=30)
                r.raise_for_status()
                did = r.json()["did"]
            doc_url = (f"https://plc.directory/{did}" if did.startswith("did:plc:")
                       else f"https://{did.removeprefix('did:web:')}/.well-known/did.json")
            doc = self.http.get(doc_url, timeout=30).json()
            for svc in doc.get("service", []):
                if svc.get("type") == "AtprotoPersonalDataServer":
                    return svc["serviceEndpoint"].rstrip("/")
        except (requests.RequestException, KeyError, ValueError) as e:
            log.warning("Could not resolve the account's PDS: %s", e)
        return None

    def _login(self, handle: str, password: str, explicit_pds: bool = False) -> None:
        r = self._create_session(self.pds, handle, password)
        if r.status_code == 401 and not explicit_pds:
            home = self._resolve_pds(handle)
            if home and home != self.pds:
                log.info("Retrying login at the account's own PDS")
                self.pds = home
                r = self._create_session(home, handle, password)
        if r.status_code != 200:
            hint = (" The handle should look like name.bsky.social (or your custom domain), and the"
                    " password should be an app password from Settings > Privacy and security > App passwords.")
            raise RuntimeError(f"Bluesky login failed ({r.status_code}): {r.text[:200]}.{hint}")
        data = r.json()
        self.access, self.refresh = data["accessJwt"], data["refreshJwt"]
        # Use the account's own PDS for subsequent calls when the DID doc names one.
        for svc in (data.get("didDoc") or {}).get("service", []):
            if svc.get("type") == "AtprotoPersonalDataServer":
                self.pds = svc["serviceEndpoint"].rstrip("/")
        log.info("Logged in; using PDS %s", self.pds)

    def _refresh(self) -> None:
        r = self.http.post(
            f"{self.pds}/xrpc/com.atproto.server.refreshSession",
            headers={"Authorization": f"Bearer {self.refresh}"},
            timeout=30,
        )
        r.raise_for_status()
        data = r.json()
        self.access, self.refresh = data["accessJwt"], data["refreshJwt"]

    # --- requests ---------------------------------------------------------
    def get(self, method: str, params: dict, attempt: int = 0) -> dict:
        time.sleep(config.REQUEST_PAUSE)
        try:
            r = self.http.get(
                f"{self.pds}/xrpc/{method}",
                params=params,
                headers={
                    "Authorization": f"Bearer {self.access}",
                    "atproto-proxy": APPVIEW_PROXY,
                },
                timeout=60,
            )
        except requests.RequestException as e:
            if attempt >= 5:
                raise
            wait = 2 ** attempt * 2
            log.warning("Network error %s; retrying in %ss", e, wait)
            time.sleep(wait)
            return self.get(method, params, attempt + 1)

        if r.status_code == 200:
            return r.json()
        if r.status_code in (400, 401) and "xpired" in r.text and attempt < 2:
            self._refresh()
            return self.get(method, params, attempt + 1)
        if r.status_code == 429 or r.status_code >= 500:
            if attempt >= 6:
                r.raise_for_status()
            reset = r.headers.get("ratelimit-reset")
            wait = max(5, int(reset) - int(time.time())) if reset else 2 ** attempt * 5
            wait = min(wait, 300)
            log.warning("HTTP %s on %s; waiting %ss", r.status_code, method, wait)
            time.sleep(wait)
            return self.get(method, params, attempt + 1)
        raise RuntimeError(f"{method} failed ({r.status_code}): {r.text[:300]}")

    # --- API wrappers -----------------------------------------------------
    def search_slice(self, q: str, since: datetime, until: datetime) -> list[dict]:
        """All posts for one query in [since, until). Splits the slice if it
        is too large to paginate."""
        posts, cursor, pages = [], None, 0
        while True:
            params = {
                "q": q,
                "sort": "latest",
                "since": since.strftime("%Y-%m-%dT%H:%M:%SZ"),
                "until": until.strftime("%Y-%m-%dT%H:%M:%SZ"),
                "limit": config.PAGE_SIZE,
            }
            if cursor:
                params["cursor"] = cursor
            data = self.get("app.bsky.feed.searchPosts", params)
            batch = data.get("posts", [])
            posts.extend(batch)
            cursor = data.get("cursor")
            pages += 1
            if not cursor or not batch:
                return posts
            if pages >= config.MAX_PAGES_PER_SLICE and until - since > timedelta(hours=6):
                log.info("Slice %s..%s too large for %r; splitting", since, until, q)
                mid = since + (until - since) / 2
                return self.search_slice(q, since, mid) + self.search_slice(q, mid, until)

    def profiles(self, dids: list[str]) -> dict[str, dict]:
        out = {}
        for i in range(0, len(dids), 25):
            chunk = dids[i : i + 25]
            data = self.get("app.bsky.actor.getProfiles", {"actors": chunk})
            for p in data.get("profiles", []):
                out[p["did"]] = p
        return out
