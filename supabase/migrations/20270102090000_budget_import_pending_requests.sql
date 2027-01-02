-- RBCost · Peringatan Pengajuan menunggu saat import budget.
--
-- Pengajuan yang masih menunggu belum tercatat di Komitmen, jadi import budget bisa berlaku walaupun
-- kategori pengajuan itu hilang atau nilainya tidak cukup lagi. Pratinjau import sekarang ikut mengirim
-- pengajuan yang menunggu, supaya layar bisa memberi peringatan. Import tetap boleh dilanjutkan.
--
-- Hanya mengganti satu fungsi baca. Tidak mengubah data. Aman dijalankan ulang.

BEGIN;

CREATE OR REPLACE FUNCTION public.rbcost_pratinjau_import_budget(
  p_proyek_id uuid, p_items jsonb DEFAULT NULL, p_revisi_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = rbcost, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_items jsonb := p_items;
BEGIN
  IF v_uid IS NULL OR NOT rbcost.boleh_proyek(p_proyek_id, CASE WHEN p_revisi_id IS NULL THEN 'pemohon' END, v_uid) THEN
    RAISE EXCEPTION 'Anda tidak punya akses ke pratinjau budget ini.';
  END IF;
  IF p_revisi_id IS NOT NULL THEN
    SELECT isi_import INTO v_items FROM rbcost.revisi_budget
    WHERE id = p_revisi_id AND proyek_id = p_proyek_id AND jenis = 'import' AND status = 'menunggu';
    IF NOT FOUND THEN RAISE EXCEPTION 'Draft import tidak ditemukan atau sudah diputuskan. Muat ulang halaman.'; END IF;
  END IF;
  IF jsonb_typeof(v_items) IS DISTINCT FROM 'array' OR jsonb_array_length(v_items) NOT BETWEEN 1 AND 5000 THEN
    RAISE EXCEPTION 'Budget harus berisi 1–5.000 item.';
  END IF;
  RETURN jsonb_build_object(
    'kategori', (SELECT coalesce(jsonb_agg(to_jsonb(b) ORDER BY b.jenis_item, b.lv2, b.lv3), '[]'::jsonb) FROM rbcost.banding_import_budget(p_proyek_id, v_items) b),
    'item', CASE WHEN p_revisi_id IS NULL THEN '[]'::jsonb ELSE (SELECT coalesce(jsonb_agg(to_jsonb(i)), '[]'::jsonb) FROM rbcost.isi_import_budget(v_items) i) END,
    -- Satu baris per Pengajuan menunggu dan kategorinya.
    'pengajuan', (
      SELECT coalesce(jsonb_agg(to_jsonb(m) ORDER BY m.nomor), '[]'::jsonb)
      FROM (
        SELECT i.kategori_id, g.nomor, u.nama AS nama_pemohon,
          string_agg(i.nama_item, ', ' ORDER BY i.nama_item) AS item, sum(i.subtotal) AS nilai
        FROM rbcost.pengajuan g
        JOIN rbcost.pengajuan_item i ON i.pengajuan_id = g.id
        LEFT JOIN rbcost.pengguna u ON u.user_id = g.pemohon_id
        WHERE g.proyek_id = p_proyek_id AND g.status = 'menunggu' AND g.dihapus_pada IS NULL
        GROUP BY i.kategori_id, g.id, g.nomor, u.nama
      ) m
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rbcost_pratinjau_import_budget(uuid, jsonb, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rbcost_pratinjau_import_budget(uuid, jsonb, uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
