"""VADER sentiment, with tool names masked, plus a topic-neutral variant."""
import re

from vaderSentiment.vaderSentiment import SentimentIntensityAnalyzer

from . import config

_analyzer = SentimentIntensityAnalyzer()
_TOPIC = re.compile(r"\b(" + "|".join(config.TOPIC_MASK_WORDS) + r")\b", re.I)
_TOKEN = re.compile(r"[a-z']+")

POS, NEG = 0.05, -0.05  # VADER's standard compound thresholds


def label(compound: float) -> str:
    if compound >= POS:
        return "positive"
    if compound <= NEG:
        return "negative"
    return "neutral"


def score(text: str) -> dict:
    base = config.TOOL_MASK.sub(" ", text or "")
    s = _analyzer.polarity_scores(base)["compound"]
    s2 = _analyzer.polarity_scores(_TOPIC.sub(" ", base))["compound"]
    return {"s": round(s, 3), "s2": round(s2, 3), "words": drivers(base)}


def drivers(text: str, n: int = 6) -> list:
    """Lexicon words in the text with their VADER valence, strongest first.
    This is an approximation for transparency: VADER also adjusts for
    negation, intensifiers, caps and punctuation, which are not shown."""
    seen, out = set(), []
    for tok in _TOKEN.findall(text.lower()):
        v = _analyzer.lexicon.get(tok)
        if v is not None and tok not in seen:
            seen.add(tok)
            out.append([tok, v])
    out.sort(key=lambda kv: -abs(kv[1]))
    return out[:n]
