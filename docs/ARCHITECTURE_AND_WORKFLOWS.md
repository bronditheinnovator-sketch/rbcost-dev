# Arsitektur & Spesifikasi Alur RBCost

Dokumen ini menjadi acuan target arsitektur RBCost. Keputusan terbaru pada Milestone 1 mengesampingkan referensi lama yang masih menyebut `rbcost_uji`.

## 0. Keputusan arsitektur kanonis

| Area | Keputusan |
|---|---|
| Frontend hosting | Cloudflare |
| Koneksi frontend | Direct browser-to-Supabase |
| Auth | Supabase Auth dengan Google OAuth dan PKCE |
| Schema database internal | `rbcost` |
| Schema API/PostgREST | `public` |
| RPC frontend | `public.rbcost_*` |
| File | Supabase Storage bucket privat `rbcost-bukti` |
| Client key | Supabase publishable key (atau anon key lama); tidak ada service-role key di browser |

**Penting tentang schema:** `rbcost` adalah schema internal untuk tabel dan helper; `storage_private` juga merupakan schema non-exposed untuk helper Storage. Keduanya tidak perlu ditambahkan ke daftar exposed schemas PostgREST. Frontend memanggil fungsi RPC yang berada di `public`, misalnya `supabase.rpc('rbcost_sesi')`. Fungsi RPC yang disetujui menjalankan query ke `rbcost.*` dengan `SECURITY DEFINER`, validasi identitas, dan pemeriksaan role/proyek.

Alur koneksi:

```text
Browser (RBCost)
  ├── Supabase Auth (Google OAuth / PKCE)
  ├── Supabase PostgREST: public.rbcost_* RPC
  └── Supabase Storage: private bucket + Storage RLS

Cloudflare
  └── menyajikan file frontend statis

Supabase PostgreSQL
  └── schema internal rbcost (tables, helpers, audit, business transactions)
```

Cloudflare bukan API proxy pada arsitektur ini. Jangan menaruh service-role key di HTML, JavaScript browser, `wrangler.toml`, atau variabel konfigurasi publik.

## 1. Perbandingan arsitektur lama vs target baru

| Komponen | Referensi lama | Target baru |
|---|---|---|
| Server & hosting | Google Apps Script (`doGet`, `google.script.run`) | Cloudflare static assets / Worker |
| Database | Google Sheets | Supabase PostgreSQL, schema internal `rbcost` |
| Operasi database | Apps Script functions | RPC terpilih di schema API `public`, prefix `rbcost_*` |
| Lampiran | Google Drive / manual | Supabase Storage privat `rbcost-bukti` |
| Autentikasi | Email/password di tab Users + CacheService | Google Sign-In melalui Supabase Auth (PKCE) |
| Otorisasi | Validasi di Apps Script/UI | Validasi wajib di fungsi RPC dan Storage RLS |
| Sumber transaksi | Mekari Jurnal API (read-only HMAC) | RBCost sebagai pintu depan pengajuan dan kontrol budget; integrasi Mekari dipisah sebagai pekerjaan lanjutan |

## 2. Status implementasi saat ini

- SQL migration `001` membuat schema internal `rbcost` dan tabel inti.
- SQL migration `002` mencabut akses tabel langsung dan memasang helper keamanan/audit.
- SQL migration `003` membuat bucket privat dan policy berbasis proyek.
- SQL migration `004` membuat RPC awal pada schema `public`: sesi, proyek, akses proyek, daftar budget, dan transfer budget.
- SQL migration `005` membuat helper Storage di schema non-exposed `storage_private`, mengganti policy awal, dan mengunci EXECUTE helper internal.
- Frontend masih menggunakan simulasi role dan bridge RPC placeholder; belum ada alur login atau request RPC end-to-end.
- Worker masih menyajikan HTML placeholder melalui `APP_HTML`; build output belum terhubung ke static asset deployment.
- Keberadaan file migration di GitHub tidak membuktikan migration tersebut sudah diterapkan pada project Supabase live.

## 3. Perbandingan arsitektur (detail alur)

CRUD per tab dan pengaruhnya ke budget: [CRUD_DAN_ALUR_TRANSAKSI.md](CRUD_DAN_ALUR_TRANSAKSI.md).

### Tahap 1 — Pengajuan (`pengajuan`)
- Daftar penuh untuk semua status: **Menunggu**, **Disetujui**, **Dibatalkan**.
- Filter berdasarkan pencarian teks (produk, pemohon, proyek), status, proyek, dan tanggal.
- Dua jenis kebutuhan dalam keranjang pengajuan:
  1. **Barang / Material:** pilih produk, jumlah (`> 0`), satuan, harga satuan penawaran (`> 0`).
  2. **Jasa Khusus (`Upah` / `Subkon PM`):** tanpa produk; kategori budget terhubung otomatis, wajib isi keterangan pekerjaan (3–300 karakter) dengan nilai paket total.
- Pemohon dan Approver dapat membuat pengajuan; perubahan/pembatalan tunduk pada status dan aturan role.
- Approver memeriksa kondisi budget terbaru sebelum menyetujui.
- Setiap aksi dicatat ke audit log.

### Tahap 2 — Pemesanan (`pemesanan`)
- Muncul setelah Pengajuan berstatus disetujui.
- Siklus status: **Open → Need Review → Closed**.
- Saat Open, pengguna mengelola harga transaksi, pembayaran bertahap, dan bukti wajib.
- Tiga jenis bukti: dana masuk, transfer vendor, dan kuitansi.
- Transisi Need Review memerlukan pembayaran sesuai total aktual, seluruh bukti wajib, dan tidak ada usulan harga yang menggantung.
- Approver dapat menutup pemesanan atau mengembalikannya untuk koreksi dengan alasan.
- Upah, Subkon PM, dan Subkon Purlog tidak masuk QC; hanya Material yang mengikuti proses QC.

### Tahap 3 — QC / Penerimaan Barang (`qc`)
- Hanya memproses item yang wajib QC dari pemesanan yang sudah Closed.
- Upah, Subkon PM, dan Subkon Purlog dikecualikan.
- QC mencatat penerimaan bertahap; Approver meninjau dan menyetujui atau mengembalikan catatan.
- Jumlah penerimaan yang disetujui tidak boleh melampaui jumlah pesanan.

### Tahap 4 — Budgeting (`budgeting`)
- Struktur: `Kelompok → Subkelompok → Kategori`.
- Rumus saldo: `Sisa = Budget - Aktual - Komitmen`.
- Fitur utama: impor RAP, reset budget, transfer antar kategori, revisi budget.
- Transfer dan revisi harus atomik, ter-audit, serta tahan terhadap pengiriman ulang dan perubahan data bersamaan.

## 4. Aturan keamanan & kualitas wajib

1. **RPC-only untuk data aplikasi:** role client tidak memperoleh hak SELECT/INSERT/UPDATE/DELETE langsung pada tabel `rbcost.*`.
2. **Schema internal tidak diekspos ke PostgREST:** frontend menggunakan RPC `public.rbcost_*`; `rbcost` tetap menjadi schema internal.
3. **Otorisasi di database:** setiap RPC memvalidasi `auth.uid()`, status akun, role, dan keanggotaan proyek. Menyembunyikan tombol di UI bukan kontrol keamanan.
4. **SECURITY DEFINER:** gunakan hanya jika dibutuhkan; tetapkan `search_path` yang aman, validasi semua input, dan batasi EXECUTE kepada role yang tepat.
5. **Storage RLS:** policy menggunakan `storage_private.rbcost_storage_can_access_project`; helper tersebut memeriksa `auth.uid()` dan memanggil fungsi internal `rbcost.*` sebagai owner. Schema `storage_private` harus tetap non-exposed. Uji SELECT/INSERT/DELETE sebagai authenticated user; jangan mengasumsikan policy berhasil hanya karena migration berhasil dibuat.
6. **Keuangan & konkurensi:** gunakan `NUMERIC`, transaksi atomik, row locking, validasi ulang di database, dan idempotency key yang terikat pada aktor/proyek/isi operasi.
7. **Audit trail:** operasi penting harus menulis audit log; pengguna biasa tidak boleh mengubah atau menghapus log.
8. **Secret:** publishable/anon key boleh digunakan di browser sesuai model Supabase; service-role key hanya di lingkungan server yang terlindungi.
9. **Deployment:** uji frontend pada desktop dan mobile; verifikasi hasil build yang benar-benar disajikan Cloudflare; jalankan migration di staging sebelum production.

## 5. Prosedur perubahan dan deploy

- Perubahan schema harus berupa file migration baru dan berurutan.
- Sebelum apply, verifikasi project Supabase, migration history, dan objek yang sudah ada.
- Jalankan test SQL pada staging dengan data sintetis.
- Jangan jalankan ulang migration baseline pada database berisi data tanpa rencana migrasi.
- Backup konfigurasi dan pastikan secret tidak masuk Git.
- Uji alur login, RPC, Storage, dan akses antar proyek sebelum pilot.

Dokumen teknis, checklist, dan acceptance criteria Milestone 1 ada di [MILESTONE_1_IMPLEMENTATION.md](MILESTONE_1_IMPLEMENTATION.md).
