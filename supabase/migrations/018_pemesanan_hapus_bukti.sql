-- Soft-delete an uploaded proof with project-role and order-status checks.
CREATE OR REPLACE FUNCTION public.rbcost_hapus_bukti_pemesanan(
  p_bukti_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = rbcost, pg_temp
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_proof rbcost.bukti_pemesanan%ROWTYPE;
  v_pm rbcost.pemesanan%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Sesi login diperlukan.'; END IF;

  SELECT * INTO v_proof
  FROM rbcost.bukti_pemesanan
  WHERE id = p_bukti_id AND dihapus = false
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Bukti pembayaran tidak ditemukan atau sudah dihapus.'; END IF;

  SELECT * INTO v_pm
  FROM rbcost.pemesanan
  WHERE id = v_proof.pemesanan_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pemesanan tidak ditemukan.'; END IF;

  IF NOT (
    rbcost.boleh_proyek(v_pm.proyek_id, 'pemohon', v_uid)
    OR rbcost.is_admin(v_uid)
  ) THEN
    RAISE EXCEPTION 'Hanya Pemohon proyek atau Admin yang dapat menghapus bukti.';
  END IF;
  IF v_pm.status <> 'open' THEN
    RAISE EXCEPTION 'Bukti hanya dapat dihapus saat status Pemesanan Open.';
  END IF;

  UPDATE rbcost.bukti_pemesanan
  SET dihapus = true
  WHERE id = p_bukti_id;

  PERFORM rbcost.catat_audit(
    v_pm.proyek_id, 'pemesanan', 'hapus_bukti', 'bukti_pemesanan', p_bukti_id, v_uid,
    jsonb_build_object(
      'pemesanan_id', v_pm.id,
      'jenis_bukti', v_proof.jenis_bukti,
      'nama_file', v_proof.nama_file,
      'storage_path', v_proof.storage_path
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'id', p_bukti_id,
    'storage_path', v_proof.storage_path,
    'nama_file', v_proof.nama_file
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.rbcost_hapus_bukti_pemesanan(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rbcost_hapus_bukti_pemesanan(uuid) TO authenticated;
