-- Ringkasan jumlah perubahan harga yang menunggu per Pemesanan.
CREATE OR REPLACE FUNCTION public.rbcost_ringkasan_perubahan_harga(p_proyek_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'rbcost','pg_temp'
AS $function$
DECLARE v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Sesi login diperlukan.'; END IF;
  IF NOT (rbcost.boleh_proyek(p_proyek_id,NULL,v_uid) OR rbcost.is_admin(v_uid)) THEN
    RAISE EXCEPTION 'Tidak punya akses ke proyek ini.';
  END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('pemesanan_id',x.pemesanan_id,'jumlah_menunggu',x.jumlah_menunggu))
    FROM (
      SELECT pm.id AS pemesanan_id, count(*)::int AS jumlah_menunggu
      FROM rbcost.pemesanan pm
      JOIN rbcost.pemesanan_item i ON i.pemesanan_id=pm.id
      JOIN rbcost.perubahan_harga_item c ON c.pemesanan_item_id=i.id AND c.status='menunggu'
      WHERE pm.proyek_id=p_proyek_id
      GROUP BY pm.id
    ) x
  ),'[]'::jsonb);
END;
$function$;
REVOKE ALL ON FUNCTION public.rbcost_ringkasan_perubahan_harga(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rbcost_ringkasan_perubahan_harga(uuid) TO authenticated;
