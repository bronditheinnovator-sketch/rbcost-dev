-- RBCost · Project access listing RPC
-- Adds an admin-only read endpoint for project membership management.

CREATE OR REPLACE FUNCTION public.rbcost_daftar_akses_proyek(
  p_proyek_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = rbcost, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL OR NOT rbcost.is_admin(v_uid) THEN
    RAISE EXCEPTION 'Hanya Admin yang boleh melihat daftar akses proyek.';
  END IF;

  IF p_proyek_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM rbcost.proyek WHERE id = p_proyek_id
  ) THEN
    RAISE EXCEPTION 'Proyek tidak ditemukan.';
  END IF;

  RETURN coalesce((
    SELECT jsonb_agg(
      jsonb_build_object(
        'akses_id', ap.id,
        'user_id', u.user_id,
        'email', u.email,
        'nama', u.nama,
        'peran', ap.peran,
        'aktif', ap.aktif
      )
      ORDER BY u.nama, u.email, ap.peran
    )
    FROM rbcost.akses_proyek ap
    JOIN rbcost.pengguna u ON u.user_id = ap.user_id
    WHERE ap.proyek_id = p_proyek_id
  ), '[]'::jsonb);
END;
$$;

REVOKE ALL ON FUNCTION public.rbcost_daftar_akses_proyek(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rbcost_daftar_akses_proyek(uuid) TO authenticated;
