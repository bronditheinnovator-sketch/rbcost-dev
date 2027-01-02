-- RBCost · Tahap 3: hapus Pengajuan yang ditolak atau dibatalkan dari daftar.
--
-- Datanya tidak dihapus dari database, hanya ditandai, karena Pengajuan bisa terhubung ke
-- riwayat Pemesanan, pembayaran, dan QC. Budget tidak berubah: Pengajuan dengan status ini
-- tidak memegang Komitmen maupun Aktual.
-- Isi rbcost_daftar_pengajuan disalin dari database live, ditambah satu syarat dihapus_pada.
-- Tidak mengubah data yang sudah ada. Aman dijalankan ulang.

BEGIN;

ALTER TABLE rbcost.pengajuan
  ADD COLUMN IF NOT EXISTS dihapus_pada timestamptz,
  ADD COLUMN IF NOT EXISTS dihapus_oleh uuid REFERENCES rbcost.pengguna(user_id);

CREATE OR REPLACE FUNCTION public.rbcost_hapus_pengajuan(p_pengajuan_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'rbcost', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_pr rbcost.pengajuan%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Sesi login diperlukan.'; END IF;
  SELECT * INTO v_pr FROM rbcost.pengajuan WHERE id = p_pengajuan_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pengajuan tidak ditemukan.'; END IF;
  IF NOT (rbcost.is_admin(v_uid)
    OR (v_pr.pemohon_id = v_uid AND rbcost.boleh_proyek(v_pr.proyek_id, 'pemohon', v_uid))) THEN
    RAISE EXCEPTION 'Hanya Pemohon yang membuatnya atau Admin yang dapat menghapus pengajuan ini.';
  END IF;
  IF v_pr.status NOT IN ('ditolak', 'dibatalkan') THEN
    RAISE EXCEPTION 'Hanya pengajuan yang ditolak atau dibatalkan yang dapat dihapus.';
  END IF;
  IF v_pr.dihapus_pada IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'id', v_pr.id, 'nomor', v_pr.nomor, 'berubah', false);
  END IF;

  UPDATE rbcost.pengajuan SET dihapus_pada = now(), dihapus_oleh = v_uid WHERE id = p_pengajuan_id;
  PERFORM rbcost.catat_audit(v_pr.proyek_id, 'pengajuan', 'hapus_pengajuan', 'pengajuan', v_pr.id, v_uid,
    jsonb_build_object('nomor', v_pr.nomor, 'status', v_pr.status));
  RETURN jsonb_build_object('ok', true, 'id', v_pr.id, 'nomor', v_pr.nomor, 'berubah', true);
END;
$function$;

CREATE OR REPLACE FUNCTION public.rbcost_daftar_pengajuan(p_proyek_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'rbcost', 'pg_temp'
AS $function$
declare
  v_uid uuid := auth.uid();
begin
  if not rbcost.boleh_proyek(p_proyek_id, null, v_uid) then
    raise exception 'Anda tidak punya akses ke proyek ini.';
  end if;

  return coalesce((
    select jsonb_agg(to_jsonb(q) order by q.dibuat_pada desc)
    from (
      select
        pg.id, pg.nomor, pg.proyek_id, pg.pemohon_id, pg.status, pg.versi,
        pg.catatan, pg.alasan_penolakan, pg.alasan_pembatalan,
        pg.ditolak_oleh, pg.ditolak_pada,
        pg.disetujui_oleh, pg.disetujui_pada, pg.dibuat_pada,
        u.nama as nama_pemohon, u.email as email_pemohon,
        coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', i.id, 'kategori_id', i.kategori_id, 'produk_id', i.produk_id,
            'nama_item', i.nama_item, 'jenis_item', i.jenis_item,
            'keterangan_pekerjaan', i.keterangan_pekerjaan, 'qty', i.qty,
            'satuan', i.satuan, 'harga_satuan', i.harga_satuan, 'subtotal', i.subtotal,
            'kategori_nama', k.nama, 'kelompok', k.kelompok
          ) order by i.id)
          from rbcost.pengajuan_item i
          join rbcost.kategori_budget k on k.id = i.kategori_id
          where i.pengajuan_id = pg.id
        ), '[]'::jsonb) as items,
        coalesce((
          select sum(i.subtotal) from rbcost.pengajuan_item i where i.pengajuan_id = pg.id
        ), 0) as total
      from rbcost.pengajuan pg
      join rbcost.pengguna u on u.user_id = pg.pemohon_id
      where pg.proyek_id = p_proyek_id
        and pg.dihapus_pada is null
        and (rbcost.is_admin(v_uid) or pg.pemohon_id = v_uid or rbcost.boleh_proyek(p_proyek_id, 'approver', v_uid))
    ) q
  ), '[]'::jsonb);
end;
$function$;

REVOKE ALL ON FUNCTION public.rbcost_hapus_pengajuan(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rbcost_hapus_pengajuan(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
