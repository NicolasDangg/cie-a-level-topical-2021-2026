# Subject expansion

Use the existing PDF crop, mark-scheme and export pipeline for Further Mathematics 9231 (Papers 1–4), Biology 9700 (Papers 4–5), and Chemistry 9701 (Papers 4–5), across all available variants and sessions in 2021–2026.

- [x] Use the locally installed pastpaper downloader, adapt source URL changes where necessary, preserve PDFs and record download outcomes.
- [x] Add syllabus unit definitions; extend PDF filename parsing and topic classification. Keep questions whole, grouped by their principal assessed unit, as existing subjects do. Keep Paper 5 under experimental skills.
- [x] Generate question crops and official mark-scheme entries. Check question sequences, printed marks, answer coverage and asset links before publication.
- [x] Extend JSON export, classic pages, app subject registry, dev asset serving and production assembly. Keep existing subjects and reviewed question text intact.
- [x] Run pipeline regression checks, content verification, TypeScript/build and browser checks. Record real source gaps separately from extraction failures.

No unrelated redesign or deployment is needed. Structured practice text remains subject to the existing draft/review workflow.

## Verified data

624 PDFs (312 question papers and 312 matching schemes; 10,251 pages) passed
subject, variant and year header checks. Outputs contain 1,009 Further
Mathematics questions, 511 Biology questions and 443 Chemistry questions across
49 units. Every question has an official answer entry.

Seventeen duplicate question groups were reviewed against complete questions
and official schemes and assigned consistently by assessed marks. The reviewed
assignments are stored in `additional_subjects.TOPIC_OVERRIDES`. Exports report
zero cross-topic duplicate conflicts and zero missing answers.

All 1,963 new records pass content checks, all 11 new regression tests pass,
and the production build and public-file audit pass. A full comparison of the
228 Further Mathematics/Chemistry question papers found no crop-boundary,
question-text, page or mark differences after the question-column fix.

The assembled-site browser suite passes: 170 classic URLs, parity and repeat
filtering across all 81 topics, app/classic switching, answer panels, keyboard
focus, accessibility and responsive screenshots including all three new
subjects. The site is built in `web/site/`; no deployment was performed.
