/**
 * Aturan bisnis untuk modul Pengajuan (Tahap 1).
 * Sumber: pratinjau-pengajuan-rbcost.html & RBCost_Context_Handoff.md §4.2
 */

export const SERVICE_GROUPS = new Set(['Upah', 'Subkon PM']);
export const SERVICE_PRODUCT_CODES = new Set(['UJI-GROUP-UPAH', 'UJI-GROUP-SUBKON-PM']);

/**
 * Mengecek apakah item pengajuan termasuk jasa khusus (Upah atau Subkon PM).
 */
export function isServiceGroupItem({ group = '', productCode = '' } = {}) {
  return SERVICE_GROUPS.has(String(group).trim()) ||
    SERVICE_PRODUCT_CODES.has(String(productCode).trim().toUpperCase());
}

/**
 * Memvalidasi satu baris kebutuhan sebelum masuk keranjang pengajuan.
 */
export function validateRequestItem(item) {
  const name = String(item?.name || '').trim();
  const qty = Number(item?.qty);
  const price = Number(item?.price);
  const description = String(item?.description || '').trim();
  const isService = isServiceGroupItem({ group: item?.group, productCode: item?.productCode });

  if (!name) {
    return { ok: false, reason: 'Produk atau biaya wajib dipilih.' };
  }
  if (!Number.isFinite(qty) || qty <= 0) {
    return { ok: false, reason: 'Jumlah harus lebih dari 0.' };
  }
  if (!Number.isFinite(price) || price <= 0) {
    return { ok: false, reason: 'Harga satuan harus lebih dari 0.' };
  }
  if (isService && (description.length < 3 || description.length > 300)) {
    return { ok: false, reason: 'Keterangan pekerjaan Upah/Subkon PM wajib 3–300 karakter.' };
  }

  return { ok: true, isService };
}

/**
 * Menghitung total nilai pengajuan dari daftar item.
 */
export function calculateRequestTotal(items = []) {
  return items.reduce((sum, item) => sum + Number(item.qty || 0) * Number(item.price || 0), 0);
}
