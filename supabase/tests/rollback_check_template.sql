-- =============================================================================
-- Template Uji Migrasi Aman (Rollback Test)
-- Sesuai aturan keamanan di RBCost_Context_Handoff.md:
--   "Test SQL migrations inside a transaction that is rolled back,
--    using synthetic data."
-- =============================================================================

BEGIN;

-- 1. Tempelkan/jalankan skrip migrasi kandidat di sini.
-- 2. Sisipkan data sintetis (proyek dummy, pengajuan dummy, kategori dummy).
-- 3. Uji fungsi guard/RPC terkait:
--    - Verifikasi Subkon non-PM TETAP masuk snapshot QC.
--    - Verifikasi Upah & Subkon PM TIDAK masuk QC dan pindah ke aktual saat Closed.
--    - Verifikasi sisa budget (budget - aktual - komitmen) tetap konsisten.

ROLLBACK;
