import test from 'node:test';
import assert from 'node:assert/strict';

import { validateRequestItem, calculateRequestTotal } from '../domain/request-rules.js';
import { validateRejectionReason } from '../domain/rejection-rules.js';
import { deriveOrderStatus, validateOrderPriceEdit, validateEvidenceFile } from '../domain/order-rules.js';
import { isExcludedFromQc, commitmentToActualStage, canApproveQcRecord } from '../domain/qc-rules.js';
import {
  calculateAvailableBalance,
  safeAverageUnitPrice,
  validateBudgetTransfer,
  isRevisionRequestStale
} from '../domain/budget-rules.js';

test('Pengajuan: Upah/Subkon PM wajib keterangan 3-300 karakter', () => {
  const bad = validateRequestItem({
    name: 'Upah',
    group: 'Upah',
    qty: 1,
    price: 2500000,
    description: 'ab'
  });
  assert.equal(bad.ok, false);

  const good = validateRequestItem({
    name: 'Subkon PM',
    productCode: 'UJI-GROUP-SUBKON-PM',
    qty: 1,
    price: 5000000,
    description: 'Pekerjaan pemasangan rangka atap'
  });
  assert.equal(good.ok, true);
  assert.equal(good.isService, true);
  assert.equal(calculateRequestTotal([{ qty: 2, price: 85000 }]), 170000);
});

test('Pemesanan: Open -> Need Review hanya saat lunas, 3 bukti lengkap, dan tanpa pending harga', () => {
  const base = {
    status: 'open',
    items: [{ qty: 10, actual: 85000 }],
    payments: [{ amount: 850000 }],
    files: { dana: [{}], transfer: [{}], kuitansi: [{}] },
    hasPendingPriceChange: false
  };
  assert.equal(deriveOrderStatus(base), 'review');
  assert.equal(deriveOrderStatus({ ...base, hasPendingPriceChange: true }), 'open');
  assert.equal(deriveOrderStatus({ ...base, files: { dana: [{}], transfer: [], kuitansi: [{}] } }), 'open');
});

test('Pemesanan: harga baru tidak boleh membuat total transaksi di bawah jumlah terbayar', () => {
  const rejected = validateOrderPriceEdit({
    item: { qty: 10 },
    newUnitPrice: 40000,
    reason: 'Negosiasi ulang',
    totalOtherItems: 0,
    totalPaid: 500000
  });
  assert.equal(rejected.ok, false);

  const accepted = validateOrderPriceEdit({
    item: { qty: 10 },
    newUnitPrice: 60000,
    reason: 'Diskon vendor',
    totalOtherItems: 0,
    totalPaid: 500000
  });
  assert.equal(accepted.ok, true);
  assert.equal(validateEvidenceFile({ type: 'application/pdf', size: 1024 }).ok, true);
  assert.equal(validateEvidenceFile({ type: 'text/plain', size: 1024 }).ok, false);
});

test('Blocker #1 & #2: Hanya Upah dan Subkon PM dikecualikan dari QC; subkon lain tetap masuk QC', () => {
  assert.equal(isExcludedFromQc({ group: 'Upah' }), true);
  assert.equal(isExcludedFromQc({ group: 'Subkon PM' }), true);
  assert.equal(isExcludedFromQc({ productCode: 'UJI-GROUP-SUBKON-PM' }), true);

  // Subkon biasa (bukan Subkon PM) tidak boleh dikecualikan
  assert.equal(isExcludedFromQc({ group: 'Subkon', categoryName: 'Subkon Baja' }), false);
  assert.equal(isExcludedFromQc({ group: 'Material', categoryName: 'Besi beton' }), false);

  assert.equal(commitmentToActualStage({ group: 'Upah' }), 'on_order_close');
  assert.equal(commitmentToActualStage({ group: 'Subkon', categoryName: 'Subkon Listrik' }), 'on_qc_approve');
  assert.equal(canApproveQcRecord({ orderedQty: 10, approvedSoFar: 8, recordQty: 3 }), false);
  assert.equal(canApproveQcRecord({ orderedQty: 10, approvedSoFar: 8, recordQty: 2 }), true);
});

test('Budgeting: sisa, anti bagi-0, batas transfer, dan deteksi revisi stale', () => {
  const besi = { id: 'besi', value: 12000000, actual: 1000000, committed: 500000 };
  const cat = { id: 'cat', value: 8000000, actual: 0, committed: 0 };

  assert.equal(calculateAvailableBalance(besi), 10500000);
  assert.equal(safeAverageUnitPrice(1000000, 0), 0);

  assert.equal(
    validateBudgetTransfer({ fromCategory: besi, toCategory: cat, amount: 11000000, reason: 'Kurang' }).ok,
    false
  );
  assert.equal(
    validateBudgetTransfer({ fromCategory: besi, toCategory: cat, amount: 2000000, reason: 'Realokasi' }).ok,
    true
  );

  const req = { type: 'revision', status: 'Menunggu', cat: 'cat', old: 8000000, projectOld: 20000000 };
  assert.equal(isRevisionRequestStale(req, [besi, cat]), false);
  assert.equal(
    isRevisionRequestStale(req, [{ ...besi, value: 10000000 }, { ...cat, value: 10000000 }]),
    true
  );
});

test('Pengajuan: alasan penolakan wajib 3–500 karakter setelah trim', () => {
  assert.equal(validateRejectionReason('  ').ok, false);
  assert.equal(validateRejectionReason('ab').ok, false);
  assert.equal(validateRejectionReason('Harga tidak sesuai').ok, true);
  assert.equal(validateRejectionReason('x'.repeat(501)).ok, false);
});

test('QC: Subkon Purlog dikecualikan, subkon lain tetap masuk QC', () => {
  assert.equal(isExcludedFromQc({ group: 'Subkon Purlog' }), true);
  assert.equal(isExcludedFromQc({ categoryName: 'SUBKON-PURLOG' }), true);
  assert.equal(isExcludedFromQc({ group: 'Subkon Atap' }), false);
});

test('Upah: kategori otomatis dan satu baris budget bila hanya ada satu kategori', async () => {
  const { automaticCategory } = await import('../frontend/js/modules/pengajuan.js');
  const { singleLevelCategory } = await import('../frontend/js/modules/budgeting.js');
  const upah = { id: 'u', kelompok: 'UPAH', jenis_item: 'upah' };
  const material = { id: 'm', kelompok: 'MATERIAL', jenis_item: 'material' };
  assert.equal(automaticCategory([upah, material], 'upah'), upah);
  assert.equal(automaticCategory([upah, material], 'material'), null);
  assert.equal(automaticCategory([upah, { ...upah, id: 'u2' }], 'upah'), null);
  assert.equal(automaticCategory([material], 'upah'), null);
  assert.equal(singleLevelCategory([upah, material], 'UPAH'), upah);
  assert.equal(singleLevelCategory([upah, material], 'MATERIAL'), null);
  assert.equal(singleLevelCategory([upah, { ...upah, id: 'u2' }], 'UPAH'), null);
  const purlog = { id: 'p', kelompok: 'SUBKON PURLOG', jenis_item: 'subkon_qc' };
  assert.equal(automaticCategory([purlog], 'subkon_qc'), null);
  assert.equal(singleLevelCategory([purlog], 'Subkon Purlog'), null);
  const { budgetGroupName } = await import('../frontend/js/modules/budgeting.js');
  assert.equal(budgetGroupName({ kelompok: 'Pekerjaan', jenis_item: 'subkon_qc' }), 'Subkon Purlog');
  assert.equal(budgetGroupName(material), 'MATERIAL');
});

test('Hapus transaksi: konfirmasi menampilkan dampak dan mengamankan teks', async () => {
  const { deleteImpactHtml } = await import('../frontend/js/modules/hapus-transaksi.js');
  const html = deleteImpactHtml({
    nomor: 'PR-1', jumlah_qc: 2, jumlah_pembayaran: 1, total_pembayaran: 8000000, dari_aktual: 6000000, dari_komitmen: 2000000, total_kembali: 8000000,
    items: [{ nama_item: '<b>Semen</b>', qty: 10, satuan: 'sak', kategori: 'Semen', nilai: 5000000 }]
  });
  assert.ok(html.includes('&lt;b&gt;Semen&lt;/b&gt;') && !html.includes('<b>Semen'));
  assert.match(html, /Kembali ke sisa budget<\/dt><dd>Rp\s?8\.000\.000/);
});
