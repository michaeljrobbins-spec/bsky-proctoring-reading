"""Keyword-based topic tags. A post can carry several themes or none.
These are lenses for exploring, not a validated coding scheme."""
import re

THEMES = {
    "privacy": ("Privacy & surveillance",
                r"privacy|surveil|spyware|\bspy(ing)?\b|invasive|intrusive|creepy|big brother|data (collection|harvest|breach)|tracking|biometric|bipa|ferpa"),
    "webcam": ("Webcam & room scans",
               r"webcam|camera|room scan|scan (of )?(my|the|your|their) (room|desk)|360|mirror|eye[- ]?track|eye movements?|looking away|face detection|recording (me|my|you)"),
    "access": ("Accessibility & disability",
               r"disab|accessib|\badhd\b|autis|accommodat|neurodiverg|\btics?\b|stimm?ing|\bblind\b|\bdeaf\b|chronic (illness|pain)|\bada\b|screen reader"),
    "anxiety": ("Stress & anxiety",
                r"anxi|stress|panic|mental health|terrif|scared|nervous|\bcr(y|ying|ied)\b|trauma|nightmare|dread"),
    "integrity": ("Cheating & integrity",
                  r"cheat|academic (integrity|dishonesty|misconduct)|honor code|dishonest|plagiar"),
    "ai": ("Generative AI",
           r"chat ?gpt|\bai\b|\bgpt|\bllms?\b|generative|\bclaude\b|gemini|copilot"),
    "tech": ("Technical problems",
             r"crash|glitch|\bbugg?y?\b|kicked (me )?out|froze|freez|won'?t (load|open|work)|wi-?fi|internet (connection|went|dropped)|\blag|error|didn'?t work|doesn'?t work|not working"),
    "bias": ("Bias & discrimination",
             r"\bbias|racis|skin tone|dark(er)? skin|facial recognition|face recognition|discriminat|black students|students of color"),
    "flagged": ("Flags & accusations",
                r"\bflag|accus|false positive|wrongly|suspicious"),
    "cost": ("Cost & equipment",
             r"\bcost|\bfees?\b|expensive|afford|\bpay(ing)?\b|chromebook|\blinux\b|\blaptop|\bipad\b|hardware"),
    "policy": ("Policy, law & institutions",
               r"lawsuit|\bsued?\b|court|ruling|petition|\bban(ned|s)?\b|policy|contract|legislat|\blaw\b|senate|administration|board of"),
    "alternatives": ("Assessment alternatives",
                     r"open[- ]book|oral exams?|in[- ]person (exam|test)|paper exams?|blue ?books?|project[- ]based|alternative assess|authentic assess|ungrading|take[- ]home"),
}

_COMPILED = {k: re.compile(p, re.I) for k, (_, p) in THEMES.items()}


def tag(text: str) -> list[str]:
    return [k for k, rx in _COMPILED.items() if rx.search(text or "")]


def themes_for_methods():
    return [{"id": k, "label": lbl, "pattern": p} for k, (lbl, p) in THEMES.items()]
