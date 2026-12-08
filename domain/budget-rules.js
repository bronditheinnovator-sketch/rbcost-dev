/**
 * Aturan bisnis untuk modul Budgeting (Tahap 4).
 * Sumber: RBCost-Pratinjau-Persetujuan-Budget.html, revision-quantity-design notes di Handoff §4.1
 */

export function calculateAvailableBalance(category) {
  const budget = Number(category?.value || 0);
  const actual = Number(category?.actual || 0);
  const committed = Number(category?.committed || 0);
  return budget - actual - committed;
}

/**
 * Menghitung harga rata-rata aman tanpa pembagian dengan nol (`budget_item` hanya simpan qty & nilai).
 */
export function safeAverageUnitPrice(totalValue, qty) {
  const q = Number(qty || 0);
  if (!Number.isFinite(q) || q <= 0) return 0;
  return Number(totalValue || 0) / q;
}

/**
 * Validasi transfer seimbang antar kategori (maksimal sebesar sisa kategori sumber).
 */
export function validateBudgetTransfer({ fromCategory, toCategory, amount, reason }) {
  const amt = Number(amount);
  const cleanReason = String(reason || '').trim();

  if (!fromCategory || !toCategory || fromCategory.id === toCategory.id) {
    return { ok: false, reason: 'Pilih dua kategori yang berbeda.' };
  }
  if (!Number.isFinite(amt) || amt <= 0) {
    return { ok: false, reason: 'Jumlah transfer harus lebih dari 0.' };
  }

  const maxTransfer = Math.max(0, calculateAvailableBalance(fromCategory));
  if (amt > maxTransfer) {
    return { ok: false, reason: 'Jumlah transfer melebihi sisa kategori sumber.', maxTransfer };
  }
  if (!cleanReason) {
    return { ok: false, reason: 'Alasan transfer wajib diisi.' };
  }

  return { ok: true, maxTransfer };
}

/**
 * Mengecek apakah permintaan revisi budget sudah kedaluwarsa (`stale`) karena
 * nilai kategori atau total proyek berubah sebelum disetujui.
 */
export function isRevisionRequestStale(request, categories = []) {
  if (!request || request.status !== 'Menunggu' || request.type !== 'revision') return false;
  const cat = categories.find((c) => c.id === request.cat);
  const projectTotal = categories.reduce((sum, c) => sum + Number(c.value || 0), 0);
  return !cat || Number(cat.value) !== Number(request.old) || projectTotal !== Number(request.projectOld);
}
