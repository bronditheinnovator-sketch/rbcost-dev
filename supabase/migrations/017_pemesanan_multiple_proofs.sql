-- RBCost: allow multiple active proof files per category for batch uploads.
-- Existing proof rows and storage objects are preserved.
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

  RETURN jsonb_build_object('ok', true, 'id', v_id, 'jenis_bukti', p_jenis_bukti, 'nama_file', v_name);
END;
$function$;


REVOKE ALL ON FUNCTION public.rbcost_catat_bukti_pemesanan(uuid, text, text, text, bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rbcost_catat_bukti_pemesanan(uuid, text, text, text, bigint, text) TO authenticated;
