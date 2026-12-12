-- RBCost · QC: pembatalan persetujuan dengan pengembalian nilai Aktual ke Komitmen.
ALTER TABLE rbcost.penerimaan_qc
  DROP CONSTRAINT IF EXISTS penerimaan_qc_status_check;
ALTER TABLE rbcost.penerimaan_qc
  ADD CONSTRAINT penerimaan_qc_status_check
  CHECK (status = ANY (ARRAY[
    'menunggu_review'::text, 'disetujui'::text, 'dikembalikan'::text,
    'persetujuan_dibatalkan'::text
  ]));
ALTER TABLE rbcost.penerimaan_qc
  ADD COLUMN IF NOT EXISTS dibatalkan_oleh uuid REFERENCES rbcost.pengguna(user_id),
  ADD COLUMN IF NOT EXISTS dibatalkan_pada timestamptz;

CREATE OR REPLACE FUNCTION public.rbcost_putuskan_penerimaan_qc(
  p_penerimaan_qc_id uuid, p_aksi text, p_catatan text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = rbcost, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_rec rbcost.penerimaan_qc%ROWTYPE;
  v_item rbcost.pemesanan_item%ROWTYPE;
  v_pm rbcost.pemesanan%ROWTYPE;
  v_kategori rbcost.kategori_budget%ROWTYPE;
  v_note text := trim(coalesce(p_catatan,''));
  v_amount numeric(18,2);
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Sesi login diperlukan.'; END IF;
  SELECT * INTO v_rec FROM rbcost.penerimaan_qc WHERE id=p_penerimaan_qc_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Catatan penerimaan tidak ditemukan.'; END IF;
  SELECT * INTO v_item FROM rbcost.pemesanan_item WHERE id=v_rec.pemesanan_item_id FOR UPDATE;
  SELECT * INTO v_pm FROM rbcost.pemesanan WHERE id=v_item.pemesanan_id;
  IF NOT (rbcost.boleh_proyek(v_pm.proyek_id,'approver',v_uid) OR rbcost.is_admin(v_uid)) THEN
    RAISE EXCEPTION 'Peran Approver diperlukan untuk review QC.';
  END IF;
  IF p_aksi NOT IN ('setujui','kembalikan','batalkan_persetujuan') THEN
    RAISE EXCEPTION 'Keputusan tidak valid.';
  END IF;
  IF p_aksi IN ('setujui','kembalikan') AND v_rec.status <> 'menunggu_review' THEN
    RAISE EXCEPTION 'Catatan QC ini sudah diproses.';
  END IF;
  IF p_aksi='batalkan_persetujuan' AND v_rec.status <> 'disetujui' THEN
    RAISE EXCEPTION 'Hanya penerimaan yang sudah disetujui yang dapat dibatalkan.';
  END IF;

  IF p_aksi='setujui' THEN
    IF NOT EXISTS(SELECT 1 FROM rbcost.foto_penerimaan_qc WHERE penerimaan_qc_id=p_penerimaan_qc_id) THEN
      RAISE EXCEPTION 'Minimal satu foto wajib tersedia sebelum QC disetujui.';
    END IF;
    v_amount := round(v_rec.qty_diterima*v_item.harga_aktual,2);
    SELECT * INTO v_kategori FROM rbcost.kategori_budget WHERE id=v_item.kategori_id FOR UPDATE;
    IF v_item.nilai_aktual_diterapkan + v_amount > round(v_item.qty*v_item.harga_aktual,2) THEN
      RAISE EXCEPTION 'Nilai aktual yang diterapkan melebihi nilai total item.';
    END IF;
    IF v_kategori.nilai_komitmen < v_amount THEN
      RAISE EXCEPTION 'Komitmen budget tidak mencukupi untuk memindahkan nilai penerimaan ini.';
    END IF;
    UPDATE rbcost.kategori_budget SET nilai_komitmen=nilai_komitmen-v_amount,
      nilai_aktual=nilai_aktual+v_amount, versi=versi+1, diubah_pada=now()
      WHERE id=v_item.kategori_id;
    UPDATE rbcost.pemesanan_item SET nilai_aktual_diterapkan=nilai_aktual_diterapkan+v_amount
      WHERE id=v_item.id;
    UPDATE rbcost.penerimaan_qc SET status='disetujui',direview_oleh=v_uid,direview_pada=now(),alasan_kembali=''
      WHERE id=p_penerimaan_qc_id;
  ELSIF p_aksi='kembalikan' THEN
    IF char_length(v_note)<3 OR char_length(v_note)>500 THEN
      RAISE EXCEPTION 'Alasan pengembalian wajib 3–500 karakter.';
    END IF;
    UPDATE rbcost.penerimaan_qc SET status='dikembalikan',alasan_kembali=v_note,
      direview_oleh=v_uid,direview_pada=now() WHERE id=p_penerimaan_qc_id;
  ELSE
    IF char_length(v_note)<3 OR char_length(v_note)>500 THEN
      RAISE EXCEPTION 'Alasan pembatalan persetujuan wajib 3–500 karakter.';
    END IF;
    v_amount := round(v_rec.qty_diterima*v_item.harga_aktual,2);
    SELECT * INTO v_kategori FROM rbcost.kategori_budget WHERE id=v_item.kategori_id FOR UPDATE;
    IF v_item.nilai_aktual_diterapkan < v_amount OR v_kategori.nilai_aktual < v_amount THEN
      RAISE EXCEPTION 'Nilai Aktual tidak sesuai dengan penerimaan ini; pembatalan dihentikan agar saldo tidak keliru.';
    END IF;
    UPDATE rbcost.kategori_budget SET nilai_komitmen=nilai_komitmen+v_amount,
      nilai_aktual=nilai_aktual-v_amount, versi=versi+1, diubah_pada=now()
      WHERE id=v_item.kategori_id;
    UPDATE rbcost.pemesanan_item SET nilai_aktual_diterapkan=nilai_aktual_diterapkan-v_amount
      WHERE id=v_item.id;
    UPDATE rbcost.penerimaan_qc SET status='persetujuan_dibatalkan',alasan_kembali=v_note,
      dibatalkan_oleh=v_uid,dibatalkan_pada=now() WHERE id=p_penerimaan_qc_id;
  END IF;

  PERFORM rbcost.catat_audit(v_pm.proyek_id,'qc',
    CASE WHEN p_aksi='setujui' THEN 'setujui_penerimaan'
         WHEN p_aksi='kembalikan' THEN 'kembalikan_penerimaan'
         ELSE 'batalkan_persetujuan_penerimaan' END,
    'penerimaan_qc',p_penerimaan_qc_id,v_uid,
    jsonb_build_object('pemesanan_item_id',v_item.id,'qty_diterima',v_rec.qty_diterima,
      'nilai_diterapkan',CASE WHEN p_aksi='setujui' THEN v_amount WHEN p_aksi='batalkan_persetujuan' THEN -v_amount ELSE 0 END,
      'catatan',v_note));
  RETURN jsonb_build_object('ok',true,'id',p_penerimaan_qc_id,'aksi',p_aksi);
END;
$$;

REVOKE ALL ON FUNCTION public.rbcost_putuskan_penerimaan_qc(uuid,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rbcost_putuskan_penerimaan_qc(uuid,text,text) TO authenticated;
