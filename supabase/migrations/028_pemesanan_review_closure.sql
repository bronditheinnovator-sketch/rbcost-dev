-- Pemesanan review and closure workflow.
create or replace function public.rbcost_ajukan_review_pemesanan(p_pemesanan_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'rbcost', 'pg_temp'
as $function$
declare
  v_uid uuid := auth.uid();
  v_pm rbcost.pemesanan%rowtype;
  v_total numeric;
  v_paid numeric;
  v_missing text[];
begin
  if v_uid is null then raise exception 'Sesi login diperlukan.'; end if;
  select * into v_pm from rbcost.pemesanan where id = p_pemesanan_id for update;
  if not found or v_pm.dihapus_pada is not null then raise exception 'Pemesanan tidak ditemukan.'; end if;
  if v_pm.status <> 'open' then raise exception 'Hanya Pemesanan berstatus Open yang dapat diajukan untuk review.'; end if;
  if not (rbcost.boleh_proyek(v_pm.proyek_id, 'pemohon', v_uid) or rbcost.is_admin(v_uid)) then
    raise exception 'Hanya Pemohon proyek atau Admin yang dapat mengajukan review.';
  end if;

  select coalesce(sum(qty * harga_aktual), 0) into v_total
  from rbcost.pemesanan_item where pemesanan_id = p_pemesanan_id;
  select coalesce(sum(jumlah), 0) into v_paid
  from rbcost.pembayaran_vendor where pemesanan_id = p_pemesanan_id and not dibatalkan;
  if v_paid + 0.005 < v_total then
    raise exception 'Pembayaran belum lunas. Sisa tagihan: Rp %.', to_char(greatest(v_total-v_paid,0), 'FM999G999G999G990D00');
  end if;

  select array_agg(x.label) into v_missing
  from (values
    ('dana_masuk','Bukti dana masuk'),
    ('transfer_vendor','Bukti transfer vendor'),
    ('kuitansi','Kuitansi')
  ) x(kind,label)
  where not exists (
    select 1 from rbcost.bukti_pemesanan b
    where b.pemesanan_id=p_pemesanan_id and b.jenis_bukti=x.kind and not b.dihapus
  );
  if coalesce(cardinality(v_missing),0)>0 then
    raise exception 'Bukti belum lengkap: %.', array_to_string(v_missing, ', ');
  end if;
  if exists (select 1 from rbcost.perubahan_harga_item c join rbcost.pemesanan_item i on i.id=c.pemesanan_item_id where i.pemesanan_id=p_pemesanan_id and c.status='menunggu') then
    raise exception 'Masih ada perubahan harga yang menunggu persetujuan.';
  end if;

  update rbcost.pemesanan
  set status='need_review', alasan_kembali=null, diubah_pada=now()
  where id=p_pemesanan_id;
  perform rbcost.catat_audit(v_pm.proyek_id,'pemesanan','ajukan_review','pemesanan',p_pemesanan_id,v_uid,
    jsonb_build_object('total',v_total,'total_dibayar',v_paid));
  return jsonb_build_object('ok',true,'status','need_review');
end;
$function$;

create or replace function public.rbcost_putuskan_review_pemesanan(
  p_pemesanan_id uuid, p_aksi text, p_alasan text default ''
)
returns jsonb
language plpgsql
security definer
set search_path to 'rbcost', 'pg_temp'
as $function$
declare
  v_uid uuid := auth.uid();
  v_pm rbcost.pemesanan%rowtype;
  v_reason text := trim(coalesce(p_alasan,''));
begin
  if v_uid is null then raise exception 'Sesi login diperlukan.'; end if;
  select * into v_pm from rbcost.pemesanan where id=p_pemesanan_id for update;
  if not found or v_pm.dihapus_pada is not null then raise exception 'Pemesanan tidak ditemukan.'; end if;
  if not (rbcost.boleh_proyek(v_pm.proyek_id,'approver',v_uid) or rbcost.is_admin(v_uid)) then
    raise exception 'Hanya Approver proyek atau Admin yang dapat memutuskan review.';
  end if;
  if v_pm.status <> 'need_review' then raise exception 'Pemesanan tidak sedang menunggu review.'; end if;

  if p_aksi='kembalikan' then
    if char_length(v_reason)<3 or char_length(v_reason)>500 then
      raise exception 'Alasan pengembalian wajib 3–500 karakter.';
    end if;
    update rbcost.pemesanan
    set status='open', alasan_kembali=v_reason, ditutup_oleh=null, ditutup_pada=null, diubah_pada=now()
    where id=p_pemesanan_id;
    perform rbcost.catat_audit(v_pm.proyek_id,'pemesanan','kembalikan_review','pemesanan',p_pemesanan_id,v_uid,
      jsonb_build_object('alasan',v_reason));
    return jsonb_build_object('ok',true,'status','open');
  elsif p_aksi='tutup' then
    update rbcost.pemesanan
    set status='closed', alasan_kembali=null, ditutup_oleh=v_uid, ditutup_pada=now(), diubah_pada=now()
    where id=p_pemesanan_id;
    perform rbcost.catat_audit(v_pm.proyek_id,'pemesanan','tutup_pemesanan','pemesanan',p_pemesanan_id,v_uid,
      jsonb_build_object('status_sebelumnya','need_review'));
    return jsonb_build_object('ok',true,'status','closed');
  else
    raise exception 'Aksi review tidak valid.';
  end if;
end;
$function$;

revoke all on function public.rbcost_ajukan_review_pemesanan(uuid) from public;
revoke all on function public.rbcost_putuskan_review_pemesanan(uuid,text,text) from public;
grant execute on function public.rbcost_ajukan_review_pemesanan(uuid) to authenticated;
grant execute on function public.rbcost_putuskan_review_pemesanan(uuid,text,text) to authenticated;
