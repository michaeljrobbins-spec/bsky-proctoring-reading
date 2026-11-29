"""Collect Bluesky posts about online proctoring tools, anonymize them, add
sentiment / role / theme annotations, and write the dashboard's data files.

    python -m pipeline.run                # live collection (needs BSKY_* env vars)
    python -m pipeline.run --raw raw.json # process a saved raw file (testing)

Raw API data (handles, DIDs, bios, URIs) only ever lives in memory unless
--save-raw is given for local debugging; never commit such a file.
"""
import argparse
import json
import logging
import os
import secrets
import sys
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

from . import config, roles, sentiment, themes
from .scrub import Pseudonymizer, scrub_text

log = logging.getLogger("pipeline")
ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "docs" / "data"


# --------------------------------------------------------------------------
# collection
# --------------------------------------------------------------------------
def collect(start: datetime, end: datetime):
    from .bsky import BlueskyClient

    handle, pw = os.environ.get("BSKY_HANDLE"), os.environ.get("BSKY_APP_PASSWORD")
    if not handle or not pw:
        sys.exit("BSKY_HANDLE and BSKY_APP_PASSWORD must be set.")
    client = BlueskyClient(handle, pw, os.environ.get("BSKY_PDS") or None)

    posts, raw_hits = {}, 0
    for q in config.SEARCH_QUERIES:
        t, n_q = start, 0
        while t < end:
            t2 = min(t + timedelta(days=config.SLICE_DAYS), end)
            batch = client.search_slice(q, t, t2)
            raw_hits += len(batch)
            n_q += len(batch)
            for p in batch:
                posts.setdefault(p["uri"], p)
            t = t2
        log.info("query %-22s %6d hits", q, n_q)
    log.info("%d hits, %d unique posts", raw_hits, len(posts))

    dids = sorted({p["author"]["did"] for p in posts.values()})
    profiles = client.profiles(dids)
    log.info("fetched %d / %d profiles", len(profiles), len(dids))
    return list(posts.values()), profiles, raw_hits


# --------------------------------------------------------------------------
# processing
# --------------------------------------------------------------------------
def _parse_time(s: str):
    try:
        return datetime.fromisoformat(s.replace("Z", "+00:00")).astimezone(timezone.utc)
    except (ValueError, AttributeError):
        return None


def _context_text(post: dict) -> tuple[str, str]:
    """Text of an attached link card and of a quoted post (used only for
    deciding whether the post is on-topic, never published)."""
    rec_embed = (post.get("record") or {}).get("embed") or {}
    ext = rec_embed.get("external") or (rec_embed.get("media") or {}).get("external") or {}
    link = f"{ext.get('title', '')} {ext.get('description', '')} {ext.get('uri', '')}"
    view = post.get("embed") or {}
    rec = view.get("record") or {}
    if "record" in rec and isinstance(rec["record"], dict):  # recordWithMedia
        rec = rec["record"]
    quote = (rec.get("value") or {}).get("text", "")
    return link, quote


def _tools(text: str) -> list[str]:
    return [name for name, rx in config.TOOL_PATTERNS.items() if rx.search(text or "")]


def _is_english(langs) -> bool:
    return not langs or any(str(l).lower().startswith("en") for l in langs)


def process(raw_posts: list[dict], profiles: dict, start: datetime, end: datetime, raw_hits=None):
    pseudo = Pseudonymizer(secrets.token_bytes(32))
    excluded = Counter()
    kept = []

    for p in {p["uri"]: p for p in raw_posts}.values():
        author = p.get("author") or {}
        rec = p.get("record") or {}
        text = rec.get("text", "")
        created = _parse_time(rec.get("createdAt")) or _parse_time(p.get("indexedAt"))

        if any(l.get("val") == "!no-unauthenticated" for l in author.get("labels") or []):
            excluded["author opted out of public (logged-out) visibility"] += 1
            continue
        if not created or not (start <= created < end):
            excluded["outside date window"] += 1
            continue
        if not _is_english(rec.get("langs")):
            excluded["not tagged as English"] += 1
            continue
        own = _tools(text)
        link, quote = _context_text(p)
        ctx_tools = _tools(link) or _tools(quote)
        if own:
            ctx = "text"
        elif _tools(link):
            ctx = "link"
        elif _tools(quote):
            ctx = "quote"
        else:
            excluded["no tool name in post, link or quote"] += 1
            continue
        if config.SPAM_PATTERN.search(text):
            excluded["advertisement for exam-cheating services"] += 1
            continue
        kept.append((p, author, rec, text, created, sorted(set(own) | set(ctx_tools)), ctx))

    # role clues from every kept post, grouped by author, for cross-post inference
    by_author = defaultdict(list)
    for item in kept:
        by_author[item[1]["did"]].append(item)
    hits_by_uri = {i[0]["uri"]: roles.text_cues(i[3]) for i in kept}

    out = []
    for p, author, rec, text, created, tools, ctx in kept:
        did = author["did"]
        prof = profiles.get(did) or {}
        bio = prof.get("description") or ""
        display = prof.get("displayName") or author.get("displayName") or ""
        handle = author.get("handle") or ""

        own_hits = hits_by_uri[p["uri"]]
        own_ids = {r.id for r, _ in own_hits}
        # clues from the same author's other posts, excluding rules already matched here
        others = [h for item in by_author[did] if item[0]["uri"] != p["uri"]
                  for h in hits_by_uri[item[0]["uri"]] if h[0].id not in own_ids]
        role, conf, cues = roles.infer(own_hits, roles.bio_cues(bio), others,
                                       roles.is_vendor_account(handle, display))
        handle_name = handle.split(".")[0] if len(handle.split(".")[0]) >= 6 else ""
        clean = scrub_text(text, names=[display, handle_name])
        senti = sentiment.score(clean)
        out.append({
            "id": pseudo(p["uri"], 12),
            "a": pseudo(did, 10),
            "d": created.strftime("%Y-%m-%d"),
            "x": clean,
            "tools": tools,
            "ctx": ctx,
            "reply": bool(rec.get("reply")),
            "quote": ctx == "quote" or bool((p.get("embed") or {}).get("record")),
            "lk": p.get("likeCount", 0) or 0,
            "rp": p.get("repostCount", 0) or 0,
            "rc": p.get("replyCount", 0) or 0,
            "s": senti["s"],
            "s2": senti["s2"],
            "sw": senti["words"],
            "role": role,
            "rconf": conf,
            # compact form: [rule id, source (t=text b=bio o=other post a=account), matched text]
            "cues": [[c["rule"], c["src"][0], c.get("match", "")] for c in cues],
            "th": themes.tag(clean),
        })

    # stable order (by date, then id) so diffs are readable
    out.sort(key=lambda r: (r["d"], r["id"]))
    meta = {
        "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "window": {"start": start.strftime("%Y-%m-%d"), "end": (end - timedelta(seconds=1)).strftime("%Y-%m-%d")},
        "queries": config.SEARCH_QUERIES,
        "tools": {k: v.pattern for k, v in config.TOOL_PATTERNS.items()},
        "spam_pattern": config.SPAM_PATTERN.pattern,
        "counts": {
            "search_hits": raw_hits,
            "unique_posts": len({p["uri"] for p in raw_posts}),
            "kept": len(out),
            "unique_authors": len({r["a"] for r in out}),
            "excluded": dict(excluded),
        },
        "roles": {"labels": roles.ROLE_LABELS, "rules": roles.rules_for_methods(),
                  "thresholds": {"min_score": roles.MIN_SCORE, "high_score": roles.HIGH_SCORE,
                                 "min_margin": roles.MIN_MARGIN,
                                 "other_post_weight": roles.OTHER_POST_WEIGHT}},
        "themes": themes.themes_for_methods(),
        "sentiment": {"method": "VADER 3.3.2 compound score",
                      "thresholds": [sentiment.NEG, sentiment.POS],
                      "topic_mask_words": config.TOPIC_MASK_WORDS},
    }
    return out, meta


def write(posts, meta, out_dir=OUT):
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "posts.json").write_text(json.dumps(posts, ensure_ascii=False, separators=(",", ":")))
    (out_dir / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=1))
    log.info("wrote %d posts (%d authors) to %s", len(posts), meta["counts"]["unique_authors"], out_dir)


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--raw", help="process a saved raw JSON file instead of collecting")
    ap.add_argument("--save-raw", help="(local debugging only) save raw API data here")
    ap.add_argument("--out", default=str(OUT), help="output directory")
    ap.add_argument("--days", type=int, default=config.WINDOW_DAYS)
    ap.add_argument("--end", help="window end date YYYY-MM-DD (exclusive; default today UTC)")
    args = ap.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

    end = (datetime.strptime(args.end, "%Y-%m-%d").replace(tzinfo=timezone.utc) if args.end
           else datetime.now(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0))
    start = end - timedelta(days=args.days)

    if args.raw:
        raw = json.loads(Path(args.raw).read_text())
        posts, profiles, hits = raw["posts"], raw["profiles"], raw.get("search_hits")
    else:
        posts, profiles, hits = collect(start, end)
        if args.save_raw:
            Path(args.save_raw).write_text(json.dumps({"posts": posts, "profiles": profiles, "search_hits": hits}))

    out, meta = process(posts, profiles, start, end, hits)
    write(out, meta, args.out)


if __name__ == "__main__":
    main()
