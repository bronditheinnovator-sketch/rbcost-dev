# RBCost Master Item Mapping

This folder contains the Excel/Notion master-item mapping tools.

## V7.9 controlled Excel apply

The active script reads the V7.9 candidate_mapping.csv and:
- Requires 1,131 source rows and audited status counts: 1,100 Mapped, 7 Suggested, 19 Needs Review, 5 Create in Mekari.
- Writes only Mapped rows into Raw columns Q:Z.
- Leaves all non-Mapped target rows blank.
- Copies the source workbook to a new timestamped output; it never overwrites the source or an existing output.
- Verifies written Q:Z values, Raw A:P, all other sheet contents/formulas, and the source file hash.

Run from repository root in Windows PowerShell:

    py -m pip install pywin32
    py tools\master-item-mapping\scripts\active\controlled_apply_v7_9.py

Optional paths:

    py tools\master-item-mapping\scripts\active\controlled_apply_v7_9.py --source "D:\path\source.xlsx" --mapping "tools\master-item-mapping\workspace\output\v7_9_candidate_mapping_20261218_132911\candidate_mapping.csv" --output "D:\path\RBCost Mapping V7.9.xlsx"

The script only writes a new local Excel copy. It does not write to Notion or Supabase.
