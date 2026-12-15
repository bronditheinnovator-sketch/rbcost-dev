-- RBCost · Migration 011: pending access RPCs and verified first-login linking.

CREATE OR REPLACE FUNCTION public.rbcost_simpan_akses_proyek(
  p_proyek_id uuid, p_email text, p_nama text, p_peran text,
  p_aktif boolean DEFAULT true
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = rbcost, auth, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_target_id uuid;
  v_akses_id uuid;
  v_pending_id uuid;
  v_email text := lower(trim(coalesce(p_email, '')));
  v_name text := coalesce(nullif(trim(p_nama), ''), split_part(lower(trim(coalesce(p_email, ''))), '@', 1));
  v_active boolean := coalesce(p_aktif, true);
  v_verified boolean := false;
BEGIN
  IF v_uid IS NULL OR NOT rbcost.is_admin(v_uid) THEN
    RAISE EXCEPTION 'Hanya Admin yang boleh mengatur akses proyek.';
  END IF;
  IF p_proyek_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM rbcost.proyek WHERE id = p_proyek_id AND aktif = true
  ) THEN
    RAISE EXCEPTION 'Proyek tidak ditemukan atau sudah nonaktif.';
  END IF;
  IF v_email = '' OR v_email !~* '^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$' THEN
    RAISE EXCEPTION 'Format email pengguna tidak valid.';
  END IF;
  IF p_peran IS NULL OR p_peran NOT IN ('pemohon', 'approver', 'qc') THEN
    RAISE EXCEPTION 'Peran tidak valid: %. Pilih pemohon, approver, atau qc.', p_peran;
  END IF;

  SELECT id, email_confirmed_at IS NOT NULL
    INTO v_target_id, v_verified
  FROM auth.users WHERE lower(email) = v_email LIMIT 1;

  IF v_target_id IS NOT NULL AND v_verified THEN
    INSERT INTO rbcost.pengguna (user_id, email, nama, is_admin, aktif)
    VALUES (v_target_id, v_email, v_name, false, v_active)
    ON CONFLICT (user_id) DO UPDATE
    SET email = EXCLUDED.email,
        nama = coalesce(nullif(trim(p_nama), ''), rbcost.pengguna.nama),
        aktif = CASE WHEN v_active THEN true ELSE rbcost.pengguna.aktif END;

    INSERT INTO rbcost.akses_proyek (proyek_id, user_id, peran, aktif)
    VALUES (p_proyek_id, v_target_id, p_peran, v_active)
    ON CONFLICT (proyek_id, user_id, peran) DO UPDATE
    SET aktif = EXCLUDED.aktif
    RETURNING id INTO v_akses_id;

    DELETE FROM rbcost.akses_proyek_pending
    WHERE proyek_id = p_proyek_id AND email = v_email AND peran = p_peran;
  ELSE
    INSERT INTO rbcost.akses_proyek_pending
      (proyek_id, email, nama, peran, aktif, dibuat_oleh)
    VALUES (p_proyek_id, v_email, v_name, p_peran, v_active, v_uid)
    ON CONFLICT (proyek_id, email, peran) DO UPDATE
    SET nama = EXCLUDED.nama, aktif = EXCLUDED.aktif,
        dibuat_oleh = EXCLUDED.dibuat_oleh
    RETURNING id INTO v_pending_id;
    v_akses_id := v_pending_id;
  END IF;

  PERFORM rbcost.catat_audit(
    p_proyek_id, 'akun', 'simpan_akses', 'akses_proyek',
    v_akses_id, v_uid,
    jsonb_build_object('email', v_email, 'peran', p_peran, 'aktif', v_active,
      'status', CASE WHEN v_target_id IS NOT NULL AND v_verified THEN 'terhubung' ELSE 'menunggu_login' END)
  );
  RETURN v_akses_id;
END;
$$;

REVOKE ALL ON FUNCTION public.rbcost_simpan_akses_proyek(uuid, text, text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rbcost_simpan_akses_proyek(uuid, text, text, text, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.rbcost_daftar_akses_proyek(p_proyek_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = rbcost, pg_temp
AS $$
DECLARE v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL OR NOT rbcost.is_admin(v_uid) THEN
    RAISE EXCEPTION 'Hanya Admin yang boleh melihat daftar akses proyek.';
  END IF;
  IF p_proyek_id IS NULL OR NOT EXISTS (SELECT 1 FROM rbcost.proyek WHERE id = p_proyek_id) THEN
    RAISE EXCEPTION 'Proyek tidak ditemukan.';
  END IF;
  RETURN coalesce((
    SELECT jsonb_agg(row_data ORDER BY nama, email, peran)
    FROM (
      SELECT jsonb_build_object('akses_id', ap.id, 'user_id', u.user_id,
        'email', u.email, 'nama', u.nama, 'peran', ap.peran,
        'aktif', ap.aktif, 'status', 'Terhubung') AS row_data,
        u.nama AS nama, u.email AS email, ap.peran AS peran
      FROM rbcost.akses_proyek ap
      JOIN rbcost.pengguna u ON u.user_id = ap.user_id
      WHERE ap.proyek_id = p_proyek_id
      UNION ALL
      SELECT jsonb_build_object('akses_id', pending.id, 'user_id', NULL,
        'email', pending.email, 'nama', pending.nama, 'peran', pending.peran,
        'aktif', pending.aktif, 'status', 'Menunggu login pertama') AS row_data,
        pending.nama AS nama, pending.email AS email, pending.peran AS peran
      FROM rbcost.akses_proyek_pending pending
      WHERE pending.proyek_id = p_proyek_id
    ) rows
  ), '[]'::jsonb);
END;
$$;
REVOKE ALL ON FUNCTION public.rbcost_daftar_akses_proyek(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rbcost_daftar_akses_proyek(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.rbcost_sesi()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = rbcost, auth, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_user rbcost.pengguna%ROWTYPE;
  v_projects jsonb;
  v_email text;
  v_pending record;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Belum login.'; END IF;

  SELECT lower(email) INTO v_email
  FROM auth.users WHERE id = v_uid AND email_confirmed_at IS NOT NULL;

  IF v_email IS NOT NULL THEN
    FOR v_pending IN
      SELECT * FROM rbcost.akses_proyek_pending
      WHERE email = v_email AND aktif = true
      ORDER BY dibuat_pada FOR UPDATE
    LOOP
      INSERT INTO rbcost.pengguna (user_id, email, nama, is_admin, aktif)
      VALUES (v_uid, v_email,
        coalesce(nullif(trim(v_pending.nama), ''), split_part(v_email, '@', 1)),
        false, true)
      ON CONFLICT (user_id) DO UPDATE
      SET email = EXCLUDED.email,
          nama = coalesce(nullif(trim(v_pending.nama), ''), rbcost.pengguna.nama),
          aktif = true;

      INSERT INTO rbcost.akses_proyek (proyek_id, user_id, peran, aktif)
      VALUES (v_pending.proyek_id, v_uid, v_pending.peran, true)
      ON CONFLICT (proyek_id, user_id, peran) DO UPDATE SET aktif = true;

      DELETE FROM rbcost.akses_proyek_pending WHERE id = v_pending.id;
    END LOOP;
  END IF;

  SELECT * INTO v_user FROM rbcost.pengguna
  WHERE user_id = v_uid AND aktif = true;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Akun Anda belum terdaftar atau nonaktif. Hubungi Admin.';
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id, 'kode', p.kode, 'nama', p.nama,
    'peran', CASE WHEN v_user.is_admin THEN jsonb_build_array('admin')
      ELSE (SELECT coalesce(jsonb_agg(ap.peran ORDER BY ap.peran), '[]'::jsonb)
        FROM rbcost.akses_proyek ap
        WHERE ap.proyek_id = p.id AND ap.user_id = v_uid AND ap.aktif = true)
    END
  ) ORDER BY p.kode), '[]'::jsonb)
  INTO v_projects
  FROM rbcost.proyek p
  WHERE p.aktif = true AND (
    v_user.is_admin OR EXISTS (
      SELECT 1 FROM rbcost.akses_proyek ap
      WHERE ap.proyek_id = p.id AND ap.user_id = v_uid AND ap.aktif = true
    )
  );

  RETURN jsonb_build_object('user_id', v_user.user_id, 'email', v_user.email,
    'nama', v_user.nama, 'is_admin', v_user.is_admin, 'proyek', v_projects);
END;
$$;
REVOKE ALL ON FUNCTION public.rbcost_sesi() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rbcost_sesi() TO authenticated;
