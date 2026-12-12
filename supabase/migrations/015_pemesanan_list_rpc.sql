-- RBCost · Tahap 2: endpoint daftar Pemesanan per proyek.
-- Hanya pengguna terautentikasi yang memiliki akses ke proyek terkait yang dapat membaca data.

CREATE OR REPLACE FUNCTION public.rbcost_daftar_pemesanan(p_proyek_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'rbcost', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sesi login diperlukan.';
  END IF;

  IF NOT rbcost.boleh_proyek(p_proyek_id, NULL, v_uid) AND NOT rbcost.is_admin(v_uid) THEN
    RAISE EXCEPTION 'Anda tidak punya akses ke proyek ini.';
  END IF;

  RETURN COALESCE((
    SELECT jsonb_agg(to_jsonb(q) ORDER BY q.dibuat_pada DESC)
    FROM (
      SELECT
        pm.id,
        pm.pengajuan_id,
        pm.proyek_id,
        pm.status,
        pm.versi,
        pm.alasan_kembali,
        pm.ditutup_pada,
        pm.dibuat_pada,
        pg.nomor AS nomor_pengajuan,
        pg.pemohon_id,
        u.nama AS nama_pemohon,
        u.email AS email_pemohon,
        pr.kode AS kode_proyek,
        pr.nama AS nama_proyek,
        COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'id', pi.id,
            'pengajuan_item_id', pi.pengajuan_item_id,
            'kategori_id', pi.kategori_id,
            'nama_item', pi.nama_item,
            'jenis_item', pi.jenis_item,
            'butuh_qc', pi.butuh_qc,
            'qty', pi.qty,
            'satuan', pi.satuan,
            'harga_pengajuan', pi.harga_pengajuan,
            'harga_aktual', pi.harga_aktual,
            'subtotal', pi.qty * pi.harga_aktual,
            'nilai_aktual_diterapkan', pi.nilai_aktual_diterapkan,
            'kategori_nama', kb.nama
          ) ORDER BY pi.nama_item)
          FROM rbcost.pemesanan_item pi
          JOIN rbcost.kategori_budget kb ON kb.id = pi.kategori_id
          WHERE pi.pemesanan_id = pm.id
        ), '[]'::jsonb) AS items,
        COALESCE((
          SELECT sum(pv.jumlah)
          FROM rbcost.pembayaran_vendor pv
          WHERE pv.pemesanan_id = pm.id AND pv.dibatalkan = false
        ), 0) AS total_dibayar,
        COALESCE((
          SELECT count(*)
          FROM rbcost.bukti_pemesanan bp
          WHERE bp.pemesanan_id = pm.id AND bp.dihapus = false
        ), 0) AS jumlah_bukti
      FROM rbcost.pemesanan pm
      JOIN rbcost.pengajuan pg ON pg.id = pm.pengajuan_id
      JOIN rbcost.pengguna u ON u.user_id = pg.pemohon_id
      JOIN rbcost.proyek pr ON pr.id = pm.proyek_id
      WHERE pm.proyek_id = p_proyek_id
    ) q
  ), '[]'::jsonb);
END;
$function$;

REVOKE ALL ON FUNCTION public.rbcost_daftar_pemesanan(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rbcost_daftar_pemesanan(uuid) TO authenticated;
