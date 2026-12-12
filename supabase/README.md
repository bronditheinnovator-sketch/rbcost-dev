# Struktur Database Supabase (`rbcost` — RBCost v2)

Folder ini berisi migration bertahap untuk database RBCost. Schema `rbcost` adalah schema internal; frontend tidak mengakses tabelnya secara langsung.

## Model akses

- Schema internal: `rbcost` (tidak diekspos ke PostgREST).
- Schema API: `public`.
- RPC frontend: fungsi terpilih `public.rbcost_*`.
- Role client: tidak mendapat akses langsung ke tabel/sequences `rbcost.*`.
- Storage policies menggunakan helper terbatas `storage_private.rbcost_storage_can_access_project`; schema `storage_private` harus tetap tidak diekspos ke PostgREST.
- Jangan grant EXECUTE secara luas pada semua fungsi internal.

## Urutan migration

1. `migrations/001_init_core_tables.sql` — membuat schema `rbcost` dan tabel inti.
2. `migrations/002_security_and_helpers.sql` — mencabut akses tabel/schema langsung dari client, mengunci `audit_log`, dan memasang helper internal.
3. `tests/test_001_002_rollback.sql` — uji aman tabel dan aturan `butuh_qc` (`BEGIN; ... ROLLBACK;`).
4. `migrations/003_storage_bucket.sql` — membuat Storage bucket privat `rbcost-bukti` dan policy awal.
5. `migrations/004_rpc_sesi_proyek_dan_budget.sql` — bootstrap admin awal dan RPC sesi, proyek, akses, serta transfer budget. Transfer memakai advisory transaction lock untuk idempotency key dan memvalidasi aktor/proyek/payload saat retry.
6. `tests/test_004_rpc_rollback.sql` — uji aman simulasi login, transfer budget, retry idempoten, dan penolakan payload berbeda dengan key yang sama.
7. `migrations/005_storage_policy_public_helper.sql` — membuat helper di schema non-exposed `storage_private`, mengganti policy Storage, mencabut EXECUTE helper internal, dan menetapkan search_path untuk trigger audit.

## Catatan penerapan

- Live project `rbcost-v2` memiliki 19 tabel internal `rbcost`, tetapi migration history kosong dan belum ada RPC di schema `public`; jangan anggap migration `001`–`004` sudah terdaftar/applied.
- Migration `005` adalah perubahan repository dan belum diterapkan ke database live.
- Storage bucket `rbcost-bukti` sudah privat, batas 10 MB, MIME JPG/PNG/WebP/PDF. Policy live masih memanggil helper `rbcost.*` secara langsung; uji perubahan migration `005` di staging.
- Uji akses baca, unggah, dan hapus untuk anggota proyek; lalu uji bahwa user dari proyek lain dan anonymous tidak dapat mengakses file.
- Periksa migration history dan kondisi project sebelum menerapkan file migration. Rekonsiliasi history dengan objek yang sudah ada; jangan replay baseline secara membabi buta.
- Jalankan migration di staging terlebih dahulu. Jangan menjalankan ulang baseline `001`–`004` pada database berisi data tanpa rencana rekonsiliasi.

## Referensi historis

- `schema/00_objects_inventory.sql` adalah arsip inventaris lama `rbcost_uji`; bukan migration dan bukan ekspor schema live.

- RLS belum aktif pada 19 tabel internal. Direct table access saat ini tetap ditolak oleh schema USAGE dan table grants; RLS tetap perlu dipertimbangkan sebagai defense-in-depth. Jangan mengaktifkan tanpa kebijakan dan pengujian yang sesuai.
- Pastikan `storage_private` tidak ditambahkan ke daftar Exposed Schemas di Supabase API settings.
