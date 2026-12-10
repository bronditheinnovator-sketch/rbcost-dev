# Struktur Database Supabase (`rbcost` — RBCost v2)

Folder ini berisi migration bertahap untuk database RBCost. Schema `rbcost` adalah schema internal; frontend tidak mengakses tabelnya secara langsung.

## Model akses

- Schema internal: `rbcost` (tidak diekspos ke PostgREST).
- Schema API: `public`.
- RPC frontend: fungsi terpilih `public.rbcost_*`.
- Role client: tidak mendapat akses langsung ke tabel/sequences `rbcost.*`.
- Storage policies menggunakan helper terbatas di `public` yang memeriksa `auth.uid()` dan akses proyek, tanpa memberi client `USAGE` ke schema internal.
- Jangan grant EXECUTE secara luas pada semua fungsi internal.

## Urutan migration

1. `migrations/001_init_core_tables.sql` — membuat schema `rbcost` dan tabel inti.
2. `migrations/002_security_and_helpers.sql` — mencabut akses tabel/schema langsung dari client, mengunci `audit_log`, dan memasang helper internal.
3. `tests/test_001_002_rollback.sql` — uji aman tabel dan aturan `butuh_qc` (`BEGIN; ... ROLLBACK;`).
4. `migrations/003_storage_bucket.sql` — membuat Storage bucket privat `rbcost-bukti` dan policy awal.
5. `migrations/004_rpc_sesi_proyek_dan_budget.sql` — bootstrap admin awal dan RPC sesi, proyek, akses, serta transfer budget.
6. `tests/test_004_rpc_rollback.sql` — uji aman simulasi login dan transfer budget.
7. `migrations/005_storage_policy_public_helper.sql` — mengganti policy Storage agar memanggil helper terbatas di schema `public`; dibutuhkan karena schema internal `rbcost` tidak memberi USAGE ke role client.

## Catatan penerapan

- Migration `005` memperbaiki jalur pemanggilan helper Storage. Tetap lakukan pengujian Storage nyata sebagai authenticated user di project staging.
- Uji akses baca, unggah, dan hapus untuk anggota proyek; lalu uji bahwa user dari proyek lain dan anonymous tidak dapat mengakses file.
- Periksa migration history dan kondisi project sebelum menerapkan file migration. Jangan menganggap seluruh migration repository sudah diterapkan di Supabase live.
- Jalankan migration di staging terlebih dahulu. Jangan menjalankan ulang baseline `001`–`004` pada database berisi data tanpa rencana rekonsiliasi.

## Referensi historis

- `schema/00_objects_inventory.sql` adalah arsip inventaris lama `rbcost_uji`; bukan migration dan bukan ekspor schema live.
