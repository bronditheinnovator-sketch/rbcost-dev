from __future__ import annotations
import argparse, csv, hashlib, os, shutil, sys
from collections import Counter
from datetime import datetime
from pathlib import Path

FIELDS = ["mekari_item_id","mekari_kode_produk","mekari_nama_produk","mekari_lv1","mekari_lv2","mekari_lv3","mekari_satuan","mapping_status","mapping_method","mapping_notes"]
COUNTS = {"Mapped":1100,"Suggested":7,"Needs Review":19,"Create in Mekari":5}
DEFAULT_SOURCE = Path(os.environ["RBCOST_MAPPING_SOURCE"]).expanduser() if os.getenv("RBCOST_MAPPING_SOURCE") else None
DEFAULT_MAPPING = Path(os.environ["RBCOST_MAPPING_CSV"]).expanduser() if os.getenv("RBCOST_MAPPING_CSV") else None

def clean(v): return str(v or "").strip()
def file_hash(p):
    h=hashlib.sha256()
    with p.open("rb") as f:
        for chunk in iter(lambda:f.read(1024*1024),b""): h.update(chunk)
    return h.hexdigest()
def read_mapping(path):
    with path.open("r",encoding="utf-8-sig",newline="") as f:
        reader=csv.DictReader(f)
        required={"excel_row","excel_nama","excel_satuan","excel_lv1",*FIELDS}
        missing=sorted(required-set(reader.fieldnames or []))
        if missing: raise ValueError(f"Kolom CSV hilang: {missing}")
        rows=list(reader)
    if len(rows)!=1131: raise ValueError(f"Jumlah baris {len(rows)}, target 1131.")
    numbers=[]; counts=Counter(clean(r["mapping_status"]) for r in rows)
    for r in rows:
        try: n=int(r["excel_row"])
        except Exception: raise ValueError(f"excel_row tidak valid: {r.get('excel_row')}")
        if n<2: raise ValueError(f"excel_row di luar area data: {n}")
        numbers.append(n); status=clean(r["mapping_status"]); item_id=clean(r["mekari_item_id"])
        if status=="Mapped":
            if not item_id: raise ValueError(f"Mapped tanpa ID pada baris {n}")
            for key in ("mekari_nama_produk","mekari_satuan","mekari_lv1"):
                if not clean(r[key]): raise ValueError(f"Mapped tanpa {key} pada baris {n}")
        elif item_id: raise ValueError(f"Non-Mapped memiliki ID pada baris {n}")
    if len(numbers)!=len(set(numbers)): raise ValueError("excel_row duplikat.")
    if dict(counts)!=COUNTS: raise ValueError(f"Status tidak sesuai: {dict(counts)}")
    return rows

def main():
    p=argparse.ArgumentParser(description="RBCost V7.9 copy-only Excel mapping apply")
    p.add_argument("--source",type=Path,default=DEFAULT_SOURCE,help="Workbook sumber; dapat memakai RBCOST_MAPPING_SOURCE.")
    p.add_argument("--mapping",type=Path,default=DEFAULT_MAPPING,help="CSV kandidat V7.9; dapat memakai RBCOST_MAPPING_CSV.")
    p.add_argument("--output",type=Path,default=None)
    a=p.parse_args()
    if a.source is None:
        raise ValueError("Sumber Excel belum ditentukan. Gunakan --source atau set RBCOST_MAPPING_SOURCE.")
    if a.mapping is None:
        raise ValueError("CSV mapping belum ditentukan. Gunakan --mapping atau set RBCOST_MAPPING_CSV.")
    source=a.source.expanduser().resolve(); mapping=a.mapping.expanduser().resolve()
    if not source.is_file(): raise FileNotFoundError(source)
    if not mapping.is_file(): raise FileNotFoundError(mapping)
    rows=read_mapping(mapping); mapped=[r for r in rows if clean(r["mapping_status"])=="Mapped"]
    output=a.output.resolve() if a.output else (source.parent.parent/"output"/f"Item Database v26-10.1 - RUMAH - RBCost Mapping V7.9 {datetime.now():%Y%m%d_%H%M%S}.xlsx")
    if output==source: raise ValueError("Output tidak boleh sama dengan sumber.")
    output.parent.mkdir(parents=True,exist_ok=True)
    if output.exists(): raise FileExistsError(f"Output sudah ada: {output}")
    source_hash=file_hash(source)
    print("RBCOST V7.9 CONTROLLED EXCEL APPLY")
    print("Source:",source); print("Mapping:",mapping); print("Output:",output)
    print("Rows:",len(rows),"Mapped:",len(mapped),"Statuses:",dict(Counter(clean(r["mapping_status"]) for r in rows)))
    shutil.copy2(source,output)
    try:
        import win32com.client as win32
    except ImportError as e:
        output.unlink(missing_ok=True)
        raise RuntimeError("pywin32 belum tersedia. Jalankan: py -m pip install pywin32") from e
    excel=win32.DispatchEx("Excel.Application")
    excel.Visible=False; excel.DisplayAlerts=False; excel.ScreenUpdating=False; excel.EnableEvents=False
    src=dst=None
    try:
        src=excel.Workbooks.Open(str(source),UpdateLinks=0,ReadOnly=True,AddToMru=False)
        dst=excel.Workbooks.Open(str(output),UpdateLinks=0,ReadOnly=False,AddToMru=False)
        names_src=[src.Worksheets(i).Name for i in range(1,src.Worksheets.Count+1)]
        names_dst=[dst.Worksheets(i).Name for i in range(1,dst.Worksheets.Count+1)]
        if names_src!=names_dst: raise RuntimeError("Daftar sheet berubah saat penyalinan.")
        sraw=src.Worksheets("Raw"); draw=dst.Worksheets("Raw")
        headers=[clean(draw.Cells(1,c).Value) for c in range(17,27)]
        if headers!=FIELDS: raise ValueError(f"Header Q:Z tidak cocok: {headers}")
        raw_last=max(sraw.UsedRange.Row+sraw.UsedRange.Rows.Count-1,max(int(r["excel_row"]) for r in rows))
        snapshots={}
        for i in range(1,src.Worksheets.Count+1):
            sh=src.Worksheets(i); addr=f"A1:P{raw_last}" if sh.Name=="Raw" else sh.UsedRange.Address
            snapshots[sh.Name]=(addr,sh.Range(addr).Formula)
        occupied=[]
        for r in rows:
            n=int(r["excel_row"]); v=draw.Range(f"Q{n}:Z{n}").Value
            if v and any(x not in (None,"") for x in v[0]):
                occupied.append(n)
                if len(occupied)>=20: break
        if occupied: raise RuntimeError(f"Area Q:Z sudah terisi, contoh baris: {occupied}")
        for i,r in enumerate(mapped,1):
            n=int(r["excel_row"]); values=tuple(clean(r[k]) or None for k in FIELDS)
            # Mekari IDs are identifiers, not quantities: force text before writing to prevent Excel numeric coercion.
            draw.Range(f"Q{n}").NumberFormat = "@"
            draw.Range(f"Q{n}:Z{n}").Value=(values,)
            if i%100==0 or i==len(mapped): print(f"Progress {i}/{len(mapped)}")
        dst.Save(); dst.Close(SaveChanges=False); dst=None
        check=excel.Workbooks.Open(str(output),UpdateLinks=0,ReadOnly=True,AddToMru=False)
        try:
            raw=check.Worksheets("Raw"); errors=[]
            for r in rows:
                n=int(r["excel_row"]); actual=raw.Range(f"Q{n}:Z{n}").Value
                actual=tuple(actual[0]) if actual else (None,)*10
                expected=tuple(clean(r[k]) or None for k in FIELDS) if clean(r["mapping_status"])=="Mapped" else (None,)*10
                if actual!=expected:
                    errors.append(n)
                    if len(errors)>=20: break
            if errors: raise RuntimeError(f"Verifikasi Q:Z gagal: {errors}")
            for i in range(1,check.Worksheets.Count+1):
                sh=check.Worksheets(i); addr,expected=snapshots[sh.Name]
                if sh.Range(addr).Formula!=expected:
                    raise RuntimeError(f"Konten/formula non-target berubah: {sh.Name} {addr}")
        finally: check.Close(SaveChanges=False)
        if file_hash(source)!=source_hash: raise RuntimeError("Hash workbook sumber berubah.")
        print("VERIFY: PASS | Mapped:",len(mapped),"| Non-Mapped blank:",len(rows)-len(mapped))
        print("Raw A:P and other sheets: IDENTICAL")
        print("Source modified: NO")
        print("Output:",output)
    finally:
        if dst is not None: dst.Close(SaveChanges=False)
        if src is not None: src.Close(SaveChanges=False)
        excel.EnableEvents=True; excel.ScreenUpdating=True; excel.Quit()

if __name__=="__main__":
    try: main()
    except Exception as e:
        print("FAILED:",e,file=sys.stderr)
        raise
