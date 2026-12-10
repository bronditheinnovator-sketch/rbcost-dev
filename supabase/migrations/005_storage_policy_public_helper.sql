-- =============================================================================
-- RBCost v2 · Milestone 1: Storage policy helper bridge
--
-- The internal schema `rbcost` is intentionally not exposed to PostgREST and
-- authenticated/anon do not receive USAGE on it. Storage RLS policies therefore
-- must not invoke rbcost.* helpers directly as the client role.
--
-- This migration exposes narrowly scoped SECURITY DEFINER predicates in public.
-- They return only an authorization boolean for the current auth.uid().
-- =============================================================================

CREATE OR REPLACE FUNCTION public.rbcost_storage_can_access_project(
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

-- Do not allow anonymous callers or PUBLIC to invoke the helper.
REVOKE ALL ON FUNCTION public.rbcost_storage_can_access_project(uuid, boolean)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rbcost_storage_can_access_project(uuid, boolean)
  TO authenticated;

-- Replace policies created by 003 so they call the public wrapper.
-- The internal rbcost schema remains private.
DROP POLICY IF EXISTS "rbcost_bukti_select" ON storage.objects;
CREATE POLICY "rbcost_bukti_select"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'rbcost-bukti'
    AND name ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/'
    AND public.rbcost_storage_can_access_project(split_part(name, '/', 1)::uuid, false)
  );

DROP POLICY IF EXISTS "rbcost_bukti_insert" ON storage.objects;
CREATE POLICY "rbcost_bukti_insert"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'rbcost-bukti'
    AND name ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/'
    AND public.rbcost_storage_can_access_project(split_part(name, '/', 1)::uuid, false)
  );

DROP POLICY IF EXISTS "rbcost_bukti_delete" ON storage.objects;
CREATE POLICY "rbcost_bukti_delete"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'rbcost-bukti'
    AND name ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/'
    AND (
      public.rbcost_storage_can_access_project(split_part(name, '/', 1)::uuid, true)
      OR (
        owner = auth.uid()
        AND public.rbcost_storage_can_access_project(split_part(name, '/', 1)::uuid, false)
      )
    )
  );
