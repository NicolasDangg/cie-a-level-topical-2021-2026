#!/usr/bin/env python3
"""Vector PDFs of questions, cut straight from the question papers.

Each question gets an A4 PDF holding the same regions as its PNG crops, at true
size and clipped from the original pages, so text and diagrams print sharp. The
app merges the questions a student is looking at into one download.

Run on its own to add PDFs to existing manifests without re-cropping:
    python3 "python files/question_pdf.py" [--subject 9618 9702]
"""
from __future__ import annotations

import ctypes
import hashlib
import io
import json
import re
from collections import defaultdict

import pypdfium2 as pdfium
import pypdfium2.raw as raw

A4_WIDTH, A4_HEIGHT = 595.28, 841.89
SIDE = 42  # side margin of the PNG crops, and of the paper itself
TOP, BOTTOM, GAP = 48, 40, 14
CAPTION_SIZE = 8.5


def _caption(doc, page, text):
    obj = raw.FPDFPageObj_NewTextObj(doc, b"Helvetica", CAPTION_SIZE)
    wide = ctypes.create_string_buffer((text + "\0").encode("utf-16-le"))
    raw.FPDFText_SetText(obj, ctypes.cast(wide, ctypes.POINTER(raw.FPDF_WCHAR)))
    raw.FPDFPageObj_SetFillColor(obj, 90, 98, 110, 255)
    raw.FPDFPageObj_Transform(obj, 1, 0, 0, 1, SIDE, A4_HEIGHT - TOP + 12)
    raw.FPDFPage_InsertObject(page, obj)


def _region(dest, src, page_no, top, bottom):
    """A form object of one crop region, with its bottom-left corner at (0, 0)."""
    single = pdfium.PdfDocument.new()
    single.import_pages(src, [page_no - 1])
    page = single[0]
    width, height = page.get_size()
    # The form's bounding box is the page's media box, so this is also the clip.
    # What lies outside is hidden, not removed: rewriting the page's content
    # with pdfium changes how some diagrams render.
    box = (SIDE, height - bottom, width - SIDE, height - top)
    raw.FPDFPage_SetMediaBox(page, *box)
    raw.FPDFPage_SetCropBox(page, *box)
    xobject = raw.FPDF_NewXObjectFromPage(dest, single, 0)
    form = raw.FPDF_NewFormObjectFromXObject(xobject)
    raw.FPDF_CloseXObject(xobject)
    page.close()
    single.close()
    return form, box[2] - box[0], box[3] - box[1]


def question_pdf(src, page_ranges, caption):
    """PDF bytes of one question: `page_ranges` as {"page", "top", "bottom"} in
    PDF points from the top of the page, the same boxes the PNG crops use."""
    dest = pdfium.PdfDocument.new()
    page, y = None, 0.0
    for i, pr in enumerate(page_ranges):
        form, width, height = _region(dest, src, pr["page"], pr["top"], pr["bottom"])
        scale = min(1.0, (A4_HEIGHT - TOP - BOTTOM) / height)
        if page is None or y - height * scale < BOTTOM:
            if page is not None:
                raw.FPDFPage_GenerateContent(page)
            page = dest.new_page(A4_WIDTH, A4_HEIGHT)
            y = A4_HEIGHT - TOP
            if i == 0:
                _caption(dest, page, caption)
        y -= height * scale
        raw.FPDFPageObj_Transform(form, scale, 0, 0, scale, (A4_WIDTH - width * scale) / 2, y)
        raw.FPDFPage_InsertObject(page, form)
        y -= GAP
    raw.FPDFPage_GenerateContent(page)
    buffer = io.BytesIO()
    dest.save(buffer)
    dest.close()
    # pdfium stamps the time and a random file ID. Zero the time and derive the ID
    # from the content (both same-length, so offsets hold) so the same question
    # always produces the same bytes, and so the same filename.
    data = re.sub(rb"/CreationDate\(D:[^)]*\)", lambda m: re.sub(rb"\d", b"0", m.group()), buffer.getvalue())
    blank = b"/ID[<%s><%s>]" % (b"0" * 32, b"0" * 32)
    data = re.sub(rb"/ID\[<[0-9A-F]{32}><[0-9A-F]{32}>\]", blank, data)
    digest = hashlib.md5(data).hexdigest().upper().encode()
    return data.replace(blank, b"/ID[<%s><%s>]" % (digest, digest))


def caption_for(record, subject_name):
    return (f"{record['subject']} {subject_name} · {record['session']} {record['year']} · "
            f"Paper {record['variant']} · Question {record['question_number']}")


def write_question_pdf(src, page_ranges, caption, folder, stem):
    """Save as <stem>-<content hash>.pdf (served immutable, like the crops) and return the filename."""
    data = question_pdf(src, page_ranges, caption)
    filename = f"{stem}-{hashlib.sha256(data).hexdigest()[:10]}.pdf"
    folder.mkdir(parents=True, exist_ok=True)
    target = folder / filename
    if not target.is_file():
        target.write_bytes(data)
    return filename


def backfill(subject):
    """Add pdf_path to every record of an existing manifest, from the same spans the crops used."""
    import generate_question_assets as gqa

    subject_dir = gqa.ROOT / subject
    path = subject_dir / "manifest.json"
    manifest = json.loads(path.read_text(encoding="utf-8"))
    by_paper = defaultdict(list)
    for record in manifest["records"]:
        by_paper[record["local_pdf"]].append(record)
    skipped = []
    for local_pdf, records in sorted(by_paper.items()):
        meta = gqa.parse_pdf(subject_dir / local_pdf)
        spans = {s["question_number"]: s for s in gqa.question_spans(meta, gqa.detect_starts(meta))}
        src = pdfium.PdfDocument(str(meta["path"]))
        for record in records:
            span = spans.get(record["question_number"])
            # Only trust spans that still land on the pages the crops came from.
            if not span or [pr["page"] for pr in span["page_ranges"]] != record["source_pages"]:
                record.pop("pdf_path", None)
                skipped.append(record["id"])
                continue
            filename = write_question_pdf(src, span["page_ranges"], caption_for(record, manifest["subject_name"]),
                                          subject_dir / record["topic_slug"] / "print", record["id"])
            record["pdf_path"] = f"{record['topic_slug']}/print/{filename}"
        src.close()
    path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    return {"subject": subject, "records": len(manifest["records"]), "skipped": skipped}


if __name__ == "__main__":
    import argparse

    import export_data
    import generate_question_assets as gqa

    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--subject", nargs="+", choices=gqa.SUBJECTS)
    selected = parser.parse_args().subject or list(gqa.SUBJECTS)
    for subject in selected:
        print(json.dumps(backfill(subject)))
        if (gqa.ROOT / subject / "answers-manifest.json").is_file():
            export_data.export_subject(subject)
    export_data.save_tape_cache()
