-- Allow order deletion once all recorded payments have been cancelled.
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
  perform rbcost.catat_audit(v_pm.proyek_id, 'pemesanan', 'hapus_pemesanan',
    'pemesanan', p_pemesanan_id, v_uid,
    jsonb_build_object('pengajuan_id', v_pm.pengajuan_id, 'alasan', v_reason));
  return jsonb_build_object('ok', true, 'id', p_pemesanan_id);
end;
$$;
revoke all on function public.rbcost_hapus_pemesanan(uuid, text) from public;
grant execute on function public.rbcost_hapus_pemesanan(uuid, text) to authenticated;