-- RBCost · QC saat ini hanya berlaku untuk item Material.
-- Daftar QC dibatasi di server dan endpoint pencatatan juga menolak jenis item lain.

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
        AND pi.jenis_item = 'material'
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
  IF v_item.jenis_item <> 'material' THEN RAISE EXCEPTION 'QC saat ini hanya berlaku untuk item Material.'; END IF;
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
