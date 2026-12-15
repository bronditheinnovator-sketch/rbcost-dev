create or replace function public.rbcost_hapus_bukti_pemesanan(p_bukti_id uuid, p_alasan text)
returns jsonb
language plpgsql
security definer
set search_path = rbcost, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_proof rbcost.bukti_pemesanan%rowtype;
  v_pm rbcost.pemesanan%rowtype;
  v_reason text := trim(coalesce(p_alasan, ''));
begin
  if v_uid is null then raise exception 'Sesi login diperlukan.'; end if;
  if char_length(v_reason) < 3 or char_length(v_reason) > 500 then
    raise exception 'Alasan penghapusan wajib 3–500 karakter.';
  end if;

  select * into v_proof
  from rbcost.bukti_pemesanan
  where id = p_bukti_id and dihapus = false
  for update;
  if not found then raise exception 'Bukti transaksi tidak ditemukan atau sudah dihapus.'; end if;

  select * into v_pm from rbcost.pemesanan where id = v_proof.pemesanan_id for update;
  if not found or v_pm.dihapus_pada is not null then
    raise exception 'Pemesanan tidak ditemukan atau sudah dihapus.';
  end if;

  if not (
    rbcost.boleh_proyek(v_pm.proyek_id, 'pemohon', v_uid)
    or rbcost.boleh_proyek(v_pm.proyek_id, 'approver', v_uid)
    or rbcost.is_admin(v_uid)
  ) then
    raise exception 'Hanya Pemohon proyek, Approver, atau Admin yang dapat menghapus bukti.';
  end if;
  if v_pm.status <> 'open' then
    raise exception 'Bukti hanya dapat dihapus saat status Pemesanan Open.';
  end if;

  update rbcost.bukti_pemesanan set dihapus = true where id = p_bukti_id;
  perform rbcost.catat_audit(
    v_pm.proyek_id, 'pemesanan', 'hapus_bukti', 'bukti_pemesanan', p_bukti_id, v_uid,
    jsonb_build_object(
      'pemesanan_id', v_pm.id,
      'jenis_bukti', v_proof.jenis_bukti,
      'nama_file', v_proof.nama_file,
      'storage_path', v_proof.storage_path,
      'alasan', v_reason
    )
  );
  return jsonb_build_object('ok', true, 'id', p_bukti_id,
    'storage_path', v_proof.storage_path, 'nama_file', v_proof.nama_file);
end;
$$;

revoke all on function public.rbcost_hapus_bukti_pemesanan(uuid) from public;
drop function if exists public.rbcost_hapus_bukti_pemesanan(uuid);
revoke all on function public.rbcost_hapus_bukti_pemesanan(uuid, text) from public;
grant execute on function public.rbcost_hapus_bukti_pemesanan(uuid, text) to authenticated;