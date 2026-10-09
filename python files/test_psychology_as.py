"""AS classification and official mark-scheme regression checks."""
from pathlib import Path
import json
from collections import defaultdict

from generate_question_assets import classify, parse_pdf, detect_starts, question_spans
from generate_answers import extract_sections

ROOT = Path(__file__).resolve().parent.parent


def main():
    assert parse_pdf(Path("9990_s21_qp_11.pdf"))["paper"] == 1
    cases = [
        (1, "Canli et al. (brain scans and emotions)", "biological"),
        (1, "Hölzel et al. (mindfulness and brain scans)", "biological"),
        (1, "Pozzulo et al. (line-ups)", "cognitive"),
        (1, "Baron‑Cohen et al. (eyes test)", "cognitive"),
        (1, "Baron-\nCohen et al. (eyes test)", "cognitive"),
        (1, "Pepperberg (parrot learning)", "learning"),
        (1, "Yamamoto et al. (chimpanzee helping)", "social"),
        (1, "Compare Bandura and Milgram", "issues-and-debates"),
        (1, "Describe the cognitive approach", "cognitive"),
        (2, "Evaluate Bandura's sampling technique", "research-methods"),
    ]
    for paper, text, slug in cases:
        assert classify("9990", paper, text, "9990-2021-mj-11-q01")[2] == f"9990-as-{slug}"
    assert classify("9990", 3, "", "9990-2021-mj-31-q01")[2] == "9990-topic-01-clinical-psychology"
    for variant, count in (("11", 9), ("21", 10)):
        path = ROOT / f"9990/_source-pdfs/2021-May-June/ms/9990_s21_ms_{variant}.pdf"
        sections = extract_sections(path, count)
        assert set(sections) == set(range(1, count + 1)), (variant, sections.keys())
        assert sections[count]["text"].startswith(str(count))
    sections = extract_sections(ROOT / "9990/_source-pdfs/2021-Oct-Nov/ms/9990_w21_ms_12.pdf", 9)
    assert sections[9]["text"].startswith("(9) Evaluate")
    meta = parse_pdf(ROOT / "9990/_source-pdfs/2021-Oct-Nov/qp/9990_w21_qp_12.pdf")
    spans = question_spans(meta, detect_starts(meta))
    assert 12 not in [r["page"] for r in spans[-1]["page_ranges"]]
    manifest = json.loads((ROOT / "9990/manifest.json").read_text())
    records = [r for r in manifest["records"] if r["paper"] in (1, 2)]
    assert len(records) == 631
    totals = defaultdict(int)
    for r in records:
        totals[(r["year"], r["session_code"], r["variant"])] += r["marks"]
        assert r["topic_slug"].startswith("9990-as-")
    assert len(totals) == 64 and set(totals.values()) == {60}
    answers = json.loads((ROOT / "9990/answers-manifest.json").read_text())
    by_id = {r["id"]: r for r in answers["records"]}
    assert all(by_id[r["id"]]["status"] == "available" for r in records)
    print("AS Psychology checks passed")


if __name__ == "__main__":
    main()
