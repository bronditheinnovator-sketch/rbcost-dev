-- =============================================================================
-- RBCost v2 · Langkah A2: RPC Sesi, Proyek, Akses, & Budget Awal (`public.rbcost_*`)
-- Jalankan setelah `001_init_core_tables.sql` dan `002_security_and_helpers.sql`.
-- Semua fungsi memakai `SECURITY DEFINER` agar tabel di schema `rbcost` tetap tertutup.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. BOOTSTRAP ADMIN PERTAMA (hanya dijalankan manual di SQL Editor oleh pemilik)
--    Mendaftarkan user yang sudah ada di Authentication -> Users sebagai Admin.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION rbcost.daftarkan_admin_awal(
  p_email text,
  p_nama  text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = rbcost, auth, pg_temp
AS $$
DECLARE
  v_user_id uuid;
  v_email   text := lower(trim(p_email));
BEGIN
  IF coalesce(v_email, '') = '' THEN
    RAISE EXCEPTION 'Email wajib diisi.';
  END IF;

  SELECT id INTO v_user_id
  FROM auth.users
  WHERE lower(email) = v_email
  LIMIT 1;

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Email % belum ada di Authentication -> Users. Buat user dulu di menu Authentication.', v_email;
  END IF;

  INSERT INTO rbcost.pengguna (user_id, email, nama, is_admin, aktif)
  VALUES (v_user_id, v_email, coalesce(nullif(trim(p_nama), ''), split_part(v_email, '@', 1)), true, true)
  ON CONFLICT (user_id) DO UPDATE
  SET email = EXCLUDED.email,
      nama = coalesce(nullif(trim(p_nama), ''), rbcost.pengguna.nama),
      is_admin = true,
      aktif = true;

  PERFORM rbcost.catat_audit(
    NULL, 'akun', 'bootstrap_admin', 'pengguna', v_user_id, v_user_id,
    jsonb_build_object('email', v_email)
  );

  RETURN v_user_id;
END;
$$;

REVOKE ALL ON FUNCTION rbcost.daftarkan_admin_awal(text, text) FROM PUBLIC, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 2. RPC SESI: profil user login + daftar proyek yang boleh diakses
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rbcost_sesi()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = rbcost, pg_temp
AS $$
DECLARE
  v_uid  uuid := auth.uid();
  v_user rbcost.pengguna%ROWTYPE;
  v_projects jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Belum login.';
  END IF;

  SELECT * INTO v_user
  FROM rbcost.pengguna
  WHERE user_id = v_uid AND aktif = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Akun Anda belum terdaftar atau nonaktif. Hubungi Admin.';
  END IF;

  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'id', p.id,
      'kode', p.kode,
      'nama', p.nama,
      'peran', CASE
        WHEN v_user.is_admin THEN jsonb_build_array('admin')
        ELSE (
          SELECT coalesce(jsonb_agg(ap.peran ORDER BY ap.peran), '[]'::jsonb)
          FROM rbcost.akses_proyek ap
          WHERE ap.proyek_id = p.id AND ap.user_id = v_uid AND ap.aktif = true
        )
      END
    ) ORDER BY p.kode
  ), '[]'::jsonb)
  INTO v_projects
  FROM rbcost.proyek p
  WHERE p.aktif = true
    AND (
      v_user.is_admin
      OR EXISTS (
        SELECT 1 FROM rbcost.akses_proyek ap
        WHERE ap.proyek_id = p.id AND ap.user_id = v_uid AND ap.aktif = true
      )
    );

  RETURN jsonb_build_object(
    'user_id', v_user.user_id,
    'email', v_user.email,
    'nama', v_user.nama,
    'is_admin', v_user.is_admin,
    'proyek', v_projects
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rbcost_sesi() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rbcost_sesi() TO authenticated;

-- -----------------------------------------------------------------------------
-- 3. RPC ADMIN: Buat / Edit Proyek
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rbcost_simpan_proyek(
  p_kode text,
  p_nama text,
  p_id   uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = rbcost, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_id  uuid;
  v_kode text := trim(coalesce(p_kode, ''));
  v_nama text := trim(coalesce(p_nama, ''));
BEGIN
  IF NOT rbcost.is_admin(v_uid) THEN
    RAISE EXCEPTION 'Hanya Admin yang boleh mengelola proyek.';
  END IF;
  IF v_kode = '' OR v_nama = '' THEN
    RAISE EXCEPTION 'Kode dan nama proyek wajib diisi.';
  END IF;

  IF p_id IS NULL THEN
    INSERT INTO rbcost.proyek (kode, nama)
    VALUES (v_kode, v_nama)
    RETURNING id INTO v_id;

    PERFORM rbcost.catat_audit(v_id, 'proyek', 'buat_proyek', 'proyek', v_id, v_uid,
      jsonb_build_object('kode', v_kode, 'nama', v_nama));
  ELSE
    UPDATE rbcost.proyek
    SET kode = v_kode, nama = v_nama
    WHERE id = p_id
    RETURNING id INTO v_id;

    IF v_id IS NULL THEN
      RAISE EXCEPTION 'Proyek tidak ditemukan.';
    END IF;

    PERFORM rbcost.catat_audit(v_id, 'proyek', 'ubah_proyek', 'proyek', v_id, v_uid,
      jsonb_build_object('kode', v_kode, 'nama', v_nama));
  END IF;

  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.rbcost_simpan_proyek(text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rbcost_simpan_proyek(text, text, uuid) TO authenticated;

-- -----------------------------------------------------------------------------
-- 4. RPC ADMIN: Tambah / Ubah Akses Pengguna ke Proyek
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rbcost_simpan_akses_proyek(
  p_proyek_id uuid,
  p_email     text,
  p_nama      text,
  p_peran     text,
  p_aktif     boolean DEFAULT true
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = rbcost, auth, pg_temp
AS $$
DECLARE
  v_uid       uuid := auth.uid();
  v_target_id uuid;
  v_akses_id  uuid;
  v_email     text := lower(trim(coalesce(p_email, '')));
BEGIN
  IF NOT rbcost.is_admin(v_uid) THEN
    RAISE EXCEPTION 'Hanya Admin yang boleh mengatur akses proyek.';
  END IF;
  IF p_peran NOT IN ('pemohon', 'approver', 'qc') THEN
    RAISE EXCEPTION 'Peran tidak valid: %. Pilih pemohon, approver, atau qc.', p_peran;
  END IF;

  SELECT id INTO v_target_id FROM auth.users WHERE lower(email) = v_email LIMIT 1;
  IF v_target_id IS NULL THEN
    RAISE EXCEPTION 'User % belum terdaftar di Authentication Supabase.', v_email;
  END IF;

  INSERT INTO rbcost.pengguna (user_id, email, nama, is_admin, aktif)
  VALUES (v_target_id, v_email, coalesce(nullif(trim(p_nama), ''), split_part(v_email, '@', 1)), false, true)
  ON CONFLICT (user_id) DO UPDATE
  SET nama = coalesce(nullif(trim(p_nama), ''), rbcost.pengguna.nama);

  INSERT INTO rbcost.akses_proyek (proyek_id, user_id, peran, aktif)
  VALUES (p_proyek_id, v_target_id, p_peran, coalesce(p_aktif, true))
  ON CONFLICT (proyek_id, user_id, peran) DO UPDATE
  SET aktif = EXCLUDED.aktif
  RETURNING id INTO v_akses_id;

  PERFORM rbcost.catat_audit(
    p_proyek_id, 'akun', 'simpan_akses', 'akses_proyek', v_akses_id, v_uid,
    jsonb_build_object('email', v_email, 'peran', p_peran, 'aktif', coalesce(p_aktif, true))
  );

  RETURN v_akses_id;
END;
$$;

REVOKE ALL ON FUNCTION public.rbcost_simpan_akses_proyek(uuid, text, text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rbcost_simpan_akses_proyek(uuid, text, text, text, boolean) TO authenticated;

-- -----------------------------------------------------------------------------
-- 5. RPC BUDGET: Daftar Kategori Budget Proyek
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rbcost_daftar_budget(p_proyek_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = rbcost, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF NOT rbcost.boleh_proyek(p_proyek_id, NULL, v_uid) THEN
    RAISE EXCEPTION 'Anda tidak punya akses ke proyek ini.';
  END IF;

  RETURN coalesce((
    SELECT jsonb_agg(
      jsonb_build_object(
        'id', k.id,
        'kelompok', k.kelompok,
        'subkelompok', k.subkelompok,
        'nama', k.nama,
        'kode_akun', k.kode_akun,
        'jenis_item', k.jenis_item,
        'nilai_budget', k.nilai_budget,
        'nilai_komitmen', k.nilai_komitmen,
        'nilai_aktual', k.nilai_aktual,
        'sisa', k.nilai_budget - k.nilai_aktual - k.nilai_komitmen,
        'versi', k.versi
      ) ORDER BY k.kelompok, k.subkelompok, k.nama
    )
    FROM rbcost.kategori_budget k
    WHERE k.proyek_id = p_proyek_id
  ), '[]'::jsonb);
END;
$$;

REVOKE ALL ON FUNCTION public.rbcost_daftar_budget(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rbcost_daftar_budget(uuid) TO authenticated;

-- -----------------------------------------------------------------------------
-- 6. RPC BUDGET: Transfer Seimbang Antar Kategori (Atomik & Idempoten)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rbcost_transfer_budget(
  p_proyek_id        uuid,
  p_dari_kategori_id uuid,
  p_ke_kategori_id   uuid,
  p_jumlah           numeric(18,2),
  p_alasan           text,
  p_operation_id     text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = rbcost, pg_temp
AS $$
DECLARE
  v_uid        uuid := auth.uid();
  v_existing   rbcost.transfer_budget%ROWTYPE;
  v_from       rbcost.kategori_budget%ROWTYPE;
  v_to         rbcost.kategori_budget%ROWTYPE;
  v_sisa       numeric(18,2);
  v_transfer_id uuid;
  v_operation_id text := nullif(trim(coalesce(p_operation_id, '')), '');
BEGIN
  IF NOT (
    rbcost.boleh_proyek(p_proyek_id, 'pemohon', v_uid)
    OR rbcost.boleh_proyek(p_proyek_id, 'approver', v_uid)
  ) THEN
    RAISE EXCEPTION 'Anda tidak berhak melakukan transfer budget di proyek ini.';
  END IF;

  IF p_dari_kategori_id = p_ke_kategori_id THEN
    RAISE EXCEPTION 'Kategori sumber dan tujuan harus berbeda.';
  END IF;
  IF coalesce(p_jumlah, 0) <= 0 THEN
    RAISE EXCEPTION 'Jumlah transfer harus lebih dari 0.';
  END IF;
  IF char_length(trim(coalesce(p_alasan, ''))) < 3 THEN
    RAISE EXCEPTION 'Alasan transfer minimal 3 karakter.';
  END IF;

  -- Serialisasi berdasarkan idempotency key agar retry paralel tidak menggandakan transfer.
  -- Key yang sama hanya boleh dipakai ulang untuk aktor, proyek, dan payload yang sama.
  IF v_operation_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(v_operation_id, 0));

    SELECT * INTO v_existing
    FROM rbcost.transfer_budget
    WHERE operation_id = v_operation_id;

    IF FOUND THEN
      IF v_existing.proyek_id IS DISTINCT FROM p_proyek_id
        OR v_existing.dibuat_oleh IS DISTINCT FROM v_uid
        OR v_existing.dari_kategori_id IS DISTINCT FROM p_dari_kategori_id
        OR v_existing.ke_kategori_id IS DISTINCT FROM p_ke_kategori_id
        OR v_existing.jumlah IS DISTINCT FROM p_jumlah
        OR v_existing.alasan IS DISTINCT FROM trim(p_alasan)
      THEN
        RAISE EXCEPTION 'Idempotency key sudah digunakan untuk operasi transfer yang berbeda.';
      END IF;

      RETURN jsonb_build_object('ok', true, 'id', v_existing.id, 'idempotent', true);
    END IF;
  END IF;

  -- Kunci baris secara berurutan (mencegah deadlock)
  IF p_dari_kategori_id < p_ke_kategori_id THEN
    SELECT * INTO v_from FROM rbcost.kategori_budget WHERE id = p_dari_kategori_id AND proyek_id = p_proyek_id FOR UPDATE;
    SELECT * INTO v_to   FROM rbcost.kategori_budget WHERE id = p_ke_kategori_id   AND proyek_id = p_proyek_id FOR UPDATE;
  ELSE
    SELECT * INTO v_to   FROM rbcost.kategori_budget WHERE id = p_ke_kategori_id   AND proyek_id = p_proyek_id FOR UPDATE;
    SELECT * INTO v_from FROM rbcost.kategori_budget WHERE id = p_dari_kategori_id AND proyek_id = p_proyek_id FOR UPDATE;
  END IF;

  IF v_from.id IS NULL OR v_to.id IS NULL THEN
    RAISE EXCEPTION 'Kategori sumber atau tujuan tidak ditemukan di proyek ini.';
  END IF;

  v_sisa := v_from.nilai_budget - v_from.nilai_aktual - v_from.nilai_komitmen;
  IF p_jumlah > greatest(0, v_sisa) THEN
    RAISE EXCEPTION 'Transfer melebihi sisa kategori sumber (maksimal %).', greatest(0, v_sisa);
  END IF;

  UPDATE rbcost.kategori_budget
  SET nilai_budget = nilai_budget - p_jumlah, versi = versi + 1, diubah_pada = now()
  WHERE id = v_from.id;

  UPDATE rbcost.kategori_budget
  SET nilai_budget = nilai_budget + p_jumlah, versi = versi + 1, diubah_pada = now()
  WHERE id = v_to.id;

  INSERT INTO rbcost.transfer_budget (proyek_id, dari_kategori_id, ke_kategori_id, jumlah, alasan, dibuat_oleh, operation_id)
  VALUES (p_proyek_id, p_dari_kategori_id, p_ke_kategori_id, p_jumlah, trim(p_alasan), v_uid, v_operation_id)
  RETURNING id INTO v_transfer_id;

  PERFORM rbcost.catat_audit(
    p_proyek_id, 'budgeting', 'transfer_budget', 'transfer_budget', v_transfer_id, v_uid,
    jsonb_build_object('dari', v_from.nama, 'ke', v_to.nama, 'jumlah', p_jumlah, 'alasan', trim(p_alasan))
  );

  RETURN jsonb_build_object('ok', true, 'id', v_transfer_id, 'idempotent', false);
END;
$$;

REVOKE ALL ON FUNCTION public.rbcost_transfer_budget(uuid, uuid, uuid, numeric, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rbcost_transfer_budget(uuid, uuid, uuid, numeric, text, text) TO authenticated;
