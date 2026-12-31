import test from 'node:test';
import assert from 'node:assert/strict';

import { createMekariIndex, describeMatchDifferences, matchExcelItem } from '../domain/item-matching-rules.js';

const product = (id, nama, satuan = 'm2', lv1 = 'MATERIAL') => ({ id, nama, satuan, lv1 });
const item = (nama, base_uom = 'm2', raw_lv1 = 'MATERIAL') => ({ nama, base_uom, raw_lv1 });

test('Pencocokan: awalan kelompok, m1/m, huruf besar, dan spasi tidak menghalangi kecocokan', () => {
  const index = createMekariIndex([product('1', 'Upah Sipil | Pasang  Lis (kecil)', 'M')]);
  const result = matchExcelItem(item('pasang lis(Kecil)', 'm1'), index);
  assert.equal(result.status, 'exact');
  assert.equal(result.product.id, '1');
});

test('Pencocokan: simbol dan angka ukuran membedakan item', () => {
  const index = createMekariIndex([product('1', 'Atap | Atap genteng ≥ 45 derajat'), product('2', 'Pipa | Pipa 3/4"', 'btg', 'MATERIAL')]);
  assert.equal(matchExcelItem(item('Atap genteng ≤ 45 derajat'), index).status, 'review');
  assert.equal(matchExcelItem(item('Pipa 1/2"', 'btg', 'MATERIAL'), index).status, 'review');
});

test('Pencocokan: merek berbeda hanya menjadi saran dengan peringatan', () => {
  const index = createMekariIndex([product('1', 'Wastafel | Wastafel Toto 1 set (wallmounted + keran air dingin + sifon)', 'pcs', 'MATERIAL')]);
  const result = matchExcelItem(item('Wastafel Oulu 1 set (wallmounted + keran air dingin + sifon)', 'pcs', 'MATERIAL'), index);
  assert.equal(result.status, 'review');
  assert.equal(result.product, null);
  assert.ok(result.candidates[0].warnings.some(text => text.includes('oulu') && text.includes('toto')));
});

test('Pencocokan: nama sama dengan satuan atau LV1 berbeda harus ditinjau', () => {
  const index = createMekariIndex([product('1', 'Tangga Besi | Pembuatan tangga monyet', 'm', 'LAINNYA')]);
  const result = matchExcelItem(item('Pembuatan tangga monyet', 'm1'), index);
  assert.equal(result.status, 'review');
  assert.ok(describeMatchDifferences(item('Pembuatan tangga monyet', 'm1'), result.candidates[0].product).some(text => text.startsWith('LV1 berbeda')));
});

test('Pencocokan: hasil ganda ditinjau dan Alat Aset dikecualikan', () => {
  const index = createMekariIndex([product('1', 'A | Bor'), product('2', 'B | Bor')]);
  assert.equal(matchExcelItem(item('Bor'), index).status, 'review');
  assert.equal(matchExcelItem(item('Bor', 'm2', 'ALAT ASET'), index).status, 'excluded');
  assert.equal(matchExcelItem(item('Zzz qqq'), index).status, 'none');
});

test('Pencocokan: Upah dan Subkon tidak dicocokkan maupun disarankan', () => {
  const index = createMekariIndex([product('1', 'Upah', 'Unit', ''), product('2', 'Upah Sipil | Pasang bata', 'm2', 'UPAH')]);
  assert.equal(matchExcelItem(item('Pasang bata', 'm2', 'UPAH'), index).status, 'excluded');
  assert.equal(matchExcelItem(item('AC 1 PK', 'unit', 'Subkon-PM'), index).status, 'excluded');
  assert.equal(matchExcelItem(item('Token Listrik', 'bulan', 'Subkon-Purlog'), index).status, 'excluded');
  assert.equal(matchExcelItem(item('Pasang bata merah'), index).status, 'none');
});
