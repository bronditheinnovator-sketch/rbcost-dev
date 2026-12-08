import { esc } from '../shared.js';

/**
 * Modul Kalkulator estimasi belanja (diangkat dari `WebApp.gs` / `Index.html` #btn-calc).
 */
export function renderKalkulator(state) {
  return `
    <div class="eyebrow">Alat bantu · Referensi Apps Script</div>
    <h1>Kalkulator Estimasi Belanja <span class="tag">Siap disambungkan ke Katalog</span></h1>
    <p class="sub">Simulasi cepat estimasi biaya barang/jasa sebelum membuat pengajuan baru.</p>
    <div class="box">
      <strong>Peran aktif:</strong> ${esc(state.role)}
      <ul class="list">
        <li>Mengambil daftar produk &amp; harga referensi dari <code>rbcost_uji_katalog</code>.</li>
        <li>Menghitung total estimasi sebelum masuk keranjang Pengajuan.</li>
      </ul>
    </div>
  `;
}
