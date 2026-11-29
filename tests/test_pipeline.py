import json
from datetime import datetime, timezone

from pipeline import roles, sentiment
from pipeline.run import process
from pipeline.scrub import scrub_text

START = datetime(2025, 11, 29, tzinfo=timezone.utc)
END = datetime(2026, 11, 29, tzinfo=timezone.utc)


def post(uri, did, text, created="2026-03-01T12:00:00Z", handle="someone.bsky.social",
         langs=("en",), labels=(), **extra):
    p = {
        "uri": uri,
        "author": {"did": did, "handle": handle, "displayName": "", "labels": [{"val": v} for v in labels]},
        "record": {"text": text, "createdAt": created, "langs": list(langs)},
        "likeCount": 3,
    }
    p.update(extra)
    return p


# --- scrubbing ---------------------------------------------------------------
def test_scrub_removes_identifiers():
    t = scrub_text("hey @jane.bsky.social see https://x.com/a and mail me@x.org did:plc:abc123 555-123-4567")
    assert "jane" not in t and "x.com" not in t and "me@x.org" not in t and "did:plc" not in t
    assert "555" not in t
    assert "@[user]" in t and "[link]" in t and "[email]" in t


def test_scrub_removes_own_display_name_only_as_word():
    t = scrub_text("Jane Doe here, Janet too", names=["Jane Doe"])
    assert "Jane Doe" not in t and "Janet" in t


# --- sentiment -----------------------------------------------------------------
def test_tool_name_masked_before_scoring():
    # "honor" has +2.2 valence in VADER; the product name must not count
    assert sentiment.score("Honor Lock exam today")["s"] == 0
    assert sentiment.score("Honorlock exam today")["s"] == 0


def test_topic_mask_variant():
    r = sentiment.score("software for cheating detection")
    assert r["s"] < 0 and r["s2"] == 0


# --- roles -----------------------------------------------------------------------
def test_student_from_text():
    role, conf, cues = roles.infer(roles.text_cues("my professor makes us use Proctorio"), [], [], False)
    assert role == "student"
    assert any(c["src"] == "text" for c in cues)


def test_educator_from_text():
    role, _, _ = roles.infer(roles.text_cues("I refuse to put my students through Honorlock"), [], [], False)
    assert role == "educator"


def test_bio_student_services_is_not_student():
    hits = roles.bio_cues("Director of Student Affairs at a college")
    assert {r.id for r, _ in hits} == {"b_staff"}


def test_mixed_signals_are_unclear():
    role, conf, _ = roles.infer(roles.text_cues("my students hate it and so does my professor"), [], [], False)
    assert role == "unclear" and conf == "mixed"


def test_new_rules():
    assert roles.infer(roles.text_cues("11th grade US History teacher here. we use lockdown browser"), [], [], False)[0] == "educator"
    assert roles.infer(roles.text_cues("the instructor will require us to use Lockdown Browser"), [], [], False)[0] == "student"


def test_spam_filter_is_narrow():
    from pipeline import config
    assert config.SPAM_PATTERN.search("Expert Exam Help Services PAY AFTER EXAM DONE")
    assert not config.SPAM_PATTERN.search("Lockdown browser isn't working how am I supposed to take my exam")


def test_no_clues_unclear():
    assert roles.infer(roles.text_cues("Proctorio is in the news again"), [], [], False)[0] == "unclear"


def test_vendor_account():
    assert roles.infer([], [], [], roles.is_vendor_account("honorlock.bsky.social", ""))[0] == "organization"


# --- end to end ---------------------------------------------------------------------
def test_process_filters_and_anonymizes():
    raw = [
        post("at://a/1", "did:plc:aaa", "Proctorio flagged me again, my professor won't listen @friend.bsky.social"),
        post("at://a/2", "did:plc:aaa", "Studying for my final, Respondus lockdown browser crashed"),
        post("at://b/1", "did:plc:bbb", "Honorlock is surveillance", labels=["!no-unauthenticated"]),
        post("at://c/1", "did:plc:ccc", "Honorlock otra vez", langs=["es"]),
        post("at://d/1", "did:plc:ddd", "nothing relevant here"),
        post("at://e/1", "did:plc:eee", "Proctorio", created="2024-01-01T00:00:00Z"),
        post("at://f/1", "did:plc:fff", "this is grim",
             embed={"record": {"value": {"text": "Proctorio expands contract"}}}),
    ]
    profiles = {"did:plc:aaa": {"description": "nursing student, she/her"}}
    out, meta = process(raw, profiles, START, END, 7)

    assert len(out) == 3
    ex = meta["counts"]["excluded"]
    assert sum(ex.values()) == 4
    blob = json.dumps(out)
    for secret in ("did:plc", "at://", "friend.bsky", "nursing student", "she/her"):
        assert secret not in blob
    authors = {p["a"] for p in out}
    assert len(authors) == 2  # same author's two posts share a pseudonym
    quote = next(p for p in out if p["ctx"] == "quote")
    assert quote["tools"] == ["Proctorio"]
    students = [p for p in out if p["role"] == "student"]
    assert len(students) == 2
