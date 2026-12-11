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
    <p class="sub">Pantau anggaran bertingkat dari LV1 hingga LV3. Nilai pada LV1 dan LV2 merupakan akumulasi dari kategori LV3.</p>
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
        <div><h2>Rincian Anggaran</h2><p class="project-form-help">LV1: Kelompok · LV2: Subkelompok · LV3: Kategori anggaran.</p></div>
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

    treeEl.innerHTML = [...lv1Map.entries()].map(([lv1, lv2Map]) => {
      const lv1Items = [...lv2Map.values()].flat();
      const lv1Total = total(lv1Items);
      const lv2Html = [...lv2Map.entries()].map(([lv2, items]) => {
        const lv2Total = total(items);
        const rows = items.map((item) => {
          const values = {
            budget: amount(item, 'nilai_budget'),
            aktual: amount(item, 'nilai_aktual'),
            komitmen: amount(item, 'nilai_komitmen'),
            sisa: item.sisa == null
              ? amount(item, 'nilai_budget') - amount(item, 'nilai_aktual') - amount(item, 'nilai_komitmen')
              : amount(item, 'sisa')
          };
          return `<tr>
            <td><strong>${esc(item.nama || 'Kategori tanpa nama')}</strong>${item.kode_akun ? `<small>Kode: ${esc(item.kode_akun)}</small>` : ''}</td>
            <td>${money(values.budget)}</td><td>${money(values.aktual)}</td><td>${money(values.komitmen)}</td>
            <td class="${values.sisa < 0 ? 'budget-negative' : ''}"><strong>${money(values.sisa)}</strong></td>
          </tr>`;
        }).join('');
        return `
          <details class="budget-lv2" ${query ? 'open' : ''}>
            <summary>
              <span class="budget-node-title"><small>LV2</small><strong>${esc(lv2)}</strong><em>${items.length} kategori LV3</em></span>
              <span class="budget-node-values">${amountCells(lv2Total)}</span>
            </summary>
            <div class="budget-leaf-table-wrap">
              <table class="project-table budget-table">
                <thead><tr><th>LV3 · Kategori</th><th>Budget</th><th>Aktual</th><th>Komitmen</th><th>Sisa</th></tr></thead>
                <tbody>${rows}</tbody>
              </table>
            </div>
          </details>`;
      }).join('');
      return `
        <details class="budget-lv1" open>
          <summary>
            <span class="budget-node-title"><small>LV1</small><strong>${esc(lv1)}</strong><em>${lv2Map.size} subkelompok</em></span>
            <span class="budget-node-values">${amountCells(lv1Total)}</span>
          </summary>
          <div class="budget-lv2-list">${lv2Html}</div>
        </details>`;
    }).join('');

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
  refresh();
}
