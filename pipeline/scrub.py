"""Anonymization: pseudonymous IDs and removal of identifying strings from text."""
import hashlib
import hmac
import re

URL = re.compile(
    r"(https?://\S+|www\.\S+|\b[\w-]+(\.[\w-]+)*\.(com|org|net|edu|app|social|io|co|me|ly|gov|us|uk|ca|au|xyz|dev|info|news)(/\S*)?)",
    re.I,
)
MENTION = re.compile(r"(?<![\w@])@[\w][\w.-]*\w")
EMAIL = re.compile(r"\b[\w.+-]+@[\w-]+\.[\w.-]+\b")
DID = re.compile(r"did:(plc|web):[\w.:%-]+", re.I)
PHONE = re.compile(r"(?<!\d)(\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}(?!\d)")
SPACES = re.compile(r"[ \t]+")


class Pseudonymizer:
    """Keyed hashes. The key is random per run and never written anywhere, so
    IDs are consistent within one dataset but cannot be reversed or linked
    to a previous run's dataset."""

    def __init__(self, key: bytes):
        self.key = key

    def __call__(self, value: str, length: int = 10) -> str:
        return hmac.new(self.key, value.encode(), hashlib.sha256).hexdigest()[:length]


def scrub_text(text: str, names: list[str] | None = None) -> str:
    """Remove handles, mentions, links, emails, DIDs and phone numbers.
    `names` are strings (e.g. the author's own display name) to blank out if
    they appear in the text."""
    t = text or ""
    t = DID.sub("[id]", t)
    t = EMAIL.sub("[email]", t)
    t = MENTION.sub("@[user]", t)
    t = URL.sub("[link]", t)
    t = PHONE.sub("[phone]", t)
    for n in names or []:
        n = (n or "").strip()
        if len(n) >= 4:
            t = re.sub(r"(?<!\w)" + re.escape(n) + r"(?!\w)", "[name]", t, flags=re.I)
    t = SPACES.sub(" ", t)
    return t.strip()
