from pathlib import Path
import csv
import shutil
import win32com.client as win32

BASE = Path(__file__).resolve().parent.parent
SOURCE_FILE = BASE / "input" / "Item Database v26-10.1 - RUMAH (update harga) - Copy.xlsx"
MAPPING_FILE = BASE / "output" / "mapping_final_v6.csv"
OUTPUT_FILE = BASE / "output" / "Item Database v26-10.1 - RUMAH (update harga) - RBCost Mapping.xlsx"
SHEET_NAME = "Raw"
EXPECTED_HEADERS = ["mekari_item_id","mekari_kode_produk","mekari_nama_produk","mekari_lv1","mekari_lv2","mekari_lv3","mekari_satuan","mapping_status","mapping_method","mapping_notes"]
EXPECTED_STATUS = {"Mapped":1097,"Needs Review":8,"Create in Mekari":26}

def clean(value):
    return str(value or "").strip()

def read_mapping():
    with open(MAPPING_FILE,encoding="utf-8-sig",newline="") as f:
        reader=csv.DictReader(f)
        required=["excel_row"]+EXPECTED_HEADERS
        missing=[x for x in required if x not in (reader.fieldnames or [])]
        if missing: raise ValueError(f"Kolom CSV tidak lengkap: {missing}")
        return list(reader)

def validate_mapping(rows):
    if len(rows)!=1131: raise ValueError(f"Jumlah data tidak sesuai: {len(rows)}")
    nums=[int(r["excel_row"]) for r in rows]
    if any(n<2 for n in nums): raise ValueError("Nomor baris Excel di luar area data.")
    if len(nums)!=len(set(nums)): raise ValueError("Nomor baris Excel duplikat.")
    counts={}
    for r in rows:
        status=clean(r["mapping_status"]); counts[status]=counts.get(status,0)+1
        item_id=clean(r["mekari_item_id"])
        if status=="Mapped" and not item_id: raise ValueError(f"Mapped tanpa ID pada row {r['excel_row']}")
        if status!="Mapped" and item_id: raise ValueError(f"Non-Mapped memiliki ID pada row {r['excel_row']}")
    if counts!=EXPECTED_STATUS: raise ValueError(f"Status tidak sesuai: {counts}")
    print("Validasi V6 PASS:",counts)

def main():
    if not SOURCE_FILE.exists() or not MAPPING_FILE.exists(): raise FileNotFoundError("Workbook/CSV V6 tidak ditemukan.")
    if OUTPUT_FILE.exists(): raise FileExistsError(f"Output sudah ada: {OUTPUT_FILE}")
    rows=read_mapping(); validate_mapping(rows); shutil.copy2(SOURCE_FILE,OUTPUT_FILE)
    excel=win32.DispatchEx("Excel.Application"); excel.Visible=False; excel.DisplayAlerts=False
    wb=None
    try:
        wb=excel.Workbooks.Open(str(OUTPUT_FILE),UpdateLinks=0,ReadOnly=False,AddToMru=False)
        ws=wb.Worksheets(SHEET_NAME)
        headers=[clean(ws.Cells(1,c).Value) for c in range(17,27)]
        if headers!=EXPECTED_HEADERS: raise ValueError(f"Header Q:Z tidak cocok: {headers}")
        for r in rows:
            n=int(r["excel_row"]); existing=ws.Range(f"Q{n}:Z{n}").Value
            if existing and any(v not in (None,"") for v in existing[0]): raise ValueError(f"Q:Z row {n} sudah terisi.")
        mapped=[r for r in rows if clean(r["mapping_status"])=="Mapped"]
        for i,r in enumerate(mapped,1):
            n=int(r["excel_row"]); values=tuple(clean(r[k]) or None for k in EXPECTED_HEADERS)
            ws.Range(f"Q{n}:Z{n}").Value=(values,)
            if i%100==0: print(f"Progress {i}/{len(mapped)}")
        wb.Save(); wb.Close(SaveChanges=False); wb=None
    finally:
        if wb is not None: wb.Close(SaveChanges=False)
        excel.Quit()
    print("V6 apply selesai:",OUTPUT_FILE)

if __name__=="__main__": main()
