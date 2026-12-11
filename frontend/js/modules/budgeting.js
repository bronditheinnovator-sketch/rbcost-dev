import { esc, formatRupiah, showNotice } from '../shared.js';
import { RBC_RPC } from '../api/rbcost-rpc.js';

const money = (value) => formatRupiah(Number(value) || 0);

export function renderBudgeting(state) {
  const project = (state.profile?.proyek || []).find((p) => p.id === state.activeProjectId);
  const role = state.profile?.is_admin ? 'admin' : state.activeRole;
  return `
    <div class="eyebrow">Anggaran proyek · Tahap 4</div>
    <h1>Budgeting <span class="tag">Monitoring Anggaran</span></h1>
    <p class="sub">Pantau budget awal, nilai yang sudah menjadi komitmen, realisasi aktual, dan sisa anggaran setiap kategori.</p>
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
        <div><h2>Rincian Anggaran</h2><p class="project-form-help">Dikelompokkan berdasarkan Kelompok → Subkelompok → Kategori.</p></div>
        <label class="project-field budget-search"><span>Cari kategori</span><input id="budgetSearch" type="search" placeholder="Nama kelompok atau kategori..."></label>
      </div>
      <div id="budgetState" class="project-empty">Memuat data anggaran...</div>
      <div id="budgetTableWrap" class="project-table-wrap" hidden></div>
    </section>
  `;
}

export function bindBudgeting(state) {
  const root = document.getElementById('moduleRoot');
  if (!root || !state.activeProjectId) return;
  const projectId = state.activeProjectId;
  const $ = (id) => document.getElementById(id);
  const stateEl = $('budgetState');
  const tableWrap = $('budgetTableWrap');
  const summary = $('budgetSummary');
  let categories = [];

  function render() {
    const query = ($('budgetSearch')?.value || '').trim().toLowerCase();
    const filtered = categories.filter((item) =>
      [item.kelompok, item.subkelompok, item.nama, item.kode_akun].join(' ').toLowerCase().includes(query)
    );
    const totals = categories.reduce((acc, item) => {
      acc.budget += Number(item.nilai_budget) || 0;
      acc.aktual += Number(item.nilai_aktual) || 0;
      acc.komitmen += Number(item.nilai_komitmen) || 0;
      acc.sisa += Number(item.sisa) || 0;
      return acc;
    }, { budget: 0, aktual: 0, komitmen: 0, sisa: 0 });
    summary.innerHTML = [
      ['Total Budget', totals.budget],
      ['Aktual', totals.aktual],
      ['Komitmen', totals.komitmen],
      ['Sisa Anggaran', totals.sisa]
    ].map(([label, value]) => `<div class="budget-stat"><span>${label}</span><strong>${money(value)}</strong></div>`).join('');

    if (!filtered.length) {
      tableWrap.hidden = true;
      stateEl.hidden = false;
      stateEl.textContent = categories.length ? 'Tidak ada kategori yang cocok dengan pencarian.' : 'Belum ada kategori anggaran untuk proyek ini.';
      return;
    }
    stateEl.hidden = true;
    tableWrap.hidden = false;
    tableWrap.innerHTML = `
      <table class="project-table budget-table">
        <thead><tr><th>Kelompok / Kategori</th><th>Budget</th><th>Aktual</th><th>Komitmen</th><th>Sisa</th></tr></thead>
        <tbody>${filtered.map((item) => {
          const sisa = Number(item.sisa) || 0;
          return `<tr>
            <td><strong>${esc(item.nama)}</strong><span class="budget-category-meta">${esc(item.kelompok)}${item.subkelompok ? ' · ' + esc(item.subkelompok) : ''}${item.kode_akun ? ' · ' + esc(item.kode_akun) : ''}</span></td>
            <td>${money(item.nilai_budget)}</td><td>${money(item.nilai_aktual)}</td><td>${money(item.nilai_komitmen)}</td>
            <td class="${sisa < 0 ? 'budget-negative' : ''}"><strong>${money(sisa)}</strong></td>
          </tr>`;
        }).join('')}</tbody>
      </table>`;
  }

  const refresh = async (silent = false) => {
    if (!silent) {
      stateEl.hidden = false;
      stateEl.textContent = 'Memuat data anggaran...';
      tableWrap.hidden = true;
    }
    try {
      categories = await state.bridge.callRpc(RBC_RPC.DAFTAR_BUDGET, { p_proyek_id: projectId }) || [];
      render();
    } catch (error) {
      if (!silent) {
        stateEl.hidden = false;
        stateEl.textContent = error?.message || 'Data anggaran gagal dimuat.';
        tableWrap.hidden = true;
        showNotice(error?.message || 'Data anggaran gagal dimuat.');
      }
    }
  };
  state.refreshActiveModule = () => refresh(true);
  $('budgetRefresh')?.addEventListener('click', () => refresh());
  $('budgetSearch')?.addEventListener('input', render);
  refresh();
}
