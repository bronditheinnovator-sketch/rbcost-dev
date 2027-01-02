import test from 'node:test';
import assert from 'node:assert/strict';
import { budgetPayload, compareBudget, matchBudgetItems, readBudgetRows, summarizeBudget, tileCodeKey } from '../domain/budget-import-rules.js';
import { revisionActions, revisionText } from '../frontend/js/modules/budget-revisi.js';

const columns = { nama: 0, qty: 1, satuan: 2, harsat: 3, subtotal: 4 };
const header = ['Bahan Baku', 'Qty', 'Satuan Base', 'Harsat', 'Subtotal'];
const read = (total, ...rows) => readBudgetRows([['RAP', total], header, ...rows], 1, columns, 'Sheet');
const products = [
  { id: 1, nama: 'Pasir | Pasir beton', satuan: 'm3', lv1: 'MATERIAL', lv2: 'Pasir Batu', lv3: 'Pasir' },
  { id: 2, nama: 'Keramik | Keramik/HT utk lantai. Kode:L1Keramik/HT uk. __x__', satuan: 'm2', lv1: 'MATERIAL', lv2: 'Keramik', lv3: 'Lantai' },
  { id: 3, nama: 'Keramik | Keramik/HT utk lantai. Kode:L11 (Tangga)Keramik/HT uk. __x__', satuan: 'm2', lv1: 'MATERIAL', lv2: 'Keramik', lv3: 'Tangga' }
];
const material = [['MATERIAL'], ['A. Pasir Batu'], ['Pasir beton', 2, 'm3', 100, 200], ['Tidak dipakai', 0, 'm3', 5, 0]];
const preview = (sheet, decisions) => { const items = matchBudgetItems(sheet.items, products, decisions); return { items, summary: summarizeBudget([sheet], items) }; };

test('Budget: qty 0 dilewati, total cocok, dan siap disimpan', () => {
  const { items, summary } = preview(read(200, ...material));
  assert.equal(items.length, 1);
  assert.equal(summary.ready, true);
  assert.deepEqual(budgetPayload(items)[0], { jenis_item: 'material', lv2: 'Pasir Batu', lv3: 'Pasir', nama_item: 'Pasir beton', kelompok: '', qty: 2, satuan: 'm3', nilai_total: 200, mekari_item_id: '1' });
});

test('Budget: total berbeda, nilai rusak, qty negatif, dan kelompok asing menahan import', () => {
  for (const sheet of [
    read(205, ...material), read(200, ...material, ['Rusak', 1, 'm', 5, '#REF!']), read(200, ...material, ['Minus', -1, 'm', 5, -5]),
    read(200, ...material, ['Tanpa qty', null, 'm', 5, 50]), read(210, ...material, ['ALAT LAIN'], ['Bor', 1, 'bh', 10, 10]), read(null, ...material)
  ]) assert.equal(preview(sheet).summary.ready, false, JSON.stringify(sheet.issues));
  assert.match(preview(read(0, ['MATERIAL'], ['Pasir beton', 0, 'm3', 100, 0])).summary.issues[0], /Semua qty masih 0/);
});

test('Budget: keramik dicocokkan lewat lantai/dinding dan kodenya', () => {
  assert.equal(tileCodeKey('Material Keramik/HT dinding. Kode: D5 - NonAksen KM'), 'DINDING D5');
  assert.equal(tileCodeKey('Semen Kode: D5'), '');
  const sheet = read(30, ['MATERIAL'], ['Material Keramik/HT utk lantai. Kode:L1 - Kamar HT 60x60', 1, 'm2', 10, 10], ['Material Keramik/HT utk lantai. Kode:L11 (Tangga Lt.2)', 1, 'm2', 20, 20]);
  assert.deepEqual(preview(sheet).items.map(item => [item.status, item.lv3]), [['tile', 'Lantai'], ['tile', 'Tangga']]);
});

test('Budget: Upah satu kategori, dan item tanpa pasangan menunggu pilihan Admin', () => {
  const upah = preview(read(30, ['UPAH'], ['A. Persiapan'], ['Bersih lahan', 1, 'ls', 10, 10], ['B. Bongkaran'], ['Bongkar', 1, 'ls', 20, 20]));
  assert.equal(upah.summary.groups[0].categories.length, 1);
  assert.deepEqual(budgetPayload(upah.items).map(item => item.kelompok), ['Persiapan', 'Bongkaran']);

  const sheet = read(50, ['MATERIAL'], ['Barang asing', 1, 'bh', 50, 50]), first = preview(sheet);
  assert.equal(first.summary.unmatched.length, 1);
  const picked = preview(sheet, new Map([['barang asing¦bh¦MATERIAL', { action: 'category', lv2: 'Lain', lv3: 'Umum' }]]));
  assert.equal(picked.summary.ready, true);
});

test('Revisi budget: pengusul tidak dapat memutuskan usulannya sendiri kecuali Admin', () => {
  const revision = { status: 'menunggu', diajukan_oleh: 'a', jenis: 'ubah', nilai_lama: 100, nilai_baru: 150, kategori: 'Pasir' };
  assert.deepEqual(revisionActions(revision, 'approver', 'a'), ['batalkan']);
  assert.deepEqual(revisionActions(revision, 'approver', 'b'), ['setujui', 'tolak']);
  assert.deepEqual(revisionActions(revision, 'admin', 'a'), ['setujui', 'tolak', 'batalkan']);
  assert.deepEqual(revisionActions(revision, 'qc', 'b'), []);
  assert.deepEqual(revisionActions({ ...revision, status: 'disetujui' }, 'admin', 'a'), []);
  assert.match(revisionText(revision).title, /\+Rp 50/);
});

test('Import ulang: kategori terpakai yang hilang atau kurang ditandai bentrok', async () => {
  const { budgetCompareHtml } = await import('../frontend/js/modules/budget-import.js');
  const row = (lv3, lama, baru, aktual = 0, komitmen = 0, id = 'x') => ({ kategori_id: id, jenis_item: 'material', lv2: 'Grup', lv3, kunci_lv2: 'Grup', kunci_lv3: lv3, nilai_lama: lama, nilai_baru: baru, nilai_aktual: aktual, nilai_komitmen: komitmen });
  const result = compareBudget([row('Tetap', 10, 10), row('Hilang', 10, null), row('Hilang terpakai', 10, null, 3, 2), row('Kurang', 10, 4, 5), row('Pas', 10, 5, 2, 3), row('Naik', 10, 20), row('Baru', 0, 7, 0, 0, null), row('Nol lama', 0, null)]);
  assert.deepEqual(Object.fromEntries(result.rows.map(r => [r.lv3, r.status])), { 'Hilang terpakai': 'bentrok', Kurang: 'bentrok', Baru: 'baru', Hilang: 'hilang', Pas: 'turun', Naik: 'naik', Tetap: 'tetap' });
  assert.deepEqual(result.conflicts.map(r => r.lv3).sort(), ['Hilang terpakai', 'Kurang']);
  assert.equal(result.lama, 60);
  assert.equal(result.baru, 46);
  const html = budgetCompareHtml(result, [{ jenis_item: 'material', lv2: 'grup', lv3: 'naik', nama_item: '<b>x</b>', qty: 2, satuan: 'u', nilai_total: 20 }]);
  assert.ok(html.includes('&lt;b&gt;x&lt;/b&gt;') && html.includes('1 kategori tetap sama') && html.includes('tidak ada di budget baru'));
  assert.match(revisionText({ jenis: 'import', nilai_lama: 0, nilai_baru: 50, sumber: 'rap.xlsx' }).detail, /rap\.xlsx/);
});

test('Import ulang: pengajuan menunggu tanpa budget yang cukup diberi peringatan, tidak ditolak', async () => {
  const { budgetCompareHtml } = await import('../frontend/js/modules/budget-import.js');
  const rows = [
    { kategori_id: 'hpl', jenis_item: 'material', lv2: 'Kayu', lv3: 'HPL', nilai_lama: 0, nilai_baru: null, nilai_aktual: 0, nilai_komitmen: 0 },
    { kategori_id: 'cat', jenis_item: 'material', lv2: 'Cat', lv3: 'Tembok', nilai_lama: 100, nilai_baru: 100, nilai_aktual: 30, nilai_komitmen: 20 },
    { kategori_id: 'pas', jenis_item: 'material', lv2: 'Batu', lv3: 'Pasir', nilai_lama: 100, nilai_baru: 50, nilai_aktual: 0, nilai_komitmen: 0 },
    { kategori_id: null, jenis_item: 'upah', lv2: '', lv3: 'Upah', nilai_lama: 0, nilai_baru: 9, nilai_aktual: 0, nilai_komitmen: 0 }
  ];
  const ask = (kategori_id, nomor, nilai) => ({ kategori_id, nomor, nilai, item: '<i>' + nomor + '</i>', nama_pemohon: 'Budi' });
  // Cat: masing-masing muat, tetapi gabungannya melebihi sisa 50. Pasir: pas dengan sisanya.
  const result = compareBudget(rows, [ask('hpl', 'PR-1', 10), ask('cat', 'PR-1', 30), ask('cat', 'PR-2', 30), ask('pas', 'PR-3', '50.00')]);
  assert.deepEqual(result.waiting.map(g => [g.lv3, g.ada, g.sisa, g.nilai]), [['HPL', false, 0, 10], ['Tembok', true, 50, 60]]);
  assert.equal(result.waitingCount, 2);
  assert.equal(result.conflicts.length, 0);
  const html = budgetCompareHtml(result);
  assert.ok(html.includes('2 pengajuan yang masih menunggu') && html.includes('&lt;i&gt;PR-1&lt;/i&gt;') && !html.includes('PR-3'));
  assert.ok(!budgetCompareHtml(compareBudget(rows)).includes('budget-import-warning'));
});

test('Budgeting: baris total menjumlahkan semua kategori yang tampil', async () => {
  const { budgetTotalRow } = await import('../frontend/js/modules/budgeting.js');
  const items = [{ nilai_budget: '1000', nilai_aktual: '100', nilai_komitmen: '200' }, { nilai_budget: '500.5', nilai_aktual: 0, nilai_komitmen: '900', sisa: '-399.5' }];
  const cells = html => [...html.matchAll(/<td[^>]*>(.*?)<\/td>/gs)].map(m => m[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim());
  assert.deepEqual(cells(budgetTotalRow(items)), ['Total 2 kategori', 'Rp 1.501', 'Rp 100', 'Rp 1.100', 'Rp 301']);
  assert.match(budgetTotalRow([items[1]], true), /Total hasil pencarian[\s\S]*budget-negative/);
});

test('Budgeting: tabel ringkas, kelompok tertutup menandai kategori yang minus', async () => {
  const { budgetRowHtml } = await import('../frontend/js/modules/budgeting.js');
  const items = [{ nilai_budget: 1000, nilai_aktual: 1500, nilai_komitmen: 0 }, { nilai_budget: 5000, nilai_aktual: 0, nilai_komitmen: 0 }];
  const closed = budgetRowHtml({ level: 2, name: '<b>Besi</b>', items, groupKey: 'Material¦"Besi"', open: false });
  assert.ok(closed.includes('1 melebihi budget') && closed.includes('&lt;b&gt;Besi') && closed.includes('data-budget-toggle="Material¦&quot;Besi&quot;"'));
  assert.ok(closed.includes('<td>6.000</td><td>1.500</td><td><span class="amount-zero">–</span></td>'));
  assert.ok(!budgetRowHtml({ level: 2, name: 'Besi', items, groupKey: 'x', open: true }).includes('melebihi budget'));
  assert.match(budgetRowHtml({ level: 3, name: 'Wiremesh', items: [items[0]], categoryId: 'k' }), /data-budget-detail="k"[\s\S]*budget-negative">−500</);
});

test('Budgeting: tombol LV menandai level yang sedang tampil penuh', async () => {
  const { shownBudgetLevel } = await import('../frontend/js/modules/budgeting.js');
  const groups = (...open) => open.map((value, i) => ({ level: i < 2 ? 1 : 2, open: value }));
  assert.equal(shownBudgetLevel(groups(false, false, true, false)), 1);
  assert.equal(shownBudgetLevel(groups(true, true, false, false)), 2);
  assert.equal(shownBudgetLevel(groups(true, true, true, true)), 3);
  assert.equal(shownBudgetLevel(groups(true, true, true, false)), 0);
  assert.equal(shownBudgetLevel(groups(true, false, false, false)), 0);
  assert.equal(shownBudgetLevel([]), 0);
});
