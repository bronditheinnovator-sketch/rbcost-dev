-- RBCost · Detail kategori budget: referensi transaksi per item RAB.
--
-- Detail kategori sekarang ikut mengirim produk di item RAB dan di transaksi, supaya layar bisa memasangkan
-- keduanya lewat produk yang sama. Pengajuan yang masih menunggu juga dikirim, terpisah dari transaksi.
--
-- Hanya mengganti satu fungsi baca. Tidak mengubah data. Aman dijalankan ulang.

BEGIN;

CREATE OR REPLACE FUNCTION public.rbcost_detail_budget_kategori(p_kategori_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'rbcost', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_kategori rbcost.kategori_budget%ROWTYPE;
  v_result jsonb;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Sesi login diperlukan.'; END IF;
  SELECT * INTO v_kategori FROM rbcost.kategori_budget WHERE id = p_kategori_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Kategori anggaran tidak ditemukan.'; END IF;
  IF NOT rbcost.boleh_proyek(v_kategori.proyek_id, NULL, v_uid)
     AND NOT rbcost.is_admin(v_uid) THEN
    RAISE EXCEPTION 'Anda tidak punya akses ke kategori anggaran ini.';
  END IF;

  SELECT jsonb_build_object(
    'kategori', jsonb_build_object(
      'id', v_kategori.id, 'kelompok', v_kategori.kelompok,
      'subkelompok', v_kategori.subkelompok, 'nama', v_kategori.nama,
      'kode_akun', v_kategori.kode_akun, 'jenis_item', v_kategori.jenis_item,
      'nilai_budget', v_kategori.nilai_budget, 'nilai_aktual', v_kategori.nilai_aktual,
      'nilai_komitmen', v_kategori.nilai_komitmen,
      'sisa', v_kategori.nilai_budget - v_kategori.nilai_aktual - v_kategori.nilai_komitmen
    ),
    'rab_items', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', bi.id, 'produk_id', bi.produk_id, 'nama_item', bi.nama_item, 'kelompok', bi.kelompok, 'qty', bi.qty,
        'satuan', bi.satuan, 'nilai_total', bi.nilai_total
      ) ORDER BY bi.kelompok, bi.nama_item)
      FROM rbcost.budget_item bi WHERE bi.kategori_id = v_kategori.id
    ), '[]'::jsonb),
    'transaksi', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'pemesanan_id', q.pemesanan_id, 'pemesanan_item_id', q.pemesanan_item_id,
        'produk_id', q.produk_id,
        'nomor_pengajuan', q.nomor_pengajuan, 'nama_pemohon', q.nama_pemohon,
        'status_pemesanan', q.status_pemesanan, 'tanggal', q.tanggal,
        'dihapus_pada', q.dihapus_pada, 'alasan_hapus', q.alasan_hapus,
        'nama_item', q.nama_item, 'jenis_item', q.jenis_item, 'qty', q.qty,
        'satuan', q.satuan, 'harga_pengajuan', q.harga_pengajuan,
        'harga_aktual', q.harga_aktual, 'nilai_total', q.nilai_total, 'nilai_dilepas', q.nilai_dilepas,
        'nilai_aktual', q.nilai_aktual, 'nilai_komitmen', q.nilai_komitmen,
        'penerimaan', q.penerimaan,
        'perubahan_harga_menunggu', q.perubahan_harga_menunggu
      ) ORDER BY q.tanggal DESC, q.nomor_pengajuan, q.nama_item)
      FROM (
        SELECT pm.id AS pemesanan_id, pi.id AS pemesanan_item_id, gi.produk_id,
          pg.nomor AS nomor_pengajuan, u.nama AS nama_pemohon,
          pm.status AS status_pemesanan, pm.dibuat_pada AS tanggal,
          pm.dihapus_pada, pm.alasan_hapus,
          pi.nama_item, pi.jenis_item, pi.qty, pi.satuan,
          pi.harga_pengajuan, pi.harga_aktual, pi.nilai_dilepas,
          round(pi.qty * pi.harga_aktual, 2) AS nilai_total,
          LEAST(round(pi.qty * pi.harga_aktual, 2),
            GREATEST(0, COALESCE(pi.nilai_aktual_diterapkan, 0))) AS nilai_aktual,
          GREATEST(0, round(pi.qty * pi.harga_aktual, 2) - pi.nilai_dilepas -
            LEAST(round(pi.qty * pi.harga_aktual, 2),
              GREATEST(0, COALESCE(pi.nilai_aktual_diterapkan, 0)))) AS nilai_komitmen,
          COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
              'id', r.id, 'qty_diterima', r.qty_diterima,
              'nilai', round(r.qty_diterima * pi.harga_aktual, 2),
              'status', r.status, 'catatan', r.catatan,
              'dibuat_pada', r.dibuat_pada, 'direview_pada', r.direview_pada,
              'alasan_kembali', r.alasan_kembali
            ) ORDER BY r.dibuat_pada DESC)
            FROM rbcost.penerimaan_qc r WHERE r.pemesanan_item_id = pi.id
          ), '[]'::jsonb) AS penerimaan,
          COALESCE((SELECT count(*) FROM rbcost.perubahan_harga_item ph
            WHERE ph.pemesanan_item_id = pi.id AND ph.status = 'menunggu'), 0)
            AS perubahan_harga_menunggu
        FROM rbcost.pemesanan_item pi
        JOIN rbcost.pemesanan pm ON pm.id = pi.pemesanan_id
        JOIN rbcost.pengajuan pg ON pg.id = pm.pengajuan_id
        JOIN rbcost.pengguna u ON u.user_id = pg.pemohon_id
        LEFT JOIN rbcost.pengajuan_item gi ON gi.id = pi.pengajuan_item_id
        WHERE pi.kategori_id = v_kategori.id
          AND pm.proyek_id = v_kategori.proyek_id
      ) q
    ), '[]'::jsonb),
    -- Belum menjadi Pemesanan, jadi belum dihitung sebagai Komitmen.
    'pengajuan_menunggu', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'pengajuan_id', pg.id, 'nomor_pengajuan', pg.nomor, 'nama_pemohon', u.nama, 'tanggal', pg.dibuat_pada,
        'produk_id', gi.produk_id, 'nama_item', gi.nama_item, 'keterangan', gi.keterangan_pekerjaan,
        'qty', gi.qty, 'satuan', gi.satuan, 'nilai_total', gi.subtotal
      ) ORDER BY pg.dibuat_pada DESC, pg.nomor, gi.nama_item)
      FROM rbcost.pengajuan_item gi
      JOIN rbcost.pengajuan pg ON pg.id = gi.pengajuan_id
      JOIN rbcost.pengguna u ON u.user_id = pg.pemohon_id
      WHERE gi.kategori_id = v_kategori.id AND pg.proyek_id = v_kategori.proyek_id
        AND pg.status = 'menunggu' AND pg.dihapus_pada IS NULL
    ), '[]'::jsonb)
  ) INTO v_result;
  RETURN v_result;
END;
$function$;

REVOKE ALL ON FUNCTION public.rbcost_detail_budget_kategori(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rbcost_detail_budget_kategori(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
