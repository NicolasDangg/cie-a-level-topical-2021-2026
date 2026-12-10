---
name: add-past-papers
description: Add a new year or exam series of CIE past papers to topicalpaper - download with the pastpaper package, crop questions and mark schemes, sort by syllabus unit, upload to Cloudflare R2, and push to main. Use when asked to add, download or publish past papers for a subject, year, series or paper number.
---

# Add past papers to the site

Read `AGENTS.md` and `README.md` first; this is the order of work and the traps.
Run everything from the repo root with `.venv/bin/python`.

## 1. Settle the scope

Check the request against what the subject has (`SUBJECTS` in
`python files/generate_question_assets.py`). The site holds A2 papers: 9618 is
Papers 3 and 4 (there is no Paper 5), sciences are 4 and 5, 9231 is 1-4. If the
paper numbers don't exist, ask.

## 2. Restore the subject's existing files

Crops are not in git, and the export and tests open them. Before changing a
subject, download from R2 every file referenced by its `manifest.json`,
`answers-manifest.json` and `content/{subject}/questions/*.json` that is not on
disk (use `upload_assets.client()` and `s3.download_file`; the key is the repo
path). Without this the export fails or marks things missing.

Also make sure every mark scheme PDF named in `answers-manifest.json` is under
`{subject}/_source-pdfs/`. `generate_answers.py` rebuilds all years, so a
missing PDF turns an old answer into "unavailable". Look in
`.claude/worktrees/*/` first, then re-download.

## 3. Download

```sh
.venv/bin/python "python files/download_subjects.py" --subject 9618 --year 2026
```

It uses the `pastpaper` package in `~/dev/pastpaper-retrieve-aslevel` (the
`pastpaper` command itself is an interactive curses UI). A subject missing from
`SUBJECTS` there needs adding. Folder names must match the manifest's case.
2026 files have descriptive remote names; a series that 404s is not released.

## 4. Look at what arrived

Render a few pages. pastpapers.co's 2026 files are PapaCambridge copies with
watermarks, a trace ID and a "do not re-host" notice. Tell the user. Never
strip watermarks or trace IDs, and don't work around a site that refuses
automated requests (XtremePapers returns 403).

## 5. Crop, sort, answer

```sh
.venv/bin/python "python files/generate_question_assets.py" --subject 9618 --year 2026
.venv/bin/python "python files/generate_answers.py" --subject 9618
```

Always pass `--year`, so earlier records are kept as they are. 9231, 9700 and
9701 need `classify_new_subjects.py` before cropping.

Then check:

- Each paper's marks sum to its printed total (9618: 75 per paper).
- Old records are unchanged compared with `git show HEAD:{subject}/manifest.json`.
- Every new answer's text starts with its own question number.
- View contact sheets of the new crops: nothing cut off, no blank pages.
- **Read every new question and check its unit.** The 9618 and 9702 rules are
  keywords. File by where most marks are (e.g. file-handling or assembly code
  is 20, not 19 or 15) and add corrections to `CS_TOPIC_OVERRIDES` or
  `PHYSICS_TOPIC_OVERRIDES`. After moving one, delete its not-yet-uploaded
  crops and print PDF from the old topic folder.

## 6. Update the pinned numbers and test

- `EXPECTED_COUNTS` in `python files/test_content.py`
- the 407/449-style assert in `python files/test_topic_classification.py` (9618)
- the table in `README.md` and the hand-written counts in `index.html`

```sh
.venv/bin/python "python files/test_content.py" --subject 9618
.venv/bin/python "python files/test_topic_classification.py"
cd web && npm run build
```

`test_extract.py` and `test_answer_links.py` need 9702 files on disk.

## 7. Upload, then push

```sh
.venv/bin/python "python files/upload_assets.py" --subject 9618 --dry-run
.venv/bin/python "python files/upload_assets.py" --subject 9618
```

The dry run should list only new files. `AccessDenied` (boto3 may show it as
"Connection was closed") means the R2 key in `.env` is read-only: the token
needs Object Read & Write on the bucket. Stop and tell the user; never
`git push --no-verify`.

After the upload, request a few new URLs on `img.topicalpaper.me`, commit only
the files for this change, and push to `main` if the user asked. The
`.githooks/pre-push` hook uploads anything still missing
(`git config core.hooksPath .githooks`).
