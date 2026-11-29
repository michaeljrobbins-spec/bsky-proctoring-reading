# Proctoring on Bluesky

A research pipeline and exploratory D3 dashboard for a year of public Bluesky posts about
online proctoring software (Honorlock, Proctorio and Respondus / LockDown Browser).

- **Collection** runs in GitHub Actions, using the `BSKY_HANDLE` and `BSKY_APP_PASSWORD` repository secrets.
- **Anonymization:** no handles, display names, account IDs, post links or bios are published.
  Authors get per-run pseudonyms that can't be reversed.
- **Annotations** are all transparent and checkable:
  - VADER sentiment, with tool names masked, plus a variant that also masks topic words.
  - A rule-based guess at the speaker (student, educator, parent, staff, …) from context clues.
  - Keyword themes.
- **Dashboard** (`docs/`, served by GitHub Pages) is for exploration: linked filters, a brushable
  timeline, group comparisons, distinctive words, and a post browser that shows why each label was assigned.
  The [methods page](docs/methods.html) is generated from the same rules the pipeline uses.

## Setup

1. **Secrets.** Add `BSKY_HANDLE` and `BSKY_APP_PASSWORD` (an [app password](https://bsky.app/settings/app-passwords),
   not your main password) under Settings → Secrets and variables → Actions.
2. **Pages.** Under Settings → Pages, set *Source* to **GitHub Actions**.
3. **Run.** Actions → *Collect and publish* → *Run workflow*. It runs:
   1. the tests
   2. a collection of the last 365 days
   3. anonymization and annotation
   4. a privacy check for identifiers in the output
   5. a commit of `docs/data/`
   6. a deploy to Pages

   After that it repeats every Monday. Pushing changes under `docs/` redeploys the site without re-collecting.

The workflow publishes only from the repository's default branch.

## Checking the speaker classifier

1. Run the workflow with **validation sample** ticked. This commits `validation/sample_to_label.csv`
   (about 210 posts, drawn evenly across the predicted speaker types).
2. Fill in `human_role` using one of `student`, `educator`, `parent`, `staff`, `commentator`,
   `organization` or `unclear`.
3. Save it as `validation/labeled.csv` and commit.

The next run reports agreement on the methods page.

## Local development

```bash
pip install -r requirements.txt pytest
python -m pytest tests
BSKY_HANDLE=… BSKY_APP_PASSWORD=… python -m pipeline.run --out /tmp/site-data   # live run
python -m http.server -d docs 8000                                              # view the site
```

`--save-raw` writes the unanonymized API response for debugging. Never commit it (`raw*.json` is git-ignored).

## Layout

| Path | Purpose |
|---|---|
| `pipeline/bsky.py` | Authenticated search, with weekly slices that split automatically when a slice is too large |
| `pipeline/scrub.py` | Pseudonyms and text scrubbing |
| `pipeline/sentiment.py` | VADER scoring and the words that drove each score |
| `pipeline/roles.py` | Speaker-inference rules (edit here; the methods page updates itself) |
| `pipeline/themes.py` | Keyword themes |
| `pipeline/run.py` | Orchestration, filters and output |
| `pipeline/validation.py` | Hand-labeling sample and agreement scoring |
| `docs/` | The static dashboard (D3 7.9.0 is bundled under `docs/vendor/`, ISC license) |
