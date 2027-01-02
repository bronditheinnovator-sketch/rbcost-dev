# CRUD per tab dan alur transaksi RBCost

Panduan ini menjelaskan apa yang bisa dibuat, dilihat, diubah, dan dihapus di setiap tab, serta pengaruhnya ke budget. Disusun dari kode di repo per 2 Januari 2027. Status pemasangan di database ada di bagian 8.

## 1. Alur transaksi dan budget

`Sisa = Budget − Aktual − Komitmen`

| Tahap | Yang terjadi | Pengaruh ke budget |
|---|---|---|
| 1. Pengajuan dibuat | Menunggu keputusan Approver | Tidak ada |
| 2. Pengajuan disetujui | Pemesanan dibuat otomatis | Nilainya masuk **Komitmen**, sisa berkurang |
| 3. Pemesanan ditutup (Closed) | Material masuk daftar QC | Upah, Subkon PM, dan Subkon Purlog pindah dari Komitmen ke **Aktual** |
| 4. Penerimaan QC disetujui | Barang dinyatakan diterima | Material pindah dari Komitmen ke **Aktual** sesuai jumlah diterima |
| 5. Retur atau potong tagihan diselesaikan | Barangnya tidak jadi diterima | Nilainya keluar dari Komitmen dan **kembali ke sisa budget** |

Pemesanan hanya dapat ditutup jika lunas, ketiga bukti lengkap, dan tidak ada perubahan harga yang menunggu.

Sisa budget hanya berubah pada tahap 2 dan 5, saat harga pesanan diubah, saat pesanan atau transaksi dihapus, dan saat revisi atau import budget berlaku. Tahap 3 dan 4 hanya memindahkan nilai.

## 2. Jenis kebutuhan

| Jenis | Item di Master Item | Pengajuan | Tampilan budget | QC |
|---|---|---|---|---|
| Material | Ada | Pilih item; kategori otomatis | 3 level | Ya |
| Subkon Purlog (`subkon_qc`) | Ada | Pilih item; kategori otomatis | 3 level | Tidak |
| Upah | Tidak ada | Tulis pekerjaan dan harga; kategori otomatis | 1 baris | Tidak |
| Subkon PM | Tidak ada | Tulis pekerjaan dan harga; kategori otomatis | 1 baris | Tidak |

Kategori budget Material dan Subkon Purlog mengikuti LV2 dan LV3 Mekari itemnya. Jika kategori itu belum ada di budget proyek, itemnya tidak bisa diajukan sampai kategorinya ditambahkan lewat revisi budget.

Upah dan Subkon PM otomatis dan tampil satu baris hanya jika proyek punya tepat satu kategori untuk jenis itu.

## 3. CRUD per tab

| Tab | Buat | Lihat | Ubah | Hapus |
|---|---|---|---|---|
| **Pengajuan** | Pemohon, Admin | Pemohon melihat miliknya sendiri. Approver dan Admin melihat semua | Isinya tidak bisa diubah setelah dikirim. Approver atau Admin menyetujui atau menolak | Lihat bagian 4 |
| **Pemesanan** | Otomatis dari Pengajuan | Ya | Harga item, lewat persetujuan, saat Open | Lihat bagian 5 |
| Pembayaran | Pemohon, Admin, saat Open | Ya | Tidak bisa | Dibatalkan oleh Approver atau Admin, hanya saat Open |
| Bukti | Pemohon, Admin, saat Open | Ya | Tidak bisa | Hanya saat Open |
| **QC** | Pemohon, QC, Admin | Ya | Approver atau Admin menyetujui, mengembalikan, atau membatalkan persetujuan | Admin, sebagai satu transaksi (bagian 5) |
| Ketidaksesuaian barang | Pemohon, QC, Admin | Ya | Semua peran menandai prosesnya. Retur dan potong tagihan hanya diselesaikan Approver atau Admin | Tidak bisa |
| **Budgeting** | Import Excel: Admin langsung, Pemohon lewat persetujuan | Ya | Pemohon atau Admin mengusulkan revisi, Approver atau Admin memutuskan | Diganti lewat import ulang (bagian 6) |
| **Master Item** | Admin, lewat import Excel | Admin | Lewat import, atau ubah status aktif | Upah, Subkon PM, dan item tanpa Mekari ID. Item lain cukup dinonaktifkan |
| **Admin: Proyek** | Admin | Admin, termasuk yang nonaktif | Kode, nama, dan status aktif | Tidak bisa; gunakan nonaktif |
| **Admin: Akses** | Admin | Admin | Aktif atau nonaktif | Belum ada; gunakan nonaktif |

## 4. Aksi untuk Pengajuan yang dicentang

Kotak centang muncul untuk Pemohon di pengajuannya sendiri, dan untuk Admin di semua pengajuan. Aksi hanya muncul jika berlaku untuk semua yang dicentang.

| Yang dicentang | Aksi |
|---|---|
| Semua Ditolak atau Dibatalkan | **Ajukan ulang** (satu per satu) dan **Hapus** |
| Semua Menunggu | **Batalkan** |
| Semua Disetujui | Tidak ada. Pesanannya dikelola di tab Pemesanan |
| Campuran | Tidak ada, kecuali tombol untuk menyisakan yang bisa dihapus saja |

- **Ajukan ulang** menyalin itemnya ke form sebagai pengajuan baru. Item yang sudah tidak ada di Master Item dilewati. Harga memakai harga pengajuan lama, jadi perlu diperiksa.
- **Setujui** dan **Tolak** hanya lewat Detail, karena persetujuan langsung memakai budget.

## 5. Menghapus atau mengoreksi transaksi

| Kebutuhan | Yang dipakai | Hasil |
|---|---|---|
| Penerimaan QC salah dan belum disetujui | **Kembalikan** di QC | Jumlahnya bisa dicatat ulang. Budget tidak berubah |
| Penerimaan QC salah dan sudah disetujui | **Batalkan persetujuan** di QC | Nilai kembali dari Aktual ke Komitmen |
| Barang kurang atau diretur dan uangnya kembali | Catat **ketidaksesuaian** dengan tindak lanjut Retur atau Potong tagihan, lalu Approver menandai selesai | Nilainya kembali ke sisa budget dan jumlahnya tidak bisa diterima lagi. Tidak bisa dibatalkan |
| Pembayaran salah catat saat Need Review | Approver **mengembalikan** ke Open, lalu membatalkan pembayarannya | Pembayaran bisa dicatat ulang |
| Pesanan batal, tanpa pembayaran aktif, riwayat QC, atau nilai Aktual | **Hapus Pemesanan** (Pemohon pemilik atau Approver) | Komitmen dilepas dan Pengajuan dibatalkan |
| Transaksi dummy atau salah total, di status apa pun | **Hapus transaksi** di QC atau Pemesanan (Admin) | Seluruh rantai dibatalkan sekaligus |
| Pengajuan ditolak atau dibatalkan masih memenuhi daftar | Centang di Pengajuan, lalu **Hapus** (Pemohon pembuatnya atau Admin) | Hilang dari daftar. Budget tidak berubah. Datanya tetap ada di database |

Jika Pemesanan dihapus, Pengajuannya ikut **Dibatalkan**, karena satu Pengajuan hanya menghasilkan satu Pemesanan. Kalau barangnya masih dibutuhkan, pakai **Ajukan ulang**. Detail Pengajuan menampilkan apa yang terjadi, fasenya, waktu, pelaku, dan alasannya.

**Hapus transaksi** bekerja sebagai berikut:

1. Admin melihat dampaknya: item, QC, pembayaran, dan nilai yang kembali ke budget.
2. Admin mengisi alasan.
3. QC, pembayaran, perubahan harga yang menunggu, Pemesanan, dan Pengajuan dibatalkan dalam satu langkah. Nilai Aktual dan Komitmennya kembali ke sisa budget. Jika satu bagian gagal, semuanya batal.

Tombol ini menghapus **satu pesanan penuh**, termasuk item lain di pesanan yang sama. Data tetap ada di database dengan tanda batal, alasan, dan catatan audit, tetapi tidak dapat dipulihkan dari RBCost. File foto dan bukti di Storage tidak dihapus.

Pembatalan pembayaran di sini hanya mengubah catatan RBCost. Uang yang sudah ditransfer ke vendor harus diurus di luar RBCost.

## 6. Import dan revisi budget

**Import** (Pemohon atau Admin, di tab Budgeting) membaca sheet `Material (Rencana)` dan `Upah+SubkonPM (Rencana)`.

- Material dan Subkon Purlog masuk ke 3 level kategori Mekari. Keramik dicocokkan lewat lantai atau dinding dan kodenya, misalnya "lantai L9".
- Upah dan Subkon PM masing-masing satu kategori. Rincian pekerjaannya tampil di detail kategori.
- Item dengan qty 0 dilewati.
- Budget hanya bisa disimpan jika jumlahnya sama dengan total di Excel dan semua item bernilai sudah punya kategori.
- **Admin:** budget langsung berlaku. **Pemohon:** budget awal dan import ulang menjadi draft, lalu disetujui atau ditolak Approver atau Admin lewat **Lihat pratinjau**.
- Import ulang mengganti seluruh budget proyek dan boleh dilakukan walaupun transaksi sudah berjalan. Aktual, Komitmen, dan riwayatnya tidak berubah.
- Import ulang ditolak jika kategori yang sudah punya Aktual atau Komitmen tidak ada di budget baru, atau budget barunya lebih kecil dari yang sudah terpakai. Ini diperiksa lagi saat draft disetujui.
- Pengajuan yang masih menunggu belum tercatat di Komitmen, jadi tidak menahan import. Jika budgetnya hilang atau tidak cukup lagi, pratinjau menampilkan peringatan berisi nomor, pemohon, item, dan nilainya. Pengajuan itu tidak bisa disetujui sampai budgetnya ditambah.
- Kategori yang tidak ada di budget baru dan belum terpakai dihapus. Jika masih punya riwayat Pengajuan atau revisi, kategorinya tetap ada dengan budget Rp 0.
- Import tidak bisa dilakukan selama ada usulan revisi yang menunggu. Selama draft menunggu, revisi lain juga dikunci, tetapi Pengajuan dan Pemesanan tetap berjalan.

**Revisi** ada tiga jenis: ubah nilai, pindahkan ke kategori lain, dan tambah kategori baru. Semuanya wajib beralasan dan baru berlaku setelah disetujui.

- Nilai baru tidak boleh di bawah Aktual + Komitmen. Ini diperiksa lagi saat disetujui.
- Pengusul tidak dapat menyetujui usulannya sendiri, kecuali Admin.
- Jika budget kategori sudah berubah sejak diusulkan, usulan ubah nilai harus ditolak dan dibuat ulang.

**Detail kategori** (klik nama kategori di tab Budgeting) dibaca dari atas ke bawah:

1. **Angka:** Budget − Aktual − Komitmen = Sisa.
2. **Transaksi:** Pemesanan yang memakai budget ini, terbaru di atas. Totalnya sama dengan Aktual dan Komitmen di atas. Klik nomornya untuk membuka detail Pemesanan.
3. **Menunggu persetujuan:** Pengajuan yang belum disetujui, jadi belum mengurangi Sisa. Hanya tampil jika ada.
4. **Rencana di RAB:** barang atau pekerjaan yang membentuk budget. Untuk Material dan Subkon Purlog ada Terpakai dan Sisa per barang, dipasangkan lewat produk yang sama. Daftar yang lebih dari 10 baris dilipat.
5. **Transaksi yang sudah dihapus:** dilipat dan tidak dihitung.

Transaksi yang produknya tidak ada di RAB diberi keterangan "tidak ada di RAB". Pada budget lama yang itemnya belum menyimpan produk, keterangannya "belum terhubung ke item RAB" sampai budget di-import ulang. Upah dan Subkon PM tidak dipasangkan per pekerjaan karena keterangannya ditulis manual.

## 7. Status proyek

Admin menonaktifkan atau mengaktifkan proyek di tab Admin.

- Proyek hanya bisa dinonaktifkan jika tidak ada Pengajuan atau revisi budget yang menunggu, dan semua Pemesanannya sudah Closed.
- Barang yang belum selesai di QC tidak menghalangi, tetapi nilai Komitmennya ditampilkan dulu sebagai peringatan.
- Proyek nonaktif tidak tampil di pilihan proyek dan tidak menerima Pengajuan baru. Datanya tetap ada dan proyeknya bisa diaktifkan lagi.

**Belum tersedia:** Kalkulator. Menunya disembunyikan sampai fiturnya dibuat.

## 8. Migration yang terkait

Status diperiksa di database live pada 2 Januari 2027.

| File | Fungsi | Status |
|---|---|---|
| `20261231090000_nonqc_actual_on_close.sql` | Biaya tanpa QC menjadi Aktual saat Closed | Sudah berjalan |
| `20261231100000_release_commitment_on_order_delete.sql` | Komitmen dilepas saat Pemesanan dihapus | Sudah berjalan |
| `20261231110000_toggle_master_item_status.sql` | Aktifkan atau nonaktifkan Master Item | Sudah berjalan |
| `20261231120000_delete_non_mekari_items.sql` | Hapus item tanpa Mekari ID | Sudah berjalan |
| `20261231130000_allow_delete_service_items.sql` | Hapus item Upah dan Subkon PM | Sudah berjalan |
| `20261231150000_fix_order_money_rules.sql` | Pembulatan harga, syarat tutup, kunci pembayaran, retur dan potong tagihan, peran QC, dan Hapus transaksi | Sudah berjalan |
| `20261231160000_budget_import_and_revision.sql` | Import dan revisi budget. Transfer tanpa persetujuan ditutup | Sudah berjalan |
| `20261231170000_project_status.sql` | Aktifkan atau nonaktifkan proyek | Sudah berjalan |
| `20261231180000_delete_closed_requests.sql` | Hapus Pengajuan ditolak atau dibatalkan dari daftar | Sudah berjalan |
| `20261231190000_request_closing_details.sql` | Waktu, pelaku, dan fase saat Pengajuan ditolak atau dibatalkan | Sudah berjalan |
| `20261231200000_match_request_category.sql` | Kategori budget Pengajuan mengikuti kategori Mekari itemnya | Sudah berjalan |
| `20261231210000_budget_reimport_draft.sql` | Import budget oleh Pemohon lewat draft, dan import ulang untuk proyek yang sudah berjalan | Sudah berjalan |
| `20270102090000_budget_import_pending_requests.sql` | Pratinjau import menyertakan Pengajuan yang masih menunggu, untuk peringatan | Sudah berjalan |
| `20270102100000_budget_detail_item_transactions.sql` | Detail kategori: produk per item RAB dan Pengajuan yang menunggu | Sudah berjalan |

Perbarui kolom Status setiap kali ada file yang dijalankan.

## 9. Status uji

Diperiksa pada 2 Januari 2027. **Sudah** berarti jejaknya ada di database live (proyek TEST-001 atau TEST-002). **Belum** berarti baru lulus tes otomatis dan masih perlu dicoba di browser.

| Bagian | Sudah | Belum |
|---|---|---|
| 1. Alur transaksi | Pengajuan sampai QC di kedua proyek | – |
| 2. Jenis kebutuhan | Kategori otomatis untuk Material | Pengajuan Upah dan Subkon Purlog dengan aturan terbaru |
| 3. CRUD per tab | Ubah harga, pembayaran, bukti, QC, status Master Item | Peran QC, karena belum ada akun dengan peran ini |
| 4. Pengajuan dicentang | Hapus | Tolak lalu Ajukan ulang |
| 5. Koreksi transaksi | Hapus transaksi, batalkan persetujuan QC, potong tagihan | Retur; kembalikan pesanan ke Open |
| 6. Import dan revisi budget | Ubah nilai, pindah antar kategori, tambah kategori; draft import dikirim, dibatalkan, ditolak, dan disetujui | Peringatan Pengajuan tanpa budget; import ulang oleh Admin |
| 7. Status proyek | Nonaktifkan dan aktifkan lagi | – |

Tiga hal berikut tidak meninggalkan jejak di database, jadi hanya bisa dipastikan di layar:

- [ ] Ajukan ulang menyalin isi Pengajuan lama ke form.
- [ ] Import ditolak jika kategori yang sudah punya Komitmen atau Aktual tidak ada di budget baru, atau nilainya lebih kecil dari yang sudah terpakai.
- [ ] Kolom jumlah pembayaran di Pemesanan menampilkan titik ribuan saat diketik.

Pindahkan isi kolom Belum ke Sudah setelah dicoba, dan perbarui tanggalnya.
