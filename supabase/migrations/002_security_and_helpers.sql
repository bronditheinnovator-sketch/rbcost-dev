-- =============================================================================
-- RBCost v2 · Langkah 2B: Penguncian Keamanan, Audit Immutable, & Fungsi Dasar
-- Jalankan setelah `001_init_core_tables.sql`.
-- =============================================================================

-- 1. Cabut akses langsung dari role client (`anon` & `authenticated`).
--    Semua akses aplikasi wajib melewati fungsi RPC `security definer`.
REVOKE ALL ON SCHEMA rbcost FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL TABLES IN SCHEMA rbcost FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA rbcost FROM PUBLIC, anon, authenticated;

-- 2. Jaga tabel audit_log agar tidak bisa diubah atau dihapus.
CREATE OR REPLACE FUNCTION rbcost.tolak_ubah_audit()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Audit log tidak boleh diubah atau dihapus.';
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_immutable ON rbcost.audit_log;
CREATE TRIGGER trg_audit_immutable
  BEFORE UPDATE OR DELETE ON rbcost.audit_log
  FOR EACH ROW
  EXECUTE FUNCTION rbcost.tolak_ubah_audit();

-- 3. Helper otorisasi: cek apakah user aktif dan boleh mengakses proyek dengan peran tertentu.
CREATE OR REPLACE FUNCTION rbcost.is_admin(p_user_id uuid DEFAULT auth.uid())
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = rbcost, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM rbcost.pengguna u
    WHERE u.user_id = p_user_id
      AND u.aktif = true
      AND u.is_admin = true
  );
$$;

CREATE OR REPLACE FUNCTION rbcost.boleh_proyek(
  p_proyek_id uuid,
  p_peran     text DEFAULT NULL,
  p_user_id   uuid DEFAULT auth.uid()
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = rbcost, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM rbcost.pengguna u
    WHERE u.user_id = p_user_id
      AND u.aktif = true
      AND (
        u.is_admin = true
        OR EXISTS (
          SELECT 1
          FROM rbcost.akses_proyek ap
          WHERE ap.proyek_id = p_proyek_id
            AND ap.user_id = p_user_id
            AND ap.aktif = true
            AND (p_peran IS NULL OR ap.peran = p_peran)
        )
      )
  );
$$;

-- 4. Helper perhitungan sisa kategori budget (Budget - Aktual - Komitmen).
CREATE OR REPLACE FUNCTION rbcost.sisa_kategori(p_kategori_id uuid)
RETURNS numeric(18,2)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = rbcost, pg_temp
AS $$
  SELECT COALESCE(
    (SELECT k.nilai_budget - k.nilai_aktual - k.nilai_komitmen
     FROM rbcost.kategori_budget k
     WHERE k.id = p_kategori_id),
    0::numeric(18,2)
  );
$$;

-- 5. Helper tulis audit terpusat (dipakai oleh fungsi RPC).
CREATE OR REPLACE FUNCTION rbcost.catat_audit(
  p_proyek_id  uuid,
  p_modul      text,
  p_aksi       text,
  p_entitas    text,
  p_entitas_id uuid,
  p_aktor_id   uuid,
  p_detail     jsonb DEFAULT '{}'::jsonb
)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = rbcost, pg_temp
AS $$
  INSERT INTO rbcost.audit_log (proyek_id, modul, aksi, entitas, entitas_id, aktor_id, detail)
  VALUES (p_proyek_id, p_modul, p_aksi, p_entitas, p_entitas_id, p_aktor_id, COALESCE(p_detail, '{}'::jsonb));
$$;
