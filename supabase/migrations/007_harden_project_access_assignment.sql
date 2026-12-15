-- RBCost · Migration 007: harden project access assignment and reactivate granted accounts.
-- An active project membership requires an active RBCost user account.

CREATE OR REPLACE FUNCTION public.rbcost_simpan_akses_proyek(
  p_proyek_id uuid,
  p_email text,
  p_nama text,
  p_peran text,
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
  v_email text := lower(trim(coalesce(p_email, '')));
  v_membership_active boolean := coalesce(p_aktif, true);
BEGIN
  IF v_uid IS NULL OR NOT rbcost.is_admin(v_uid) THEN
    RAISE EXCEPTION 'Hanya Admin yang boleh mengatur akses proyek.';
  END IF;

  IF p_proyek_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM rbcost.proyek
    WHERE id = p_proyek_id AND aktif = true
  ) THEN
    RAISE EXCEPTION 'Proyek tidak ditemukan atau sudah nonaktif.';
  END IF;

  IF v_email = '' THEN
    RAISE EXCEPTION 'Email pengguna wajib diisi.';
  END IF;

  IF p_peran IS NULL OR p_peran NOT IN ('pemohon', 'approver', 'qc') THEN
    RAISE EXCEPTION 'Peran tidak valid: %. Pilih pemohon, approver, atau qc.', p_peran;
  END IF;

  SELECT id INTO v_target_id
  FROM auth.users
  WHERE lower(email) = v_email
  LIMIT 1;

  IF v_target_id IS NULL THEN
    RAISE EXCEPTION 'User % belum terdaftar di Authentication Supabase.', v_email;
  END IF;

  INSERT INTO rbcost.pengguna (user_id, email, nama, is_admin, aktif)
  VALUES (
    v_target_id,
    v_email,
    coalesce(nullif(trim(p_nama), ''), split_part(v_email, '@', 1)),
    false,
    v_membership_active
  )
  ON CONFLICT (user_id) DO UPDATE
  SET email = EXCLUDED.email,
      nama = coalesce(nullif(trim(p_nama), ''), rbcost.pengguna.nama),
      aktif = CASE
        WHEN v_membership_active THEN true
        ELSE rbcost.pengguna.aktif
      END;

  INSERT INTO rbcost.akses_proyek (proyek_id, user_id, peran, aktif)
  VALUES (p_proyek_id, v_target_id, p_peran, v_membership_active)
  ON CONFLICT (proyek_id, user_id, peran) DO UPDATE
  SET aktif = EXCLUDED.aktif
  RETURNING id INTO v_akses_id;

  PERFORM rbcost.catat_audit(
    p_proyek_id,
    'akun',
    'simpan_akses',
    'akses_proyek',
    v_akses_id,
    v_uid,
    jsonb_build_object(
      'email', v_email,
      'peran', p_peran,
      'aktif', v_membership_active
    )
  );

  RETURN v_akses_id;
END;
$$;

REVOKE ALL ON FUNCTION public.rbcost_simpan_akses_proyek(uuid, text, text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rbcost_simpan_akses_proyek(uuid, text, text, text, boolean) TO authenticated;
