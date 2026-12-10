"""Bulk download using the installed pastpaper CLI's downloader (without curses)."""
import json
import argparse
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path.home() / "dev/pastpaper-retrieve-aslevel"))
from pastpaper.scraper import build_download_tasks, download_with_retry

# slug, A-Level paper numbers, variants
SUBJECTS = {
    "9231": ("Mathematics-Further-9231", "1234", "1234"),
    "9618": ("Computer Science (for first examination in 2021) (9618)", "34", "123"),
    "9700": ("Biology-9700", "45", "1234"),
    "9701": ("Chemistry-9701", "45", "1234"),
}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--subject", nargs="+", choices=SUBJECTS, default=list(SUBJECTS))
    parser.add_argument("--year", nargs="+", type=int, choices=range(2021, 2027), default=list(range(2021, 2027)))
    args = parser.parse_args()
    tasks = []
    for subject in args.subject:
        slug, papers, variants = SUBJECTS[subject]
        sessions = {"m": "March", "s": "May-June", "w": "Oct-Nov"}
        if subject == "9618":
            # No March series; folders are lower-case, matching the existing manifest.
            sessions = {"s": "may-june", "w": "oct-nov"}
        tasks.extend(build_download_tasks(
            subject, slug, "A-Level", "both (qp & ms)",
            list(sessions), list(sessions.values()),
            [str(y)[2:] for y in args.year],
            [p + v for p in papers for v in variants],
            str(ROOT / subject / "_source-pdfs"),
        ))

    def download(task):
        url, filename = task
        path = Path(filename)
        # The source uses descriptive filenames only for 2026; older papers retain Cambridge names.
        parts = url.split("/")
        if path.name.startswith("9618"):
            # 2021-2025 use the plain URL; 2026 is lower-case with descriptive names.
            _, session_year, kind, variant = path.stem.split("_")
            if session_year[1:] == "26":
                month = {"m": "march", "s": "june", "w": "november"}[session_year[0]]
                label = {"qp": "question-paper", "ms": "mark-scheme"}[kind]
                parts[6:9] = [part.lower() for part in parts[6:9]]
                parts[9] = f"9618-computer-science-{month}-2026-{label}-{variant}.pdf?download=true"
            else:
                parts[8] = parts[8].replace("may-june", "May-June").replace("oct-nov", "Oct-Nov")
            return fetch("/".join(parts), path)
        parts[6] = parts[6].lower()
        parts[7] = parts[7].lower()
        parts[8] = parts[8].lower()
        if parts[8] == "2022-march":
            parts[8] = "2022-feb-march"
        if "2026-" not in parts[8]:
            parts[9] = path.name + "?download=true"
        elif path.name.startswith("9701"):
            _, session_year, kind, variant = path.stem.split("_")
            month = {"m": "march", "s": "june", "w": "november"}[session_year[0]]
            label = {"qp": "question-paper", "ms": "mark-scheme"}[kind]
            parts[9] = f"9701-chemistry-{month}-2026-{label}-{variant}.pdf?download=true"
        return fetch("/".join(parts), path)

    def fetch(url, path):
        filename = str(path)
        if path.is_file() and path.read_bytes().startswith(b"%PDF"):
            ok = True
        else:
            ok = download_with_retry(url, filename, retries=2, timeout=25)
        return {"url": url, "path": str(path.relative_to(ROOT)), "available": ok}

    results = []
    with ThreadPoolExecutor(max_workers=8) as pool:
        for result in pool.map(download, tasks):
            results.append(result)
            if len(results) % 50 == 0:
                print(f"{len(results)}/{len(tasks)} checked; {sum(r['available'] for r in results)} PDFs", flush=True)
    for subject in args.subject:
        records = [r for r in results if r["path"].startswith(subject + "/")]
        report = ROOT / subject / "download-report.json"
        prior = json.loads(report.read_text()) if report.is_file() else []
        merged = {r["path"]: r for r in prior + records}
        report.write_text(json.dumps(list(merged.values()), indent=2) + "\n")
    print(f"Downloaded {sum(r['available'] for r in results)}/{len(results)} PDFs", flush=True)


if __name__ == "__main__":
    main()
