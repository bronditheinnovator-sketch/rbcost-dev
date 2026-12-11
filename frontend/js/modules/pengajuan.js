import { esc, formatRupiah, showNotice } from '../shared.js';
import { RBC_RPC } from '../api/rbcost-rpc.js';
import { validateRejectionReason } from '../../../domain/rejection-rules.js';

const ITEM_TYPES = {
  material: 'Material',
  subkon_qc: 'Subkon (QC)',
  upah: 'Upah',
  subkon_pm: 'Subkon PM'
};

const money = (value) => formatRupiah(Number(value) || 0);
const dateLabel = (value) => value ? new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium' }).format(new Date(value)) : '-';

export function renderPengajuan(state) {
  const project = (state.profile?.proyek || []).find((p) => p.id === state.activeProjectId);
  const role = state.profile?.is_admin ? 'admin' : state.activeRole;
  return `
    <div class="eyebrow">Pembelian proyek · Tahap 1</div>
    <h1>Pengajuan <span class="tag">Purchase Request</span></h1>
    <p class="sub">Ajukan kebutuhan barang atau jasa. Saldo budget diperiksa kembali oleh server saat pengajuan dan persetujuan.</p>
    <div class="pr-toolbar">
      <div><strong>${esc(project?.kode || '')} — ${esc(project?.nama || '')}</strong><span class="pr-muted">Peran aktif: ${esc(role || '-')}</span></div>
      ${(role === 'pemohon' || role === 'admin') ? '<button class="button primary" id="prNewButton" type="button">+ Buat Pengajuan</button>' : ''}
    </div>
    <section class="box pr-filters">
      <label class="project-field"><span>Cari pengajuan</span><input id="prSearch" type="search" placeholder="Nomor, pemohon, nama item..."></label>
      <label class="project-field"><span>Status</span><select id="prStatus"><option value="">Semua status</option><option value="menunggu">Menunggu</option><option value="disetujui">Disetujui</option><option value="ditolak">Ditolak</option><option value="dibatalkan">Dibatalkan</option></select></label>
      <label class="project-field"><span>Dari tanggal</span><input id="prDateFrom" type="date"></label>
      <label class="project-field"><span>Sampai tanggal</span><input id="prDateTo" type="date"></label>
    </section>
    <section id="prFormPanel" class="box pr-form-panel" hidden>
      <div class="pr-section-head"><div><h2>Pengajuan Baru</h2><p class="project-form-help">Tambahkan item satu per satu ke daftar pengajuan.</p></div><button class="button secondary" id="prCloseForm" type="button">Tutup</button></div>
      <form id="prItemForm" novalidate>
        <div class="pr-form-grid">
          <label class="project-field"><span>Jenis kebutuhan</span><select id="prType" required><option value="material">Material</option><option value="subkon_qc">Subkon (QC)</option><option value="upah">Upah</option><option value="subkon_pm">Subkon PM</option></select></label>
          <label class="project-field pr-span-2"><span>Produk / kebutuhan</span><select id="prProduct" required><option value="">Memuat katalog...</option></select></label>
          <label class="project-field"><span>Kategori budget</span><select id="prCategory" required><option value="">Pilih kategori</option></select></label>
          <label class="project-field"><span>Jumlah</span><input id="prQty" type="number" min="0.0001" step="0.0001" value="1" required></label>
          <label class="project-field"><span>Satuan</span><input id="prUnit" maxlength="40" required placeholder="mis. sak, m², OH"></label>
          <label class="project-field"><span>Harga satuan (Rp)</span><input id="prPrice" type="number" min="1" step="1" required></label>
          <label class="project-field pr-span-2" id="prDescriptionWrap" hidden><span>Keterangan pekerjaan (wajib 3–300 karakter)</span><textarea id="prDescription" rows="2" maxlength="300" placeholder="Jelaskan lingkup pekerjaan secara spesifik"></textarea></label>
        </div>
        <div class="project-form-actions"><button class="button secondary" type="submit">+ Tambahkan ke daftar</button></div>
      </form>
      <div id="prCartArea"></div>
      <label class="project-field pr-note"><span>Catatan pengajuan (opsional, maks. 1.000 karakter)</span><textarea id="prNote" rows="2" maxlength="1000"></textarea></label>
      <div class="pr-submit-row"><strong id="prCartTotal">Total: Rp 0</strong><button class="button primary" id="prSubmit" type="button" disabled>Kirim Pengajuan</button></div>
    </section>
    <div id="prListState" class="box pr-list-state" aria-live="polite">Memuat pengajuan...</div>
    <div id="prList" class="pr-list"></div>
    <dialog id="prRejectDialog" class="pr-reject-dialog" aria-labelledby="prRejectTitle">
      <form id="prRejectForm" class="pr-reject-form" novalidate>
        <div class="pr-reject-heading">
          <span class="pr-reject-icon" aria-hidden="true">!</span>
          <div><h2 id="prRejectTitle">Tolak Pengajuan</h2><p>Pengajuan akan ditandai sebagai ditolak. Tindakan ini tidak dapat dibatalkan.</p></div>
        </div>
        <label class="project-field" for="prRejectReason">Alasan penolakan <span>(wajib 3–500 karakter)</span></label>
        <textarea id="prRejectReason" rows="4" maxlength="500" placeholder="Jelaskan alasan pengajuan ditolak..." required></textarea>
        <p id="prRejectError" class="pr-reject-error" role="alert" hidden></p>
        <div class="pr-reject-actions">
          <button class="button secondary" id="prRejectCancel" type="button">Kembali</button>
          <button class="button pr-button-danger" id="prRejectSubmit" type="submit">Tolak Pengajuan</button>
        </div>
      </form>
    </dialog>
    <dialog id="prApproveDialog" class="pr-reject-dialog" aria-labelledby="prApproveTitle">
      <form id="prApproveForm" class="pr-reject-form" novalidate>
        <div class="pr-reject-heading">
          <span class="pr-approve-icon" aria-hidden="true">✓</span>
          <div>
            <h2 id="prApproveTitle">Setujui Pengajuan?</h2>
            <p>Pengajuan akan disetujui, nilai budget menjadi komitmen, dan satu Pemesanan baru berstatus Open akan dibuat otomatis.</p>
          </div>
        </div>
        <div id="prApproveSummary" class="pr-approve-summary"></div>
        <p id="prApproveError" class="pr-reject-error" role="alert" hidden></p>
        <div class="pr-reject-actions">
          <button class="button secondary" id="prApproveCancel" type="button">Periksa Lagi</button>
          <button class="button primary" id="prApproveSubmit" type="submit">Ya, Setujui</button>
        </div>
      </form>
    </dialog>
  `;
}

export function bindPengajuan(state) {
  const root = document.getElementById('moduleRoot');
  if (!root || !state.activeProjectId) return;

  const projectId = state.activeProjectId;
  const role = state.profile?.is_admin ? 'admin' : state.activeRole;
  const canSubmit = role === 'pemohon' || role === 'admin';
  const canApprove = role === 'approver' || role === 'admin';
  const $ = (id) => document.getElementById(id);
  const formPanel = $('prFormPanel');
  const itemForm = $('prItemForm');
  const typeSelect = $('prType');
  const productSelect = $('prProduct');
  const categorySelect = $('prCategory');
  const cartArea = $('prCartArea');
  const submitButton = $('prSubmit');
  const list = $('prList');
  const listState = $('prListState');
  let master = { kategori: [], produk: [] };
  let requests = [];
  let cart = [];

  const refresh = async () => {
    listState.hidden = false;
    listState.textContent = 'Memuat daftar pengajuan...';
    try {
      requests = await state.bridge.callRpc(RBC_RPC.DAFTAR_PENGAJUAN, { p_proyek_id: projectId }) || [];
      renderList();
    } catch (error) {
      listState.textContent = error?.message || 'Daftar pengajuan gagal dimuat.';
    }
  };

  function renderProducts() {
    const type = typeSelect.value;
    const products = master.produk.filter((p) => p.jenis_item === type);
    productSelect.innerHTML = '<option value="">Pilih produk / kebutuhan</option>' + products.map((p) =>
      `<option value="${esc(p.id)}" data-unit="${esc(p.satuan)}" data-price="${esc(p.harga_referensi)}">${esc(p.nama)} · ${esc(p.kode)}</option>`
    ).join('');
    renderCategories();
  }

  function renderCategories() {
    const type = typeSelect.value;
    const categories = master.kategori.filter((k) => k.jenis_item === type);
    categorySelect.innerHTML = '<option value="">Pilih kategori budget</option>' + categories.map((k) =>
      `<option value="${esc(k.id)}" data-sisa="${esc(k.sisa)}">${esc(k.nama)} · Sisa ${money(k.sisa)}</option>`
    ).join('');
    categorySelect.disabled = categories.length === 0;
  }

  function updateServiceFields() {
    const service = ['upah', 'subkon_pm'].includes(typeSelect.value);
    $('prDescriptionWrap').hidden = !service;
    $('prDescription').required = service;
  }

  function renderCart() {
    cartArea.innerHTML = cart.length ? `
      <div class="project-table-wrap"><table class="project-table pr-cart-table">
        <thead><tr><th>Item</th><th>Jumlah</th><th>Harga</th><th>Subtotal</th><th></th></tr></thead>
        <tbody>${cart.map((item, i) => `
          <tr><td><strong>${esc(item.nama_item)}</strong><span class="pr-muted">${esc(item.kategori_nama)} · ${esc(ITEM_TYPES[item.jenis_item])}</span>${item.keterangan_pekerjaan ? `<span class="pr-muted">${esc(item.keterangan_pekerjaan)}</span>` : ''}</td>
          <td>${esc(item.qty)} ${esc(item.satuan)}</td><td>${money(item.harga_satuan)}</td><td>${money(item.qty * item.harga_satuan)}</td>
          <td><button class="button secondary pr-remove" data-index="${i}" type="button" aria-label="Hapus item">Hapus</button></td></tr>
        `).join('')}</tbody>
      </table></div>` : '<p class="project-empty">Belum ada item. Pilih kebutuhan lalu klik Tambahkan ke daftar.</p>';
    const total = cart.reduce((sum, item) => sum + item.qty * item.harga_satuan, 0);
    $('prCartTotal').textContent = `Total: ${money(total)}`;
    submitButton.disabled = cart.length === 0;
    submitButton.textContent = 'Kirim Pengajuan';
  }

  function renderList() {
    const search = ($('prSearch')?.value || '').trim().toLowerCase();
    const status = $('prStatus')?.value || '';
    const from = $('prDateFrom')?.value || '';
    const to = $('prDateTo')?.value || '';
    const filtered = requests.filter((r) => {
      const haystack = [r.nomor, r.nama_pemohon, r.email_pemohon, ...(r.items || []).map((i) => i.nama_item)].join(' ').toLowerCase();
      const date = String(r.dibuat_pada || '').slice(0, 10);
      return (!search || haystack.includes(search)) && (!status || r.status === status) && (!from || date >= from) && (!to || date <= to);
    });
    listState.hidden = true;
    if (!filtered.length) {
      list.innerHTML = '<div class="box pr-list-state">Belum ada pengajuan yang cocok dengan filter.</div>';
      return;
    }
    list.innerHTML = filtered.map((r) => {
      const own = r.pemohon_id === state.profile?.user_id;
      const items = r.items || [];
      const statusLabel = { menunggu: 'Menunggu', disetujui: 'Disetujui', ditolak: 'Ditolak', dibatalkan: 'Dibatalkan' }[r.status] || r.status;
      const itemPreview = items.length
        ? `${items[0].nama_item || 'Item'}${items.length > 1 ? ` + ${items.length - 1} item lainnya` : ''}`
        : 'Belum ada rincian item';
      const actions = r.status === 'menunggu' ? `
        ${canApprove && !own ? `<button class="button primary pr-action" data-id="${esc(r.id)}" data-action="setujui">Setujui</button><button class="button pr-button-danger pr-action" data-id="${esc(r.id)}" data-action="tolak">Tolak</button>` : ''}
        ${own ? `<button class="button secondary pr-action" data-id="${esc(r.id)}" data-action="batalkan">Batalkan</button>` : ''}
      ` : '';
      return `
        <details class="box pr-card">
          <summary class="pr-card-summary">
            <span class="pr-summary-date">${esc(dateLabel(r.dibuat_pada))}</span>
            <span class="pr-summary-title"><strong>${esc(r.nomor || 'Pengajuan')}</strong><small>${esc(r.nama_pemohon || r.email_pemohon || '')}</small></span>
            <span class="pr-summary-items" title="${esc(items.map((i) => i.nama_item).join(', '))}">${esc(itemPreview)}</span>
            <span class="tag ${r.status === 'menunggu' ? 'wait' : r.status === 'ditolak' ? 'rejected' : ''}">${esc(statusLabel)}</span>
            <span class="pr-summary-total"><small>Subtotal</small><strong>${money(r.total)}</strong></span>
            <span class="pr-summary-chevron" aria-hidden="true">⌄</span>
          </summary>
          <div class="pr-card-details">
            <div class="pr-card-detail-meta"><span>Nomor: ${esc(r.nomor || '-')}</span><span>Pemohon: ${esc(r.nama_pemohon || r.email_pemohon || '-')}</span></div>
            <div class="pr-item-list">${items.map((i) => `<div class="pr-item-line"><div><strong>${esc(i.nama_item)}</strong><span class="pr-muted">${esc(i.kategori_nama)} · ${esc(ITEM_TYPES[i.jenis_item] || i.jenis_item)} · ${esc(i.qty)} ${esc(i.satuan)}</span>${i.keterangan_pekerjaan ? `<span class="pr-muted">${esc(i.keterangan_pekerjaan)}</span>` : ''}</div><strong>${money(i.subtotal)}</strong></div>`).join('')}</div>
            ${r.catatan ? `<p class="pr-muted">Catatan: ${esc(r.catatan)}</p>` : ''}
            ${r.alasan_penolakan ? `<p class="pr-rejection-note"><strong>Alasan penolakan:</strong> ${esc(r.alasan_penolakan)}</p>` : ''}
            <div class="pr-card-foot"><strong>Total ${money(r.total)}</strong><div class="pr-actions">${actions}</div></div>
          </div>
        </details>
      `;
    }).join('');
  }

  $('prNewButton')?.addEventListener('click', () => { formPanel.hidden = false; formPanel.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
  $('prCloseForm')?.addEventListener('click', () => { formPanel.hidden = true; });
  ['prSearch','prStatus','prDateFrom','prDateTo'].forEach((id) => $(id)?.addEventListener('input', renderList));
  $('prStatus')?.addEventListener('change', renderList);
  typeSelect?.addEventListener('change', () => { renderProducts(); updateServiceFields(); });
  productSelect?.addEventListener('change', () => {
    const opt = productSelect.selectedOptions[0];
    if (opt?.dataset.unit) $('prUnit').value = opt.dataset.unit;
    if (opt?.dataset.price && Number(opt.dataset.price) > 0) $('prPrice').value = opt.dataset.price;
  });

  itemForm?.addEventListener('submit', (event) => {
    event.preventDefault();
    const product = master.produk.find((p) => p.id === productSelect.value);
    const category = master.kategori.find((k) => k.id === categorySelect.value);
    const qty = Number($('prQty').value);
    const price = Number($('prPrice').value);
    const unit = $('prUnit').value.trim();
    const description = $('prDescription').value.trim();
    if (!product || !category || !unit || !Number.isFinite(qty) || qty <= 0 || !Number.isFinite(price) || price <= 0) {
      showNotice('Lengkapi produk, kategori, jumlah, satuan, dan harga dengan benar.');
      return;
    }
    if (['upah','subkon_pm'].includes(typeSelect.value) && (description.length < 3 || description.length > 300)) {
      showNotice('Keterangan Upah/Subkon PM wajib 3–300 karakter.');
      return;
    }
    const current = cart.filter((i) => i.kategori_id === category.id).reduce((sum, i) => sum + i.qty * i.harga_satuan, 0);
    if (current + qty * price > Number(category.sisa)) {
      showNotice(`Total item melebihi sisa budget kategori (${money(category.sisa)}).`);
      return;
    }
    cart.push({
      kategori_id: category.id, produk_id: product.id, nama_item: product.nama,
      jenis_item: typeSelect.value, keterangan_pekerjaan: description,
      qty, satuan: unit, harga_satuan: price, kategori_nama: category.nama
    });
    renderCart();
    itemForm.reset();
    $('prQty').value = '1';
    renderProducts();
    updateServiceFields();
  });

  cartArea?.addEventListener('click', (event) => {
    const button = event.target.closest('.pr-remove');
    if (!button) return;
    cart.splice(Number(button.dataset.index), 1);
    renderCart();
  });

  submitButton?.addEventListener('click', async () => {
    if (!cart.length) return;
    submitButton.disabled = true;
    submitButton.textContent = 'Mengirim...';
    try {
      const operationId = globalThis.crypto?.randomUUID?.() || `pr-${Date.now()}-${Math.random().toString(16).slice(2)}`;
      const result = await state.bridge.callRpc(RBC_RPC.SIMPAN_PENGAJUAN, {
        p_proyek_id: projectId,
        p_items: cart.map(({ kategori_id, produk_id, nama_item, jenis_item, keterangan_pekerjaan, qty, satuan, harga_satuan }) => ({
          kategori_id, produk_id, nama_item, jenis_item, keterangan_pekerjaan, qty, satuan, harga_satuan
        })),
        p_catatan: $('prNote').value.trim(),
        p_operation_id: operationId
      });
      showNotice(`Pengajuan ${result.nomor} berhasil dikirim.`);
      cart = [];
      renderCart();
      $('prNote').value = '';
      formPanel.hidden = true;
      await refresh();
      // Refresh master data because the category balance may have changed after approval only.
    } catch (error) {
      showNotice(error?.message || 'Pengajuan gagal dikirim.');
      submitButton.disabled = false;
      submitButton.textContent = 'Kirim Pengajuan';
    }
  });

  list?.addEventListener('click', async (event) => {
    const button = event.target.closest('.pr-action');
    if (!button) return;
    const action = button.dataset.action;
    const id = button.dataset.id;
    let catatan = '';
    if (action === 'tolak') {
      const dialog = $('prRejectDialog');
      $('prRejectReason').value = '';
      $('prRejectError').hidden = true;
      $('prRejectError').textContent = '';
      dialog.dataset.requestId = id;
      dialog.showModal();
      $('prRejectReason').focus();
      return;
    }
    if (action === 'setujui') {
      const request = requests.find((item) => item.id === id);
      $('prApproveSummary').innerHTML = `
        <strong>${esc(request?.nomor || 'Pengajuan')}</strong>
        <span>${esc(request?.nama_pemohon || request?.email_pemohon || '')}</span>
        <span>${(request?.items || []).length} item · Total ${money(request?.total)}</span>
      `;
      $('prApproveError').hidden = true;
      $('prApproveError').textContent = '';
      $('prApproveDialog').dataset.requestId = id;
      $('prApproveDialog').showModal();
      return;
    }
    if (!window.confirm('Batalkan pengajuan ini?')) return;
    button.disabled = true;
    button.textContent = 'Memproses...';
    try {
      await state.bridge.callRpc(RBC_RPC.AKSI_PENGAJUAN, {
        p_pengajuan_id: id, p_aksi: action, p_catatan: catatan
      });
      showNotice('Pengajuan berhasil dibatalkan.');
      await refresh();
    } catch (error) {
      showNotice(error?.message || 'Aksi pengajuan gagal.');
      button.disabled = false;
      button.textContent = 'Batalkan';
    }
  });

  const approveDialog = $('prApproveDialog');
  $('prApproveCancel')?.addEventListener('click', () => approveDialog.close());
  approveDialog?.addEventListener('click', (event) => {
    if (event.target === approveDialog) approveDialog.close();
  });
  $('prApproveForm')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = $('prApproveSubmit');
    const errorBox = $('prApproveError');
    submit.disabled = true;
    submit.textContent = 'Menyetujui...';
    errorBox.hidden = true;
    try {
      const result = await state.bridge.callRpc(RBC_RPC.AKSI_PENGAJUAN, {
        p_pengajuan_id: approveDialog.dataset.requestId,
        p_aksi: 'setujui',
        p_catatan: ''
      });
      approveDialog.close();
      showNotice(result?.pemesanan_id
        ? 'Pengajuan disetujui. Pemesanan baru berstatus Open berhasil dibuat.'
        : 'Pengajuan disetujui.');
      await refresh();
    } catch (error) {
      errorBox.textContent = error?.message || 'Persetujuan pengajuan gagal.';
      errorBox.hidden = false;
    } finally {
      submit.disabled = false;
      submit.textContent = 'Ya, Setujui';
    }
  });

  const rejectDialog = $('prRejectDialog');
  $('prRejectCancel')?.addEventListener('click', () => rejectDialog.close());
  rejectDialog?.addEventListener('click', (event) => {
    if (event.target === rejectDialog) rejectDialog.close();
  });
  $('prRejectForm')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const reasonCheck = validateRejectionReason($('prRejectReason').value);
    if (!reasonCheck.ok) {
      $('prRejectError').textContent = reasonCheck.message;
      $('prRejectError').hidden = false;
      $('prRejectReason').focus();
      return;
    }
    const submit = $('prRejectSubmit');
    submit.disabled = true;
    submit.textContent = 'Memproses...';
    try {
      await state.bridge.callRpc(RBC_RPC.AKSI_PENGAJUAN, {
        p_pengajuan_id: rejectDialog.dataset.requestId,
        p_aksi: 'tolak',
        p_catatan: reasonCheck.value
      });
      rejectDialog.close();
      showNotice('Pengajuan ditolak.');
      await refresh();
    } catch (error) {
      $('prRejectError').textContent = error?.message || 'Penolakan pengajuan gagal.';
      $('prRejectError').hidden = false;
    } finally {
      submit.disabled = false;
      submit.textContent = 'Tolak Pengajuan';
    }
  });

  async function init() {
    try {
      master = await state.bridge.callRpc(RBC_RPC.PENGAJUAN_DATA, { p_proyek_id: projectId });
      renderProducts();
      updateServiceFields();
      renderCart();
      await refresh();
    } catch (error) {
      listState.textContent = error?.message || 'Data Pengajuan gagal dimuat.';
    }
  }
  init();
}
