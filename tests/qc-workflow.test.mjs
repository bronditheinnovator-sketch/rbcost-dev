import test from 'node:test';
import assert from 'node:assert/strict';

import { isExcludedFromQc, commitmentToActualStage, summarizeQcItem, canApproveQcRecord } from '../domain/qc-rules.js';

test('QC: hanya Upah dan Subkon PM yang dikecualikan', () => {
  assert.equal(isExcludedFromQc({ group: 'Upah' }), true);
  assert.equal(isExcludedFromQc({ group: 'Subkon PM' }), true);
  assert.equal(isExcludedFromQc({ group: 'Subkon', categoryName: 'Subkon Listrik' }), false);
  assert.equal(commitmentToActualStage({ group: 'Material' }), 'on_qc_approve');
});

test('QC: penerimaan parsial menghitung disetujui, menunggu, dan sisa', () => {
  const result = summarizeQcItem(100, [
    { status: 'approved', qty: 35 },
    { status: 'pending', qty: 20 },
    { status: 'returned', qty: 10 }
  ]);
  assert.deepEqual(result, { ordered: 100, approved: 35, pending: 20, remaining: 45 });
});

test('QC: persetujuan tidak boleh melebihi jumlah pesanan', () => {
  assert.equal(canApproveQcRecord({ orderedQty: 100, approvedSoFar: 80, recordQty: 20 }), true);
  assert.equal(canApproveQcRecord({ orderedQty: 100, approvedSoFar: 80, recordQty: 20.0001 }), false);
  assert.equal(canApproveQcRecord({ orderedQty: 100, approvedSoFar: 0, recordQty: 0 }), false);
});

test('QC: hanya retur dan potong tagihan yang mengembalikan nilai ke budget', async () => {
  const { releasesBudget } = await import('../frontend/js/modules/qc.js');
  assert.deepEqual(['kirim_susulan', 'penggantian', 'retur', 'potong_tagihan', 'lainnya'].filter(releasesBudget), ['retur', 'potong_tagihan']);
});
