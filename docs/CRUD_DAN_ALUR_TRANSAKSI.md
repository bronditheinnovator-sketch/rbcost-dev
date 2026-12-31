# CRUD per tab dan alur transaksi RBCost

Panduan ini menjelaskan apa yang bisa dibuat, dilihat, diubah, dan dihapus di setiap tab, serta pengaruhnya ke budget. Disusun dari kode di repo per 31 Desember 2026. Beberapa fungsi di database live tidak tersimpan di repo dan bisa sedikit berbeda.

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

Sisa budget hanya berubah pada tahap 2 dan 5, saat harga pesanan diubah, dan saat pesanan atau transaksi dihapus. Tahap 3 dan 4 hanya memindahkan nilai.

## 2. Jenis kebutuhan

| Jenis | Item di Master Item | Pengajuan | Tampilan budget | QC |
|---|---|---|---|---|
| Material | Ada | Pilih item dan kategori | 3 level | Ya |
| Subkon Purlog (`subkon_qc`) | Ada | Pilih item dan kategori | 3 level | Tidak |
| Upah | Tidak ada | Tulis pekerjaan dan harga; kategori otomatis | 1 baris | Tidak |
| Subkon PM | Tidak ada | Tulis pekerjaan dan harga; kategori otomatis | 1 baris | Tidak |

Upah dan Subkon PM otomatis dan tampil satu baris hanya jika proyek punya tepat satu kategori untuk jenis itu.

## 3. CRUD per tab

| Tab | Buat | Lihat | Ubah | Hapus |
|---|---|---|---|---|
| **Pengajuan** | Pemohon, Admin | Ya | Isinya tidak bisa. Approver atau Admin menyetujui atau menolak | Dibatalkan, hanya saat masih Menunggu |
| **Pemesanan** | Otomatis dari Pengajuan | Ya | Harga item, lewat persetujuan, saat Open | Lihat bagian 4 |
| Pembayaran | Pemohon, Admin, saat Open | Ya | Tidak bisa | Dibatalkan oleh Approver atau Admin, hanya saat Open |
| Bukti | Pemohon, Admin, saat Open | Ya | Tidak bisa | Hanya saat Open |
| **QC** | Pemohon, QC, Admin | Ya | Approver atau Admin menyetujui, mengembalikan, atau membatalkan persetujuan | Admin, sebagai satu transaksi (bagian 4) |
| Ketidaksesuaian barang | Pemohon, QC, Admin | Ya | Semua peran menandai prosesnya. Retur dan potong tagihan hanya diselesaikan Approver atau Admin | Tidak bisa |
| **Budgeting** | Belum ada | Ya | Belum ada | Belum ada |
| **Master Item** | Admin, lewat import Excel | Admin | Lewat import, atau ubah status aktif | Upah, Subkon PM, dan item tanpa Mekari ID. Item lain cukup dinonaktifkan |
| **Admin: Proyek** | Admin | Admin | Kode dan nama | Belum ada |
| **Admin: Akses** | Admin | Admin | Aktif atau nonaktif | Belum ada; gunakan nonaktif |
| **Kalkulator** | Belum ada | Belum ada | Belum ada | Belum ada |

## 4. Menghapus atau mengoreksi transaksi

| Kebutuhan | Yang dipakai | Hasil |
|---|---|---|
| Penerimaan QC salah dan belum disetujui | **Kembalikan** di QC | Jumlahnya bisa dicatat ulang. Budget tidak berubah |
| Penerimaan QC salah dan sudah disetujui | **Batalkan persetujuan** di QC | Nilai kembali dari Aktual ke Komitmen |
| Barang kurang atau diretur dan uangnya kembali | Catat **ketidaksesuaian** dengan tindak lanjut Retur atau Potong tagihan, lalu Approver menandai selesai | Nilainya kembali ke sisa budget dan jumlahnya tidak bisa diterima lagi. Tidak bisa dibatalkan |
| Pembayaran salah catat saat Need Review | Approver **mengembalikan** ke Open, lalu membatalkan pembayarannya | Pembayaran bisa dicatat ulang |
| Pesanan batal, tanpa pembayaran aktif, riwayat QC, atau nilai Aktual | **Hapus Pemesanan** (Pemohon pemilik atau Approver) | Komitmen dilepas dan Pengajuan dibatalkan |
| Transaksi dummy atau salah total, di status apa pun | **Hapus transaksi** di QC atau Pemesanan (Admin) | Seluruh rantai dibatalkan sekaligus |

**Hapus transaksi** bekerja sebagai berikut:

1. Admin melihat dampaknya: item, QC, pembayaran, dan nilai yang kembali ke budget.
2. Admin mengisi alasan.
3. QC, pembayaran, perubahan harga yang menunggu, Pemesanan, dan Pengajuan dibatalkan dalam satu langkah. Nilai Aktual dan Komitmennya kembali ke sisa budget. Jika satu bagian gagal, semuanya batal.

Tombol ini menghapus **satu pesanan penuh**, termasuk item lain di pesanan yang sama. Data tetap ada di database dengan tanda batal, alasan, dan catatan audit, tetapi tidak dapat dipulihkan dari RBCost. File foto dan bukti di Storage tidak dihapus.

Pembatalan pembayaran di sini hanya mengubah catatan RBCost. Uang yang sudah ditransfer ke vendor harus diurus di luar RBCost.

## 5. Yang belum tersedia

1. **Mengisi budget dari aplikasi.** Rencana: import dari Excel. Tanpa budget, proyek baru tidak bisa memakai Pengajuan.
2. **Menonaktifkan proyek**, termasuk proyek uji.
3. **Revisi dan transfer budget dari layar.** Fungsi transfer sudah ada di database, tetapi belum dipakai.
4. **Kalkulator.** Halamannya masih kosong.

## 6. Migration yang terkait

| File | Fungsi |
|---|---|
| `20261231090000_nonqc_actual_on_close.sql` | Biaya tanpa QC menjadi Aktual saat Closed |
| `20261231100000_release_commitment_on_order_delete.sql` | Komitmen dilepas saat Pemesanan dihapus |
| `20261231110000_toggle_master_item_status.sql` | Aktifkan atau nonaktifkan Master Item |
| `20261231120000_delete_non_mekari_items.sql` | Hapus item tanpa Mekari ID |
| `20261231130000_allow_delete_service_items.sql` | Hapus item Upah dan Subkon PM |
| `20261231150000_fix_order_money_rules.sql` | Pembulatan harga, syarat tutup, kunci pembayaran, retur dan potong tagihan, peran QC, dan Hapus transaksi |

File di repo tidak membuktikan bahwa migration sudah dijalankan di database live.
