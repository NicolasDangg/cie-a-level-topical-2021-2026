"""Checks scoped paper generation and safe content export cleanup."""
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import export_data
import generate_question_assets


class PipelineScopeTests(unittest.TestCase):
    def test_text_parser_copy_is_paired_with_render_pdf(self):
        with tempfile.TemporaryDirectory() as temp:
            render_path = Path(temp) / "2026-May-June" / "qp" / "9702_s26_qp_41.pdf"
            text_path = render_path.parent.parent / "qp-text" / render_path.name
            render_path.parent.mkdir(parents=True)
            text_path.parent.mkdir(parents=True)
            render_path.touch()
            text_path.touch()

            self.assertEqual(generate_question_assets.text_pdf_path(render_path), text_path)
            text_path.unlink()
            self.assertEqual(generate_question_assets.text_pdf_path(render_path), render_path)

    def test_2026_missing_reasons_distinguish_unissued_and_unreleased_papers(self):
        march = generate_question_assets.missing_reason("9702", 2026, "m", "41", "2026-10-22")
        october = generate_question_assets.missing_reason("9702", 2026, "w", "41", "2026-10-22")

        self.assertEqual(march, "Cambridge's 2026 March series has only Paper 4 variant 42; variant 41 was not issued.")
        self.assertEqual(
            october,
            "Not yet publicly available from the checked sources as of 2026-10-22; the November 2026 AS & A Level results release is scheduled for 2027-01-07.",
        )

    def test_selected_year_replaces_only_that_year(self):
        existing = [
            {"year": 2025, "session_code": "mj", "variant": "41", "id": "kept"},
            {"year": 2026, "session_code": "m", "variant": "42", "id": "replaced"},
        ]
        generated = [{"year": 2026, "session_code": "m", "variant": "42", "id": "new"}]

        merged = generate_question_assets.merge_year_scoped(generated, existing, {2026})

        self.assertEqual([item["id"] for item in merged], ["kept", "new"])

    def test_export_cleanup_preserves_unowned_duplicate_files(self):
        with tempfile.TemporaryDirectory() as temp:
            topic_dir = Path(temp) / "topics"
            topic_dir.mkdir()
            stale = topic_dir / "retired-topic.json"
            duplicate = topic_dir / "retired-topic 2.json"
            live = topic_dir / "live-topic.json"
            stale.write_text("stale")
            duplicate.write_text("icloud copy")
            live.write_text("live")

            export_data.remove_stale_topic_files(
                topic_dir,
                [{"slug": "retired-topic"}, {"slug": "live-topic"}],
                {"live-topic"},
            )

            self.assertFalse(stale.exists())
            self.assertEqual(duplicate.read_text(), "icloud copy")
            self.assertTrue(live.is_file())


if __name__ == "__main__":
    unittest.main()
