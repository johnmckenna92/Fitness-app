#!/usr/bin/env python3
"""
MacroStack Pass 12B: Stream UK Open Food Facts CSV chunks into public.off_uk_products.

Replaces `psql \copy` on Windows machines without PostgreSQL CLI tools installed.
Streams each CSV chunk via PostgreSQL COPY FROM STDIN into a session temp table
and upserts idempotently (ON CONFLICT DO NOTHING) into public.off_uk_products.

Usage:
  pip install "psycopg[binary]"
  python scripts/foods/load_off_uk.py --dsn "postgresql://postgres.PROJECT:[YOUR-PASSWORD]@aws-0-eu-west-2.pooler.supabase.com:5432/postgres"
"""

from __future__ import annotations

import argparse
import getpass
import os
import sys
import time
from pathlib import Path
from urllib.parse import quote

try:
    import psycopg  # type: ignore
except ImportError:
    print(
        'Error: psycopg is not installed. Run: pip install "psycopg[binary]"',
        file=sys.stderr,
    )
    sys.exit(1)

COLUMNS = (
    "barcode, product_name, brands, quantity, serving_size, serving_quantity, "
    "nutrition_data_per, calories_kcal, protein_g, carbs_g, fat_g, "
    "saturated_fat_g, sugar_g, fibre_g, sodium_mg, is_liquid, image_url, categories_tags"
)

CREATE_STAGE_SQL = """
CREATE TEMP TABLE stg_off_uk (
  barcode text,
  product_name text,
  brands text,
  quantity text,
  serving_size text,
  serving_quantity numeric,
  nutrition_data_per text,
  calories_kcal numeric(7,2),
  protein_g numeric(6,2),
  carbs_g numeric(6,2),
  fat_g numeric(6,2),
  saturated_fat_g numeric(6,2),
  sugar_g numeric(6,2),
  fibre_g numeric(6,2),
  sodium_mg numeric(8,2),
  is_liquid boolean,
  image_url text,
  categories_tags text[]
) ON COMMIT DROP;
"""

COPY_SQL = (
    f"COPY stg_off_uk ({COLUMNS}) "
    "FROM STDIN WITH (FORMAT csv, HEADER true);"
)

INSERT_SQL = f"""
INSERT INTO public.off_uk_products ({COLUMNS})
SELECT {COLUMNS}
FROM stg_off_uk
ON CONFLICT (barcode) DO NOTHING;
"""


def resolve_dsn(raw_dsn: str) -> str:
    dsn = raw_dsn.strip()
    if not dsn:
        dsn = input("Paste Supabase Session Pooler URI (port 5432): ").strip()
    if "[YOUR-PASSWORD]" in dsn:
        pw = getpass.getpass("Supabase DB password (input hidden): ")
        dsn = dsn.replace("[YOUR-PASSWORD]", quote(pw, safe=""))
    return dsn


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Bulk-load UK Open Food Facts CSV chunks into public.off_uk_products."
    )
    parser.add_argument(
        "--dsn",
        default=os.environ.get("DATABASE_URL", ""),
        help="Supabase Session Pooler URI (port 5432). Leave [YOUR-PASSWORD] to be prompted safely.",
    )
    parser.add_argument(
        "--csv-dir",
        default="scripts/foods/.off-export",
        help="Directory containing off_uk_part_*.csv files (default: scripts/foods/.off-export)",
    )
    args = parser.parse_args()

    csv_dir = Path(args.csv_dir)
    csv_files = sorted(csv_dir.glob("off_uk_part_*.csv"))
    if not csv_files:
        print(
            f"Error: No off_uk_part_*.csv files found in {csv_dir.resolve()}. "
            "Run extract_off_uk.py first without --size-only.",
            file=sys.stderr,
        )
        return 1

    dsn = resolve_dsn(args.dsn)
    if not dsn:
        print("Error: No database URI provided.", file=sys.stderr)
        return 1

    print(f"[off-uk] Found {len(csv_files)} CSV chunk(s) in {csv_dir}")
    t0 = time.monotonic()

    with psycopg.connect(dsn, connect_timeout=15) as conn:
        for idx, csv_path in enumerate(csv_files, 1):
            t_chunk = time.monotonic()
            size_mb = csv_path.stat().st_size / (1024 * 1024)
            print(f"[off-uk] Loading chunk {idx}/{len(csv_files)}: {csv_path.name} ({size_mb:.1f} MB)...")

            with conn.cursor() as cur:
                cur.execute(CREATE_STAGE_SQL)
                with cur.copy(COPY_SQL) as copy:
                    with csv_path.open("rb") as f:
                        while True:
                            buf = f.read(65536)
                            if not buf:
                                break
                            copy.write(buf)
                cur.execute(INSERT_SQL)
                inserted = cur.rowcount
            conn.commit()
            elapsed = time.monotonic() - t_chunk
            print(f"[off-uk] Chunk {idx} committed ({inserted:,} new rows in {elapsed:.1f}s)")

        print("[off-uk] Running ANALYZE public.off_uk_products...")
        with conn.cursor() as cur:
            cur.execute("ANALYZE public.off_uk_products;")
            cur.execute(
                """
                SELECT
                  count(*) AS total_rows,
                  pg_size_pretty(pg_relation_size('public.off_uk_products')) AS table_size,
                  pg_size_pretty(pg_indexes_size('public.off_uk_products')) AS index_size,
                  pg_size_pretty(pg_total_relation_size('public.off_uk_products')) AS total_size
                FROM public.off_uk_products;
                """
            )
            total_rows, table_size, index_size, total_size = cur.fetchone()
        conn.commit()

    total_elapsed = time.monotonic() - t0
    print(f"[off-uk] Done in {total_elapsed:.1f}s")
    print(
        f"[off-uk] Live table stats -> rows: {total_rows:,} | "
        f"table: {table_size} | indexes: {index_size} | total: {total_size}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
