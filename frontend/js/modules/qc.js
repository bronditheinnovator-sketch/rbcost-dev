import { esc } from '../shared.js';

/**
 * Merender kerangka modul QC / Penerimaan Barang (Tahap 3).
 * Referensi desain: RBCost-Pratinjau-QC.html
 */
export function renderQc(state) {
  return `
    <div class="eyebrow">Setelah pemesanan ditutup · Tahap 3</div>
    <h1>QC / Penerimaan Barang <span class="tag wait">Pratinjau disetujui · menunggu wiring</span></h1>
    <p class="sub">Pencatatan kedatangan barang bertahap per item beserta foto dan review approver.</p>
    <div class="box">
      <strong>Peran aktif:</strong> ${esc(state.role)}
      <ul class="list">
        <li>Hanya mengecualikan <b>Upah</b> dan <b>Subkon PM</b>; subkon lain tetap wajib melewati QC.</li>
        <li>QC mencatat jumlah diterima (hingga 4 desimal), foto barang, dan catatan → status Menunggu review.</li>
        <li>Approver memeriksa jumlah (tidak melebihi pesanan) &amp; foto sebelum menyetujui atau mengembalikan ke QC.</li>
        <li>Nilai barang baru berpindah dari Komitmen ke Aktual setelah penerimaan disetujui.</li>
      </ul>
    </div>
  `;
}
