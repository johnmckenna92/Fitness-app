#!/usr/bin/env python3
"""
MacroStack Pass 12B: Standalone UK Open Food Facts Sizing & Bulk-Seed Script

Reads the Open Food Facts Hugging Face Parquet dataset (or a local .parquet file)
via DuckDB SQL, filters strictly to UK products (en:united-kingdom) with valid
8-14 digit barcodes, non-empty product names, and polyol-safe macro sanity bounds,
deduplicates barcodes for PRIMARY KEY safety, reports exact row counts and
estimated Postgres storage size (Free 500 MB vs Pro 8 GB fit), and optionally
exports COPY-ready CSV chunks + load_off_uk.sql.

Usage:
  pip install duckdb
  python scripts/foods/extract_off_uk.py --size-only
  python scripts/foods/extract_off_uk.py --out-dir scripts/foods/.off-export --chunk-size 50000
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

try:
    import duckdb  # type: ignore
except ImportError:
    print("Error: duckdb is not installed. Run: pip install duckdb", file=sys.stderr)
    sys.exit(1)

DEFAULT_PARQUET_SOURCE = (
    "https://huggingface.co/datasets/openfoodfacts/product-database/resolve/main/food.parquet"
)


def build_filter_sql(available_cols: set[str]) -> str:
    """Build DuckDB SQL matching the live Open Food Facts Parquet schema."""
    if "product_name" not in available_cols:
        raise RuntimeError("Parquet source is missing required column: product_name")
    if "nutriments" not in available_cols:
        raise RuntimeError("Parquet source is missing required column: nutriments")
    if "countries_tags" not in available_cols:
        raise RuntimeError("Parquet source is missing required column: countries_tags")

    brands_expr = (
        "NULLIF(trim(CAST(brands AS VARCHAR)), '')"
        if "brands" in available_cols
        else "CAST(NULL AS VARCHAR)"
    )
    quantity_expr = (
        "NULLIF(trim(CAST(quantity AS VARCHAR)), '')"
        if "quantity" in available_cols
        else "CAST(NULL AS VARCHAR)"
    )
    serving_size_expr = (
        "NULLIF(trim(CAST(serving_size AS VARCHAR)), '')"
        if "serving_size" in available_cols
        else "CAST(NULL AS VARCHAR)"
    )
    serving_qty_expr = (
        "TRY_CAST(serving_quantity AS DOUBLE)"
        if "serving_quantity" in available_cols
        else "CAST(NULL AS DOUBLE)"
    )
    nutrition_per_expr = (
        "NULLIF(trim(CAST(nutrition_data_per AS VARCHAR)), '')"
        if "nutrition_data_per" in available_cols
        else "CAST(NULL AS VARCHAR)"
    )
    categories_expr = (
        "COALESCE(categories_tags, []::VARCHAR[])"
        if "categories_tags" in available_cols
        else "[]::VARCHAR[]"
    )
    scans_order_expr = (
        "TRY_CAST(unique_scans_n AS BIGINT) DESC NULLS LAST, "
        if "unique_scans_n" in available_cols
        else ""
    )
    obsolete_filter = (
        "AND lower(trim(COALESCE(CAST(obsolete AS VARCHAR), ''))) NOT IN ('1', 'true', 'yes', 'y')"
        if "obsolete" in available_cols
        else ""
    )
    no_nutr_filter = (
        "AND lower(trim(COALESCE(CAST(no_nutrition_data AS VARCHAR), ''))) NOT IN ('1', 'true', 'yes', 'y', 'on')"
        if "no_nutrition_data" in available_cols
        else ""
    )

    def nutr_100g(name: str) -> str:
        return (
            f"TRY_CAST(list_extract(list_filter(nutriments, "
            f"lambda x: x.\"name\" = '{name}'), 1).\"100g\" AS DOUBLE)"
        )

    kcal_expr = nutr_100g("energy-kcal")
    kj_expr = nutr_100g("energy-kj")
    energy_expr = nutr_100g("energy")
    prot_expr = nutr_100g("proteins")
    carbs_expr = nutr_100g("carbohydrates")
    fat_expr = nutr_100g("fat")
    sat_fat_expr = nutr_100g("saturated-fat")
    sugar_expr = nutr_100g("sugars")
    fibre_expr = nutr_100g("fiber")
    sodium_expr = nutr_100g("sodium")
    salt_expr = nutr_100g("salt")

    return f"""
WITH uk_raw AS (
  SELECT
    regexp_replace(trim(CAST(code AS VARCHAR)), '\\s+', '', 'g') AS barcode,
    COALESCE(
      NULLIF(trim(list_extract(list_filter(product_name, lambda x: x.lang = 'en' AND trim(COALESCE(x."text", '')) <> ''), 1)."text"), ''),
      NULLIF(trim(list_extract(list_filter(product_name, lambda x: x.lang = 'main' AND trim(COALESCE(x."text", '')) <> ''), 1)."text"), ''),
      NULLIF(trim(list_extract(list_filter(product_name, lambda x: trim(COALESCE(x."text", '')) <> ''), 1)."text"), '')
    ) AS product_name,
    {brands_expr} AS brands,
    {quantity_expr} AS quantity,
    {serving_size_expr} AS serving_size,
    {serving_qty_expr} AS serving_quantity,
    {nutrition_per_expr} AS nutrition_data_per,
    (
      {kcal_expr} IS NOT NULL
      OR {kj_expr} IS NOT NULL
      OR {energy_expr} IS NOT NULL
      OR {prot_expr} IS NOT NULL
      OR {carbs_expr} IS NOT NULL
      OR {fat_expr} IS NOT NULL
    ) AS has_macro_field,
    CASE
      WHEN {kcal_expr} > 0 THEN ROUND({kcal_expr}, 2)
      WHEN {kj_expr} > 0 THEN ROUND({kj_expr} / 4.184, 2)
      WHEN {energy_expr} > 0 THEN ROUND({energy_expr} / 4.184, 2)
      ELSE 0.0
    END AS calories_kcal,
    GREATEST(0.0, COALESCE({prot_expr}, 0.0)) AS protein_g,
    GREATEST(0.0, COALESCE({carbs_expr}, 0.0)) AS carbs_g,
    GREATEST(0.0, COALESCE({fat_expr}, 0.0)) AS fat_g,
    {sat_fat_expr} AS saturated_fat_g,
    {sugar_expr} AS sugar_g,
    {fibre_expr} AS fibre_g,
    CASE
      WHEN {sodium_expr} > 0 THEN ROUND({sodium_expr} * 1000.0, 2)
      WHEN {salt_expr} > 0 THEN ROUND({salt_expr} * 400.0, 2)
      ELSE NULL
    END AS sodium_mg,
    (
      lower(COALESCE({nutrition_per_expr}, '')) = '100ml'
      OR regexp_matches(
        lower(COALESCE({quantity_expr}, '') || ' ' || COALESCE({serving_size_expr}, '')),
        '(^|[^a-z0-9])[0-9]+(\\.[0-9]+)?\\s*(ml|cl|l)([^a-z]|$)'
      )
      OR list_contains({categories_expr}, 'en:beverages')
      OR list_contains({categories_expr}, 'en:sodas')
      OR list_contains({categories_expr}, 'en:waters')
      OR list_contains({categories_expr}, 'en:juices')
      OR list_contains({categories_expr}, 'en:milks')
    ) AS is_liquid,
    CAST(NULL AS VARCHAR) AS image_url,
    {categories_expr} AS categories_tags
    {", unique_scans_n" if "unique_scans_n" in available_cols else ""}
  FROM read_parquet(?)
  WHERE countries_tags IS NOT NULL
    AND list_contains(countries_tags, 'en:united-kingdom')
    {obsolete_filter}
    {no_nutr_filter}
),
filtered AS (
  SELECT
    barcode,
    left(product_name, 300) AS product_name,
    left(brands, 200) AS brands,
    left(quantity, 100) AS quantity,
    left(serving_size, 120) AS serving_size,
    CASE WHEN serving_quantity > 0 AND serving_quantity < 10000 THEN ROUND(serving_quantity, 2) ELSE NULL END AS serving_quantity,
    nutrition_data_per,
    ROUND(calories_kcal, 2) AS calories_kcal,
    ROUND(protein_g, 2) AS protein_g,
    ROUND(carbs_g, 2) AS carbs_g,
    ROUND(fat_g, 2) AS fat_g,
    CASE WHEN saturated_fat_g >= 0 AND saturated_fat_g <= 100 THEN ROUND(saturated_fat_g, 2) ELSE NULL END AS saturated_fat_g,
    CASE WHEN sugar_g >= 0 AND sugar_g <= 100 THEN ROUND(sugar_g, 2) ELSE NULL END AS sugar_g,
    CASE WHEN fibre_g >= 0 AND fibre_g <= 100 THEN ROUND(fibre_g, 2) ELSE NULL END AS fibre_g,
    CASE WHEN sodium_mg >= 0 AND sodium_mg <= 100000 THEN ROUND(sodium_mg, 2) ELSE NULL END AS sodium_mg,
    COALESCE(is_liquid, false) AS is_liquid,
    image_url,
    categories_tags
  FROM uk_raw
  WHERE regexp_matches(barcode, '^[0-9]{{8,14}}$')
    AND product_name IS NOT NULL
    AND length(product_name) >= 2
    AND has_macro_field
    AND (protein_g + carbs_g + fat_g) <= 105.0
    AND calories_kcal >= 0.0
    AND calories_kcal <= 950.0
    AND (4.0 * protein_g + 9.0 * fat_g) <= (calories_kcal * 1.35 + 15.0)
    AND NOT (calories_kcal = 0.0 AND ((protein_g + fat_g) >= 5.0 OR carbs_g >= 15.0))
    AND NOT (calories_kcal >= 120.0 AND (4.0 * protein_g + 4.0 * carbs_g + 9.0 * fat_g) < (calories_kcal * 0.25))
  QUALIFY row_number() OVER (
    PARTITION BY barcode
    ORDER BY {scans_order_expr}length(product_name) DESC
  ) = 1
)
SELECT * FROM filtered
"""


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Extract and size UK Open Food Facts products via DuckDB."
    )
    parser.add_argument(
        "--input",
        default=DEFAULT_PARQUET_SOURCE,
        help="Parquet file path or Hugging Face URL",
    )
    parser.add_argument(
        "--out-dir",
        default="scripts/foods/.off-export",
        help="Output directory for CSV chunks",
    )
    parser.add_argument(
        "--chunk-size",
        type=int,
        default=50000,
        help="Rows per CSV chunk (default: 50000)",
    )
    parser.add_argument(
        "--size-only",
        action="store_true",
        help="Print sizing report only without writing CSV files",
    )
    args = parser.parse_args()

    con = duckdb.connect(database=":memory:")
    if args.input.startswith("http://") or args.input.startswith("https://"):
        con.execute("INSTALL httpfs; LOAD httpfs;")

    print(f"[off-uk] Inspecting Parquet schema: {args.input}")
    schema_rows = con.execute(
        "DESCRIBE SELECT * FROM read_parquet(?) LIMIT 0",
        [args.input],
    ).fetchall()
    available_cols = {str(r[0]) for r in schema_rows}

    print("[off-uk] Scanning and materialising valid UK rows (single pass)...")
    filter_sql = build_filter_sql(available_cols)
    con.execute(f"CREATE TEMP TABLE uk_filtered AS {filter_sql}", [args.input])

    row_count, est_row_bytes = con.execute(
        """
        SELECT
          count(*) AS row_count,
          COALESCE(AVG(
            length(barcode) + length(product_name) + COALESCE(length(brands), 0)
            + COALESCE(length(quantity), 0) + COALESCE(length(serving_size), 0)
            + COALESCE(length(image_url), 0) + 120
          ), 0) AS est_row_bytes
        FROM uk_filtered
        """
    ).fetchone()
    row_count = int(row_count or 0)
    est_row_bytes = float(est_row_bytes or 0.0)

    # Postgres heap (~1.25x) + tsvector/trgm GIN + PK indexes (~1.65x heap)
    table_mb = (row_count * est_row_bytes * 1.25) / (1024 * 1024)
    index_mb = table_mb * 1.65
    total_mb = table_mb + index_mb

    print(f"[off-uk] Valid deduplicated UK rows: {row_count:,}")
    print(f"[off-uk] Estimated table heap: {table_mb:.1f} MB")
    print(f"[off-uk] Estimated GIN + PK indexes: {index_mb:.1f} MB")
    print(f"[off-uk] Estimated total Postgres footprint: {total_mb:.1f} MB")
    if total_mb <= 350:
        print("[off-uk] Fit verdict: Fits comfortably on Supabase Free (500 MB) and Pro (8 GB).")
    elif total_mb <= 6500:
        print("[off-uk] Fit verdict: Exceeds Supabase Free (500 MB); fits cleanly on Supabase Pro (8 GB).")
    else:
        print("[off-uk] Fit verdict: Large dataset; consider trimming categories_tags or raising storage quota.")

    if args.size_only or row_count == 0:
        return 0

    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    chunk_size = max(1000, int(args.chunk_size))
    total_chunks = (row_count + chunk_size - 1) // chunk_size

    sql_lines = [
        "-- Generated by scripts/foods/extract_off_uk.py",
        "-- Load chunks into public.off_uk_products via psql \\copy:",
    ]

    for idx in range(total_chunks):
        offset = idx * chunk_size
        csv_path = out_dir / f"off_uk_part_{idx + 1:03d}.csv"
        export_sql = f"""
        COPY (
          SELECT
            barcode, product_name, brands, quantity, serving_size, serving_quantity,
            nutrition_data_per, calories_kcal, protein_g, carbs_g, fat_g,
            saturated_fat_g, sugar_g, fibre_g, sodium_mg, is_liquid, image_url,
            '{{' || array_to_string(
              list_transform(
                categories_tags,
                lambda x: '"' || replace(replace(COALESCE(x, ''), '\\', '\\\\'), '"', '\\"') || '"'
              ),
              ','
            ) || '}}' AS categories_tags
          FROM uk_filtered
          ORDER BY barcode ASC
          LIMIT {chunk_size} OFFSET {offset}
        ) TO '{csv_path.as_posix()}' (HEADER, DELIMITER ',', QUOTE '"', ESCAPE '"');
        """
        con.execute(export_sql)
        print(f"[off-uk] Wrote {csv_path}")
        sql_lines.append(
            f"\\copy public.off_uk_products (barcode,product_name,brands,quantity,serving_size,serving_quantity,nutrition_data_per,calories_kcal,protein_g,carbs_g,fat_g,saturated_fat_g,sugar_g,fibre_g,sodium_mg,is_liquid,image_url,categories_tags) FROM '{csv_path.as_posix()}' WITH (FORMAT csv, HEADER true);"
        )

    loader_path = out_dir / "load_off_uk.sql"
    loader_path.write_text("\n".join(sql_lines) + "\n", encoding="utf-8")
    print(f"[off-uk] Wrote loader script: {loader_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())