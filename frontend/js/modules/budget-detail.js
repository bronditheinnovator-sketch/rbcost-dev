import { esc, formatRupiah } from '../shared.js';
import { isServiceType } from './pengajuan.js';

const detailDate = value => value ? new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium' }).format(new Date(value)) : '-';
const statusLabel = value => ({ open: 'Open', need_review: 'Need Review', closed: 'Closed' }[value] || value || '-');
const statusClass = value => ({ open: 'wait', need_review: 'review', closed: 'closed' }[value] || '');
const detailSum = (items, key) => items.reduce((sum, item) => sum + (Number(item[key]) || 0), 0);

/**
 * Memasangkan transaksi ke item RAB lewat produk yang sama. Pemesanan yang dihapus tidak ikut dipasangkan.
 * `outside` berisi baris yang produknya tidak ada di RAB.
 */
export function linkBudgetItems(rabItems, transactions, waiting) {
  const products = new Set(rabItems.map(item => item.produk_id).filter(Boolean));
  const refs = new Map(), outside = new Set();
  for (const row of [...waiting, ...transactions.filter(item => !item.dihapus_pada)]) {
    if (!products.has(row.produk_id)) { outside.add(row); continue; }
    refs.set(row.produk_id, [...(refs.get(row.produk_id) || []), row]);
  }
  return { refs, outside };
}

/** Isi dialog rincian satu kategori budget. */
export function budgetDetailHtml(data) {
  const category = data?.kategori || {}, rabItems = data?.rab_items || [], waiting = data?.pengajuan_menunggu || [];
  // Nilai Pemesanan yang dihapus sudah dilepas dari kategori, jadi tidak dihitung lagi.
  const transactions = (data?.transaksi || []).map(item => item.dihapus_pada ? { ...item, nilai_aktual: 0, nilai_komitmen: 0 } : item);
  const actual = detailSum(transactions, 'nilai_aktual'), commitment = detailSum(transactions, 'nilai_komitmen');
  const service = isServiceType(category.jenis_item);
  const { refs, outside } = linkBudgetItems(rabItems, transactions, waiting);
  // Budget lama belum menyimpan produk per item, jadi belum bisa dipastikan ada atau tidak di RAB.
  const outsideLabel = rabItems.some(item => !item.produk_id) ? 'Belum terhubung ke item RAB' : 'Tidak ada di RAB';
  const outsideTag = item => !service && outside.has(item) ? ` <span class="tag review">${outsideLabel}</span>` : '';
  const reference = row => row.pemesanan_id
    ? `<div class="budget-detail-ref"><button type="button" class="budget-lv3-open" data-open-order-id="${esc(row.pemesanan_id)}" title="Buka detail Pemesanan">${esc(row.nomor_pengajuan || 'Pemesanan')}</button> <span class="tag ${statusClass(row.status_pemesanan)}">${esc(statusLabel(row.status_pemesanan))}</span> ${formatRupiah(row.nilai_total)}</div>`
    : `<div class="budget-detail-ref">${esc(row.nomor_pengajuan || 'Pengajuan')} <span class="tag wait">Menunggu</span> ${formatRupiah(row.nilai_total)}</div>`;
  const rabRow = item => `<tr><td>${esc(item.nama_item)}${item.kelompok ? `<small>${esc(item.kelompok)}</small>` : ''}</td><td>${Number(item.qty || 0).toLocaleString('id-ID')}</td><td>${esc(item.satuan || '-')}</td><td>${formatRupiah(item.nilai_total)}</td>${service ? '' : `<td>${(refs.get(item.produk_id) || []).map(reference).join('') || '-'}</td>`}</tr>`;
  const rabSection = `<section class="budget-detail-section">
      <div class="budget-detail-section-head"><div><h3>Item RAB</h3><p>Rincian penyusun budget kategori ini.${service ? ' Transaksinya tidak dipasangkan per pekerjaan karena keterangannya ditulis manual.' : ''}</p></div><strong>${formatRupiah(detailSum(rabItems, 'nilai_total'))}</strong></div>
      ${rabItems.length ? `<div class="budget-detail-table-wrap"><table class="budget-detail-table"><thead><tr><th>Nama item</th><th>Volume</th><th>Satuan</th><th>Nilai RAB</th>${service ? '' : '<th>Transaksi</th>'}</tr></thead><tbody>${rabItems.map(rabRow).join('')}</tbody></table></div>` : '<p class="budget-detail-empty">Belum ada rincian item RAB yang tercatat untuk kategori ini.</p>'}
    </section>`;
  const waitingCard = item => `<article class="budget-detail-transaction">
      <div class="budget-detail-transaction-head"><div><strong>${esc(item.nama_item || 'Item tanpa nama')}${outsideTag(item)}</strong><small>${esc(item.nomor_pengajuan || 'Pengajuan')} · ${esc(item.nama_pemohon || 'Pemohon tidak diketahui')} · ${detailDate(item.tanggal)}</small></div><span class="tag wait">Menunggu</span></div>
      ${item.keterangan ? `<p class="budget-detail-note">${esc(item.keterangan)}</p>` : ''}
      <div class="budget-detail-transaction-meta"><span>Qty: ${Number(item.qty || 0).toLocaleString('id-ID')} ${esc(item.satuan || '')}</span><span>Diajukan: <strong>${formatRupiah(item.nilai_total)}</strong></span></div>
    </article>`;
  const transactionCard = item => `<article class="budget-detail-transaction budget-detail-transaction-clickable" data-open-order-id="${esc(item.pemesanan_id)}" tabindex="0" role="button" aria-label="Buka detail Pemesanan ${esc(item.nomor_pengajuan || "")}">
              <div class="budget-detail-transaction-head">
                <div><strong>${esc(item.nama_item || 'Item tanpa nama')}${outsideTag(item)}</strong><small>${esc(item.nomor_pengajuan || 'Pengajuan')} · ${esc(item.nama_pemohon || 'Pemohon tidak diketahui')} · ${detailDate(item.tanggal)}</small></div>
                <span class="tag ${statusClass(item.status_pemesanan)}">${esc(statusLabel(item.status_pemesanan))}</span>
              </div>
              ${item.dihapus_pada ? `<p class="budget-detail-deleted-warning">Pemesanan dihapus pada ${detailDate(item.dihapus_pada)}. Alasan: ${esc(item.alasan_hapus || '-')}.</p>` : ''}
              <div class="budget-detail-transaction-meta"><span>Qty: ${Number(item.qty || 0).toLocaleString('id-ID')} ${esc(item.satuan || '')}</span><span>Harga aktual: ${formatRupiah(item.harga_aktual)}</span><span>Total item: <strong>${formatRupiah(item.nilai_total)}</strong></span></div>
              <div class="budget-detail-transaction-values"><span>Aktual <strong>${formatRupiah(item.nilai_aktual)}</strong></span><span>Komitmen <strong>${formatRupiah(item.nilai_komitmen)}</strong></span>${Number(item.nilai_dilepas) > 0 ? `<span>Kembali ke sisa budget <strong>${formatRupiah(item.nilai_dilepas)}</strong></span>` : ''}</div>
              ${Number(item.perubahan_harga_menunggu || 0) ? `<p class="budget-detail-note">${item.perubahan_harga_menunggu} perubahan harga menunggu persetujuan.</p>` : ''}
              ${(item.penerimaan || []).length ? `<details class="budget-detail-receipts"><summary>Riwayat QC / penerimaan (${item.penerimaan.length})</summary><div>${item.penerimaan.map(receipt => `<p><span class="tag ${receipt.status === 'disetujui' ? 'closed' : receipt.status === 'menunggu_review' ? 'wait' : 'rejected'}">${esc(receipt.status)}</span> ${Number(receipt.qty_diterima || 0).toLocaleString('id-ID')} ${esc(item.satuan || '')} · ${formatRupiah(receipt.nilai)} · ${detailDate(receipt.dibuat_pada)}${receipt.catatan ? ' · ' + esc(receipt.catatan) : ''}${receipt.alasan_kembali ? ' · Alasan: ' + esc(receipt.alasan_kembali) : ''}</p>`).join('')}</div></details>` : ''}
            </article>`;
  const transactionSection = `<section class="budget-detail-section">
      <div class="budget-detail-section-head"><div><h3>Asal transaksi & pengeluaran</h3><p>Item Pemesanan yang memakai kategori ini. Yang sudah dihapus tetap tampil, tetapi tidak dihitung.</p></div><strong>${formatRupiah(actual + commitment)}</strong></div>
      <div class="budget-detail-mini-totals"><span>Aktual tercatat <strong>${formatRupiah(actual)}</strong></span><span>Komitmen tersisa <strong>${formatRupiah(commitment)}</strong></span></div>
      ${transactions.length ? `<div class="budget-detail-transactions">${transactions.map(transactionCard).join('')}</div>` : '<p class="budget-detail-empty">Belum ada transaksi Pemesanan yang terhubung ke kategori ini.</p>'}
    </section>`;
  const waitingSection = waiting.length ? `<section class="budget-detail-section">
      <div class="budget-detail-section-head"><div><h3>Pengajuan menunggu persetujuan</h3><p>Belum menjadi Pemesanan, jadi belum mengurangi sisa budget.</p></div><strong>${formatRupiah(detailSum(waiting, 'nilai_total'))}</strong></div>
      <div class="budget-detail-transactions">${waiting.map(waitingCard).join('')}</div>
    </section>` : '';
  return `<section class="budget-detail-summary">
      <div><span>Budget kategori</span><strong>${formatRupiah(category.nilai_budget)}</strong></div>
      <div><span>Aktual kategori</span><strong>${formatRupiah(category.nilai_aktual)}</strong></div>
      <div><span>Komitmen kategori</span><strong>${formatRupiah(category.nilai_komitmen)}</strong></div>
      <div><span>Sisa kategori</span><strong>${formatRupiah(category.sisa)}</strong></div>
    </section>
    ${service ? waitingSection + transactionSection + rabSection : rabSection + waitingSection + transactionSection}
    <p class="budget-detail-footnote">Catatan: Material menjadi Aktual setelah penerimaan QC disetujui; Upah, Subkon PM, dan Subkon Purlog menjadi Aktual saat Pemesanan Closed. Komitmen adalah nilai Pemesanan yang belum menjadi Aktual. Pembayaran vendor tidak disamakan dengan realisasi biaya.</p>`;
}
