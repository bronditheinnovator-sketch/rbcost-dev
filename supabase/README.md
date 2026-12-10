# Struktur Database Supabase (`rbcost` — RBCost v2 dari Nol)

Folder ini berisi rancangan database baru untuk project Supabase v2 Anda (menggunakan schema terpisah `rbcost`).

## Urutan Menjalankan di Supabase SQL Editor
1. `migrations/001_init_core_tables.sql` — membuat schema `rbcost` dan seluruh tabel inti (Proyek, Akses, Produk, Budget, Transfer/Revisi/Reset, Pengajuan, Pemesanan + Pembayaran + 3 Bukti, QC + Foto, serta Audit Log).
2. `migrations/002_security_and_helpers.sql` — mencabut akses tabel langsung dari client, mengunci `audit_log` agar immutable, dan memasang helper otorisasi `boleh_proyek` + `sisa_kategori`.
3. `tests/test_001_002_rollback.sql` — menguji tabel & aturan (`butuh_qc`, `sisa_kategori`) secara aman di dalam `BEGIN; ... ROLLBACK;`.
4. `migrations/003_storage_bucket.sql` — membuat Storage Bucket privat `rbcost-bukti` (maks. 10 MB; JPG/PNG/WebP/PDF) beserta policy akses berbasis proyek.

## Referensi Lama
- `schema/00_objects_inventory.sql` disimpan sebagai arsip catatan objek `rbcost_uji` dari handoff sebelumnya.
