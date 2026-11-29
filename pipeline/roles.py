"""Rule-based inference of who is speaking (student, educator, ...) from
context clues. Every rule is listed here and published on the methods page,
and every post records which rules fired, so readers can audit each guess.

Sources of clues, in order of weight:
  1. the post's own text
  2. the author's profile bio (read during the run, never stored)
  3. the author's other posts in this dataset (down-weighted)
"""
import re
from dataclasses import dataclass

ROLES = ["student", "educator", "parent", "staff", "commentator", "organization"]
ROLE_LABELS = {
    "student": "Student",
    "educator": "Educator",
    "parent": "Parent",
    "staff": "Ed/IT staff",
    "commentator": "Press, research & advocacy",
    "organization": "Organization",
    "unclear": "Unclear",
}

OTHER_POST_WEIGHT = 0.6
MIN_SCORE = 2.0       # below this, the role is "unclear"
HIGH_SCORE = 3.0      # at or above this, with a clear margin, confidence is "high"
MIN_MARGIN = 1.0      # if the top two roles are closer than this, "unclear"


@dataclass
class Rule:
    id: str
    role: str
    source: str  # "text" or "bio"
    pattern: str
    weight: float
    label: str

    def __post_init__(self):
        self.rx = re.compile(self.pattern, re.I)


R = Rule
TEXT_RULES = [
    # --- student --------------------------------------------------------
    R("t_my_prof", "student", "text", r"\bmy (profs?|professors?|teachers?|instructors?|tas?|lecturers?)\b", 2.5, "refers to “my professor/teacher”"),
    R("t_as_student", "student", "text", r"\bas an? (\w+ )?(student|undergrad|grad student|phd student|freshman|sophomore)\b", 3, "“as a student”"),
    R("t_im_student", "student", "text", r"\b(i'?m|i am) (an? )?(\w+ )?(student|undergrad|freshman|sophomore|in college|in grad school|in nursing school|in law school)\b", 3, "“I’m a student”"),
    R("t_prof_requires", "student", "text", r"\b(the|our|my) (instructors?|professors?|profs?|teachers?) (will |would |always )?(require[sd]?|make[s]?|made|force[sd]?|want[s]?) (us|me)\b", 2.5, "says “the instructor requires us…”"),
    R("t_classmates", "student", "text", r"\b(my|our) classmates?\b", 2.5, "mentions classmates"),
    R("t_my_grade", "student", "text", r"\bmy (grade|grades|gpa|transcript)\b", 2, "mentions “my grade/GPA”"),
    R("t_made_me", "student", "text", r"\b(make|makes|made|making|force[sd]?|forcing|require[sd]?|requiring) (me|us) (to )?(use|take|install|download|run|do)\b", 1.5, "required to use/take it"),
    R("t_have_to", "student", "text", r"\b(i|we) (have|had|got|need) to (use|install|download|take (my|an?|the|this) (exam|test|quiz|final|midterm))\b", 1, "“I have to use/take…”"),
    R("t_my_exam", "student", "text", r"\b(my|tomorrow'?s|tonight'?s) (exam|final|finals|midterm|midterms|quiz|test)s?\b", 1, "mentions “my exam/test”"),
    R("t_flagged_me", "student", "text", r"\b(flagged|accused|kicked) me\b|\bkicked me out\b", 1.5, "says it flagged/kicked them"),
    R("t_studying", "student", "text", r"\b(studying|study|cramming) for\b", 1, "studying for a test"),
    R("t_tuition", "student", "text", r"\b(my|our) tuition\b|\bpaying tuition\b", 1.5, "mentions paying tuition"),
    # --- educator -------------------------------------------------------
    R("t_my_students", "educator", "text", r"\b(my|our) students\b", 3, "refers to “my students”"),
    R("t_as_educator", "educator", "text", r"\bas an? (\w+ )?(professor|prof|teacher|instructor|educator|lecturer|faculty member|adjunct|ta|teaching assistant)\b", 3, "“as a professor/teacher”"),
    R("t_im_educator", "educator", "text", r"\b(i'?m|i am) an? (\w+ ){0,2}(teacher|professor|instructor|educator|lecturer|adjunct)\b|\b(teacher|professor|prof|instructor|educator|lecturer|adjunct) here\b", 3, "“I’m a teacher” / “teacher here”"),
    R("t_i_teach", "educator", "text", r"\b(i teach|i'?m teaching|i taught|when i teach|i'?ve taught|i have taught)\b", 3, "“I teach”"),
    R("t_syllabus", "educator", "text", r"\bmy (syllabus|syllabi|courses|sections|gradebook|office hours|lesson plans?)\b", 2, "mentions “my syllabus/courses”"),
    R("t_grading", "educator", "text", r"\b(i'?m grading|i graded|grading (my|their|these|the) (exams?|tests?|finals?|papers?)|i proctor|i give (my|an?) (exam|test|quiz))\b", 2, "talks about grading/giving exams"),
    R("t_colleagues", "educator", "text", r"\b(my|our) (colleagues|department|dept|chair|dean|faculty senate)\b", 1.5, "mentions colleagues/department"),
    R("t_assign", "educator", "text", r"\b(i|we) (assign|assigned|require|required|use|used|stopped using|refuse to use) (an? |the )?(exams?|tests?|quizz?es|proctoring|lockdown|it)\b", 0.75, "describes choosing to require/use it"),
    # --- parent ---------------------------------------------------------
    R("t_my_kid", "parent", "text", r"\bmy (son|daughter|kid|kids|child|children|teen|teenager)('s)?\b", 2.5, "mentions “my son/daughter/kid”"),
    # --- staff ----------------------------------------------------------
    R("t_as_staff", "staff", "text", r"\b(as an?|i'?m an?|i work as an?|i work in) (\w+ )?(instructional designer|instructional technologist|edtech|ed tech|it support|it person|sysadmin|help ?desk|librarian|disability services|accessibility|testing center|advisor|administrator)\b", 3, "identifies as ed/IT staff"),
    R("t_tickets", "staff", "text", r"\b(support tickets?|help ?desk tickets?|our lms admin|we deployed|we rolled out|our license|our contract with)\b", 1.5, "talks about deploying/supporting it"),
    # --- commentator ----------------------------------------------------
    R("t_reporting", "commentator", "text", r"\b(i wrote about|my (article|piece|story|reporting|research|paper|study)|new (article|piece|report|paper|study) (on|about))\b", 1.5, "shares own writing/research"),
]

BIO_RULES = [
    # staff and student-services language is checked first so that
    # "student affairs" doesn't count as being a student
    R("b_staff", "staff", "bio", r"\b(instructional design(er)?|instructional technolog(y|ist)|ed ?tech|educational technolog(y|ist)|learning (designer|technolog(y|ist))|academic technolog(y|ist)|it (manager|director|support|admin)|sysadmin|librarian|disability services|accessibility (specialist|office|coordinator)|student (affairs|success|services|support)|registrar|testing center|academic advis(o|e)r)\b", 2.5, "bio: ed/IT staff role"),
    R("b_student", "student", "bio", r"\b(student|undergrad(uate)?|ph\.?d\.? (student|candidate)|doctoral (student|candidate)|grad student|class of '?\d{2,4}|freshman|sophomore|(cs|nursing|law|med|pre-?med|psych) student|majoring in)\b", 2, "bio: student"),
    R("b_educator", "educator", "bio", r"\b(professor|prof\b|lecturer|teacher|educator|faculty|instructor|adjunct|tenured?|teaching|teach (\w+ )?(at|in)|pedagogy|pedagogue)\b", 2, "bio: educator"),
    R("b_parent", "parent", "bio", r"\b(mom|mum|mother|dad|father|parent) (of|to)\b|\b(homeschool(ing)?) (mom|parent|dad)\b", 1.5, "bio: parent"),
    R("b_commentator", "commentator", "bio", r"\b(journalist|reporter|correspondent|editor at|writer at|digital rights|civil liberties|privacy (advocate|researcher|lawyer)|surveillance researcher|policy (analyst|researcher)|eff\b|aclu)\b", 2, "bio: press/research/advocacy"),
    R("b_org", "organization", "bio", r"\b(official (account|page)|we help|our platform|follow us|contact us)\b", 2, "bio: organization account"),
]

ALL_RULES = TEXT_RULES + BIO_RULES


def _match(rules, text):
    hits = []
    for rule in rules:
        m = rule.rx.search(text or "")
        if m:
            hits.append((rule, m.group(0)))
    return hits


def text_cues(text: str):
    return _match(TEXT_RULES, text)


def bio_cues(bio: str):
    hits = _match(BIO_RULES, bio)
    # if bio's "student" match only came from student-services language, drop it
    if any(r.id == "b_staff" for r, _ in hits):
        cleaned = re.sub(BIO_RULES[0].pattern, " ", bio or "", flags=re.I)
        hits = [(r, s) for r, s in hits if r.id != "b_student" or r.rx.search(cleaned)]
    return hits


def is_vendor_account(handle: str, display_name: str) -> bool:
    blob = f"{handle} {display_name}".lower()
    return any(v in blob for v in ("honorlock", "proctorio", "respondus"))


def infer(own_text_hits, bio_hits, other_post_hits, vendor: bool):
    """Combine clue hits into (role, confidence, cues).
    Each cue is a dict {role, src, rule, label, match} for the dashboard."""
    scores = {r: 0.0 for r in ROLES}
    cues = []
    if vendor:
        scores["organization"] += 5
        cues.append({"role": "organization", "src": "account", "rule": "vendor",
                     "label": "account name contains a proctoring vendor's name"})
    for rule, m in own_text_hits:
        scores[rule.role] += rule.weight
        cues.append({"role": rule.role, "src": "text", "rule": rule.id,
                     "label": rule.label, "match": m})
    for rule, m in bio_hits:
        scores[rule.role] += rule.weight
        # nothing from the bio itself is stored, only which rule matched
        cues.append({"role": rule.role, "src": "bio", "rule": rule.id,
                     "label": rule.label})
    seen = set()
    for rule, m in other_post_hits:
        if rule.id in seen:
            continue
        seen.add(rule.id)
        scores[rule.role] += rule.weight * OTHER_POST_WEIGHT
        cues.append({"role": rule.role, "src": "other_post", "rule": rule.id,
                     "label": rule.label, "match": m})

    ranked = sorted(scores.items(), key=lambda kv: -kv[1])
    (top, s1), (_, s2) = ranked[0], ranked[1]
    if s1 < MIN_SCORE:
        return "unclear", None, cues
    if s1 - s2 < MIN_MARGIN:
        return "unclear", "mixed", cues
    conf = "high" if s1 >= HIGH_SCORE and s1 - s2 >= 2 else "low"
    return top, conf, cues


def rules_for_methods():
    return [
        {"id": r.id, "role": r.role, "source": r.source, "pattern": r.pattern,
         "weight": r.weight, "label": r.label}
        for r in ALL_RULES
    ] + [{"id": "vendor", "role": "organization", "source": "account",
          "pattern": "honorlock|proctorio|respondus (in handle or display name)",
          "weight": 5, "label": "account name contains a proctoring vendor's name"}]
