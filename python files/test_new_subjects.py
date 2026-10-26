"""Regression checks for the additional subjects and all their paper variants."""
from pathlib import Path
import unittest
from generate_question_assets import ROOT, parse_pdf, topic_defs, detect_starts, question_spans, classify, marks_in, is_filler
from classify_new_subjects import validate_assignments
from generate_answers import page_markers, ms_url, extract_sections


class NewSubjects(unittest.TestCase):
    def test_array_row_indices_are_not_printed_marks(self):
        text = "1 10 2 [0]\n-1 5 -1 [1]\n-1 16 -1 [2]\n[4]\n[8]\nShow that x = 2. [3]"
        self.assertEqual(marks_in(text), 15)

    def test_additional_answer_page_is_filler(self):
        self.assertTrue(is_filler("Additional page\nIf you use the following page to complete the answer to any question, the question number must be clearly shown."))
        self.assertFalse(is_filler("Question 6 continues on the next page.\n(a) Continue the proof."))

    def test_numbered_marking_points_do_not_start_an_answer_section(self):
        path = ROOT / "9700/_source-pdfs/2022-Oct-Nov/ms/9700_w22_ms_41.pdf"
        sections = extract_sections(path, 10)
        self.assertTrue(sections[6]["text"].startswith("6(a)"), sections[6]["text"][:200])

    def test_reviewed_assignments_match_across_identical_variants(self):
        for variant in ("41", "43"):
            self.assertEqual(classify("9701", 4, "", f"9701-2021-mj-{variant}-q06")[0], 33)
            self.assertEqual(classify("9701", 4, "", f"9701-2024-on-{variant}-q06")[0], 37)
            self.assertEqual(classify("9700", 4, "", f"9700-2025-on-{variant}-q09")[0], 14)
        for variant in ("21", "22"):
            self.assertEqual(classify("9231", 2, "", f"9231-2021-mj-{variant}-q08")[0], 24)

    def test_scheme_with_singular_mark_header(self):
        path = ROOT / "9700/_source-pdfs/2022-May-June/ms/9700_s22_ms_52.pdf"
        self.assertEqual(set(extract_sections(path, 2)), {1, 2})

    def test_maths_schemes_cover_standalone_and_wide_column_numbers(self):
        for filename, folder, count in (("9231_s21_ms_41.pdf", "2021-May-June", 6),
                                        ("9231_s23_ms_23.pdf", "2023-May-June", 8),
                                        ("9231_s26_ms_21.pdf", "2026-May-June", 8)):
            sections = extract_sections(ROOT / "9231/_source-pdfs" / folder / "ms" / filename, count)
            self.assertEqual(set(sections), set(range(1, count + 1)))

    def test_numbered_procedure_steps_are_not_question_starts(self):
        path = ROOT / "9700/_source-pdfs/2024-May-June/qp/9700_s24_qp_51.pdf"
        meta = parse_pdf(path)
        starts = detect_starts(meta)
        self.assertEqual([s["question_number"] for s in starts], [1, 2, 3])
        self.assertEqual([s["page"] for s in starts], [2, 7, 14])

    def test_biology_question_without_subparts_uses_printed_total(self):
        path = ROOT / "9700/_source-pdfs/2025-May-June/qp/9700_s25_qp_41.pdf"
        meta = parse_pdf(path)
        spans = question_spans(meta, detect_starts(meta))
        self.assertEqual(spans[7]["marks"], 6)
        self.assertEqual(sum(s["marks"] for s in spans), 100)

    def test_descriptive_2026_mark_scheme_url(self):
        self.assertEqual(ms_url({"source_pdf": "https://example/9231-june-2026-question-paper-11.pdf"}),
                         "https://example/9231-june-2026-mark-scheme-11.pdf")

    def test_maths_scheme_without_subparts_starts_with_a_formula(self):
        self.assertEqual(page_markers("1 24 + 31 - 2 = 45 B1\n6\n2(a) n - 1 M1", 2, {1}), [(0, 1), (2, 2)])

    def test_classification_requires_every_question_and_a_real_unit(self):
        spans = [{"question_number": 1}, {"question_number": 2}]
        validate_assignments({"1": 11, "2": 12}, spans, {11, 12})
        for bad in ({"1": 11}, {"1": 11, "2": 99}, {"1": 11, "2": "12"}):
            with self.assertRaises(ValueError):
                validate_assignments(bad, spans, {11, 12})

    def test_requested_papers(self):
        for subject, papers in (("9231", "1234"), ("9700", "45"), ("9701", "45")):
            for paper in papers:
                for variant in "1234":
                    meta = parse_pdf(Path(f"{subject}_s26_qp_{paper}{variant}.pdf"))
                    self.assertIsNotNone(meta)
                    self.assertEqual(meta["paper"], int(paper))
            self.assertGreater(len(topic_defs(subject)), 4)

    def test_unrequested_papers(self):
        self.assertIsNone(parse_pdf(Path("9700_s25_qp_12.pdf")))
        self.assertIsNone(parse_pdf(Path("9701_s25_ms_42.pdf")))
        self.assertIsNone(parse_pdf(Path("1234_s25_qp_42.pdf")))


if __name__ == "__main__":
    unittest.main()
