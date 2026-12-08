# Pembagian Tanggung Jawab Folder (`Development Ver`)

Aturan sederhana agar kode tetap rapi dan tidak kembali menjadi 1 file raksasa:

| Folder | Tanggung Jawab | Tidak Boleh Berisi |
|---|---|---|
| `domain/` | Aturan bisnis murni (validasi, perhitungan sisa, status Pemesanan, pengecualian QC). Bisa langsung diuji dengan `npm test`. | Manipulasi DOM HTML, panggilan fetch/database langsung. |
| `frontend/js/api/` | Katalog RPC `public.rbcost_uji_*` dan jembatan autentikasi/koneksi ke Supabase. | Logika tampilan HTML atau CSS. |
| `frontend/js/services/` | Utilitas olah data non-UI, seperti parser file RAP Excel (`rap-parser.js`). | Manipulasi DOM langsung. |
| `frontend/js/modules/` | Tampilan dan interaksi per modul (Pengajuan, Pemesanan, QC, Budgeting, Kalkulator, Admin & Master). | Kueri SQL mentah atau aturan bisnis duplikat yang sudah ada di `domain/`. |
| `worker/src/` | Routing Cloudflare Worker, header keamanan, konfigurasi publik environment. | Secret/key sensitif (harus di Cloudflare secret). |
| `supabase/` | Peta objek database, migrasi bertahap, dan uji SQL rollback (`BEGIN; ... ROLLBACK;`). | Data produksi atau kredensial. |
| `tests/` | Unit test aturan bisnis (`domain.test.mjs`) dan panduan uji browser Playwright (1280px, 390px, 320px). | Data rahasia pengguna nyata. |
