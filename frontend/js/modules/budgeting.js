import { esc, formatRupiah, showNotice } from '../shared.js';
import { RBC_RPC } from '../api/rbcost-rpc.js';

const money = (value) => formatRupiah(Number(value) || 0);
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

function amountCells(values) {
  return `
    <span>${money(values.budget)}</span>
    <span>${money(values.aktual)}</span>
    <span>${money(values.komitmen)}</span>
    <strong class="${values.sisa < 0 ? 'budget-negative' : ''}">${money(values.sisa)}</strong>
  `;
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
      <button class="button secondary" id="budgetRefresh" type="button">Muat ulang</button>
    </div>
    <section id="budgetSummary" class="budget-summary">
      <div class="budget-stat"><span>Total Budget</span><strong>Memuat...</strong></div>
      <div class="budget-stat"><span>Aktual</span><strong>—</strong></div>
      <div class="budget-stat"><span>Komitmen</span><strong>—</strong></div>
      <div class="budget-stat"><span>Sisa Anggaran</span><strong>—</strong></div>
    </section>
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
  const $ = (id) => document.getElementById(id);
  const stateEl = $('budgetState');
  const treeEl = $('budgetTree');
  const summary = $('budgetSummary');
  let categories = [];
  render.collapsedLv1 = new Set();
  render.collapsedLv2 = new Set();

  function render() {
    const query = ($('budgetSearch')?.value || '').trim().toLocaleLowerCase('id');
    const filtered = categories.filter((item) =>
      [item.kelompok, item.subkelompok, item.nama, item.kode_akun]
        .some((value) => String(value || '').toLocaleLowerCase('id').includes(query))
    );
    const overall = total(categories);
    summary.innerHTML = [
      ['Total Budget', overall.budget],
      ['Aktual', overall.aktual],
      ['Komitmen', overall.komitmen],
      ['Sisa Anggaran', overall.sisa]
    ].map(([label, value]) => `<div class="budget-stat"><span>${label}</span><strong>${money(value)}</strong></div>`).join('');

    if (!filtered.length) {
      treeEl.hidden = true;
      stateEl.hidden = false;
      stateEl.textContent = categories.length
        ? 'Tidak ada kategori yang cocok dengan pencarian.'
        : 'Belum ada kategori anggaran untuk proyek ini.';
      return;
    }

    const lv1Map = new Map();
    for (const item of filtered) {
      const lv1 = item.kelompok || 'Belum dikelompokkan';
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
      const lv1Closed = collapsedLv1.has(String(currentLv1));
      const lv1Row = `<tr class="budget-row-lv1">
        <td><button class="budget-toggle" type="button" data-budget-toggle="lv1" data-budget-key="${currentLv1}" aria-expanded="${!lv1Closed}" aria-label="${lv1Closed ? 'Buka' : 'Tutup'} ${esc(lv1)}"><span aria-hidden="true">${lv1Closed ? '▸' : '▾'}</span></button><strong>${esc(lv1)}</strong><span class="budget-level-tag">LV1</span></td>
        <td>${money(lv1Total.budget)}</td><td>${money(lv1Total.aktual)}</td><td>${money(lv1Total.komitmen)}</td>
        <td class="${lv1Total.sisa < 0 ? 'budget-negative' : ''}"><strong>${money(lv1Total.sisa)}</strong></td>
      </tr>`;
      let lv2Index = 0;
      const lv2Rows = [...lv2Map.entries()].map(([lv2, items]) => {
        const currentLv2 = lv2Index++;
        const lv2Key = `${currentLv1}:${currentLv2}`;
        const lv2Closed = collapsedLv2.has(lv2Key);
        const lv2Total = total(items);
        const parentRow = `<tr class="budget-row-lv2" data-budget-parent-lv1="${currentLv1}" ${lv1Closed ? 'hidden' : ''}>
          <td><span class="budget-tree-branch" aria-hidden="true">↳</span><button class="budget-toggle budget-toggle-lv2" type="button" data-budget-toggle="lv2" data-budget-key="${lv2Key}" aria-expanded="${!lv2Closed}" aria-label="${lv2Closed ? 'Buka' : 'Tutup'} ${esc(lv2)}"><span aria-hidden="true">${lv2Closed ? '▸' : '▾'}</span></button><strong>${esc(lv2)}</strong><span class="budget-level-tag">LV2</span></td>
          <td>${money(lv2Total.budget)}</td><td>${money(lv2Total.aktual)}</td><td>${money(lv2Total.komitmen)}</td>
          <td class="${lv2Total.sisa < 0 ? 'budget-negative' : ''}"><strong>${money(lv2Total.sisa)}</strong></td>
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
            <td><span class="budget-tree-branch" aria-hidden="true">↳</span><span class="budget-lv3-name">${esc(item.nama || 'Kategori tanpa nama')}</span><span class="budget-level-tag">LV3</span>${item.kode_akun ? `<small>Kode: ${esc(item.kode_akun)}</small>` : ''}</td>
            <td>${money(values.budget)}</td><td>${money(values.aktual)}</td><td>${money(values.komitmen)}</td>
            <td class="${values.sisa < 0 ? 'budget-negative' : ''}"><strong>${money(values.sisa)}</strong></td>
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
  state.refreshActiveModule = () => refresh(true);
  $('budgetRefresh')?.addEventListener('click', () => refresh());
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
  treeEl.addEventListener('click', (event) => {
    const toggle = event.target.closest('[data-budget-toggle]');
    if (!toggle) return;
    const level = toggle.dataset.budgetToggle;
    const key = toggle.dataset.budgetKey;
    const set = level === 'lv1' ? render.collapsedLv1 : render.collapsedLv2;
    if (set.has(key)) set.delete(key);
    else set.add(key);
    render();
  });
  refresh();
}
