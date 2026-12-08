# Arsitektur & Spesifikasi Alur RBCost

Dokumen ini merangkum gabungan aturan dari:
- Referensi lama: `AppScript Version/` (`Code.gs`, `WebApp.gs`, `RapImport.gs`, `RapMapping.gs`, `RapParser.gs`, `Audit.gs`, `Index.html`)
- Catatan transisi: `RBCost_Context_Handoff.md`
- 4 pratinjau UI terbaru: `pratinjau-pengajuan-rbcost.html`, `pratinjau-pemesanan-terbaru.html`, `RBCost-Pratinjau-QC.html`, `RBCost-Pratinjau-Persetujuan-Budget.html`

---

## 1. Perbandingan Arsitektur (Lama vs Baru)

| Komponen | Referensi Lama (`AppScript Version`) | Target Baru (`Development Ver`) |
|---|---|---|
| Server & Hosting | Google Apps Script (`doGet`, `google.script.run`) | Cloudflare Worker (`rbcost-supabase-uji`) |
| Database | Google Sheets (tab `Budget`, `Budget Item`, `COA`, `Produk`, `Users`, `_Aktual`, `_Komitmen`, dll.) | Supabase PostgreSQL (schema `rbcost_uji`, akses lewat RPC `public.rbcost_uji_*`) |
| Penyimpanan Lampiran | Google Drive / manual | Supabase Storage bucket privat `rbcost-bukti-uji` (JPG/PNG/WebP/PDF, maks. 10 MB, Signed URL) |
| Autentikasi | Email + password di tab `Users` + `CacheService` | Google Sign-In via Supabase Auth (PKCE) + otorisasi per proyek di DB |
| Sumber Data Transaksi | Mekari Jurnal API (read-only HMAC) sebagai pusat | **RBCost sebagai pintu depan pengajuan & kontrol budget**; Mekari untuk sinkronisasi master/produk & akuntansi Finance |

---

## 2. Alur Proses Kompleks (4 Tahap Terintegrasi)

### Tahap 1 — Pengajuan (`pengajuan`)
Sumber: `pratinjau-pengajuan-rbcost.html` + `RBCost_Context_Handoff.md` §4.2
- Halaman daftar penuh untuk semua status: **Menunggu**, **Disetujui**, **Dibatalkan**.
- Filter berdasarkan pencarian teks (produk, pemohon, proyek), status, proyek, dan tanggal.
- Dua jenis kebutuhan dalam keranjang pengajuan:
  1. **Barang / Material:** pilih produk, jumlah (`> 0`), satuan, harga satuan penawaran (`> 0`).
  2. **Jasa Khusus (`Upah` / `Subkon PM`):** gunakan produk grup (`UJI-GROUP-UPAH`, `UJI-GROUP-SUBKON-PM`), wajib isi **keterangan pekerjaan** (3–300 karakter) dengan nilai paket total.
- **Aturan peran:**
  - **Pemohon & Approver** bisa membuat pengajuan baru, serta mengedit atau membatalkan pengajuan berstatus **Menunggu**.
  - **Approver** bisa **Setujui** (cek kondisi budget terbaru; wajib konfirmasi ulang jika budget/isi pengajuan berubah saat proses) atau **Batalkan persetujuan** sesuai aturan yang berlaku.
- Setiap aksi dicatat ke `audit_pengajuan`.

### Tahap 2 — Pemesanan (`pemesanan`)
Sumber: `pratinjau-pemesanan-terbaru.html` + `RBCost_Context_Handoff.md` §4.3
- Muncul otomatis setelah Pengajuan berstatus **Disetujui**.
- Siklus status: **Open → Need Review → Closed**.
- Saat **Open**:
  - Edit harga satuan transaksi per item (wajib alasan perubahan & masuk riwayat; harga total item tidak boleh turun di bawah jumlah yang sudah terbayar).
  - Catat **pembayaran bertahap** ke vendor (tidak boleh melebihi sisa tagihan; pembatalan pembayaran wajib alasan dan diaudit).
  - Unggah **3 jenis bukti wajib**:
    1. `Bukti dana masuk`
    2. `Bukti transfer vendor`
    3. `Kuitansi`
    *(Format JPG, PNG, WebP, atau PDF; maks. 10 MB per file; pratinjau gambar mendukung zoom 50%–300%).*
- **Transisi otomatis ke `Need Review`:** terjadi ketika `total terbayar === total aktual transaksi`, ketiga bukti sudah ada file-nya, dan tidak ada usulan perubahan harga yang masih menggantung.
- **Review oleh Approver:**
  - **Tutup pemesanan (`Closed`):** mengunci harga & pembayaran.
  - **Kembalikan ke Open:** wajib isi alasan koreksi agar Pemohon bisa memperbaiki lalu mengirim ulang.
- **Blocker yang harus disambungkan sebelum tombol Tutup diaktifkan:**
  1. Jika jenisnya **Upah / Subkon PM**, tidak masuk QC barang — nilainya langsung berpindah dari **Komitmen → Aktual** saat `Closed`.
  2. Jika jenisnya **Barang** (termasuk subkon selain `Subkon PM`), nilai tetap di **Komitmen** saat `Closed` dan baru berpindah ke **Aktual** setelah disetujui di modul **QC**.

### Tahap 3 — QC / Penerimaan Barang (`qc`)
Sumber: `RBCost-Pratinjau-QC.html` + `RBCost_Context_Handoff.md` §4.4 & §5
- Hanya memproses item **barang** dari Pemesanan yang sudah **Closed** (dan bukti aktualnya telah disetujui).
- **Aturan pengecualian (Perbaikan Blocker #1):** Hanya **Upah** dan **Subkon PM** yang dikecualikan dari QC. Subkon lain selain *Subkon PM* tetap harus melewati QC.
- **Alur pencatatan:**
  - **QC proyek** mencatat penerimaan bertahap per item (jumlah desimal hingga 4 angka di belakang koma), unggah foto barang (opsional untuk saat ini, JPG/PNG/WebP maks. 10 MB), dan catatan opsional → status catatan: **Menunggu review**.
  - **Approver** meninjau jumlah, foto (dengan zoom), dan catatan:
    - **Setujui penerimaan:** ditolak jika `jumlah disetujui sebelumnya + catatan ini > jumlah dipesan`. Setelah disetujui, nilai `(jumlah diterima × harga transaksi)` berpindah dari **Komitmen → Aktual**.
    - **Kembalikan ke QC:** wajib isi alasan pengembalian agar QC bisa memperbaiki catatan.

### Tahap 4 — Budgeting (`budgeting`)
Sumber: `RBCost-Pratinjau-Persetujuan-Budget.html` + `RapImport.gs` / `RapParser.gs` / `RapMapping.gs` + `RBCost_Context_Handoff.md` §4.1
- **Struktur hierarki:** `Kelompok → Subkelompok → Kategori` (khusus `Upah` dan `Subkon PM` tampil sebagai satu baris Kelompok tunggal tanpa sublevel).
- **Rumus saldo:** `Sisa = Budget - Aktual - Komitmen`.
- **Sub-fitur utama:**
  1. **Impor Budget (RAP .xlsx):** mengadopsi logika `RapImport.gs` / `RapParser.gs` / `RapMapping.gs` (multi-sheet `Material (Rencana)` + `Upah+SubkonPM (Rencana)`, pencocokan COA & Produk berjenjang: exact/alt/fuzzy_high/fuzzy_low/unmatched).
  2. **Reset Budget:** jika proyek **belum punya transaksi**, bisa reset langsung dengan alasan + audit; jika **sudah punya transaksi**, harus mengajukan **izin reset** ke Approver agar riwayat tidak rusak.
  3. **Transfer antar kategori:** total budget proyek harus tetap sama; langsung berlaku & masuk riwayat; jumlah maksimal transfer = `max(0, Sisa kategori sumber)`.
  4. **Revisi total budget:** mengubah nilai budget kategori yang mengubah total proyek → berstatus **Menunggu** persetujuan Approver. Saat meninjau, Approver melihat seluruh dashboard dengan kategori berubah ditandai. Jika budget berubah sebelum disetujui (versi/basis berubah), permintaan otomatis dianggap kedaluwarsa (`stale`) dan tidak bisa disetujui.

---

## 3. Aturan Keamanan & Kualitas Wajib (Dari Handoff)

1. **Otorisasi di Database/RPC (`security definer`):** UI boleh menyembunyikan tombol, tapi validasi peran (`Pemohon`, `Approver`, `QC`, `Admin`) dan keanggotaan proyek (`boleh_proyek`) **wajib** ditegakkan di fungsi RPC PostgreSQL. Akses langsung ke tabel `rbcost_uji.*` dicabut dari role client.
2. **Keuangan & Konkurensi:** Gunakan tipe `NUMERIC` (bukan float), cegah pembagian dengan nol, gunakan `operation_id` untuk idempotensi, serta cek `versi` / `basis` sebelum menyetujui perubahan.
3. **Audit Trail Immutable:** Semua perubahan penting (pengajuan, persetujuan, edit harga, pembayaran, pembatalan, dokumen, QC, impor/reset/transfer/revisi budget, perubahan akses) wajib menulis log audit yang tidak bisa diubah/dihapus pengguna biasa.
4. **Prosedur Deploy Aman:**
   - Uji tampilan lokal dengan Playwright pada lebar **1280px (desktop)** dan **390px / 320px (mobile)**.
   - Uji migrasi SQL di dalam transaksi `BEGIN; ... ROLLBACK;` dengan data sintetis sebelum dijalankan permanen.
   - Backup kode Worker live sebelum menimpa, dan verifikasi `SHA-256` halaman live sesudah deploy.
