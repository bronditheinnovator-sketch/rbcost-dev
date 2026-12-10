# Struktur Database Supabase (`rbcost` — RBCost v2 dari Nol)

Folder ini berisi rancangan database baru untuk project Supabase v2 Anda (menggunakan schema terpisah `rbcost`).

## Urutan Menjalankan di Supabase SQL Editor
1. `migrations/001_init_core_tables.sql` — membuat schema `rbcost` dan seluruh tabel inti.
2. `migrations/002_security_and_helpers.sql` — mencabut akses tabel langsung dari client, mengunci `audit_log`, dan memasang helper dasar.
3. `tests/test_001_002_rollback.sql` — uji aman tabel & aturan `butuh_qc` (`BEGIN; ... ROLLBACK;`).
4. `migrations/003_storage_bucket.sql` — membuat Storage Bucket privat `rbcost-bukti` + policy akses proyek.
5. `migrations/004_rpc_sesi_proyek_dan_budget.sql` — bootstrap admin awal + RPC sesi, proyek, akses, dan transfer budget.
6. `tests/test_004_rpc_rollback.sql` — uji aman simulasi login & transfer budget (`BEGIN; ... ROLLBACK;`).

## Referensi Lama
- `schema/00_objects_inventory.sql` disimpan sebagai arsip catatan objek `rbcost_uji` dari handoff sebelumnya.
