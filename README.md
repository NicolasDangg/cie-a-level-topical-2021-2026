# CIE A-Level topical past papers, 2021–2026

Cambridge International A-Level past-paper questions, cut out of the papers and
sorted by topic, with the official mark scheme beside each one. Live at
[topicalpaper.me](https://topicalpaper.me).

| Subject | Papers | Questions |
| --- | --- | --- |
| 9702 Physics | 78 | 484 |
| 9618 Computer Science | 58 | 407 |
| 9990 Psychology (AS; A2 Clinical and Consumer options) | 128 | 1007 |
| 9231 Further Mathematics (Papers 1–4) | 144 | 1009 |
| 9700 Biology (Papers 4–5) | 84 | 511 |
| 9701 Chemistry (Papers 4–5) | 84 | 443 |

A-Level topics plus AS Psychology and Further Mathematics. Sessions are listed as unavailable where the
download source did not provide them.

Further Mathematics is grouped into syllabus units 1.1–4.5. Biology and
Chemistry Paper 5 questions are under Planning, analysis and evaluation.
Complete questions spanning several units are grouped by their principal
assessed unit. Identical variants share the same assignment; reviewed
corrections are in `python files/additional_subjects.py`.

AS Psychology includes Papers 1 and 2 from 2021–2025: 64 question papers and
64 official mark schemes, split into 631 questions. Paper 1 is grouped by
Biological, Cognitive, Learning and Social approaches; cross-approach questions
are under Issues and Debates. Paper 2 is under Research Methods. Older core
studies remain included for the 2021–2023 syllabus, so use year filters when
revising the current syllabus.

Past papers retrieved from [pastpapers.co](https://pastpapers.co) with
[pastpaper-retrieve-aslevel](https://github.com/NicolasDangg/pastpaper-retrieve-aslevel).
Question papers and mark schemes are © UCLES.

## Two ways to read it

- **Original view** (`/?view=classic`, `/{subject}/…`): static pages with no JavaScript. Each
  topic has a `questions.html` of cropped questions and an `answers.html` of
  mark-scheme crops. They print cleanly on A4, one question per page.
- **App** (`/app/`): a React app built from the same content. It adds filters,
  hides repeated paper variants, and opens the mark scheme in a side panel.
  **Practice sets** draw random questions from a topic, show them as text to
  answer on screen, and mark them in Practice or Test mode.

Each view links to the same page in the other, and the home page remembers
which one you picked. New visitors at `/` open the app in light mode;
the theme menu can save a different preference.

## Repository layout

```
{subject}/           Classic pages, question and answer PNG crops, manifests
content/{subject}/    JSON the app reads (index, topics, extracted questions)
python files/         Content pipeline: crops, manifests, export, extraction
web/                  The app (Vite, React, TypeScript, Tailwind)
api/ server/          Owner-only server code, never published (server/README.md)
index.html            Classic home page
vercel.json           Build and routing for Vercel
REDESIGN_PLAN.md      The redesign plan, phase by phase
```

## Content pipeline

See [AGENTS.md](AGENTS.md) for downloading and processing 9231 Further
Mathematics Papers 1–4, 9700 Biology Papers 4–5 and 9701 Chemistry Papers 4–5.

The pipeline runs only when new papers are added. PDFs go in; PNG crops and
JSON come out. A crop's filename ends in a hash of its pixels, so a re-crop
gets a new name and the old file stays where it is: old links keep working,
and extracted questions keep the crops their figure boxes were drawn on.

Each question also gets a vector A4 PDF in `{topic}/print/`, cut from the
same regions of the original paper at true size. The app's **Download PDF**
button merges the questions on screen (after filters) into one file, which
prints as sharp as the paper. `generate_question_assets.py` writes them;
`question_pdf.py` adds them to existing manifests without re-cropping. The
app fetches them from R2, so the bucket allows CORS from the site
(`upload_assets.py --cors` sets the rules).

Crops and PDFs are not in git. They are served from Cloudflare R2 at
`img.topicalpaper.me` under their repo paths, and only exist on the machine
that generated them until `upload_assets.py` uploads them. The pre-push hook
runs that upload automatically (see below), so a push never deploys pages
that point at images R2 doesn't have.

```sh
# Crop questions from the question papers and write each subject's manifest.json.
# Ends by exporting content/ JSON.
python3 "python files/generate_question_assets.py"

# Crop mark-scheme pages, write answers-manifest.json, re-export, and rebuild
# the classic pages.
python3 "python files/generate_answers.py"

# Re-export content/ JSON from the manifests (never opens a PDF).
python3 "python files/export_data.py"

# Rebuild the classic pages from content/.
python3 "python files/build_classic_html.py"

# Check the JSON, the PNGs it points to, and question counts.
python3 "python files/test_content.py"

# Upload new crops and PDFs to R2 (skips files already there; never deletes).
# Needs boto3 and R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and
# R2_BUCKET in .env. The pre-push hook runs this for you.
python3 "python files/upload_assets.py"
```

Enable the pre-push hook once per clone:

```sh
git config core.hooksPath .githooks
```

### Question extraction

For practice sets, a vision model turns each question's crops into
structured text once, ahead of time. A person reviews it before it ships.
Nothing calls a model while a student uses the site.

```sh
cp .env.example .env   # add OPENROUTER_API_KEY and OPENROUTER_MODEL
python3 "python files/extract_questions.py" --pilot --dry-run
python3 "python files/extract_questions.py" --subject 9702 --topic 9702-topic-12-motion-in-a-circle
```

Output goes to `content/{subject}/questions/{id}.json` as drafts. Review them in
the dev server at `/app/dev/review/:subject/:topic`. The format and its checks
are in `python files/question_schema.py`. Question files never contain
mark-scheme text.

## The app

```sh
cd web
npm install
npm run dev          # http://localhost:5173/app/
npm run build        # typecheck, build, and assemble the full site in web/site/
npm run serve:site   # serve web/site/ the way Vercel does
```

The app never bundles content. It fetches the JSON and PNGs from their real
URLs. See [web/README.md](web/README.md) for how that works and for the test
scripts.

## Deploying

Vercel runs `npm run build` in `web/` and serves `web/site/`. That folder holds
the classic pages at their original URLs, with the app under `/app/`.
`vercel.json` sends any other `/app/...` path to the app, and redirects crop
and PDF paths (`/9702/…/x.png`) to `img.topicalpaper.me`. The app loads those
from R2 directly. Upload new images before pushing; the pre-push hook does.

## Credits

Made by Phuc Nguyen (Nicolas) Dangg, an A-Level student.
