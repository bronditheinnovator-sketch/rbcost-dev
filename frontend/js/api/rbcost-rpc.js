/**
 * Katalog terpusat nama RPC `public.rbcost_*` untuk RBCost v2.
 * Ditambahkan bertahap seiring migrasi SQL selesai dibangun.
 */

export const RBC_RPC = Object.freeze({
  // Tahap A2: Sesi, Proyek, Akses, & Budget Awal.
  SESI: 'rbcost_sesi',
  SIMPAN_PROYEK: 'rbcost_simpan_proyek',
  SIMPAN_AKSES_PROYEK: 'rbcost_simpan_akses_proyek',
  DAFTAR_AKSES_PROYEK: 'rbcost_daftar_akses_proyek',
  DAFTAR_BUDGET: 'rbcost_daftar_budget',
  TRANSFER_BUDGET: 'rbcost_transfer_budget'
});
