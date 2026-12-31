-- RBCost · Tahap 2: import dan revisi budget.
--
-- 1. Admin mengisi budget proyek dari Excel. Disimpan sekaligus: berhasil semua atau batal semua.
--    Import ulang hanya selama proyek belum punya Pengajuan; setelah itu lewat revisi.
-- 2. Pemohon atau Admin mengusulkan revisi (ubah nilai, pindahkan, kategori baru), lalu Approver
--    atau Admin memutuskan. Pengusul tidak dapat menyetujui usulannya sendiri, kecuali Admin.
-- 3. Transfer langsung tanpa persetujuan ditutup.
--
-- Tidak ada budget yang berubah saat file ini dijalankan. Aman dijalankan ulang.

BEGIN;

ALTER TABLE rbcost.budget_item ADD COLUMN IF NOT EXISTS kelompok text NOT NULL DEFAULT '';

ALTER TABLE rbcost.revisi_budget
  ADD COLUMN IF NOT EXISTS jenis text NOT NULL DEFAULT 'ubah' CHECK (jenis IN ('ubah', 'pindah', 'baru')),
  ADD COLUMN IF NOT EXISTS ke_kategori_id uuid REFERENCES rbcost.kategori_budget(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS jumlah numeric(18,2),
  ADD COLUMN IF NOT EXISTS kategori_baru jsonb,
  ALTER COLUMN kategori_id DROP NOT NULL;
ALTER TABLE rbcost.revisi_budget DROP CONSTRAINT IF EXISTS revisi_budget_isi_check;
ALTER TABLE rbcost.revisi_budget ADD CONSTRAINT revisi_budget_isi_check CHECK (
  (jenis = 'ubah' AND kategori_id IS NOT NULL)
  OR (jenis = 'pindah' AND kategori_id IS NOT NULL AND ke_kategori_id IS NOT NULL
      AND ke_kategori_id <> kategori_id AND jumlah > 0)
  OR (jenis = 'baru' AND kategori_baru IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS revisi_budget_proyek_idx ON rbcost.revisi_budget (proyek_id, dibuat_pada DESC);

-- Nama LV1 ditentukan oleh jenisnya, supaya tidak ada dua penulisan untuk kelompok yang sama.
CREATE OR REPLACE FUNCTION rbcost.kelompok_budget(p_jenis text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = rbcost, pg_temp
AS $$
  SELECT CASE p_jenis WHEN 'material' THEN 'Material' WHEN 'subkon_qc' THEN 'Subkon Purlog'
    WHEN 'upah' THEN 'Upah' WHEN 'subkon_pm' THEN 'Subkon PM' END;
$$;
REVOKE ALL ON FUNCTION rbcost.kelompok_budget(text) FROM PUBLIC, anon, authenticated;

-- Import budget. p_total adalah total yang dilihat Admin di pratinjau.
CREATE OR REPLACE FUNCTION public.rbcost_import_budget(
  p_proyek_id uuid, p_items jsonb, p_total numeric, p_sumber text, p_ganti boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = rbcost, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_proyek rbcost.proyek%ROWTYPE;
  v_lama jsonb;
  v_total numeric(18,2);
  v_kategori integer;
  v_item integer;
BEGIN
  IF v_uid IS NULL OR NOT coalesce(rbcost.is_admin(v_uid), false) THEN
    RAISE EXCEPTION 'Hanya Admin yang dapat mengimpor budget.';
  END IF;
  SELECT * INTO v_proyek FROM rbcost.proyek WHERE id = p_proyek_id FOR UPDATE;
  IF NOT FOUND OR NOT v_proyek.aktif THEN RAISE EXCEPTION 'Proyek tidak ditemukan atau tidak aktif.'; END IF;
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) NOT BETWEEN 1 AND 5000 THEN
    RAISE EXCEPTION 'Budget harus berisi 1–5.000 item.';
  END IF;

  IF EXISTS (SELECT 1 FROM rbcost.pengajuan WHERE proyek_id = p_proyek_id) THEN
    RAISE EXCEPTION 'Proyek ini sudah punya Pengajuan. Ubah budget lewat Revisi budget.';
  END IF;
  IF EXISTS (SELECT 1 FROM rbcost.transfer_budget WHERE proyek_id = p_proyek_id)
     OR EXISTS (SELECT 1 FROM rbcost.kategori_budget WHERE proyek_id = p_proyek_id AND (nilai_aktual <> 0 OR nilai_komitmen <> 0)) THEN
    RAISE EXCEPTION 'Budget proyek ini sudah terpakai atau pernah dipindahkan. Ubah lewat Revisi budget.';
  END IF;

  IF EXISTS (SELECT 1 FROM rbcost.revisi_budget WHERE proyek_id = p_proyek_id AND status = 'menunggu') THEN
    RAISE EXCEPTION 'Masih ada usulan revisi yang menunggu keputusan. Putuskan dulu sebelum mengimpor ulang.';
  END IF;

  SELECT jsonb_agg(jsonb_build_object('jenis_item', jenis_item, 'subkelompok', subkelompok, 'nama', nama, 'nilai_budget', nilai_budget))
  INTO v_lama FROM rbcost.kategori_budget WHERE proyek_id = p_proyek_id;
  IF v_lama IS NOT NULL AND NOT coalesce(p_ganti, false) THEN
    RAISE EXCEPTION 'Proyek ini sudah punya budget. Muat ulang, lalu setujui penggantiannya di pratinjau.';
  END IF;

  CREATE TEMP TABLE tmp_impor_budget ON COMMIT DROP AS
  SELECT x.jenis_item,
    CASE WHEN x.jenis_item IN ('upah', 'subkon_pm') THEN '' ELSE trim(coalesce(x.lv2, '')) END AS lv2,
    CASE WHEN x.jenis_item IN ('upah', 'subkon_pm') THEN rbcost.kelompok_budget(x.jenis_item) ELSE trim(coalesce(x.lv3, '')) END AS lv3,
    trim(coalesce(x.nama_item, '')) AS nama_item, trim(coalesce(x.kelompok, '')) AS kelompok,
    x.qty, trim(coalesce(x.satuan, '')) AS satuan, x.nilai_total, nullif(trim(coalesce(x.mekari_item_id, '')), '') AS mekari_item_id
  FROM jsonb_to_recordset(p_items) AS x(
    jenis_item text, lv2 text, lv3 text, nama_item text, kelompok text, qty numeric, satuan text, nilai_total numeric, mekari_item_id text
  );
  IF EXISTS (
    SELECT 1 FROM tmp_impor_budget
    WHERE rbcost.kelompok_budget(jenis_item) IS NULL
      OR char_length(nama_item) NOT BETWEEN 1 AND 500 OR char_length(lv3) NOT BETWEEN 1 AND 200 OR char_length(lv2) > 200
      OR (jenis_item IN ('material', 'subkon_qc') AND lv2 = '')
      OR qty IS NULL OR qty < 0 OR nilai_total IS NULL OR nilai_total < 0 OR nilai_total <> round(nilai_total, 2)
  ) THEN
    RAISE EXCEPTION 'Ada item budget yang tidak lengkap atau nilainya tidak valid. Tidak ada yang disimpan.';
  END IF;
  SELECT sum(nilai_total), count(*) INTO v_total, v_item FROM tmp_impor_budget;
  IF v_total <= 0 OR p_total IS NULL OR v_total <> p_total THEN
    RAISE EXCEPTION 'Total budget tidak sama dengan pratinjau. Tidak ada yang disimpan.';
  END IF;

  DELETE FROM rbcost.kategori_budget WHERE proyek_id = p_proyek_id;
  INSERT INTO rbcost.kategori_budget (proyek_id, kelompok, subkelompok, nama, jenis_item, nilai_budget)
  SELECT p_proyek_id, rbcost.kelompok_budget(jenis_item), min(lv2), min(lv3), jenis_item, sum(nilai_total)
  FROM tmp_impor_budget GROUP BY jenis_item, lower(lv2), lower(lv3);
  GET DIAGNOSTICS v_kategori = ROW_COUNT;
  INSERT INTO rbcost.budget_item (kategori_id, produk_id, nama_item, kelompok, qty, satuan, nilai_total)
  SELECT k.id, (SELECT p.id FROM rbcost.produk p WHERE p.mekari_item_id = t.mekari_item_id LIMIT 1),
    t.nama_item, t.kelompok, t.qty, t.satuan, t.nilai_total
  FROM tmp_impor_budget t
  JOIN rbcost.kategori_budget k ON k.proyek_id = p_proyek_id AND k.jenis_item = t.jenis_item
    AND lower(k.subkelompok) = lower(t.lv2) AND lower(k.nama) = lower(t.lv3);
  IF (SELECT count(*) FROM rbcost.budget_item b JOIN rbcost.kategori_budget k ON k.id = b.kategori_id WHERE k.proyek_id = p_proyek_id) <> v_item THEN
    RAISE EXCEPTION 'Rincian budget tidak lengkap. Tidak ada yang disimpan.';
  END IF;
  DROP TABLE tmp_impor_budget;

  PERFORM rbcost.catat_audit(p_proyek_id, 'budgeting', 'import_budget', 'proyek', p_proyek_id, v_uid,
    jsonb_build_object('sumber', left(trim(coalesce(p_sumber, '')), 200), 'total', v_total, 'kategori', v_kategori,
      'item', v_item, 'budget_sebelumnya', coalesce(v_lama, '[]'::jsonb)));
  RETURN jsonb_build_object('ok', true, 'total', v_total, 'kategori', v_kategori, 'item', v_item);
END;
$$;

-- Usulan revisi. Belum mengubah budget.
CREATE OR REPLACE FUNCTION public.rbcost_ajukan_revisi_budget(
  p_proyek_id uuid, p_jenis text, p_alasan text, p_nilai numeric,
  p_kategori_id uuid DEFAULT NULL, p_ke_kategori_id uuid DEFAULT NULL,
  p_kategori_baru jsonb DEFAULT NULL, p_operation_id text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = rbcost, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_alasan text := trim(coalesce(p_alasan, ''));
  v_op text := nullif(trim(coalesce(p_operation_id, '')), '');
  v_k rbcost.kategori_budget%ROWTYPE;
  v_ke rbcost.kategori_budget%ROWTYPE;
  v_baru jsonb;
  v_total numeric(18,2);
  v_lama_revisi rbcost.revisi_budget%ROWTYPE;
  v_id uuid;
BEGIN
  IF v_uid IS NULL OR NOT rbcost.boleh_proyek(p_proyek_id, 'pemohon', v_uid) THEN
    RAISE EXCEPTION 'Hanya Pemohon proyek atau Admin yang dapat mengusulkan revisi budget.';
  END IF;
  -- Baris proyek dikunci supaya usulan dan import tidak berjalan bersamaan.
  PERFORM 1 FROM rbcost.proyek WHERE id = p_proyek_id AND aktif FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Proyek tidak ditemukan atau tidak aktif.'; END IF;
  IF v_op IS NOT NULL THEN
    SELECT * INTO v_lama_revisi FROM rbcost.revisi_budget WHERE operation_id = v_op;
    IF FOUND THEN
      IF v_lama_revisi.proyek_id <> p_proyek_id OR v_lama_revisi.diajukan_oleh <> v_uid THEN
        RAISE EXCEPTION 'Usulan ini sudah dipakai untuk revisi lain. Muat ulang halaman.';
      END IF;
      RETURN jsonb_build_object('ok', true, 'id', v_lama_revisi.id, 'idempotent', true);
    END IF;
  END IF;
  IF char_length(v_alasan) NOT BETWEEN 3 AND 500 THEN RAISE EXCEPTION 'Alasan revisi wajib 3–500 karakter.'; END IF;
  IF p_nilai IS NULL OR p_nilai < 0 OR p_nilai <> round(p_nilai, 2) OR p_nilai >= 1e15 THEN RAISE EXCEPTION 'Nilai revisi tidak valid.'; END IF;
  SELECT coalesce(sum(nilai_budget), 0) INTO v_total FROM rbcost.kategori_budget WHERE proyek_id = p_proyek_id;

  IF p_jenis IN ('ubah', 'pindah') THEN
    SELECT * INTO v_k FROM rbcost.kategori_budget WHERE id = p_kategori_id AND proyek_id = p_proyek_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Kategori budget tidak ditemukan di proyek ini.'; END IF;
  END IF;

  IF p_jenis = 'ubah' THEN
    IF p_nilai = v_k.nilai_budget THEN RAISE EXCEPTION 'Nilai baru sama dengan budget saat ini.'; END IF;
    IF p_nilai < v_k.nilai_aktual + v_k.nilai_komitmen THEN
      RAISE EXCEPTION 'Nilai baru tidak boleh di bawah yang sudah terpakai (Rp %).', v_k.nilai_aktual + v_k.nilai_komitmen;
    END IF;
    IF EXISTS (SELECT 1 FROM rbcost.revisi_budget WHERE kategori_id = v_k.id AND jenis = 'ubah' AND status = 'menunggu') THEN
      RAISE EXCEPTION 'Kategori ini masih punya usulan perubahan nilai yang menunggu keputusan.';
    END IF;
    INSERT INTO rbcost.revisi_budget (proyek_id, jenis, kategori_id, nilai_lama, nilai_baru, basis_versi_kategori, basis_total_proyek, alasan, diajukan_oleh, operation_id)
    VALUES (p_proyek_id, 'ubah', v_k.id, v_k.nilai_budget, p_nilai, v_k.versi, v_total, v_alasan, v_uid, v_op) RETURNING id INTO v_id;
  ELSIF p_jenis = 'pindah' THEN
    SELECT * INTO v_ke FROM rbcost.kategori_budget WHERE id = p_ke_kategori_id AND proyek_id = p_proyek_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Kategori tujuan tidak ditemukan di proyek ini.'; END IF;
    IF v_ke.id = v_k.id THEN RAISE EXCEPTION 'Kategori asal dan tujuan harus berbeda.'; END IF;
    IF p_nilai <= 0 THEN RAISE EXCEPTION 'Jumlah yang dipindahkan harus lebih dari 0.'; END IF;
    IF p_nilai > v_k.nilai_budget - v_k.nilai_aktual - v_k.nilai_komitmen THEN
      RAISE EXCEPTION 'Jumlah melebihi sisa budget kategori asal (Rp %).', greatest(0, v_k.nilai_budget - v_k.nilai_aktual - v_k.nilai_komitmen);
    END IF;
    INSERT INTO rbcost.revisi_budget (proyek_id, jenis, kategori_id, ke_kategori_id, jumlah, nilai_lama, nilai_baru, basis_versi_kategori, basis_total_proyek, alasan, diajukan_oleh, operation_id)
    VALUES (p_proyek_id, 'pindah', v_k.id, v_ke.id, p_nilai, v_k.nilai_budget, v_k.nilai_budget - p_nilai, v_k.versi, v_total, v_alasan, v_uid, v_op) RETURNING id INTO v_id;
  ELSIF p_jenis = 'baru' THEN
    IF p_nilai <= 0 THEN RAISE EXCEPTION 'Nilai kategori baru harus lebih dari 0.'; END IF;
    v_baru := rbcost.periksa_kategori_baru(p_proyek_id, p_kategori_baru);
    INSERT INTO rbcost.revisi_budget (proyek_id, jenis, kategori_baru, nilai_lama, nilai_baru, basis_versi_kategori, basis_total_proyek, alasan, diajukan_oleh, operation_id)
    VALUES (p_proyek_id, 'baru', v_baru, 0, p_nilai, 0, v_total, v_alasan, v_uid, v_op) RETURNING id INTO v_id;
  ELSE
    RAISE EXCEPTION 'Jenis revisi tidak valid.';
  END IF;

  PERFORM rbcost.catat_audit(p_proyek_id, 'budgeting', 'ajukan_revisi_budget', 'revisi_budget', v_id, v_uid,
    jsonb_build_object('jenis', p_jenis, 'kategori', v_k.nama, 'ke', v_ke.nama, 'kategori_baru', v_baru, 'nilai', p_nilai, 'alasan', v_alasan));
  RETURN jsonb_build_object('ok', true, 'id', v_id, 'idempotent', false);
END;
$$;

-- Merapikan dan memeriksa kategori baru. Dipakai saat mengusulkan dan saat menyetujui.
CREATE OR REPLACE FUNCTION rbcost.periksa_kategori_baru(p_proyek_id uuid, p_kategori jsonb)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = rbcost, pg_temp
AS $$
DECLARE
  v_jenis text := p_kategori->>'jenis_item';
  v_lv1 text := rbcost.kelompok_budget(p_kategori->>'jenis_item');
  v_lv2 text := trim(coalesce(p_kategori->>'lv2', ''));
  v_lv3 text := trim(coalesce(p_kategori->>'lv3', ''));
BEGIN
  IF v_lv1 IS NULL THEN RAISE EXCEPTION 'Jenis kategori baru tidak valid.'; END IF;
  IF v_jenis IN ('upah', 'subkon_pm') THEN
    IF EXISTS (SELECT 1 FROM rbcost.kategori_budget WHERE proyek_id = p_proyek_id AND jenis_item = v_jenis) THEN
      RAISE EXCEPTION '% hanya punya satu kategori per proyek dan sudah ada. Gunakan Ubah nilai.', v_lv1;
    END IF;
    RETURN jsonb_build_object('jenis_item', v_jenis, 'lv2', '', 'lv3', v_lv1);
  END IF;
  IF char_length(v_lv2) NOT BETWEEN 1 AND 200 OR char_length(v_lv3) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'LV2 dan LV3 kategori baru wajib diisi.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM rbcost.kategori_budget
    WHERE proyek_id = p_proyek_id AND jenis_item = v_jenis
      AND lower(trim(subkelompok)) = lower(v_lv2) AND lower(trim(nama)) = lower(v_lv3)
  ) THEN
    RAISE EXCEPTION 'Kategori itu sudah ada di proyek ini. Gunakan Ubah nilai.';
  END IF;
  RETURN jsonb_build_object('jenis_item', v_jenis, 'lv2', v_lv2, 'lv3', v_lv3);
END;
$$;
REVOKE ALL ON FUNCTION rbcost.periksa_kategori_baru(uuid, jsonb) FROM PUBLIC, anon, authenticated;

-- Keputusan revisi. Kondisi terbaru diperiksa lagi sebelum budget berubah.
CREATE OR REPLACE FUNCTION public.rbcost_putuskan_revisi_budget(
  p_revisi_id uuid, p_aksi text, p_catatan text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = rbcost, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_admin boolean := coalesce(rbcost.is_admin(auth.uid()), false);
  v_r rbcost.revisi_budget%ROWTYPE;
  v_k rbcost.kategori_budget%ROWTYPE;
  v_baru jsonb;
  v_kategori_id uuid;
  v_catatan text := trim(coalesce(p_catatan, ''));
  v_status text;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Sesi login diperlukan.'; END IF;
  SELECT * INTO v_r FROM rbcost.revisi_budget WHERE id = p_revisi_id;
  IF NOT FOUND OR NOT (v_admin OR rbcost.boleh_proyek(v_r.proyek_id, NULL, v_uid)) THEN
    RAISE EXCEPTION 'Usulan revisi tidak ditemukan.';
  END IF;
  PERFORM 1 FROM rbcost.proyek WHERE id = v_r.proyek_id FOR UPDATE;
  SELECT * INTO v_r FROM rbcost.revisi_budget WHERE id = p_revisi_id FOR UPDATE;
  IF NOT FOUND OR v_r.status <> 'menunggu' THEN RAISE EXCEPTION 'Usulan revisi ini sudah diputuskan.'; END IF;
  IF char_length(v_catatan) > 500 THEN RAISE EXCEPTION 'Catatan maksimal 500 karakter.'; END IF;

  IF p_aksi = 'batalkan' THEN
    IF NOT (v_admin OR v_r.diajukan_oleh = v_uid) THEN RAISE EXCEPTION 'Hanya pengusul atau Admin yang dapat membatalkan usulan.'; END IF;
    v_status := 'dibatalkan';
  ELSIF p_aksi IN ('setujui', 'tolak') THEN
    IF NOT (v_admin OR rbcost.boleh_proyek(v_r.proyek_id, 'approver', v_uid)) THEN
      RAISE EXCEPTION 'Hanya Approver proyek atau Admin yang dapat memutuskan revisi budget.';
    END IF;
    IF v_r.diajukan_oleh = v_uid AND NOT v_admin THEN RAISE EXCEPTION 'Pengusul tidak boleh memutuskan usulannya sendiri.'; END IF;
    IF p_aksi = 'tolak' AND char_length(v_catatan) < 3 THEN RAISE EXCEPTION 'Alasan penolakan wajib 3–500 karakter.'; END IF;
    v_status := CASE WHEN p_aksi = 'setujui' THEN 'disetujui' ELSE 'ditolak' END;
  ELSE
    RAISE EXCEPTION 'Keputusan tidak valid.';
  END IF;

  IF p_aksi = 'setujui' THEN
    PERFORM 1 FROM rbcost.kategori_budget WHERE id IN (v_r.kategori_id, v_r.ke_kategori_id) ORDER BY id FOR UPDATE;
    v_kategori_id := v_r.kategori_id;
    IF v_r.jenis = 'baru' THEN
      v_baru := rbcost.periksa_kategori_baru(v_r.proyek_id, v_r.kategori_baru);
      INSERT INTO rbcost.kategori_budget (proyek_id, kelompok, subkelompok, nama, jenis_item, nilai_budget)
      VALUES (v_r.proyek_id, rbcost.kelompok_budget(v_baru->>'jenis_item'), v_baru->>'lv2', v_baru->>'lv3', v_baru->>'jenis_item', v_r.nilai_baru)
      RETURNING id INTO v_kategori_id;
    ELSE
      SELECT * INTO v_k FROM rbcost.kategori_budget WHERE id = v_r.kategori_id;
      IF v_r.jenis = 'ubah' THEN
        IF v_k.nilai_budget <> v_r.nilai_lama THEN
          RAISE EXCEPTION 'Budget kategori ini sudah berubah sejak diusulkan. Tolak usulan ini, lalu buat usulan baru.';
        END IF;
        IF v_r.nilai_baru < v_k.nilai_aktual + v_k.nilai_komitmen THEN
          RAISE EXCEPTION 'Nilai baru sudah di bawah yang terpakai saat ini (Rp %).', v_k.nilai_aktual + v_k.nilai_komitmen;
        END IF;
        UPDATE rbcost.kategori_budget SET nilai_budget = v_r.nilai_baru, versi = versi + 1, diubah_pada = now() WHERE id = v_k.id;
      ELSE
        IF v_r.jumlah > v_k.nilai_budget - v_k.nilai_aktual - v_k.nilai_komitmen THEN
          RAISE EXCEPTION 'Sisa budget kategori asal sudah tidak cukup (Rp %).', greatest(0, v_k.nilai_budget - v_k.nilai_aktual - v_k.nilai_komitmen);
        END IF;
        UPDATE rbcost.kategori_budget SET nilai_budget = nilai_budget - v_r.jumlah, versi = versi + 1, diubah_pada = now() WHERE id = v_k.id;
        UPDATE rbcost.kategori_budget SET nilai_budget = nilai_budget + v_r.jumlah, versi = versi + 1, diubah_pada = now() WHERE id = v_r.ke_kategori_id;
      END IF;
    END IF;
  END IF;

  UPDATE rbcost.revisi_budget
  SET status = v_status, catatan_keputusan = v_catatan, diputuskan_oleh = v_uid, diputuskan_pada = now(),
      kategori_id = CASE WHEN p_aksi = 'setujui' THEN v_kategori_id ELSE kategori_id END
  WHERE id = v_r.id;
  PERFORM rbcost.catat_audit(v_r.proyek_id, 'budgeting', p_aksi || '_revisi_budget', 'revisi_budget', v_r.id, v_uid,
    jsonb_build_object('jenis', v_r.jenis, 'nilai_lama', v_r.nilai_lama, 'nilai_baru', v_r.nilai_baru, 'jumlah', v_r.jumlah, 'catatan', v_catatan));
  RETURN jsonb_build_object('ok', true, 'id', v_r.id, 'status', v_status);
END;
$$;

-- Daftar revisi, dan apakah budget masih boleh diimpor ulang.
CREATE OR REPLACE FUNCTION public.rbcost_daftar_revisi_budget(p_proyek_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = rbcost, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL OR NOT (rbcost.boleh_proyek(p_proyek_id, NULL, v_uid) OR coalesce(rbcost.is_admin(v_uid), false)) THEN
    RAISE EXCEPTION 'Anda tidak punya akses ke proyek ini.';
  END IF;
  RETURN jsonb_build_object(
    'punya_pengajuan', EXISTS (SELECT 1 FROM rbcost.pengajuan WHERE proyek_id = p_proyek_id),
    'revisi', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', r.id, 'jenis', r.jenis, 'status', r.status, 'alasan', r.alasan, 'catatan_keputusan', r.catatan_keputusan,
        'nilai_lama', r.nilai_lama, 'nilai_baru', r.nilai_baru, 'jumlah', r.jumlah, 'kategori_baru', r.kategori_baru,
        'kategori', k.nama, 'kategori_lv2', k.subkelompok, 'ke_kategori', t.nama, 'ke_kategori_lv2', t.subkelompok,
        'diajukan_oleh', r.diajukan_oleh, 'nama_pengusul', a.nama, 'nama_pemutus', d.nama,
        'dibuat_pada', r.dibuat_pada, 'diputuskan_pada', r.diputuskan_pada
      ) ORDER BY (r.status = 'menunggu') DESC, r.dibuat_pada DESC)
      FROM rbcost.revisi_budget r
      LEFT JOIN rbcost.kategori_budget k ON k.id = r.kategori_id
      LEFT JOIN rbcost.kategori_budget t ON t.id = r.ke_kategori_id
      LEFT JOIN rbcost.pengguna a ON a.user_id = r.diajukan_oleh
      LEFT JOIN rbcost.pengguna d ON d.user_id = r.diputuskan_oleh
      WHERE r.proyek_id = p_proyek_id
    ), '[]'::jsonb)
  );
END;
$$;

-- Detail kategori menampilkan kelompok pekerjaan dari Excel.
DO $$
DECLARE
  v_def text := pg_get_functiondef('public.rbcost_detail_budget_kategori(uuid)'::regprocedure);
  c_lama constant text := $p$'nama_item', bi.nama_item, 'qty', bi.qty,$p$;
  c_urut constant text := 'ORDER BY bi.nama_item)';
BEGIN
  IF position('bi.kelompok' IN v_def) = 0 THEN
    IF (length(v_def) - length(replace(v_def, c_lama, ''))) <> length(c_lama)
       OR (length(v_def) - length(replace(v_def, c_urut, ''))) <> length(c_urut) THEN
      RAISE EXCEPTION 'Fungsi detail budget berbeda dari yang diharapkan. Tidak ada yang diubah.';
    END IF;
    EXECUTE replace(replace(v_def, c_lama, $p$'nama_item', bi.nama_item, 'kelompok', bi.kelompok, 'qty', bi.qty,$p$), c_urut, 'ORDER BY bi.kelompok, bi.nama_item)');
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.rbcost_import_budget(uuid, jsonb, numeric, text, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rbcost_ajukan_revisi_budget(uuid, text, text, numeric, uuid, uuid, jsonb, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rbcost_putuskan_revisi_budget(uuid, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rbcost_daftar_revisi_budget(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rbcost_import_budget(uuid, jsonb, numeric, text, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rbcost_ajukan_revisi_budget(uuid, text, text, numeric, uuid, uuid, jsonb, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rbcost_putuskan_revisi_budget(uuid, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rbcost_daftar_revisi_budget(uuid) TO authenticated;

-- Transfer tanpa persetujuan tidak dapat lagi dipanggil dari aplikasi.
REVOKE ALL ON FUNCTION public.rbcost_transfer_budget(uuid, uuid, uuid, numeric, text, text) FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
