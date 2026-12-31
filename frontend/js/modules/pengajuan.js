import { esc, formatRupiah, showNotice } from '../shared.js';
import { RBC_RPC } from '../api/rbcost-rpc.js';
import { validateRejectionReason } from '../../../domain/rejection-rules.js';

const ITEM_TYPES = {
  material: 'Material',
  // Nilai di database tetap subkon_qc; bagi pengguna ini adalah Subkon Purlog dan tidak melalui QC.
  subkon_qc: 'Subkon Purlog',
  upah: 'Upah',
  subkon_pm: 'Subkon PM'
};

/** Upah dan Subkon PM adalah kategori satu level tanpa item katalog; pekerjaannya ditulis di keterangan. */
export function isServiceType(type) {
  return type === 'upah' || type === 'subkon_pm';
}
export function singleLevelLabel(type) {
  return isServiceType(type) ? ITEM_TYPES[type] : '';
}
/** Upah dan Subkon PM cukup satu kategori per proyek, sehingga PM tidak perlu memilihnya. */
export function automaticCategory(categories, type) {
  const matches = categories.filter((k) => k.jenis_item === type);
  return isServiceType(type) && matches.length === 1 ? matches[0] : null;
}
/** Pemesanan hanya menyalin nama item, sehingga keterangan ikut dimasukkan ke nama. */
export function serviceItemName(type, description) {
  return `${ITEM_TYPES[type]} · ${String(description).trim()}`;
}
/** Bandingkan item yang sedang diisi dengan sisa kategori setelah dikurangi isi daftar. */
export function checkItemBudget(category, cart, qty, price) {
  const inCart = cart.filter((item) => item.kategori_id === category.id).reduce((sum, item) => sum + item.qty * item.harga_satuan, 0);
  const subtotal = Math.round(qty * price * 100) / 100, left = Math.max(0, Math.round((Number(category.sisa) - inCart) * 100) / 100);
  return { subtotal, left, inCart, over: Math.max(0, Math.round((subtotal - left) * 100) / 100) };
}
const moneyPengajuan = (value) => formatRupiah(Number(value) || 0);
const dateLabelPengajuan = (value) => value ? new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium' }).format(new Date(value)) : '-';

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
          <label class="project-field"><span>Jenis kebutuhan</span><select id="prType" required><option value="material">Material</option><option value="subkon_qc">Subkon Purlog</option><option value="upah">Upah</option><option value="subkon_pm">Subkon PM</option></select></label>
          <label class="project-field pr-span-2" id="prProductWrap"><span>Produk / kebutuhan</span><select id="prProduct" required><option value="">Memuat katalog...</option></select></label>
          <label class="project-field" id="prCategoryWrap"><span>Kategori budget</span><select id="prCategory" required><option value="">Pilih kategori</option></select></label>
          <label class="project-field"><span>Jumlah</span><input id="prQty" type="number" min="0.0001" step="0.0001" value="1" required></label>
          <label class="project-field"><span>Satuan</span><input id="prUnit" maxlength="40" required placeholder="mis. sak, m², OH"></label>
          <label class="project-field"><span>Harga satuan (Rp)</span><input id="prPrice" type="number" min="1" step="1" required></label>
          <label class="project-field pr-span-2" id="prDescriptionWrap" hidden><span>Keterangan pekerjaan (wajib 3–300 karakter)</span><textarea id="prDescription" rows="2" maxlength="300" placeholder="Jelaskan lingkup pekerjaan secara spesifik"></textarea></label>
        </div>
        <p id="prCategoryInfo" class="project-form-help" aria-live="polite" hidden></p>
        <p id="prItemCheck" class="pr-item-check" role="status" aria-live="polite" hidden></p>
        <div class="project-form-actions"><button class="button secondary" type="submit">+ Tambahkan ke daftar</button></div>
      </form>
      <div id="prCartArea"></div>
      <label class="project-field pr-note"><span>Catatan pengajuan (opsional, maks. 1.000 karakter)</span><textarea id="prNote" rows="2" maxlength="1000"></textarea></label>
      <div class="pr-submit-row"><strong id="prCartTotal">Total: Rp 0</strong><button class="button primary" id="prSubmit" type="button" disabled>Kirim Pengajuan</button></div>
    </section>
    <div id="prListState" class="box pr-list-state" aria-live="polite">Memuat pengajuan...</div>
    <div id="prList" class="pr-list"></div>
    <dialog id="prDetailDialog" class="pr-detail-dialog" aria-labelledby="prDetailTitle">
      <div class="pr-detail-shell">
        <div class="pr-detail-heading"><div><div class="eyebrow">Rincian pengajuan</div><h2 id="prDetailTitle">Detail Pengajuan</h2><p id="prDetailMeta" class="pr-muted"></p></div><button class="button secondary" id="prDetailClose" type="button">Tutup</button></div>
        <div id="prDetailContent" class="pr-detail-content"></div><div id="prDetailActions" class="pr-detail-actions"></div>
      </div>
    </dialog>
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

  const refresh = async (silent = false) => {
    if (!silent) { listState.hidden = false; listState.textContent = 'Memuat daftar pengajuan...'; }
    try {
      requests = await state.bridge.callRpc(RBC_RPC.DAFTAR_PENGAJUAN, { p_proyek_id: projectId }) || [];
      renderList();
    } catch (error) {
      if (!silent) listState.textContent = error?.message || 'Daftar pengajuan gagal dimuat.';
    }
  };
  state.refreshActiveModule = () => refresh(true);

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
      `<option value="${esc(k.id)}" data-sisa="${esc(k.sisa)}">${esc(k.nama)} · Sisa ${moneyPengajuan(k.sisa)}</option>`
    ).join('');
    categorySelect.disabled = categories.length === 0;

    const automatic = automaticCategory(master.kategori, type);
    const missing = isServiceType(type) && !categories.length;
    if (automatic) categorySelect.value = automatic.id;
    $('prCategoryWrap').hidden = Boolean(automatic) || missing;
    $('prCategoryInfo').hidden = !automatic && !missing;
    $('prCategoryInfo').textContent = automatic
      ? `Otomatis masuk budget ${ITEM_TYPES[type]} · Sisa ${moneyPengajuan(automatic.sisa)}`
      : missing ? `Proyek ini belum memiliki kategori ${ITEM_TYPES[type]}. Hubungi Admin.` : '';
  }

  function showItemError(message) {
    const el = $('prItemCheck');
    el.textContent = message;
    el.classList.add('is-over');
    el.hidden = false;
  }
  /** Memberi tahu sebelum tombol ditekan apakah item masih muat di budget. */
  function updateItemCheck() {
    const el = $('prItemCheck');
    const category = master.kategori.find((k) => k.id === categorySelect.value);
    const qty = Number($('prQty').value), price = Number($('prPrice').value);
    el.classList.remove('is-over');
    el.hidden = !category || !(qty > 0) || !(price > 0);
    if (el.hidden) return;
    const check = checkItemBudget(category, cart, qty, price);
    const left = `sisa budget ${category.nama} ${moneyPengajuan(check.left)}${check.inCart ? ' setelah item di daftar' : ''}`;
    if (check.over > 0) showItemError(`Tidak bisa ditambahkan: subtotal ${moneyPengajuan(check.subtotal)}, sedangkan ${left}. Lebih ${moneyPengajuan(check.over)}. Kurangi jumlah atau harganya, atau ajukan revisi budget dulu.`);
    else el.textContent = `Subtotal ${moneyPengajuan(check.subtotal)} · ${left}.`;
  }

  function updateServiceFields() {
    const service = isServiceType(typeSelect.value);
    $('prProductWrap').hidden = service;
    productSelect.required = !service;
    $('prDescriptionWrap').hidden = !service;
    $('prDescription').required = service;
  }

  function renderCart() {
    cartArea.innerHTML = cart.length ? `
      <div class="project-table-wrap"><table class="project-table pr-cart-table">
        <thead><tr><th>Item</th><th>Jumlah</th><th>Harga</th><th>Subtotal</th><th></th></tr></thead>
        <tbody>${cart.map((item, i) => `
          <tr><td><strong>${esc(item.nama_item)}</strong><span class="pr-muted">${esc(item.kategori_nama)} · ${esc(ITEM_TYPES[item.jenis_item])}</span>${item.keterangan_pekerjaan && !String(item.nama_item || '').includes(item.keterangan_pekerjaan) ? `<span class="pr-muted">${esc(item.keterangan_pekerjaan)}</span>` : ''}</td>
          <td>${esc(item.qty)} ${esc(item.satuan)}</td><td>${moneyPengajuan(item.harga_satuan)}</td><td>${moneyPengajuan(item.qty * item.harga_satuan)}</td>
          <td><button class="button secondary pr-remove" data-index="${i}" type="button" aria-label="Hapus item">Hapus</button></td></tr>
        `).join('')}</tbody>
      </table></div>` : '<p class="project-empty">Belum ada item. Pilih kebutuhan lalu klik Tambahkan ke daftar.</p>';
    const total = cart.reduce((sum, item) => sum + item.qty * item.harga_satuan, 0);
    $('prCartTotal').textContent = `Total: ${moneyPengajuan(total)}`;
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
    list.innerHTML = `
      <div class="pr-board-table-wrap">
        <table class="pr-board-table">
          <thead><tr><th>Tanggal</th><th>No. Pengajuan</th><th>Pemohon</th><th>Item</th><th>Total Pengajuan</th><th>Status</th><th>Aksi</th></tr></thead>
          <tbody>${filtered.map((r) => {
            const own = r.pemohon_id === state.profile?.user_id;
            const items = r.items || [];
            const statusLabel = { menunggu: 'Menunggu', disetujui: 'Disetujui', ditolak: 'Ditolak', dibatalkan: 'Dibatalkan' }[r.status] || r.status;
            const itemPreview = items.length ? `${items[0].nama_item || 'Item'}${items.length > 1 ? ` + ${items.length - 1} item lainnya` : ''}` : 'Belum ada item';
            const actions = `<button class="button secondary pr-action" data-id="${esc(r.id)}" data-action="detail" type="button">Detail</button>`;
            return `<tr>
              <td class="pr-board-date">${esc(dateLabelPengajuan(r.dibuat_pada))}</td>
              <td><strong>${esc(r.nomor || 'Pengajuan')}</strong></td>
              <td>${esc(r.nama_pemohon || r.email_pemohon || '-')}</td>
              <td class="pr-board-items" title="${esc(items.map(i => i.nama_item).join(', '))}">${esc(itemPreview)}</td>
              <td class="pr-board-money"><strong>${moneyPengajuan(r.total)}</strong></td>
              <td><span class="tag ${r.status === 'menunggu' ? 'wait' : r.status === 'ditolak' ? 'rejected' : r.status === 'dibatalkan' ? 'cancelled' : ''}">${esc(statusLabel)}</span></td>
              <td><div class="pr-actions">${actions}</div></td>
            </tr>`;
          }).join('')}</tbody>
        </table>
      </div>`;

  }

  $('prNewButton')?.addEventListener('click', () => { formPanel.hidden = false; formPanel.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
  $('prCloseForm')?.addEventListener('click', () => { formPanel.hidden = true; });
  ['prSearch','prStatus','prDateFrom','prDateTo'].forEach((id) => $(id)?.addEventListener('input', renderList));
  $('prStatus')?.addEventListener('change', renderList);
  typeSelect?.addEventListener('change', () => {
    renderProducts();
    updateServiceFields();
    $('prPrice').value = '';
    $('prUnit').value = isServiceType(typeSelect.value) ? 'ls' : '';
  });
  productSelect?.addEventListener('change', () => {
    const opt = productSelect.selectedOptions[0];
    if (opt?.dataset.unit) $('prUnit').value = opt.dataset.unit;
    // Item tanpa harga acuan tidak boleh mewarisi harga produk sebelumnya.
    $('prPrice').value = Number(opt?.dataset.price) > 0 ? opt.dataset.price : '';
  });

  // Didaftarkan setelah pengisi satuan dan harga otomatis, supaya memakai nilai terbarunya.
  itemForm?.addEventListener('input', updateItemCheck);
  itemForm?.addEventListener('change', updateItemCheck);

  itemForm?.addEventListener('submit', (event) => {
    event.preventDefault();
    const product = master.produk.find((p) => p.id === productSelect.value);
    const category = master.kategori.find((k) => k.id === categorySelect.value);
    const qty = Number($('prQty').value);
    const price = Number($('prPrice').value);
    const unit = $('prUnit').value.trim();
    const description = $('prDescription').value.trim();
    const service = isServiceType(typeSelect.value);
    if ((!service && !product) || !category || !unit || !Number.isFinite(qty) || qty <= 0 || !Number.isFinite(price) || price <= 0) {
      showItemError(service ? 'Lengkapi kategori, jumlah, satuan, dan harga dengan benar.' : 'Lengkapi produk, kategori, jumlah, satuan, dan harga dengan benar.');
      return;
    }
    if (service && (description.length < 3 || description.length > 300)) {
      showItemError('Keterangan pekerjaan wajib 3–300 karakter.');
      return;
    }
    if (checkItemBudget(category, cart, qty, price).over > 0) {
      updateItemCheck();
      $('prItemCheck').scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
      return;
    }
    cart.push({
      kategori_id: category.id, produk_id: service ? null : product.id,
      nama_item: service ? serviceItemName(typeSelect.value, description) : product.nama,
      jenis_item: typeSelect.value, keterangan_pekerjaan: description,
      qty, satuan: unit, harga_satuan: price, kategori_nama: category.nama
    });
    renderCart();
    itemForm.reset();
    $('prQty').value = '1';
    renderProducts();
    updateServiceFields();
    updateItemCheck();
  });

  cartArea?.addEventListener('click', (event) => {
    const button = event.target.closest('.pr-remove');
    if (!button) return;
    cart.splice(Number(button.dataset.index), 1);
    renderCart();
    updateItemCheck();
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


  function renderRequestDetail(request) {
    const items = request.items || [];
    const statusLabel = { menunggu: 'Menunggu', disetujui: 'Disetujui', ditolak: 'Ditolak', dibatalkan: 'Dibatalkan' }[request.status] || request.status || '-';
    $('prDetailTitle').textContent = request.nomor || 'Detail Pengajuan';
    $('prDetailMeta').textContent = dateLabelPengajuan(request.dibuat_pada) + ' · ' + (request.nama_pemohon || request.email_pemohon || 'Pemohon tidak diketahui');
    $('prDetailContent').innerHTML = `
      <div class="pr-detail-summary">
        <div><span>Status</span><strong><span class="tag ${request.status === 'menunggu' ? 'wait' : request.status === 'ditolak' ? 'rejected' : ''}">${esc(statusLabel)}</span></strong></div>
        <div><span>Total pengajuan</span><strong>${moneyPengajuan(request.total)}</strong></div>
        <div><span>Pemohon</span><strong>${esc(request.nama_pemohon || request.email_pemohon || '-')}</strong></div>
        <div><span>Tanggal pengajuan</span><strong>${esc(dateLabelPengajuan(request.dibuat_pada))}</strong></div>
      </div>
      <h3>Rincian item (${items.length})</h3>
      <div class="project-table-wrap pr-detail-items-wrap"><table class="project-table pr-detail-items">
        <thead><tr><th>Item / Kebutuhan</th><th>Jenis</th><th>Jumlah</th><th>Harga Satuan</th><th>Subtotal</th></tr></thead>
        <tbody>${items.length ? items.map((item) => {
          const qty = Number(item.qty) || 0;
          const price = Number(item.harga_satuan) || 0;
          return `<tr><td><strong>${esc(item.nama_item || item.nama_produk || '-')}</strong>${item.kategori_nama || item.nama_kategori ? `<span class="pr-muted">${esc(item.kategori_nama || item.nama_kategori)}</span>` : ''}${item.keterangan_pekerjaan && !String(item.nama_item || '').includes(item.keterangan_pekerjaan) ? `<span class="pr-muted">${esc(item.keterangan_pekerjaan)}</span>` : ''}</td><td>${esc(ITEM_TYPES[item.jenis_item] || item.jenis_item || '-')}</td><td>${esc(qty)} ${esc(item.satuan || '')}</td><td>${moneyPengajuan(price)}</td><td><strong>${moneyPengajuan(qty * price)}</strong></td></tr>`;
        }).join('') : '<tr><td colspan="5">Tidak ada rincian item.</td></tr>'}</tbody>
      </table></div>
      <div class="pr-detail-total"><span>Total pengajuan</span><strong>${moneyPengajuan(request.total)}</strong></div>
      <section class="pr-detail-note"><h3>Catatan pengajuan</h3><p>${esc(request.catatan || request.catatan_pengajuan || 'Tidak ada catatan.')}</p></section>
      ${request.alasan_pembatalan ? `<section class="pr-detail-note"><h3>Catatan pembatalan</h3><p>${esc(request.alasan_pembatalan)}</p></section>` : request.catatan_keputusan || request.alasan_penolakan ? `<section class="pr-detail-note"><h3>Catatan keputusan</h3><p>${esc(request.catatan_keputusan || request.alasan_penolakan)}</p></section>` : ''}
    `;
    const own = request.pemohon_id === state.profile?.user_id;
    const canDecide = request.status === 'menunggu' && canApprove && !own;
    const canCancel = request.status === 'menunggu' && own;
    $('prDetailActions').innerHTML = canDecide
      ? `<button class="button pr-button-danger pr-action" data-id="${esc(request.id)}" data-action="tolak" type="button">Tolak</button><button class="button primary pr-action" data-id="${esc(request.id)}" data-action="setujui" type="button">Setujui</button>`
      : canCancel ? `<button class="button secondary pr-action" data-id="${esc(request.id)}" data-action="batalkan" type="button">Batalkan Pengajuan</button>`
      : '<span class="pr-muted">Tidak ada tindakan yang tersedia untuk status ini.</span>';
  }

  $('prDetailClose')?.addEventListener('click', () => $('prDetailDialog').close());
  $('prDetailDialog')?.addEventListener('click', (event) => { if (event.target === $('prDetailDialog')) $('prDetailDialog').close(); });

  root?.addEventListener('click', async (event) => {
    const button = event.target.closest('.pr-action');
    if (!button) return;
    const action = button.dataset.action;
    const id = button.dataset.id;
    let catatan = '';
    if (action === 'detail') {
      const request = requests.find((item) => item.id === id);
      if (!request) return;
      renderRequestDetail(request);
      $('prDetailDialog').showModal();
      return;
    }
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
        <span>${(request?.items || []).length} item · Total ${moneyPengajuan(request?.total)}</span>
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
      $('prDetailDialog').close();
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
      $('prDetailDialog').close();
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
      $('prDetailDialog').close();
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
