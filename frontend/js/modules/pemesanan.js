import { esc, exactAmount, formatRupiah, parseMoney, setMoney, showNotice } from '../shared.js';
import { RBC_RPC } from '../api/rbcost-rpc.js';
import { openDeleteTransaction } from './hapus-transaksi.js';

const moneyPemesanan = (value) => formatRupiah(Number(value) || 0);
const dateLabelPemesanan = (value) => value
  ? new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
  : '-';

const ORDER_STATUS = {
  open: { label: 'Open', className: 'wait' },
  need_review: { label: 'Need Review', className: 'review' },
  closed: { label: 'Closed', className: 'closed' }
};
const PROOF_TYPES = [
  ['dana_masuk', 'Bukti dana masuk'],
  ['transfer_vendor', 'Bukti transfer vendor'],
  ['kuitansi', 'Kuitansi']
];

export function renderPemesanan(state) {
  return `
    <div class="eyebrow">Pengadaan proyek · Tahap 2</div>
    <h1>Pemesanan <span class="tag">Order Management</span></h1>
    <p class="sub">Daftar transaksi dari Pengajuan yang telah disetujui. Pemesanan dibuat otomatis dan dimulai dengan status Open.</p>
    <div class="order-toolbar">
      <label class="project-field order-search"><span>Cari Pemesanan</span><input id="orderSearch" type="search" placeholder="Nomor pengajuan, item, pemohon..."></label>
      <label class="project-field"><span>Status</span><select id="orderStatus"><option value="">Semua status</option><option value="open">Open</option><option value="need_review">Need Review</option><option value="closed">Closed</option></select></label>
      <button class="button secondary" id="orderRefresh" type="button">Muat Ulang</button>
    </div>
    <div id="orderSummary" class="order-summary"></div>
    <div id="orderListState" class="box pr-list-state" aria-live="polite">Memuat Pemesanan...</div>
    <div id="orderList" class="order-list"></div>
    <dialog id="orderDetailDialog" class="order-detail-dialog">
      <div class="order-detail-shell">
        <div class="order-detail-header">
          <div><div class="eyebrow">Detail transaksi</div><h2 id="orderDetailTitle">Pemesanan</h2></div>
          <div class="order-detail-header-actions"><button type="button" class="button secondary" id="orderDeleteButton" hidden>Hapus Pemesanan</button><button type="button" class="button secondary" id="orderDetailClose">Tutup</button></div>
        </div>
        <div class="order-detail-workspace">
          <div id="orderDetailContent" class="order-detail-content-pane" aria-live="polite">Memuat detail...</div>
          <aside id="orderProofPreviewPanel" class="order-proof-preview-panel" hidden>
            <div class="order-proof-preview-head"><div class="order-proof-preview-drag-handle" title="Geser panel preview"><span aria-hidden="true">⠿</span><strong id="orderProofPreviewTitle">Preview bukti</strong></div><div class="order-proof-preview-tools"><button type="button" class="button secondary" id="orderProofZoomOut" aria-label="Perkecil" title="Perkecil">−</button><button type="button" class="button secondary" id="orderProofZoomReset" title="Reset zoom">100%</button><button type="button" class="button secondary" id="orderProofZoomIn" aria-label="Perbesar" title="Perbesar">+</button><button type="button" class="button secondary" id="orderProofPreviewClose">Tutup preview</button></div></div>
            <div id="orderProofPreviewBody" class="order-proof-preview-body"><span class="pr-muted">Pilih bukti untuk melihat preview.</span></div>
          </aside>
        </div>
      </div>
    </dialog>
    <dialog id="orderPriceEditDialog" class="order-proof-delete-dialog">
      <form id="orderPriceEditForm" class="order-proof-delete-content">
        <div class="order-proof-delete-heading"><div><h2>Ajukan perubahan subtotal</h2><p id="orderPriceEditItemName">Item Pemesanan</p></div></div>
        <label class="project-field"><span>Subtotal aktual baru (Rp)</span><input id="orderPriceNewSubtotal" name="subtotal" type="text" inputmode="numeric" autocomplete="off" data-money required></label>
        <label class="project-field"><span>Alasan perubahan</span><textarea id="orderPriceReason" name="alasan" rows="3" minlength="3" maxlength="500" required placeholder="Contoh: Harga final vendor setelah negosiasi."></textarea></label>
        <div class="order-proof-delete-actions"><button type="button" class="button secondary" id="orderPriceEditCancel">Batal</button><button type="submit" class="button">Ajukan untuk Persetujuan</button></div>
      </form>
    </dialog>
    <dialog id="orderActionDeleteDialog" class="order-proof-delete-dialog"><form id="orderActionDeleteForm" class="order-proof-delete-content"><div class="order-proof-delete-heading"><span class="order-proof-delete-symbol">!</span><div><h2 id="orderActionDeleteTitle">Konfirmasi penghapusan</h2><p id="orderActionDeleteMessage"></p></div></div><label class="project-field"><span>Alasan</span><textarea id="orderActionDeleteReason" name="alasan" rows="3" minlength="3" maxlength="500" required placeholder="Tuliskan alasan minimal 3 karakter."></textarea></label><div class="order-proof-delete-actions"><button type="button" class="button secondary" id="orderActionDeleteCancel">Batal</button><button type="submit" class="button pr-button-danger" id="orderActionDeleteConfirm">Hapus</button></div></form></dialog>
    <dialog id="orderProofDeleteDialog" class="order-proof-delete-dialog">
      <div class="order-proof-delete-content">
        <div class="order-proof-delete-heading"><span class="order-proof-delete-symbol">!</span><div><h2>Hapus bukti pembayaran?</h2><p id="orderProofDeleteMessage">File ini akan dihapus dari daftar bukti aktif.</p></div></div>
        <div class="order-proof-delete-actions"><button type="button" class="button secondary" id="orderProofDeleteCancel">Batal</button><button type="button" class="button pr-button-danger" id="orderProofDeleteConfirm">Hapus bukti</button></div>
      </div>
    </dialog>
  `;
}

export function bindPemesanan(state) {
  const root = document.getElementById('moduleRoot');
  if (!root || !state.activeProjectId) return;
  const $ = (id) => document.getElementById(id);
  const list = $('orderList');
  const listState = $('orderListState');
  const summary = $('orderSummary');
  const dialog = $('orderDetailDialog');
  const detailContent = $('orderDetailContent');
  let orders = [];
  let activeOrderId = null;
  const activeRole = state.profile?.is_admin ? 'admin' : (state.activeRole || state.role);
  const canPay = activeRole === 'pemohon' || activeRole === 'admin';
  const canApprovePrice = activeRole === 'approver' || activeRole === 'admin';
  const canDeleteOrder = activeRole === 'pemohon' || activeRole === 'approver' || activeRole === 'admin';
  const canDeletePayment = activeRole === 'approver' || activeRole === 'admin';
  const canDeleteProof = activeRole === 'pemohon' || activeRole === 'approver' || activeRole === 'admin';
  let priceEditItemId = null;

  function renderList() {
    const query = ($('orderSearch')?.value || '').trim().toLowerCase();
    const status = $('orderStatus')?.value || '';
    const filtered = orders.filter((order) => {
      const haystack = [
        order.nomor_pengajuan, order.nama_pemohon, order.email_pemohon,
        ...(order.items || []).map((item) => item.nama_item)
      ].join(' ').toLowerCase();
      return (!query || haystack.includes(query)) && (!status || order.status === status);
    });

    const openCount = orders.filter((order) => order.status === 'open').length;
    const reviewCount = orders.filter((order) => order.status === 'need_review').length;
    const closedCount = orders.filter((order) => order.status === 'closed').length;
    summary.innerHTML = `
      <div class="order-stat"><span>Total Pemesanan</span><strong>${orders.length}</strong></div>
      <div class="order-stat"><span>Open</span><strong>${openCount}</strong></div>
      <div class="order-stat"><span>Need Review</span><strong>${reviewCount}</strong></div>
      <div class="order-stat"><span>Closed</span><strong>${closedCount}</strong></div>
    `;

    listState.hidden = true;
    if (!filtered.length) {
      list.innerHTML = '<div class="box project-empty">Belum ada Pemesanan yang cocok dengan pencarian atau filter ini.</div>';
      return;
    }

    list.innerHTML = `
      <div class="order-table-wrap">
        <table class="order-board-table">
          <thead>
            <tr>
              <th>Tanggal</th>
              <th>No. Pengajuan</th>
              <th>Item</th>
              <th>Pemohon</th>
              <th class="order-board-money">Total Aktual</th>
              <th class="order-board-money">Sisa Tagihan</th>
              <th>Status</th>
              <th class="order-board-action">Aksi</th>
            </tr>
          </thead>
          <tbody>
            ${filtered.map((order) => {
              const statusInfo = ORDER_STATUS[order.status] || { label: order.status, className: '' };
              const pendingPrice = Number(order.perubahan_harga_menunggu || 0);
              const items = order.items || [];
              const total = items.reduce((sum, item) => sum + Number(item.subtotal || 0), 0);
              const paid = Number(order.total_dibayar || 0);
              const remaining = Math.max(0, total - paid);
              const itemPreview = items.length
                ? `${items[0].nama_item || 'Item'}${items.length > 1 ? ` + ${items.length - 1} item lainnya` : ''}`
                : 'Belum ada rincian item';
              return `
                <tr>
                  <td class="order-board-date">${esc(dateLabelPemesanan(order.dibuat_pada))}</td>
                  <td class="order-board-number">
                    <strong>${esc(order.nomor_pengajuan || 'Pemesanan')}</strong>
                    <small>${esc([order.kode_proyek, order.nama_proyek].filter(Boolean).join(' — '))}</small>
                  </td>
                  <td class="order-board-items" title="${esc(items.map((item) => item.nama_item).join(', '))}">${esc(itemPreview)}</td>
                  <td>${esc(order.nama_pemohon || order.email_pemohon || '-')}</td>
                  <td class="order-board-money"><strong>${moneyPemesanan(total)}</strong></td>
                  <td class="order-board-money order-board-remaining"><strong>${moneyPemesanan(remaining)}</strong></td>
                  <td><div class="order-board-status"><span class="tag ${esc(statusInfo.className)}">${esc(statusInfo.label)}</span>${pendingPrice ? `<span class="order-price-pending-flag" title="${pendingPrice} perubahan harga menunggu persetujuan" aria-label="${pendingPrice} perubahan harga menunggu persetujuan"><span aria-hidden="true">✎</span> ${pendingPrice}</span>` : ""}</div></td>
                  <td class="order-board-action"><button class="button secondary order-detail-open" type="button" data-order-id="${esc(order.id)}">Detail</button></td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  async function handleOrderReviewAction(action) {
    if (!activeOrderId) return;
    let reason = '';
    if (action === 'kembalikan') {
      reason = window.prompt('Alasan mengembalikan Pemesanan (minimal 3 karakter):') || '';
      if (reason.trim().length < 3) return;
    } else if (action === 'tutup' && !window.confirm('Tutup Pemesanan ini? Statusnya akan menjadi Closed dan tidak dapat diubah melalui alur biasa.')) {
      return;
    }
    const buttons = detailContent.querySelectorAll('[data-order-review-action]');
    buttons.forEach(button => { button.disabled = true; });
    try {
      if (action === 'ajukan') {
        await state.bridge.callRpc(RBC_RPC.AJUKAN_REVIEW_PEMESANAN, { p_pemesanan_id: activeOrderId });
        showNotice('Pemesanan berhasil diajukan untuk review Approver.');
      } else {
        await state.bridge.callRpc(RBC_RPC.PUTUSKAN_REVIEW_PEMESANAN, {
          p_pemesanan_id: activeOrderId, p_aksi: action, p_alasan: reason
        });
        showNotice(action === 'tutup' ? 'Pemesanan berhasil ditutup.' : 'Pemesanan dikembalikan ke Open.');
      }
      await openDetail(activeOrderId);
      await refresh();
    } catch (error) {
      showNotice(error?.message || 'Status Pemesanan gagal diperbarui.');
      buttons.forEach(button => { button.disabled = false; });
    }
  }

  function renderDetail(data) {
    activeOrderId = data.id;
    $('orderDetailTitle').textContent = data.nomor_pengajuan || 'Detail Pemesanan';
    const items = data.items || [];
    const payments = data.pembayaran || [];
    const activePayments = payments.filter(payment => !payment.dibatalkan);
    const proofs = data.bukti || [];
    const total = Number(data.total || 0);
    const paid = Number(data.total_dibayar || 0);
    // Dibulatkan ke sen supaya sisa tagihan tidak berupa pecahan yang tidak bisa dibayar.
    const remaining = Math.max(0, Math.round((total - paid) * 100) / 100);
    const statusInfo = ORDER_STATUS[data.status] || { label: data.status, className: '' };
    const changes = items.flatMap(item => (item.perubahan_harga || []).map(change => ({ ...change, nama_item: item.nama_item })));
    const pendingChanges = changes.filter(change => change.status === 'menunggu');
    const completedChanges = changes.filter(change => change.status !== 'menunggu');
    const proofKinds = new Set(proofs.map(proof => proof.jenis_bukti));
    const allProofKindsPresent = PROOF_TYPES.every(([type]) => proofKinds.has(type));
    const canSubmitReview = canPay && data.status === 'open' && paid + 0.005 >= total && allProofKindsPresent && !pendingChanges.length;
    const reviewActionPanel = data.status === 'open' && canPay
      ? `<section class="order-action-section order-review-action"><h3>Pengajuan Review</h3><p class="pr-muted">Pemesanan hanya dapat diajukan setelah pembayaran lunas, ketiga kategori bukti tersedia, dan tidak ada perubahan harga yang menunggu persetujuan.</p><button type="button" class="button" data-order-review-action="ajukan" ${canSubmitReview ? '' : 'disabled'}>Ajukan untuk Review</button></section>`
      : data.status === 'need_review' && canApprovePrice
        ? `<section class="order-action-section order-review-action"><h3>Review Pemesanan</h3><p class="pr-muted">Periksa nominal pembayaran dan bukti transaksi sebelum menutup Pemesanan.</p><div class="order-review-actions"><button type="button" class="button secondary" data-order-review-action="kembalikan">Kembalikan ke Pemohon</button><button type="button" class="button" data-order-review-action="tutup">Setujui &amp; Closed</button></div></section>`
        : '';
    const isOrderOwner = data.pemohon_id && data.pemohon_id === state.profile?.user_id;
    const deleteOrderButton = $('orderDeleteButton');
    const mayDeleteThisOrder = canDeleteOrder && (activeRole !== 'pemohon' || isOrderOwner);
    deleteOrderButton.hidden = !mayDeleteThisOrder;
    deleteOrderButton.textContent = activeRole === 'admin' ? 'Hapus transaksi' : 'Hapus Pemesanan';
    const paymentBlocksDelete = activeRole !== 'admin' && activePayments.length > 0;
    deleteOrderButton.disabled = paymentBlocksDelete;
    deleteOrderButton.title = paymentBlocksDelete ? 'Batalkan seluruh pembayaran aktif terlebih dahulu.' : activeRole === 'admin' ? 'Lihat dampaknya sebelum menghapus seluruh transaksi' : 'Hapus Pemesanan ini';
    detailContent.innerHTML = `
      <div class="order-detail-meta">
        <span class="tag ${esc(statusInfo.className)}">${esc(statusInfo.label)}</span>
        <span>${esc(data.kode_proyek || '')} — ${esc(data.nama_proyek || '')}</span>
        <span>Pemohon: ${esc(data.nama_pemohon || data.email_pemohon || '-')}</span>
      </div>
      ${data.alasan_kembali ? `<p class="order-return-note"><strong>Catatan pengembalian:</strong> ${esc(data.alasan_kembali)}</p>` : ''}
      ${reviewActionPanel}
      ${pendingChanges.length ? `<section class="order-price-approval-panel"><div class="order-price-approval-heading"><div><strong>Perlu Persetujuan</strong><span>${pendingChanges.length} perubahan harga menunggu keputusan</span></div><span class="tag wait">Menunggu</span></div>${pendingChanges.map(change => `<article class="order-price-approval-item"><div><strong>${esc(change.nama_item)}</strong><span>${moneyPemesanan(change.subtotal_lama)} → ${moneyPemesanan(change.subtotal_baru)}</span><p>${esc(change.alasan)}</p><small>Diajukan ${esc(change.diajukan_oleh || '')} · ${esc(dateLabelPemesanan(change.dibuat_pada))}</small></div>${canApprovePrice ? `<div class="order-price-decision"><button type="button" class="button secondary order-price-decision-btn" data-change-id="${esc(change.id)}" data-decision="tolak">Tolak</button><button type="button" class="button order-price-decision-btn" data-change-id="${esc(change.id)}" data-decision="setujui">Setujui</button></div>` : ''}</article>`).join('')}</section>` : ''}
      <h3>Rincian item</h3>
      <div class="order-detail-table-wrap">
        <table class="order-items-table">
          <thead><tr><th>Item</th><th>Qty</th><th>Harga Pengajuan</th><th>Harga Aktual</th><th>Selisih</th><th>Subtotal Aktual</th></tr></thead>
          <tbody>${items.map(item => {
            const difference = Number(item.harga_aktual || 0) - Number(item.harga_pengajuan || 0);
            return `<tr>
              <td><strong>${esc(item.nama_item)}</strong><small>${esc(item.kategori_nama || '')}</small></td>
              <td class="order-items-qty">${esc(item.qty)} ${esc(item.satuan)}</td>
              <td>${moneyPemesanan(item.harga_pengajuan)}</td>
              <td><strong>${moneyPemesanan(item.harga_aktual)}</strong></td>
              <td class="${difference > 0 ? 'order-delta-up' : difference < 0 ? 'order-delta-down' : ''}">${difference > 0 ? '+' : ''}${moneyPemesanan(difference)}</td>
              <td class="order-item-subtotal"><span class="order-item-subtotal-line"><strong>${moneyPemesanan(item.subtotal)}</strong><span class="order-price-item-status-slot">${(item.perubahan_harga || []).length ? `<span class="order-price-item-status status-${esc(item.perubahan_harga[0].status)}">${item.perubahan_harga[0].status === 'menunggu' ? 'Menunggu' : item.perubahan_harga[0].status === 'ditolak' ? 'Ditolak' : 'Disetujui'}</span>` : ''}</span>${canPay && data.status === 'open' && !(item.perubahan_harga || []).some(change => change.status === 'menunggu') ? '<button type="button" class="order-price-edit" data-item-id="' + esc(item.id) + '" data-item-name="' + esc(item.nama_item) + '" data-subtotal="' + esc(item.subtotal) + '" aria-label="Edit subtotal ' + esc(item.nama_item) + '" title="Ajukan perubahan subtotal">✎</button>' : '<span class="order-price-edit-placeholder" aria-hidden="true"></span>'}</span></td>
            </tr>
`;
          }).join('')}</tbody>
        </table>
      </div>
      ${completedChanges.length ? `<details class="order-price-history"><summary>Riwayat perubahan harga (${completedChanges.length})</summary><div>${completedChanges.map(change => `<p><strong>${esc(change.nama_item)}</strong> · ${change.status === 'disetujui' ? 'Disetujui' : 'Ditolak'} · ${moneyPemesanan(change.subtotal_lama)} → ${moneyPemesanan(change.subtotal_baru)} · ${esc(change.alasan)} · ${esc(dateLabelPemesanan(change.diputuskan_pada || change.dibuat_pada))}</p>`).join('')}</div></details>` : ''}
      <div class="order-detail-totals"><div><span>Total transaksi</span><strong>${moneyPemesanan(total)}</strong></div><div><span>Total dibayar</span><strong>${moneyPemesanan(paid)}</strong></div><div><span>Sisa tagihan</span><strong>${moneyPemesanan(remaining)}</strong></div></div>
      ${canPay && data.status === 'open' ? `
        <section class="order-action-section">
          <h3>Tambah transaksi pembayaran</h3>
          <form id="orderPaymentForm" class="order-payment-form">
            <label class="project-field"><span>Nominal pembayaran (Rp)</span><input name="jumlah" type="text" inputmode="numeric" autocomplete="off" data-money data-remaining="${remaining}" required placeholder="Contoh: 500.000"></label>
            <label class="project-field"><span>Catatan (opsional)</span><input name="catatan" maxlength="500" placeholder="Keterangan pembayaran"></label>
            <button class="button" type="submit" ${remaining <= 0 ? 'disabled' : ''}>Simpan Pembayaran</button>
          </form>
          <p class="pr-muted">Tambahkan bukti melalui tombol (+) pada galeri masing-masing kategori. File akan langsung diunggah setelah dipilih. Format JPG, PNG, WebP, atau PDF; maksimal 10 MB per file.</p>
        </section>
      ` : '<p class="pr-muted">Mode lihat saja. Hanya Pemohon atau Admin dapat mencatat pembayaran dan mengunggah bukti saat status Open.</p>'}
      <h3>Riwayat pembayaran</h3>
      ${canDeletePayment && activePayments.length && data.status !== 'open' ? `<p class="pr-muted">${data.status === 'need_review' ? 'Untuk membatalkan pembayaran, kembalikan Pemesanan ke Open dulu.' : 'Pembayaran tidak dapat dibatalkan karena Pemesanan sudah Closed.'}</p>` : ''}
      ${payments.length ? `<div class="order-payment-history-wrap"><table class="order-payment-history"><thead><tr><th>Waktu</th><th>Keterangan</th><th>Nominal</th><th>Status</th></tr></thead><tbody>${payments.map(p => `<tr data-payment-id="${esc(p.id)}"><td class="order-payment-time">${esc(dateLabelPemesanan(p.dibuat_pada))}</td><td><strong>${esc(p.catatan || 'Tanpa catatan')}</strong><small>${esc(p.dibuat_oleh || '')}</small>${p.dibatalkan && p.alasan_batal ? `<small class="order-payment-cancel-reason">${esc(p.alasan_batal)}</small>` : ''}</td><td class="order-payment-amount">${moneyPemesanan(p.jumlah)}</td><td>${p.dibatalkan ? '<span class="tag rejected">Dibatalkan</span>' : '<span class="tag closed">Tercatat</span>'}</td></tr>`).join('')}</tbody></table></div>` : '<p class="pr-muted">Belum ada transaksi pembayaran.</p>'}
      <h3>Bukti pembayaran <span class="pr-muted">(${new Set(proofs.map(p => p.jenis_bukti)).size}/3 kategori · ${proofs.length} file)</span></h3>
      <div class="order-proof-list">
        ${PROOF_TYPES.map(([type, label]) => {
          const categoryProofs = proofs.filter(proof => proof.jenis_bukti === type);
          return `<div class="order-proof-row">
            <div>
              <div class="order-proof-category-head">
                <div><strong>${esc(label)}</strong><span class="pr-muted">${categoryProofs.length ? categoryProofs.length + ' file' : 'Belum diunggah'}</span></div>
                ${categoryProofs.length ? '<span class="tag">Tersedia</span>' : '<span class="tag wait">Belum ada</span>'}
              </div>
              <div class="order-proof-gallery">${categoryProofs.map(proof => `<div class="order-proof-file"><span>${esc(proof.nama_file)}</span><div class="order-proof-file-actions"><button type="button" class="order-proof-view" data-path="${esc(proof.storage_path)}" data-mime="${esc(proof.mime_type || '')}" aria-label="Lihat ${esc(proof.nama_file)}">${String(proof.mime_type || '').startsWith('image/') ? '<span class="order-proof-thumb-placeholder">Memuat preview...</span>' : '<span class="order-proof-pdf-thumb"><strong>PDF</strong><small>Klik untuk buka</small></span>'}</button>${canDeleteProof && data.status === 'open' ? `<button type="button" class="order-proof-delete-icon" data-proof-id="${esc(proof.id)}" data-proof-name="${esc(proof.nama_file)}" aria-label="Hapus ${esc(proof.nama_file)}" title="Hapus bukti">−</button>` : ''}</div></div>`).join('')}${canPay && data.status === 'open' ? `<button type="button" class="order-proof-add" data-proof-type="${type}" aria-label="Tambah ${esc(label)}"><strong>+</strong><span>Tambah</span></button>` : ''}</div>
              ${canPay && data.status === 'open' ? `<span class="order-proof-upload-status" data-upload-status="${type}" aria-live="polite"></span>` : ''}
            </div>
          </div>`;
        }).join('')}
      </div>
    `;
    if (!dialog.open) dialog.showModal();
    if (canDeletePayment && data.status === 'open') {
      detailContent.querySelectorAll('[data-payment-id]').forEach(row => {
        const statusCell = row.lastElementChild;
        if (statusCell && !statusCell.textContent.includes('Dibatalkan')) {
          const button = document.createElement('button');
          button.type = 'button'; button.className = 'order-payment-delete';
          button.textContent = '×'; button.title = 'Hapus riwayat pembayaran';
          button.setAttribute('aria-label', 'Hapus riwayat pembayaran');
          button.dataset.paymentId = row.dataset.paymentId;
          statusCell.append(' ', button);
        }
      });
    }
    hydrateProofGallery(proofs);
  }

  async function hydrateProofGallery(proofs) {
    const imageProofs = proofs.filter(proof => String(proof.mime_type || '').startsWith('image/'));
    await Promise.all(imageProofs.map(async proof => {
      const button = Array.from(detailContent.querySelectorAll('.order-proof-view')).find(node => node.dataset.path === proof.storage_path);
      if (!button) return;
      try {
        const url = await state.bridge.createSignedStorageUrl(proof.storage_path, 300);
        const image = document.createElement('img');
        image.className = 'order-proof-thumb';
        image.src = url;
        image.alt = proof.nama_file || 'Preview bukti';
        button.replaceChildren(image);
      } catch {
        button.textContent = 'Preview tidak tersedia';
      }
    }));
  }

  let uploadingProof = false;
  async function openDetail(orderId, silent = false) {
    if (!silent) {
      detailContent.textContent = 'Memuat detail Pemesanan...';
      $('orderDetailTitle').textContent = 'Memuat...';
    }
    if (!dialog.open) dialog.showModal();
    try {
      const data = await state.bridge.callRpc(RBC_RPC.DETAIL_PEMESANAN, { p_pemesanan_id: orderId });
      const changes = await state.bridge.callRpc(RBC_RPC.DAFTAR_PERUBAHAN_HARGA, { p_pemesanan_id: orderId });
      const byItem = new Map();
      (changes || []).forEach(change => { if (!byItem.has(change.pemesanan_item_id)) byItem.set(change.pemesanan_item_id, []); byItem.get(change.pemesanan_item_id).push(change); });
      data.items = (data.items || []).map(item => ({ ...item, perubahan_harga: byItem.get(item.id) || [] }));
      renderDetail(data);
    } catch (error) {
      if (!silent) detailContent.textContent = error?.message || 'Detail Pemesanan gagal dimuat.';
    }
  }

  async function refresh(silent = false) {
    if (!silent) {
      $('orderRefresh').disabled = true;
      $('orderRefresh').textContent = 'Memuat...';
      listState.hidden = false;
      listState.textContent = 'Mengambil data Pemesanan dari database...';
      list.innerHTML = '';
    }
    try {
      orders = await state.bridge.callRpc(RBC_RPC.DAFTAR_PEMESANAN, { p_proyek_id: state.activeProjectId }) || [];
      const priceSummary = await state.bridge.callRpc(RBC_RPC.RINGKASAN_PERUBAHAN_HARGA, { p_proyek_id: state.activeProjectId }) || [];
      const pendingByOrder = new Map(priceSummary.map(row => [row.pemesanan_id, Number(row.jumlah_menunggu || 0)]));
      orders = orders.map(order => ({ ...order, perubahan_harga_menunggu: pendingByOrder.get(order.id) || 0 }));
      renderList();
      // Refresh the open detail popup without showing a loading state.
      if (dialog.open && activeOrderId && !uploadingProof) await openDetail(activeOrderId, true);
    } catch (error) {
      listState.hidden = false;
      listState.textContent = error?.message || 'Data Pemesanan gagal dimuat.';
    } finally {
      if (!silent) { $('orderRefresh').disabled = false; $('orderRefresh').textContent = 'Muat Ulang'; }
    }
  }
  state.refreshActiveModule = () => refresh(true);

  $('orderDeleteButton')?.addEventListener('click', () => activeRole === 'admin'
    ? openDeleteTransaction(state, activeOrderId, async () => { dialog.close(); await refresh(); })
    : openActionDeleteDialog('order', activeOrderId, 'Hapus Pemesanan?', 'Pemesanan hanya bisa dihapus jika belum memiliki riwayat pembayaran.'));
  list.addEventListener('click', (event) => {
    const button = event.target.closest('.order-detail-open');
    if (button) openDetail(button.dataset.orderId);
  });

  detailContent.addEventListener('click', async (event) => {
    const reviewAction = event.target.closest('[data-order-review-action]');
    if (reviewAction) {
      await handleOrderReviewAction(reviewAction.dataset.orderReviewAction);
      return;
    }
    const paymentDelete = event.target.closest('.order-payment-delete');
    if (paymentDelete) {
      openActionDeleteDialog('payment', paymentDelete.dataset.paymentId, 'Hapus riwayat pembayaran?', 'Catatan akan ditandai dibatalkan. Total dibayar dan sisa tagihan dihitung ulang.');
      return;
    }
    const edit = event.target.closest('.order-price-edit');
    if (edit) {
      priceEditItemId = edit.dataset.itemId;
      $('orderPriceEditItemName').textContent = edit.dataset.itemName || 'Item Pemesanan';
      setMoney($('orderPriceNewSubtotal'), edit.dataset.subtotal || '');
      $('orderPriceNewSubtotal').dataset.original = edit.dataset.subtotal || '';
      $('orderPriceReason').value = '';
      $('orderPriceEditDialog').showModal();
      return;
    }
    const decision = event.target.closest('.order-price-decision-btn');
    if (decision) {
      const action = decision.dataset.decision;
      const note = action === 'tolak' ? window.prompt('Alasan penolakan (minimal 3 karakter):') : '';
      if (action === 'tolak' && (!note || note.trim().length < 3)) return;
      decision.disabled = true;
      try {
        await state.bridge.callRpc(RBC_RPC.PUTUSKAN_PERUBAHAN_HARGA, { p_perubahan_id: decision.dataset.changeId, p_aksi: action, p_catatan: note || '' });
        showNotice(action === 'setujui' ? 'Perubahan harga disetujui.' : 'Perubahan harga ditolak.');
        await openDetail(activeOrderId); await refresh();
      } catch (error) { showNotice(error?.message || 'Keputusan perubahan harga gagal disimpan.'); decision.disabled = false; }
    }
  });
  $('orderPriceEditCancel')?.addEventListener('click', () => $('orderPriceEditDialog').close());
  $('orderPriceEditForm')?.addEventListener('submit', async (event) => {
    event.preventDefault(); const form = event.currentTarget; const submit = form.querySelector('button[type="submit"]'); const values = new FormData(form);
    const subtotal = parseMoney(values.get('subtotal'));
    if (!(subtotal > 0)) { showNotice('Isi subtotal baru lebih dari Rp 0.'); return; }
    submit.disabled = true; submit.textContent = 'Mengirim...';
    try {
      await state.bridge.callRpc(RBC_RPC.AJUKAN_PERUBAHAN_HARGA, { p_pemesanan_item_id: priceEditItemId, p_subtotal_baru: exactAmount(subtotal, $('orderPriceNewSubtotal').dataset.original), p_alasan: String(values.get('alasan') || '') });
      $('orderPriceEditDialog').close(); showNotice('Perubahan subtotal dikirim untuk persetujuan Approver.'); await openDetail(activeOrderId); await refresh();
    } catch (error) { showNotice(error?.message || 'Pengajuan perubahan harga gagal.'); }
    finally { submit.disabled = false; submit.textContent = 'Ajukan untuk Persetujuan'; }
  });
  detailContent.addEventListener('submit', async (event) => {
    const form = event.target;
    if (form.id === 'orderPaymentForm') {
      event.preventDefault();
      const submit = form.querySelector('button[type="submit"]');
      const values = new FormData(form);
      const left = Number(form.elements.jumlah.dataset.remaining);
      const amount = exactAmount(parseMoney(values.get('jumlah')), left);
      if (!(amount > 0)) { showNotice('Isi nominal pembayaran lebih dari Rp 0.'); return; }
      if (amount > left) { showNotice(`Nominal ${moneyPemesanan(amount)} melebihi sisa tagihan ${moneyPemesanan(left)}. Periksa lagi jumlah nolnya.`); return; }
      submit.disabled = true;
      submit.textContent = 'Menyimpan...';
      try {
        await state.bridge.callRpc(RBC_RPC.TAMBAH_PEMBAYARAN, {
          p_pemesanan_id: activeOrderId,
          p_jumlah: amount,
          p_catatan: String(values.get('catatan') || ''),
          p_operation_id: crypto.randomUUID()
        });
        showNotice('Transaksi pembayaran berhasil disimpan.');
        await openDetail(activeOrderId);
        await refresh();
      } catch (error) {
        showNotice(error?.message || 'Pembayaran gagal disimpan.');
        submit.disabled = false;
        submit.textContent = 'Simpan Pembayaran';
      }
      return;
    }

  });


  // Input file dibuat di luar detail, karena detail digambar ulang berkala dan pilihan file bisa hilang.
  let proofPicker = null;
  function pickProofFiles(type) {
    const orderId = activeOrderId;
    proofPicker = document.createElement('input');
    proofPicker.type = 'file';
    proofPicker.multiple = true;
    proofPicker.accept = 'image/jpeg,image/png,image/webp,application/pdf';
    proofPicker.addEventListener('change', (event) => uploadProofFiles(orderId, type, Array.from(event.target.files || [])));
    proofPicker.click();
  }

  async function uploadProofFiles(orderId, type, files) {
    if (uploadingProof) { showNotice('Tunggu sampai unggahan sebelumnya selesai.'); return; }
    const allowed = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
    const valid = [];
    const invalidNames = [];
    files.forEach(file => {
      if (file.size > 10485760 || !allowed.includes(file.type)) {
        invalidNames.push(file.name + (file.size > 10485760 ? ' (lebih dari 10 MB)' : ' (format tidak didukung)'));
      } else {
        valid.push(file);
      }
    });
    if (invalidNames.length) showNotice('File dilewati: ' + invalidNames.slice(0, 3).join(', '));
    if (!valid.length) return;

    uploadingProof = true;
    const status = detailContent.querySelector('[data-upload-status="' + type + '"]');
    detailContent.querySelectorAll('.order-proof-add').forEach((button) => {
      button.disabled = true;
      button.classList.toggle('is-uploading', button.dataset.proofType === type);
    });
    let succeeded = 0;
    const failures = [];
    for (let index = 0; index < valid.length; index++) {
      const file = valid[index];
      if (status) status.textContent = 'Mengunggah ' + (index + 1) + '/' + valid.length + ': ' + file.name;
      let uploadedPath = '';
      try {
        const safeName = file.name.replace(/[^A-Za-z0-9._-]/g, '_').slice(-100) || 'bukti';
        uploadedPath = state.activeProjectId + '/pemesanan/' + orderId + '/' + crypto.randomUUID() + '-' + safeName;
        await state.bridge.uploadStorage(uploadedPath, file);
        await state.bridge.callRpc(RBC_RPC.CATAT_BUKTI_PEMESANAN, {
          p_pemesanan_id: orderId,
          p_jenis_bukti: type,
          p_nama_file: file.name.slice(0, 255),
          p_mime_type: file.type,
          p_ukuran_byte: file.size,
          p_storage_path: uploadedPath
        });
        succeeded++;
      } catch (error) {
        if (uploadedPath) {
          try { await state.bridge.removeStorage(uploadedPath); } catch { /* file cleanup is best-effort */ }
        }
        failures.push(file.name + ': ' + (error?.message || 'gagal'));
      }
    }
    uploadingProof = false;
    if (status) status.textContent = failures.length ? succeeded + ' berhasil, ' + failures.length + ' gagal.' : succeeded + ' file berhasil diunggah.';
    showNotice(failures.length
      ? succeeded + ' file berhasil; ' + failures.length + ' gagal. ' + failures.slice(0, 2).join(' | ')
      : succeeded + ' file berhasil diunggah.');
    if (dialog.open && activeOrderId === orderId) await openDetail(orderId);
    await refresh();
  }

  detailContent.addEventListener('click', async (event) => {
    const addButton = event.target.closest('.order-proof-add');
    if (addButton) {
      pickProofFiles(addButton.dataset.proofType);
      return;
    }
    const deleteButton = event.target.closest('.order-proof-delete-icon');
    if (deleteButton) {
      openActionDeleteDialog('proof', deleteButton.dataset.proofId, 'Hapus bukti transaksi?', 'File bukti akan dikeluarkan dari daftar aktif. Riwayat penghapusan dan alasannya tetap tercatat.');
      return;
    }

  });
  const actionDeleteDialog = $('orderActionDeleteDialog');
  let pendingDeleteAction = null;
  function openActionDeleteDialog(type, id, title, message) {
    pendingDeleteAction = { type, id };
    $('orderActionDeleteTitle').textContent = title;
    $('orderActionDeleteMessage').textContent = message;
    $('orderActionDeleteReason').value = '';
    actionDeleteDialog.showModal();
  }
  $('orderActionDeleteCancel')?.addEventListener('click', () => actionDeleteDialog.close());
  $('orderActionDeleteForm')?.addEventListener('submit', async event => {
    event.preventDefault();
    if (!pendingDeleteAction) return;
    const submit = $('orderActionDeleteConfirm');
    const reason = $('orderActionDeleteReason').value.trim();
    if (reason.length < 3) { showNotice('Alasan minimal 3 karakter.'); return; }
    submit.disabled = true; submit.textContent = 'Menghapus...';
    try {
      if (pendingDeleteAction.type === 'order') {
        await state.bridge.callRpc(RBC_RPC.HAPUS_PEMESANAN, { p_pemesanan_id: pendingDeleteAction.id, p_alasan: reason });
        actionDeleteDialog.close(); pendingDeleteAction = null; dialog.close();
        showNotice('Pemesanan berhasil dihapus dari daftar aktif.');
      } else if (pendingDeleteAction.type === 'payment') {
        await state.bridge.callRpc(RBC_RPC.HAPUS_RIWAYAT_PEMBAYARAN, { p_pembayaran_id: pendingDeleteAction.id, p_alasan: reason });
        actionDeleteDialog.close(); pendingDeleteAction = null;
        showNotice('Riwayat pembayaran berhasil dihapus/dibatalkan.');
        await openDetail(activeOrderId);
      } else if (pendingDeleteAction.type === 'proof') {
        const result = await state.bridge.callRpc(RBC_RPC.HAPUS_BUKTI_PEMESANAN, { p_bukti_id: pendingDeleteAction.id, p_alasan: reason });
        let storageWarning = '';
        try { if (result?.storage_path) await state.bridge.removeStorage(result.storage_path); }
        catch (storageError) { storageWarning = ' File fisik gagal dibersihkan dari Storage: ' + (storageError?.message || 'kesalahan tidak diketahui'); }
        actionDeleteDialog.close(); pendingDeleteAction = null;
        showNotice('Bukti transaksi berhasil dihapus.' + storageWarning);
        await openDetail(activeOrderId);
      }
      await refresh();
    } catch (error) { showNotice(error?.message || 'Penghapusan gagal.'); }
    finally { submit.disabled = false; submit.textContent = 'Hapus'; }
  });
  const deleteDialog = $('orderProofDeleteDialog');
  let resolveDeleteConfirmation = null;
  function askDeleteProofConfirmation(filename) {
    $('orderProofDeleteMessage').textContent = '“' + filename + '” akan dihapus dari daftar bukti aktif. Tindakan ini tidak dapat dibatalkan.';
    deleteDialog.showModal();
    return new Promise(resolve => { resolveDeleteConfirmation = resolve; });
  }
  function finishDeleteConfirmation(confirmed) {
    if (!resolveDeleteConfirmation) return;
    const resolve = resolveDeleteConfirmation;
    resolveDeleteConfirmation = null;
    if (deleteDialog.open) deleteDialog.close();
    resolve(confirmed);
  }
  $('orderProofDeleteCancel')?.addEventListener('click', () => finishDeleteConfirmation(false));
  $('orderProofDeleteConfirm')?.addEventListener('click', () => finishDeleteConfirmation(true));
  deleteDialog?.addEventListener('cancel', event => {
    event.preventDefault();
    finishDeleteConfirmation(false);
  });
  deleteDialog?.addEventListener('close', () => {
    if (resolveDeleteConfirmation) finishDeleteConfirmation(false);
  });

  const previewPanel = $('orderProofPreviewPanel');
  const previewBody = $('orderProofPreviewBody');
  const previewTitle = $('orderProofPreviewTitle');
  let previewZoom = 1;

  // Preview stays in the side-by-side detail workspace.
  let imageDragState = null;
  previewBody.addEventListener('pointerdown', event => {
    if (event.pointerType !== 'mouse' || previewZoom <= 1 || !event.target.closest('img.order-proof-preview-media')) return;
    imageDragState = { x: event.clientX, y: event.clientY, left: previewBody.scrollLeft, top: previewBody.scrollTop };
    previewBody.classList.add('is-dragging');
    previewBody.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  previewBody.addEventListener('pointermove', event => {
    if (!imageDragState) return;
    previewBody.scrollLeft = imageDragState.left - (event.clientX - imageDragState.x);
    previewBody.scrollTop = imageDragState.top - (event.clientY - imageDragState.y);
  });
  const stopPreviewDrag = () => {
    imageDragState = null;
    previewBody.classList.remove('is-dragging');
  };
  previewBody.addEventListener('pointerup', stopPreviewDrag);
  previewBody.addEventListener('pointercancel', stopPreviewDrag);

  function applyPreviewZoom() {
    const image = previewBody.querySelector('img.order-proof-preview-media');
    const reset = $('orderProofZoomReset');
    if (image) {
      image.style.width = (previewZoom * 100) + '%';
      image.style.maxWidth = previewZoom === 1 ? '100%' : 'none';
      image.style.maxHeight = previewZoom === 1 ? '100%' : 'none';
      image.style.height = 'auto';
      image.style.cursor = previewZoom > 1 ? 'grab' : 'default';
    }
    if (reset) reset.textContent = Math.round(previewZoom * 100) + '%';
    $('orderProofZoomOut').disabled = !image || previewZoom <= 1;
    $('orderProofZoomIn').disabled = !image || previewZoom >= 3;
    reset.disabled = !image || previewZoom === 1;
  }

  async function openProofPreview(button) {
    const path = button.dataset.path;
    const mime = button.dataset.mime || '';
    const filename = button.closest('.order-proof-file')?.querySelector(':scope > span')?.textContent || 'Bukti pembayaran';
    previewPanel.hidden = false;
    previewPanel.style.left = ''; previewPanel.style.top = ''; previewPanel.style.right = ''; previewPanel.style.bottom = '';
    dialog.classList.add('has-proof-preview');
    previewTitle.textContent = filename;
    previewZoom = 1;
    previewBody.innerHTML = '<span class="pr-muted">Memuat preview...</span>';
    applyPreviewZoom();
    try {
      const url = await state.bridge.createSignedStorageUrl(path, 300);
      if (mime.startsWith('image/')) {
        const image = document.createElement('img');
        image.className = 'order-proof-preview-media';
        image.src = url;
        image.alt = filename;
        previewBody.replaceChildren(image);
        applyPreviewZoom();
      } else if (mime === 'application/pdf') {
        const frame = document.createElement('iframe');
        frame.className = 'order-proof-preview-media order-proof-preview-pdf';
        frame.src = url;
        frame.title = filename;
        previewBody.replaceChildren(frame);
      } else {
        previewBody.textContent = 'Format file ini belum mendukung preview.';
      }
    } catch (error) {
      previewBody.textContent = error?.message || 'File bukti tidak dapat dimuat.';
    }
  }

  detailContent.addEventListener('click', (event) => {
    const button = event.target.closest('.order-proof-view');
    if (button) openProofPreview(button);
  });

  $('orderProofZoomOut')?.addEventListener('click', () => {
    previewZoom = Math.max(1, Number((previewZoom - 0.25).toFixed(2)));
    applyPreviewZoom();
  });
  $('orderProofZoomIn')?.addEventListener('click', () => {
    previewZoom = Math.min(3, Number((previewZoom + 0.25).toFixed(2)));
    applyPreviewZoom();
  });
  $('orderProofZoomReset')?.addEventListener('click', () => {
    previewZoom = 1;
    applyPreviewZoom();
  });
  $('orderProofPreviewClose')?.addEventListener('click', () => {
    previewPanel.hidden = true;
    dialog.classList.remove('has-proof-preview');
    previewBody.replaceChildren();
    previewBody.classList.remove('is-dragging');
    previewZoom = 1;
    applyPreviewZoom();
  });
  $('orderDetailClose')?.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
  $('orderRefresh')?.addEventListener('click', refresh);
  $('orderSearch')?.addEventListener('input', renderList);
  $('orderStatus')?.addEventListener('change', renderList);
  refresh();
}
