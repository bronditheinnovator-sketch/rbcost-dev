import { esc } from '../shared.js';

/**
 * Merender kerangka modul Pengajuan (Tahap 1).
 * Referensi desain: pratinjau-pengajuan-rbcost.html
 */
export function renderPengajuan(state) {
  return `
    <div class="eyebrow">Pembelian proyek · Tahap 1</div>
    <h1>Pengajuan <span class="tag">Sudah di-deploy di test app</span></h1>
    <p class="sub">Halaman daftar penuh untuk semua status (Menunggu, Disetujui, Dibatalkan) sesuai pratinjau.</p>
    <div class="box">
      <strong>Peran aktif:</strong> ${esc(state.role)}
      <ul class="list">
        <li>Filter pencarian teks, status, proyek, dan tanggal.</li>
        <li>Dukungan barang (jumlah + satuan) serta jasa <b>Upah / Subkon PM</b> dengan keterangan wajib 3–300 karakter.</li>
        <li>Pengecekan kondisi budget terbaru saat pengajuan dan persetujuan (<code>public.rbcost_uji_daftar_pr</code>, <code>aksi_pr</code>, <code>setujui_terkini</code>).</li>
      </ul>
    </div>
  `;
}
