import { esc } from '../shared.js';

/**
 * Merender kerangka modul Pemesanan (Tahap 2).
 * Referensi desain: pratinjau-pemesanan-terbaru.html
 */
export function renderPemesanan(state) {
  return `
    <div class="eyebrow">Setelah pengajuan disetujui · Tahap 2</div>
    <h1>Pemesanan <span class="tag wait">Uji lokal · 2 blocker sebelum deploy</span></h1>
    <p class="sub">Alur Open → Need Review → Closed dengan pembayaran bertahap dan 3 bukti transaksi.</p>
    <div class="box">
      <strong>Peran aktif:</strong> ${esc(state.role)}
      <ul class="list">
        <li>Edit harga satuan transaksi saat <b>Open</b> (wajib alasan, tidak boleh di bawah nilai terbayar).</li>
        <li>Pembayaran bertahap ke vendor + 3 bukti wajib (Bukti dana masuk, Bukti transfer vendor, Kuitansi).</li>
        <li>Otomatis ke <b>Need Review</b> saat lunas &amp; 3 bukti lengkap; Approver bisa tutup atau kembalikan untuk koreksi.</li>
        <li><b>Blocker:</b> sambungkan transisi Komitmen → Aktual saat tutup pesanan dan perbaiki pengecualian QC.</li>
      </ul>
    </div>
  `;
}
