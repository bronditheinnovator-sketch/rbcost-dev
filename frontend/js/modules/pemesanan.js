import { esc, formatRupiah, showNotice } from '../shared.js';
import { RBC_RPC } from '../api/rbcost-rpc.js';

const money = (value) => formatRupiah(Number(value) || 0);
const dateLabel = (value) => value
  ? new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
  : '-';

const STATUS = {
  open: { label: 'Open', className: 'wait' },
  need_review: { label: 'Need Review', className: 'review' },
  closed: { label: 'Closed', className: 'closed' }
};
const PROOF_TYPES = [
  ['dana_masuk', 'Bukti dana masuk'],
  ['transfer_vendor', 'Bukti transfer vendor'],
  ['kuitansi', 'Kuitansi']
];

export function renderPemesanan() {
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
          <button type="button" class="button secondary" id="orderDetailClose">Tutup</button>
        </div>
        <div class="order-detail-workspace">
          <div id="orderDetailContent" class="order-detail-content-pane" aria-live="polite">Memuat detail...</div>
          <aside id="orderProofPreviewPanel" class="order-proof-preview-panel" hidden>
            <div class="order-proof-preview-head"><strong id="orderProofPreviewTitle">Preview bukti</strong><div class="order-proof-preview-tools"><button type="button" class="button secondary" id="orderProofZoomOut" aria-label="Perkecil" title="Perkecil">−</button><button type="button" class="button secondary" id="orderProofZoomReset" title="Reset zoom">100%</button><button type="button" class="button secondary" id="orderProofZoomIn" aria-label="Perbesar" title="Perbesar">+</button><button type="button" class="button secondary" id="orderProofPreviewClose">Tutup preview</button></div></div>
            <div id="orderProofPreviewBody" class="order-proof-preview-body"><span class="pr-muted">Pilih bukti untuk melihat preview.</span></div>
          </aside>
        </div>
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
  const stagedProofFiles = { dana_masuk: [], transfer_vendor: [], kuitansi: [] };
  const stagedPreviewUrls = new Map();
  const canPay = state.role === 'pemohon' || state.role === 'admin';

  function clearStagedPreviewUrls() {
    stagedPreviewUrls.forEach((url) => URL.revokeObjectURL(url));
    stagedPreviewUrls.clear();
  }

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

    list.innerHTML = filtered.map((order) => {
      const statusInfo = STATUS[order.status] || { label: order.status, className: '' };
      const items = order.items || [];
      const total = items.reduce((sum, item) => sum + Number(item.subtotal || 0), 0);
      const paid = Number(order.total_dibayar || 0);
      const proofCount = Number(order.jumlah_bukti || 0);
      return `
        <article class="box order-card">
          <div class="order-card-head">
            <div>
              <div class="eyebrow">${esc(dateLabel(order.dibuat_pada))} · ${esc(order.nama_pemohon || order.email_pemohon || '')}</div>
              <h2>${esc(order.nomor_pengajuan || 'Pemesanan')}</h2>
              <span class="pr-muted">${esc(order.kode_proyek || '')} — ${esc(order.nama_proyek || '')}</span>
            </div>
            <span class="tag ${esc(statusInfo.className)}">${esc(statusInfo.label)}</span>
          </div>
          <div class="order-items">
            ${items.map((item) => `
              <div class="order-item">
                <div><strong>${esc(item.nama_item)}</strong><span class="pr-muted">${esc(item.kategori_nama || '')} · ${esc(item.jenis_item || '')} · ${esc(item.qty)} ${esc(item.satuan)}</span></div>
                <div class="order-item-price"><strong>${money(item.subtotal)}</strong><span class="pr-muted">${money(item.harga_aktual)} / satuan</span></div>
              </div>
            `).join('')}
          </div>
          <div class="order-card-foot">
            <div class="order-metrics">
              <div><span>Total transaksi</span><strong>${money(total)}</strong></div>
              <div><span>Sudah dibayar</span><strong>${money(paid)}</strong></div>
              <div><span>Bukti terunggah</span><strong>${proofCount} / 3</strong></div>
            </div>
            ${order.alasan_kembali ? `<p class="order-return-note"><strong>Catatan pengembalian:</strong> ${esc(order.alasan_kembali)}</p>` : ''}
          </div>
          <div class="order-card-actions"><button class="button secondary order-detail-open" type="button" data-order-id="${esc(order.id)}">Lihat Detail & Transaksi</button></div>
        </article>
      `;
    }).join('');
  }

  function renderDetail(data) {
    activeOrderId = data.id;
    clearStagedPreviewUrls();
    PROOF_TYPES.forEach(([type]) => { stagedProofFiles[type] = []; });
    $('orderDetailTitle').textContent = data.nomor_pengajuan || 'Detail Pemesanan';
    const items = data.items || [];
    const payments = data.pembayaran || [];
    const proofs = data.bukti || [];
    const total = Number(data.total || 0);
    const paid = Number(data.total_dibayar || 0);
    const remaining = Math.max(0, total - paid);
    const statusInfo = STATUS[data.status] || { label: data.status, className: '' };
    detailContent.innerHTML = `
      <div class="order-detail-meta">
        <span class="tag ${esc(statusInfo.className)}">${esc(statusInfo.label)}</span>
        <span>${esc(data.kode_proyek || '')} — ${esc(data.nama_proyek || '')}</span>
        <span>Pemohon: ${esc(data.nama_pemohon || data.email_pemohon || '-')}</span>
      </div>
      ${data.alasan_kembali ? `<p class="order-return-note"><strong>Catatan pengembalian:</strong> ${esc(data.alasan_kembali)}</p>` : ''}
      <h3>Rincian item</h3>
      <div class="order-detail-table">
        ${items.map(item => `
          <div class="order-detail-row">
            <div><strong>${esc(item.nama_item)}</strong><span class="pr-muted">${esc(item.qty)} ${esc(item.satuan)} · ${esc(item.kategori_nama || '')}</span></div>
            <div><span class="pr-muted">Pengajuan: ${money(item.harga_pengajuan)}</span><strong>Aktual: ${money(item.harga_aktual)}</strong><span class="pr-muted">Subtotal: ${money(item.subtotal)}</span></div>
          </div>
          ${(item.riwayat_harga || []).map(h => `<div class="order-history-note">Perubahan harga: ${money(h.harga_lama)} → ${money(h.harga_baru)} · ${esc(h.alasan)} · ${esc(dateLabel(h.dibuat_pada))}</div>`).join('')}
        `).join('')}
      </div>
      <div class="order-detail-totals"><div><span>Total transaksi</span><strong>${money(total)}</strong></div><div><span>Total dibayar</span><strong>${money(paid)}</strong></div><div><span>Sisa tagihan</span><strong>${money(remaining)}</strong></div></div>
      <h3>Riwayat pembayaran</h3>
      ${payments.length ? `<div class="order-history-list">${payments.map(p => `<div class="order-history-row"><div><strong>${money(p.jumlah)} ${p.dibatalkan ? '<span class="tag rejected">Dibatalkan</span>' : ''}</strong><span class="pr-muted">${esc(p.catatan || 'Tanpa catatan')} · ${esc(p.dibuat_oleh || '')}</span></div><span class="pr-muted">${esc(dateLabel(p.dibuat_pada))}</span></div>${p.dibatalkan && p.alasan_batal ? `<p class="order-history-note">${esc(p.alasan_batal)}</p>` : ''}`).join('')}</div>` : '<p class="pr-muted">Belum ada transaksi pembayaran.</p>'}
      <h3>Bukti pembayaran <span class="pr-muted">(${new Set(proofs.map(p => p.jenis_bukti)).size}/3 kategori · ${proofs.length} file)</span></h3>
      <div class="order-proof-list">
        ${PROOF_TYPES.map(([type, label]) => {
          const categoryProofs = proofs.filter(proof => proof.jenis_bukti === type);
          return `<div class="order-proof-row">
            <div>
              <strong>${esc(label)}</strong>
              <span class="pr-muted">${categoryProofs.length ? categoryProofs.length + ' file' : 'Belum diunggah'}</span>
              <div class="order-proof-gallery">${categoryProofs.map(proof => `<div class="order-proof-file"><span>${esc(proof.nama_file)}</span><div class="order-proof-file-actions"><button type="button" class="order-proof-view" data-path="${esc(proof.storage_path)}" data-mime="${esc(proof.mime_type || '')}" aria-label="Lihat ${esc(proof.nama_file)}">${String(proof.mime_type || '').startsWith('image/') ? '<span class="order-proof-thumb-placeholder">Memuat preview...</span>' : '<span class="order-proof-pdf-thumb"><strong>PDF</strong><small>Klik untuk buka</small></span>'}</button>${canPay && data.status === 'open' ? `<button type="button" class="order-proof-delete-icon" data-proof-id="${esc(proof.id)}" data-proof-name="${esc(proof.nama_file)}" aria-label="Hapus ${esc(proof.nama_file)}" title="Hapus bukti">−</button>` : ''}</div></div>`).join('')}</div>
            </div>
            ${categoryProofs.length ? '<span class="tag">Tersedia</span>' : '<span class="tag wait">Belum ada</span>'}
          </div>`;
        }).join('')}
      </div>
      ${canPay && data.status === 'open' ? `
        <section class="order-action-section">
          <h3>Tambah transaksi pembayaran</h3>
          <form id="orderPaymentForm" class="order-payment-form">
            <label class="project-field"><span>Nominal pembayaran (Rp)</span><input name="jumlah" type="number" min="1" max="${remaining}" step="0.01" required placeholder="Contoh: 500000"></label>
            <label class="project-field"><span>Catatan (opsional)</span><input name="catatan" maxlength="500" placeholder="Keterangan pembayaran"></label>
            <button class="button" type="submit" ${remaining <= 0 ? 'disabled' : ''}>Simpan Pembayaran</button>
          </form>
          <h3>Siapkan bukti untuk diunggah</h3>
          <div class="order-upload-grid">
            ${PROOF_TYPES.map(([type,label]) => `
              <div class="order-proof-form" data-proof-type="${type}">
                <label class="project-field"><span>${esc(label)}</span><input name="files" type="file" multiple accept="image/jpeg,image/png,image/webp,application/pdf"></label>
                <div class="order-staged-files" data-staged-type="${type}"><span class="pr-muted">Belum ada file dipilih.</span></div>
              </div>
            `).join('')}
          </div>
          <div class="order-batch-actions"><span id="orderBatchCount" class="pr-muted">0 file disiapkan</span><button class="button" id="orderUploadAll" type="button" disabled>Unggah Semua</button></div>
          <p class="pr-muted">Pilih beberapa file pada tiap kategori, lalu unggah sekaligus. Format JPG, PNG, WebP, atau PDF; maksimal 10 MB per file. Bukti lama tetap tersimpan.</p>
        </section>
      ` : '<p class="pr-muted">Mode lihat saja. Hanya Pemohon atau Admin dapat mencatat pembayaran dan mengunggah bukti saat status Open.</p>'}
    `;
    if (!dialog.open) dialog.showModal();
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

  async function openDetail(orderId) {
    detailContent.textContent = 'Memuat detail Pemesanan...';
    $('orderDetailTitle').textContent = 'Memuat...';
    if (!dialog.open) dialog.showModal();
    try {
      const data = await state.bridge.callRpc(RBC_RPC.DETAIL_PEMESANAN, { p_pemesanan_id: orderId });
      renderDetail(data);
    } catch (error) {
      detailContent.textContent = error?.message || 'Detail Pemesanan gagal dimuat.';
    }
  }

  async function refresh() {
    $('orderRefresh').disabled = true;
    $('orderRefresh').textContent = 'Memuat...';
    listState.hidden = false;
    listState.textContent = 'Mengambil data Pemesanan dari database...';
    list.innerHTML = '';
    try {
      orders = await state.bridge.callRpc(RBC_RPC.DAFTAR_PEMESANAN, { p_proyek_id: state.activeProjectId }) || [];
      renderList();
    } catch (error) {
      listState.hidden = false;
      listState.textContent = error?.message || 'Data Pemesanan gagal dimuat.';
    } finally {
      $('orderRefresh').disabled = false;
      $('orderRefresh').textContent = 'Muat Ulang';
    }
  }

  list.addEventListener('click', (event) => {
    const button = event.target.closest('.order-detail-open');
    if (button) openDetail(button.dataset.orderId);
  });

  detailContent.addEventListener('submit', async (event) => {
    const form = event.target;
    if (form.id === 'orderPaymentForm') {
      event.preventDefault();
      const submit = form.querySelector('button[type="submit"]');
      const values = new FormData(form);
      submit.disabled = true;
      submit.textContent = 'Menyimpan...';
      try {
        await state.bridge.callRpc(RBC_RPC.TAMBAH_PEMBAYARAN, {
          p_pemesanan_id: activeOrderId,
          p_jumlah: Number(values.get('jumlah')),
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


  detailContent.addEventListener('change', (event) => {
    const input = event.target.closest('.order-proof-form input[type="file"]');
    if (!input) return;
    const type = input.closest('.order-proof-form').dataset.proofType;
    const selected = Array.from(input.files || []);
    const invalid = selected.find(file => file.size > 10485760 || !['image/jpeg','image/png','image/webp','application/pdf'].includes(file.type));
    if (invalid) {
      showNotice(invalid.size > 10485760 ? 'Ukuran file ' + invalid.name + ' melebihi 10 MB.' : 'Format file ' + invalid.name + ' tidak didukung.');
      input.value = '';
      return;
    }
    stagedProofFiles[type] = stagedProofFiles[type].concat(selected);
    input.value = '';
    renderStagedProofFiles();
  });

  function renderStagedProofFiles() {
    let count = 0;
    PROOF_TYPES.forEach(([type]) => {
      const files = stagedProofFiles[type];
      count += files.length;
      const target = detailContent.querySelector('[data-staged-type="' + type + '"]');
      if (target) target.innerHTML = files.length ? files.map((file, index) => {
        const key = type + ':' + index;
        let preview = '';
        if (file.type.startsWith('image/')) {
          if (!stagedPreviewUrls.has(key)) stagedPreviewUrls.set(key, URL.createObjectURL(file));
          preview = '<img class="order-staged-preview-media" src="' + stagedPreviewUrls.get(key) + '" alt="Preview ' + esc(file.name) + '">';
        } else if (file.type === 'application/pdf') {
          if (!stagedPreviewUrls.has(key)) stagedPreviewUrls.set(key, URL.createObjectURL(file));
          preview = '<iframe class="order-staged-preview-media order-staged-preview-pdf" src="' + stagedPreviewUrls.get(key) + '" title="Preview ' + esc(file.name) + '"></iframe>';
        }
        return '<article class="order-staged-preview-card">' + preview + '<div class="order-staged-preview-caption"><span>' + esc(file.name) + '<small>' + (file.size / 1048576).toFixed(2) + ' MB</small></span><button type="button" class="order-staged-remove-icon" data-type="' + type + '" data-index="' + index + '" aria-label="Hapus file" title="Hapus file">−</button></div></article>';
      }).join('') : '<span class="pr-muted">Belum ada file dipilih.</span>';
    });
    const countNode = detailContent.querySelector('#orderBatchCount');
    const button = detailContent.querySelector('#orderUploadAll');
    if (countNode) countNode.textContent = count + ' file disiapkan';
    if (button) button.disabled = count === 0;
  }

  detailContent.addEventListener('click', async (event) => {
    const remove = event.target.closest('.order-staged-remove-icon');
    if (remove) {
      clearStagedPreviewUrls();
      stagedProofFiles[remove.dataset.type].splice(Number(remove.dataset.index), 1);
      renderStagedProofFiles();
      return;
    }
    const deleteButton = event.target.closest('.order-proof-delete-icon');
    if (deleteButton) {
      const proofId = deleteButton.dataset.proofId;
      const proofName = deleteButton.dataset.proofName || 'file ini';
      if (!window.confirm('Hapus bukti "' + proofName + '"? File tidak lagi muncul sebagai bukti aktif.')) return;
      deleteButton.disabled = true;
      deleteButton.textContent = '…';
      try {
        const result = await state.bridge.callRpc(RBC_RPC.HAPUS_BUKTI_PEMESANAN, { p_bukti_id: proofId });
        let storageWarning = '';
        try {
          if (result?.storage_path) await state.bridge.removeStorage(result.storage_path);
        } catch (storageError) {
          storageWarning = ' Metadata sudah dihapus, tetapi file fisik gagal dibersihkan dari Storage: ' + (storageError?.message || 'kesalahan tidak diketahui');
        }
        showNotice('Bukti pembayaran berhasil dihapus.' + storageWarning);
        await openDetail(activeOrderId);
        await refresh();
      } catch (error) {
        showNotice(error?.message || 'Bukti pembayaran gagal dihapus.');
        deleteButton.disabled = false;
        deleteButton.textContent = '−';
      }
      return;
    }
    const batchButton = event.target.closest('#orderUploadAll');
    if (!batchButton) return;
    const batch = PROOF_TYPES.flatMap(([type]) => stagedProofFiles[type].map(file => ({type, file})));
    if (!batch.length) return;
    batchButton.disabled = true;
    batchButton.textContent = 'Mengunggah...';
    let succeeded = 0;
    const failures = [];
    for (const entry of batch) {
      const file = entry.file;
      let uploadedPath = '';
      try {
        const safeName = file.name.replace(/[^A-Za-z0-9._-]/g, '_').slice(-100) || 'bukti';
        uploadedPath = state.activeProjectId + '/pemesanan/' + activeOrderId + '/' + crypto.randomUUID() + '-' + safeName;
        await state.bridge.uploadStorage(uploadedPath, file);
        await state.bridge.callRpc(RBC_RPC.CATAT_BUKTI_PEMESANAN, {
          p_pemesanan_id: activeOrderId,
          p_jenis_bukti: entry.type,
          p_nama_file: file.name.slice(0, 255),
          p_mime_type: file.type,
          p_ukuran_byte: file.size,
          p_storage_path: uploadedPath
        });
        succeeded++;
      } catch (error) {
        failures.push(file.name + ': ' + (error?.message || 'gagal'));
      }
    }
    clearStagedPreviewUrls();
    PROOF_TYPES.forEach(([type]) => { stagedProofFiles[type] = []; });
    showNotice(failures.length ? succeeded + ' file berhasil; ' + failures.length + ' gagal. ' + failures.slice(0, 2).join(' | ') : succeeded + ' file berhasil diunggah.');
    await openDetail(activeOrderId);
    await refresh();
  });
  const previewPanel = $('orderProofPreviewPanel');
  const previewBody = $('orderProofPreviewBody');
  const previewTitle = $('orderProofPreviewTitle');
  let previewZoom = 1;

  function applyPreviewZoom() {
    const image = previewBody.querySelector('img.order-proof-preview-media');
    const reset = $('orderProofZoomReset');
    if (image) {
      image.style.width = (previewZoom * 100) + '%';
      image.style.maxWidth = previewZoom === 1 ? '100%' : 'none';
      image.style.maxHeight = previewZoom === 1 ? '100%' : 'none';
      image.style.height = 'auto';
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
