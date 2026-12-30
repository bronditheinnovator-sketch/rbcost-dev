import test from 'node:test';
import assert from 'node:assert/strict';

import {
  parseWorkbookRows,
  buildImportPayload,
  suggestMapping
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
