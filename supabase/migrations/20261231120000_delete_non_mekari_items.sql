-- RBCost · Hapus Master Item tanpa Mekari ID dari aplikasi.
--
-- Untuk data uji atau item lama. Item yang punya Mekari ID tidak dapat dihapus, hanya
-- dinonaktifkan. Riwayat Pengajuan tetap menyimpan nama, harga, dan jumlahnya sendiri; hanya
-- tautan ke produknya yang dikosongkan. Data item disalin ke audit sebelum dihapus.
-- Tidak ada item yang terhapus saat file ini dijalankan. Aman dijalankan ulang.

BEGIN;

CREATE OR REPLACE FUNCTION public.rbcost_hapus_produk(p_ids uuid[])
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = rbcost, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_ids uuid[];
  v_data jsonb;
  v_jumlah integer;
BEGIN
  IF v_uid IS NULL OR NOT coalesce(rbcost.is_admin(v_uid), false) THEN
    RAISE EXCEPTION 'Hanya Admin yang dapat menghapus Master Item.';
  END IF;

  SELECT array_agg(DISTINCT x) INTO v_ids FROM unnest(p_ids) AS x WHERE x IS NOT NULL;
  IF coalesce(cardinality(v_ids), 0) NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Pilih 1–100 item.';
  END IF;

  PERFORM 1 FROM rbcost.produk WHERE id = ANY (v_ids) ORDER BY id FOR UPDATE;
  SELECT count(*), jsonb_agg(to_jsonb(p)) INTO v_jumlah, v_data
  FROM rbcost.produk p WHERE p.id = ANY (v_ids);

  IF v_jumlah <> cardinality(v_ids) THEN
    RAISE EXCEPTION 'Ada item yang tidak ditemukan. Muat ulang katalog lalu coba lagi.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM rbcost.produk
    WHERE id = ANY (v_ids) AND coalesce(btrim(mekari_item_id), '') <> ''
  ) THEN
    RAISE EXCEPTION 'Item yang punya Mekari ID tidak dapat dihapus. Gunakan Nonaktifkan.';
  END IF;

  PERFORM rbcost.catat_audit(
    NULL, 'master_produk', 'hapus_produk', 'produk',
    CASE WHEN v_jumlah = 1 THEN v_ids[1] END, v_uid,
    jsonb_build_object('jumlah', v_jumlah, 'produk', v_data)
  );
  DELETE FROM rbcost.produk WHERE id = ANY (v_ids);

  RETURN jsonb_build_object('ok', true, 'dihapus', v_jumlah);
END;
$$;

REVOKE ALL ON FUNCTION public.rbcost_hapus_produk(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rbcost_hapus_produk(uuid[]) TO authenticated;

-- Minta API Supabase mengenali fungsi baru.
NOTIFY pgrst, 'reload schema';

COMMIT;
