import { esc, formatRupiah, pageHead, showNotice, parseMoney, setMoney, tableAmount } from '../shared.js';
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
const levelKey = (value) => String(value || '').trim().toLowerCase();
/** Kategori budget Material dan Subkon Purlog mengikuti LV2 dan LV3 Mekari itemnya. */
export function productCategory(categories, product) {
  if (!product || !levelKey(product.mekari_lv3)) return null;
  return categories.find((k) => k.jenis_item === product.jenis_item
    && levelKey(k.subkelompok) === levelKey(product.mekari_lv2) && levelKey(k.nama) === levelKey(product.mekari_lv3)) || null;
}
const productPath = (product) => [product.mekari_lv2, product.mekari_lv3].filter(Boolean).join(' › ');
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
const PRODUCT_RESULT_LIMIT = 30;
/** Cari produk per jenis. Semua kata harus cocok; nama yang diawali kata kunci tampil lebih dulu. */
export function searchProducts(products, type, query) {
  const text = String(query || '').trim().toLowerCase();
  const words = text.split(/\s+/).filter(Boolean);
  const found = products.filter((product) => {
    if (product.jenis_item !== type) return false;
    const haystack = [product.nama, product.kode, product.kelompok, product.subkelompok].join(' ').toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
  if (!text) return found;
  const first = (product) => (String(product.nama).toLowerCase().startsWith(text) ? 0 : 1);
  return found.sort((a, b) => first(a) - first(b));
}
/** Cari kategori budget per jenis, urut nama level 3. Level 1 dan 2 juga ikut dicari. */
export function searchCategories(categories, type, query) {
  const words = String(query || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  const has = (text) => words.every((word) => String(text || '').toLowerCase().includes(word));
  return categories
    .filter((k) => k.jenis_item === type && has([k.nama, k.subkelompok, k.kelompok].join(' ')))
    .sort((a, b) => Number(has(b.nama)) - Number(has(a.nama)) || String(a.nama).localeCompare(String(b.nama), 'id', { numeric: true, sensitivity: 'base' }));
}
/** Salin item pengajuan lama. Item yang produk atau kategorinya sudah tidak tersedia dilewati. */
export function reuseItems(oldItems, master) {
  const items = [], skipped = [];
  for (const old of oldItems || []) {
    const service = isServiceType(old.jenis_item);
    const product = service ? null : master.produk.find((p) => p.id === old.produk_id && p.jenis_item === old.jenis_item);
    const category = service
      ? master.kategori.find((k) => k.id === old.kategori_id && k.jenis_item === old.jenis_item) || automaticCategory(master.kategori, old.jenis_item)
      : productCategory(master.kategori, product);
    if (!service && !product) { skipped.push({ nama: old.nama_item, alasan: 'sudah tidak ada di Master Item' }); continue; }
    if (!category) { skipped.push({ nama: old.nama_item, alasan: product && productPath(product) ? `budget ${productPath(product)} belum ada` : 'kategori budget sudah tidak ada' }); continue; }
    items.push({
      kategori_id: category.id, produk_id: product?.id || null, nama_item: product?.nama || old.nama_item,
      jenis_item: old.jenis_item, keterangan_pekerjaan: old.keterangan_pekerjaan || '',
      qty: Number(old.qty), satuan: old.satuan, harga_satuan: Number(old.harga_satuan), kategori_nama: category.nama
    });
  }
  return { items, skipped };
}
const REQUEST_TONE = { menunggu: 'wait', disetujui: 'closed', ditolak: 'rejected', dibatalkan: 'cancelled' };
const REQUEST_STATUS = { menunggu: 'Menunggu', disetujui: 'Disetujui', ditolak: 'Ditolak', dibatalkan: 'Dibatalkan' };
const CLOSING_PHASE = {
  menunggu: 'Pengajuan, saat masih Menunggu persetujuan',
  open: 'Pemesanan, saat masih Open',
  need_review: 'Pemesanan, saat Need Review',
  closed: 'Pemesanan sudah Closed, belum ada catatan QC',
  qc: 'QC, setelah ada catatan penerimaan atau ketidaksesuaian'
};
const CLOSING_ACTION = {
  ditolak: 'Pengajuan ditolak', dibatalkan: 'Pengajuan dibatalkan langsung',
  pesanan_dihapus: 'Pemesanan dihapus, jadi pengajuannya ikut dibatalkan',
  transaksi_dihapus: 'Seluruh transaksi dihapus oleh Admin, jadi pengajuannya ikut dibatalkan'
};
/** Keterangan lengkap kenapa pengajuan berakhir: kejadian, fase, waktu, pelaku, dan alasan. */
export function closingNote(request) {
  const end = request.penutupan;
  if (!end) return [];
  const time = end.pada ? new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(end.pada)) : 'Tidak tercatat';
  return [
    ['Yang terjadi', CLOSING_ACTION[end.jenis] || end.jenis], ['Fase', CLOSING_PHASE[end.fase] || end.fase],
    ['Waktu', time], ['Oleh', end.oleh || 'Tidak tercatat'], ['Alasan', String(end.alasan || '').trim() || 'Tidak diisi']
  ];
}
/** Aksi yang masuk akal untuk pengajuan yang dicentang. Aksi hanya muncul jika berlaku untuk semuanya. */
export function selectionSummary(rows) {
  const closed = rows.filter((r) => ['ditolak', 'dibatalkan'].includes(r.status));
  const counts = Object.keys(REQUEST_STATUS)
    .map((status) => [status, rows.filter((r) => r.status === status).length]).filter(([, count]) => count);
  if (!rows.length) return { actions: [], message: '', deletable: 0 };
  if (closed.length === rows.length) {
    return { actions: ['ajukan_ulang', 'hapus'], message: rows.length > 1 ? 'Ajukan ulang hanya bisa satu per satu.' : '', deletable: closed.length };
  }
  if (counts.length > 1) {
    return { actions: [], message: `Statusnya berbeda: ${counts.map(([status, count]) => `${count} ${REQUEST_STATUS[status]}`).join(', ')}.`, deletable: closed.length };
  }
  return rows[0].status === 'menunggu'
    ? { actions: ['batalkan'], message: 'Batalkan dulu kalau ingin menghapusnya.', deletable: 0 }
    : { actions: [], message: 'Sudah disetujui, jadi tidak bisa dihapus di sini. Kelola pesanannya di tab Pemesanan.', deletable: 0 };
}
/** Kategori yang total item di daftarnya melebihi sisa budget. */
export function overBudgetCategories(categories, cart) {
  return categories.map((category) => ({ nama: category.nama, over: checkItemBudget(category, cart, 0, 0).inCart - Number(category.sisa) }))
    .filter((row) => row.over > 0.005);
}
/** Harga acuan tanpa sen. Dibulatkan ke bawah supaya totalnya tidak melewati budget yang dihitung dari harga asli. */
const wholePrice = (value) => Math.max(1, Math.floor(Number(value) || 0));
const moneyPengajuan = (value) => formatRupiah(Number(value) || 0);
const dateLabelPengajuan = (value) => value ? new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium' }).format(new Date(value)) : '-';

export function renderPengajuan(state) {
  const role = state.profile?.is_admin ? 'admin' : state.activeRole;
  return `
    ${pageHead({
      eyebrow: 'Pembelian proyek · Tahap 1', title: 'Pengajuan',
      sub: 'Ajukan kebutuhan barang atau jasa. Sisa budget diperiksa lagi saat pengajuan dikirim dan disetujui.',
      actions: `<button class="button secondary" id="prRefresh" type="button">Muat ulang</button>
        ${role === 'pemohon' || role === 'admin' ? '<button class="button primary" id="prNewButton" type="button">+ Buat Pengajuan</button>' : ''}`
    })}
    <section id="prFormPanel" class="box pr-form-panel" hidden>
      <div class="pr-section-head"><div><h2>Pengajuan Baru</h2><p class="project-form-help">Tambahkan item satu per satu ke daftar pengajuan.</p></div><button class="button secondary" id="prCloseForm" type="button">Tutup</button></div>
      <p id="prReuseInfo" class="pr-reuse-info" role="status" hidden></p>
      <form id="prItemForm" novalidate>
        <div class="pr-form-grid">
          <label class="project-field"><span>Jenis kebutuhan</span><select id="prType" required><option value="material">Material</option><option value="subkon_qc">Subkon Purlog</option><option value="upah">Upah</option><option value="subkon_pm">Subkon PM</option></select></label>
          <div class="project-field pr-span-2 pr-picker" id="prProductWrap"><label for="prProductSearch">Produk / kebutuhan</label><input id="prProductSearch" type="search" autocomplete="off" placeholder="Ketik nama atau kode item..." aria-controls="prProductResults"><select id="prProduct" hidden><option value=""></option></select><div id="prProductResults" class="pr-picker-results" hidden></div></div>
          <div class="project-field pr-span-2 pr-picker" id="prCategoryWrap"><label for="prCategorySearch">Kategori budget</label><input id="prCategorySearch" type="search" autocomplete="off" placeholder="Ketik nama kategori..." aria-controls="prCategoryResults"><select id="prCategory" hidden><option value=""></option></select><div id="prCategoryResults" class="pr-picker-results" hidden></div></div>
          <label class="project-field"><span>Jumlah</span><input id="prQty" type="number" min="0.0001" step="0.0001" value="1" required></label>
          <label class="project-field"><span>Satuan</span><input id="prUnit" maxlength="40" required placeholder="mis. sak, m², OH"></label>
          <label class="project-field"><span>Harga satuan (Rp)</span><input id="prPrice" type="text" inputmode="numeric" autocomplete="off" data-money required placeholder="Contoh: 92.400"></label>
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
    <section class="box">
      <div class="panel-head">
        <div><h2>Daftar Pengajuan</h2><p class="project-form-help">Angka dalam rupiah.</p></div>
        <div class="panel-filters">
          <label class="project-field panel-search"><span>Cari pengajuan</span><input id="prSearch" type="search" placeholder="Nomor, pemohon, nama item..."></label>
          <label class="project-field"><span>Status</span><select id="prStatus"><option value="">Semua status</option><option value="menunggu">Menunggu</option><option value="disetujui">Disetujui</option><option value="ditolak">Ditolak</option><option value="dibatalkan">Dibatalkan</option></select></label>
          <label class="project-field"><span>Dari tanggal</span><input id="prDateFrom" type="date"></label>
          <label class="project-field"><span>Sampai tanggal</span><input id="prDateTo" type="date"></label>
        </div>
      </div>
      <div id="prListState" class="project-empty" aria-live="polite">Memuat pengajuan...</div>
      <div id="prSelection" class="pr-selection" role="status" hidden></div>
      <div id="prList"></div>
    </section>
    <dialog id="prDetailDialog" class="detail-dialog" aria-labelledby="prDetailTitle">
      <div class="detail-shell">
        <div class="detail-head"><div><div class="eyebrow">Rincian pengajuan</div><h2 id="prDetailTitle">Detail Pengajuan</h2><p id="prDetailMeta" class="pr-muted"></p></div><button class="button secondary" id="prDetailClose" type="button">Tutup</button></div>
        <div id="prDetailContent" class="detail-body"></div><div id="prDetailActions" class="detail-foot"></div>
      </div>
    </dialog>
    <dialog id="prRejectDialog" class="confirm-dialog" aria-labelledby="prRejectTitle">
      <form id="prRejectForm" class="confirm-body" novalidate>
        <div class="confirm-head">
          <span class="confirm-icon" aria-hidden="true">!</span>
          <div><h2 id="prRejectTitle">Tolak Pengajuan</h2><p>Pengajuan akan ditandai sebagai ditolak. Tindakan ini tidak dapat dibatalkan.</p></div>
        </div>
        <label class="project-field" for="prRejectReason">Alasan penolakan <span>(wajib 3–500 karakter)</span></label>
        <textarea id="prRejectReason" rows="4" maxlength="500" placeholder="Jelaskan alasan pengajuan ditolak..." required></textarea>
        <p id="prRejectError" class="form-error" role="alert" hidden></p>
        <div class="confirm-actions">
          <button class="button secondary" id="prRejectCancel" type="button">Kembali</button>
          <button class="button danger" id="prRejectSubmit" type="submit">Tolak Pengajuan</button>
        </div>
      </form>
    </dialog>
    <dialog id="prApproveDialog" class="confirm-dialog" aria-labelledby="prApproveTitle">
      <form id="prApproveForm" class="confirm-body" novalidate>
        <div class="confirm-head">
          <span class="confirm-icon is-ok" aria-hidden="true">✓</span>
          <div>
            <h2 id="prApproveTitle">Setujui Pengajuan?</h2>
            <p>Pengajuan akan disetujui, nilai budget menjadi komitmen, dan satu Pemesanan baru berstatus Open akan dibuat otomatis.</p>
          </div>
        </div>
        <div id="prApproveSummary" class="pr-approve-summary"></div>
        <p id="prApproveError" class="form-error" role="alert" hidden></p>
        <div class="confirm-actions">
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
  // Pengajuan yang dicentang di daftar.
  const selected = new Set();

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

  /** Ambil sisa budget dan katalog terbaru tanpa menghapus isian yang sedang dikerjakan. */
  async function loadMaster() {
    const latest = await state.bridge.callRpc(RBC_RPC.PENGAJUAN_DATA, { p_proyek_id: projectId });
    const product = productSelect.value, category = categorySelect.value, search = $('prProductSearch').value;
    master = latest;
    renderProducts();
    if (product) productSelect.value = product;
    if (isServiceType(typeSelect.value)) { if (category) setCategory(category); } else followProductCategory();
    $('prProductSearch').value = search;
    updateItemCheck();
  }

  function renderProductResults() {
    const results = $('prProductResults');
    const withCategory = searchProducts(master.produk, typeSelect.value, $('prProductSearch').value)
      .map((p) => ({ ...p, category: productCategory(master.kategori, p) }));
    // Item yang budgetnya sudah ada tampil lebih dulu.
    const found = [...withCategory.filter((p) => p.category), ...withCategory.filter((p) => !p.category)];
    results.innerHTML = found.slice(0, PRODUCT_RESULT_LIMIT).map((p) =>
      `<button type="button" data-pick-id="${esc(p.id)}"><strong>${esc(p.nama)}</strong><span>${esc(p.satuan)} · ${Number(p.harga_referensi) > 0 ? moneyPengajuan(p.harga_referensi) : 'belum ada harga'} · ${esc(p.kode)}</span><span${p.category ? '' : ' class="is-over"'}>${esc(productPath(p))}${p.category ? '' : ' · belum ada budget'}</span></button>`
    ).join('') + (found.length > PRODUCT_RESULT_LIMIT
      ? `<p>${found.length - PRODUCT_RESULT_LIMIT} item lain cocok. Ketik lebih lengkap untuk mempersempit.</p>`
      : found.length ? '' : '<p>Tidak ada item yang cocok.</p>');
    results.hidden = false;
  }

  function setCategory(id) {
    const category = master.kategori.find((k) => k.id === id);
    categorySelect.value = category?.id || '';
    $('prCategorySearch').value = category?.nama || '';
    $('prCategoryResults').hidden = true;
  }

  /** Isi kategori dari item yang dipilih. PM tidak memilihnya sendiri. */
  function followProductCategory() {
    const product = master.produk.find((p) => p.id === productSelect.value);
    const category = productCategory(master.kategori, product);
    setCategory(category?.id || '');
    $('prCategoryInfo').hidden = !category;
    $('prCategoryInfo').textContent = category ? `Otomatis masuk budget ${productPath(product)} · Sisa ${moneyPengajuan(category.sisa)}` : '';
  }

  function missingCategoryMessage(product) {
    return productPath(product)
      ? `Tidak bisa ditambahkan: proyek ini belum punya budget ${productPath(product)}. Ajukan dulu di Budgeting → Ajukan revisi → Tambah kategori baru.`
      : 'Tidak bisa ditambahkan: item ini belum punya kategori Mekari. Hubungi Admin.';
  }

  function renderCategoryResults() {
    const found = searchCategories(master.kategori, typeSelect.value, $('prCategorySearch').value);
    $('prCategoryResults').innerHTML = found.map((k) =>
      `<button type="button" data-pick-id="${esc(k.id)}"><strong>${esc(k.nama)}</strong><span>${esc([k.kelompok, k.subkelompok].filter(Boolean).join(' › '))} · Sisa ${moneyPengajuan(k.sisa)}</span></button>`
    ).join('') || '<p>Tidak ada kategori yang cocok.</p>';
    $('prCategoryResults').hidden = false;
  }

  /** Kotak cari dengan daftar hasil. Nilai terpilih tetap disimpan di select tersembunyi. */
  function bindPicker(prefix, select, renderResults, pick) {
    const wrap = $(`${prefix}Wrap`), input = $(`${prefix}Search`), results = $(`${prefix}Results`);
    if (!wrap) return;
    // Kalau sudah ada pilihan, teksnya diblok supaya bisa langsung diganti.
    input.addEventListener('focus', () => { input.select(); if (!select.value) renderResults(); });
    input.addEventListener('input', () => { select.value = ''; renderResults(); });
    wrap.addEventListener('keydown', (event) => {
      const buttons = [...results.querySelectorAll('button')];
      if (event.key === 'Escape') { results.hidden = true; return; }
      if (event.key === 'Enter' && event.target === input) {
        event.preventDefault();
        if (!results.hidden && buttons.length) pick(buttons[0].dataset.pickId);
        return;
      }
      if (results.hidden || !['ArrowDown', 'ArrowUp'].includes(event.key)) return;
      event.preventDefault();
      const next = buttons.indexOf(event.target) + (event.key === 'ArrowDown' ? 1 : -1);
      if (next < 0) input.focus();
      else buttons[Math.min(next, buttons.length - 1)]?.focus();
    });
    // Fokus tetap di kotak cari saat hasilnya diklik, supaya daftar tidak tertutup sebelum terpilih.
    results.addEventListener('mousedown', (event) => event.preventDefault());
    results.addEventListener('click', (event) => {
      const button = event.target.closest('[data-pick-id]');
      if (button) pick(button.dataset.pickId);
    });
    wrap.addEventListener('focusout', (event) => {
      if (!wrap.contains(event.relatedTarget)) results.hidden = true;
    });
  }

  function pickProduct(id) {
    const product = master.produk.find((p) => p.id === id);
    if (!product) return;
    productSelect.value = id;
    $('prProductSearch').value = product.nama;
    $('prProductResults').hidden = true;
    productSelect.dispatchEvent(new Event('change', { bubbles: true }));
  }

  /** Kembalikan satu item dari daftar ke form supaya bisa diubah. */
  function editCartItem(index) {
    const [item] = cart.splice(index, 1);
    if (!item) return;
    typeSelect.value = item.jenis_item;
    renderProducts();
    updateServiceFields();
    if (item.produk_id) { productSelect.value = item.produk_id; $('prProductSearch').value = item.nama_item; }
    if (isServiceType(item.jenis_item)) setCategory(item.kategori_id); else followProductCategory();
    $('prQty').value = String(item.qty);
    $('prUnit').value = item.satuan;
    setMoney($('prPrice'), wholePrice(item.harga_satuan));
    $('prDescription').value = item.keterangan_pekerjaan || '';
    renderCart();
    updateItemCheck();
    itemForm.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
    showNotice('Item dipindahkan ke form. Ubah, lalu klik Tambahkan ke daftar lagi.');
  }

  async function reuseRequest(request) {
    if (cart.length && !window.confirm('Daftar item yang sedang diisi akan diganti. Lanjutkan?')) return;
    await loadMaster();
    const copy = reuseItems(request.items, master);
    cart = copy.items;
    renderCart();
    updateItemCheck();
    $('prNote').value = request.catatan || '';
    const over = overBudgetCategories(master.kategori, cart);
    $('prReuseInfo').textContent = [
      `${cart.length ? 'Disalin dari' : 'Tidak ada item yang bisa disalin dari'} ${request.nomor}${request.alasan_penolakan ? ` (ditolak: ${request.alasan_penolakan})` : ''}. ${cart.length ? 'Periksa isinya, lalu klik Kirim Pengajuan.' : 'Isi itemnya dari form di bawah.'}`,
      copy.skipped.length ? `Tidak ikut disalin: ${copy.skipped.map((s) => `${s.nama} (${s.alasan})`).join(', ')}.` : '',
      over.length ? `Melebihi sisa budget: ${over.map((o) => `${o.nama} lebih ${moneyPengajuan(o.over)}`).join(', ')}. Ubah atau hapus itemnya dulu.` : ''
    ].filter(Boolean).join(' ');
    $('prReuseInfo').classList.toggle('is-over', over.length > 0 || copy.skipped.length > 0);
    $('prReuseInfo').hidden = false;
    if ($('prDetailDialog').open) $('prDetailDialog').close();
    formPanel.hidden = false;
    formPanel.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }

  function renderProducts() {
    const type = typeSelect.value;
    const products = master.produk.filter((p) => p.jenis_item === type);
    $('prProductSearch').value = '';
    $('prProductResults').hidden = true;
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
    setCategory(automatic?.id || '');
    $('prCategoryResults').hidden = true;
    $('prCategorySearch').disabled = categories.length === 0;
    $('prCategoryWrap').hidden = !isServiceType(type) || Boolean(automatic) || missing;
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
    const qty = Number($('prQty').value), price = parseMoney($('prPrice').value);
    el.classList.remove('is-over');
    const product = master.produk.find((p) => p.id === productSelect.value);
    if (product && !category) { showItemError(missingCategoryMessage(product)); return; }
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
      <div class="table-wrap"><table class="data-table project-table pr-cart-table">
        <thead><tr><th>Item</th><th>Jumlah</th><th class="num">Harga satuan</th><th class="num">Subtotal</th><th></th></tr></thead>
        <tbody>${cart.map((item, i) => `
          <tr><td><strong>${esc(item.nama_item)}</strong><span class="pr-muted">${esc(item.kategori_nama)} · ${esc(ITEM_TYPES[item.jenis_item])}</span>${item.keterangan_pekerjaan && !String(item.nama_item || '').includes(item.keterangan_pekerjaan) ? `<span class="pr-muted">${esc(item.keterangan_pekerjaan)}</span>` : ''}</td>
          <td>${esc(item.qty)} ${esc(item.satuan)}</td><td class="num">${tableAmount(item.harga_satuan)}</td><td class="num"><strong>${tableAmount(item.qty * item.harga_satuan)}</strong></td>
          <td><button class="button secondary pr-edit" data-index="${i}" type="button">Ubah</button> <button class="button secondary danger-text pr-remove" data-index="${i}" type="button" aria-label="Hapus item">Hapus</button></td></tr>
        `).join('')}</tbody>
      </table></div>` : '<p class="project-empty">Belum ada item. Pilih kebutuhan lalu klik Tambahkan ke daftar.</p>';
    const total = cart.reduce((sum, item) => sum + item.qty * item.harga_satuan, 0);
    $('prCartTotal').textContent = `Total: ${moneyPengajuan(total)}`;
    submitButton.disabled = cart.length === 0;
    submitButton.textContent = 'Kirim Pengajuan';
  }

  function canReuseRequest(request) {
    return canSubmit && ['ditolak', 'dibatalkan'].includes(request.status)
      && (role === 'admin' || request.pemohon_id === state.profile?.user_id);
  }

  const canSelect = (request) => canSubmit && (role === 'admin' || request.pemohon_id === state.profile?.user_id);
  const selectedRequests = () => requests.filter((r) => selected.has(r.id));

  function renderSelection() {
    const bar = $('prSelection'), rows = selectedRequests();
    bar.hidden = !rows.length;
    if (!rows.length) { bar.innerHTML = ''; return; }
    const { actions, message, deletable } = selectionSummary(rows);
    const button = (action, label, extra = '') => `<button class="button secondary ${extra.includes('delete') ? 'danger-text' : ''}" data-bulk="${action}" type="button" ${extra.includes('off') ? 'disabled' : ''}>${label}</button>`;
    bar.innerHTML = `<div><strong>${rows.length} dipilih</strong>${message ? `<span class="pr-muted">${esc(message)}</span>` : ''}</div><div class="pr-actions">${[
      actions.includes('ajukan_ulang') ? button('ajukan_ulang', 'Ajukan ulang', rows.length > 1 ? 'off' : '') : '',
      actions.includes('hapus') ? button('hapus', `Hapus${rows.length > 1 ? ` (${rows.length})` : ''}`, 'delete') : '',
      actions.includes('batalkan') ? button('batalkan', `Batalkan${rows.length > 1 ? ` (${rows.length})` : ''}`, 'delete') : '',
      !actions.includes('hapus') && deletable ? button('pilih_hapus', `Pilih yang bisa dihapus saja (${deletable})`) : '',
      button('kosongkan', 'Batal pilih')
    ].join('')}</div>`;
  }

  /** Jalankan satu aksi untuk semua yang dicentang. Yang gagal tetap tercentang dan disebutkan. */
  async function runSelection(action, rows) {
    const verb = action === 'hapus' ? 'dihapus dari daftar' : 'dibatalkan';
    const names = rows.slice(0, 5).map((r) => r.nomor).join(', ') + (rows.length > 5 ? `, dan ${rows.length - 5} lainnya` : '');
    if (!window.confirm(action === 'hapus'
      ? `Hapus ${rows.length} pengajuan dari daftar? ${names}. Budget tidak berubah, tetapi tidak bisa dimunculkan lagi dari RBCost.`
      : `Batalkan ${rows.length} pengajuan? ${names}.`)) return;
    $('prSelection').querySelectorAll('button').forEach((b) => { b.disabled = true; });
    const failed = [];
    for (const row of rows) {
      try {
        if (action === 'hapus') await state.bridge.callRpc(RBC_RPC.HAPUS_PENGAJUAN, { p_pengajuan_id: row.id });
        else await state.bridge.callRpc(RBC_RPC.AKSI_PENGAJUAN, { p_pengajuan_id: row.id, p_aksi: 'batalkan', p_catatan: '' });
        selected.delete(row.id);
      } catch (error) { failed.push(`${row.nomor}: ${requestErrorMessage(error)}`); }
    }
    const done = rows.length - failed.length;
    showNotice([done ? `${done} pengajuan ${verb}.` : '', failed.length ? `${failed.length} gagal. ${failed.slice(0, 2).join(' | ')}` : ''].filter(Boolean).join(' '));
    await refresh();
    renderSelection();
  }

  function requestErrorMessage(error) {
    const message = error?.message || 'Aksi pengajuan gagal.';
    return /could not find the function|PGRST202/i.test(message)
      ? 'Fitur hapus belum terpasang di database. Jalankan migration 20261231180000_delete_closed_requests.sql.' : message;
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
    // Yang tersembunyi oleh filter tidak ikut terpilih, supaya tidak terhapus tanpa terlihat.
    const selectable = filtered.filter(canSelect);
    [...selected].forEach((id) => { if (!selectable.some((r) => r.id === id)) selected.delete(id); });
    renderSelection();
    if (!filtered.length) {
      list.innerHTML = '<div class="project-empty">Belum ada pengajuan yang cocok dengan filter.</div>';
      return;
    }
    list.innerHTML = `
      <div class="table-wrap">
        <table class="data-table pr-board-table">
          <thead><tr>${canSubmit ? `<th class="pr-board-check"><input type="checkbox" id="prSelectAll" aria-label="Pilih semua pengajuan yang tampil" ${selectable.length && selectable.every((r) => selected.has(r.id)) ? 'checked' : ''} ${selectable.length ? '' : 'disabled'}></th>` : ''}<th>Tanggal</th><th>No. Pengajuan</th><th>Item</th><th>Pemohon</th><th class="num">Total</th><th>Status</th><th class="cell-action">Aksi</th></tr></thead>
          <tbody>${filtered.map((r) => {
            const items = r.items || [];
            const statusLabel = { menunggu: 'Menunggu', disetujui: 'Disetujui', ditolak: 'Ditolak', dibatalkan: 'Dibatalkan' }[r.status] || r.status;
            const itemPreview = items.length ? `${items[0].nama_item || 'Item'}${items.length > 1 ? ` + ${items.length - 1} item lainnya` : ''}` : 'Belum ada item';
            const actions = `<button class="button secondary pr-action" data-id="${esc(r.id)}" data-action="detail" type="button">Detail</button>`;
            return `<tr>
              ${canSubmit ? `<td class="pr-board-check">${canSelect(r) ? `<input type="checkbox" class="pr-select" data-id="${esc(r.id)}" aria-label="Pilih ${esc(r.nomor)}" ${selected.has(r.id) ? 'checked' : ''}>` : ''}</td>` : ''}
              <td class="cell-date">${esc(dateLabelPengajuan(r.dibuat_pada))}</td>
              <td><strong>${esc(r.nomor || 'Pengajuan')}</strong></td>
              <td class="cell-clip" title="${esc(items.map(i => i.nama_item).join(', '))}">${esc(itemPreview)}</td>
              <td>${esc(r.nama_pemohon || r.email_pemohon || '-')}</td>
              <td class="num"><strong>${tableAmount(r.total)}</strong></td>
              <td><span class="tag ${REQUEST_TONE[r.status] || ''}">${esc(statusLabel)}</span></td>
              <td class="cell-action">${actions}</td>
            </tr>`;
          }).join('')}</tbody>
        </table>
      </div>`;

  }

  $('prRefresh')?.addEventListener('click', () => refresh());
  $('prNewButton')?.addEventListener('click', () => { loadMaster().catch(() => { /* Data awal tetap dipakai; server memeriksa ulang saat dikirim. */ }); formPanel.hidden = false; formPanel.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
  $('prCloseForm')?.addEventListener('click', () => { formPanel.hidden = true; });
  ['prSearch','prStatus','prDateFrom','prDateTo'].forEach((id) => $(id)?.addEventListener('input', renderList));
  $('prStatus')?.addEventListener('change', renderList);
  typeSelect?.addEventListener('change', () => {
    renderProducts();
    updateServiceFields();
    $('prPrice').value = '';
    $('prUnit').value = isServiceType(typeSelect.value) ? 'ls' : '';
  });
  bindPicker('prProduct', productSelect, renderProductResults, pickProduct);
  bindPicker('prCategory', categorySelect, renderCategoryResults, (id) => {
    setCategory(id);
    categorySelect.dispatchEvent(new Event('change', { bubbles: true }));
  });
  productSelect?.addEventListener('change', () => {
    followProductCategory();
    const opt = productSelect.selectedOptions[0];
    if (opt?.dataset.unit) $('prUnit').value = opt.dataset.unit;
    // Item tanpa harga acuan tidak boleh mewarisi harga produk sebelumnya.
    setMoney($('prPrice'), Number(opt?.dataset.price) > 0 ? wholePrice(opt.dataset.price) : '');
  });

  // Didaftarkan setelah pengisi satuan dan harga otomatis, supaya memakai nilai terbarunya.
  itemForm?.addEventListener('input', updateItemCheck);
  itemForm?.addEventListener('change', updateItemCheck);

  itemForm?.addEventListener('submit', (event) => {
    event.preventDefault();
    const product = master.produk.find((p) => p.id === productSelect.value);
    const category = master.kategori.find((k) => k.id === categorySelect.value);
    const qty = Number($('prQty').value);
    const price = parseMoney($('prPrice').value);
    const unit = $('prUnit').value.trim();
    const description = $('prDescription').value.trim();
    const service = isServiceType(typeSelect.value);
    if (!service && product && !category) { showItemError(missingCategoryMessage(product)); return; }
    if ((!service && !product) || !category || !unit || !Number.isFinite(qty) || qty <= 0 || !Number.isFinite(price) || price <= 0) {
      showItemError(service ? 'Lengkapi kategori, jumlah, satuan, dan harga dengan benar.' : 'Lengkapi produk, jumlah, satuan, dan harga dengan benar.');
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
    const edit = event.target.closest('.pr-edit');
    if (edit) { editCartItem(Number(edit.dataset.index)); return; }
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
      $('prReuseInfo').hidden = true;
      formPanel.hidden = true;
      await refresh();
    } catch (error) {
      showNotice(error?.message || 'Pengajuan gagal dikirim.');
      submitButton.disabled = false;
      submitButton.textContent = 'Kirim Pengajuan';
    }
  });


  function renderRequestDetail(request) {
    const items = request.items || [];
    const statusLabel = { menunggu: 'Menunggu', disetujui: 'Disetujui', ditolak: 'Ditolak', dibatalkan: 'Dibatalkan' }[request.status] || request.status || '-';
    const closing = closingNote(request);
    $('prDetailTitle').textContent = request.nomor || 'Detail Pengajuan';
    $('prDetailMeta').textContent = dateLabelPengajuan(request.dibuat_pada) + ' · ' + (request.nama_pemohon || request.email_pemohon || 'Pemohon tidak diketahui');
    $('prDetailContent').innerHTML = `
      <div class="stat-grid">
        <div><span>Status</span><strong><span class="tag ${REQUEST_TONE[request.status] || ''}">${esc(statusLabel)}</span></strong></div>
        <div><span>Total pengajuan</span><strong>${moneyPengajuan(request.total)}</strong></div>
        <div><span>Pemohon</span><strong>${esc(request.nama_pemohon || request.email_pemohon || '-')}</strong></div>
        <div><span>Tanggal pengajuan</span><strong>${esc(dateLabelPengajuan(request.dibuat_pada))}</strong></div>
      </div>
      <h3>Rincian item (${items.length})</h3><p class="section-help">Angka dalam rupiah.</p>
      <div class="table-wrap pr-detail-items-wrap"><table class="data-table project-table pr-detail-items">
        <thead><tr><th>Item</th><th>Jenis</th><th>Jumlah</th><th class="num">Harga satuan</th><th class="num">Subtotal</th></tr></thead>
        <tbody>${items.length ? items.map((item) => {
          const qty = Number(item.qty) || 0;
          const price = Number(item.harga_satuan) || 0;
          return `<tr><td><strong>${esc(item.nama_item || item.nama_produk || '-')}</strong>${item.kategori_nama || item.nama_kategori ? `<span class="pr-muted">${esc(item.kategori_nama || item.nama_kategori)}</span>` : ''}${item.keterangan_pekerjaan && !String(item.nama_item || '').includes(item.keterangan_pekerjaan) ? `<span class="pr-muted">${esc(item.keterangan_pekerjaan)}</span>` : ''}</td><td>${esc(ITEM_TYPES[item.jenis_item] || item.jenis_item || '-')}</td><td>${esc(qty)} ${esc(item.satuan || '')}</td><td class="num">${tableAmount(price)}</td><td class="num"><strong>${tableAmount(qty * price)}</strong></td></tr>`;
        }).join('') : '<tr><td colspan="5">Tidak ada rincian item.</td></tr>'}</tbody>
        <tfoot><tr><td colspan="4">Total</td><td class="num">${moneyPengajuan(request.total)}</td></tr></tfoot>
      </table></div>
      <section class="pr-detail-note"><h3>Catatan pengajuan</h3><p>${esc(request.catatan || request.catatan_pengajuan || 'Tidak ada catatan.')}</p></section>
      ${closing.length ? `<section class="pr-detail-note"><h3>${request.status === 'ditolak' ? 'Catatan penolakan' : 'Catatan pembatalan'}</h3><dl class="pr-closing">${closing.map(([label, value]) => `<dt>${esc(label)}</dt><dd>${esc(value)}</dd>`).join('')}</dl></section>` : request.alasan_pembatalan ? `<section class="pr-detail-note"><h3>Catatan pembatalan</h3><p>${esc(request.alasan_pembatalan)}</p></section>` : request.catatan_keputusan || request.alasan_penolakan ? `<section class="pr-detail-note"><h3>Catatan keputusan</h3><p>${esc(request.catatan_keputusan || request.alasan_penolakan)}</p></section>` : ''}
    `;
    const own = request.pemohon_id === state.profile?.user_id;
    const canDecide = request.status === 'menunggu' && canApprove && (!own || role === 'admin');
    const canCancel = request.status === 'menunggu' && (own || role === 'admin');
    const canReuse = canReuseRequest(request);
    const actions = [
      canCancel ? `<button class="button secondary pr-action" data-id="${esc(request.id)}" data-action="batalkan" type="button">Batalkan Pengajuan</button>` : '',
      canDecide ? `<button class="button danger pr-action" data-id="${esc(request.id)}" data-action="tolak" type="button">Tolak</button><button class="button primary pr-action" data-id="${esc(request.id)}" data-action="setujui" type="button">Setujui</button>` : '',
      canReuse ? `<button class="button secondary pr-action danger-text" data-id="${esc(request.id)}" data-action="hapus" type="button">Hapus</button><button class="button primary pr-action" data-id="${esc(request.id)}" data-action="ajukan_ulang" type="button">Ajukan ulang</button>` : ''
    ].join('');
    $('prDetailActions').innerHTML = actions || `<span class="pr-muted">${['ditolak', 'dibatalkan'].includes(request.status)
      ? 'Hanya Pemohon yang membuatnya atau Admin yang bisa mengajukan ulang atau menghapusnya.'
      : 'Tidak ada tindakan yang tersedia untuk status ini.'}</span>`;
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
    if (action === 'ajukan_ulang') {
      const request = requests.find((item) => item.id === id);
      if (!request) return;
      button.disabled = true;
      try { await reuseRequest(request); }
      catch (error) { showNotice(error?.message || 'Pengajuan gagal disalin.'); }
      finally { button.disabled = false; }
      return;
    }
    if (action === 'hapus') {
      const request = requests.find((item) => item.id === id);
      if (!request || !window.confirm(`Hapus ${request.nomor} dari daftar pengajuan? Budget tidak berubah, tetapi pengajuan ini tidak bisa dimunculkan lagi dari RBCost.`)) return;
      button.disabled = true;
      try {
        await state.bridge.callRpc(RBC_RPC.HAPUS_PENGAJUAN, { p_pengajuan_id: id });
        if ($('prDetailDialog').open) $('prDetailDialog').close();
        showNotice(`Pengajuan ${request.nomor} dihapus dari daftar.`);
        await refresh();
      } catch (error) {
        showNotice(requestErrorMessage(error));
        button.disabled = false;
      }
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
      button.textContent = 'Batalkan Pengajuan';
    }
  });

  list?.addEventListener('change', (event) => {
    const boxes = [...list.querySelectorAll('.pr-select')];
    if (event.target.id === 'prSelectAll') boxes.forEach((box) => { box.checked = event.target.checked; });
    else if (!event.target.classList.contains('pr-select')) return;
    boxes.forEach((box) => { if (box.checked) selected.add(box.dataset.id); else selected.delete(box.dataset.id); });
    $('prSelectAll').checked = boxes.length > 0 && boxes.every((box) => box.checked);
    renderSelection();
  });
  $('prSelection')?.addEventListener('click', async (event) => {
    const action = event.target.closest('[data-bulk]')?.dataset.bulk;
    if (!action) return;
    const rows = selectedRequests();
    if (action === 'hapus' || action === 'batalkan') { await runSelection(action, rows); return; }
    if (action === 'ajukan_ulang') {
      try { await reuseRequest(rows[0]); }
      catch (error) { showNotice(error?.message || 'Pengajuan gagal disalin.'); }
      return;
    }
    rows.forEach((r) => { if (action === 'kosongkan' || !canReuseRequest(r)) selected.delete(r.id); });
    renderList();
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
      // Persetujuan menambah Komitmen, jadi sisa budget di form ikut diperbarui.
      await loadMaster().catch(() => {});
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
