-- Perubahan harga aktual per item dengan persetujuan Approver.
CREATE TABLE IF NOT EXISTS rbcost.perubahan_harga_item (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pemesanan_item_id uuid NOT NULL REFERENCES rbcost.pemesanan_item(id) ON DELETE CASCADE,
  harga_lama numeric(18,4) NOT NULL CHECK (harga_lama > 0),
  harga_baru numeric(18,4) NOT NULL CHECK (harga_baru > 0),
  subtotal_lama numeric(18,2) NOT NULL CHECK (subtotal_lama > 0),
  subtotal_baru numeric(18,2) NOT NULL CHECK (subtotal_baru > 0),
  alasan text NOT NULL CHECK (char_length(trim(alasan)) >= 3 AND char_length(trim(alasan)) <= 500),
  status text NOT NULL DEFAULT 'menunggu' CHECK (status IN ('menunggu','disetujui','ditolak')),
  diajukan_oleh uuid NOT NULL REFERENCES rbcost.pengguna(user_id),
  diputuskan_oleh uuid REFERENCES rbcost.pengguna(user_id),
  catatan_keputusan text,
  dibuat_pada timestamptz NOT NULL DEFAULT now(),
  diputuskan_pada timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS perubahan_harga_satu_pending_per_item
  ON rbcost.perubahan_harga_item(pemesanan_item_id) WHERE status = 'menunggu';
CREATE INDEX IF NOT EXISTS perubahan_harga_item_created_idx
  ON rbcost.perubahan_harga_item(pemesanan_item_id, dibuat_pada DESC);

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
  v_harga_baru numeric(18,4);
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
  v_harga_baru := round(p_subtotal_baru / v_item.qty, 4);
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

CREATE OR REPLACE FUNCTION public.rbcost_putuskan_perubahan_harga(
  p_perubahan_id uuid,
  p_aksi text,
  p_catatan text DEFAULT ''
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'rbcost','pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_change rbcost.perubahan_harga_item%ROWTYPE;
  v_item rbcost.pemesanan_item%ROWTYPE;
  v_pm rbcost.pemesanan%ROWTYPE;
  v_budget rbcost.kategori_budget%ROWTYPE;
  v_delta numeric(18,2);
  v_remaining numeric(18,2);
  v_note text := trim(coalesce(p_catatan,''));
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Sesi login diperlukan.'; END IF;
  IF p_aksi NOT IN ('setujui','tolak') THEN RAISE EXCEPTION 'Keputusan tidak valid.'; END IF;
  SELECT * INTO v_change FROM rbcost.perubahan_harga_item WHERE id=p_perubahan_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pengajuan perubahan harga tidak ditemukan.'; END IF;
  IF v_change.status <> 'menunggu' THEN RAISE EXCEPTION 'Perubahan harga ini sudah diproses.'; END IF;
  SELECT * INTO v_item FROM rbcost.pemesanan_item WHERE id=v_change.pemesanan_item_id FOR UPDATE;
  SELECT * INTO v_pm FROM rbcost.pemesanan WHERE id=v_item.pemesanan_id FOR UPDATE;
  IF NOT (rbcost.boleh_proyek(v_pm.proyek_id,'approver',v_uid) OR rbcost.is_admin(v_uid)) THEN
    RAISE EXCEPTION 'Peran Approver diperlukan untuk memutuskan perubahan harga.';
  END IF;
  IF v_change.diajukan_oleh=v_uid AND NOT rbcost.is_admin(v_uid) THEN
    RAISE EXCEPTION 'Pengaju perubahan harga tidak boleh menyetujui pengajuannya sendiri.';
  END IF;
  IF v_pm.status <> 'open' THEN RAISE EXCEPTION 'Pemesanan tidak lagi berstatus Open.'; END IF;
  IF p_aksi='tolak' THEN
    IF char_length(v_note)<3 OR char_length(v_note)>500 THEN RAISE EXCEPTION 'Alasan penolakan wajib 3–500 karakter.'; END IF;
    UPDATE rbcost.perubahan_harga_item SET status='ditolak',diputuskan_oleh=v_uid,diputuskan_pada=now(),catatan_keputusan=v_note WHERE id=p_perubahan_id;
  ELSE
    IF v_item.harga_aktual <> v_change.harga_lama THEN RAISE EXCEPTION 'Harga aktual sudah berubah. Ajukan ulang berdasarkan harga terbaru.'; END IF;
    v_delta := v_change.subtotal_baru-v_change.subtotal_lama;
    SELECT * INTO v_budget FROM rbcost.kategori_budget WHERE id=v_item.kategori_id AND proyek_id=v_pm.proyek_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Kategori budget item tidak ditemukan.'; END IF;
    IF v_delta>0 THEN
      v_remaining := v_budget.nilai_budget-v_budget.nilai_aktual-v_budget.nilai_komitmen;
      IF v_delta>greatest(0,v_remaining) THEN
        RAISE EXCEPTION 'Sisa budget tidak cukup untuk kenaikan ini (tersedia Rp %, tambahan Rp %).',greatest(0,v_remaining),v_delta;
      END IF;
    END IF;
    UPDATE rbcost.kategori_budget SET nilai_komitmen=nilai_komitmen+v_delta,versi=versi+1,diubah_pada=now() WHERE id=v_budget.id;
    UPDATE rbcost.pemesanan_item SET harga_aktual=v_change.harga_baru WHERE id=v_item.id;
    INSERT INTO rbcost.riwayat_harga_item(pemesanan_item_id,harga_lama,harga_baru,alasan,diubah_oleh)
    VALUES(v_item.id,v_change.harga_lama,v_change.harga_baru,v_change.alasan,v_change.diajukan_oleh);
    UPDATE rbcost.perubahan_harga_item SET status='disetujui',diputuskan_oleh=v_uid,diputuskan_pada=now(),catatan_keputusan=nullif(v_note,'') WHERE id=p_perubahan_id;
  END IF;
  PERFORM rbcost.catat_audit(v_pm.proyek_id,'pemesanan',CASE WHEN p_aksi='setujui' THEN 'setujui_perubahan_harga' ELSE 'tolak_perubahan_harga' END,
    'perubahan_harga_item',p_perubahan_id,v_uid,jsonb_build_object('item',v_item.nama_item,'aksi',p_aksi,'catatan',v_note));
  RETURN jsonb_build_object('ok',true,'id',p_perubahan_id,'aksi',p_aksi);
END;
$function$;

CREATE OR REPLACE FUNCTION public.rbcost_daftar_perubahan_harga(p_pemesanan_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'rbcost','pg_temp'
AS $function$
DECLARE v_uid uuid := auth.uid(); v_project uuid;
BEGIN
  SELECT proyek_id INTO v_project FROM rbcost.pemesanan WHERE id=p_pemesanan_id;
  IF v_project IS NULL THEN RAISE EXCEPTION 'Pemesanan tidak ditemukan.'; END IF;
  IF NOT (rbcost.boleh_proyek(v_project,NULL,v_uid) OR rbcost.is_admin(v_uid)) THEN RAISE EXCEPTION 'Tidak punya akses ke Pemesanan ini.'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
    'id',c.id,'pemesanan_item_id',c.pemesanan_item_id,'nama_item',i.nama_item,
    'harga_lama',c.harga_lama,'harga_baru',c.harga_baru,'subtotal_lama',c.subtotal_lama,
    'subtotal_baru',c.subtotal_baru,'alasan',c.alasan,'status',c.status,
    'diajukan_oleh',u.nama,'diputuskan_oleh',d.nama,'catatan_keputusan',c.catatan_keputusan,
    'dibuat_pada',c.dibuat_pada,'diputuskan_pada',c.diputuskan_pada
  ) ORDER BY c.dibuat_pada DESC)
  FROM rbcost.perubahan_harga_item c
  JOIN rbcost.pemesanan_item i ON i.id=c.pemesanan_item_id
  JOIN rbcost.pengguna u ON u.user_id=c.diajukan_oleh
  LEFT JOIN rbcost.pengguna d ON d.user_id=c.diputuskan_oleh
  WHERE i.pemesanan_id=p_pemesanan_id),'[]'::jsonb);
END;
$function$;

GRANT EXECUTE ON FUNCTION public.rbcost_ajukan_perubahan_harga(uuid,numeric,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rbcost_putuskan_perubahan_harga(uuid,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rbcost_daftar_perubahan_harga(uuid) TO authenticated;
