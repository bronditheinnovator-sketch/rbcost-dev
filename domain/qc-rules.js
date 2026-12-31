/**
 * Aturan bisnis untuk modul QC / Penerimaan Barang (Tahap 3) & penyelesaian 2 blocker.
 * Sumber: RBCost-Pratinjau-QC.html & RBCost_Context_Handoff.md §4.4, §5
 */

/**
 * [Perbaikan Blocker #1]
 * Upah, Subkon PM, dan Subkon Purlog dikecualikan dari QC barang.
 * Subkon pekerjaan lain TETAP wajib melewati QC.
 */
export function isExcludedFromQc({ group = '', categoryName = '', productCode = '' } = {}) {
  const g = String(group).trim().toLowerCase();
  const c = String(categoryName).trim().toLowerCase();
  const code = String(productCode).trim().toUpperCase();

  if (code === 'UJI-GROUP-UPAH' || code === 'UJI-GROUP-SUBKON-PM') return true;
  if (/^subkon[ -]purlog$/.test(g) || /^subkon[ -]purlog$/.test(c)) return true;
  if (g === 'upah' || g === 'subkon pm' || g === 'subkon-pm') return true;
  if (c === 'upah' || c === 'subkon pm' || c === 'subkon-pm') return true;

  return false;
}

/**
 * [Perbaikan Blocker #2]
 * Menentukan apakah nilai transaksi berpindah dari Komitmen -> Aktual saat Pemesanan ditutup,
 * atau menunggu persetujuan penerimaan di QC.
 */
export function commitmentToActualStage(itemMeta) {
  return isExcludedFromQc(itemMeta) ? 'on_order_close' : 'on_qc_approve';
}

/**
 * Menghitung ringkasan qty penerimaan per item dan memvalidasi agar persetujuan QC
 * tidak melebihi jumlah yang dipesan.
 */
export function summarizeQcItem(orderedQty, records = []) {
  const ordered = Number(orderedQty || 0);
  const approved = records
    .filter((r) => r.status === 'approved')
    .reduce((sum, r) => sum + Number(r.qty || 0), 0);
  const pending = records
    .filter((r) => r.status === 'pending')
    .reduce((sum, r) => sum + Number(r.qty || 0), 0);

  return {
    ordered,
    approved,
    pending,
    remaining: Math.max(0, ordered - approved - pending)
  };
}

export function canApproveQcRecord({ orderedQty, approvedSoFar, recordQty }) {
  const nextTotal = Number(approvedSoFar || 0) + Number(recordQty || 0);
  return Number(recordQty || 0) > 0 && nextTotal <= Number(orderedQty || 0);
}
