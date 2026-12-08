# RBCost — Development Ver (Cloudflare Worker + Supabase)

Folder ini adalah struktur kerja terpadu untuk memigrasikan **RBCost** dari **Google Apps Script + Google Sheets** (`AppScript Version/`) ke **Cloudflare Worker + Supabase** (`rbcost-supabase-uji` / schema `rbcost_uji`), sekaligus menampung alur kompleks dari 4 pratinjau UI terbaru.

> **Status saat ini:** Struktur & aturan bisnis inti sudah tertata dan teruji unit test lokal, **belum** terhubung ke database Supabase atau Worker live.

---

## Struktur Folder

```text
Development Ver/
├── .gitignore
├── package.json                           # Skrip: test, build:bundle, preview
├── README.md                              # Panduan utama & status migrasi
├── docs/
│   ├── ARCHITECTURE_AND_WORKFLOWS.md      # Peta migrasi Apps Script + 4 alur pratinjau + keamanan
│   └── MODULE_OWNERSHIP.md                # Pembagian peran tiap folder agar kode tetap rapi
├── domain/                                # Aturan bisnis murni (bisa diuji otomatis tanpa UI/DB)
│   ├── request-rules.js                   # Aturan Pengajuan (barang & Upah/Subkon PM)
│   ├── order-rules.js                     # Aturan Pemesanan (Open -> Need Review -> Closed)
│   ├── qc-rules.js                        # Aturan QC & perbaikan 2 blocker (Subkon PM/Upah & Aktual)
│   └── budget-rules.js                    # Rumus Sisa, transfer, revisi stale, anti bagi-0
├── worker/
│   ├── wrangler.toml.example              # Contoh konfigurasi Worker (tanpa secret)
│   └── src/
│       ├── index.js                       # Entry point Cloudflare Worker
│       ├── config.js                      # Konfigurasi publik Supabase/Storage
│       └── headers.js                     # Header keamanan HTTP & JSON helper
├── frontend/
│   ├── index.html                         # Shell aplikasi utama (6 tab modul)
│   ├── styles/main.css                    # Gaya responsif desktop & mobile
│   └── js/
│       ├── app.js                         # Router modul & simulasi peran
│       ├── shared.js                      # Helper format Rp, tanggal ID, escaping aman
│       ├── api/
│       │   ├── supabase-client.js         # Pembungkus koneksi Supabase PKCE & RPC
│       │   └── rbcost-rpc.js              # Katalog terpusat `public.rbcost_uji_*`
│       ├── services/
│       │   └── rap-parser.js              # Port awal parser RAP dari RapParser.gs
│       └── modules/
│           ├── pengajuan.js               # Tahap 1: Pengajuan
│           ├── pemesanan.js               # Tahap 2: Pemesanan
│           ├── qc.js                      # Tahap 3: QC / Penerimaan Barang
│           ├── budgeting.js               # Tahap 4: Budgeting (RAP, Transfer, Revisi, Reset)
│           ├── kalkulator.js              # Kalkulator estimasi belanja (dari WebApp.gs)
│           └── admin-master.js            # Akun, akses proyek, master Mekari, audit
├── supabase/
│   ├── README.md                          # Aturan security definer & rollback test
│   ├── schema/
│   │   └── 00_objects_inventory.sql       # Peta tabel, helper, guard, audit & RPC `rbcost_uji`
│   ├── migrations/
│   │   ├── 001_blocker_qc_exclusion.sql   # Kerangka perbaikan Blocker #1
│   │   └── 002_blocker_commitment_actual.sql # Kerangka perbaikan Blocker #2
│   └── tests/
│       └── rollback_check_template.sql    # Template uji aman (`BEGIN; ... ROLLBACK;`)
├── scripts/
│   ├── build-bundle.mjs                   # Menggabungkan domain + frontend menjadi `dist/worker-bundle.html`
│   └── serve-local.mjs                    # Server pratinjau lokal
└── tests/
    ├── README.md                          # Panduan unit test & uji Playwright
    └── domain.test.mjs                    # Unit test aturan bisnis (`npm test`)
```

---

## Perintah Lokal yang Tersedia

Jalankan dari dalam folder `Development Ver/`:
- `npm test` — menjalankan unit test aturan bisnis di `domain/`.
- `npm run build:bundle` — menggabungkan `domain/` + `frontend/` menjadi satu file HTML di `dist/worker-bundle.html` dan menampilkan `SHA-256`-nya.
- `npm run preview` — menjalankan server pratinjau lokal di `http://127.0.0.1:4173`.
