-- RBCost · Tahap 2: detail Pemesanan, transaksi pembayaran, dan metadata bukti.
-- Semua operasi tabel internal dilakukan melalui SECURITY DEFINER RPC.
-- Pemohon proyek dapat mencatat transaksi; Approver hanya membaca untuk review; Admin administratif.

CREATE OR REPLACE FUNCTION public.rbcost_detail_pemesanan(p_pemesanan_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = rbcost, pg_temp
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_pm rbcost.pemesanan%ROWTYPE;
  v_result jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sesi login diperlukan.';
  END IF;

  SELECT * INTO v_pm
  FROM rbcost.pemesanan
  WHERE id = p_pemesanan_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pemesanan tidak ditemukan.';
  END IF;

  IF NOT rbcost.boleh_proyek(v_pm.proyek_id, NULL, v_uid)
     AND NOT rbcost.is_admin(v_uid) THEN
    RAISE EXCEPTION 'Anda tidak punya akses ke Pemesanan ini.';
  END IF;

  SELECT jsonb_build_object(
    'id', pm.id,
    'pengajuan_id', pm.pengajuan_id,
    'proyek_id', pm.proyek_id,
    'status', pm.status,
    'versi', pm.versi,
    'alasan_kembali', pm.alasan_kembali,
    'dibuat_pada', pm.dibuat_pada,
    'diubah_pada', pm.diubah_pada,
    'nomor_pengajuan', pg.nomor,
    'pemohon_id', pg.pemohon_id,
    'nama_pemohon', u.nama,
    'email_pemohon', u.email,
    'kode_proyek', pr.kode,
    'nama_proyek', pr.nama,
    'items', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', pi.id,
        'pengajuan_item_id', pi.pengajuan_item_id,
        'kategori_id', pi.kategori_id,
        'kategori_nama', kb.nama,
        'nama_item', pi.nama_item,
        'jenis_item', pi.jenis_item,
        'butuh_qc', pi.butuh_qc,
        'qty', pi.qty,
        'satuan', pi.satuan,
        'harga_pengajuan', pi.harga_pengajuan,
        'harga_aktual', pi.harga_aktual,
        'subtotal', round(pi.qty * pi.harga_aktual, 2),
        'nilai_aktual_diterapkan', pi.nilai_aktual_diterapkan,
        'riwayat_harga', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'id', rh.id, 'harga_lama', rh.harga_lama,
            'harga_baru', rh.harga_baru, 'alasan', rh.alasan,
            'diubah_oleh', pu.nama, 'dibuat_pada', rh.dibuat_pada
          ) ORDER BY rh.dibuat_pada DESC)
          FROM rbcost.riwayat_harga_item rh
          JOIN rbcost.pengguna pu ON pu.user_id = rh.diubah_oleh
          WHERE rh.pemesanan_item_id = pi.id
        ), '[]'::jsonb)
      ) ORDER BY pi.nama_item)
      FROM rbcost.pemesanan_item pi
      JOIN rbcost.kategori_budget kb ON kb.id = pi.kategori_id
      WHERE pi.pemesanan_id = pm.id
    ), '[]'::jsonb),
    'pembayaran', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', pv.id, 'jumlah', pv.jumlah, 'catatan', pv.catatan,
        'dibatalkan', pv.dibatalkan, 'alasan_batal', pv.alasan_batal,
        'dibuat_oleh', pu.nama, 'dibuat_pada', pv.dibuat_pada
      ) ORDER BY pv.dibuat_pada DESC)
      FROM rbcost.pembayaran_vendor pv
      JOIN rbcost.pengguna pu ON pu.user_id = pv.dibuat_oleh
      WHERE pv.pemesanan_id = pm.id
    ), '[]'::jsonb),
    'bukti', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', bp.id, 'jenis_bukti', bp.jenis_bukti,
        'nama_file', bp.nama_file, 'mime_type', bp.mime_type,
        'ukuran_byte', bp.ukuran_byte, 'storage_path', bp.storage_path,
        'diunggah_oleh', pu.nama, 'dibuat_pada', bp.dibuat_pada
      ) ORDER BY bp.dibuat_pada DESC)
      FROM rbcost.bukti_pemesanan bp
      JOIN rbcost.pengguna pu ON pu.user_id = bp.diunggah_oleh
      WHERE bp.pemesanan_id = pm.id AND bp.dihapus = false
    ), '[]'::jsonb),
    'total', COALESCE((
      SELECT sum(pi.qty * pi.harga_aktual)
      FROM rbcost.pemesanan_item pi WHERE pi.pemesanan_id = pm.id
    ), 0),
    'total_dibayar', COALESCE((
      SELECT sum(pv.jumlah)
      FROM rbcost.pembayaran_vendor pv
      WHERE pv.pemesanan_id = pm.id AND pv.dibatalkan = false
    ), 0),
    'jumlah_bukti', (
      SELECT count(*) FROM rbcost.bukti_pemesanan bp
      WHERE bp.pemesanan_id = pm.id AND bp.dihapus = false
    )
  )
  INTO v_result
  FROM rbcost.pemesanan pm
  JOIN rbcost.pengajuan pg ON pg.id = pm.pengajuan_id
  JOIN rbcost.pengguna u ON u.user_id = pg.pemohon_id
  JOIN rbcost.proyek pr ON pr.id = pm.proyek_id
  WHERE pm.id = p_pemesanan_id;

  RETURN v_result;
END;
$function$;

CREATE OR REPLACE FUNCTION public.rbcost_tambah_pembayaran(
  p_pemesanan_id uuid,
  p_jumlah numeric(18,2),
  p_catatan text DEFAULT '',
  p_operation_id text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = rbcost, pg_temp
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_pm rbcost.pemesanan%ROWTYPE;
  v_existing rbcost.pembayaran_vendor%ROWTYPE;
  v_total numeric(18,2);
  v_paid numeric(18,2);
  v_id uuid;
  v_key text := nullif(trim(coalesce(p_operation_id, '')), '');
  v_note text := trim(coalesce(p_catatan, ''));
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Sesi login diperlukan.'; END IF;

  SELECT * INTO v_pm FROM rbcost.pemesanan
  WHERE id = p_pemesanan_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pemesanan tidak ditemukan.'; END IF;

  IF NOT (rbcost.boleh_proyek(v_pm.proyek_id, 'pemohon', v_uid) OR rbcost.is_admin(v_uid)) THEN
    RAISE EXCEPTION 'Hanya Pemohon proyek atau Admin yang dapat mencatat pembayaran.';
  END IF;
  IF v_pm.status <> 'open' THEN
    RAISE EXCEPTION 'Pembayaran hanya dapat ditambahkan saat status Pemesanan Open.';
  END IF;
  IF p_jumlah IS NULL OR p_jumlah <= 0 THEN
    RAISE EXCEPTION 'Nominal pembayaran harus lebih dari Rp0.';
  END IF;
  IF char_length(v_note) > 500 THEN
    RAISE EXCEPTION 'Catatan pembayaran maksimal 500 karakter.';
  END IF;

  IF v_key IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(v_key, 0));
    SELECT * INTO v_existing FROM rbcost.pembayaran_vendor WHERE operation_id = v_key;
    IF FOUND THEN
      IF v_existing.pemesanan_id IS DISTINCT FROM p_pemesanan_id
        OR v_existing.dibuat_oleh IS DISTINCT FROM v_uid
        OR v_existing.jumlah IS DISTINCT FROM p_jumlah
        OR v_existing.catatan IS DISTINCT FROM v_note THEN
        RAISE EXCEPTION 'Idempotency key sudah digunakan untuk transaksi berbeda.';
      END IF;
      RETURN jsonb_build_object('ok', true, 'id', v_existing.id, 'idempotent', true);
    END IF;
  END IF;

  SELECT COALESCE(sum(qty * harga_aktual), 0) INTO v_total
  FROM rbcost.pemesanan_item WHERE pemesanan_id = p_pemesanan_id;
  SELECT COALESCE(sum(jumlah), 0) INTO v_paid
  FROM rbcost.pembayaran_vendor
  WHERE pemesanan_id = p_pemesanan_id AND dibatalkan = false;

  IF p_jumlah > v_total - v_paid THEN
    RAISE EXCEPTION 'Nominal melebihi sisa tagihan (maksimal Rp %).', greatest(0, v_total - v_paid);
  END IF;

  INSERT INTO rbcost.pembayaran_vendor (pemesanan_id, jumlah, catatan, dibuat_oleh, operation_id)
  VALUES (p_pemesanan_id, p_jumlah, v_note, v_uid, v_key)
  RETURNING id INTO v_id;

  PERFORM rbcost.catat_audit(
    v_pm.proyek_id, 'pemesanan', 'tambah_pembayaran', 'pembayaran_vendor', v_id, v_uid,
    jsonb_build_object('pemesanan_id', p_pemesanan_id, 'jumlah', p_jumlah, 'catatan', v_note)
  );

  RETURN jsonb_build_object('ok', true, 'id', v_id, 'idempotent', false);
END;
$function$;

CREATE OR REPLACE FUNCTION public.rbcost_catat_bukti_pemesanan(
  p_pemesanan_id uuid,
  p_jenis_bukti text,
  p_nama_file text,
  p_mime_type text,
  p_ukuran_byte bigint,
  p_storage_path text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = rbcost, storage, pg_temp
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_pm rbcost.pemesanan%ROWTYPE;
  v_id uuid;
  v_path text := trim(coalesce(p_storage_path, ''));
  v_name text := trim(coalesce(p_nama_file, ''));
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Sesi login diperlukan.'; END IF;

  SELECT * INTO v_pm FROM rbcost.pemesanan
  WHERE id = p_pemesanan_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pemesanan tidak ditemukan.'; END IF;

  IF NOT (rbcost.boleh_proyek(v_pm.proyek_id, 'pemohon', v_uid) OR rbcost.is_admin(v_uid)) THEN
    RAISE EXCEPTION 'Hanya Pemohon proyek atau Admin yang dapat mengunggah bukti.';
  END IF;
  IF v_pm.status <> 'open' THEN
    RAISE EXCEPTION 'Bukti hanya dapat ditambahkan saat status Pemesanan Open.';
  END IF;
  IF p_jenis_bukti NOT IN ('dana_masuk', 'transfer_vendor', 'kuitansi') THEN
    RAISE EXCEPTION 'Jenis bukti tidak valid.';
  END IF;
  IF v_name = '' OR char_length(v_name) > 255 THEN
    RAISE EXCEPTION 'Nama file wajib diisi (maksimal 255 karakter).';
  END IF;
  IF p_mime_type NOT IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf') THEN
    RAISE EXCEPTION 'Format bukti harus JPG, PNG, WebP, atau PDF.';
  END IF;
  IF p_ukuran_byte IS NULL OR p_ukuran_byte <= 0 OR p_ukuran_byte > 10485760 THEN
    RAISE EXCEPTION 'Ukuran bukti maksimal 10 MB.';
  END IF;
  IF v_path !~ ('^' || v_pm.proyek_id::text || '/pemesanan/' || p_pemesanan_id::text || '/[A-Za-z0-9._-]+$') THEN
    RAISE EXCEPTION 'Lokasi file bukti tidak sesuai dengan Pemesanan.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM storage.objects o
    WHERE o.bucket_id = 'rbcost-bukti'
      AND o.name = v_path
      AND o.owner_id = v_uid::text
  ) THEN
    RAISE EXCEPTION 'File belum ditemukan di Storage atau bukan diunggah oleh akun ini.';
  END IF;

  -- Satu bukti aktif per jenis; unggahan baru menggantikan metadata bukti sebelumnya.
  UPDATE rbcost.bukti_pemesanan
  SET dihapus = true
  WHERE pemesanan_id = p_pemesanan_id
    AND jenis_bukti = p_jenis_bukti
    AND dihapus = false;

  INSERT INTO rbcost.bukti_pemesanan (
    pemesanan_id, jenis_bukti, nama_file, mime_type, ukuran_byte,
    storage_path, diunggah_oleh
  )
  VALUES (
    p_pemesanan_id, p_jenis_bukti, v_name, p_mime_type, p_ukuran_byte,
    v_path, v_uid
  )
  RETURNING id INTO v_id;

  PERFORM rbcost.catat_audit(
    v_pm.proyek_id, 'pemesanan', 'unggah_bukti', 'bukti_pemesanan', v_id, v_uid,
    jsonb_build_object('pemesanan_id', p_pemesanan_id, 'jenis_bukti', p_jenis_bukti,
      'nama_file', v_name, 'ukuran_byte', p_ukuran_byte)
  );

  RETURN jsonb_build_object('ok', true, 'id', v_id, 'jenis_bukti', p_jenis_bukti);
END;
$function$;

REVOKE ALL ON FUNCTION public.rbcost_detail_pemesanan(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rbcost_tambah_pembayaran(uuid, numeric, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rbcost_catat_bukti_pemesanan(uuid, text, text, text, bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rbcost_detail_pemesanan(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rbcost_tambah_pembayaran(uuid, numeric, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rbcost_catat_bukti_pemesanan(uuid, text, text, text, bigint, text) TO authenticated;
