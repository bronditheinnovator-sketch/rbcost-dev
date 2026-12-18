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

Set the two local input paths for the current run:

    $env:RBCOST_MAPPING_SOURCE = "D:\path\source.xlsx"
    $env:RBCOST_MAPPING_CSV = "tools\master-item-mapping\workspace\output\<candidate-folder>\candidate_mapping.csv"

Then run:

    py tools\master-item-mapping\scripts\active\controlled_apply_v7_9.py

You can also pass paths explicitly:

    py tools\master-item-mapping\scripts\active\controlled_apply_v7_9.py --source "D:\path\source.xlsx" --mapping "D:\path\candidate_mapping.csv" --output "D:\path\RBCost Mapping V7.9.xlsx"

The script intentionally does not guess which candidate CSV is current. Provide the audited V7.9 CSV explicitly, either through the command-line arguments or the environment variables above. The environment variables apply only to the current PowerShell session unless you choose to persist them.

The script only writes a new local Excel copy. It does not write to Notion or Supabase.
