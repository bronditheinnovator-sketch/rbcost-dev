-- RBCost · Aktifkan atau nonaktifkan Master Item dari aplikasi.
--
-- Item nonaktif tidak dihapus: riwayat Pengajuan dan Pemesanan tetap utuh, dan item dapat
-- diaktifkan lagi. Hanya Admin yang dapat memakainya. Tidak ada status item yang berubah saat
-- file ini dijalankan. Aman dijalankan ulang.

BEGIN;

CREATE OR REPLACE FUNCTION public.rbcost_ubah_status_produk(p_ids uuid[], p_aktif boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = rbcost, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_ids uuid[];
  v_changed uuid[];
BEGIN
  IF v_uid IS NULL OR NOT coalesce(rbcost.is_admin(v_uid), false) THEN
    RAISE EXCEPTION 'Hanya Admin yang dapat mengubah status Master Item.';
  END IF;
  IF p_aktif IS NULL THEN RAISE EXCEPTION 'Status baru wajib diisi.'; END IF;

  SELECT array_agg(DISTINCT x) INTO v_ids FROM unnest(p_ids) AS x WHERE x IS NOT NULL;
  IF coalesce(cardinality(v_ids), 0) NOT BETWEEN 1 AND 2000 THEN
    RAISE EXCEPTION 'Pilih 1–2.000 item.';
  END IF;
  IF (SELECT count(*) FROM rbcost.produk WHERE id = ANY (v_ids)) <> cardinality(v_ids) THEN
    RAISE EXCEPTION 'Ada item yang tidak ditemukan. Muat ulang katalog lalu coba lagi.';
  END IF;

  WITH u AS (
    UPDATE rbcost.produk SET aktif = p_aktif, diubah_pada = now()
    WHERE id = ANY (v_ids) AND aktif IS DISTINCT FROM p_aktif
    RETURNING id
  )
  SELECT coalesce(array_agg(id), '{}') INTO v_changed FROM u;

  IF cardinality(v_changed) > 0 THEN
    PERFORM rbcost.catat_audit(
      NULL, 'master_produk', CASE WHEN p_aktif THEN 'aktifkan_produk' ELSE 'nonaktifkan_produk' END,
      'produk', CASE WHEN cardinality(v_changed) = 1 THEN v_changed[1] END, v_uid,
      jsonb_build_object('jumlah', cardinality(v_changed), 'produk_ids', to_jsonb(v_changed))
    );
  END IF;

  RETURN jsonb_build_object('ok', true, 'aktif', p_aktif, 'berubah', cardinality(v_changed));
END;
$$;

REVOKE ALL ON FUNCTION public.rbcost_ubah_status_produk(uuid[], boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rbcost_ubah_status_produk(uuid[], boolean) TO authenticated;

-- Versi repo membatasi katalog 1.000 item, padahal jumlah item sudah lebih dari itu. Jika batas
-- tersebut ada, hanya angkanya yang dinaikkan. Jika tidak ada, fungsi katalog dibiarkan.
DO $$
DECLARE
  v_def text := pg_get_functiondef('public.rbcost_daftar_produk_admin(text)'::regprocedure);
BEGIN
  IF v_def ~* 'limit\s+1000\M' THEN
    EXECUTE regexp_replace(v_def, 'limit\s+1000\M', 'LIMIT 5000', 'gi');
  END IF;
END;
$$;

-- Minta API Supabase mengenali fungsi baru.
NOTIFY pgrst, 'reload schema';

COMMIT;
