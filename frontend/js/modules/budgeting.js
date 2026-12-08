import { esc } from '../shared.js';

/**
 * Merender kerangka modul Budgeting (Tahap 4).
 * Referensi desain: RBCost-Pratinjau-Persetujuan-Budget.html & RapImport.gs
 */
export function renderBudgeting(state) {
  return `
    <div class="eyebrow">Anggaran proyek · Tahap 4</div>
    <h1>Budgeting <span class="tag wait">Pratinjau disetujui · menunggu wiring</span></h1>
    <p class="sub">Impor RAP, monitoring hierarki, transfer antar kategori, revisi total budget, dan reset aman.</p>
    <div class="box">
      <strong>Peran aktif:</strong> ${esc(state.role)}
      <ul class="list">
        <li>Hierarki akordeon <b>Kelompok → Subkelompok → Kategori</b> (Upah &amp; Subkon PM satu baris).</li>
        <li>Rumus saldo: <code>Sisa = Budget − Aktual − Komitmen</code>.</li>
        <li>Transfer seimbang langsung berlaku (maksimal sebesar Sisa sumber); revisi total menunggu persetujuan approver.</li>
        <li>Reset budget langsung jika belum ada transaksi, atau ajukan izin approver bila sudah ada transaksi.</li>
      </ul>
    </div>
  `;
}
