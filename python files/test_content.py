#!/usr/bin/env python3
"""Checks for the exported content/ JSON against the source manifests.

Never opens a PDF. Run after export_data.py.
"""
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import question_schema  # noqa: E402
from export_data import MARKS_CORRECTIONS, SUBJECTS, find_duplicates  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
CONTENT = ROOT / "content"
SCHEMA = "topicalpaper-content/v2"
# Pinned totals (carried over from test_answer_links.py, 9990 added).
EXPECTED_COUNTS = {"9702": 484, "9618": 407, "9990": 1007, "9231": 1009, "9700": 511, "9701": 443}
# Printed paper totals, by paper number. A question's marks are summed from its
# text, so a total that doesn't match means marks were misread. 9990 isn't
# checked: its papers print questions for options a student doesn't answer.
PAPER_TOTALS = {"9702": {4: 100, 5: 30}, "9618": {3: 75, 4: 75},
                "9231": {1: 75, 2: 75, 3: 50, 4: 50},
                "9700": {4: 100, 5: 30}, "9701": {4: 100, 5: 30}}
ID_RE = re.compile(r"^(9702|9618|9990|9231|9700|9701)-20\d\d-(m|mj|on)-\d\d-q\d\d$")

failures = []
warnings = []


def check(condition, message):
    if not condition:
        failures.append(message)
    return condition


def load(path):
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        failures.append(f"{path.relative_to(ROOT)}: does not parse ({exc})")
        return None
    check(isinstance(data, dict) and data.get("schema") == SCHEMA,
          f"{path.relative_to(ROOT)}: missing or wrong schema field")
    return data


def png_exists(url):
    return url.startswith("/") and url.endswith(".png") and (ROOT / url.lstrip("/")).is_file()


def pdf_exists(url):
    path = ROOT / url.lstrip("/")
    return url.startswith("/") and url.endswith(".pdf") and path.is_file() and path.read_bytes()[:5] == b"%PDF-"


# Question crops start just below the running header and end just above the
# footer, so a crop whose only ink sits in its top or bottom few pixels shows
# nothing but a sliver of header/footer. Crops render at 120 dpi: 18px ≈ 11pt,
# the height of a header or footer line.
INK_LEVEL = 200
EDGE_PX = 18


def crop_ink_problem(path):
    """Why a question crop shows no question content, or None if it does."""
    from PIL import Image
    with Image.open(path) as image:
        ink = image.convert("L").point(lambda v: 255 if v < INK_LEVEL else 0)
    width, height = ink.size
    if ink.getbbox() is None:
        return "blank crop (no ink)"
    middle = ink.crop((0, EDGE_PX, width, height - EDGE_PX)).getbbox() if height > 2 * EDGE_PX else None
    if middle is None:
        return "only ink is in the header/footer bands"
    left, top, right, bottom = middle
    # A "BLANK PAGE" sheet: one short centred line on an otherwise empty page.
    if height > 600 and bottom - top < 30 and right - left < width * 0.4:
        return f"looks like a BLANK PAGE sheet (ink only in a {right - left}x{bottom - top}px box)"
    return None


def check_subject(subject):
    manifest = json.loads((ROOT / subject / "manifest.json").read_text(encoding="utf-8"))
    answers = json.loads((ROOT / subject / "answers-manifest.json").read_text(encoding="utf-8"))
    source = {r["id"]: r for r in manifest["records"]}
    paper_marks = {}  # (year, session, variant, paper) -> {question number: marks}
    source_answers = {a["id"]: a for a in answers["records"]}

    check(len(source) == len(manifest["records"]), f"{subject}: duplicate ids in manifest.json")
    check(len(manifest["records"]) == EXPECTED_COUNTS[subject],
          f"{subject}: manifest has {len(manifest['records'])} records, expected {EXPECTED_COUNTS[subject]}")
    check(set(source_answers) == set(source), f"{subject}: answers-manifest ids differ from manifest ids")
    if subject in ("9231", "9700", "9701"):
        _, conflicts = find_duplicates(ROOT / subject, manifest["records"])
        check(not conflicts, f"{subject}: identical questions assigned to different units: {conflicts}")
        downloads = json.loads((ROOT / subject / "download-report.json").read_text())
        downloaded = {r["path"].removeprefix(subject + "/") for r in downloads if r["available"] and "/qp/" in r["path"]}
        check({p["local_path"] for p in manifest["papers"]} == downloaded,
              f"{subject}: downloaded question papers are missing from the manifest")

    # Every JSON file under content/{subject} parses and carries the schema.
    for path in sorted((CONTENT / subject).rglob("*.json")):
        if path.name.endswith(" 2.json"):
            continue
        if "questions" not in path.relative_to(CONTENT / subject).parts:  # own schema, checked below
            load(path)

    index = load(CONTENT / subject / "index.json")
    if index is None:
        return 0
    check(index["subject"] == subject, f"{subject}: index subject is {index['subject']!r}")
    check([t["slug"] for t in index["topics"]] == [t["slug"] for t in manifest["topics"]],
          f"{subject}: index topics differ from manifest topics")
    check(len(index["papers"]) == len(manifest["papers"]), f"{subject}: paper count differs")
    check(len(index["missing_papers"]) == len(manifest["coverage"]["missing_papers"]),
          f"{subject}: missing-paper count differs")
    topic_files = {p.stem for p in (CONTENT / subject / "topics").glob("*.json") if not p.stem.endswith(" 2")}
    check(topic_files == {t["slug"] for t in index["topics"]}, f"{subject}: stray or missing topic files")

    seen = {}
    duplicate_counts = []
    for topic in index["topics"]:
        slug = topic["slug"]
        data = load(CONTENT / subject / "topics" / f"{slug}.json")
        if data is None:
            continue
        questions = data["questions"]
        expected_ids = [r["id"] for r in manifest["records"] if r["topic_slug"] == slug]
        check(topic["question_count"] == len(questions) == len(expected_ids),
              f"{slug}: count index={topic['question_count']} file={len(questions)} manifest={len(expected_ids)}")
        check([q["id"] for q in questions] == sorted(expected_ids, key=lambda i: (
                  source[i]["year"], source[i]["session_code"], source[i]["variant"], source[i]["question_number"])),
              f"{slug}: question order differs from the questions.html order")

        # duplicate_of: an earlier question in this topic, same sitting and
        # question number, same marks, never itself a duplicate.
        position = {q["id"]: i for i, q in enumerate(questions)}
        by_id = {q["id"]: q for q in questions}
        dups = 0
        for i, q in enumerate(questions):
            target = q.get("duplicate_of", "missing")
            if not check(target != "missing", f"{q['id']}: no duplicate_of field"):
                continue
            if target is None:
                continue
            dups += 1
            t = by_id.get(target)
            if not check(t is not None and position[target] < i, f"{q['id']}: duplicate_of {target} is not an earlier question in {slug}"):
                continue
            check(t["duplicate_of"] is None, f"{q['id']}: duplicate_of {target}, which is itself a duplicate")
            check(all(t[k] == q[k] for k in ("year", "session_code", "paper", "question_number", "marks")) and t["variant"] != q["variant"],
                  f"{q['id']}: duplicate_of {target} is a different sitting, question or mark total")
        check(topic.get("distinct_count") == len(questions) - dups, f"{slug}: distinct_count {topic.get('distinct_count')} != {len(questions) - dups}")
        duplicate_counts.append((slug, len(questions), len(questions) - dups))

        # While the old pages still exist, confirm order against them directly.
        old_html = ROOT / subject / slug / "questions.html"
        if old_html.is_file():
            html_ids = re.findall(r"<article class='question' id='([^']+)'", old_html.read_text(encoding="utf-8"))
            check(html_ids == [q["id"] for q in questions], f"{slug}: order differs from {old_html.name}")

        for q in questions:
            qid = q["id"]
            paper_marks.setdefault((q["year"], q["session_code"], q["variant"], q["paper"]), {})[q["question_number"]] = q["marks"] or 0
            check(qid not in seen, f"{qid}: appears in {seen.get(qid)} and {slug}")
            seen[qid] = slug
            check(bool(ID_RE.match(qid)), f"{qid}: malformed id")
            check("text_excerpt" not in q, f"{qid}: text_excerpt leaked into content")
            r = source.get(qid)
            if not check(r is not None, f"{qid}: not in manifest.json"):
                continue
            for key in ("year", "session", "session_code", "paper", "variant", "question_number", "marks", "source_pages"):
                expected = MARKS_CORRECTIONS.get(qid, r[key]) if key == "marks" else r[key]
                check(q[key] == expected, f"{qid}: {key} {q[key]!r} != manifest {expected!r}")
            check(q["source_pdf_url"] == r["source_pdf"], f"{qid}: source PDF URL differs")
            # Same PNG files as before, just rooted at the site root.
            check(q["image_paths"] == [f"/{subject}/{p}" for p in r["image_paths"]], f"{qid}: image paths differ")
            for url in q["image_paths"]:
                if check(png_exists(url), f"{qid}: missing question PNG {url}"):
                    problem = crop_ink_problem(ROOT / url.lstrip("/"))
                    check(problem is None, f"{qid}: {url}: {problem}")
            # The vector PDF the app merges for "Download PDF", cut from the same regions.
            pdf = q.get("pdf_path")
            if check(pdf == f"/{subject}/{r.get('pdf_path')}", f"{qid}: PDF path {pdf!r} differs from manifest"):
                check(pdf_exists(pdf), f"{qid}: missing question PDF {pdf}")
            check("BLANK PAGE" not in r.get("text_excerpt", ""), f"{qid}: crop text includes a BLANK PAGE sheet")
            if subject in ("9231", "9700", "9701"):
                check(bool(q["image_paths"]) and isinstance(q["marks"], int) and q["marks"] > 0,
                      f"{qid}: question has no crops or valid marks")
            if not q["image_paths"]:
                warnings.append(f"{qid}: no question crops (marks={q['marks']})")

            a = q.get("answer")
            sa = source_answers.get(qid)
            if not check(a is not None and a["status"] != "missing" and sa is not None, f"{qid}: no answer entry"):
                continue
            check(a["status"] == sa["status"], f"{qid}: answer status differs")
            if subject in ("9231", "9700", "9701"):
                check(a["status"] == "available", f"{qid}: official answer is unavailable")
            check(a["mark_scheme_url"] == sa["source_pdf_url"], f"{qid}: mark-scheme URL differs")
            check(a["mark_scheme_text"] == sa["text"], f"{qid}: mark-scheme text differs")
            check(a["source_pages"] == sa["source_pages"], f"{qid}: answer source pages differ")
            check(len(a["image_paths"]) == len(sa["image_paths"]), f"{qid}: answer image count differs")
            for url in a["image_paths"]:
                check(png_exists(url), f"{qid}: missing answer PNG {url}")
            if a["status"] == "available":
                check(bool(a["mark_scheme_text"]) and bool(a["image_paths"]), f"{qid}: available answer is empty")
            # Tape positions: one entry per page, bands in order and inside the page.
            tapes = a.get("tape", [])
            check(len(tapes) == len(a["image_paths"]), f"{qid}: {len(tapes)} tape entries for {len(a['image_paths'])} mark-scheme pages")
            for t in tapes:
                if t is None:
                    continue
                left, answer_left, right = t["x"]
                check(0 <= left < answer_left < right <= 1, f"{qid}: tape columns {t['x']} out of order")
                ys = [y for band in t["bands"] for y in band["y"]]
                check(ys == sorted(ys) and all(0 <= y <= 1 for y in ys), f"{qid}: tape bands out of order or off the page")

    check(set(seen) == set(source), f"{subject}: {len(set(source) - set(seen))} manifest questions not exported")
    for (year, session, variant, paper), marks in sorted(paper_marks.items()):
        want = PAPER_TOTALS.get(subject, {}).get(paper)
        if subject == "9700" and year == 2021 and paper == 4:
            want = 115
        check(want is None or sum(marks.values()) == want,
              f"{subject} {year} {session} {variant}: questions add up to {sum(marks.values())} marks, the paper has {want}")
    check_questions(subject, index)
    for slug, total, distinct in duplicate_counts:
        print(f"  {slug}: {total} questions, {distinct} distinct")
    return len(seen)


def check_questions(subject, index):
    """Extracted question files: valid when reviewed, honest about problems when draft."""
    folder = CONTENT / subject / "questions"
    if not folder.is_dir():
        return
    questions = {}
    for topic in index["topics"]:
        for q in json.loads((CONTENT / subject / "topics" / f"{topic['slug']}.json").read_text(encoding="utf-8"))["questions"]:
            questions[q["id"]] = q
    statuses = {}
    for path in sorted(folder.glob("*.json")):
        rel = path.relative_to(ROOT)
        try:
            doc = json.loads(path.read_text(encoding="utf-8"))
        except ValueError as exc:
            failures.append(f"{rel}: does not parse ({exc})")
            continue
        q = questions.get(path.stem)
        if not check(q is not None, f"{rel}: no question {path.stem} in {subject}"):
            continue
        check(doc.get("id") == path.stem, f"{rel}: id {doc.get('id')!r} doesn't match the file name")
        check(q["duplicate_of"] is None, f"{rel}: {path.stem} repeats {q['duplicate_of']}; extract the original instead")
        # Figure boxes are fractions of the crops a file was extracted from, so a file
        # keeps those crops when the question is re-cropped under new names.
        source_images = doc.get("source_images")
        check(isinstance(source_images, list) and bool(source_images), f"{rel}: missing source images")
        for url in source_images or []:
            check(png_exists(url), f"{rel}: missing source image {url}")
            check(Path(url).name.startswith(f"{path.stem}-p"), f"{rel}: source image {url} belongs to another question")
        check(doc.get("marks_total") == q["marks"], f"{rel}: marks_total differs from the question")
        found = question_schema.problems(doc, q["marks"])
        status = doc.get("status")
        statuses[status] = statuses.get(status, 0) + 1
        if status == "reviewed":
            check(not found, f"{rel}: reviewed but has problems: {found}")
        else:
            check(sorted(doc.get("problems", [])) == sorted(found), f"{rel}: stored problems are out of date")
        for fig in doc.get("figures", []):
            check(png_exists(fig.get("source_image", "")), f"{rel}: figure {fig.get('id')} source image missing")
    print(f"  {subject} extracted questions: " + ", ".join(f"{n} {s}" for s, n in sorted(statuses.items(), key=str)))


def main():
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--subject", nargs="+", choices=SUBJECTS)
    selected = parser.parse_args().subject or SUBJECTS
    totals = {}
    for subject in selected:
        totals[subject] = check_subject(subject)
    stray = {p.name for p in CONTENT.iterdir()} - set(SUBJECTS) if CONTENT.is_dir() else set()
    check(not stray, f"content/: unexpected entries {sorted(stray)}")

    for subject, count in totals.items():
        print(f"{subject}: {count} questions exported")
    for w in warnings:
        print(f"WARNING {w}")
    if failures:
        for f in failures:
            print(f"FAIL {f}")
        print(f"{len(failures)} failure(s)")
        sys.exit(1)
    print("OK")


if __name__ == "__main__":
    main()
