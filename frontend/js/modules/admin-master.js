import { esc } from '../shared.js';

/**
 * Modul Admin & Master Data (menggantikan fitur admin di `WebApp.gs` & `Audit.gs`).
 */
export function renderAdminMaster(state) {
  return `
    <div class="eyebrow">Pengaturan &amp; Master Data · Admin</div>
    <h1>Akun, Akses Proyek &amp; Master <span class="tag">Khusus Admin</span></h1>
    <p class="sub">Kelola peran, hak akses proyek, impor master/produk Mekari, dan log audit proyek.</p>
    <div class="box">
      <strong>Peran aktif:</strong> ${esc(state.role)}
      <ul class="list">
        <li>Kelola akun &amp; akses proyek (<code>rbcost_uji_akun</code>, <code>simpan_akun</code>, <code>hapus_akun</code>).</li>
        <li>Impor katalog/produk &amp; master Mekari (<code>import_katalog</code>, <code>master_impor</code>, <code>simpan_master_impor</code>).</li>
        <li>Riwayat audit proyek &amp; rincian transaksi (<code>audit_proyek</code>, <code>rincian_transaksi</code>).</li>
      </ul>
    </div>
  `;
}
