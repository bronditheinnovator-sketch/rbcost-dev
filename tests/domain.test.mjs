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

test('pencarian produk Pengajuan mencocokkan semua kata dan hanya jenis yang dipilih', async () => {
  const { searchProducts } = await import('../frontend/js/modules/pengajuan.js');
  const products = [
    { id: 1, nama: 'Paku Semen', kode: 'A1', jenis_item: 'material' },
    { id: 2, nama: 'Semen SNI sak50kg', kode: 'A2', jenis_item: 'material' },
    { id: 3, nama: 'Semen jasa', kode: 'A3', jenis_item: 'subkon_qc' }
  ];
  assert.deepEqual(searchProducts(products, 'material', 'semen').map((p) => p.id), [2, 1]);
  assert.deepEqual(searchProducts(products, 'material', ' sni SEMEN ').map((p) => p.id), [2]);
  assert.deepEqual(searchProducts(products, 'material', 'a1').map((p) => p.id), [1]);
  assert.equal(searchProducts(products, 'material', '').length, 2);
});

test('Ajukan ulang melewati produk nonaktif dan menandai kategori yang melebihi budget', async () => {
  const { reuseItems, overBudgetCategories } = await import('../frontend/js/modules/pengajuan.js');
  const master = {
    produk: [{ id: 'p1', nama: 'Semen baru', jenis_item: 'material', mekari_lv2: 'Semen dan Mortar', mekari_lv3: 'Semen' }, { id: 'p2', nama: 'HPL', jenis_item: 'material', mekari_lv2: 'Kayu Olahan dan HPL', mekari_lv3: 'HPL' }],
    kategori: [{ id: 'k0', nama: 'Keramik', subkelompok: 'Keramik', jenis_item: 'material', sisa: 900 }, { id: 'k1', nama: 'Semen', subkelompok: 'Semen dan Mortar', jenis_item: 'material', sisa: 100 }, { id: 'k2', nama: 'Upah', jenis_item: 'upah', sisa: 1000 }]
  };
  const { items, skipped } = reuseItems([
    { produk_id: 'p1', kategori_id: 'k0', jenis_item: 'material', nama_item: 'Semen lama', qty: '3', harga_satuan: '50', satuan: 'sak' },
    { produk_id: 'p9', kategori_id: 'k1', jenis_item: 'material', nama_item: 'Pasir', qty: 1, harga_satuan: 1, satuan: 'm3' },
    { produk_id: 'p2', kategori_id: 'k1', jenis_item: 'material', nama_item: 'HPL', qty: 1, harga_satuan: 1, satuan: 'lbr' },
    { produk_id: null, kategori_id: 'hilang', jenis_item: 'upah', nama_item: 'Upah · Cat', qty: 1, harga_satuan: 200, satuan: 'ls', keterangan_pekerjaan: 'Cat' }
  ], master);
  assert.deepEqual(items.map((i) => [i.nama_item, i.kategori_id, i.qty]), [['Semen baru', 'k1', 3], ['Upah · Cat', 'k2', 1]]);
  assert.deepEqual(skipped, [{ nama: 'Pasir', alasan: 'sudah tidak ada di Master Item' }, { nama: 'HPL', alasan: 'budget Kayu Olahan dan HPL › HPL belum ada' }]);
  assert.deepEqual(overBudgetCategories(master.kategori, items), [{ nama: 'Semen', over: 50 }]);
});

test('proyek dengan pekerjaan yang belum selesai tidak bisa dinonaktifkan', async () => {
  const { projectBlockers } = await import('../frontend/js/modules/admin-master.js');
  assert.equal(projectBlockers({ pengajuan_menunggu: 0, pemesanan_belum_closed: 0, revisi_menunggu: 0 }), '');
  assert.equal(projectBlockers({ pengajuan_menunggu: 2, pemesanan_belum_closed: 1 }), '2 Pengajuan menunggu, 1 Pemesanan belum Closed');
});

test('kategori budget urut nama level 3 dan bisa dicari lewat semua level', async () => {
  const { searchCategories } = await import('../frontend/js/modules/pengajuan.js');
  const row = (nama, subkelompok, jenis_item = 'material') => ({ nama, subkelompok, kelompok: 'Material', jenis_item });
  const categories = [row('Pipa 10', 'Plumbing'), row('Semen', 'Semen dan Mortar'), row('Aditif', 'Semen dan Mortar'), row('Pipa 2', 'Plumbing'), row('Token Listrik', 'PLN', 'subkon_qc')];
  const names = (query) => searchCategories(categories, 'material', query).map((k) => k.nama);
  assert.deepEqual(names(''), ['Aditif', 'Pipa 2', 'Pipa 10', 'Semen']);
  assert.deepEqual(names('semen'), ['Semen', 'Aditif']);
  assert.deepEqual(names('plumb 10'), ['Pipa 10']);
});

test('aksi pilihan Pengajuan hanya muncul jika berlaku untuk semua yang dicentang', async () => {
  const { selectionSummary } = await import('../frontend/js/modules/pengajuan.js');
  const pick = (...statuses) => selectionSummary(statuses.map((status) => ({ status })));
  assert.deepEqual(pick('ditolak', 'dibatalkan').actions, ['ajukan_ulang', 'hapus']);
  assert.deepEqual(pick('menunggu', 'menunggu').actions, ['batalkan']);
  assert.deepEqual(pick('disetujui').actions, []);
  assert.match(pick('disetujui').message, /Pemesanan/);
  const mixed = pick('menunggu', 'ditolak', 'disetujui');
  assert.deepEqual(mixed.actions, []);
  assert.equal(mixed.deletable, 1);
  assert.equal(mixed.message, 'Statusnya berbeda: 1 Menunggu, 1 Disetujui, 1 Ditolak.');
});

test('catatan pembatalan menyebut kejadian, fase, waktu, pelaku, dan alasan', async () => {
  const { closingNote } = await import('../frontend/js/modules/pengajuan.js');
  const note = Object.fromEntries(closingNote({ penutupan: { jenis: 'pesanan_dihapus', fase: 'open', pada: '2026-12-31T07:15:00Z', oleh: 'Budi', alasan: 'salah vendor' } }));
  assert.match(note['Yang terjadi'], /Pemesanan dihapus/);
  assert.match(note.Fase, /Open/);
  assert.match(note.Waktu, /2026/);
  assert.equal(note.Oleh, 'Budi');
  assert.equal(note.Alasan, 'salah vendor');
  assert.equal(closingNote({ penutupan: { jenis: 'dibatalkan', fase: 'menunggu', alasan: ' ' } }).at(-1)[1], 'Tidak diisi');
  assert.deepEqual(closingNote({ alasan_pembatalan: 'data lama' }), []);
});

test('kolom uang memakai kelompok 3 digit tanpa sen', async () => {
  const { formatMoneyText, parseMoney, setMoney, exactAmount, readableAmounts } = await import('../frontend/js/shared.js');
  assert.equal(formatMoneyText('5000000'), '5.000.000');
  assert.equal(formatMoneyText('5.00'), '500');
  assert.equal(formatMoneyText('0005'), '5');
  assert.equal(formatMoneyText('5.000,50'), '5.000,');
  assert.equal(parseMoney('5.000,50'), 5000);
  assert.ok(Number.isNaN(parseMoney('')));
  for (const pasted of ['Rp 5.000.000,00', '5,000,000.00', '5000000.5', '5.000.000']) assert.equal(formatMoneyText(pasted, true), '5.000.000', pasted);
  const input = {}; setMoney(input, '8112.83'); assert.equal(input.value, '8.113'); setMoney(input, ''); assert.equal(input.value, '');
  assert.equal(exactAmount(30863, 30862.5), 30862.5);
  assert.equal(exactAmount(30000, 30862.5), 30000);
  assert.equal(readableAmounts('sisa (Rp 1680000.00), diajukan Rp 1890000.'), 'sisa (Rp 1.680.000), diajukan Rp 1.890.000.');
  assert.equal(readableAmounts('sisa Rp 1.680.000'), 'sisa Rp 1.680.000');
});

test('kategori budget item mengikuti LV2 dan LV3 Mekari', async () => {
  const { productCategory } = await import('../frontend/js/modules/pengajuan.js');
  const categories = [
    { id: 1, jenis_item: 'material', subkelompok: 'Lampu', nama: 'Aksesoris' },
    { id: 2, jenis_item: 'material', subkelompok: 'Plumbing ', nama: 'aksesoris' },
    { id: 3, jenis_item: 'subkon_qc', subkelompok: 'Plumbing', nama: 'Aksesoris' }
  ];
  const item = (mekari_lv2, mekari_lv3, jenis_item = 'material') => ({ mekari_lv2, mekari_lv3, jenis_item });
  assert.equal(productCategory(categories, item('Plumbing', 'Aksesoris'))?.id, 2);
  assert.equal(productCategory(categories, item('Plumbing', 'Aksesoris', 'subkon_qc'))?.id, 3);
  assert.equal(productCategory(categories, item('Sanitair', 'Aksesoris')), null);
  assert.equal(productCategory(categories, item('', '')), null);
  assert.equal(productCategory(categories, null), null);
});

test('detail budget memasangkan transaksi ke item RAB lewat produk dan tidak menghitung yang dihapus', async () => {
  const { budgetDetailHtml, groupBudgetItems } = await import('../frontend/js/modules/budget-detail.js');
  const rab = [{ produk_id: 'a', nama_item: 'Semen', qty: 1, satuan: 'sak', nilai_total: 100 }, { produk_id: 'a', nama_item: 'Semen', qty: 2, satuan: 'sak', nilai_total: 20 }, { produk_id: 'b', nama_item: 'Pasir', qty: 1, satuan: 'm3', nilai_total: 50 }];
  const trx = (produk_id, nomor, extra = {}) => ({ pemesanan_id: 'id-' + nomor, produk_id, nomor_pengajuan: nomor, nama_item: '<b>' + nomor + '</b>', status_pemesanan: 'open', nilai_total: 40, nilai_aktual: 0, nilai_komitmen: 40, ...extra });
  const orders = [trx('a', 'PR-1'), trx('c', 'PR-2'), trx('a', 'PR-3', { dihapus_pada: '2027-01-02T00:00:00Z' })], waiting = [{ produk_id: 'a', nomor_pengajuan: 'PR-4', nama_item: 'Semen', nilai_total: 30 }];
  const active = orders.filter(row => !row.dihapus_pada), { items, outside } = groupBudgetItems(rab, active);
  assert.deepEqual(items.map(i => [i.name, i.budget, i.used]), [['Semen', 120, 40], ['Pasir', 50, 0]]);
  assert.deepEqual([...outside].map(r => r.nomor_pengajuan), ['PR-2']);
  const data = { kategori: { jenis_item: 'material' }, rab_items: rab, transaksi: orders, pengajuan_menunggu: waiting };
  const html = budgetDetailHtml(data), order = ['Budget<', 'Transaksi</h3>', 'Menunggu persetujuan', 'Rencana di RAB', '1 transaksi yang sudah dihapus'].map(text => html.indexOf(text));
  assert.ok(order.every((at, n) => at > (n ? order[n - 1] : 0)), String(order));
  assert.ok(html.includes('&lt;b&gt;PR-2') && !html.includes('<b>PR') && html.includes('<tr><td>Total</td><td></td><td>Rp 0</td><td>Rp 80</td></tr>'));
  assert.equal(html.match(/tidak ada di RAB/g).length, 1);
  assert.ok(budgetDetailHtml({ ...data, rab_items: [{ nama_item: 'Lama' }] }).includes('belum terhubung ke item RAB'));
  const service = budgetDetailHtml({ ...data, kategori: { jenis_item: 'upah' } });
  assert.ok(!service.includes('Terpakai') && !service.includes('tidak ada di RAB'));
});

test('tampilan bersama: angka tabel dan kepala halaman sama di semua tab', async () => {
  const { pageHead, roleLabel, tableAmount } = await import('../frontend/js/shared.js');
  assert.equal(tableAmount(6550000), '6.550.000');
  assert.equal(tableAmount('1360000.00'), '1.360.000');
  assert.equal(tableAmount(-2500), '−2.500');
  assert.equal(tableAmount(2500, true), '+2.500');
  for (const empty of [0, null, undefined, '', 0.2]) assert.match(tableAmount(empty), /amount-zero">–</);
  const head = pageHead({ eyebrow: 'Tahap 1', title: '<b>', sub: 'Isi' });
  assert.ok(head.includes('<h1>&lt;b&gt;</h1>') && !head.includes('page-actions'));
  assert.equal(roleLabel('qc'), 'QC');
  assert.equal(roleLabel(undefined), '-');
});

test('setiap tombol menulis jenisnya, supaya tombol utama tidak tampil abu-abu', async () => {
  const { readdirSync, readFileSync } = await import('node:fs');
  const folder = new URL('../frontend/js/modules/', import.meta.url);
  for (const name of readdirSync(folder)) {
    const plain = readFileSync(new URL(name, folder), 'utf8').match(/class="button(?! (?:primary|secondary|danger))[^"]*"/g);
    assert.equal(plain, null, `${name}: ${plain}`);
  }
});
