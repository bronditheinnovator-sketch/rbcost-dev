-- RBCost · Tahap 1: angka dan alur transaksi yang benar.
--
-- 1. Harga hasil perubahan subtotal tidak lagi dibulatkan ke 2 desimal, sehingga pesanan yang
--    sudah lunas tidak macet karena selisih kecil.
-- 2. Pemesanan hanya dapat ditutup jika benar-benar lunas dan lengkap.
-- 3. Pembayaran hanya dapat dibatalkan saat Pemesanan Open.
-- 4. Nilai barang yang diretur atau dipotong dari tagihan kembali ke sisa budget setelah
--    Approver menyelesaikan kasusnya.
-- 5. Peran QC dapat mencatat penerimaan dan ketidaksesuaian.
-- 6. Admin dapat membatalkan satu transaksi beserta seluruh rantainya (Hapus transaksi).
--
-- Tidak ada transaksi yang berubah saat file ini dijalankan. Jika ditemukan data lama yang perlu
-- dikoreksi, seluruh file dibatalkan. Aman dijalankan ulang.
-- Bergantung pada 20261231100000_release_commitment_on_order_delete.sql.

BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'rbcost.pemesanan'::regclass AND tgname = 'trg_lepas_komitmen_saat_hapus'
  ) THEN
    RAISE EXCEPTION 'Jalankan 20261231100000_release_commitment_on_order_delete.sql lebih dahulu.';
  END IF;
END;
$$;

-- 1. Harga satuan dengan 8 desimal. Trigger dilepas dulu karena bergantung pada kolomnya.
DROP TRIGGER IF EXISTS trg_cegah_ubah_item_pemesanan_dihapus ON rbcost.pemesanan_item;
ALTER TABLE rbcost.pemesanan_item
  ALTER COLUMN harga_aktual TYPE numeric(24,8),
  ADD COLUMN IF NOT EXISTS nilai_dilepas numeric(18,2) NOT NULL DEFAULT 0 CHECK (nilai_dilepas >= 0);
ALTER TABLE rbcost.riwayat_harga_item
  ALTER COLUMN harga_lama TYPE numeric(24,8), ALTER COLUMN harga_baru TYPE numeric(24,8);
ALTER TABLE rbcost.perubahan_harga_item
  ALTER COLUMN harga_lama TYPE numeric(24,8), ALTER COLUMN harga_baru TYPE numeric(24,8);
CREATE TRIGGER trg_cegah_ubah_item_pemesanan_dihapus
BEFORE UPDATE OF qty, harga_aktual, nilai_aktual_diterapkan, nilai_dilepas ON rbcost.pemesanan_item
FOR EACH ROW
EXECUTE FUNCTION rbcost.cegah_ubah_item_pemesanan_dihapus();

-- Nilai yang benar-benar dipindahkan per catatan, supaya pembatalannya mengembalikan angka yang sama.
ALTER TABLE rbcost.penerimaan_qc ADD COLUMN IF NOT EXISTS nilai_diterapkan numeric(18,2);
ALTER TABLE rbcost.ketidaksesuaian_qc ADD COLUMN IF NOT EXISTS nilai_dilepas numeric(18,2);

-- Berhenti jika ada data lama yang perlu dikoreksi lebih dahulu.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM rbcost.pemesanan pm
    WHERE pm.status = 'closed' AND pm.dihapus_pada IS NULL
      AND (SELECT coalesce(sum(b.jumlah), 0) FROM rbcost.pembayaran_vendor b WHERE b.pemesanan_id = pm.id AND NOT b.dibatalkan) + 1
        < (SELECT coalesce(sum(i.qty * i.harga_aktual), 0) FROM rbcost.pemesanan_item i WHERE i.pemesanan_id = pm.id)
  ) THEN
    RAISE EXCEPTION 'Ada Pemesanan Closed yang belum lunas. Periksa dulu; tidak ada yang diubah.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM rbcost.perubahan_harga_item c
    JOIN rbcost.pemesanan_item i ON i.id = c.pemesanan_item_id
    JOIN rbcost.pemesanan pm ON pm.id = i.pemesanan_id
    WHERE pm.dihapus_pada IS NULL AND c.status = 'disetujui'
      AND i.harga_aktual <> c.harga_baru AND i.harga_aktual = round(c.harga_baru, 2)
  ) THEN
    RAISE EXCEPTION 'Ada harga yang terlanjur dibulatkan. Periksa dulu; tidak ada yang diubah.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM rbcost.ketidaksesuaian_qc k
    JOIN rbcost.pemesanan_item i ON i.id = k.pemesanan_item_id
    JOIN rbcost.pemesanan pm ON pm.id = i.pemesanan_id
    WHERE pm.dihapus_pada IS NULL AND k.status = 'selesai'
      AND k.tindak_lanjut IN ('retur', 'potong_tagihan') AND k.nilai_dilepas IS NULL
  ) THEN
    RAISE EXCEPTION 'Ada retur atau potong tagihan lama yang nilainya belum dilepas. Periksa dulu; tidak ada yang diubah.';
  END IF;
END;
$$;

-- 2. Ajukan perubahan harga: sama seperti sebelumnya, tetapi harga satuan memakai 8 desimal.
CREATE OR REPLACE FUNCTION public.rbcost_ajukan_perubahan_harga(
  p_pemesanan_item_id uuid,
  p_subtotal_baru numeric,
  p_alasan text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'rbcost','pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_item rbcost.pemesanan_item%ROWTYPE;
  v_pm rbcost.pemesanan%ROWTYPE;
  v_total numeric(18,2);
  v_paid numeric(18,2);
  v_harga_baru numeric(24,8);
  v_subtotal_lama numeric(18,2);
  v_id uuid;
  v_reason text := trim(coalesce(p_alasan,''));
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Sesi login diperlukan.'; END IF;
  SELECT * INTO v_item FROM rbcost.pemesanan_item WHERE id=p_pemesanan_item_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Item Pemesanan tidak ditemukan.'; END IF;
  SELECT * INTO v_pm FROM rbcost.pemesanan WHERE id=v_item.pemesanan_id FOR UPDATE;
  IF v_pm.status <> 'open' THEN RAISE EXCEPTION 'Perubahan harga hanya dapat diajukan saat status Pemesanan Open.'; END IF;
  IF NOT (rbcost.boleh_proyek(v_pm.proyek_id,'pemohon',v_uid) OR rbcost.is_admin(v_uid)) THEN
    RAISE EXCEPTION 'Hanya Pemohon proyek atau Admin yang dapat mengajukan perubahan harga.';
  END IF;
  IF p_subtotal_baru IS NULL OR p_subtotal_baru <= 0 THEN RAISE EXCEPTION 'Subtotal baru harus lebih dari Rp0.'; END IF;
  IF char_length(v_reason)<3 OR char_length(v_reason)>500 THEN RAISE EXCEPTION 'Alasan perubahan wajib 3–500 karakter.'; END IF;
  IF EXISTS (SELECT 1 FROM rbcost.perubahan_harga_item WHERE pemesanan_item_id=p_pemesanan_item_id AND status='menunggu') THEN
    RAISE EXCEPTION 'Item ini masih memiliki perubahan harga yang menunggu persetujuan.';
  END IF;
  v_harga_baru := round(p_subtotal_baru / v_item.qty, 8);
  v_subtotal_lama := round(v_item.qty * v_item.harga_aktual, 2);
  IF round(v_item.qty * v_harga_baru, 2) = v_subtotal_lama THEN
    RAISE EXCEPTION 'Subtotal baru sama dengan subtotal aktual saat ini.';
  END IF;
  SELECT coalesce(sum(qty*harga_aktual),0) INTO v_total FROM rbcost.pemesanan_item WHERE pemesanan_id=v_pm.id;
  SELECT coalesce(sum(jumlah),0) INTO v_paid FROM rbcost.pembayaran_vendor WHERE pemesanan_id=v_pm.id AND dibatalkan=false;
  IF v_total - v_subtotal_lama + round(v_item.qty*v_harga_baru,2) < v_paid THEN
    RAISE EXCEPTION 'Subtotal baru membuat total transaksi lebih kecil dari jumlah yang sudah dibayar.';
  END IF;
  INSERT INTO rbcost.perubahan_harga_item(pemesanan_item_id,harga_lama,harga_baru,subtotal_lama,subtotal_baru,alasan,diajukan_oleh)
  VALUES(p_pemesanan_item_id,v_item.harga_aktual,v_harga_baru,v_subtotal_lama,round(v_item.qty*v_harga_baru,2),v_reason,v_uid)
  RETURNING id INTO v_id;
  PERFORM rbcost.catat_audit(v_pm.proyek_id,'pemesanan','ajukan_perubahan_harga','perubahan_harga_item',v_id,v_uid,
    jsonb_build_object('item',v_item.nama_item,'subtotal_lama',v_subtotal_lama,'subtotal_baru',round(v_item.qty*v_harga_baru,2),'alasan',v_reason));
  RETURN jsonb_build_object('ok',true,'id',v_id,'status','menunggu');
END;
$function$;

REVOKE ALL ON FUNCTION public.rbcost_ajukan_perubahan_harga(uuid,numeric,text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rbcost_putuskan_perubahan_harga(uuid,text,text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rbcost_daftar_perubahan_harga(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rbcost_ajukan_perubahan_harga(uuid,numeric,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rbcost_putuskan_perubahan_harga(uuid,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rbcost_daftar_perubahan_harga(uuid) TO authenticated;

-- 3. Syarat menutup Pemesanan, diperiksa lagi saat Approver menutupnya.
CREATE OR REPLACE FUNCTION rbcost.cek_syarat_tutup_pemesanan(p_pemesanan_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = rbcost, pg_temp
AS $$
DECLARE
  v_total numeric(18,2);
  v_paid numeric(18,2);
  v_missing text;
BEGIN
  SELECT coalesce(sum(qty * harga_aktual), 0) INTO v_total
  FROM rbcost.pemesanan_item WHERE pemesanan_id = p_pemesanan_id;
  SELECT coalesce(sum(jumlah), 0) INTO v_paid
  FROM rbcost.pembayaran_vendor WHERE pemesanan_id = p_pemesanan_id AND NOT dibatalkan;
  IF v_paid < v_total THEN
    RAISE EXCEPTION 'Pemesanan belum lunas (kurang Rp %). Kembalikan ke Open agar pembayarannya dilengkapi.', v_total - v_paid;
  END IF;

  SELECT string_agg(x.label, ', ') INTO v_missing
  FROM (VALUES ('dana_masuk', 'Bukti dana masuk'), ('transfer_vendor', 'Bukti transfer vendor'), ('kuitansi', 'Kuitansi')) x(kind, label)
  WHERE NOT EXISTS (
    SELECT 1 FROM rbcost.bukti_pemesanan b
    WHERE b.pemesanan_id = p_pemesanan_id AND b.jenis_bukti = x.kind AND NOT b.dihapus
  );
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'Bukti belum lengkap: %. Kembalikan ke Open agar dilengkapi.', v_missing;
  END IF;

  IF EXISTS (
    SELECT 1 FROM rbcost.perubahan_harga_item c
    JOIN rbcost.pemesanan_item i ON i.id = c.pemesanan_item_id
    WHERE i.pemesanan_id = p_pemesanan_id AND c.status = 'menunggu'
  ) THEN
    RAISE EXCEPTION 'Masih ada perubahan harga yang menunggu persetujuan.';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION rbcost.cek_syarat_tutup_pemesanan(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.rbcost_putuskan_review_pemesanan(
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
    perform rbcost.cek_syarat_tutup_pemesanan(p_pemesanan_id);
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

-- 4. Pembayaran hanya dapat dibatalkan saat Open.
CREATE OR REPLACE FUNCTION public.rbcost_hapus_riwayat_pembayaran(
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

  if v_pm.status = 'need_review' then
    raise exception 'Pemesanan sedang direview. Kembalikan ke Open dulu, lalu batalkan pembayarannya.';
  elsif v_pm.status <> 'open' then
    raise exception 'Pembayaran pada Pemesanan Closed tidak dapat dibatalkan karena nilainya sudah dibukukan. Admin dapat memakai Hapus transaksi.';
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

-- 5. Jumlah yang tidak bisa lagi diterima: penggantian dan kiriman susulan selama belum selesai,
--    serta retur dan potong tagihan untuk seterusnya.
CREATE OR REPLACE FUNCTION rbcost.qty_ditahan_qc(p_pemesanan_item_id uuid)
RETURNS numeric
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = rbcost, pg_temp
AS $$
  SELECT coalesce(sum(k.qty_bermasalah), 0)
  FROM rbcost.ketidaksesuaian_qc k
  WHERE k.pemesanan_item_id = p_pemesanan_item_id
    AND (k.tindak_lanjut IN ('retur', 'potong_tagihan')
      OR (k.status <> 'selesai' AND k.tindak_lanjut IN ('penggantian', 'kirim_susulan')));
$$;
REVOKE ALL ON FUNCTION rbcost.qty_ditahan_qc(uuid) FROM PUBLIC, anon, authenticated;

-- 6. Selesaikan ketidaksesuaian. Retur dan potong tagihan melepas nilainya dari Komitmen.
CREATE OR REPLACE FUNCTION public.rbcost_perbarui_ketidaksesuaian_qc(
  p_ketidaksesuaian_id uuid, p_status text, p_catatan_penyelesaian text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = rbcost, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_rec rbcost.ketidaksesuaian_qc%ROWTYPE;
  v_item rbcost.pemesanan_item%ROWTYPE;
  v_pm rbcost.pemesanan%ROWTYPE;
  v_note text := trim(coalesce(p_catatan_penyelesaian, ''));
  v_approver boolean;
  v_lepas boolean;
  v_sisa numeric(18,2);
  v_qty_selesai numeric;
  v_nilai numeric(18,2);
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Sesi login diperlukan.'; END IF;
  SELECT * INTO v_rec FROM rbcost.ketidaksesuaian_qc WHERE id = p_ketidaksesuaian_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Catatan ketidaksesuaian tidak ditemukan.'; END IF;
  SELECT * INTO v_item FROM rbcost.pemesanan_item WHERE id = v_rec.pemesanan_item_id FOR UPDATE;
  SELECT * INTO v_pm FROM rbcost.pemesanan WHERE id = v_item.pemesanan_id;
  IF v_pm.dihapus_pada IS NOT NULL THEN RAISE EXCEPTION 'Transaksi ini sudah dihapus.'; END IF;

  v_approver := rbcost.boleh_proyek(v_pm.proyek_id, 'approver', v_uid) OR rbcost.is_admin(v_uid);
  IF NOT (v_approver OR rbcost.boleh_proyek(v_pm.proyek_id, 'pemohon', v_uid)
    OR rbcost.boleh_proyek(v_pm.proyek_id, 'qc', v_uid)) THEN
    RAISE EXCEPTION 'Akses proyek diperlukan untuk memperbarui tindak lanjut.';
  END IF;
  IF v_rec.status = 'selesai' THEN RAISE EXCEPTION 'Tindak lanjut ini sudah selesai.'; END IF;
  IF p_status IS NULL OR p_status NOT IN ('dalam_proses', 'selesai') THEN RAISE EXCEPTION 'Status tindak lanjut tidak valid.'; END IF;
  IF p_status = 'selesai' AND char_length(v_note) < 3 THEN
    RAISE EXCEPTION 'Catatan penyelesaian wajib diisi (minimal 3 karakter).';
  END IF;
  IF char_length(v_note) > 1000 THEN RAISE EXCEPTION 'Catatan maksimal 1.000 karakter.'; END IF;

  v_lepas := p_status = 'selesai' AND v_rec.tindak_lanjut IN ('retur', 'potong_tagihan');
  IF v_lepas THEN
    IF NOT v_approver THEN
      RAISE EXCEPTION 'Retur dan potong tagihan mengembalikan nilai ke sisa budget, jadi hanya Approver atau Admin yang dapat menyelesaikannya.';
    END IF;
    v_sisa := round(v_item.qty * v_item.harga_aktual, 2) - v_item.nilai_aktual_diterapkan - v_item.nilai_dilepas;
    v_qty_selesai := v_rec.qty_bermasalah
      + (SELECT coalesce(sum(qty_diterima), 0) FROM rbcost.penerimaan_qc
         WHERE pemesanan_item_id = v_item.id AND status = 'disetujui')
      + (SELECT coalesce(sum(qty_bermasalah), 0) FROM rbcost.ketidaksesuaian_qc
         WHERE pemesanan_item_id = v_item.id AND id <> v_rec.id AND status = 'selesai'
           AND tindak_lanjut IN ('retur', 'potong_tagihan'));
    -- Bagian terakhir mengambil seluruh sisanya supaya tidak ada selisih pembulatan.
    v_nilai := CASE WHEN v_qty_selesai >= v_item.qty THEN v_sisa
      ELSE least(v_sisa, round(v_rec.qty_bermasalah * v_item.harga_aktual, 2)) END;
    IF v_nilai < 0 THEN
      RAISE EXCEPTION 'Nilai item ini tidak sesuai. Penyelesaian dihentikan agar saldo tidak keliru.';
    END IF;
    UPDATE rbcost.kategori_budget
    SET nilai_komitmen = nilai_komitmen - v_nilai, versi = versi + 1, diubah_pada = now()
    WHERE id = v_item.kategori_id AND nilai_komitmen >= v_nilai;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Komitmen kategori lebih kecil dari nilai yang akan dilepas. Penyelesaian dihentikan agar saldo tidak keliru.';
    END IF;
    UPDATE rbcost.pemesanan_item SET nilai_dilepas = nilai_dilepas + v_nilai WHERE id = v_item.id;
  END IF;

  UPDATE rbcost.ketidaksesuaian_qc
  SET status = p_status, diubah_oleh = v_uid, diubah_pada = now(),
      nilai_dilepas = CASE WHEN v_lepas THEN v_nilai ELSE nilai_dilepas END,
      catatan_penyelesaian = CASE WHEN p_status = 'selesai' THEN v_note ELSE catatan_penyelesaian END,
      selesai_oleh = CASE WHEN p_status = 'selesai' THEN v_uid ELSE selesai_oleh END,
      selesai_pada = CASE WHEN p_status = 'selesai' THEN now() ELSE selesai_pada END
  WHERE id = p_ketidaksesuaian_id;
  PERFORM rbcost.catat_audit(v_pm.proyek_id, 'qc',
    CASE WHEN p_status = 'selesai' THEN 'selesaikan_ketidaksesuaian_qc' ELSE 'proses_ketidaksesuaian_qc' END,
    'ketidaksesuaian_qc', p_ketidaksesuaian_id, v_uid,
    jsonb_build_object('status', p_status, 'catatan', v_note, 'nilai_dilepas', coalesce(v_nilai, 0)));
  RETURN jsonb_build_object('ok', true, 'id', p_ketidaksesuaian_id, 'status', p_status, 'nilai_dilepas', coalesce(v_nilai, 0));
END;
$$;

-- 7. Keputusan penerimaan QC. Penerimaan terakhir mengambil seluruh sisa nilai, dan pembatalan
--    mengembalikan tepat nilai yang dulu diterapkan.
CREATE OR REPLACE FUNCTION public.rbcost_putuskan_penerimaan_qc(
  p_penerimaan_qc_id uuid, p_aksi text, p_catatan text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = rbcost, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_rec rbcost.penerimaan_qc%ROWTYPE;
  v_item rbcost.pemesanan_item%ROWTYPE;
  v_pm rbcost.pemesanan%ROWTYPE;
  v_kategori rbcost.kategori_budget%ROWTYPE;
  v_note text := trim(coalesce(p_catatan, ''));
  v_sisa numeric(18,2);
  v_qty_selesai numeric;
  v_amount numeric(18,2);
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Sesi login diperlukan.'; END IF;
  SELECT * INTO v_rec FROM rbcost.penerimaan_qc WHERE id = p_penerimaan_qc_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Catatan penerimaan tidak ditemukan.'; END IF;
  SELECT * INTO v_item FROM rbcost.pemesanan_item WHERE id = v_rec.pemesanan_item_id FOR UPDATE;
  SELECT * INTO v_pm FROM rbcost.pemesanan WHERE id = v_item.pemesanan_id;
  IF v_pm.dihapus_pada IS NOT NULL THEN RAISE EXCEPTION 'Transaksi ini sudah dihapus.'; END IF;
  IF NOT (rbcost.boleh_proyek(v_pm.proyek_id, 'approver', v_uid) OR rbcost.is_admin(v_uid)) THEN
    RAISE EXCEPTION 'Peran Approver diperlukan untuk review QC.';
  END IF;
  IF p_aksi IS NULL OR p_aksi NOT IN ('setujui', 'kembalikan', 'batalkan_persetujuan') THEN
    RAISE EXCEPTION 'Keputusan tidak valid.';
  END IF;
  IF p_aksi IN ('setujui', 'kembalikan') AND v_rec.status <> 'menunggu_review' THEN
    RAISE EXCEPTION 'Catatan QC ini sudah diproses.';
  END IF;
  IF p_aksi = 'batalkan_persetujuan' AND v_rec.status <> 'disetujui' THEN
    RAISE EXCEPTION 'Hanya penerimaan yang sudah disetujui yang dapat dibatalkan.';
  END IF;

  IF p_aksi = 'setujui' THEN
    IF NOT EXISTS (SELECT 1 FROM rbcost.foto_penerimaan_qc WHERE penerimaan_qc_id = p_penerimaan_qc_id) THEN
      RAISE EXCEPTION 'Minimal satu foto wajib tersedia sebelum QC disetujui.';
    END IF;
    v_qty_selesai := v_rec.qty_diterima
      + (SELECT coalesce(sum(qty_diterima), 0) FROM rbcost.penerimaan_qc
         WHERE pemesanan_item_id = v_item.id AND status = 'disetujui')
      + (SELECT coalesce(sum(qty_bermasalah), 0) FROM rbcost.ketidaksesuaian_qc
         WHERE pemesanan_item_id = v_item.id AND status = 'selesai'
           AND tindak_lanjut IN ('retur', 'potong_tagihan'));
    IF v_qty_selesai > v_item.qty THEN
      RAISE EXCEPTION 'Jumlah penerimaan melebihi jumlah pesanan yang masih berlaku.';
    END IF;
    v_sisa := round(v_item.qty * v_item.harga_aktual, 2) - v_item.nilai_aktual_diterapkan - v_item.nilai_dilepas;
    v_amount := CASE WHEN v_qty_selesai = v_item.qty THEN v_sisa
      ELSE least(v_sisa, round(v_rec.qty_diterima * v_item.harga_aktual, 2)) END;
    IF v_amount < 0 THEN
      RAISE EXCEPTION 'Nilai aktual yang diterapkan melebihi nilai total item.';
    END IF;
    SELECT * INTO v_kategori FROM rbcost.kategori_budget WHERE id = v_item.kategori_id FOR UPDATE;
    IF v_kategori.nilai_komitmen < v_amount THEN
      RAISE EXCEPTION 'Komitmen budget tidak mencukupi untuk memindahkan nilai penerimaan ini.';
    END IF;
    UPDATE rbcost.kategori_budget
    SET nilai_komitmen = nilai_komitmen - v_amount, nilai_aktual = nilai_aktual + v_amount,
        versi = versi + 1, diubah_pada = now()
    WHERE id = v_item.kategori_id;
    UPDATE rbcost.pemesanan_item SET nilai_aktual_diterapkan = nilai_aktual_diterapkan + v_amount WHERE id = v_item.id;
    UPDATE rbcost.penerimaan_qc
    SET status = 'disetujui', nilai_diterapkan = v_amount, direview_oleh = v_uid, direview_pada = now(), alasan_kembali = ''
    WHERE id = p_penerimaan_qc_id;
  ELSIF p_aksi = 'kembalikan' THEN
    IF char_length(v_note) < 3 OR char_length(v_note) > 500 THEN
      RAISE EXCEPTION 'Alasan pengembalian wajib 3–500 karakter.';
    END IF;
    UPDATE rbcost.penerimaan_qc
    SET status = 'dikembalikan', alasan_kembali = v_note, direview_oleh = v_uid, direview_pada = now()
    WHERE id = p_penerimaan_qc_id;
  ELSE
    IF char_length(v_note) < 3 OR char_length(v_note) > 500 THEN
      RAISE EXCEPTION 'Alasan pembatalan persetujuan wajib 3–500 karakter.';
    END IF;
    v_amount := coalesce(v_rec.nilai_diterapkan, round(v_rec.qty_diterima * v_item.harga_aktual, 2));
    SELECT * INTO v_kategori FROM rbcost.kategori_budget WHERE id = v_item.kategori_id FOR UPDATE;
    IF v_item.nilai_aktual_diterapkan < v_amount OR v_kategori.nilai_aktual < v_amount THEN
      RAISE EXCEPTION 'Nilai Aktual tidak sesuai dengan penerimaan ini; pembatalan dihentikan agar saldo tidak keliru.';
    END IF;
    UPDATE rbcost.kategori_budget
    SET nilai_komitmen = nilai_komitmen + v_amount, nilai_aktual = nilai_aktual - v_amount,
        versi = versi + 1, diubah_pada = now()
    WHERE id = v_item.kategori_id;
    UPDATE rbcost.pemesanan_item SET nilai_aktual_diterapkan = nilai_aktual_diterapkan - v_amount WHERE id = v_item.id;
    UPDATE rbcost.penerimaan_qc
    SET status = 'persetujuan_dibatalkan', alasan_kembali = v_note, dibatalkan_oleh = v_uid, dibatalkan_pada = now()
    WHERE id = p_penerimaan_qc_id;
  END IF;

  PERFORM rbcost.catat_audit(v_pm.proyek_id, 'qc',
    CASE WHEN p_aksi = 'setujui' THEN 'setujui_penerimaan'
         WHEN p_aksi = 'kembalikan' THEN 'kembalikan_penerimaan'
         ELSE 'batalkan_persetujuan_penerimaan' END,
    'penerimaan_qc', p_penerimaan_qc_id, v_uid,
    jsonb_build_object('pemesanan_item_id', v_item.id, 'qty_diterima', v_rec.qty_diterima,
      'nilai_diterapkan', CASE WHEN p_aksi = 'setujui' THEN v_amount WHEN p_aksi = 'batalkan_persetujuan' THEN -v_amount ELSE 0 END,
      'catatan', v_note));
  RETURN jsonb_build_object('ok', true, 'id', p_penerimaan_qc_id, 'aksi', p_aksi);
END;
$$;

-- 8. Perubahan kecil pada fungsi yang sudah ada. Setiap potongan harus ditemukan tepat satu kali;
--    jika tidak, seluruh file dibatalkan.
CREATE FUNCTION pg_temp.ganti_potongan(p_fungsi regprocedure, p_lama text, p_baru text)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  v_def text := pg_get_functiondef(p_fungsi);
  v_jumlah integer;
BEGIN
  IF position(p_baru IN v_def) > 0 THEN RETURN; END IF;
  v_jumlah := (length(v_def) - length(replace(v_def, p_lama, ''))) / length(p_lama);
  IF v_jumlah <> 1 THEN
    RAISE EXCEPTION 'Fungsi % berbeda dari yang diharapkan (% kecocokan). Tidak ada yang diubah.', p_fungsi, v_jumlah;
  END IF;
  EXECUTE replace(v_def, p_lama, p_baru);
END;
$$;

DO $$
DECLARE
  v_fungsi text;
  c_pemohon constant text := $p$rbcost.boleh_proyek(v_pm.proyek_id,'pemohon',v_uid)$p$;
BEGIN
  -- Peran QC dapat mencatat penerimaan, ketidaksesuaian, dan fotonya.
  FOREACH v_fungsi IN ARRAY ARRAY[
    'public.rbcost_catat_penerimaan_qc(uuid,numeric,text)',
    'public.rbcost_catat_foto_penerimaan_qc(uuid,text,text,bigint,text)',
    'public.rbcost_catat_ketidaksesuaian_qc(uuid,numeric,text,text,text)',
    'public.rbcost_catat_foto_ketidaksesuaian_qc(uuid,text,text,bigint,text)'
  ] LOOP
    PERFORM pg_temp.ganti_potongan(v_fungsi::regprocedure, c_pemohon,
      c_pemohon || $p$ OR rbcost.boleh_proyek(v_pm.proyek_id,'qc',v_uid)$p$);
  END LOOP;

  -- Jumlah yang ditahan ikut diperhitungkan di server, bukan hanya di layar.
  PERFORM pg_temp.ganti_potongan('public.rbcost_catat_penerimaan_qc(uuid,numeric,text)',
    'IF p_qty_diterima > v_item.qty - v_reserved THEN',
    'v_reserved := v_reserved + rbcost.qty_ditahan_qc(p_pemesanan_item_id); IF p_qty_diterima > v_item.qty - v_reserved THEN');
  PERFORM pg_temp.ganti_potongan('public.rbcost_catat_ketidaksesuaian_qc(uuid,numeric,text,text,text)',
    $p$(k.status<>'selesai' AND k.tindak_lanjut IN ('penggantian','kirim_susulan'))$p$,
    $p$(k.tindak_lanjut IN ('retur','potong_tagihan') OR k.status<>'selesai' AND k.tindak_lanjut IN ('penggantian','kirim_susulan'))$p$);
  PERFORM pg_temp.ganti_potongan('public.rbcost_daftar_qc(uuid)',
    $p$(k.status <> 'selesai' AND k.tindak_lanjut IN ('penggantian','kirim_susulan'))$p$,
    $p$(k.tindak_lanjut IN ('retur','potong_tagihan') OR k.status <> 'selesai' AND k.tindak_lanjut IN ('penggantian','kirim_susulan'))$p$);
  PERFORM pg_temp.ganti_potongan('public.rbcost_daftar_qc(uuid)',
    'pi.harga_aktual, pi.kategori_id', 'pi.harga_aktual, pi.nilai_aktual_diterapkan, pi.nilai_dilepas, pi.kategori_id');

  -- Detail budget: nilai yang dilepas bukan lagi Komitmen.
  PERFORM pg_temp.ganti_potongan('public.rbcost_detail_budget_kategori(uuid)',
    'GREATEST(0, round(pi.qty * pi.harga_aktual, 2) -', 'GREATEST(0, round(pi.qty * pi.harga_aktual, 2) - pi.nilai_dilepas -');
  PERFORM pg_temp.ganti_potongan('public.rbcost_detail_budget_kategori(uuid)',
    'pi.harga_pengajuan, pi.harga_aktual,', 'pi.harga_pengajuan, pi.harga_aktual, pi.nilai_dilepas,');
  PERFORM pg_temp.ganti_potongan('public.rbcost_detail_budget_kategori(uuid)',
    $p$'nilai_total', q.nilai_total,$p$, $p$'nilai_total', q.nilai_total, 'nilai_dilepas', q.nilai_dilepas,$p$);

  -- 9. Hapus Pemesanan tidak melepas nilai yang sudah pernah dilepas.
  PERFORM pg_temp.ganti_potongan('rbcost.lepas_komitmen_saat_hapus()',
    'round(qty * harga_aktual, 2) - nilai_aktual_diterapkan)', 'round(qty * harga_aktual, 2) - nilai_aktual_diterapkan - nilai_dilepas)');
END;
$$;
DROP FUNCTION pg_temp.ganti_potongan(regprocedure, text, text);

-- 10. Riwayat QC tetap melindungi Pemesanan dari hapus biasa. Hanya fungsi di bagian 12 yang
--    boleh melewatinya, dan hanya untuk Pemesanan yang sedang diprosesnya.
CREATE OR REPLACE FUNCTION rbcost.cegah_hapus_pemesanan_setelah_qc()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = rbcost, pg_temp
AS $$
BEGIN
  IF OLD.dihapus_pada IS NULL AND NEW.dihapus_pada IS NOT NULL
     AND coalesce(current_setting('rbcost.hapus_transaksi', true), '') <> OLD.id::text
     AND EXISTS (
       SELECT 1
       FROM rbcost.pemesanan_item pi
       JOIN rbcost.penerimaan_qc q ON q.pemesanan_item_id = pi.id
       WHERE pi.pemesanan_id = OLD.id
     ) THEN
    RAISE EXCEPTION 'Pemesanan tidak dapat dihapus karena sudah memiliki riwayat penerimaan QC. Pertahankan riwayat dan koreksi melalui proses lanjutan.';
  END IF;
  RETURN NEW;
END;
$$;

-- 11. Dampak penghapusan, untuk ditampilkan sebelum Admin menyetujui. Hanya membaca.
CREATE OR REPLACE FUNCTION public.rbcost_dampak_hapus_transaksi(p_pemesanan_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = rbcost, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_pm rbcost.pemesanan%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR NOT coalesce(rbcost.is_admin(v_uid), false) THEN
    RAISE EXCEPTION 'Hanya Admin yang dapat menghapus transaksi.';
  END IF;
  SELECT * INTO v_pm FROM rbcost.pemesanan WHERE id = p_pemesanan_id;
  IF NOT FOUND OR v_pm.dihapus_pada IS NOT NULL THEN
    RAISE EXCEPTION 'Transaksi tidak ditemukan atau sudah dihapus.';
  END IF;

  RETURN (
    SELECT jsonb_build_object(
      'pemesanan_id', v_pm.id,
      'nomor', (SELECT nomor FROM rbcost.pengajuan WHERE id = v_pm.pengajuan_id),
      'status', v_pm.status,
      'items', coalesce(jsonb_agg(jsonb_build_object(
        'nama_item', i.nama_item, 'qty', i.qty, 'satuan', i.satuan,
        'kategori', k.nama, 'nilai', round(i.qty * i.harga_aktual, 2)
      ) ORDER BY i.nama_item), '[]'::jsonb),
      'dari_aktual', coalesce(sum(i.nilai_aktual_diterapkan), 0),
      'dari_komitmen', coalesce(sum(greatest(0, round(i.qty * i.harga_aktual, 2) - i.nilai_aktual_diterapkan - i.nilai_dilepas)), 0),
      'sudah_dilepas', coalesce(sum(i.nilai_dilepas), 0),
      'total_kembali', coalesce(sum(i.nilai_aktual_diterapkan + greatest(0, round(i.qty * i.harga_aktual, 2) - i.nilai_aktual_diterapkan - i.nilai_dilepas)), 0),
      'jumlah_pembayaran', (SELECT count(*) FROM rbcost.pembayaran_vendor p WHERE p.pemesanan_id = v_pm.id AND NOT coalesce(p.dibatalkan, false)),
      'total_pembayaran', (SELECT coalesce(sum(p.jumlah), 0) FROM rbcost.pembayaran_vendor p WHERE p.pemesanan_id = v_pm.id AND NOT coalesce(p.dibatalkan, false)),
      'jumlah_qc', (SELECT count(*) FROM rbcost.penerimaan_qc q JOIN rbcost.pemesanan_item qi ON qi.id = q.pemesanan_item_id
        WHERE qi.pemesanan_id = v_pm.id AND q.status IN ('menunggu_review', 'disetujui'))
    )
    FROM rbcost.pemesanan_item i
    JOIN rbcost.kategori_budget k ON k.id = i.kategori_id
    WHERE i.pemesanan_id = v_pm.id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rbcost_dampak_hapus_transaksi(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rbcost_dampak_hapus_transaksi(uuid) TO authenticated;

-- 12. Batalkan seluruh rantai. p_total_kembali adalah angka yang dilihat Admin; jika datanya
--    sudah berubah sejak itu, proses dihentikan.
CREATE OR REPLACE FUNCTION public.rbcost_hapus_transaksi(
  p_pemesanan_id uuid, p_alasan text, p_total_kembali numeric
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = rbcost, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_pm rbcost.pemesanan%ROWTYPE;
  v_alasan text := trim(coalesce(p_alasan, ''));
  v_dampak jsonb;
  v_row record;
BEGIN
  IF v_uid IS NULL OR NOT coalesce(rbcost.is_admin(v_uid), false) THEN
    RAISE EXCEPTION 'Hanya Admin yang dapat menghapus transaksi.';
  END IF;
  IF char_length(v_alasan) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'Alasan penghapusan wajib 3–500 karakter.';
  END IF;

  SELECT * INTO v_pm FROM rbcost.pemesanan WHERE id = p_pemesanan_id FOR UPDATE;
  IF NOT FOUND OR v_pm.dihapus_pada IS NOT NULL THEN
    RAISE EXCEPTION 'Transaksi tidak ditemukan atau sudah dihapus.';
  END IF;
  PERFORM 1 FROM rbcost.pemesanan_item WHERE pemesanan_id = v_pm.id ORDER BY id FOR UPDATE;
  PERFORM 1 FROM rbcost.pembayaran_vendor WHERE pemesanan_id = v_pm.id ORDER BY id FOR UPDATE;

  v_dampak := public.rbcost_dampak_hapus_transaksi(v_pm.id);
  IF p_total_kembali IS NULL OR (v_dampak->>'total_kembali')::numeric <> p_total_kembali THEN
    RAISE EXCEPTION 'Data transaksi sudah berubah. Buka lagi konfirmasi hapus untuk melihat dampak terbaru.';
  END IF;

  -- Aktual kembali ke Komitmen. Trigger hapus Pemesanan lalu melepas Komitmennya.
  FOR v_row IN
    SELECT kategori_id, sum(nilai_aktual_diterapkan) AS jumlah
    FROM rbcost.pemesanan_item
    WHERE pemesanan_id = v_pm.id AND nilai_aktual_diterapkan > 0
    GROUP BY kategori_id
    ORDER BY kategori_id
  LOOP
    UPDATE rbcost.kategori_budget
    SET nilai_aktual = nilai_aktual - v_row.jumlah,
        nilai_komitmen = nilai_komitmen + v_row.jumlah,
        versi = versi + 1, diubah_pada = now()
    WHERE id = v_row.kategori_id AND nilai_aktual >= v_row.jumlah;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Nilai Aktual kategori lebih kecil dari nilai transaksi ini. Penghapusan dihentikan agar saldo tidak keliru.';
    END IF;
  END LOOP;
  UPDATE rbcost.pemesanan_item SET nilai_aktual_diterapkan = 0
  WHERE pemesanan_id = v_pm.id AND nilai_aktual_diterapkan <> 0;

  PERFORM set_config('rbcost.hapus_transaksi', v_pm.id::text, true);
  UPDATE rbcost.pemesanan
  SET dihapus_pada = now(), dihapus_oleh = v_uid, alasan_hapus = v_alasan, diubah_pada = now()
  WHERE id = v_pm.id;
  PERFORM set_config('rbcost.hapus_transaksi', '', true);

  -- Setelah Pemesanan ditandai hapus, supaya pengajuan review otomatis tidak ikut berjalan.
  UPDATE rbcost.penerimaan_qc q
  SET status = CASE WHEN q.status = 'disetujui' THEN 'persetujuan_dibatalkan' ELSE 'dikembalikan' END,
      alasan_kembali = 'Transaksi dihapus: ' || v_alasan,
      dibatalkan_oleh = CASE WHEN q.status = 'disetujui' THEN v_uid ELSE q.dibatalkan_oleh END,
      dibatalkan_pada = CASE WHEN q.status = 'disetujui' THEN now() ELSE q.dibatalkan_pada END
  FROM rbcost.pemesanan_item i
  WHERE i.id = q.pemesanan_item_id AND i.pemesanan_id = v_pm.id
    AND q.status IN ('menunggu_review', 'disetujui');

  UPDATE rbcost.pembayaran_vendor
  SET dibatalkan = true, alasan_batal = 'Transaksi dihapus: ' || v_alasan, dibatalkan_oleh = v_uid
  WHERE pemesanan_id = v_pm.id AND NOT coalesce(dibatalkan, false);

  UPDATE rbcost.perubahan_harga_item h
  SET status = 'ditolak', diputuskan_oleh = v_uid, diputuskan_pada = now(),
      catatan_keputusan = 'Transaksi dihapus: ' || v_alasan
  FROM rbcost.pemesanan_item i
  WHERE i.id = h.pemesanan_item_id AND i.pemesanan_id = v_pm.id AND h.status = 'menunggu';

  UPDATE rbcost.pengajuan
  SET status = 'dibatalkan', alasan_pembatalan = 'Transaksi dihapus: ' || v_alasan,
      versi = versi + 1, diubah_pada = now()
  WHERE id = v_pm.pengajuan_id AND status = 'disetujui';

  PERFORM rbcost.catat_audit(v_pm.proyek_id, 'pemesanan', 'hapus_transaksi', 'pemesanan', v_pm.id, v_uid,
    v_dampak || jsonb_build_object('pengajuan_id', v_pm.pengajuan_id, 'alasan', v_alasan));
  RETURN jsonb_build_object('ok', true, 'id', v_pm.id, 'total_kembali', p_total_kembali);
END;
$$;

REVOKE ALL ON FUNCTION public.rbcost_hapus_transaksi(uuid, text, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rbcost_hapus_transaksi(uuid, text, numeric) TO authenticated;

-- Minta API Supabase mengenali fungsi baru.
NOTIFY pgrst, 'reload schema';

COMMIT;
