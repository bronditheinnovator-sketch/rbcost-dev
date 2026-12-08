# Panduan Pengujian Lokal RBCost

1. **Unit Test Aturan Bisnis (`npm test`)**
   - Menjalankan `node --test tests/*.test.mjs` untuk memverifikasi aturan di `domain/`:
     - Validasi item Pengajuan & keterangan wajib Upah/Subkon PM (3–300 karakter)
     - Transisi Pemesanan (`Open → Need Review → Closed`) & batas edit harga terhadap nilai terbayar
     - Perbaikan Blocker #1 (hanya *Upah* & *Subkon PM* yang dikecualikan dari QC) & Blocker #2 (perpindahan Komitmen → Aktual)
     - Rumus Budgeting (`Sisa = Budget − Aktual − Komitmen`), anti bagi-nol, batas transfer, dan deteksi revisi `stale`

2. **Uji Tampilan & Alur UI (Playwright)**
   - Jalankan server lokal dari folder `Development Ver`:
     ```bash
     npm run preview
     ```
   - Uji seluruh modul pada viewport **Desktop (`1280px`)** dan **Mobile (`390px` & `320px`)**.

3. **Uji Migrasi SQL (Supabase)**
   - Selalu bungkus pengujian migrasi menggunakan `BEGIN; ... ROLLBACK;` seperti pada `supabase/tests/rollback_check_template.sql`.

4. **Verifikasi Sebelum & Sesudah Deploy**
   - Backup kode live Worker sebelum menimpa.
   - Jalankan `npm run build:bundle` dan cocokkan `SHA-256` file `dist/worker-bundle.html` dengan halaman live sesudah deploy.
