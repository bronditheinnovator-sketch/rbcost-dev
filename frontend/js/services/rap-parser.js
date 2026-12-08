/**
 * Kerangka port parser RAP Excel dari `AppScript Version/RapParser.gs`.
 * Mempertahankan sinonim kolom dan pola kategori agar perilaku impor RAP tetap sama.
 */

export const RAP_CATEGORY_RE = /^[A-Z]{1,2}\.\s/;
export const RAP_DEFAULT_TABS = ['Material (Rencana)', 'Upah+SubkonPM (Rencana)'];

export const RAP_HEADER_SYNONYMS = {
  nama: ['bahan baku', 'uraian pekerjaan', 'uraian', 'nama barang', 'nama bahan', 'nama pos', 'deskripsi', 'material', 'item'],
  qty: ['qty', 'kuantitas', 'volume', 'koefisien', 'koef', 'vol'],
  satuan: ['satuan base', 'satuan', 'sat', 'unit'],
  harsat: ['harsat', 'harga satuan', 'hrg satuan', 'harga sat', 'harga'],
  subtotal: ['subtotal', 'sub total', 'jumlah harga', 'total harga', 'jumlah', 'total'],
  kode: ['kode akun', 'kode', 'akun']
};

export function findRapColumnIndex(headerRow = [], synonyms = []) {
  for (const keyword of synonyms) {
    const idx = headerRow.findIndex((cell) =>
      String(cell ?? '').toLowerCase().includes(keyword)
    );
    if (idx !== -1) return idx;
  }
  return -1;
}
