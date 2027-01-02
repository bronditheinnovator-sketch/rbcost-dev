-- RBCost · Tahap 3: aktifkan atau nonaktifkan proyek.
--
-- 1. Admin melihat semua proyek, termasuk yang nonaktif, beserta pekerjaan yang belum selesai.
-- 2. Proyek hanya bisa dinonaktifkan jika tidak ada Pengajuan atau revisi budget yang menunggu
--    dan semua Pemesanannya sudah Closed.
-- 3. Proyek nonaktif tidak menerima Pengajuan baru.
-- Tidak mengubah data proyek yang sudah ada. Aman dijalankan ulang.

BEGIN;

CREATE OR REPLACE FUNCTION public.rbcost_daftar_proyek_admin()
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'rbcost', 'pg_temp'
AS $function$
BEGIN
  IF NOT rbcost.is_admin(auth.uid()) THEN
    RAISE EXCEPTION 'Hanya Admin yang boleh mengelola proyek.';
  END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'id', p.id, 'kode', p.kode, 'nama', p.nama, 'aktif', p.aktif,
      'pengajuan_menunggu', (SELECT count(*) FROM rbcost.pengajuan g
        WHERE g.proyek_id = p.id AND g.status = 'menunggu'),
      'pemesanan_belum_closed', (SELECT count(*) FROM rbcost.pemesanan m
        WHERE m.proyek_id = p.id AND m.dihapus_pada IS NULL AND m.status <> 'closed'),
      'revisi_menunggu', (SELECT count(*) FROM rbcost.revisi_budget r
        WHERE r.proyek_id = p.id AND r.status = 'menunggu'),
      'komitmen', (SELECT coalesce(sum(k.nilai_komitmen), 0) FROM rbcost.kategori_budget k
        WHERE k.proyek_id = p.id)
    ) ORDER BY p.aktif DESC, p.kode)
    FROM rbcost.proyek p
  ), '[]'::jsonb);
END;
$function$;

CREATE OR REPLACE FUNCTION public.rbcost_ubah_status_proyek(p_proyek_id uuid, p_aktif boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'rbcost', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_proyek rbcost.proyek%ROWTYPE;
  v_pengajuan integer;
  v_pemesanan integer;
  v_revisi integer;
BEGIN
  IF NOT rbcost.is_admin(v_uid) THEN
    RAISE EXCEPTION 'Hanya Admin yang boleh mengelola proyek.';
  END IF;
  IF p_aktif IS NULL THEN RAISE EXCEPTION 'Status proyek wajib diisi.'; END IF;

  -- Kunci proyek supaya tidak ada Pengajuan baru yang masuk di tengah pemeriksaan.
  SELECT * INTO v_proyek FROM rbcost.proyek WHERE id = p_proyek_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Proyek tidak ditemukan.'; END IF;
  IF v_proyek.aktif = p_aktif THEN
    RETURN jsonb_build_object('ok', true, 'id', v_proyek.id, 'aktif', p_aktif, 'berubah', false);
  END IF;

  IF NOT p_aktif THEN
    SELECT count(*) INTO v_pengajuan FROM rbcost.pengajuan
    WHERE proyek_id = p_proyek_id AND status = 'menunggu';
    SELECT count(*) INTO v_pemesanan FROM rbcost.pemesanan
    WHERE proyek_id = p_proyek_id AND dihapus_pada IS NULL AND status <> 'closed';
    SELECT count(*) INTO v_revisi FROM rbcost.revisi_budget
    WHERE proyek_id = p_proyek_id AND status = 'menunggu';
    IF v_pengajuan + v_pemesanan + v_revisi > 0 THEN
      RAISE EXCEPTION 'Proyek % belum bisa dinonaktifkan: % Pengajuan menunggu, % Pemesanan belum Closed, % revisi budget menunggu.',
        v_proyek.kode, v_pengajuan, v_pemesanan, v_revisi;
    END IF;
  END IF;

  UPDATE rbcost.proyek SET aktif = p_aktif WHERE id = p_proyek_id;
  PERFORM rbcost.catat_audit(p_proyek_id, 'proyek',
    CASE WHEN p_aktif THEN 'aktifkan_proyek' ELSE 'nonaktifkan_proyek' END,
    'proyek', p_proyek_id, v_uid,
    jsonb_build_object('kode', v_proyek.kode, 'nama', v_proyek.nama));
  RETURN jsonb_build_object('ok', true, 'id', v_proyek.id, 'aktif', p_aktif, 'berubah', true);
END;
$function$;

CREATE OR REPLACE FUNCTION rbcost.cegah_pengajuan_proyek_nonaktif()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'rbcost', 'pg_temp'
AS $function$
BEGIN
  PERFORM 1 FROM rbcost.proyek WHERE id = NEW.proyek_id AND aktif FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Proyek tidak ditemukan atau tidak aktif.';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE TRIGGER trg_cegah_pengajuan_proyek_nonaktif
  BEFORE INSERT ON rbcost.pengajuan
  FOR EACH ROW EXECUTE FUNCTION rbcost.cegah_pengajuan_proyek_nonaktif();

REVOKE ALL ON FUNCTION rbcost.cegah_pengajuan_proyek_nonaktif() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rbcost_daftar_proyek_admin() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rbcost_ubah_status_proyek(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rbcost_daftar_proyek_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.rbcost_ubah_status_proyek(uuid, boolean) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
