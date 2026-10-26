#!/usr/bin/env python3
"""Upload question crops, mark-scheme crops and PDFs to R2 (img.topicalpaper.me).

The site no longer deploys PNGs or PDFs: the app loads them from R2 and
vercel.json redirects their old site paths there. Each file keeps its repo
path as its key, so /9702/<topic>/assets/<crop>.png becomes
https://img.topicalpaper.me/9702/<topic>/assets/<crop>.png.

Run after generate_question_assets.py / generate_answers.py. Files already in
the bucket at the same size are skipped, and nothing is ever deleted, so older
crops stay available to extracted questions that use them. Credentials come
from the environment or .env: R2_ACCOUNT_ID, R2_ACCESS_KEY_ID,
R2_SECRET_ACCESS_KEY, R2_BUCKET. Needs boto3.
"""
from __future__ import annotations

import argparse
import mimetypes
import os
import sys
from concurrent.futures import ThreadPoolExecutor, as_completed

from llm_config import ROOT, _read_dotenv

SUBJECTS = ["9618", "9702", "9990", "9231", "9700", "9701"]
TYPES = {".png", ".pdf"}
CACHE = "public, max-age=31536000, immutable"  # crop names change with their pixels
# The app fetches question PDFs to merge them for "Download PDF", which needs CORS.
CORS = [{
    "AllowedOrigins": ["https://topicalpaper.me", "https://www.topicalpaper.me", "https://*.vercel.app",
                       "http://localhost:5173", "http://localhost:4173"],
    "AllowedMethods": ["GET", "HEAD"],
    "AllowedHeaders": ["*"],
    "MaxAgeSeconds": 86400,
}]


def local_files(subjects):
    """Every PNG/PDF the site used to publish, by key (repo-relative path)."""
    files = {}
    for subject in subjects:
        for path in (ROOT / subject).rglob("*"):
            rel = path.relative_to(ROOT)
            if path.suffix.lower() in TYPES and path.is_file() and not any(
                part.startswith(".") or part == "__pycache__" for part in rel.parts
            ):
                files[rel.as_posix()] = path
    return files


def client():
    import boto3
    from botocore.config import Config

    dotenv = _read_dotenv(ROOT / ".env")
    get = lambda name: (os.environ.get(name) or dotenv.get(name) or "").strip()  # noqa: E731
    names = ("R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET")
    missing = [n for n in names if not get(n)]
    if missing:
        raise SystemExit(f"Missing {', '.join(missing)}. Set them in the environment or in .env.")
    s3 = boto3.client(
        "s3",
        endpoint_url=f"https://{get('R2_ACCOUNT_ID')}.r2.cloudflarestorage.com",
        aws_access_key_id=get("R2_ACCESS_KEY_ID"),
        aws_secret_access_key=get("R2_SECRET_ACCESS_KEY"),
        region_name="auto",
        config=Config(retries={"max_attempts": 8, "mode": "adaptive"}, max_pool_connections=32),
    )
    return s3, get("R2_BUCKET")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--subject", nargs="+", choices=SUBJECTS, default=SUBJECTS)
    parser.add_argument("--dry-run", action="store_true", help="list what would be uploaded")
    parser.add_argument("--cors", action="store_true", help="set the bucket's CORS rules, then exit")
    args = parser.parse_args()
    if args.cors:
        s3, bucket = client()
        s3.put_bucket_cors(Bucket=bucket, CORSConfiguration={"CORSRules": CORS})
        print(f"CORS set on {bucket}")
        return

    files = local_files(args.subject)
    s3, bucket = client()
    existing = {}
    for subject in args.subject:
        for page in s3.get_paginator("list_objects_v2").paginate(Bucket=bucket, Prefix=f"{subject}/"):
            existing.update((o["Key"], o["Size"]) for o in page.get("Contents", []))
    todo = sorted(k for k, p in files.items() if existing.get(k) != p.stat().st_size)
    print(f"{len(files)} local files, {len(todo)} to upload to {bucket}")
    if args.dry_run:
        print("\n".join(todo[:50]) + (f"\n… and {len(todo) - 50} more" if len(todo) > 50 else ""))
        return

    def upload(key):
        s3.upload_file(str(files[key]), bucket, key, ExtraArgs={
            "ContentType": mimetypes.guess_type(key)[0] or "application/octet-stream",
            "CacheControl": CACHE,
        })

    failed = []
    with ThreadPoolExecutor(16) as pool:
        futures = {pool.submit(upload, key): key for key in todo}
        for done, future in enumerate(as_completed(futures), 1):
            try:
                future.result()
            except Exception as exc:  # reported below; a re-run retries only these
                failed.append(f"{futures[future]}: {exc}")
            if done % 500 == 0 or done == len(todo):
                print(f"  {done}/{len(todo)}")
    for line in failed:
        print("FAILED", line)
    print(f"uploaded {len(todo) - len(failed)}, failed {len(failed)}")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
