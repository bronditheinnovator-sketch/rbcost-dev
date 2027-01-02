import { esc, formatRupiah, pageHead, showNotice, tableAmount } from '../shared.js';
import { RBC_RPC } from '../api/rbcost-rpc.js';
import { isServiceType, singleLevelLabel } from './pengajuan.js';
import { budgetDetailHtml } from './budget-detail.js';
import { openBudgetImport } from './budget-import.js';
import { bindBudgetRevisions } from './budget-revisi.js';

const moneyBudgeting = (value) => formatRupiah(Number(value) || 0);
const amount = (item, key) => Number(item?.[key]) || 0;

function total(items) {
  return items.reduce((sum, item) => ({
    budget: sum.budget + amount(item, 'nilai_budget'),
    aktual: sum.aktual + amount(item, 'nilai_aktual'),
    komitmen: sum.komitmen + amount(item, 'nilai_komitmen'),
    sisa: sum.sisa + (item.sisa == null
      ? amount(item, 'nilai_budget') - amount(item, 'nilai_aktual') - amount(item, 'nilai_komitmen')
      : amount(item, 'sisa'))
  }), { budget: 0, aktual: 0, komitmen: 0, sisa: 0 });
}

/** LV1 Subkon Purlog mengikuti jenisnya, karena nama kelompok di data lama bisa berbeda. */
export function budgetGroupName(item) {
  return item.jenis_item === 'subkon_qc' ? 'Subkon Purlog' : item.kelompok || 'Belum dikelompokkan';
}

/** Kelompok Upah/Subkon PM yang hanya berisi satu kategori ditampilkan sebagai satu baris. */
export function singleLevelCategory(categories, lv1) {
  const group = categories.filter((item) => budgetGroupName(item) === lv1);
  return group.length === 1 && isServiceType(group[0].jenis_item) ? group[0] : null;
}

/** Level yang sedang tampil penuh: 1, 2, atau 3. Nol jika kelompoknya dibuka sendiri-sendiri. */
export function shownBudgetLevel(groups) {
  const lv1 = groups.filter((group) => group.level === 1), lv2 = groups.filter((group) => group.level === 2);
  if (!lv1.length) return 0;
  if (lv1.every((group) => !group.open)) return 1;
  if (!lv1.every((group) => group.open)) return 0;
  return lv2.every((group) => group.open) ? 3 : lv2.every((group) => !group.open) ? 2 : 0;
}

/** Satu baris tabel. Kelompok dibuka atau ditutup, kategori membuka rinciannya. */
export function budgetRowHtml({ level, name, items, note = '', categoryId = '', groupKey = '', open = false }) {
  const sum = total(items);
  // Kategori yang minus tetap terlihat walaupun kelompoknya sedang tertutup.
  const over = groupKey && !open ? items.filter((item) => total([item]).sisa < 0).length : 0;
  const action = categoryId ? `data-budget-detail="${esc(categoryId)}" title="Lihat transaksi dan rincian"` : `data-budget-toggle="${esc(groupKey)}"`;
  return `<tr class="budget-row budget-row-lv${level}" ${action}>
    <td><button type="button" class="budget-row-name"${categoryId ? '' : ` aria-expanded="${open}"`}>${esc(name)}</button>${note ? `<small>${esc(note)}</small>` : ''}${over ? `<small class="budget-negative">${over.toLocaleString('id-ID')} melebihi budget</small>` : ''}</td>
    <td>${tableAmount(sum.budget)}</td><td>${tableAmount(sum.aktual)}</td><td>${tableAmount(sum.komitmen)}</td>
    <td class="budget-left${sum.sisa < 0 ? ' budget-negative' : ''}">${tableAmount(sum.sisa)}</td></tr>`;
}

/** Baris total tabel. Saat mencari, yang dijumlahkan hanya kategori yang cocok. */
export function budgetTotalRow(items, searching = false) {
  const sum = total(items);
  return `<tr class="budget-row-total"><td><strong>${searching ? 'Total hasil pencarian' : 'Total'}</strong> <small>${items.length.toLocaleString('id-ID')} kategori</small></td>
    <td>${moneyBudgeting(sum.budget)}</td><td>${moneyBudgeting(sum.aktual)}</td><td>${moneyBudgeting(sum.komitmen)}</td>
    <td class="${sum.sisa < 0 ? 'budget-negative' : ''}"><strong>${moneyBudgeting(sum.sisa)}</strong></td></tr>`;
}

export function renderBudgeting(state) {
  const role = state.profile?.is_admin ? 'admin' : state.activeRole;
  const canPropose = role === 'admin' || role === 'pemohon';
  return `
    ${pageHead({
      eyebrow: 'Anggaran proyek · Tahap 4', title: 'Budgeting',
      sub: 'Sisa = Budget − Aktual − Komitmen.',
      actions: `<button class="button secondary" id="budgetRefresh" type="button">Muat ulang</button>
        ${canPropose ? `<button class="button secondary" id="budgetReviseOpen" type="button">Ajukan revisi</button>
        <button class="button primary" id="budgetImportOpen" type="button">Import budget dari Excel</button>` : ''}`
    })}
    <p class="budget-import-locked" id="budgetImportLocked" hidden></p>
    <section id="budgetSummary" class="stat-grid">
      <div><span>Total Budget</span><strong>Memuat...</strong></div>
      <div><span>Aktual</span><strong>—</strong></div>
      <div><span>Komitmen</span><strong>—</strong></div>
      <div><span>Sisa Anggaran</span><strong>—</strong></div>
    </section>
    <dialog id="budgetDetailDialog" class="detail-dialog">
      <div class="detail-shell">
        <header class="detail-head">
          <div><div class="eyebrow">Rincian anggaran</div><h2 id="budgetDetailTitle">Detail kategori</h2><p id="budgetDetailSubtitle"></p></div>
          <button type="button" class="button secondary" id="budgetDetailClose">Tutup</button>
        </header>
        <div id="budgetDetailContent" class="detail-body">Pilih kategori untuk melihat detail.</div>
      </div>
    </dialog>
    <dialog id="budgetOrderDetailDialog" class="detail-dialog order-detail-dialog">
      <div class="detail-shell">
        <div class="detail-head">
          <div><div class="eyebrow">Detail transaksi</div><h2 id="budgetOrderDetailTitle">Pemesanan</h2></div>
          <button type="button" class="button secondary" id="budgetOrderDetailClose">Tutup</button>
        </div>
        <div class="order-detail-workspace">
          <div id="budgetOrderDetailContent" class="order-detail-content-pane">Pilih transaksi untuk melihat detail.</div>
          <aside id="budgetProofPreviewPanel" class="order-proof-preview-panel" hidden>
            <div class="order-proof-preview-head">
              <div class="order-proof-preview-drag-handle"><strong id="budgetProofPreviewTitle">Preview bukti</strong></div>
              <div class="order-proof-preview-tools">
                <button type="button" class="button secondary" id="budgetProofZoomOut" aria-label="Perkecil">−</button>
                <button type="button" class="button secondary" id="budgetProofZoomReset">100%</button>
                <button type="button" class="button secondary" id="budgetProofZoomIn" aria-label="Perbesar">+</button>
                <button type="button" class="button secondary" id="budgetProofPreviewClose">Tutup preview</button>
              </div>
            </div>
            <div id="budgetProofPreviewBody" class="order-proof-preview-body"><span class="pr-muted">Pilih bukti untuk melihat preview.</span></div>
          </aside>
        </div>
      </div>
    </dialog>
    <section class="box budget-revisions" id="budgetRevisions" hidden></section>
    <section class="box budget-panel">
      <div class="panel-head">
        <div><h2>Rincian Anggaran</h2><p class="project-form-help">Angka dalam rupiah. Klik kategori untuk melihat transaksinya.</p></div>
        <div class="panel-filters">
          <div class="project-field budget-levels" role="group" aria-label="Buka tabel sampai level">
            <span>Buka sampai</span>
            <div class="segmented" id="budgetLevels">
              <button type="button" data-budget-level="1" aria-pressed="false" title="Hanya kelompok besar, misalnya Material">LV1</button>
              <button type="button" data-budget-level="2" aria-pressed="false" title="Sampai subkelompok, misalnya Besi Beton">LV2</button>
              <button type="button" data-budget-level="3" aria-pressed="false" title="Sampai kategori, misalnya Wiremesh">LV3</button>
            </div>
          </div>
          <label class="project-field panel-search"><span>Cari kategori</span><input id="budgetSearch" type="search" placeholder="Cari nama kategori..."></label>
        </div>
      </div>
      <div id="budgetState" class="project-empty">Memuat data anggaran...</div>
      <div id="budgetTree" class="budget-tree" hidden></div>
    </section>
  `;
}

export function bindBudgeting(state) {
  const root = document.getElementById('moduleRoot');
  if (!root || !state.activeProjectId) return;
  const projectId = state.activeProjectId;
  const role = state.profile?.is_admin ? 'admin' : state.activeRole;
  const project = (state.profile?.proyek || []).find((p) => p.id === projectId);
  const pendingCategoryId = state.pendingBudgetCategoryId || null;
  state.pendingBudgetCategoryId = null;
  const $ = (id) => document.getElementById(id);
  const stateEl = $('budgetState');
  const treeEl = $('budgetTree');
  const summary = $('budgetSummary');
  const detailDialog = $('budgetDetailDialog');
  const detailContent = $('budgetDetailContent');
  const orderDialog = $('budgetOrderDetailDialog');
  const orderContent = $('budgetOrderDetailContent');
  let currentOrderProofs = [];
  let categories = [], loaded = false, hasDraft = false;
  const groupOpen = new Map(), searchOpen = new Map();
  let groups = [];

  function render() {
    const query = ($('budgetSearch')?.value || '').trim().toLocaleLowerCase('id');
    const filtered = categories.filter((item) =>
      [budgetGroupName(item), item.kelompok, item.subkelompok, item.nama, item.kode_akun, singleLevelLabel(item.jenis_item)]
        .some((value) => String(value || '').toLocaleLowerCase('id').includes(query))
    );
    const overall = total(categories);
    summary.innerHTML = [
      ['Total Budget', overall.budget],
      ['Aktual', overall.aktual],
      ['Komitmen', overall.komitmen],
      ['Sisa Anggaran', overall.sisa]
    ].map(([label, value]) => `<div><span>${label}</span><strong>${moneyBudgeting(value)}</strong></div>`).join('');

    if (!filtered.length) {
      treeEl.hidden = true;
      stateEl.hidden = false;
      stateEl.textContent = categories.length
        ? 'Tidak ada kategori yang cocok dengan pencarian.'
        : 'Proyek ini belum punya budget.' + (hasDraft ? ' Draft budgetnya menunggu persetujuan.' : role === 'admin' || role === 'pemohon' ? ' Klik Import budget dari Excel untuk mengisinya.' : ' Minta Pemohon atau Admin mengisinya.');
      return;
    }

    const lv1Map = new Map();
    for (const item of filtered) {
      const lv1 = budgetGroupName(item);
      const lv2 = item.subkelompok || 'Tanpa subkelompok';
      if (!lv1Map.has(lv1)) lv1Map.set(lv1, new Map());
      const lv2Map = lv1Map.get(lv1);
      if (!lv2Map.has(lv2)) lv2Map.set(lv2, []);
      lv2Map.get(lv2).push(item);
    }

    // Hasil pencarian selalu terbuka; di luar itu subkelompok tertutup dulu supaya tabelnya ringkas.
    const isOpen = (key, fallback) => (query ? searchOpen : groupOpen).get(key) ?? (query ? true : fallback);
    groups = [];
    const tableRows = [...lv1Map.entries()].map(([lv1, lv2Map]) => {
      const lv1Items = [...lv2Map.values()].flat();
      const single = singleLevelCategory(categories, lv1);
      if (single) return budgetRowHtml({ level: 1, name: singleLevelLabel(single.jenis_item), items: lv1Items, categoryId: single.id });
      const lv1Open = isOpen(lv1, true);
      groups.push({ key: lv1, level: 1, open: lv1Open });
      const lv2Rows = [...lv2Map.entries()].map(([lv2, items]) => {
        const key = lv1 + '¦' + lv2, lv2Open = isOpen(key, false);
        groups.push({ key, level: 2, open: lv2Open });
        return budgetRowHtml({ level: 2, name: lv2, items, note: `${items.length.toLocaleString('id-ID')} kategori`, groupKey: key, open: lv2Open })
          + (lv2Open ? items.map((item) => budgetRowHtml({ level: 3, name: item.nama || 'Kategori tanpa nama', items: [item], note: item.kode_akun ? 'Kode: ' + item.kode_akun : '', categoryId: item.id })).join('') : '');
      }).join('');
      return budgetRowHtml({ level: 1, name: lv1, items: lv1Items, groupKey: lv1, open: lv1Open }) + (lv1Open ? lv2Rows : '');
    }).join('');

    treeEl.innerHTML = `
      <div class="table-wrap budget-table-wrap">
        <table class="data-table project-table budget-table budget-hierarchy-table">
          <thead><tr><th>Kategori anggaran</th><th>Budget</th><th>Aktual</th><th>Komitmen</th><th>Sisa</th></tr></thead>
          <tbody>${tableRows}</tbody>
          <tfoot>${budgetTotalRow(filtered, Boolean(query))}</tfoot>
        </table>
      </div>`;

    const shown = shownBudgetLevel(groups);
    $('budgetLevels')?.querySelectorAll('button').forEach((button) => button.setAttribute('aria-pressed', String(Number(button.dataset.budgetLevel) === shown)));
    stateEl.hidden = true;
    treeEl.hidden = false;
  }

  const refresh = async (silent = false) => {
    if (!silent) {
      stateEl.hidden = false;
      stateEl.textContent = 'Memuat data anggaran...';
      treeEl.hidden = true;
    }
    try {
      categories = await state.bridge.callRpc(RBC_RPC.DAFTAR_BUDGET, { p_proyek_id: projectId }) || [];
      loaded = true;
      render();
    } catch (error) {
      if (!silent) {
        stateEl.hidden = false;
        stateEl.textContent = error?.message || 'Data anggaran gagal dimuat.';
        treeEl.hidden = true;
        showNotice(error?.message || 'Data anggaran gagal dimuat.');
      }
    }
  };
  const revisions = bindBudgetRevisions(state, {
    projectId, role, getCategories: () => categories, onChanged: () => refreshAll(true)
  });
  const showImportLock = () => {
    hasDraft = revisions.hasImportDraft();
    if (loaded && !categories.length) render();
    const button = $('budgetImportOpen'), revise = $('budgetReviseOpen');
    if (!button) return;
    button.disabled = revisions.hasPending();
    if (revise) revise.disabled = hasDraft;
    $('budgetImportLocked').hidden = !button.disabled;
    $('budgetImportLocked').textContent = hasDraft
      ? 'Draft budget masih menunggu keputusan. Import dan revisi lain bisa dilakukan setelah draft itu diputuskan atau dibatalkan.'
      : 'Import bisa dilakukan setelah usulan revisi yang menunggu di bawah diputuskan atau dibatalkan.';
  };
  const refreshAll = (silent = false) => Promise.all([refresh(silent), revisions.refresh().then(showImportLock)]);
  state.refreshActiveModule = () => refreshAll(true);
  $('budgetRefresh')?.addEventListener('click', () => refreshAll());
  $('budgetImportOpen')?.addEventListener('click', () => {
    openBudgetImport(state, {
      projectId, projectLabel: [project?.kode, project?.nama].filter(Boolean).join(' — '), role, categories, onDone: () => refreshAll(true)
    });
  });
  const isSearching = () => Boolean($('budgetSearch')?.value.trim());
  const openToLevel = (level) => {
    groups.forEach((group) => (isSearching() ? searchOpen : groupOpen).set(group.key, group.level < level));
    render();
  };
  $('budgetSearch')?.addEventListener('input', () => { searchOpen.clear(); render(); });
  $('budgetLevels')?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-budget-level]');
    if (button) openToLevel(Number(button.dataset.budgetLevel));
  });
  let activeCategoryId = null;
  async function openCategoryDetail(categoryId) {
    activeCategoryId = categoryId;
    detailDialog.showModal();
    $('budgetDetailTitle').textContent = 'Memuat detail kategori...';
    $('budgetDetailSubtitle').textContent = '';
    detailContent.innerHTML = '<p class="pr-muted">Mengambil item RAB, komitmen Pemesanan, dan realisasi Aktual...</p>';
    try {
      const data = await state.bridge.callRpc(RBC_RPC.DETAIL_BUDGET_KATEGORI, { p_kategori_id: categoryId });
      const category = data?.kategori || {};
      $('budgetDetailTitle').textContent = category.nama || 'Detail kategori';
      $('budgetDetailSubtitle').textContent = [budgetGroupName(category), category.subkelompok, category.kode_akun ? 'Kode: ' + category.kode_akun : ''].filter(Boolean).join(' · ');
      detailContent.innerHTML = budgetDetailHtml(data);
    } catch (error) {
      detailContent.innerHTML = `<p class="budget-detail-error">${esc(error?.message || 'Detail kategori gagal dimuat.')}</p>`;
    }
  }

  async function openOrderDetail(orderId) {
    orderDialog.showModal();
    $('budgetOrderDetailTitle').textContent = 'Memuat detail transaksi...';
    orderContent.innerHTML = '<p class="pr-muted">Mengambil rincian item, pembayaran, dan bukti transaksi...</p>';
    try {
      const [data, changes] = await Promise.all([
        state.bridge.callRpc(RBC_RPC.DETAIL_PEMESANAN, { p_pemesanan_id: orderId }),
        state.bridge.callRpc(RBC_RPC.DAFTAR_PERUBAHAN_HARGA, { p_pemesanan_id: orderId })
      ]);
      const items = data?.items || [];
      const payments = data?.pembayaran || [];
      const proofs = data?.bukti || [];
      const status = { open: 'Open', need_review: 'Need Review', closed: 'Closed' }[data?.status] || data?.status || '-';
      const dateTime = value => value ? new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : '-';
      $('budgetOrderDetailTitle').textContent = data?.nomor_pengajuan || 'Detail Pemesanan';
      const changesByItem = new Map();
      (changes || []).forEach(change => {
        if (!changesByItem.has(change.pemesanan_item_id)) changesByItem.set(change.pemesanan_item_id, []);
        changesByItem.get(change.pemesanan_item_id).push(change);
      });
      const priceChanges = items.flatMap(item => (changesByItem.get(item.id) || []).map(change => ({ ...change, nama_item: item.nama_item })));
      orderContent.innerHTML = `
        <div class="order-detail-meta">
          <span class="tag ${data?.status === 'closed' ? 'closed' : data?.status === 'need_review' ? 'review' : 'wait'}">${esc(status)}</span>
          <span>${esc(data?.kode_proyek || '')} — ${esc(data?.nama_proyek || '')}</span>
          <span>Pemohon: ${esc(data?.nama_pemohon || data?.email_pemohon || '-')}</span>
          <span>Tanggal: ${esc(dateTime(data?.dibuat_pada || data?.tanggal))}</span>
        </div>
        ${data?.alasan_kembali ? `<p class="order-return-note"><strong>Catatan pengembalian:</strong> ${esc(data.alasan_kembali)}</p>` : ''}
        <h3>Rincian item</h3><p class="section-help">Angka dalam rupiah.</p>
        <div class="table-wrap">
          <table class="data-table order-items-table">
            <thead><tr><th>Item</th><th>Jumlah</th><th class="num">Harga pengajuan</th><th class="num">Harga aktual</th><th class="num">Selisih</th><th class="num">Subtotal aktual</th></tr></thead>
            <tbody>${items.map(item => {
              const difference = Number(item.harga_aktual || 0) - Number(item.harga_pengajuan || 0);
              return `<tr><td><strong>${esc(item.nama_item || '-')}</strong><small>${esc(item.kategori_nama || '')}</small></td>
                <td class="order-items-qty">${esc(item.qty)} ${esc(item.satuan || '')}</td>
                <td class="num">${tableAmount(item.harga_pengajuan)}</td><td class="num">${tableAmount(item.harga_aktual)}</td>
                <td class="num ${difference > 0 ? 'order-delta-up' : difference < 0 ? 'order-delta-down' : ''}">${tableAmount(difference, true)}</td>
                <td class="num"><strong>${tableAmount(item.subtotal)}</strong></td></tr>`;
            }).join('')}</tbody>
          </table>
        </div>
        ${priceChanges.length ? `<details class="order-price-history" open><summary>Riwayat perubahan harga (${priceChanges.length})</summary><div>${priceChanges.map(change => `<p><strong>${esc(change.nama_item || change.nama_item_pemesanan || 'Item')}</strong> · ${esc(change.status || '-')} · ${moneyBudgeting(change.subtotal_lama)} → ${moneyBudgeting(change.subtotal_baru)} · ${esc(change.alasan || '')} · ${esc(dateTime(change.diputuskan_pada || change.dibuat_pada))}</p>`).join('')}</div></details>` : ''}
        <div class="stat-grid"><div><span>Total transaksi</span><strong>${moneyBudgeting(data?.total)}</strong></div><div><span>Total dibayar</span><strong>${moneyBudgeting(data?.total_dibayar)}</strong></div><div><span>Sisa tagihan</span><strong>${moneyBudgeting(Math.max(0, Number(data?.total || 0) - Number(data?.total_dibayar || 0)))}</strong></div></div>
        <h3>Riwayat pembayaran</h3>
        ${payments.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Waktu</th><th>Keterangan</th><th class="num">Nominal</th><th>Status</th></tr></thead><tbody>${payments.map(payment => `<tr><td class="order-payment-time">${esc(dateTime(payment.dibuat_pada))}</td><td><strong>${esc(payment.catatan || 'Tanpa catatan')}</strong><small>${esc(payment.dibuat_oleh || '')}</small>${payment.dibatalkan && payment.alasan_batal ? `<small class="order-payment-cancel-reason">${esc(payment.alasan_batal)}</small>` : ''}</td><td class="num"><strong>${tableAmount(payment.jumlah)}</strong></td><td>${payment.dibatalkan ? '<span class="tag rejected">Dibatalkan</span>' : '<span class="tag closed">Tercatat</span>'}</td></tr>`).join('')}</tbody></table></div>` : '<p class="pr-muted">Belum ada transaksi pembayaran.</p>'}
        <h3>Bukti pembayaran <span class="pr-muted">(${proofs.length} file)</span></h3>
        ${proofs.length ? `<div class="budget-proof-gallery">${proofs.map((proof, index) => `<button type="button" class="budget-proof-card" data-proof-index="${index}" aria-label="Buka ${esc(proof.nama_file || 'bukti pembayaran')}"><span class="budget-proof-thumb">${String(proof.mime_type || '').startsWith('image/') ? 'Memuat gambar...' : (proof.mime_type === 'application/pdf' ? 'PDF' : 'FILE')}</span><strong>${esc(({ dana_masuk: 'Bukti dana masuk', transfer_vendor: 'Bukti transfer vendor', kuitansi: 'Kuitansi' })[proof.jenis_bukti] || proof.jenis_bukti || 'Bukti')}</strong><small>${esc(proof.nama_file || 'File bukti')}</small></button>`).join('')}</div>` : '<p class="pr-muted">Belum ada bukti pembayaran.</p>'}
        <p class="pr-muted">Popup ini merupakan tampilan detail baca-saja. Perubahan dan pencatatan transaksi tetap dilakukan melalui halaman Pemesanan.</p>
      `;
      // Hydrate bukti dengan thumbnail dari private Storage; URL hanya berlaku sementara.
      currentOrderProofs = proofs;
      const proofCards = Array.from(orderContent.querySelectorAll('.budget-proof-card'));
      await Promise.all(proofs.map(async (proof, index) => {
        const card = proofCards[index];
        if (!card || !proof.storage_path) return;
        try {
          const url = await state.bridge.createSignedStorageUrl(proof.storage_path, 300);
          card.dataset.signedUrl = url;
          const thumb = card.querySelector('.budget-proof-thumb');
          if (String(proof.mime_type || '').startsWith('image/')) {
            const image = document.createElement('img');
            image.src = url;
            image.alt = proof.nama_file || 'Bukti pembayaran';
            thumb.replaceChildren(image);
          } else {
            thumb.textContent = proof.mime_type === 'application/pdf' ? 'PDF · Klik untuk buka' : 'File · Klik untuk buka';
          }
        } catch {
          card.querySelector('.budget-proof-thumb').textContent = 'Preview gagal dimuat';
          card.disabled = true;
        }
      }));
    } catch (error) {
      orderContent.innerHTML = `<p class="budget-detail-error">${esc(error?.message || 'Detail transaksi gagal dimuat.')}</p>`;
    }
  }

  detailContent.addEventListener('click', (event) => {
    const order = event.target.closest('[data-open-order-id]');
    if (order) openOrderDetail(order.dataset.openOrderId);
  });

  const proofPreviewPanel = $('budgetProofPreviewPanel');
  const proofPreviewBody = $('budgetProofPreviewBody');
  const proofPreviewTitle = $('budgetProofPreviewTitle');
  let proofPreviewZoom = 1;
  let proofDragState = null;

  proofPreviewBody.addEventListener('pointerdown', event => {
    if (event.pointerType !== 'mouse' || proofPreviewZoom <= 1 || !event.target.closest('img.order-proof-preview-media')) return;
    proofDragState = { x: event.clientX, y: event.clientY, left: proofPreviewBody.scrollLeft, top: proofPreviewBody.scrollTop };
    proofPreviewBody.classList.add('is-dragging');
    proofPreviewBody.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  proofPreviewBody.addEventListener('pointermove', event => {
    if (!proofDragState) return;
    proofPreviewBody.scrollLeft = proofDragState.left - (event.clientX - proofDragState.x);
    proofPreviewBody.scrollTop = proofDragState.top - (event.clientY - proofDragState.y);
  });
  const stopProofDrag = () => { proofDragState = null; proofPreviewBody.classList.remove('is-dragging'); };
  proofPreviewBody.addEventListener('pointerup', stopProofDrag);
  proofPreviewBody.addEventListener('pointercancel', stopProofDrag);

  function applyProofPreviewZoom() {
    const image = proofPreviewBody.querySelector('img.order-proof-preview-media');
    const reset = $('budgetProofZoomReset');
    if (image) {
      image.style.width = (proofPreviewZoom * 100) + '%';
      image.style.maxWidth = proofPreviewZoom === 1 ? '100%' : 'none';
      image.style.maxHeight = proofPreviewZoom === 1 ? '100%' : 'none';
      image.style.height = 'auto';
      image.style.cursor = proofPreviewZoom > 1 ? 'grab' : 'default';
    }
    reset.textContent = Math.round(proofPreviewZoom * 100) + '%';
    $('budgetProofZoomOut').disabled = !image || proofPreviewZoom <= 1;
    $('budgetProofZoomIn').disabled = !image || proofPreviewZoom >= 3;
    reset.disabled = !image || proofPreviewZoom === 1;
  }

  async function openBudgetProofPreview(card) {
    const proof = currentOrderProofs[Number(card.dataset.proofIndex)];
    if (!proof?.storage_path) return;
    proofPreviewPanel.hidden = false;
    orderDialog.classList.add('has-proof-preview');
    proofPreviewTitle.textContent = proof.nama_file || 'Bukti pembayaran';
    proofPreviewZoom = 1;
    proofPreviewBody.textContent = 'Memuat preview...';
    applyProofPreviewZoom();
    try {
      const url = await state.bridge.createSignedStorageUrl(proof.storage_path, 300);
      const mime = String(proof.mime_type || '');
      if (mime.startsWith('image/')) {
        const image = document.createElement('img');
        image.className = 'order-proof-preview-media';
        image.src = url;
        image.alt = proof.nama_file || 'Bukti pembayaran';
        proofPreviewBody.replaceChildren(image);
        applyProofPreviewZoom();
      } else if (mime === 'application/pdf') {
        const frame = document.createElement('iframe');
        frame.className = 'order-proof-preview-media order-proof-preview-pdf';
        frame.src = url;
        frame.title = proof.nama_file || 'Dokumen bukti';
        proofPreviewBody.replaceChildren(frame);
      } else {
        proofPreviewBody.textContent = 'Format file ini belum mendukung preview.';
      }
    } catch (error) {
      proofPreviewBody.textContent = error?.message || 'File bukti tidak dapat dimuat.';
    }
  }

  orderContent.addEventListener('click', event => {
    const card = event.target.closest('.budget-proof-card');
    if (card) openBudgetProofPreview(card);
  });
  $('budgetProofZoomOut')?.addEventListener('click', () => {
    proofPreviewZoom = Math.max(1, Number((proofPreviewZoom - 0.25).toFixed(2)));
    applyProofPreviewZoom();
  });
  $('budgetProofZoomIn')?.addEventListener('click', () => {
    proofPreviewZoom = Math.min(3, Number((proofPreviewZoom + 0.25).toFixed(2)));
    applyProofPreviewZoom();
  });
  $('budgetProofZoomReset')?.addEventListener('click', () => { proofPreviewZoom = 1; applyProofPreviewZoom(); });
  $('budgetProofPreviewClose')?.addEventListener('click', () => {
    proofPreviewPanel.hidden = true;
    orderDialog.classList.remove('has-proof-preview');
    proofPreviewBody.replaceChildren();
    proofPreviewZoom = 1;
    stopProofDrag();
    applyProofPreviewZoom();
  });

  $('budgetOrderDetailClose')?.addEventListener('click', () => orderDialog.close());
  orderDialog?.addEventListener('click', event => { if (event.target === orderDialog) orderDialog.close(); });
  $('budgetDetailClose')?.addEventListener('click', () => detailDialog.close());
  detailDialog?.addEventListener('click', event => { if (event.target === detailDialog) detailDialog.close(); });
  treeEl.addEventListener('click', (event) => {
    const detailButton = event.target.closest('[data-budget-detail]');
    if (detailButton) {
      openCategoryDetail(detailButton.dataset.budgetDetail);
      return;
    }
    const toggle = event.target.closest('[data-budget-toggle]');
    if (!toggle) return;
    const key = toggle.dataset.budgetToggle, focused = toggle.contains(document.activeElement);
    (isSearching() ? searchOpen : groupOpen).set(key, toggle.querySelector('button').getAttribute('aria-expanded') !== 'true');
    render();
    // Tabel digambar ulang, jadi fokus keyboard dikembalikan ke baris yang sama.
    if (focused) [...treeEl.querySelectorAll('[data-budget-toggle]')].find((row) => row.dataset.budgetToggle === key)?.querySelector('button').focus();
  });
  refreshAll().then(() => {
    if (pendingCategoryId) openCategoryDetail(pendingCategoryId);
  });
}
