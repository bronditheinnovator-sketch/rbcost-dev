-- Mark the originating Pengajuan as cancelled when its Pemesanan is deleted.
alter table rbcost.pengajuan
  add column if not exists alasan_pembatalan text;

create or replace function public.rbcost_hapus_pemesanan(p_pemesanan_id uuid, p_alasan text)
returns jsonb
language plpgsql
security definer
set search_path = rbcost, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_pm rbcost.pemesanan%rowtype;
  v_pemohon_id uuid;
  v_reason text := trim(coalesce(p_alasan, ''));
  v_is_owner boolean := false;
begin
  if v_uid is null then raise exception 'Sesi login diperlukan.'; end if;
  if char_length(v_reason) < 3 or char_length(v_reason) > 500 then
    raise exception 'Alasan penghapusan wajib 3–500 karakter.';
  end if;
  select * into v_pm from rbcost.pemesanan where id = p_pemesanan_id for update;
  if not found then raise exception 'Pemesanan tidak ditemukan.'; end if;
  if v_pm.dihapus_pada is not null then raise exception 'Pemesanan sudah dihapus.'; end if;

  select pemohon_id into v_pemohon_id from rbcost.pengajuan where id = v_pm.pengajuan_id;
  v_is_owner := v_pemohon_id = v_uid
    and rbcost.boleh_proyek(v_pm.proyek_id, 'pemohon', v_uid);
  if not rbcost.is_admin(v_uid)
    and not rbcost.boleh_proyek(v_pm.proyek_id, 'approver', v_uid)
    and not v_is_owner then
    raise exception 'Anda tidak memiliki izin menghapus Pemesanan ini.';
  end if;

  if exists (
    select 1 from rbcost.pembayaran_vendor
    where pemesanan_id = p_pemesanan_id
      and coalesce(dibatalkan, false) = false
  ) then
    raise exception 'Pemesanan tidak dapat dihapus karena masih memiliki pembayaran aktif. Batalkan pembayaran aktif terlebih dahulu.';
  end if;

  update rbcost.pemesanan
  set dihapus_pada = now(), dihapus_oleh = v_uid, alasan_hapus = v_reason,
      diubah_pada = now()
  where id = p_pemesanan_id;

  update rbcost.pengajuan
  set status = 'dibatalkan',
      alasan_pembatalan = 'Pemesanan dibatalkan: ' || v_reason,
      versi = versi + 1,
      diubah_pada = now()
  where id = v_pm.pengajuan_id
    and status = 'disetujui';

  perform rbcost.catat_audit(v_pm.proyek_id, 'pemesanan', 'hapus_pemesanan',
    'pemesanan', p_pemesanan_id, v_uid,
    jsonb_build_object('pengajuan_id', v_pm.pengajuan_id, 'alasan', v_reason));
  perform rbcost.catat_audit(v_pm.proyek_id, 'pengajuan', 'batalkan_pengajuan_dari_hapus_pemesanan',
    'pengajuan', v_pm.pengajuan_id, v_uid,
    jsonb_build_object('pemesanan_id', p_pemesanan_id, 'alasan', v_reason));
  return jsonb_build_object('ok', true, 'id', p_pemesanan_id);
end;
$$;

create or replace function public.rbcost_daftar_pengajuan(p_proyek_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = rbcost, pg_temp
as $$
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
        and (rbcost.is_admin(v_uid) or pg.pemohon_id = v_uid or rbcost.boleh_proyek(p_proyek_id, 'approver', v_uid))
    ) q
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.rbcost_hapus_pemesanan(uuid, text) from public;
grant execute on function public.rbcost_hapus_pemesanan(uuid, text) to authenticated;
revoke all on function public.rbcost_daftar_pengajuan(uuid) from public;
grant execute on function public.rbcost_daftar_pengajuan(uuid) to authenticated;