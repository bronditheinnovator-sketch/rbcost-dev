# RBCost — Development Ver (Cloudflare + Supabase)

Repository pengembangan RBCost untuk memigrasikan aplikasi dari Google Apps Script + Google Sheets ke frontend yang di-host di Cloudflare dan backend Supabase.

## Keputusan arsitektur yang berlaku

- **Hosting frontend:** Cloudflare.
- **Koneksi aplikasi:** browser berkomunikasi langsung dengan Supabase menggunakan Supabase JavaScript client dan sesi pengguna yang terautentikasi.
- **Database:** PostgreSQL Supabase dengan schema internal **`rbcost`** sebagai schema kanonis.
- **RPC untuk frontend:** fungsi yang diizinkan berada di schema **`public`**, dengan prefix `rbcost_*`. Fungsi tersebut menjalankan operasi pada tabel internal `rbcost.*` melalui `SECURITY DEFINER` dan pemeriksaan otorisasi.
- **Storage:** bucket privat `rbcost-bukti`, dengan akses berdasarkan keanggotaan proyek.
- **Secret:** service-role key tidak boleh masuk ke browser, repository, atau konfigurasi publik Cloudflare.

> **Penting:** `rbcost` adalah schema database internal, bukan schema yang perlu diekspos ke PostgREST. Browser memanggil RPC seperti `supabase.rpc('rbcost_sesi')` pada schema API `public`. Nama `rbcost_uji` dan `rbcost-supabase-uji` adalah referensi dari rancangan/handoff lama dan bukan target kanonis baru.

## Status implementasi

- Aturan domain dan struktur modul frontend tersedia.
- Migrasi SQL `001`–`004` membangun schema `rbcost`, tabel inti, helper keamanan, Storage, serta RPC awal; migration `005` menyiapkan hardening Storage dan helper privat.
- Supabase browser bridge sekarang memakai SDK Supabase JS, Google OAuth PKCE, pemulihan sesi, sign-out, dan pemanggilan RPC.
- Layar diagnostik pertama disiapkan untuk menampilkan identitas dan daftar proyek dari `public.rbcost_sesi`.
- Cloudflare Worker menyiapkan `/api/config` dan `/health`; build menghasilkan `dist/index.html` untuk Workers Static Assets.
- Live database `rbcost-v2` belum siap end-to-end: 19 tabel internal ada, tetapi migration history kosong, belum ada RPC RBCost di schema `public`, dan belum ada user Auth. Lihat dokumen Milestone 1.
- Google OAuth provider, redirect allow-list, migration reconciliation, dan Cloudflare deployment masih perlu konfigurasi/pengujian.

## Struktur folder

```text
.
├── README.md
├── docs/
│   ├── ARCHITECTURE_AND_WORKFLOWS.md
│   ├── CRUD_DAN_ALUR_TRANSAKSI.md
│   ├── MODULE_OWNERSHIP.md
│   └── MILESTONE_1_IMPLEMENTATION.md
├── domain/                 # Aturan bisnis murni, tanpa DOM/database
├── frontend/
│   ├── index.html
│   ├── styles/
│   └── js/
│       ├── api/            # Supabase client dan katalog RPC
│       ├── services/      # Utilitas non-UI
│       └── modules/       # Modul operasional
├── worker/                 # Cloudflare Worker dan konfigurasi
├── supabase/
│   ├── migrations/         # Migrasi database berurutan
│   ├── schema/             # Inventaris referensi historis
│   └── tests/              # Uji SQL rollback
├── scripts/                # Build dan preview lokal
└── tests/                  # Unit test domain
```

## Perintah lokal

Jalankan dari root repository:

- `npm test` — menjalankan unit test aturan bisnis.
- `npm run build:bundle` — menghasilkan static asset `dist/index.html` untuk Cloudflare.
- `npm run preview` — menjalankan server preview lokal di `http://127.0.0.1:4173`.

Preview membutuhkan `SUPABASE_URL` dan `SUPABASE_PUBLISHABLE_KEY`. Simpan di file `.dev.vars` pada root repository (sudah diabaikan Git), lalu jalankan ulang preview setiap kali nilainya berubah:

```
SUPABASE_URL=https://PROJECT_REF.supabase.co
SUPABASE_PUBLISHABLE_KEY=GANTI_DENGAN_PUBLISHABLE_KEY
```

Pencocokan Master Item ke Mekari juga membutuhkan `NOTION_TOKEN` di `.dev.vars`: token koneksi internal Notion dengan izin baca saja, yang sudah ditambahkan ke database **Produk Mekari Jurnal**. Token ini rahasia dan hanya dipakai di server. Untuk Cloudflare, simpan dengan `npx wrangler secret put NOTION_TOKEN`.

Variabel yang sudah diset di terminal lebih diutamakan daripada `.dev.vars`. Jangan gunakan secret key atau `service_role`.

Build lokal belum membuktikan deployment Cloudflare berhasil. Jalankan CI dan verifikasi preview deployment.

## Aturan perubahan database

1. Jangan mengubah database live secara manual tanpa mencatat perubahan sebagai migration.
2. Periksa project/ref dan migration history Supabase sebelum menerapkan SQL.
3. Uji migration di environment non-production terlebih dahulu.
4. Jangan menjalankan ulang migration baseline pada database yang sudah berisi data tanpa rencana rekonsiliasi.
5. Setiap RPC harus memeriksa `auth.uid()`, status akun, role, dan akses proyek sesuai operasi.
6. Akses langsung ke tabel `rbcost.*` tetap dicabut dari role client.
7. Jangan pernah menaruh service-role key di frontend.

CI menjalankan `npm test` dan `npm run build:bundle`. Lihat [dokumen implementasi Milestone 1](docs/MILESTONE_1_IMPLEMENTATION.md) untuk blocker live dan kriteria penerimaan.
