"""Hand-labeling check for the role classifier.

1. `python -m pipeline.validation sample --n 210`
   writes validation/sample_to_label.csv: posts drawn evenly across the
   predicted roles, with the classifier's guess recorded.
2. Fill in `human_role` for each row (student, educator, parent, staff,
   commentator, organization, unclear), judging from the text alone.
   Save the file as validation/labeled.csv and commit it.
3. The next pipeline run (or `python -m pipeline.validation score`) writes
   agreement figures into meta.json, which the methods page shows.

The CSV is self-contained (it stores the text and prediction), so it stays
valid even though post IDs change on every run.
"""
import argparse
import csv
import hashlib
import json
import random
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
VDIR = ROOT / "validation"
LABELED = VDIR / "labeled.csv"
VALID = {"student", "educator", "parent", "staff", "commentator", "organization", "unclear"}


def rules_version() -> str:
    from . import roles
    blob = json.dumps(roles.rules_for_methods(), sort_keys=True)
    return hashlib.sha256(blob.encode()).hexdigest()[:8]


def sample(n: int, seed: int = 7) -> Path:
    posts = json.loads((ROOT / "docs" / "data" / "posts.json").read_text())
    rng = random.Random(seed)
    by_role = defaultdict(list)
    for p in posts:
        by_role[p["role"]].append(p)
    per = max(1, n // max(1, len(by_role)))
    picked = []
    for role in sorted(by_role):
        items = by_role[role]
        picked += rng.sample(items, min(per, len(items)))
    ids = {p["id"] for p in picked}
    rest = [p for p in posts if p["id"] not in ids]
    picked += rng.sample(rest, min(len(rest), max(0, n - len(picked))))
    rng.shuffle(picked)

    VDIR.mkdir(exist_ok=True)
    path = VDIR / "sample_to_label.csv"
    rv = rules_version()
    with path.open("w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["post_id", "text", "tools", "predicted_role", "predicted_confidence",
                    "clue_sources", "rules_version", "human_role", "notes"])
        for p in picked:
            names = {"t": "text", "b": "bio", "o": "other_post", "a": "account"}
            srcs = sorted({names[c[1]] for c in p["cues"]})
            w.writerow([p["id"], p["x"], "|".join(p["tools"]), p["role"], p["rconf"] or "",
                        "|".join(srcs), rv, "", ""])
    return path


def score(path: Path = LABELED) -> dict | None:
    if not path.exists():
        return None
    rows = [r for r in csv.DictReader(path.open(encoding="utf-8"))
            if (r.get("human_role") or "").strip().lower() in VALID]
    if not rows:
        return None
    conf = Counter()
    per_pred = defaultdict(lambda: [0, 0])
    per_src = defaultdict(lambda: [0, 0])
    for r in rows:
        pred, human = r["predicted_role"], r["human_role"].strip().lower()
        conf[(pred, human)] += 1
        per_pred[pred][0] += 1
        per_pred[pred][1] += pred == human
        key = "used bio or other posts" if ("bio" in r["clue_sources"] or "other_post" in r["clue_sources"]) else "post text only"
        per_src[key][0] += 1
        per_src[key][1] += pred == human
    agree = sum(v for (p, h), v in conf.items() if p == h)
    return {
        "n": len(rows),
        "agreement": round(agree / len(rows), 3),
        "rules_versions": sorted({r.get("rules_version", "") for r in rows}),
        "current_rules_version": rules_version(),
        "by_predicted_role": {k: {"n": n, "agree": a} for k, (n, a) in per_pred.items()},
        "by_clue_source": {k: {"n": n, "agree": a} for k, (n, a) in per_src.items()},
        "confusion": [{"predicted": p, "human": h, "n": v} for (p, h), v in sorted(conf.items())],
        "note": "Sample is stratified by predicted role, so agreement within each "
                "predicted role estimates that role's precision; the overall figure "
                "is not weighted to the full dataset. Labelers saw post text only.",
    }


def load_results():
    try:
        return score()
    except Exception as e:  # a malformed CSV must not break collection
        return {"error": f"could not read validation/labeled.csv: {e}"}


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("sample")
    s.add_argument("--n", type=int, default=210)
    sub.add_parser("score")
    a = ap.parse_args()
    if a.cmd == "sample":
        print("wrote", sample(a.n))
    else:
        print(json.dumps(score(), indent=1))
