/**
 * Aturan bisnis untuk modul Pemesanan (Tahap 2).
 * Sumber: pratinjau-pemesanan-terbaru.html & RBCost_Context_Handoff.md §4.3
 */

export const REQUIRED_ORDER_DOCS = ['dana', 'transfer', 'kuitansi'];
export const ALLOWED_DOC_MIME = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf'
]);
export const MAX_DOC_BYTES = 10 * 1024 * 1024;

export function totalOrderActual(items = []) {
  return items.reduce((sum, item) => sum + Number(item.qty || 0) * Number(item.actualPrice ?? item.actual ?? 0), 0);
}

export function totalOrderPaid(payments = []) {
  return payments
    .filter((p) => !p.cancelled)
    .reduce((sum, p) => sum + Number(p.amount || 0), 0);
}

export function hasAllRequiredDocs(files = {}) {
  return REQUIRED_ORDER_DOCS.every((key) => Array.isArray(files[key]) && files[key].length > 0);
}

/**
 * Menentukan status otomatis Pemesanan (kecuali sudah Closed).
 */
export function deriveOrderStatus(order) {
  if (order?.status === 'closed') return 'closed';
  const total = totalOrderActual(order?.items);
  const paid = totalOrderPaid(order?.payments);
  const hasPendingPrice = Boolean(order?.hasPendingPriceChange);
  const docsReady = hasAllRequiredDocs(order?.files);

  return total > 0 && paid === total && docsReady && !hasPendingPrice ? 'review' : 'open';
}

/**
 * Validasi edit harga transaksi: tidak boleh <= 0, wajib alasan, dan nilai pesanan
 * tidak boleh turun di bawah jumlah yang sudah terbayar ke vendor.
 */
export function validateOrderPriceEdit({ item, newUnitPrice, reason, totalOtherItems, totalPaid }) {
  const price = Number(newUnitPrice);
  const cleanReason = String(reason || '').trim();
  const qty = Number(item?.qty || 0);

  if (!Number.isFinite(price) || price <= 0) {
    return { ok: false, reason: 'Harga satuan transaksi harus lebih dari 0.' };
  }
  if (cleanReason.length < 3) {
    return { ok: false, reason: 'Alasan perubahan harga wajib diisi minimal 3 karakter.' };
  }

  const nextTotal = Number(totalOtherItems || 0) + qty * price;
  if (nextTotal < Number(totalPaid || 0)) {
    return { ok: false, reason: 'Total transaksi tidak boleh lebih kecil dari jumlah yang sudah terbayar.' };
  }

  return { ok: true, nextTotal };
}

/**
 * Validasi file bukti transaksi (maks. 10 MB, JPG/PNG/WebP/PDF).
 */
export function validateEvidenceFile(file) {
  if (!file) return { ok: false, reason: 'File tidak ditemukan.' };
  if (!ALLOWED_DOC_MIME.has(file.type)) {
    return { ok: false, reason: 'Format file harus JPG, PNG, WebP, atau PDF.' };
  }
  if (Number(file.size || 0) > MAX_DOC_BYTES) {
    return { ok: false, reason: 'Ukuran file maksimal 10 MB.' };
  }
  return { ok: true };
}
