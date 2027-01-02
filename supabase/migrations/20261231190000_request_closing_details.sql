-- RBCost · Tahap 3: tampilkan waktu, pelaku, dan fase saat Pengajuan ditolak atau dibatalkan.
--
-- Hanya mengganti rbcost_daftar_pengajuan: isinya sama dengan file 20261231180000, ditambah
-- kolom `penutupan`. Datanya diambil dari catatan yang sudah ada, jadi berlaku juga untuk
-- Pengajuan lama. Tidak mengubah data apa pun. Aman dijalankan ulang.

BEGIN;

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
        ), 0) as total,
        case
          when pg.status = 'ditolak' then jsonb_build_object(
            'jenis', 'ditolak', 'fase', 'menunggu', 'pada', pg.ditolak_pada,
            'oleh', (select p.nama from rbcost.pengguna p where p.user_id = pg.ditolak_oleh),
            'alasan', pg.alasan_penolakan)
          when pg.status = 'dibatalkan' and pm.id is not null then jsonb_build_object(
            'jenis', case when exists (
              select 1 from rbcost.audit_log a where a.entitas_id = pm.id and a.aksi = 'hapus_transaksi'
            ) then 'transaksi_dihapus' else 'pesanan_dihapus' end,
            -- Status Pemesanan tidak berubah saat dihapus, jadi sama dengan fase terakhirnya.
            'fase', case when pm.status = 'closed' and (
              exists (select 1 from rbcost.penerimaan_qc r join rbcost.pemesanan_item pi on pi.id = r.pemesanan_item_id
                where pi.pemesanan_id = pm.id)
              or exists (select 1 from rbcost.ketidaksesuaian_qc s join rbcost.pemesanan_item pi on pi.id = s.pemesanan_item_id
                where pi.pemesanan_id = pm.id)
            ) then 'qc' else pm.status end,
            'pada', pm.dihapus_pada,
            'oleh', (select p.nama from rbcost.pengguna p where p.user_id = pm.dihapus_oleh),
            'alasan', pm.alasan_hapus)
          when pg.status = 'dibatalkan' then (
            select jsonb_build_object(
              'jenis', 'dibatalkan', 'fase', 'menunggu', 'pada', a.dibuat_pada,
              'oleh', (select p.nama from rbcost.pengguna p where p.user_id = a.aktor_id),
              'alasan', a.detail->>'catatan')
            from rbcost.audit_log a
            where a.entitas_id = pg.id and a.aksi = 'batalkan_pengajuan'
            order by a.dibuat_pada desc limit 1)
        end as penutupan
      from rbcost.pengajuan pg
      join rbcost.pengguna u on u.user_id = pg.pemohon_id
      left join rbcost.pemesanan pm on pm.pengajuan_id = pg.id and pm.dihapus_pada is not null
      where pg.proyek_id = p_proyek_id
        and pg.dihapus_pada is null
        and (rbcost.is_admin(v_uid) or pg.pemohon_id = v_uid or rbcost.boleh_proyek(p_proyek_id, 'approver', v_uid))
    ) q
  ), '[]'::jsonb);
end;
$function$;

NOTIFY pgrst, 'reload schema';

COMMIT;
