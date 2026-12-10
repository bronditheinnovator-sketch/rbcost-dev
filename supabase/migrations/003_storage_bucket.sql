-- =============================================================================
-- RBCost v2 · Langkah A1: Storage Bucket Privat (`rbcost-bukti`)
-- Menyimpan 3 bukti pemesanan (JPG/PNG/WebP/PDF) & foto penerimaan QC.
-- Pola path file wajib: <proyek_id>/<modul>/<entitas_id>/<nama_file>
-- =============================================================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'rbcost-bukti',
  'rbcost-bukti',
  false, -- privat: akses hanya lewat signed URL & policy proyek
  10485760, -- maksimal 10 MB per file
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
)
ON CONFLICT (id) DO UPDATE
SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Policy akses baca & unggah berbasis keanggotaan proyek.
-- Path diawali UUID proyek sehingga hanya anggota proyek tersebut yang bisa mengakses.
DROP POLICY IF EXISTS "rbcost_bukti_select" ON storage.objects;
CREATE POLICY "rbcost_bukti_select"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'rbcost-bukti'
    AND name ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/'
    AND rbcost.boleh_proyek(split_part(name, '/', 1)::uuid, NULL, auth.uid())
  );

DROP POLICY IF EXISTS "rbcost_bukti_insert" ON storage.objects;
CREATE POLICY "rbcost_bukti_insert"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'rbcost-bukti'
    AND name ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/'
    AND rbcost.boleh_proyek(split_part(name, '/', 1)::uuid, NULL, auth.uid())
  );

DROP POLICY IF EXISTS "rbcost_bukti_delete" ON storage.objects;
CREATE POLICY "rbcost_bukti_delete"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'rbcost-bukti'
    AND name ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/'
    AND (
      rbcost.is_admin(auth.uid())
      OR (
        owner = auth.uid()
        AND rbcost.boleh_proyek(split_part(name, '/', 1)::uuid, NULL, auth.uid())
      )
    )
  );
