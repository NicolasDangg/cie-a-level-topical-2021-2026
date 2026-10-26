# Content pipeline

The repository uses the same PDF → question crops → official answer pages → JSON
pipeline for every published subject. Preserve existing asset URLs and reviewed
files under `content/*/questions/`.

## Additional subjects

9231 includes Papers 1–4; 9700 and 9701 include Papers 4–5. Download every
available variant for 2021–2026 using the installed `pastpaper` package:

```sh
python3 -m venv .venv
.venv/bin/pip install pdfplumber pypdfium2 pillow requests tqdm boto3
.venv/bin/python "python files/download_subjects.py"
.venv/bin/python "python files/classify_new_subjects.py"
.venv/bin/python "python files/generate_question_assets.py" --subject 9231 9700 9701
.venv/bin/python "python files/generate_answers.py" --subject 9231 9700 9701
.venv/bin/python "python files/test_new_subjects.py"
.venv/bin/python "python files/test_content.py" --subject 9231 9700 9701
.venv/bin/python "python files/upload_assets.py" --subject 9231 9700 9701
cd web && npm run build
```

Crops and PDFs live in Cloudflare R2 (`img.topicalpaper.me`), not in git, and
are never deployed by Vercel. Upload them before pushing, or deployed pages
point at missing images; the `.githooks/pre-push` hook does this and blocks
the push if the upload fails. Never re-crop into an existing filename: crop
names carry a hash of their pixels so cached copies and extracted questions'
figure boxes stay valid. Question PDFs (`{topic}/print/`) are named the same way.

The downloader imports the locally installed CLI from
`~/dev/pastpaper-retrieve-aslevel`; it uses its task builder and PDF downloader
without opening the curses UI. `download-report.json` records source URLs and
availability. Requests can be narrowed with `--subject` and `--year`.

Unit classification uses the existing OpenRouter configuration in `.env` and
caches validated per-paper assignments under `_source-pdfs/*/units/`. It uses
the whole question's principal assessed unit. Paper 5 is grouped under
Planning, analysis and evaluation. 9231 topic numbers 11–45 encode syllabus
sections 1.1–4.5 and are displayed with a decimal in the app.

Question rendering checks printed paper mark totals. Biology 2021 includes both
optional essays (115 extracted marks); later Paper 4 papers total 100.
Do not weaken these checks to accommodate an extraction failure. Inspect the
PDF and correct the parser or record an evidence-backed correction.

The optional structured practice-text pipeline is documented in README.md.
Model extractions stay drafts until reviewed; never automatically approve them.
