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
- Migrasi SQL `001`–`004` membangun schema `rbcost`, tabel inti, helper keamanan, Storage, serta RPC awal.
- Frontend masih berupa kerangka; autentikasi dan pemanggilan RPC belum diimplementasikan penuh.
- Worker masih memiliki HTML placeholder. Integrasi static assets Cloudflare belum selesai.
- Belum ada bukti bahwa migrasi di repository sudah diterapkan ke project Supabase live. Selalu periksa status database sebelum menjalankan migrasi.

## Struktur folder

```text
.
├── README.md
├── docs/
│   ├── ARCHITECTURE_AND_WORKFLOWS.md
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
- `npm run build:bundle` — menghasilkan bundel HTML lokal di `dist/worker-bundle.html`.
- `npm run preview` — menjalankan server preview lokal di `http://127.0.0.1:4173`.

Build bundle saat ini belum menjadi bukti bahwa Cloudflare Worker sudah menyajikan hasil build. Konfigurasi deployment static assets harus diselesaikan dan diuji terpisah.

## Aturan perubahan database

1. Jangan mengubah database live secara manual tanpa mencatat perubahan sebagai migration.
2. Periksa project/ref dan migration history Supabase sebelum menerapkan SQL.
3. Uji migration di environment non-production terlebih dahulu.
4. Jangan menjalankan ulang migration baseline pada database yang sudah berisi data tanpa rencana rekonsiliasi.
5. Setiap RPC harus memeriksa `auth.uid()`, status akun, role, dan akses proyek sesuai operasi.
6. Akses langsung ke tabel `rbcost.*` tetap dicabut dari role client.
7. Jangan pernah menaruh service-role key di frontend.

Lihat [dokumen implementasi Milestone 1](docs/MILESTONE_1_IMPLEMENTATION.md) untuk urutan kerja dan kriteria penerimaan.
