import test from 'node:test';
import assert from 'node:assert/strict';

import {
  parseWorkbookRows,
  buildImportPayload,
  suggestMapping,
  applyMekariMatches,
  isKostSource,
  existingMekariIds,
  selectImportable,
  buildMatchCsv,
  deletableItems,
  matchesItemType,
  statusChangeTargets
} from '../frontend/js/modules/master-item.js';

const headers = [
  'Kode',
  'RawCategory1',
  'RawCategory2',
  'RawCategory3',
  'Nama',
  'Raw-baseQTY-UOM',
  'ExcelKode',
  'MekariItemID',
  'MekariKodeProduk',
  'MekariNamaProduk',
  'MekariSatuan',
  'MekariLV1',
  'MekariLV2',
  'MekariLV3',
  'MappingStatus',
  'Rencana-RawCost-BaseQTY',
  'InputHarga',
  'Aktual-RawCost-BaseQTY'
];

function row({
  kode = '',
  rawLv1 = 'MATERIAL',
  rawLv2 = 'A. Besi dan baja',
  rawLv3 = '',
  nama = 'Besi beton polos 10 mm',
  baseUom = 'batang',
  excelKode = '',
  mekariId = '104800211',
  mekariCode = 'M-BESI-010',
  mekariName = 'Besi beton polos 10 mm',
  mekariUom = 'Batang',
  mekariLv1 = 'MATERIAL',
  mekariLv2 = 'Besi dan baja',
  mekariLv3 = 'Besi beton',
  mappingStatus = 'Mapped',
  plannedPrice = 5100,
  inputPrice = 5200,
  actualPrice = 5300
} = {}) {
  return [
    kode, rawLv1, rawLv2, rawLv3, nama, baseUom, excelKode,
    mekariId, mekariCode, mekariName, mekariUom,
    mekariLv1, mekariLv2, mekariLv3, mappingStatus,
    plannedPrice, inputPrice, actualPrice
  ];
}

function parseRows(dataRows) {
  const previous = globalThis.XLSX;
  globalThis.XLSX = {
    utils: {
      sheet_to_json: () => [headers, ...dataRows]
    }
  };
  try {
    return parseWorkbookRows({ Sheets: { Raw: {} } });
  } finally {
    if (previous === undefined) delete globalThis.XLSX;
    else globalThis.XLSX = previous;
  }
}

const confirmed = new Map([
  ['MATERIAL¦A. Besi dan baja¦', { lv1: 'MATERIAL', lv2: 'Besi dan baja' }]
]);

test('Master Item: Mekari ID valid tetap lolos saat Kode dan ExcelKode kosong', () => {
  const parsed = parseRows([row({ kode: '', excelKode: '' })]);
  assert.equal(parsed.items.length, 1);
  assert.deepEqual(parsed.items[0].issues, []);

  const [payload] = buildImportPayload(parsed.items, confirmed);
  assert.equal(payload.mekari_item_id, '104800211');
  assert.equal(payload.excel_kode, '');
  assert.deepEqual(payload.issues, []);
});

test('Master Item: Kode Excel lama yang sama boleh dipakai oleh Mekari ID berbeda', () => {
  const parsed = parseRows([
    row({ kode: 'BB52', excelKode: 'BB52', mekariId: '104800211', nama: 'Besi beton 10 mm', mekariName: 'Besi beton 10 mm' }),
    row({ kode: 'BB52', excelKode: 'BB52', mekariId: '104800212', nama: 'Besi beton 12 mm', mekariName: 'Besi beton 12 mm', mekariCode: 'M-BESI-012' })
  ]);

  assert.equal(parsed.items.every(item => item.issues.length === 0), true);
  const payload = buildImportPayload(parsed.items, confirmed);
  assert.equal(payload.length, 2);
  assert.equal(payload.every(item => item.issues.length === 0), true);
  assert.deepEqual(payload.map(item => item.mekari_item_id), ['104800211', '104800212']);
  assert.equal(payload.every(item => item.excel_kode === 'BB52'), true);
});

test('Master Item: Mekari ID tetap wajib', () => {
  const parsed = parseRows([row({ mekariId: '' })]);
  assert.equal(parsed.items.length, 1);
  assert.ok(parsed.items[0].issues.includes('Mekari ID kosong'));
  assert.equal(buildImportPayload(parsed.items, confirmed).length, 0);
});

test('Master Item: metadata kategori Mekari tetap wajib', () => {
  const parsed = parseRows([row({ mekariLv2: '' })]);
  assert.ok(parsed.items[0].issues.includes('LV2 Mekari kosong'));
  const [payload] = buildImportPayload(parsed.items, confirmed);
  assert.ok(payload.issues.length > 0);
});

test('Master Item: mapping kategori sumber tetap harus dikonfirmasi', () => {
  const parsed = parseRows([row()]);
  const [payload] = buildImportPayload(parsed.items, new Map());
  assert.ok(payload.issues.includes('Kategori sumber belum dikonfirmasi'));
});


test('Master Item: Harga Aktual diteruskan sebagai sumber harga referensi', () => {
  const parsed = parseRows([row({ plannedPrice: 1100, inputPrice: 2200, actualPrice: 3300 })]);
  const [item] = parsed.items;
  assert.equal(item.planned_price, 1100);
  assert.equal(item.input_price, 2200);
  assert.equal(item.actual_price, 3300);

  const [payload] = buildImportPayload(parsed.items, confirmed);
  assert.equal(payload.actual_price, 3300);
  assert.equal(payload.planned_price, undefined);
  assert.equal(payload.input_price, undefined);
  assert.deepEqual(payload.issues, []);
});

test('Master Item: harga 0 dikirim sebagai kosong agar harga lama tidak tertimpa', () => {
  const parsed = parseRows([row({ actualPrice: 0 })]);
  const [payload] = buildImportPayload(parsed.items, confirmed);
  assert.equal(payload.actual_price, null);
  assert.deepEqual(payload.issues, []);
});

test('Master Item: harga Aktual yang berbeda pada Mekari ID sama ditahan', () => {
  const parsed = parseRows([
    row({ actualPrice: 3300 }),
    row({ actualPrice: 4400, mekariId: '104800211' })
  ]);
  const [payload] = buildImportPayload(parsed.items, confirmed);
  assert.ok(payload.issues.includes('Data operasional/metadata berbeda antarbaris dengan Mekari ID sama'));
});

test('Master Item: kategori metal legacy memberi saran Besi Hollow tanpa auto-confirm', () => {
  const taxonomy = [
    { lv1: 'MATERIAL', lv2: 'Besi Hollow' },
    { lv1: 'MATERIAL', lv2: 'Besi Beton' }
  ];
  const suggestion = suggestMapping({
    raw_lv1: 'MATERIAL',
    raw_lv2: 'D. Besi, Metal / Logam Composite'
  }, taxonomy);

  assert.deepEqual(suggestion, { lv1: 'MATERIAL', lv2: 'Besi Hollow' });
  const parsed = parseRows([row({
    rawLv2: 'D. Besi, Metal / Logam Composite',
    mekariLv2: 'Besi Hollow'
  })]);
  const [unconfirmed] = buildImportPayload(parsed.items, new Map());
  assert.ok(unconfirmed.issues.includes('Kategori sumber belum dikonfirmasi'));
  const [confirmedItem] = buildImportPayload(parsed.items, new Map([
    ['MATERIAL¦D. Besi, Metal / Logam Composite¦', suggestion]
  ]));
  assert.deepEqual(confirmedItem.issues, []);
});

const mekariProducts = [
  { id: '900', kode: 'M-1', nama: 'Besi Pipa | Pipa Galvanis 3/4"', satuan: 'btg', lv1: 'MATERIAL', lv2: 'Besi Hollow', lv3: 'Besi Pipa' },
  { id: '901', kode: '', nama: 'PLN | Token Listrik', satuan: 'bulan', lv1: 'SUBKON-PURLOG', lv2: 'PLN', lv3: 'PLN' }
];
const rawRow = overrides => row({
  mekariId: '', mekariCode: '', mekariName: '', mekariUom: '', mekariLv1: '', mekariLv2: '', mekariLv3: '',
  mappingStatus: '', rawLv2: 'D. Besi, Metal / Logam Composite', nama: 'Pipa Galvanis 3/4"', baseUom: 'btg', ...overrides
});

test('Master Item: Excel mentah yang cocok persis siap diimpor dengan kategori Mekari', () => {
  const { items } = parseRows([rawRow()]);
  assert.equal(buildImportPayload(items, new Map()).length, 0);
  const [payload] = buildImportPayload(applyMekariMatches(items, mekariProducts), new Map());
  assert.equal(payload.mekari_item_id, '900');
  assert.equal(payload.subkelompok, 'Besi Hollow');
  assert.equal(payload.actual_price, 5300);
  assert.deepEqual(payload.issues, []);
});

test('Master Item: item mirip tidak diimpor sebelum dipilih peninjau', async () => {
  const { matchItemKey } = await import('../domain/item-matching-rules.js');
  const { items } = parseRows([rawRow({ nama: 'Pipa Galvanis 1/2"' })]);
  const [pending] = applyMekariMatches(items, mekariProducts);
  assert.equal(pending.match_status, 'review');
  assert.equal(pending.mekari_item_id, '');
  const key = matchItemKey(items[0]);
  const [picked] = applyMekariMatches(items, mekariProducts, new Map([[key, { action: 'pick', id: '900' }]]));
  assert.equal(picked.match_status, 'confirmed');
  assert.deepEqual(picked.issues, []);
  const [stale] = applyMekariMatches(items, mekariProducts, new Map([[key, { action: 'pick', id: 'hilang' }]]));
  assert.equal(stale.match_status, 'review');
  const [create] = applyMekariMatches(items, mekariProducts, new Map([[key, { action: 'create' }]]));
  assert.equal(create.match_status, 'create');
  assert.equal(create.mekari_item_id, '');
});

test('Master Item: Mekari ID dari file ditahan bila tidak sesuai daftar terbaru', () => {
  const { items } = parseRows([row({ mekariId: 'tidak-ada' }), row({ mekariId: '900' })]);
  const matched = applyMekariMatches(items, mekariProducts);
  assert.deepEqual(matched.map(item => item.match_status), ['invalid', 'invalid']);
  assert.ok(buildImportPayload(matched, confirmed).every(item => item.issues.length > 0));
});

test('Master Item: dua item berbeda harga tidak boleh berbagi satu Mekari ID', async () => {
  const { matchItemKey } = await import('../domain/item-matching-rules.js');
  const { items } = parseRows([rawRow(), rawRow({ nama: 'Pipa Galvanis 1/2"', actualPrice: 9999 })]);
  const matched = applyMekariMatches(items, mekariProducts, new Map([[matchItemKey(items[1]), { action: 'pick', id: '900' }]]));
  const [payload] = buildImportPayload(matched, new Map());
  assert.ok(payload.issues.length > 0);
});

test('Master Item: KOST hanya menambah item yang belum tersimpan', () => {
  assert.equal(isKostSource('KOST', 'a.xlsx'), true);
  assert.equal(isKostSource('RUMAH', 'Item Database - KOST.xlsx'), true);
  assert.equal(isKostSource('RUMAH', 'Item Database - RUMAH.xlsx'), false);
  const existing = existingMekariIds([{ mekari_item_id: '1' }, { sumber: 'mekari_v79', sumber_id: '2' }, { kode: 'MKR-3', jenis_item: 'subkon_qc' }, { kode: 'LAMA' }]);
  assert.deepEqual([...existing], ['1', '2', '3']);
  const groups = [{ mekari_item_id: '1', issues: [] }, { mekari_item_id: '4', issues: [] }, { mekari_item_id: '5', issues: ['x'] }];
  assert.deepEqual(selectImportable(groups, existing).map(group => group.mekari_item_id), ['4']);
  assert.deepEqual(selectImportable(groups).map(group => group.mekari_item_id), ['1', '4']);
});

test('Master Item: import KOST berhenti bila daftar tersimpan tidak pasti lengkap', () => {
  assert.throws(() => existingMekariIds(null));
  assert.throws(() => existingMekariIds([]), /RUMAH/);
  assert.throws(() => existingMekariIds([{ mekari_item_id: '1', jenis_item: 'material' }]), /Purlog/);
  assert.throws(() => existingMekariIds(Array.from({ length: 1000 }, (_, i) => ({ mekari_item_id: String(i + 1) }))), /terpotong/);
});

test('Master Item: Gordyn memakai harga tertinggi, ID lain tetap ditahan', () => {
  const pair = id => parseRows([row({ mekariId: id, actualPrice: 25961.04 }), row({ mekariId: id, actualPrice: 27042.75 })]).items;
  const [gordyn] = buildImportPayload(pair('104800958'), confirmed);
  assert.equal(gordyn.actual_price, 27042.75);
  assert.deepEqual(gordyn.issues, []);
  assert.ok(buildImportPayload(pair('104800211'), confirmed)[0].issues.length > 0);
});

test('Master Item: CSV hasil mengamankan kutip dan rumus', () => {
  const { items } = parseRows([rawRow({ nama: '=SUM(A1) 3/4"' })]);
  const csv = buildMatchCsv(applyMekariMatches(items, mekariProducts));
  assert.ok(csv.includes('"\'=SUM(A1) 3/4"""'));
});

test('Master Item: Purlog diimpor sebagai item, Upah dan Subkon PM tidak', () => {
  const service = { mekariLv2: '', mekariLv3: '' };
  const { items } = parseRows([
    row({ ...service, rawLv1: 'UPAH', mekariId: '701', mekariLv1: 'UPAH' }),
    row({ ...service, rawLv1: 'Subkon-PM', mekariId: '702', mekariLv1: 'SUBKON PM' }),
    rawRow(),
    rawRow({ rawLv1: 'Subkon-Purlog', rawLv2: 'B. PLN', nama: 'Token Listrik', baseUom: 'bulan' })
  ]);
  assert.deepEqual(applyMekariMatches(items, mekariProducts).map(item => item.match_status), ['excluded', 'excluded', 'exact', 'exact']);
  const payload = buildImportPayload(applyMekariMatches(items, mekariProducts), new Map());
  assert.deepEqual(payload.map(item => item.mekari_item_id), ['900', '901']);
  const { jenis_item, kelompok, subkelompok, issues } = payload[1];
  assert.deepEqual({ jenis_item, kelompok, subkelompok, issues }, { jenis_item: 'subkon_qc', kelompok: 'SUBKON-PURLOG', subkelompok: 'PLN', issues: [] });
  assert.equal(buildImportPayload(items, new Map()).length, 0);
});

test('Master Item: ubah status hanya mengenai item terpilih yang statusnya berbeda', () => {
  const items = [
    { id: 'a', aktif: true, jenis_item: 'upah' }, { id: 'b', aktif: false, jenis_item: 'subkon_qc' }, { id: 'c', aktif: true, jenis_item: 'material' }
  ];
  assert.deepEqual(statusChangeTargets(items, new Set(['a', 'b']), false).map(item => item.id), ['a']);
  assert.deepEqual(statusChangeTargets(items, new Set(['a', 'b']), true).map(item => item.id), ['b']);
  assert.deepEqual(items.filter(item => matchesItemType(item, 'jasa')).map(item => item.id), ['a']);
  assert.equal(items.filter(item => matchesItemType(item, 'all')).length, 3);
});

test('Master Item: yang dapat dihapus hanya Upah, Subkon PM, dan item tanpa Mekari ID', () => {
  const items = [{ id: 'a', mekari_item_id: null }, { id: 'b', mekari_item_id: '104800958' }, { id: 'c', mekari_item_id: ' ' }];
  assert.deepEqual(deletableItems(items, new Set(['a', 'b', 'c'])).map(item => item.id), ['a', 'c']);
  assert.deepEqual(deletableItems(items, new Set(['b'])), []);
  const typed = ['upah', 'subkon_pm', 'subkon_qc', 'material'].map(jenis_item => ({ id: jenis_item, jenis_item, mekari_item_id: '1' }));
  assert.deepEqual(deletableItems(typed, new Set(typed.map(item => item.id))).map(item => item.id), ['upah', 'subkon_pm']);
});
