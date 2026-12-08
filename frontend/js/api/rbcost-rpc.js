/**
 * Katalog terpusat seluruh RPC `public.rbcost_uji_*` yang tercatat di RBCost_Context_Handoff.md §6.
 */

export const RBC_RPC = Object.freeze({
  // Sesi & Akun
  SESI: 'rbcost_uji_sesi',
  AKUN: 'rbcost_uji_akun',
  SIMPAN_AKUN: 'rbcost_uji_simpan_akun',
  HAPUS_AKUN: 'rbcost_uji_hapus_akun',

  // Proyek & Katalog
  RINGKASAN_PROYEK: 'rbcost_uji_ringkasan_proyek',
  KATALOG: 'rbcost_uji_katalog',
  SIMPAN_PROYEK: 'rbcost_uji_simpan_proyek',
  SIMPAN_PENGATURAN_PROYEK: 'rbcost_uji_simpan_pengaturan_proyek',
  AUDIT_PROYEK: 'rbcost_uji_audit_proyek',
  RINCIAN_TRANSAKSI: 'rbcost_uji_rincian_transaksi',

  // Tahap 1: Pengajuan
  DAFTAR_PR: 'rbcost_uji_daftar_pr',
  AKSI_PR: 'rbcost_uji_aksi_pr',
  SETUJUI_TERKINI: 'rbcost_uji_setujui_terkini',
  HAPUS_PR: 'rbcost_uji_hapus_pr',
  LOG_HAPUS_PR: 'rbcost_uji_log_hapus_pr',

  // Dokumen & Bukti
  DOKUMEN_DAFTAR: 'rbcost_uji_dokumen_daftar',
  DOKUMEN_DETAIL: 'rbcost_uji_dokumen_detail',
  DOKUMEN_SIMPAN: 'rbcost_uji_dokumen_simpan',
  BUKTI_AKSI: 'rbcost_uji_bukti_aksi',
  LAMPIRAN_HAPUS: 'rbcost_uji_lampiran_hapus',

  // Tahap 2: Pemesanan, Harga, Pembayaran
  PEMESANAN_DAFTAR: 'rbcost_uji_pemesanan_daftar',
  PEMESANAN_REVIEW: 'rbcost_uji_pemesanan_review',
  BUKTI_PEMESANAN_DAFTAR: 'rbcost_uji_bukti_pemesanan_daftar',
  HARGA_USUL: 'rbcost_uji_harga_usul',
  HARGA_AKSI: 'rbcost_uji_harga_aksi',
  HARGA_KONDISI: 'rbcost_uji_harga_kondisi',
  HARGA_RIWAYAT: 'rbcost_uji_harga_riwayat',
  HARGA_PEMESANAN: 'rbcost_uji_harga_pemesanan',
  PEMBAYARAN_AKSI: 'rbcost_uji_pembayaran_aksi',

  // Tahap 3: QC
  QC_DAFTAR: 'rbcost_uji_qc_daftar',
  QC_CATAT: 'rbcost_uji_qc_catat',
  FOTO_ITEM: 'rbcost_uji_foto_item',

  // Tahap 4: Budgeting & Impor
  KELOLA_BUDGET: 'rbcost_uji_kelola_budget',
  IMPORT_BUDGET: 'rbcost_uji_import_budget',
  IMPORT_KATALOG: 'rbcost_uji_import_katalog',
  RIWAYAT_IMPORT_BUDGET: 'rbcost_uji_riwayat_import_budget',
  HAPUS_BUDGET_KATEGORI: 'rbcost_uji_hapus_budget_kategori',
  AJUKAN_REVISI_KATEGORI: 'rbcost_uji_ajukan_revisi_kategori',
  AKSI_REVISI_KATEGORI: 'rbcost_uji_aksi_revisi_kategori',
  REVIEW_REVISI_KATEGORI: 'rbcost_uji_review_revisi_kategori',
  DAFTAR_REVISI_KATEGORI: 'rbcost_uji_daftar_revisi_kategori',
  MASTER_IMPOR: 'rbcost_uji_master_impor',
  SIMPAN_MASTER_IMPOR: 'rbcost_uji_simpan_master_impor',
  RIWAYAT_MASTER_IMPOR: 'rbcost_uji_riwayat_master_impor'
});
