/**
 * Helper bersama untuk seluruh modul frontend RBCost.
 */

export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[ch]));
}

export function formatRupiah(amount) {
  return 'Rp ' + Math.round(Number(amount) || 0).toLocaleString('id-ID');
}

export function formatTanggalID(isoDate) {
  if (!isoDate) return '-';
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC'
  }).format(new Date(`${isoDate}T00:00:00Z`));
}

export function showNotice(text) {
  const el = document.getElementById('notice');
  if (!el) return;
  el.textContent = text;
  el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), 4000);
}
