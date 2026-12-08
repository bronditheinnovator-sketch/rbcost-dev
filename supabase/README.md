# Struktur Database Supabase (`rbcost_uji`)

Folder ini memisahkan artefak SQL agar setiap perubahan bisa ditinjau dan diuji aman sebelum dijalankan ke project Supabase `rbcost-uji`:

- `schema/` — peta inventaris tabel, helper, guard, dan fungsi RPC (`public.rbcost_uji_*`).
- `migrations/` — skrip perubahan bertahap (dimulai dari 2 blocker sebelum deploy Pemesanan).
- `tests/` — template dan skrip uji di dalam transaksi `BEGIN; ... ROLLBACK;` memakai data sintetis.

## Aturan Wajib Database
1. Gunakan fungsi `security definer` untuk seluruh RPC frontend dan cabut akses langsung ke tabel `rbcost_uji.*`.
2. Selalu cek keanggotaan proyek (`boleh_proyek`) dan peran (`peran`) di sisi database.
3. Simpan nilai uang dalam tipe `NUMERIC`, gunakan `operation_id` untuk mencegah proses ganda, dan cek versi/basis untuk mencegah perubahan bersamaan saling menimpa.
4. Catat setiap perubahan penting ke tabel audit yang tidak bisa diedit atau dihapus pengguna biasa.
