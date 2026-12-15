# Pembagian Tanggung Jawab Folder

Aturan sederhana agar kode tetap modular dan tidak kembali menjadi satu file raksasa.

| Folder | Tanggung Jawab | Tidak Boleh Berisi |
|---|---|---|
| `domain/` | Aturan bisnis murni (validasi, perhitungan sisa, status Pemesanan, pengecualian QC). Bisa diuji dengan `npm test`. | Manipulasi DOM, panggilan fetch/database langsung. |
| `frontend/js/api/` | Inisialisasi Supabase browser client, pengelolaan sesi, dan katalog RPC `public.rbcost_*`. | Logika tampilan HTML/CSS atau service-role key. |
| `frontend/js/services/` | Utilitas olah data non-UI, seperti parser RAP Excel. | Manipulasi DOM langsung. |
| `frontend/js/modules/` | Tampilan dan interaksi per modul (Pengajuan, Pemesanan, QC, Budgeting, Kalkulator, Admin & Master). | Kueri SQL mentah atau aturan bisnis duplikat. |
| `worker/src/` | Cloudflare Worker, konfigurasi publik, fallback/health endpoint, dan header keamanan. | Service-role key atau secret lain dalam respons publik. |
| `supabase/migrations/` | Perubahan database bertahap: tabel, helper, RPC, grants, policy. | Data produksi atau kredensial. |
| `supabase/schema/` | Inventaris dan referensi skema; bukan sumber migration yang dijalankan. | Klaim bahwa inventaris sama dengan schema live. |
| `supabase/tests/` | Uji SQL rollback dan permission/integrasi. | Data rahasia pengguna nyata. |
| `tests/` | Unit test domain dan panduan uji browser/e2e. | Data rahasia pengguna nyata. |

## Kontrak koneksi frontend

- Browser menggunakan Supabase publishable key (atau anon key lama) dan access token milik user.
- RPC aplikasi berada di schema API `public`, dengan prefix `rbcost_*`.
- Tabel dan helper internal berada di schema `rbcost`; jangan expose schema ini ke PostgREST.
- Hak akses tabel langsung untuk role client tetap dicabut.
- Validasi role dan keanggotaan proyek harus dilakukan ulang di RPC/database.
