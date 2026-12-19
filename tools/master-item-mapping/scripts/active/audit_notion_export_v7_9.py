from __future__ import annotations

import argparse
import csv
import sys
from collections import Counter, defaultdict
from pathlib import Path

EXPECTED_MAPPING_COUNTS = {
    "Mapped": 1100,
    "Suggested": 7,
    "Needs Review": 19,
    "Create in Mekari": 5,
}
EXPECTED_MAPPING_ROWS = 1131
EXPECTED_NOTION_ROWS = 1274

MAPPING_FIELDS = {
    "mekari_item_id", "mekari_kode_produk", "mekari_nama_produk",
    "mekari_satuan", "mekari_lv1", "mekari_lv2", "mekari_lv3",
    "mapping_status", "excel_row",
}
NOTION_FIELDS = {
    "ID Mekari", "Kode Produk", "Nama Produk", "Satuan",
    "Diarsipkan", "LV1", "LV2", "LV3",
}


def read_csv(path: Path) -> list[dict[str, str]]:
    with path.open("r", encoding="utf-8-sig", newline="") as stream:
        return list(csv.DictReader(stream))


def clean(value: object) -> str:
    return " ".join(str(value or "").strip().split())


def norm(value: object) -> str:
    return clean(value).casefold()


def norm_unit(value: object) -> str:
    value = norm(value)
    return {"m1": "m"}.get(value, value)


def norm_lv1(value: object) -> str:
    return " ".join(norm(value).replace("-", " ").replace("_", " ").split())


def archived(value: object) -> bool:
    return norm(value) in {"yes", "true", "1", "ya", "archived"}


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Read-only reconciliation of RBCost V7.9 mapping CSV against a Notion CSV export."
    )
    parser.add_argument("--mapping-csv", required=True, type=Path)
    parser.add_argument("--notion-csv", required=True, type=Path)
    args = parser.parse_args()

    mapping = read_csv(args.mapping_csv)
    notion = read_csv(args.notion_csv)
    if not mapping or not notion:
        raise SystemExit("ERROR: Salah satu CSV kosong.")

    missing_mapping = MAPPING_FIELDS - set(mapping[0])
    missing_notion = NOTION_FIELDS - set(notion[0])
    if missing_mapping:
        raise SystemExit(f"ERROR: Kolom mapping hilang: {sorted(missing_mapping)}")
    if missing_notion:
        raise SystemExit(f"ERROR: Kolom Notion hilang: {sorted(missing_notion)}")

    status_counts = Counter(clean(row["mapping_status"]) for row in mapping)
    notion_ids = [clean(row["ID Mekari"]) for row in notion]
    blank_notion_ids = sum(not item for item in notion_ids)
    notion_id_counts = Counter(item for item in notion_ids if item)
    duplicate_notion_ids = {key: count for key, count in notion_id_counts.items() if count > 1}
    notion_by_id = {clean(row["ID Mekari"]): row for row in notion if clean(row["ID Mekari"])}

    mapped = [row for row in mapping if clean(row["mapping_status"]) == "Mapped"]
    mapped_ids = [clean(row["mekari_item_id"]) for row in mapped]
    blank_mapped_ids = sum(not item for item in mapped_ids)
    missing_ids = sorted({item for item in mapped_ids if item and item not in notion_by_id})
    archived_matches = []
    mismatches: dict[str, list[tuple[str, str, str, str]]] = defaultdict(list)

    field_specs = [
        ("Kode Produk", "mekari_kode_produk", norm),
        ("Nama Produk", "mekari_nama_produk", norm),
        ("Satuan", "mekari_satuan", norm_unit),
        ("LV1", "mekari_lv1", norm_lv1),
        ("LV2", "mekari_lv2", norm),
        ("LV3", "mekari_lv3", norm),
    ]
    duplicate_mapping = defaultdict(list)
    identity_fields = [
        "mekari_kode_produk", "mekari_nama_produk", "mekari_satuan",
        "mekari_lv1", "mekari_lv2", "mekari_lv3",
    ]

    for row in mapped:
        item_id = clean(row["mekari_item_id"])
        duplicate_mapping[item_id].append(row)
        notion_row = notion_by_id.get(item_id)
        if not notion_row:
            continue
        if archived(notion_row["Diarsipkan"]):
            archived_matches.append((item_id, clean(row["excel_row"])))
        lv1 = norm_lv1(row["mekari_lv1"])
        for notion_field, mapping_field, normalizer in field_specs:
            if notion_field in {"LV2", "LV3"} and lv1 in {"upah", "subkon pm"}:
                continue
            expected = normalizer(row[mapping_field])
            actual = normalizer(notion_row[notion_field])
            if expected != actual:
                mismatches[notion_field].append(
                    (item_id, clean(row["excel_row"]), clean(row[mapping_field]), clean(notion_row[notion_field]))
                )

    duplicate_mapping_groups = {
        item_id: rows for item_id, rows in duplicate_mapping.items() if item_id and len(rows) > 1
    }
    duplicate_identity_conflicts = []
    for item_id, rows in duplicate_mapping_groups.items():
        signatures = {tuple(norm(row[field]) for field in identity_fields) for row in rows}
        if len(signatures) > 1:
            duplicate_identity_conflicts.append(item_id)

    blank_lv1 = sum(not clean(row["LV1"]) for row in notion)
    archived_total = sum(archived(row["Diarsipkan"]) for row in notion)
    blank_archive_status = sum(not clean(row["Diarsipkan"]) for row in notion)

    print("RBCOST V7.9 — NOTION EXPORT RECONCILIATION")
    print(f"Mapping rows: {len(mapping)} | statuses: {dict(status_counts)}")
    print(
        f"Notion rows: {len(notion)} | unique IDs: {len(notion_id_counts)}"
        f" | blank IDs: {blank_notion_ids} | duplicate ID groups: {len(duplicate_notion_ids)}"
    )
    print(
        f"Notion archived: {archived_total} | blank archive status: {blank_archive_status}"
        f" | blank LV1: {blank_lv1}"
    )
    print(
        f"Mapped rows: {len(mapped)} | distinct mapped IDs: {len(set(mapped_ids) - {''})}"
        f" | blank mapped IDs: {blank_mapped_ids}"
    )
    print(f"Mapped IDs missing from Notion: {len(missing_ids)}")
    print(f"Mapped IDs archived in Notion: {len(archived_matches)}")
    for field, _, _ in field_specs:
        if field in {"LV2", "LV3"}:
            skipped = sum(norm_lv1(row["mekari_lv1"]) in {"upah", "subkon pm"} for row in mapped)
            print(f"{field} mismatches: {len(mismatches[field])} (UPAH/SUBKON PM exempt: {skipped})")
        else:
            print(f"{field} mismatches: {len(mismatches[field])}")
    print(
        f"Repeated mapping IDs: {len(duplicate_mapping_groups)} groups"
        f" | identity conflicts: {len(duplicate_identity_conflicts)}"
    )

    failures = []
    if len(mapping) != EXPECTED_MAPPING_ROWS:
        failures.append(f"mapping rows expected {EXPECTED_MAPPING_ROWS}, got {len(mapping)}")
    if status_counts != Counter(EXPECTED_MAPPING_COUNTS):
        failures.append(f"mapping status counts differ: {dict(status_counts)}")
    if len(notion) != EXPECTED_NOTION_ROWS:
        failures.append(f"Notion rows expected {EXPECTED_NOTION_ROWS}, got {len(notion)}")
    if blank_notion_ids:
        failures.append(f"Notion has {blank_notion_ids} blank IDs")
    if duplicate_notion_ids:
        failures.append(f"Notion has {len(duplicate_notion_ids)} duplicate ID groups")
    if blank_archive_status:
        failures.append(f"Notion has {blank_archive_status} blank archive statuses")
    if blank_mapped_ids:
        failures.append(f"{blank_mapped_ids} mapped rows have blank Mekari IDs")
    if missing_ids:
        failures.append(f"{len(missing_ids)} mapped IDs missing from Notion: {missing_ids[:10]}")
    if archived_matches:
        failures.append(f"{len(archived_matches)} mapped rows point to archived Notion records")
    for field, rows in mismatches.items():
        if rows:
            failures.append(f"{field}: {len(rows)} metadata mismatches")
    if duplicate_identity_conflicts:
        failures.append(f"duplicate mapping IDs with different identity metadata: {duplicate_identity_conflicts}")

    if failures:
        print("AUDIT: FAIL")
        for failure in failures:
            print(f" - {failure}")
        for field, rows in mismatches.items():
            for item in rows[:5]:
                print(f"   {field} mismatch: ID={item[0]} ExcelRow={item[1]} CSV={item[2]!r} Notion={item[3]!r}")
        return 1

    print("AUDIT: PASS")
    return 0


if __name__ == "__main__":
    sys.exit(main())
