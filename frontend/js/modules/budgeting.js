import { esc, formatRupiah, showNotice } from '../shared.js';
import { RBC_RPC } from '../api/rbcost-rpc.js';
import { isServiceType, singleLevelLabel } from './pengajuan.js';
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

function amountCells(values) {
  return `
    <span>${moneyBudgeting(values.budget)}</span>
    <span>${moneyBudgeting(values.aktual)}</span>
    <span>${moneyBudgeting(values.komitmen)}</span>
    <strong class="${values.sisa < 0 ? 'budget-negative' : ''}">${moneyBudgeting(values.sisa)}</strong>
  `;
}

/** Baris total tabel. Saat mencari, yang dijumlahkan hanya kategori yang cocok. */
export function budgetTotalRow(items, searching = false) {
  const sum = total(items);
  return `<tr class="budget-row-total"><td><strong>${searching ? 'Total hasil pencarian' : 'Total'}</strong> <small>${items.length.toLocaleString('id-ID')} kategori</small></td>
    <td>${moneyBudgeting(sum.budget)}</td><td>${moneyBudgeting(sum.aktual)}</td><td>${moneyBudgeting(sum.komitmen)}</td>
    <td class="${sum.sisa < 0 ? 'budget-negative' : ''}"><strong>${moneyBudgeting(sum.sisa)}</strong></td></tr>`;
}

export function renderBudgeting(state) {
  const project = (state.profile?.proyek || []).find((p) => p.id === state.activeProjectId);
  const role = state.profile?.is_admin ? 'admin' : state.activeRole;
  return `
    <div class="eyebrow">Anggaran proyek · Tahap 4</div>
    <h1>Budgeting <span class="tag">Monitoring Anggaran</span></h1>
    <p class="sub">Seluruh kategori ditampilkan dalam satu tabel. Baris LV1 dan LV2 menunjukkan total anggaran dari kategori di bawahnya.</p>
    <div class="budget-toolbar">
      <div><strong>${esc(project?.kode || '')} — ${esc(project?.nama || '')}</strong><span class="pr-muted">Peran aktif: ${esc(role || '-')}</span></div>
      <div class="budget-panel-actions">
        ${role === 'admin' || role === 'pemohon' ? '<button class="button" id="budgetImportOpen" type="button">Import budget dari Excel</button>' : ''}
        ${role === 'admin' || role === 'pemohon' ? '<button class="button secondary" id="budgetReviseOpen" type="button">Ajukan revisi</button>' : ''}
        <button class="button secondary" id="budgetRefresh" type="button">Muat ulang</button>
      </div>
    </div>
    <p class="budget-import-locked" id="budgetImportLocked" hidden></p>
    <section id="budgetSummary" class="budget-summary">
      <div class="budget-stat"><span>Total Budget</span><strong>Memuat...</strong></div>
      <div class="budget-stat"><span>Aktual</span><strong>—</strong></div>
      <div class="budget-stat"><span>Komitmen</span><strong>—</strong></div>
      <div class="budget-stat"><span>Sisa Anggaran</span><strong>—</strong></div>
    </section>
    <dialog id="budgetDetailDialog" class="budget-detail-dialog">
      <div class="budget-detail-shell">
        <header class="budget-detail-head">
          <div><div class="eyebrow">Rincian anggaran</div><h2 id="budgetDetailTitle">Detail kategori</h2><p id="budgetDetailSubtitle"></p></div>
          <button type="button" class="button secondary" id="budgetDetailClose">Tutup</button>
        </header>
        <div id="budgetDetailContent" class="budget-detail-content">Pilih kategori untuk melihat detail.</div>
      </div>
    </dialog>
    <dialog id="budgetOrderDetailDialog" class="order-detail-dialog">
      <div class="order-detail-shell">
        <div class="order-detail-header">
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
      <div class="budget-panel-head">
        <div><h2>Rincian Anggaran</h2><p class="project-form-help">Indentasi dan tanda panah menunjukkan hubungan parent–subkategori.</p></div>
        <div class="budget-panel-actions">
          <button class="button secondary" id="budgetExpandAll" type="button">Expand all</button>
          <button class="button secondary" id="budgetCollapseAll" type="button">Collapse all</button>
        </div>
        <label class="project-field budget-search"><span>Cari kategori</span><input id="budgetSearch" type="search" placeholder="Cari LV1, LV2, atau LV3..."></label>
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
  render.collapsedLv1 = new Set();
  render.collapsedLv2 = new Set();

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
    ].map(([label, value]) => `<div class="budget-stat"><span>${label}</span><strong>${moneyBudgeting(value)}</strong></div>`).join('');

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

    const collapsedLv1 = render.collapsedLv1 || new Set();
    const collapsedLv2 = render.collapsedLv2 || new Set();
    let lv1Index = 0;
    const tableRows = [...lv1Map.entries()].map(([lv1, lv2Map]) => {
      const currentLv1 = lv1Index++;
      const lv1Items = [...lv2Map.values()].flat();
      const lv1Total = total(lv1Items);
      const single = singleLevelCategory(categories, lv1);
      if (single) {
        return `<tr class="budget-row-lv1">
          <td><button class="budget-lv3-open budget-single-open" type="button" data-budget-detail="${esc(single.id)}" title="Lihat rincian transaksi">${esc(singleLevelLabel(single.jenis_item))}</button><span class="budget-level-tag">LV1</span></td>
          <td>${moneyBudgeting(lv1Total.budget)}</td><td>${moneyBudgeting(lv1Total.aktual)}</td><td>${moneyBudgeting(lv1Total.komitmen)}</td>
          <td class="${lv1Total.sisa < 0 ? 'budget-negative' : ''}"><strong>${moneyBudgeting(lv1Total.sisa)}</strong></td>
        </tr>`;
      }
      const lv1Closed = collapsedLv1.has(String(currentLv1));
      const lv1Row = `<tr class="budget-row-lv1">
        <td><button class="budget-toggle" type="button" data-budget-toggle="lv1" data-budget-key="${currentLv1}" aria-expanded="${!lv1Closed}" aria-label="${lv1Closed ? 'Buka' : 'Tutup'} ${esc(lv1)}"><span aria-hidden="true">${lv1Closed ? '▸' : '▾'}</span></button><strong>${esc(lv1)}</strong><span class="budget-level-tag">LV1</span></td>
        <td>${moneyBudgeting(lv1Total.budget)}</td><td>${moneyBudgeting(lv1Total.aktual)}</td><td>${moneyBudgeting(lv1Total.komitmen)}</td>
        <td class="${lv1Total.sisa < 0 ? 'budget-negative' : ''}"><strong>${moneyBudgeting(lv1Total.sisa)}</strong></td>
      </tr>`;
      let lv2Index = 0;
      const lv2Rows = [...lv2Map.entries()].map(([lv2, items]) => {
        const currentLv2 = lv2Index++;
        const lv2Key = `${currentLv1}:${currentLv2}`;
        const lv2Closed = collapsedLv2.has(lv2Key);
        const lv2Total = total(items);
        const parentRow = `<tr class="budget-row-lv2" data-budget-parent-lv1="${currentLv1}" ${lv1Closed ? 'hidden' : ''}>
          <td><span class="budget-tree-branch" aria-hidden="true">↳</span><button class="budget-toggle budget-toggle-lv2" type="button" data-budget-toggle="lv2" data-budget-key="${lv2Key}" aria-expanded="${!lv2Closed}" aria-label="${lv2Closed ? 'Buka' : 'Tutup'} ${esc(lv2)}"><span aria-hidden="true">${lv2Closed ? '▸' : '▾'}</span></button><strong>${esc(lv2)}</strong><span class="budget-level-tag">LV2</span></td>
          <td>${moneyBudgeting(lv2Total.budget)}</td><td>${moneyBudgeting(lv2Total.aktual)}</td><td>${moneyBudgeting(lv2Total.komitmen)}</td>
          <td class="${lv2Total.sisa < 0 ? 'budget-negative' : ''}"><strong>${moneyBudgeting(lv2Total.sisa)}</strong></td>
        </tr>`;
        const leafRows = items.map((item) => {
          const values = {
            budget: amount(item, 'nilai_budget'),
            aktual: amount(item, 'nilai_aktual'),
            komitmen: amount(item, 'nilai_komitmen'),
            sisa: item.sisa == null
              ? amount(item, 'nilai_budget') - amount(item, 'nilai_aktual') - amount(item, 'nilai_komitmen')
              : amount(item, 'sisa')
          };
          return `<tr class="budget-row-lv3" data-budget-parent-lv1="${currentLv1}" data-budget-parent-lv2="${lv2Key}" ${lv1Closed || lv2Closed ? 'hidden' : ''}>
            <td><span class="budget-tree-branch" aria-hidden="true">↳</span><button class="budget-lv3-open" type="button" data-budget-detail="${esc(item.id)}" title="Lihat rincian item dan transaksi">${esc(item.nama || 'Kategori tanpa nama')}</button><span class="budget-level-tag">LV3</span>${item.kode_akun ? `<small>Kode: ${esc(item.kode_akun)}</small>` : ''}</td>
            <td>${moneyBudgeting(values.budget)}</td><td>${moneyBudgeting(values.aktual)}</td><td>${moneyBudgeting(values.komitmen)}</td>
            <td class="${values.sisa < 0 ? 'budget-negative' : ''}"><strong>${moneyBudgeting(values.sisa)}</strong></td>
          </tr>`;
        }).join('');
        return parentRow + leafRows;
      }).join('');
      return lv1Row + lv2Rows;
    }).join('');

    treeEl.innerHTML = `
      <div class="budget-table-wrap">
        <table class="project-table budget-table budget-hierarchy-table">
          <thead><tr><th>Kategori anggaran</th><th>Budget</th><th>Aktual</th><th>Komitmen</th><th>Sisa</th></tr></thead>
          <tbody>${tableRows}</tbody>
          <tfoot>${budgetTotalRow(filtered, Boolean(query))}</tfoot>
        </table>
      </div>`;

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
  $('budgetSearch')?.addEventListener('input', render);
  $('budgetExpandAll')?.addEventListener('click', () => {
    render.collapsedLv1.clear();
    render.collapsedLv2.clear();
    render();
  });
  $('budgetCollapseAll')?.addEventListener('click', () => {
    treeEl.querySelectorAll('[data-budget-toggle="lv1"]').forEach((button) => {
      render.collapsedLv1.add(button.dataset.budgetKey);
    });
    treeEl.querySelectorAll('[data-budget-toggle="lv2"]').forEach((button) => {
      render.collapsedLv2.add(button.dataset.budgetKey);
    });
    render();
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
      const rabItems = data?.rab_items || [];
      // Komitmen Pemesanan yang dihapus sudah dilepas dari kategori, jadi tidak dihitung lagi.
      const transactions = (data?.transaksi || []).map(item => item.dihapus_pada ? { ...item, nilai_komitmen: 0 } : item);
      $('budgetDetailTitle').textContent = category.nama || 'Detail kategori';
      $('budgetDetailSubtitle').textContent = [budgetGroupName(category), category.subkelompok, category.kode_akun ? 'Kode: ' + category.kode_akun : ''].filter(Boolean).join(' · ');
      const rabTotal = rabItems.reduce((sum, item) => sum + Number(item.nilai_total || 0), 0);
      const transactionTotal = transactions.reduce((sum, item) => sum + Number(item.nilai_total || 0), 0);
      const transactionActual = transactions.reduce((sum, item) => sum + Number(item.nilai_aktual || 0), 0);
      const transactionCommitment = transactions.reduce((sum, item) => sum + Number(item.nilai_komitmen || 0), 0);
      const date = value => value ? new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium' }).format(new Date(value)) : '-';
      const statusLabel = value => ({ open: 'Open', need_review: 'Need Review', closed: 'Closed' }[value] || value || '-');
      const statusClass = value => ({ open: 'wait', need_review: 'review', closed: 'closed' }[value] || '');
      detailContent.innerHTML = `
        <section class="budget-detail-summary">
          <div><span>Budget kategori</span><strong>${moneyBudgeting(category.nilai_budget)}</strong></div>
          <div><span>Aktual kategori</span><strong>${moneyBudgeting(category.nilai_aktual)}</strong></div>
          <div><span>Komitmen kategori</span><strong>${moneyBudgeting(category.nilai_komitmen)}</strong></div>
          <div><span>Sisa kategori</span><strong>${moneyBudgeting(category.sisa)}</strong></div>
        </section>
        <section class="budget-detail-section">
          <div class="budget-detail-section-head"><div><h3>Item RAB</h3><p>Rincian penyusun budget awal kategori ini.</p></div><strong>${moneyBudgeting(rabTotal)}</strong></div>
          ${rabItems.length ? `<div class="budget-detail-table-wrap"><table class="budget-detail-table"><thead><tr><th>Nama item</th><th>Volume</th><th>Satuan</th><th>Nilai RAB</th></tr></thead><tbody>${rabItems.map(item => `<tr><td>${esc(item.nama_item)}${item.kelompok ? `<small>${esc(item.kelompok)}</small>` : ''}</td><td>${Number(item.qty || 0).toLocaleString('id-ID')}</td><td>${esc(item.satuan || '-')}</td><td>${moneyBudgeting(item.nilai_total)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="budget-detail-empty">Belum ada rincian item RAB yang tercatat untuk kategori ini.</p>'}
        </section>
        <section class="budget-detail-section">
          <div class="budget-detail-section-head"><div><h3>Asal transaksi & pengeluaran</h3><p>Setiap baris berasal dari item Pemesanan yang terhubung ke LV3 ini.</p></div><strong>${moneyBudgeting(transactionTotal)}</strong></div>
          <div class="budget-detail-mini-totals"><span>Aktual tercatat <strong>${moneyBudgeting(transactionActual)}</strong></span><span>Komitmen tersisa <strong>${moneyBudgeting(transactionCommitment)}</strong></span></div>
          ${transactions.length ? `<div class="budget-detail-transactions">${transactions.map(item => `
            <article class="budget-detail-transaction budget-detail-transaction-clickable" data-open-order-id="${esc(item.pemesanan_id)}" tabindex="0" role="button" aria-label="Buka detail Pemesanan ${esc(item.nomor_pengajuan || "")}">
              <div class="budget-detail-transaction-head">
                <div><strong>${esc(item.nama_item || 'Item tanpa nama')}</strong><small>${esc(item.nomor_pengajuan || 'Pengajuan')} · ${esc(item.nama_pemohon || 'Pemohon tidak diketahui')} · ${date(item.tanggal)}</small></div>
                <span class="tag ${statusClass(item.status_pemesanan)}">${esc(statusLabel(item.status_pemesanan))}</span>
              </div>
              ${item.dihapus_pada ? `<p class="budget-detail-deleted-warning">Pemesanan dihapus pada ${date(item.dihapus_pada)}. Alasan: ${esc(item.alasan_hapus || '-')}.</p>` : ''}
              <div class="budget-detail-transaction-meta"><span>Qty: ${Number(item.qty || 0).toLocaleString('id-ID')} ${esc(item.satuan || '')}</span><span>Harga aktual: ${moneyBudgeting(item.harga_aktual)}</span><span>Total item: <strong>${moneyBudgeting(item.nilai_total)}</strong></span></div>
              <div class="budget-detail-transaction-values"><span>Aktual <strong>${moneyBudgeting(item.nilai_aktual)}</strong></span><span>Komitmen <strong>${moneyBudgeting(item.nilai_komitmen)}</strong></span>${Number(item.nilai_dilepas) > 0 ? `<span>Kembali ke sisa budget <strong>${moneyBudgeting(item.nilai_dilepas)}</strong></span>` : ''}</div>
              ${Number(item.perubahan_harga_menunggu || 0) ? `<p class="budget-detail-note">${item.perubahan_harga_menunggu} perubahan harga menunggu persetujuan.</p>` : ''}
              ${(item.penerimaan || []).length ? `<details class="budget-detail-receipts"><summary>Riwayat QC / penerimaan (${item.penerimaan.length})</summary><div>${item.penerimaan.map(receipt => `<p><span class="tag ${receipt.status === 'disetujui' ? 'closed' : receipt.status === 'menunggu_review' ? 'wait' : 'rejected'}">${esc(receipt.status)}</span> ${Number(receipt.qty_diterima || 0).toLocaleString('id-ID')} ${esc(item.satuan || '')} · ${moneyBudgeting(receipt.nilai)} · ${date(receipt.dibuat_pada)}${receipt.catatan ? ' · ' + esc(receipt.catatan) : ''}${receipt.alasan_kembali ? ' · Alasan: ' + esc(receipt.alasan_kembali) : ''}</p>`).join('')}</div></details>` : ''}
            </article>`).join('')}</div>` : '<p class="budget-detail-empty">Belum ada transaksi Pemesanan yang terhubung ke kategori ini.</p>'}
        </section>
        <p class="budget-detail-footnote">Catatan: Material menjadi Aktual setelah penerimaan QC disetujui; Upah, Subkon PM, dan Subkon Purlog menjadi Aktual saat Pemesanan Closed. Komitmen adalah nilai Pemesanan yang belum menjadi Aktual. Pembayaran vendor tidak disamakan dengan realisasi biaya.</p>
      `;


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
        <h3>Rincian item</h3>
        <div class="order-detail-table-wrap">
          <table class="order-items-table">
            <thead><tr><th>Item</th><th>Qty</th><th>Harga Pengajuan</th><th>Harga Aktual</th><th>Selisih</th><th>Subtotal Aktual</th></tr></thead>
            <tbody>${items.map(item => {
              const difference = Number(item.harga_aktual || 0) - Number(item.harga_pengajuan || 0);
              return `<tr><td><strong>${esc(item.nama_item || '-')}</strong><small>${esc(item.kategori_nama || '')}</small></td>
                <td class="order-items-qty">${esc(item.qty)} ${esc(item.satuan || '')}</td>
                <td>${moneyBudgeting(item.harga_pengajuan)}</td><td><strong>${moneyBudgeting(item.harga_aktual)}</strong></td>
                <td class="${difference > 0 ? 'order-delta-up' : difference < 0 ? 'order-delta-down' : ''}">${difference > 0 ? '+' : ''}${moneyBudgeting(difference)}</td>
                <td class="order-item-subtotal">${moneyBudgeting(item.subtotal)}</td></tr>`;
            }).join('')}</tbody>
          </table>
        </div>
        ${priceChanges.length ? `<details class="order-price-history" open><summary>Riwayat perubahan harga (${priceChanges.length})</summary><div>${priceChanges.map(change => `<p><strong>${esc(change.nama_item || change.nama_item_pemesanan || 'Item')}</strong> · ${esc(change.status || '-')} · ${moneyBudgeting(change.subtotal_lama)} → ${moneyBudgeting(change.subtotal_baru)} · ${esc(change.alasan || '')} · ${esc(dateTime(change.diputuskan_pada || change.dibuat_pada))}</p>`).join('')}</div></details>` : ''}
        <div class="order-detail-totals"><div><span>Total transaksi</span><strong>${moneyBudgeting(data?.total)}</strong></div><div><span>Total dibayar</span><strong>${moneyBudgeting(data?.total_dibayar)}</strong></div><div><span>Sisa tagihan</span><strong>${moneyBudgeting(Math.max(0, Number(data?.total || 0) - Number(data?.total_dibayar || 0)))}</strong></div></div>
        <h3>Riwayat pembayaran</h3>
        ${payments.length ? `<div class="order-payment-history-wrap"><table class="order-payment-history"><thead><tr><th>Waktu</th><th>Keterangan</th><th>Nominal</th><th>Status</th></tr></thead><tbody>${payments.map(payment => `<tr><td class="order-payment-time">${esc(dateTime(payment.dibuat_pada))}</td><td><strong>${esc(payment.catatan || 'Tanpa catatan')}</strong><small>${esc(payment.dibuat_oleh || '')}</small>${payment.dibatalkan && payment.alasan_batal ? `<small class="order-payment-cancel-reason">${esc(payment.alasan_batal)}</small>` : ''}</td><td class="order-payment-amount">${moneyBudgeting(payment.jumlah)}</td><td>${payment.dibatalkan ? '<span class="tag rejected">Dibatalkan</span>' : '<span class="tag closed">Tercatat</span>'}</td></tr>`).join('')}</tbody></table></div>` : '<p class="pr-muted">Belum ada transaksi pembayaran.</p>'}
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
    const card = event.target.closest('[data-open-order-id]');
    if (!card || event.target.closest('details, summary, button, a')) return;
    openOrderDetail(card.dataset.openOrderId);
  });
  detailContent.addEventListener('keydown', (event) => {
    const card = event.target.closest('[data-open-order-id]');
    if (!card || (event.key !== 'Enter' && event.key !== ' ')) return;
    event.preventDefault();
    openOrderDetail(card.dataset.openOrderId);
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
    const level = toggle.dataset.budgetToggle;
    const key = toggle.dataset.budgetKey;
    const set = level === 'lv1' ? render.collapsedLv1 : render.collapsedLv2;
    if (set.has(key)) set.delete(key);
    else set.add(key);
    render();
  });
  refreshAll().then(() => {
    if (pendingCategoryId) openCategoryDetail(pendingCategoryId);
  });
}
