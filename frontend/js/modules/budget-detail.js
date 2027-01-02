import { esc, formatRupiah } from '../shared.js';
import { isServiceType } from './pengajuan.js';

const DETAIL_ORDER_STATUS = { open: ['wait', 'Open'], need_review: ['review', 'Need Review'], closed: ['closed', 'Closed'] };
const DETAIL_RECEIPT_STATUS = { disetujui: 'disetujui', menunggu_review: 'menunggu persetujuan' };
const LONG_RAB_LIST = 10;
const detailDate = value => value ? new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium' }).format(new Date(value)) : '-';
const detailQty = (qty, unit) => `${Number(qty || 0).toLocaleString('id-ID')} ${unit || ''}`.trim();
const detailSum = (items, key) => items.reduce((sum, item) => sum + (Number(item[key]) || 0), 0);
const moneyOrDash = value => Number(value) ? formatRupiah(value) : '-';

/**
 * Item RAB beserta nilai yang sudah terpakai, dipasangkan lewat produk yang sama. Item dengan produk yang sama
 * digabung supaya transaksinya tidak dihitung dua kali. `outside` berisi transaksi yang produknya tidak ada di RAB.
 */
export function groupBudgetItems(rabItems, transactions) {
  const groups = new Map(), outside = new Set();
  for (const item of rabItems) {
    const key = item.produk_id || item, group = groups.get(key) || { name: item.nama_item, note: item.kelompok || '', volumes: [], budget: 0, used: 0 };
    group.volumes.push(detailQty(item.qty, item.satuan));
    group.budget += Number(item.nilai_total) || 0;
    groups.set(key, group);
  }
  for (const row of transactions) {
    const group = row.produk_id && groups.get(row.produk_id);
    if (group) group.used += (Number(row.nilai_aktual) || 0) + (Number(row.nilai_komitmen) || 0);
    else outside.add(row);
  }
  return { items: [...groups.values()].sort((a, b) => b.used - a.used), outside };
}

const tableHtml = (heads, rows, foot = '', kind = '') => `<div class="budget-detail-table-wrap"><table class="budget-detail-table ${kind}"><thead><tr>${heads.map(head => `<th>${head}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody>${foot ? `<tfoot>${foot}</tfoot>` : ''}</table></div>`;
const rowHtml = cells => `<tr>${cells.map(cell => `<td>${cell}</td>`).join('')}</tr>`;
const sectionHtml = (title, help, content) => `<section class="budget-detail-section"><h3>${title}</h3><p class="budget-detail-help">${help}</p>${content}</section>`;
const foldHtml = (label, content) => `<details class="budget-fold"><summary>${label}</summary>${content}</details>`;

function transactionCell(row, tone, label) {
  const number = esc(row.nomor_pengajuan || '-');
  return `${row.pemesanan_id ? `<button type="button" class="budget-lv3-open" data-open-order-id="${esc(row.pemesanan_id)}" title="Buka detail Pemesanan">${number}</button>` : number} <span class="tag ${tone}">${esc(label)}</span><small>${detailDate(row.tanggal)} · ${esc(row.nama_pemohon || '-')}</small>`;
}

function goodsCell(row, outsideLabel = '') {
  const notes = [
    detailQty(row.qty, row.satuan), row.keterangan, outsideLabel,
    Number(row.nilai_dilepas) > 0 && `${formatRupiah(row.nilai_dilepas)} kembali ke sisa budget`,
    Number(row.perubahan_harga_menunggu) > 0 && `${row.perubahan_harga_menunggu} perubahan harga menunggu`,
    ...(row.penerimaan || []).map(receipt => `QC ${detailQty(receipt.qty_diterima, row.satuan)} ${DETAIL_RECEIPT_STATUS[receipt.status] || receipt.status}${receipt.alasan_kembali ? `, alasan: ${receipt.alasan_kembali}` : ''}`)
  ].filter(Boolean);
  return `${esc(row.nama_item || 'Item tanpa nama')}<small>${notes.map(esc).join(' · ')}</small>`;
}

/** Isi dialog rincian satu kategori budget. Urutannya: angka, transaksi, yang menunggu, lalu rencana di RAB. */
export function budgetDetailHtml(data) {
  const category = data?.kategori || {}, rabItems = data?.rab_items || [], waiting = data?.pengajuan_menunggu || [];
  const active = (data?.transaksi || []).filter(row => !row.dihapus_pada), deleted = (data?.transaksi || []).filter(row => row.dihapus_pada);
  const service = isServiceType(category.jenis_item), thing = service ? 'Pekerjaan' : 'Barang';
  const { items, outside } = groupBudgetItems(rabItems, active);
  // Budget lama belum menyimpan produk per item, jadi belum bisa dipastikan ada atau tidak di RAB.
  const outsideLabel = rabItems.some(item => !item.produk_id) ? 'belum terhubung ke item RAB' : 'tidak ada di RAB';

  const figure = (sign, label, value, help, tone = '') => `<div><span>${label}</span><strong class="${tone}">${sign ? `<i>${sign}</i> ` : ''}${formatRupiah(value)}</strong><small>${help}</small></div>`;
  const summary = `<section class="budget-detail-summary">
      ${figure('', 'Budget', category.nilai_budget, 'Rencana biaya')}
      ${figure('−', 'Aktual', category.nilai_aktual, 'Sudah menjadi biaya')}
      ${figure('−', 'Komitmen', category.nilai_komitmen, 'Sudah dipesan, belum menjadi biaya')}
      ${figure('=', 'Sisa', category.sisa, 'Masih bisa diajukan', Number(category.sisa) < 0 ? 'budget-negative' : '')}
    </section>`;

  const transactionSection = sectionHtml('Transaksi', 'Pesanan yang memakai budget ini, terbaru di atas. Klik nomornya untuk melihat detail.', active.length
    ? tableHtml(['Transaksi', thing, 'Aktual', 'Komitmen'], active.map(row => rowHtml([
      transactionCell(row, ...(DETAIL_ORDER_STATUS[row.status_pemesanan] || ['', row.status_pemesanan || '-'])),
      goodsCell(row, !service && outside.has(row) ? outsideLabel : ''), moneyOrDash(row.nilai_aktual), moneyOrDash(row.nilai_komitmen)
    ])), rowHtml(['Total', '', formatRupiah(detailSum(active, 'nilai_aktual')), formatRupiah(detailSum(active, 'nilai_komitmen'))]), 'budget-trx-table')
    : '<p class="budget-detail-empty">Belum ada pesanan.</p>');

  const waitingSection = waiting.length ? sectionHtml('Menunggu persetujuan', 'Belum disetujui, jadi belum mengurangi Sisa di atas.',
    tableHtml(['Pengajuan', thing, 'Diajukan'], waiting.map(row => rowHtml([transactionCell(row, 'wait', 'Menunggu'), goodsCell(row), formatRupiah(row.nilai_total)])), '', 'budget-trx-table')) : '';

  // Transaksi Upah dan Subkon PM ditulis manual, jadi tidak bisa dipasangkan ke tiap pekerjaan.
  const rabTable = service
    ? tableHtml([thing, 'Volume', 'Budget'], rabItems.map(item => rowHtml([`${esc(item.nama_item)}${item.kelompok ? `<small>${esc(item.kelompok)}</small>` : ''}`, esc(detailQty(item.qty, item.satuan)), formatRupiah(item.nilai_total)])))
    : tableHtml([thing, 'Volume', 'Budget', 'Terpakai', 'Sisa'], items.map(item => rowHtml([
      `${esc(item.name)}${item.note ? `<small>${esc(item.note)}</small>` : ''}`, esc(item.volumes.join(' + ')), formatRupiah(item.budget), moneyOrDash(item.used),
      `<span class="${item.budget < item.used ? 'budget-negative' : ''}">${formatRupiah(item.budget - item.used)}</span>`
    ])));
  const rabSection = sectionHtml('Rencana di RAB', service ? 'Daftar pekerjaan yang membentuk budget ini.' : 'Daftar barang yang membentuk budget ini. Terpakai = Aktual + Komitmen.', !rabItems.length
    ? '<p class="budget-detail-empty">Budget ini tidak punya rincian RAB.</p>'
    : rabItems.length > LONG_RAB_LIST ? foldHtml(`Lihat ${rabItems.length.toLocaleString('id-ID')} ${thing.toLowerCase()}`, rabTable) : rabTable);

  const deletedFold = deleted.length ? foldHtml(`Lihat ${deleted.length.toLocaleString('id-ID')} transaksi yang sudah dihapus`,
    tableHtml(['Transaksi', thing, 'Nilai'], deleted.map(row => rowHtml([
      transactionCell(row, 'cancelled', 'Dihapus'), `${goodsCell(row)}<small>${esc(`Dihapus ${detailDate(row.dihapus_pada)}: ${row.alasan_hapus || '-'}`)}</small>`, formatRupiah(row.nilai_total)
    ])), '', 'budget-trx-table')) : '';
  return summary + transactionSection + waitingSection + rabSection + deletedFold;
}
