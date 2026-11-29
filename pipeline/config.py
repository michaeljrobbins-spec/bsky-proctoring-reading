"""Search terms, tool definitions and collection settings."""
import re

# Queries sent to Bluesky search. Quoted strings are phrase searches.
SEARCH_QUERIES = [
    "honorlock",
    "proctorio",
    "respondus",
    '"lockdown browser"',
    '"respondus monitor"',
]

# How a post is attributed to a tool. A post can mention more than one.
# "LockDown Browser" is Respondus's product name; people sometimes use the
# phrase generically, which the methods page notes.
TOOL_PATTERNS = {
    "Honorlock": re.compile(r"honor\s?lock", re.I),
    "Proctorio": re.compile(r"proctorio", re.I),
    "Respondus": re.compile(r"respondus|lock\s?-?down\s?browser", re.I),
}

# Words removed before sentiment scoring because they are product names.
# "Honor" alone carries +2.2 in the VADER lexicon, so "Honor Lock" would
# otherwise score as praise.
TOOL_MASK = re.compile(
    r"honor\s?lock|proctorio|respondus(\s+monitor)?|lock\s?-?down\s?browser", re.I
)

# Topic words that VADER treats as emotional but that, in posts about exam
# proctoring, are often just the subject being discussed ("anti-cheating
# software"). The dashboard can switch to a score with these masked too.
TOPIC_MASK_WORDS = [
    "cheat", "cheated", "cheater", "cheaters", "cheating", "cheats",
    "dishonest", "dishonesty", "honor", "honour", "integrity",
    "security", "secure",
]

# Advertisements for paid exam-taking / cheating services. Deliberately
# narrow: a student asking "how am I supposed to take my exam" must not match.
SPAM_PATTERN = re.compile(
    r"pay after (the )?exam|exam help services?|(we|i) (can )?take your (exam|test|class)"
    r"|guaranteed (pass|score)|hire (an? )?(expert|someone) to take",
    re.I,
)

WINDOW_DAYS = 365
SLICE_DAYS = 7          # search window size; Bluesky search stops paginating deep
MAX_PAGES_PER_SLICE = 60  # 100 posts/page; if hit, the slice is split in half
PAGE_SIZE = 100
REQUEST_PAUSE = 0.25    # seconds between requests, to stay well under rate limits
