/**
 * Katalog terpusat nama RPC `public.rbcost_*` untuk RBCost v2.
 * Ditambahkan bertahap seiring migrasi SQL selesai dibangun.
 */

export const RBC_RPC = Object.freeze({
  // Tahap A2: Sesi, Proyek, Akses, & Budget Awal.
  SESI: 'rbcost_sesi',
  SIMPAN_PROYEK: 'rbcost_simpan_proyek',
  DAFTAR_PROYEK_ADMIN: 'rbcost_daftar_proyek_admin',
  UBAH_STATUS_PROYEK: 'rbcost_ubah_status_proyek',
  SIMPAN_AKSES_PROYEK: 'rbcost_simpan_akses_proyek',
  DAFTAR_AKSES_PROYEK: 'rbcost_daftar_akses_proyek',
  DAFTAR_BUDGET: 'rbcost_daftar_budget',
  DETAIL_BUDGET_KATEGORI: 'rbcost_detail_budget_kategori',
  DAFTAR_PRODUK_ADMIN: 'rbcost_daftar_produk_admin',
  IMPORT_PRODUK: 'rbcost_import_produk',
  HAPUS_PRODUK: 'rbcost_hapus_produk',
  UBAH_STATUS_PRODUK: 'rbcost_ubah_status_produk',
  IMPORT_MASTER_ITEM_V79: 'rbcost_import_master_item_v79',
  // Budget: import awal oleh Admin, lalu revisi dengan persetujuan.
  IMPORT_BUDGET: 'rbcost_import_budget',
  AJUKAN_IMPORT_BUDGET: 'rbcost_ajukan_import_budget',
  PRATINJAU_IMPORT_BUDGET: 'rbcost_pratinjau_import_budget',
  DAFTAR_REVISI_BUDGET: 'rbcost_daftar_revisi_budget',
  AJUKAN_REVISI_BUDGET: 'rbcost_ajukan_revisi_budget',
  PUTUSKAN_REVISI_BUDGET: 'rbcost_putuskan_revisi_budget',
  // Tahap 1: Pengajuan.
  PENGAJUAN_DATA: 'rbcost_pengajuan_data',
  DAFTAR_PENGAJUAN: 'rbcost_daftar_pengajuan',
  SIMPAN_PENGAJUAN: 'rbcost_simpan_pengajuan',
  AKSI_PENGAJUAN: 'rbcost_aksi_pengajuan',
  HAPUS_PENGAJUAN: 'rbcost_hapus_pengajuan',
  // Tahap 2: Pemesanan.
  DAFTAR_PEMESANAN: 'rbcost_daftar_pemesanan',
  DETAIL_PEMESANAN: 'rbcost_detail_pemesanan',
  TAMBAH_PEMBAYARAN: 'rbcost_tambah_pembayaran',
  CATAT_BUKTI_PEMESANAN: 'rbcost_catat_bukti_pemesanan',
  HAPUS_BUKTI_PEMESANAN: 'rbcost_hapus_bukti_pemesanan',
  HAPUS_PEMESANAN: 'rbcost_hapus_pemesanan',
  HAPUS_RIWAYAT_PEMBAYARAN: 'rbcost_hapus_riwayat_pembayaran',
  AJUKAN_REVIEW_PEMESANAN: 'rbcost_ajukan_review_pemesanan',
  PUTUSKAN_REVIEW_PEMESANAN: 'rbcost_putuskan_review_pemesanan',
  AJUKAN_PERUBAHAN_HARGA: 'rbcost_ajukan_perubahan_harga',
  PUTUSKAN_PERUBAHAN_HARGA: 'rbcost_putuskan_perubahan_harga',
  DAFTAR_PERUBAHAN_HARGA: 'rbcost_daftar_perubahan_harga',
  RINGKASAN_PERUBAHAN_HARGA: 'rbcost_ringkasan_perubahan_harga',
  // Admin: batalkan QC, pembayaran, Pemesanan, dan Pengajuan sekaligus.
  DAMPAK_HAPUS_TRANSAKSI: 'rbcost_dampak_hapus_transaksi',
  HAPUS_TRANSAKSI: 'rbcost_hapus_transaksi',

  // Tahap 3: QC / penerimaan bertahap.
  DAFTAR_QC: 'rbcost_daftar_qc',
  CATAT_PENERIMAAN_QC: 'rbcost_catat_penerimaan_qc',
  CATAT_FOTO_PENERIMAAN_QC: 'rbcost_catat_foto_penerimaan_qc',
  PUTUSKAN_PENERIMAAN_QC: 'rbcost_putuskan_penerimaan_qc',
  CATAT_KETIDAKSESUAIAN_QC: 'rbcost_catat_ketidaksesuaian_qc',
  PERBARUI_KETIDAKSESUAIAN_QC: 'rbcost_perbarui_ketidaksesuaian_qc',
  CATAT_FOTO_KETIDAKSESUAIAN_QC: 'rbcost_catat_foto_ketidaksesuaian_qc'
});
