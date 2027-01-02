import { esc, formatRupiah } from '../shared.js';
import { isServiceType } from './pengajuan.js';

const DETAIL_ORDER_STATUS = { open: ['wait', 'Open'], need_review: ['review', 'Need Review'], closed: ['closed', 'Closed'] };
const DETAIL_RECEIPT_STATUS = { disetujui: 'disetujui', menunggu_review: 'menunggu persetujuan' };
const detailDate = value => value ? new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium' }).format(new Date(value)) : '-';
const detailQty = (qty, unit) => `${Number(qty || 0).toLocaleString('id-ID')} ${unit || ''}`.trim();
const detailSum = (items, key) => items.reduce((sum, item) => sum + (Number(item[key]) || 0), 0);

/** Nilai yang memakai budget. Pengajuan menunggu dan Pemesanan yang dihapus belum atau tidak lagi memakainya. */
const usedAmount = row => row.pemesanan_id && !row.dihapus_pada ? (Number(row.nilai_aktual) || 0) + (Number(row.nilai_komitmen) || 0) : 0;

/**
 * Memasangkan transaksi ke item RAB lewat produk yang sama. Item RAB dengan produk yang sama digabung
 * supaya transaksinya tidak dihitung dua kali. `outside` berisi transaksi yang produknya tidak ada di RAB.
 */
export function groupBudgetItems(rabItems, transactions, waiting) {
  const groups = new Map(), outside = [];
  for (const item of rabItems) {
    const key = item.produk_id || item, group = groups.get(key) || { name: item.nama_item, note: item.kelompok || '', volumes: [], budget: 0, rows: [] };
    group.volumes.push(detailQty(item.qty, item.satuan));
    group.budget += Number(item.nilai_total) || 0;
    groups.set(key, group);
  }
  for (const row of [...waiting, ...transactions.filter(item => !item.dihapus_pada)]) {
    ((row.produk_id && groups.get(row.produk_id)?.rows) || outside).push(row);
  }
  return { items: [...groups.values()].map(group => ({ ...group, used: group.rows.reduce((sum, row) => sum + usedAmount(row), 0) })), outside };
}

/** Isi satu baris transaksi: keterangan di kiri, nilai di kanan. */
function transactionParts(row, showName) {
  const order = Boolean(row.pemesanan_id), [tone, label] = row.dihapus_pada ? ['cancelled', 'Dihapus'] : order ? DETAIL_ORDER_STATUS[row.status_pemesanan] || ['', row.status_pemesanan || '-'] : ['wait', 'Menunggu'];
  const number = esc(row.nomor_pengajuan || (order ? 'Pemesanan' : 'Pengajuan'));
  const notes = [
    showName && row.nama_item, row.keterangan, detailQty(row.qty, row.satuan), row.nama_pemohon, detailDate(row.tanggal),
    row.dihapus_pada && `dihapus ${detailDate(row.dihapus_pada)}: ${row.alasan_hapus || '-'}`,
    !row.dihapus_pada && Number(row.nilai_dilepas) > 0 && `${formatRupiah(row.nilai_dilepas)} kembali ke sisa budget`,
    !row.dihapus_pada && Number(row.perubahan_harga_menunggu) > 0 && `${row.perubahan_harga_menunggu} perubahan harga menunggu`,
    ...(row.penerimaan || []).map(receipt => `QC ${detailQty(receipt.qty_diterima, row.satuan)} ${DETAIL_RECEIPT_STATUS[receipt.status] || receipt.status}, ${detailDate(receipt.dibuat_pada)}${receipt.catatan ? `, ${receipt.catatan}` : ''}${receipt.alasan_kembali ? `, alasan: ${receipt.alasan_kembali}` : ''}`)
  ].filter(Boolean);
  return {
    text: `${order ? `<button type="button" class="budget-lv3-open" data-open-order-id="${esc(row.pemesanan_id)}" title="Buka detail Pemesanan">${number}</button>` : number} <span class="tag ${tone}">${esc(label)}</span><small>${notes.map(esc).join(' · ')}</small>`,
    value: `${formatRupiah(order && !row.dihapus_pada ? usedAmount(row) : row.nilai_total)}${order ? '' : '<small>belum dihitung</small>'}`
  };
}

const lineHtml = ({ text, value }) => `<li class="budget-line"><div>${text}</div><span>${value}</span></li>`;
const linesHtml = rows => `<ul class="budget-lines">${rows.map(row => lineHtml(transactionParts(row, true))).join('')}</ul>`;
const foldHtml = (label, content, open = false) => `<details class="budget-fold"${open ? ' open' : ''}><summary>${label}</summary>${content}</details>`;

function itemTableHtml(rows) {
  return `<div class="budget-detail-table-wrap"><table class="budget-detail-table budget-item-table"><thead><tr><th>Item</th><th>RAB</th><th>Terpakai</th><th>Sisa</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

function itemRowHtml(item, index, open) {
  const left = item.budget - item.used, note = [item.note, item.volumes.join(' + ')].filter(Boolean).join(' · ');
  const waiting = item.rows.filter(row => !row.pemesanan_id).length, orders = item.rows.length - waiting;
  const count = [orders && `${orders} transaksi`, waiting && `${waiting} menunggu`].filter(Boolean).join(' · ');
  const name = item.rows.length
    ? `<button type="button" class="budget-item-toggle" data-item-toggle="${index}" aria-expanded="${open}">${esc(item.name)}</button> <span class="budget-item-count">${count}</span>` : esc(item.name);
  return `<tr${item.rows.length ? ` class="budget-item-open" data-item-row="${index}"` : ''}><td>${name}${note ? `<small>${esc(note)}</small>` : ''}</td>
    <td>${item.outside ? '-' : formatRupiah(item.budget)}</td><td>${item.used ? formatRupiah(item.used) : '-'}</td><td class="${!item.outside && left < 0 ? 'budget-negative' : ''}">${item.outside ? '-' : formatRupiah(left)}</td></tr>
    ${item.rows.map(row => { const { text, value } = transactionParts(row, item.outside); return `<tr class="budget-item-line" data-item-line="${index}"${open ? '' : ' hidden'}><td>${text}</td><td></td><td>${value}</td><td></td></tr>`; }).join('')}`;
}

/** Membuka atau menutup transaksi satu item. true jika kliknya memang untuk itu. */
export function toggleBudgetItem(container, target) {
  const row = target.closest('[data-item-row]');
  if (!row) return false;
  const button = row.querySelector('[data-item-toggle]'), open = button.getAttribute('aria-expanded') !== 'true';
  button.setAttribute('aria-expanded', String(open));
  container.querySelectorAll(`[data-item-line="${row.dataset.itemRow}"]`).forEach(line => { line.hidden = !open; });
  return true;
}

/** Isi dialog rincian satu kategori budget. */
export function budgetDetailHtml(data) {
  const category = data?.kategori || {}, rabItems = data?.rab_items || [], transactions = data?.transaksi || [], waiting = data?.pengajuan_menunggu || [];
  const service = isServiceType(category.jenis_item), active = transactions.filter(row => !row.dihapus_pada), deleted = transactions.filter(row => row.dihapus_pada);
  const count = value => value.toLocaleString('id-ID');
  const noTransaction = '<p class="budget-detail-empty">Belum ada transaksi di kategori ini.</p>';
  let body;
  if (service) {
    const rows = [...waiting, ...active];
    body = (rows.length ? `<div class="budget-detail-table-wrap">${linesHtml(rows)}</div>` : noTransaction)
      + (rabItems.length ? foldHtml(`Daftar pekerjaan di RAB (${count(rabItems.length)})`, `<ul class="budget-lines">${rabItems.map(item => lineHtml({ text: `${esc(item.nama_item)}<small>${esc([item.kelompok, detailQty(item.qty, item.satuan)].filter(Boolean).join(' · '))}</small>`, value: formatRupiah(item.nilai_total) })).join('')}</ul>`, !rows.length) : '');
  } else {
    const { items, outside } = groupBudgetItems(rabItems, transactions, waiting);
    const used = items.filter(item => item.rows.length), idle = items.filter(item => !item.rows.length);
    if (outside.length) {
      // Budget lama belum menyimpan produk per item, jadi belum bisa dipastikan ada atau tidak di RAB.
      used.push({ name: rabItems.some(item => !item.produk_id) ? 'Belum terhubung ke item RAB' : 'Di luar RAB', volumes: [], budget: 0, outside: true, rows: outside, used: outside.reduce((sum, row) => sum + usedAmount(row), 0) });
    }
    const idleTable = idle.length ? itemTableHtml(idle.map(item => itemRowHtml(item)).join('')) : '';
    body = used.length
      ? itemTableHtml(used.map((item, index) => itemRowHtml(item, index, used.length === 1)).join('')) + (idle.length ? foldHtml(`${count(idle.length)} item tanpa transaksi`, idleTable) : '')
      : noTransaction + idleTable;
  }
  const notes = [!service && 'Terpakai = Aktual + Komitmen.', waiting.length && 'Pengajuan menunggu belum mengurangi sisa budget.'].filter(Boolean);
  return `<section class="budget-detail-summary">
      <div><span>Budget</span><strong>${formatRupiah(category.nilai_budget)}</strong></div>
      <div><span>Aktual</span><strong>${formatRupiah(category.nilai_aktual)}</strong></div>
      <div><span>Komitmen</span><strong>${formatRupiah(category.nilai_komitmen)}</strong></div>
      <div><span>Sisa</span><strong class="${Number(category.sisa) < 0 ? 'budget-negative' : ''}">${formatRupiah(category.sisa)}</strong></div>
    </section>
    <section class="budget-detail-section">${body}${deleted.length ? foldHtml(`Riwayat dihapus (${count(deleted.length)})`, linesHtml(deleted)) : ''}</section>
    ${notes.length ? `<p class="budget-detail-footnote">${notes.join(' ')}</p>` : ''}`;
}
