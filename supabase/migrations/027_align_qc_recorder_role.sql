-- RBCost · Tahap 3: QC / Penerimaan bertahap, foto, review, dan realisasi budget.

CREATE OR REPLACE FUNCTION public.rbcost_daftar_qc(p_proyek_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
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
      SELECT
        pi.id AS pemesanan_item_id, pm.id AS pemesanan_id,
        pm.ditutup_pada, pm.dibuat_pada, pg.nomor AS nomor_pengajuan,
        pi.nama_item, pi.jenis_item, pi.qty AS qty_pesanan, pi.satuan,
        pi.harga_aktual, pi.kategori_id, kb.nama AS kategori_nama,
        COALESCE((SELECT sum(r.qty_diterima) FROM rbcost.penerimaan_qc r
          WHERE r.pemesanan_item_id = pi.id AND r.status = 'disetujui'),0) AS qty_disetujui,
        COALESCE((SELECT sum(r.qty_diterima) FROM rbcost.penerimaan_qc r
          WHERE r.pemesanan_item_id = pi.id AND r.status = 'menunggu_review'),0) AS qty_menunggu,
        greatest(0, pi.qty - COALESCE((SELECT sum(r.qty_diterima) FROM rbcost.penerimaan_qc r
          WHERE r.pemesanan_item_id = pi.id AND r.status IN ('disetujui','menunggu_review')),0)) AS qty_tersedia,
        COALESCE((SELECT jsonb_agg(jsonb_build_object(
          'id', r.id, 'qty_diterima', r.qty_diterima, 'catatan', r.catatan,
          'status', r.status, 'alasan_kembali', r.alasan_kembali,
          'dicatat_oleh', du.nama, 'direview_oleh', ru.nama,
          'dibuat_pada', r.dibuat_pada, 'direview_pada', r.direview_pada,
          'foto', COALESCE((SELECT jsonb_agg(jsonb_build_object(
            'id', f.id, 'nama_file', f.nama_file, 'mime_type', f.mime_type,
            'storage_path', f.storage_path, 'ukuran_byte', f.ukuran_byte
          ) ORDER BY f.dibuat_pada) FROM rbcost.foto_penerimaan_qc f WHERE f.penerimaan_qc_id = r.id),'[]'::jsonb)
        ) ORDER BY r.dibuat_pada DESC) FROM rbcost.penerimaan_qc r
          LEFT JOIN rbcost.pengguna du ON du.user_id = r.dicatat_oleh
          LEFT JOIN rbcost.pengguna ru ON ru.user_id = r.direview_oleh
          WHERE r.pemesanan_item_id = pi.id),'[]'::jsonb) AS penerimaan
      FROM rbcost.pemesanan_item pi
      JOIN rbcost.pemesanan pm ON pm.id = pi.pemesanan_id
      JOIN rbcost.pengajuan pg ON pg.id = pm.pengajuan_id
      JOIN rbcost.kategori_budget kb ON kb.id = pi.kategori_id
      WHERE pm.proyek_id = p_proyek_id
        AND pm.status = 'closed' AND pm.dihapus_pada IS NULL
        AND pi.butuh_qc = true
    ) q
  ), '[]'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION public.rbcost_catat_penerimaan_qc(
  p_pemesanan_item_id uuid,
  p_qty_diterima numeric(18,4),
  p_catatan text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = rbcost, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_item rbcost.pemesanan_item%ROWTYPE;
  v_pm rbcost.pemesanan%ROWTYPE;
  v_id uuid;
  v_catatan text := trim(coalesce(p_catatan,''));
  v_reserved numeric(18,4);
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Sesi login diperlukan.'; END IF;
  SELECT * INTO v_item FROM rbcost.pemesanan_item WHERE id = p_pemesanan_item_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Item Pemesanan tidak ditemukan.'; END IF;
  SELECT * INTO v_pm FROM rbcost.pemesanan WHERE id = v_item.pemesanan_id FOR UPDATE;
  IF v_pm.status <> 'closed' OR v_pm.dihapus_pada IS NOT NULL THEN
    RAISE EXCEPTION 'QC hanya dapat dicatat setelah Pemesanan berstatus Closed.';
  END IF;
  IF NOT v_item.butuh_qc THEN RAISE EXCEPTION 'Item ini tidak memerlukan QC.'; END IF;
  IF NOT (rbcost.boleh_proyek(v_pm.proyek_id,'pemohon',v_uid) OR rbcost.is_admin(v_uid)) THEN
    RAISE EXCEPTION 'Peran Pemohon proyek diperlukan untuk mencatat penerimaan.';
  END IF;
  IF p_qty_diterima IS NULL OR p_qty_diterima <= 0 THEN
    RAISE EXCEPTION 'Jumlah diterima harus lebih dari 0.';
  END IF;
  IF char_length(v_catatan) > 1000 THEN RAISE EXCEPTION 'Catatan maksimal 1.000 karakter.'; END IF;

  SELECT COALESCE(sum(qty_diterima),0) INTO v_reserved
  FROM rbcost.penerimaan_qc
  WHERE pemesanan_item_id = p_pemesanan_item_id
    AND status IN ('disetujui','menunggu_review');
  IF p_qty_diterima > v_item.qty - v_reserved THEN
    RAISE EXCEPTION 'Jumlah melebihi sisa yang belum diterima (% %).', greatest(0,v_item.qty-v_reserved), v_item.satuan;
  END IF;

  INSERT INTO rbcost.penerimaan_qc(pemesanan_item_id,qty_diterima,catatan,dicatat_oleh)
  VALUES(p_pemesanan_item_id,p_qty_diterima,v_catatan,v_uid) RETURNING id INTO v_id;

  PERFORM rbcost.catat_audit(v_pm.proyek_id,'pemohon','catat_penerimaan','penerimaan_qc',v_id,v_uid,
    jsonb_build_object('pemesanan_item_id',p_pemesanan_item_id,'qty_diterima',p_qty_diterima,'catatan',v_catatan));
  RETURN jsonb_build_object('ok',true,'id',v_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.rbcost_catat_foto_penerimaan_qc(
  p_penerimaan_qc_id uuid, p_nama_file text, p_mime_type text,
  p_ukuran_byte bigint, p_storage_path text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = rbcost, storage, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_rec rbcost.penerimaan_qc%ROWTYPE;
  v_pm rbcost.pemesanan%ROWTYPE;
  v_path text := trim(coalesce(p_storage_path,''));
  v_name text := trim(coalesce(p_nama_file,''));
  v_id uuid;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Sesi login diperlukan.'; END IF;
  SELECT * INTO v_rec FROM rbcost.penerimaan_qc WHERE id=p_penerimaan_qc_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Catatan penerimaan tidak ditemukan.'; END IF;
  SELECT pm.* INTO v_pm FROM rbcost.pemesanan pm
    JOIN rbcost.pemesanan_item pi ON pi.pemesanan_id=pm.id
    WHERE pi.id=v_rec.pemesanan_item_id;
  IF v_rec.status <> 'menunggu_review' OR v_rec.dicatat_oleh <> v_uid THEN
    RAISE EXCEPTION 'Foto hanya dapat ditambahkan oleh pencatat selama menunggu review.';
  END IF;
  IF NOT (rbcost.boleh_proyek(v_pm.proyek_id,'pemohon',v_uid) OR rbcost.is_admin(v_uid)) THEN
    RAISE EXCEPTION 'Peran Pemohon proyek diperlukan untuk mengunggah foto.';
  END IF;
  IF v_name='' OR char_length(v_name)>255 THEN RAISE EXCEPTION 'Nama file tidak valid.'; END IF;
  IF p_mime_type NOT IN ('image/jpeg','image/png','image/webp') THEN RAISE EXCEPTION 'Foto harus JPG, PNG, atau WebP.'; END IF;
  IF p_ukuran_byte IS NULL OR p_ukuran_byte<=0 OR p_ukuran_byte>10485760 THEN RAISE EXCEPTION 'Ukuran foto maksimal 10 MB.'; END IF;
  IF v_path !~ ('^'||v_pm.proyek_id::text||'/qc/'||p_penerimaan_qc_id::text||'/[A-Za-z0-9._-]+$') THEN
    RAISE EXCEPTION 'Lokasi file foto tidak sesuai dengan catatan QC.';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM storage.objects o WHERE o.bucket_id='rbcost-bukti' AND o.name=v_path AND o.owner_id=v_uid::text) THEN
    RAISE EXCEPTION 'File foto tidak ditemukan di Storage atau bukan milik akun ini.';
  END IF;
  INSERT INTO rbcost.foto_penerimaan_qc(penerimaan_qc_id,nama_file,mime_type,ukuran_byte,storage_path,diunggah_oleh)
  VALUES(p_penerimaan_qc_id,v_name,p_mime_type,p_ukuran_byte,v_path,v_uid) RETURNING id INTO v_id;
  PERFORM rbcost.catat_audit(v_pm.proyek_id,'pemohon','unggah_foto_penerimaan','foto_penerimaan_qc',v_id,v_uid,
    jsonb_build_object('penerimaan_qc_id',p_penerimaan_qc_id,'nama_file',v_name));
  RETURN jsonb_build_object('ok',true,'id',v_id);
END;
$$;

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
  v_total_applied numeric(18,2);
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Sesi login diperlukan.'; END IF;
  SELECT * INTO v_rec FROM rbcost.penerimaan_qc WHERE id=p_penerimaan_qc_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Catatan penerimaan tidak ditemukan.'; END IF;
  SELECT * INTO v_item FROM rbcost.pemesanan_item WHERE id=v_rec.pemesanan_item_id FOR UPDATE;
  SELECT * INTO v_pm FROM rbcost.pemesanan WHERE id=v_item.pemesanan_id;
  IF NOT (rbcost.boleh_proyek(v_pm.proyek_id,'approver',v_uid) OR rbcost.is_admin(v_uid)) THEN
    RAISE EXCEPTION 'Peran Approver diperlukan untuk review QC.';
  END IF;
  IF v_rec.status <> 'menunggu_review' THEN RAISE EXCEPTION 'Catatan QC ini sudah diproses.'; END IF;
  IF p_aksi NOT IN ('setujui','kembalikan') THEN RAISE EXCEPTION 'Keputusan tidak valid.'; END IF;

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
  ELSE
    IF char_length(v_note)<3 OR char_length(v_note)>500 THEN
      RAISE EXCEPTION 'Alasan pengembalian wajib 3–500 karakter.';
    END IF;
    UPDATE rbcost.penerimaan_qc SET status='dikembalikan',alasan_kembali=v_note,
      direview_oleh=v_uid,direview_pada=now() WHERE id=p_penerimaan_qc_id;
  END IF;

  PERFORM rbcost.catat_audit(v_pm.proyek_id,'pemohon',CASE WHEN p_aksi='setujui' THEN 'setujui_penerimaan' ELSE 'kembalikan_penerimaan' END,
    'penerimaan_qc',p_penerimaan_qc_id,v_uid,
    jsonb_build_object('pemesanan_item_id',v_item.id,'qty_diterima',v_rec.qty_diterima,'nilai_diterapkan',CASE WHEN p_aksi='setujui' THEN v_amount ELSE 0 END,'catatan',v_note));
  RETURN jsonb_build_object('ok',true,'id',p_penerimaan_qc_id,'aksi',p_aksi);
END;
$$;

REVOKE ALL ON FUNCTION public.rbcost_daftar_qc(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rbcost_catat_penerimaan_qc(uuid,numeric,text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rbcost_catat_foto_penerimaan_qc(uuid,text,text,bigint,text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rbcost_putuskan_penerimaan_qc(uuid,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rbcost_daftar_qc(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rbcost_catat_penerimaan_qc(uuid,numeric,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rbcost_catat_foto_penerimaan_qc(uuid,text,text,bigint,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rbcost_putuskan_penerimaan_qc(uuid,text,text) TO authenticated;
