-- Soft-delete Pemesanan and keep payment deletion as an audited cancellation.
alter table rbcost.pemesanan
  add column if not exists dihapus_pada timestamptz,
  add column if not exists dihapus_oleh uuid references rbcost.pengguna(user_id),
  add column if not exists alasan_hapus text;

create or replace function public.rbcost_hapus_pemesanan(
  p_pemesanan_id uuid,
  p_alasan text
) returns jsonb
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

  select * into v_pm
  from rbcost.pemesanan
  where id = p_pemesanan_id
  for update;
  if not found then raise exception 'Pemesanan tidak ditemukan.'; end if;
  if v_pm.dihapus_pada is not null then raise exception 'Pemesanan sudah dihapus.'; end if;

  select pemohon_id into v_pemohon_id
  from rbcost.pengajuan where id = v_pm.pengajuan_id;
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
  ) then
    raise exception 'Pemesanan tidak dapat dihapus karena sudah memiliki riwayat pembayaran.';
  end if;

  update rbcost.pemesanan
  set dihapus_pada = now(), dihapus_oleh = v_uid, alasan_hapus = v_reason,
      diubah_pada = now()
  where id = p_pemesanan_id;

  perform rbcost.catat_audit(v_pm.proyek_id, 'pemesanan', 'hapus_pemesanan',
    'pemesanan', p_pemesanan_id, v_uid,
    jsonb_build_object('pengajuan_id', v_pm.pengajuan_id, 'alasan', v_reason));
  return jsonb_build_object('ok', true, 'id', p_pemesanan_id);
end;
$$;

create or replace function public.rbcost_hapus_riwayat_pembayaran(
  p_pembayaran_id uuid,
  p_alasan text
) returns jsonb
language plpgsql
security definer
set search_path = rbcost, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_payment rbcost.pembayaran_vendor%rowtype;
  v_pm rbcost.pemesanan%rowtype;
  v_reason text := trim(coalesce(p_alasan, ''));
begin
  if v_uid is null then raise exception 'Sesi login diperlukan.'; end if;
  if char_length(v_reason) < 3 or char_length(v_reason) > 500 then
    raise exception 'Alasan penghapusan wajib 3–500 karakter.';
  end if;

  select * into v_payment
  from rbcost.pembayaran_vendor
  where id = p_pembayaran_id
  for update;
  if not found then raise exception 'Riwayat pembayaran tidak ditemukan.'; end if;
  if v_payment.dibatalkan then raise exception 'Riwayat pembayaran sudah dihapus/dibatalkan.'; end if;

  select * into v_pm
  from rbcost.pemesanan
  where id = v_payment.pemesanan_id
  for update;
  if not found or v_pm.dihapus_pada is not null then
    raise exception 'Pemesanan tidak ditemukan atau sudah dihapus.';
  end if;

  if not rbcost.is_admin(v_uid)
    and not rbcost.boleh_proyek(v_pm.proyek_id, 'approver', v_uid) then
    raise exception 'Hanya Approver atau Admin yang dapat menghapus riwayat pembayaran.';
  end if;

  update rbcost.pembayaran_vendor
  set dibatalkan = true, alasan_batal = v_reason, dibatalkan_oleh = v_uid
  where id = p_pembayaran_id;

  perform rbcost.catat_audit(v_pm.proyek_id, 'pemesanan', 'hapus_riwayat_pembayaran',
    'pembayaran_vendor', p_pembayaran_id, v_uid,
    jsonb_build_object('pemesanan_id', v_pm.id, 'jumlah', v_payment.jumlah,
      'catatan', v_payment.catatan, 'alasan', v_reason));
  return jsonb_build_object('ok', true, 'id', p_pembayaran_id);
end;
$$;

revoke all on function public.rbcost_hapus_pemesanan(uuid, text) from public;
revoke all on function public.rbcost_hapus_riwayat_pembayaran(uuid, text) from public;
grant execute on function public.rbcost_hapus_pemesanan(uuid, text) to authenticated;
grant execute on function public.rbcost_hapus_riwayat_pembayaran(uuid, text) to authenticated;

-- Keep soft-deleted orders out of the board.
create or replace function public.rbcost_daftar_pemesanan(p_proyek_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = rbcost, pg_temp
as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'Sesi login diperlukan.'; end if;
  if not rbcost.boleh_proyek(p_proyek_id, null, v_uid)
    and not rbcost.is_admin(v_uid) then
    raise exception 'Anda tidak punya akses ke proyek ini.';
  end if;

  return coalesce((
    select jsonb_agg(to_jsonb(q) order by q.dibuat_pada desc)
    from (
      select pm.id, pm.pengajuan_id, pm.proyek_id, pm.status, pm.versi,
        pm.alasan_kembali, pm.ditutup_pada, pm.dibuat_pada,
        pg.nomor as nomor_pengajuan, pg.pemohon_id,
        u.nama as nama_pemohon, u.email as email_pemohon,
        pr.kode as kode_proyek, pr.nama as nama_proyek,
        coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', pi.id, 'pengajuan_item_id', pi.pengajuan_item_id,
            'kategori_id', pi.kategori_id, 'nama_item', pi.nama_item,
            'jenis_item', pi.jenis_item, 'butuh_qc', pi.butuh_qc,
            'qty', pi.qty, 'satuan', pi.satuan,
            'harga_pengajuan', pi.harga_pengajuan,
            'harga_aktual', pi.harga_aktual,
            'subtotal', pi.qty * pi.harga_aktual,
            'nilai_aktual_diterapkan', pi.nilai_aktual_diterapkan,
            'kategori_nama', kb.nama
          ) order by pi.nama_item)
          from rbcost.pemesanan_item pi
          join rbcost.kategori_budget kb on kb.id = pi.kategori_id
          where pi.pemesanan_id = pm.id
        ), '[]'::jsonb) as items,
        coalesce((
          select sum(pv.jumlah) from rbcost.pembayaran_vendor pv
          where pv.pemesanan_id = pm.id and pv.dibatalkan = false
        ), 0) as total_dibayar,
        coalesce((
          select count(*) from rbcost.bukti_pemesanan bp
          where bp.pemesanan_id = pm.id and bp.dihapus = false
        ), 0) as jumlah_bukti
      from rbcost.pemesanan pm
      join rbcost.pengajuan pg on pg.id = pm.pengajuan_id
      join rbcost.pengguna u on u.user_id = pg.pemohon_id
      join rbcost.proyek pr on pr.id = pm.proyek_id
      where pm.proyek_id = p_proyek_id and pm.dihapus_pada is null
    ) q
  ), '[]'::jsonb);
end;
$$;
