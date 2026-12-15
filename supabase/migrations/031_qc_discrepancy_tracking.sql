-- RBCost · Pencatatan ketidaksesuaian barang dan tindak lanjut vendor.
CREATE TABLE rbcost.ketidaksesuaian_qc (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pemesanan_item_id uuid NOT NULL REFERENCES rbcost.pemesanan_item(id) ON DELETE RESTRICT,
  qty_bermasalah numeric(18,4) NOT NULL CHECK (qty_bermasalah > 0),
  jenis text NOT NULL CHECK (jenis IN ('jumlah_kurang','spesifikasi','rusak','salah_barang','lainnya')),
  tindak_lanjut text NOT NULL CHECK (tindak_lanjut IN ('kirim_susulan','penggantian','retur','potong_tagihan','lainnya')),
  catatan text NOT NULL DEFAULT '' CHECK (char_length(catatan) BETWEEN 3 AND 1000),
  status text NOT NULL DEFAULT 'menunggu_vendor' CHECK (status IN ('menunggu_vendor','dalam_proses','selesai')),
  dicatat_oleh uuid NOT NULL REFERENCES rbcost.pengguna(user_id),
  dibuat_pada timestamptz NOT NULL DEFAULT now(),
  diubah_oleh uuid REFERENCES rbcost.pengguna(user_id),
  diubah_pada timestamptz,
  catatan_penyelesaian text NOT NULL DEFAULT '',
  selesai_oleh uuid REFERENCES rbcost.pengguna(user_id),
  selesai_pada timestamptz
);
CREATE INDEX ketidaksesuaian_qc_item_status_idx
  ON rbcost.ketidaksesuaian_qc(pemesanan_item_id,status);
ALTER TABLE rbcost.ketidaksesuaian_qc ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON rbcost.ketidaksesuaian_qc FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.rbcost_daftar_qc(p_proyek_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = rbcost, pg_temp
AS $$
DECLARE v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Sesi login diperlukan.'; END IF;
  IF NOT rbcost.boleh_proyek(p_proyek_id, NULL, v_uid) AND NOT rbcost.is_admin(v_uid) THEN
    RAISE EXCEPTION 'Anda tidak punya akses ke proyek ini.';
  END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(to_jsonb(q) ORDER BY q.dibuat_pada DESC, q.nama_item)
    FROM (
      SELECT pi.id AS pemesanan_item_id, pm.id AS pemesanan_id,
        pm.ditutup_pada, pm.dibuat_pada, pg.nomor AS nomor_pengajuan,
        pi.nama_item, pi.jenis_item, pi.qty AS qty_pesanan, pi.satuan,
        pi.harga_aktual, pi.kategori_id, kb.nama AS kategori_nama,
        COALESCE((SELECT sum(r.qty_diterima) FROM rbcost.penerimaan_qc r
          WHERE r.pemesanan_item_id=pi.id AND r.status='disetujui'),0) AS qty_disetujui,
        COALESCE((SELECT sum(r.qty_diterima) FROM rbcost.penerimaan_qc r
          WHERE r.pemesanan_item_id=pi.id AND r.status='menunggu_review'),0) AS qty_menunggu,
        greatest(0,pi.qty
          - COALESCE((SELECT sum(r.qty_diterima) FROM rbcost.penerimaan_qc r
            WHERE r.pemesanan_item_id=pi.id AND r.status IN ('disetujui','menunggu_review')),0)
          - COALESCE((SELECT sum(k.qty_bermasalah) FROM rbcost.ketidaksesuaian_qc k
            WHERE k.pemesanan_item_id=pi.id AND k.status <> 'selesai'),0)
        ) AS qty_tersedia,
        COALESCE((SELECT jsonb_agg(jsonb_build_object(
          'id',r.id,'qty_diterima',r.qty_diterima,'catatan',r.catatan,
          'status',r.status,'alasan_kembali',r.alasan_kembali,
          'dicatat_oleh',du.nama,'direview_oleh',ru.nama,
          'dibuat_pada',r.dibuat_pada,'direview_pada',r.direview_pada,
          'foto',COALESCE((SELECT jsonb_agg(jsonb_build_object(
            'id',f.id,'nama_file',f.nama_file,'mime_type',f.mime_type,
            'storage_path',f.storage_path,'ukuran_byte',f.ukuran_byte
          ) ORDER BY f.dibuat_pada) FROM rbcost.foto_penerimaan_qc f WHERE f.penerimaan_qc_id=r.id),'[]'::jsonb)
        ) ORDER BY r.dibuat_pada DESC) FROM rbcost.penerimaan_qc r
          LEFT JOIN rbcost.pengguna du ON du.user_id=r.dicatat_oleh
          LEFT JOIN rbcost.pengguna ru ON ru.user_id=r.direview_oleh
          WHERE r.pemesanan_item_id=pi.id),'[]'::jsonb) AS penerimaan,
        COALESCE((SELECT jsonb_agg(jsonb_build_object(
          'id',k.id,'qty_bermasalah',k.qty_bermasalah,'jenis',k.jenis,
          'tindak_lanjut',k.tindak_lanjut,'catatan',k.catatan,'status',k.status,
          'dicatat_oleh',ku.nama,'dibuat_pada',k.dibuat_pada,
          'catatan_penyelesaian',k.catatan_penyelesaian,
          'selesai_pada',k.selesai_pada
        ) ORDER BY k.dibuat_pada DESC) FROM rbcost.ketidaksesuaian_qc k
          LEFT JOIN rbcost.pengguna ku ON ku.user_id=k.dicatat_oleh
          WHERE k.pemesanan_item_id=pi.id),'[]'::jsonb) AS ketidaksesuaian
      FROM rbcost.pemesanan_item pi
      JOIN rbcost.pemesanan pm ON pm.id=pi.pemesanan_id
      JOIN rbcost.pengajuan pg ON pg.id=pm.pengajuan_id
      JOIN rbcost.kategori_budget kb ON kb.id=pi.kategori_id
      WHERE pm.proyek_id=p_proyek_id AND pm.status='closed'
        AND pm.dihapus_pada IS NULL AND pi.jenis_item='material'
    ) q
  ),'[]'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION public.rbcost_catat_ketidaksesuaian_qc(
  p_pemesanan_item_id uuid,p_qty_bermasalah numeric,p_jenis text,
  p_tindak_lanjut text,p_catatan text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = rbcost, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_item rbcost.pemesanan_item%ROWTYPE;
  v_pm rbcost.pemesanan%ROWTYPE;
  v_reserved numeric(18,4);
  v_id uuid;
  v_catatan text := trim(coalesce(p_catatan,''));
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Sesi login diperlukan.'; END IF;
  SELECT * INTO v_item FROM rbcost.pemesanan_item WHERE id=p_pemesanan_item_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Item Pemesanan tidak ditemukan.'; END IF;
  SELECT * INTO v_pm FROM rbcost.pemesanan WHERE id=v_item.pemesanan_id FOR UPDATE;
  IF v_pm.status<>'closed' OR v_pm.dihapus_pada IS NOT NULL OR v_item.jenis_item<>'material' THEN
    RAISE EXCEPTION 'Ketidaksesuaian hanya dapat dicatat untuk Material pada Pemesanan Closed.';
  END IF;
  IF NOT (rbcost.boleh_proyek(v_pm.proyek_id,'pemohon',v_uid) OR rbcost.is_admin(v_uid)) THEN
    RAISE EXCEPTION 'Peran Pemohon proyek diperlukan untuk mencatat ketidaksesuaian.';
  END IF;
  IF p_qty_bermasalah IS NULL OR p_qty_bermasalah<=0 THEN RAISE EXCEPTION 'Jumlah bermasalah harus lebih dari 0.'; END IF;
  IF p_jenis NOT IN ('jumlah_kurang','spesifikasi','rusak','salah_barang','lainnya')
    OR p_tindak_lanjut NOT IN ('kirim_susulan','penggantian','retur','potong_tagihan','lainnya') THEN
    RAISE EXCEPTION 'Jenis masalah atau tindak lanjut tidak valid.';
  END IF;
  IF char_length(v_catatan)<3 OR char_length(v_catatan)>1000 THEN
    RAISE EXCEPTION 'Catatan wajib 3–1.000 karakter.';
  END IF;
  SELECT
    COALESCE((SELECT sum(r.qty_diterima) FROM rbcost.penerimaan_qc r
      WHERE r.pemesanan_item_id=p_pemesanan_item_id AND r.status IN ('disetujui','menunggu_review')),0)
    + COALESCE((SELECT sum(k.qty_bermasalah) FROM rbcost.ketidaksesuaian_qc k
      WHERE k.pemesanan_item_id=p_pemesanan_item_id AND k.status<>'selesai'),0)
  INTO v_reserved;
  IF p_qty_bermasalah>v_item.qty-v_reserved THEN
    RAISE EXCEPTION 'Jumlah bermasalah melebihi sisa yang dapat dicatat (% %).',greatest(0,v_item.qty-v_reserved),v_item.satuan;
  END IF;
  INSERT INTO rbcost.ketidaksesuaian_qc(pemesanan_item_id,qty_bermasalah,jenis,tindak_lanjut,catatan,dicatat_oleh)
  VALUES(p_pemesanan_item_id,p_qty_bermasalah,p_jenis,p_tindak_lanjut,v_catatan,v_uid)
  RETURNING id INTO v_id;
  PERFORM rbcost.catat_audit(v_pm.proyek_id,'pemohon','catat_ketidaksesuaian_qc','ketidaksesuaian_qc',v_id,v_uid,
    jsonb_build_object('pemesanan_item_id',p_pemesanan_item_id,'qty_bermasalah',p_qty_bermasalah,
      'jenis',p_jenis,'tindak_lanjut',p_tindak_lanjut,'catatan',v_catatan));
  RETURN jsonb_build_object('ok',true,'id',v_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.rbcost_perbarui_ketidaksesuaian_qc(
  p_ketidaksesuaian_id uuid,p_status text,p_catatan_penyelesaian text DEFAULT ''
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = rbcost, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_rec rbcost.ketidaksesuaian_qc%ROWTYPE;
  v_item rbcost.pemesanan_item%ROWTYPE;
  v_pm rbcost.pemesanan%ROWTYPE;
  v_note text := trim(coalesce(p_catatan_penyelesaian,''));
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Sesi login diperlukan.'; END IF;
  SELECT * INTO v_rec FROM rbcost.ketidaksesuaian_qc WHERE id=p_ketidaksesuaian_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Catatan ketidaksesuaian tidak ditemukan.'; END IF;
  SELECT * INTO v_item FROM rbcost.pemesanan_item WHERE id=v_rec.pemesanan_item_id;
  SELECT * INTO v_pm FROM rbcost.pemesanan WHERE id=v_item.pemesanan_id;
  IF NOT (rbcost.boleh_proyek(v_pm.proyek_id,'pemohon',v_uid)
    OR rbcost.boleh_proyek(v_pm.proyek_id,'approver',v_uid) OR rbcost.is_admin(v_uid)) THEN
    RAISE EXCEPTION 'Akses proyek diperlukan untuk memperbarui tindak lanjut.';
  END IF;
  IF v_rec.status='selesai' THEN RAISE EXCEPTION 'Tindak lanjut ini sudah selesai.'; END IF;
  IF p_status NOT IN ('dalam_proses','selesai') THEN RAISE EXCEPTION 'Status tindak lanjut tidak valid.'; END IF;
  IF p_status='selesai' AND char_length(v_note)<3 THEN
    RAISE EXCEPTION 'Catatan penyelesaian wajib diisi (minimal 3 karakter).';
  END IF;
  IF char_length(v_note)>1000 THEN RAISE EXCEPTION 'Catatan maksimal 1.000 karakter.'; END IF;
  UPDATE rbcost.ketidaksesuaian_qc SET status=p_status,diubah_oleh=v_uid,diubah_pada=now(),
    catatan_penyelesaian=CASE WHEN p_status='selesai' THEN v_note ELSE catatan_penyelesaian END,
    selesai_oleh=CASE WHEN p_status='selesai' THEN v_uid ELSE selesai_oleh END,
    selesai_pada=CASE WHEN p_status='selesai' THEN now() ELSE selesai_pada END
    WHERE id=p_ketidaksesuaian_id;
  PERFORM rbcost.catat_audit(v_pm.proyek_id,'qc',
    CASE WHEN p_status='selesai' THEN 'selesaikan_ketidaksesuaian_qc' ELSE 'proses_ketidaksesuaian_qc' END,
    'ketidaksesuaian_qc',p_ketidaksesuaian_id,v_uid,
    jsonb_build_object('status',p_status,'catatan',v_note));
  RETURN jsonb_build_object('ok',true,'id',p_ketidaksesuaian_id,'status',p_status);
END;
$$;

REVOKE ALL ON FUNCTION public.rbcost_catat_ketidaksesuaian_qc(uuid,numeric,text,text,text) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.rbcost_perbarui_ketidaksesuaian_qc(uuid,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.rbcost_catat_ketidaksesuaian_qc(uuid,numeric,text,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rbcost_perbarui_ketidaksesuaian_qc(uuid,text,text) TO authenticated;
