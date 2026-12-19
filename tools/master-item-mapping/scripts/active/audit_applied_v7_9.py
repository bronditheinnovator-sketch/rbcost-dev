from __future__ import annotations

import argparse
import csv
import hashlib
import os
import sys
from collections import Counter, defaultdict
from pathlib import Path

FIELDS = [
    "mekari_item_id", "mekari_kode_produk", "mekari_nama_produk",
    "mekari_lv1", "mekari_lv2", "mekari_lv3", "mekari_satuan",
    "mapping_status", "mapping_method", "mapping_notes",
]
EXPECTED_COUNTS = {"Mapped": 1100, "Suggested": 7, "Needs Review": 19, "Create in Mekari": 5}


def clean(value):
    return str(value or "").strip()


def sha256(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def load_csv(path):
    with path.open("r", encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream)
        required = {"excel_row", *FIELDS}
        missing = required - set(reader.fieldnames or [])
        if missing:
            raise ValueError(f"Kolom CSV hilang: {sorted(missing)}")
        rows = list(reader)
    if len(rows) != 1131:
        raise ValueError(f"CSV berisi {len(rows)} baris, seharusnya 1131.")
    counts = Counter(clean(row["mapping_status"]) for row in rows)
    if dict(counts) != EXPECTED_COUNTS:
        raise ValueError(f"Distribusi status tidak sesuai: {dict(counts)}")
    row_numbers = [int(row["excel_row"]) for row in rows]
    if len(row_numbers) != len(set(row_numbers)):
        raise ValueError("excel_row duplikat di CSV.")
    for row in rows:
        if clean(row["mapping_status"]) == "Mapped" and not clean(row["mekari_item_id"]):
            raise ValueError(f"Mapped tanpa Mekari ID pada excel_row {row['excel_row']}")
    return rows


def main():
    parser = argparse.ArgumentParser(description="Read-only audit RBCost V7.9 applied workbook.")
    parser.add_argument("--source", type=Path, default=Path(os.environ["RBCOST_MAPPING_SOURCE"]) if os.getenv("RBCOST_MAPPING_SOURCE") else None)
    parser.add_argument("--mapping", type=Path, default=Path(os.environ["RBCOST_MAPPING_CSV"]) if os.getenv("RBCOST_MAPPING_CSV") else None)
    parser.add_argument("--output", type=Path, required=True, help="Workbook hasil controlled apply V7.9.")
    args = parser.parse_args()
    if not args.source or not args.mapping:
        raise ValueError("Set RBCOST_MAPPING_SOURCE dan RBCOST_MAPPING_CSV, atau gunakan --source/--mapping.")
    source, mapping, output = (p.expanduser().resolve() for p in (args.source, args.mapping, args.output))
    for path in (source, mapping, output):
        if not path.is_file():
            raise FileNotFoundError(path)

    rows = load_csv(mapping)
    mapped = [row for row in rows if clean(row["mapping_status"]) == "Mapped"]
    id_rows = defaultdict(list)
    for row in mapped:
        id_rows[clean(row["mekari_item_id"])].append(int(row["excel_row"]))
    duplicate_ids = {key: value for key, value in id_rows.items() if len(value) > 1}

    source_hash_before = sha256(source)
    try:
        import win32com.client as win32
    except ImportError as exc:
        raise RuntimeError("pywin32 belum tersedia. Jalankan: py -m pip install pywin32") from exc

    excel = win32.DispatchEx("Excel.Application")
    excel.Visible = False
    excel.DisplayAlerts = False
    excel.ScreenUpdating = False
    excel.EnableEvents = False
    source_book = output_book = None
    try:
        source_book = excel.Workbooks.Open(str(source), UpdateLinks=0, ReadOnly=True, AddToMru=False)
        output_book = excel.Workbooks.Open(str(output), UpdateLinks=0, ReadOnly=True, AddToMru=False)

        source_names = [source_book.Worksheets(i).Name for i in range(1, source_book.Worksheets.Count + 1)]
        output_names = [output_book.Worksheets(i).Name for i in range(1, output_book.Worksheets.Count + 1)]
        if source_names != output_names:
            raise RuntimeError("Daftar sheet output berbeda dari sumber.")

        source_raw = source_book.Worksheets("Raw")
        output_raw = output_book.Worksheets("Raw")
        headers = [clean(output_raw.Cells(1, col).Value) for col in range(17, 27)]
        if headers != FIELDS:
            raise RuntimeError(f"Header Q:Z tidak sesuai: {headers}")

        errors = []
        text_id_count = 0
        for row in rows:
            excel_row = int(row["excel_row"])
            actual_range = output_raw.Range(f"Q{excel_row}:Z{excel_row}")
            actual_values = actual_range.Value
            actual = tuple(actual_values[0]) if actual_values else (None,) * 10
            is_mapped = clean(row["mapping_status"]) == "Mapped"
            expected = tuple(clean(row[key]) or None for key in FIELDS) if is_mapped else (None,) * 10

            normalized_actual = tuple(None if value in (None, "") else str(value).strip() for value in actual)
            normalized_expected = tuple(None if value in (None, "") else str(value).strip() for value in expected)
            if normalized_actual != normalized_expected:
                errors.append(f"Q:Z mismatch row {excel_row}")
                continue

            if is_mapped:
                mekari_id = actual[0]
                if not isinstance(mekari_id, str):
                    errors.append(f"Mekari ID bukan teks row {excel_row}: {type(mekari_id).__name__} {mekari_id!r}")
                else:
                    text_id_count += 1

        if errors:
            raise RuntimeError("Audit Q:Z gagal:\n- " + "\n- ".join(errors[:30]))

        # Compare Raw A:P and every used cell/formula on all other sheets against the source.
        raw_last = max(source_raw.UsedRange.Row + source_raw.UsedRange.Rows.Count - 1,
                       max(int(row["excel_row"]) for row in rows))
        for index in range(1, source_book.Worksheets.Count + 1):
            src_sheet = source_book.Worksheets(index)
            out_sheet = output_book.Worksheets(index)
            address = f"A1:P{raw_last}" if src_sheet.Name == "Raw" else src_sheet.UsedRange.Address
            if src_sheet.Range(address).Formula != out_sheet.Range(address).Formula:
                raise RuntimeError(f"Konten/formula berubah: {src_sheet.Name} {address}")

        if sha256(source) != source_hash_before:
            raise RuntimeError("Hash file sumber berubah selama audit.")

        print("RBCOST V7.9 READ-ONLY WORKBOOK AUDIT")
        print(f"CSV rows: {len(rows)} | Mapped: {len(mapped)} | Non-Mapped: {len(rows) - len(mapped)}")
        print(f"Q:Z match CSV: PASS | Non-Mapped blank: PASS ({len(rows) - len(mapped)})")
        print(f"Mekari IDs stored as text: {text_id_count}/{len(mapped)}")
        print("Raw A:P and other sheets: IDENTICAL")
        print(f"Duplicate Mekari IDs: {len(duplicate_ids)} distinct IDs across {sum(len(v) for v in duplicate_ids.values())} rows")
        for item_id, excel_rows in sorted(duplicate_ids.items()):
            print(f"  DUPLICATE {item_id}: rows {','.join(map(str, excel_rows))}")
        print("Source modified: NO")
        print("AUDIT: PASS")
        print(f"Output: {output}")
    finally:
        if output_book is not None:
            output_book.Close(SaveChanges=False)
        if source_book is not None:
            source_book.Close(SaveChanges=False)
        excel.EnableEvents = True
        excel.ScreenUpdating = True
        excel.Quit()


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print("AUDIT FAILED:", exc, file=sys.stderr)
        raise
