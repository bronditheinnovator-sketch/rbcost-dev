-- RBCost: import budget oleh Pemohon lewat draft, dan import ulang untuk proyek yang sudah berjalan.
--
-- 1. Admin: import budget langsung berlaku, termasuk import ulang.
-- 2. Pemohon: import budget awal atau import ulang disimpan sebagai draft (revisi_budget jenis
--    'import') dan baru berlaku setelah disetujui Approver atau Admin.
-- 3. Keduanya ditolak jika kategori yang sudah punya Aktual atau Komitmen tidak ada di budget baru,
--    atau budget barunya lebih kecil dari yang sudah terpakai. Diperiksa lagi saat disetujui.
-- 4. Kategori lama tetap memakai baris yang sama, jadi Aktual, Komitmen, dan riwayatnya tidak berubah.
--    Kategori yang hilang dihapus, atau menjadi Rp 0 jika masih punya riwayat.
--
-- Tidak ada budget yang berubah saat file ini dijalankan. Aman dijalankan ulang.

BEGIN;

ALTER TABLE rbcost.revisi_budget
  ADD COLUMN IF NOT EXISTS isi_import jsonb,
  ADD COLUMN IF NOT EXISTS sumber text NOT NULL DEFAULT '';
ALTER TABLE rbcost.revisi_budget DROP CONSTRAINT IF EXISTS revisi_budget_jenis_check;
ALTER TABLE rbcost.revisi_budget ADD CONSTRAINT revisi_budget_jenis_check CHECK (jenis IN ('ubah', 'pindah', 'baru', 'import'));
ALTER TABLE rbcost.revisi_budget DROP CONSTRAINT IF EXISTS revisi_budget_isi_check;
ALTER TABLE rbcost.revisi_budget ADD CONSTRAINT revisi_budget_isi_check CHECK (
  (jenis = 'ubah' AND kategori_id IS NOT NULL)
  OR (jenis = 'pindah' AND kategori_id IS NOT NULL AND ke_kategori_id IS NOT NULL
      AND ke_kategori_id <> kategori_id AND jumlah > 0)
  OR (jenis = 'baru' AND kategori_baru IS NOT NULL)
  OR (jenis = 'import' AND isi_import IS NOT NULL)
);

-- Item dari Excel yang sudah dirapikan.
CREATE OR REPLACE FUNCTION rbcost.isi_import_budget(p_items jsonb)
RETURNS TABLE (jenis_item text, lv2 text, lv3 text, nama_item text, kelompok text, qty numeric, satuan text, nilai_total numeric, mekari_item_id text)
LANGUAGE sql
STABLE
SET search_path = rbcost, pg_temp
AS $$
  SELECT x.jenis_item,
    CASE WHEN x.jenis_item IN ('upah', 'subkon_pm') THEN '' ELSE trim(coalesce(x.lv2, '')) END,
    CASE WHEN x.jenis_item IN ('upah', 'subkon_pm') THEN rbcost.kelompok_budget(x.jenis_item) ELSE trim(coalesce(x.lv3, '')) END,
    trim(coalesce(x.nama_item, '')), trim(coalesce(x.kelompok, '')), x.qty, trim(coalesce(x.satuan, '')), x.nilai_total,
    nullif(trim(coalesce(x.mekari_item_id, '')), '')
  FROM jsonb_to_recordset(p_items) AS x(
    jenis_item text, lv2 text, lv3 text, nama_item text, kelompok text, qty numeric, satuan text, nilai_total numeric, mekari_item_id text
  );
$$;

-- Budget lama dibanding budget baru per kategori. nilai_baru NULL: tidak ada di budget baru.
-- kategori_id NULL: kategori baru. Upah dan Subkon PM dicocokkan lewat jenisnya jika hanya ada satu.
CREATE OR REPLACE FUNCTION rbcost.banding_import_budget(p_proyek_id uuid, p_items jsonb)
RETURNS TABLE (kategori_id uuid, jenis_item text, lv2 text, lv3 text, kunci_lv2 text, kunci_lv3 text,
  nilai_lama numeric, nilai_baru numeric, nilai_aktual numeric, nilai_komitmen numeric, jumlah_item integer)
LANGUAGE sql
STABLE
SET search_path = rbcost, pg_temp
AS $$
  WITH baru AS (
    SELECT i.jenis_item, min(i.lv2) AS lv2, min(i.lv3) AS lv3, sum(i.nilai_total) AS nilai, count(*)::integer AS jumlah
    FROM rbcost.isi_import_budget(p_items) i GROUP BY i.jenis_item, lower(i.lv2), lower(i.lv3)
  ), lama AS (
    SELECT k.*, count(*) OVER (PARTITION BY k.jenis_item) AS sejenis
    FROM rbcost.kategori_budget k WHERE k.proyek_id = p_proyek_id
  ), pasangan AS (
    SELECT DISTINCT ON (b.jenis_item, lower(b.lv2), lower(b.lv3)) b.*, l.id AS lama_id
    FROM baru b
    LEFT JOIN lama l ON l.jenis_item = b.jenis_item AND (
      (lower(trim(l.subkelompok)) = lower(b.lv2) AND lower(trim(l.nama)) = lower(b.lv3))
      OR (b.jenis_item IN ('upah', 'subkon_pm') AND l.sejenis = 1)
    )
    ORDER BY b.jenis_item, lower(b.lv2), lower(b.lv3), (l.nilai_aktual + l.nilai_komitmen) DESC NULLS LAST, l.dibuat_pada, l.id
  )
  SELECT l.id, coalesce(l.jenis_item, p.jenis_item), coalesce(l.subkelompok, p.lv2), coalesce(l.nama, p.lv3), p.lv2, p.lv3,
    coalesce(l.nilai_budget, 0), p.nilai, coalesce(l.nilai_aktual, 0), coalesce(l.nilai_komitmen, 0), coalesce(p.jumlah, 0)
  FROM pasangan p FULL JOIN lama l ON l.id = p.lama_id;
$$;

-- Menghentikan import yang isinya tidak lengkap atau bentrok dengan nilai yang sudah terpakai.
CREATE OR REPLACE FUNCTION rbcost.periksa_import_budget(p_proyek_id uuid, p_items jsonb, p_total numeric)
RETURNS void
LANGUAGE plpgsql
STABLE
SET search_path = rbcost, pg_temp
AS $$
DECLARE
  v_total numeric;
  v_bentrok text;
  v_jumlah integer;
BEGIN
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) NOT BETWEEN 1 AND 5000 THEN
    RAISE EXCEPTION 'Budget harus berisi 1–5.000 item.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM rbcost.isi_import_budget(p_items) i
    WHERE rbcost.kelompok_budget(i.jenis_item) IS NULL
      OR char_length(i.nama_item) NOT BETWEEN 1 AND 500 OR char_length(i.lv3) NOT BETWEEN 1 AND 200 OR char_length(i.lv2) > 200
      OR (i.jenis_item IN ('material', 'subkon_qc') AND i.lv2 = '')
      OR i.qty IS NULL OR i.qty < 0 OR i.nilai_total IS NULL OR i.nilai_total < 0 OR i.nilai_total <> round(i.nilai_total, 2)
  ) THEN
    RAISE EXCEPTION 'Ada item budget yang tidak lengkap atau nilainya tidak valid. Tidak ada yang disimpan.';
  END IF;
  SELECT sum(i.nilai_total) INTO v_total FROM rbcost.isi_import_budget(p_items) i;
  IF v_total <= 0 OR v_total >= 1e15 OR p_total IS NULL OR v_total <> p_total THEN
    RAISE EXCEPTION 'Total budget tidak sama dengan pratinjau. Tidak ada yang disimpan.';
  END IF;

  SELECT count(*), string_agg(
    format('%s terpakai Rp %s, %s', concat_ws(' › ', nullif(b.lv2, ''), b.lv3), b.terpakai,
      CASE WHEN b.nilai_baru IS NULL THEN 'tidak ada di budget baru' ELSE format('budget barunya hanya Rp %s', b.nilai_baru) END),
    '; ' ORDER BY b.urutan) FILTER (WHERE b.urutan <= 5)
  INTO v_jumlah, v_bentrok
  FROM (
    SELECT x.*, x.nilai_aktual + x.nilai_komitmen AS terpakai,
      row_number() OVER (ORDER BY x.nilai_aktual + x.nilai_komitmen DESC, x.lv3) AS urutan
    FROM rbcost.banding_import_budget(p_proyek_id, p_items) x
    WHERE x.nilai_aktual + x.nilai_komitmen > coalesce(x.nilai_baru, 0)
  ) b;
  IF v_jumlah > 0 THEN
    RAISE EXCEPTION 'Budget baru ditolak karena tidak mencukupi yang sudah terpakai: %.%', v_bentrok,
      CASE WHEN v_jumlah > 5 THEN format(' Dan %s kategori lain.', v_jumlah - 5) ELSE '' END;
  END IF;
END;
$$;

-- Mengganti budget proyek. Dipanggil saat Admin mengimpor atau saat draft disetujui.
-- Pemanggil sudah memeriksa hak akses dan mengunci baris proyek.
CREATE OR REPLACE FUNCTION rbcost.terapkan_import_budget(p_proyek_id uuid, p_items jsonb, p_total numeric, p_sumber text, p_uid uuid)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = rbcost, pg_temp
AS $$
DECLARE
  v_lama jsonb;
  v_banding jsonb;
  v_hilang uuid[];
  v_kategori integer;
  v_item integer := jsonb_array_length(p_items);
BEGIN
  PERFORM 1 FROM rbcost.kategori_budget WHERE proyek_id = p_proyek_id ORDER BY id FOR UPDATE;
  PERFORM rbcost.periksa_import_budget(p_proyek_id, p_items, p_total);

  SELECT jsonb_agg(jsonb_build_object('jenis_item', jenis_item, 'subkelompok', subkelompok, 'nama', nama, 'nilai_budget', nilai_budget))
  INTO v_lama FROM rbcost.kategori_budget WHERE proyek_id = p_proyek_id;
  SELECT jsonb_agg(to_jsonb(b)), array_agg(b.kategori_id) FILTER (WHERE b.nilai_baru IS NULL), count(*) FILTER (WHERE b.nilai_baru IS NOT NULL)
  INTO v_banding, v_hilang, v_kategori FROM rbcost.banding_import_budget(p_proyek_id, p_items) b;

  UPDATE rbcost.kategori_budget k
  SET nilai_budget = coalesce(b.nilai_baru, 0), versi = k.versi + 1, diubah_pada = now()
  FROM jsonb_to_recordset(v_banding) AS b(kategori_id uuid, nilai_baru numeric)
  WHERE k.id = b.kategori_id AND k.nilai_budget <> coalesce(b.nilai_baru, 0);
  INSERT INTO rbcost.kategori_budget (proyek_id, kelompok, subkelompok, nama, jenis_item, nilai_budget)
  SELECT p_proyek_id, rbcost.kelompok_budget(b.jenis_item), b.lv2, b.lv3, b.jenis_item, b.nilai_baru
  FROM jsonb_to_recordset(v_banding) AS b(kategori_id uuid, jenis_item text, lv2 text, lv3 text, nilai_baru numeric)
  WHERE b.kategori_id IS NULL;

  DELETE FROM rbcost.budget_item bi USING rbcost.kategori_budget k WHERE k.id = bi.kategori_id AND k.proyek_id = p_proyek_id;
  INSERT INTO rbcost.budget_item (kategori_id, produk_id, nama_item, kelompok, qty, satuan, nilai_total)
  SELECT b.kategori_id, (SELECT p.id FROM rbcost.produk p WHERE p.mekari_item_id = i.mekari_item_id LIMIT 1),
    i.nama_item, i.kelompok, i.qty, i.satuan, i.nilai_total
  FROM rbcost.isi_import_budget(p_items) i
  JOIN rbcost.banding_import_budget(p_proyek_id, p_items) b
    ON b.jenis_item = i.jenis_item AND lower(b.kunci_lv2) = lower(i.lv2) AND lower(b.kunci_lv3) = lower(i.lv3)
  WHERE b.kategori_id IS NOT NULL;

  -- Kategori yang hilang dan tidak pernah dipakai dihapus; yang masih punya riwayat tetap ada dengan Rp 0.
  DELETE FROM rbcost.kategori_budget k
  WHERE k.id = ANY (v_hilang)
    AND NOT EXISTS (SELECT 1 FROM rbcost.pengajuan_item x WHERE x.kategori_id = k.id)
    AND NOT EXISTS (SELECT 1 FROM rbcost.pemesanan_item x WHERE x.kategori_id = k.id)
    AND NOT EXISTS (SELECT 1 FROM rbcost.transfer_budget x WHERE k.id IN (x.dari_kategori_id, x.ke_kategori_id))
    AND NOT EXISTS (SELECT 1 FROM rbcost.revisi_budget x WHERE k.id IN (x.kategori_id, x.ke_kategori_id));

  IF (SELECT count(*) FROM rbcost.budget_item bi JOIN rbcost.kategori_budget k ON k.id = bi.kategori_id WHERE k.proyek_id = p_proyek_id) <> v_item
     OR (SELECT sum(nilai_budget) FROM rbcost.kategori_budget WHERE proyek_id = p_proyek_id) <> p_total THEN
    RAISE EXCEPTION 'Hasil import tidak sama dengan pratinjau. Tidak ada yang disimpan.';
  END IF;
  PERFORM rbcost.catat_audit(p_proyek_id, 'budgeting', 'import_budget', 'proyek', p_proyek_id, p_uid,
    jsonb_build_object('sumber', left(trim(coalesce(p_sumber, '')), 200), 'total', p_total, 'kategori', v_kategori,
      'item', v_item, 'budget_sebelumnya', coalesce(v_lama, '[]'::jsonb)));
  RETURN jsonb_build_object('ok', true, 'total', p_total, 'kategori', v_kategori, 'item', v_item);
END;
$$;

-- Admin: langsung berlaku.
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
BEGIN
  IF v_uid IS NULL OR NOT coalesce(rbcost.is_admin(v_uid), false) THEN
    RAISE EXCEPTION 'Hanya Admin yang dapat mengimpor budget tanpa persetujuan.';
  END IF;
  PERFORM 1 FROM rbcost.proyek WHERE id = p_proyek_id AND aktif FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Proyek tidak ditemukan atau tidak aktif.'; END IF;
  IF EXISTS (SELECT 1 FROM rbcost.revisi_budget WHERE proyek_id = p_proyek_id AND status = 'menunggu') THEN
    RAISE EXCEPTION 'Masih ada usulan revisi atau draft import yang menunggu keputusan. Putuskan dulu sebelum mengimpor.';
  END IF;
  IF NOT coalesce(p_ganti, false) AND EXISTS (SELECT 1 FROM rbcost.kategori_budget WHERE proyek_id = p_proyek_id) THEN
    RAISE EXCEPTION 'Proyek ini sudah punya budget. Muat ulang, lalu setujui penggantiannya di pratinjau.';
  END IF;
  RETURN rbcost.terapkan_import_budget(p_proyek_id, p_items, p_total, p_sumber, v_uid);
END;
$$;

-- Pemohon: disimpan sebagai draft. Belum mengubah budget.
CREATE OR REPLACE FUNCTION public.rbcost_ajukan_import_budget(
  p_proyek_id uuid, p_items jsonb, p_total numeric, p_sumber text, p_alasan text, p_operation_id text DEFAULT NULL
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
  v_ada rbcost.revisi_budget%ROWTYPE;
  v_lama numeric(18,2);
  v_id uuid;
BEGIN
  IF v_uid IS NULL OR NOT rbcost.boleh_proyek(p_proyek_id, 'pemohon', v_uid) THEN
    RAISE EXCEPTION 'Hanya Pemohon proyek atau Admin yang dapat mengajukan import budget.';
  END IF;
  PERFORM 1 FROM rbcost.proyek WHERE id = p_proyek_id AND aktif FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Proyek tidak ditemukan atau tidak aktif.'; END IF;
  IF v_op IS NOT NULL THEN
    SELECT * INTO v_ada FROM rbcost.revisi_budget WHERE operation_id = v_op;
    IF FOUND THEN
      IF v_ada.proyek_id <> p_proyek_id OR v_ada.diajukan_oleh <> v_uid OR v_ada.jenis <> 'import' THEN
        RAISE EXCEPTION 'Usulan ini sudah dipakai untuk revisi lain. Muat ulang halaman.';
      END IF;
      RETURN jsonb_build_object('ok', true, 'id', v_ada.id, 'idempotent', true);
    END IF;
  END IF;
  IF char_length(v_alasan) NOT BETWEEN 3 AND 500 THEN RAISE EXCEPTION 'Alasan import wajib 3–500 karakter.'; END IF;
  IF EXISTS (SELECT 1 FROM rbcost.revisi_budget WHERE proyek_id = p_proyek_id AND status = 'menunggu') THEN
    RAISE EXCEPTION 'Masih ada usulan revisi atau draft import yang menunggu keputusan. Tunggu sampai diputuskan.';
  END IF;
  PERFORM rbcost.periksa_import_budget(p_proyek_id, p_items, p_total);
  SELECT coalesce(sum(nilai_budget), 0) INTO v_lama FROM rbcost.kategori_budget WHERE proyek_id = p_proyek_id;
  INSERT INTO rbcost.revisi_budget (proyek_id, jenis, isi_import, sumber, nilai_lama, nilai_baru, basis_versi_kategori, basis_total_proyek, alasan, diajukan_oleh, operation_id)
  VALUES (p_proyek_id, 'import', p_items, left(trim(coalesce(p_sumber, '')), 200), v_lama, p_total, 0, v_lama, v_alasan, v_uid, v_op)
  RETURNING id INTO v_id;
  PERFORM rbcost.catat_audit(p_proyek_id, 'budgeting', 'ajukan_import_budget', 'revisi_budget', v_id, v_uid,
    jsonb_build_object('sumber', left(trim(coalesce(p_sumber, '')), 200), 'nilai_lama', v_lama, 'nilai_baru', p_total, 'alasan', v_alasan));
  RETURN jsonb_build_object('ok', true, 'id', v_id, 'idempotent', false);
END;
$$;

-- Perbandingan budget lama dan baru: dari Excel yang sedang dibuka, atau dari draft yang menunggu.
CREATE OR REPLACE FUNCTION public.rbcost_pratinjau_import_budget(
  p_proyek_id uuid, p_items jsonb DEFAULT NULL, p_revisi_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = rbcost, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_items jsonb := p_items;
BEGIN
  IF v_uid IS NULL OR NOT rbcost.boleh_proyek(p_proyek_id, CASE WHEN p_revisi_id IS NULL THEN 'pemohon' END, v_uid) THEN
    RAISE EXCEPTION 'Anda tidak punya akses ke pratinjau budget ini.';
  END IF;
  IF p_revisi_id IS NOT NULL THEN
    SELECT isi_import INTO v_items FROM rbcost.revisi_budget
    WHERE id = p_revisi_id AND proyek_id = p_proyek_id AND jenis = 'import' AND status = 'menunggu';
    IF NOT FOUND THEN RAISE EXCEPTION 'Draft import tidak ditemukan atau sudah diputuskan. Muat ulang halaman.'; END IF;
  END IF;
  IF jsonb_typeof(v_items) IS DISTINCT FROM 'array' OR jsonb_array_length(v_items) NOT BETWEEN 1 AND 5000 THEN
    RAISE EXCEPTION 'Budget harus berisi 1–5.000 item.';
  END IF;
  RETURN jsonb_build_object(
    'kategori', (SELECT coalesce(jsonb_agg(to_jsonb(b) ORDER BY b.jenis_item, b.lv2, b.lv3), '[]'::jsonb) FROM rbcost.banding_import_budget(p_proyek_id, v_items) b),
    'item', CASE WHEN p_revisi_id IS NULL THEN '[]'::jsonb ELSE (SELECT coalesce(jsonb_agg(to_jsonb(i)), '[]'::jsonb) FROM rbcost.isi_import_budget(v_items) i) END
  );
END;
$$;

-- Sama seperti sebelumnya, ditambah kunci selama ada draft import yang menunggu.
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
  IF EXISTS (SELECT 1 FROM rbcost.revisi_budget WHERE proyek_id = p_proyek_id AND jenis = 'import' AND status = 'menunggu') THEN
    RAISE EXCEPTION 'Masih ada draft import budget yang menunggu keputusan. Revisi lain bisa diajukan setelah draft itu diputuskan.';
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

-- Sama seperti sebelumnya, ditambah jenis 'import'.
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
    IF v_r.jenis = 'import' THEN
      PERFORM rbcost.terapkan_import_budget(v_r.proyek_id, v_r.isi_import, v_r.nilai_baru, v_r.sumber, v_uid);
    ELSIF v_r.jenis = 'baru' THEN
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

-- Sama seperti sebelumnya, ditambah nama file sumber.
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
        'nilai_lama', r.nilai_lama, 'nilai_baru', r.nilai_baru, 'jumlah', r.jumlah, 'kategori_baru', r.kategori_baru, 'sumber', r.sumber,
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

REVOKE ALL ON FUNCTION rbcost.isi_import_budget(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION rbcost.banding_import_budget(uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION rbcost.periksa_import_budget(uuid, jsonb, numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION rbcost.terapkan_import_budget(uuid, jsonb, numeric, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rbcost_import_budget(uuid, jsonb, numeric, text, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rbcost_ajukan_import_budget(uuid, jsonb, numeric, text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rbcost_pratinjau_import_budget(uuid, jsonb, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rbcost_ajukan_revisi_budget(uuid, text, text, numeric, uuid, uuid, jsonb, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rbcost_putuskan_revisi_budget(uuid, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rbcost_daftar_revisi_budget(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rbcost_import_budget(uuid, jsonb, numeric, text, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rbcost_ajukan_import_budget(uuid, jsonb, numeric, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rbcost_pratinjau_import_budget(uuid, jsonb, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rbcost_ajukan_revisi_budget(uuid, text, text, numeric, uuid, uuid, jsonb, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rbcost_putuskan_revisi_budget(uuid, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rbcost_daftar_revisi_budget(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
