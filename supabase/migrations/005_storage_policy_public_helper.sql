-- =============================================================================
-- RBCost v2 · Milestone 1: private Storage policy helper
--
-- The internal schema `rbcost` is not exposed to PostgREST and client roles do
-- not have USAGE on it. Storage policies use a narrowly scoped helper in a
-- separate, non-exposed schema so the policy does not need client access to
-- internal application functions.
-- =============================================================================

CREATE SCHEMA IF NOT EXISTS storage_private;
REVOKE ALL ON SCHEMA storage_private FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA storage_private TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA storage_private
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION storage_private.rbcost_storage_can_access_project(
  p_proyek_id uuid,
  p_admin_only boolean DEFAULT false
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, rbcost, auth, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL OR p_proyek_id IS NULL THEN
    RETURN false;
  END IF;

  IF p_admin_only THEN
    RETURN rbcost.is_admin(v_uid);
  END IF;

  RETURN rbcost.boleh_proyek(p_proyek_id, NULL, v_uid);
END;
$$;

-- A SECURITY DEFINER function must never retain PostgreSQL's default PUBLIC
-- EXECUTE grant. Only authenticated Storage policy evaluation may call it.
REVOKE ALL ON FUNCTION storage_private.rbcost_storage_can_access_project(uuid, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION storage_private.rbcost_storage_can_access_project(uuid, boolean)
  TO authenticated;

-- Internal helpers are callable only by their owner / approved definer code.
-- Trigger execution does not require client EXECUTE grants.
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA rbcost FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA rbcost
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;

-- Resolve the Supabase linter warning on the immutable audit trigger function.
CREATE OR REPLACE FUNCTION rbcost.tolak_ubah_audit()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  RAISE EXCEPTION 'Audit log tidak boleh diubah atau dihapus.';
END;
$$;

-- Replace the initial policies from migration 003 with the private helper.
DROP POLICY IF EXISTS "rbcost_bukti_select" ON storage.objects;
CREATE POLICY "rbcost_bukti_select"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'rbcost-bukti'
    AND name ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/'
    AND storage_private.rbcost_storage_can_access_project(split_part(name, '/', 1)::uuid, false)
  );

DROP POLICY IF EXISTS "rbcost_bukti_insert" ON storage.objects;
CREATE POLICY "rbcost_bukti_insert"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'rbcost-bukti'
    AND name ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/'
    AND storage_private.rbcost_storage_can_access_project(split_part(name, '/', 1)::uuid, false)
  );

DROP POLICY IF EXISTS "rbcost_bukti_delete" ON storage.objects;
CREATE POLICY "rbcost_bukti_delete"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'rbcost-bukti'
    AND name ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/'
    AND (
      storage_private.rbcost_storage_can_access_project(split_part(name, '/', 1)::uuid, true)
      OR (
        owner_id = auth.uid()::text
        AND storage_private.rbcost_storage_can_access_project(split_part(name, '/', 1)::uuid, false)
      )
    )
  );
