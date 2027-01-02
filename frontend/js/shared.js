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

/**
 * Rapikan ketikan uang menjadi kelompok 3 digit, tanpa sen: "5000000" menjadi "5.000.000".
 * Koma yang diketik dibiarkan di ujung dan angka setelahnya diabaikan, supaya "5000,50"
 * tidak berubah menjadi 500.050.
 */
export function formatMoneyText(text, pasted = false) {
  let value = String(text ?? '').trim();
  if (pasted) {
    if (/^\D*\d{1,3}(,\d{3})+(\.\d+)?$/.test(value)) value = value.replace(/\.\d+$/, '').replace(/,/g, '');
    else value = value.replace(/[.,]\d{1,2}$/, '');
  }
  const comma = value.indexOf(',');
  const digits = (comma < 0 ? value : value.slice(0, comma)).replace(/\D/g, '').replace(/^0+(?=\d)/, '').slice(0, 15);
  return digits.replace(/\B(?=(\d{3})+$)/g, '.') + (comma >= 0 && digits ? ',' : '');
}

/** Nilai angka dari kolom uang. NaN jika kosong. */
export function parseMoney(text) {
  const digits = formatMoneyText(text).replace(/\D/g, '');
  return digits ? Number(digits) : NaN;
}

/** Isi kolom uang dari kode. Sen dibulatkan. */
export function setMoney(input, amount) {
  const value = Math.round(Number(amount));
  input.value = amount === '' || amount == null || !Number.isFinite(value) ? '' : formatMoneyText(String(value));
}

/** Pakai nilai asli yang punya sen jika yang diketik adalah pembulatannya, misalnya saat melunasi. */
export function exactAmount(typed, ...originals) {
  const match = originals.map(Number).find((value) => Number.isFinite(value) && Math.round(value) === typed);
  return match === undefined ? typed : Math.round(match * 100) / 100;
}

/** "Rp 1680000.00" dari server menjadi "Rp 1.680.000". */
export function readableAmounts(message) {
  return String(message ?? '').replace(/Rp ?(\d+(?:\.\d{1,2})?)(?!\.?\d)/g, (_, amount) => formatRupiah(amount));
}

/** Format otomatis untuk semua input bertanda data-money, termasuk yang dibuat belakangan. */
export function bindMoneyInputs(root = document) {
  const moneyInput = (event) => (event.target.matches?.('input[data-money]') ? event.target : null);
  root.addEventListener('input', (event) => {
    const input = moneyInput(event);
    if (!input) return;
    const caret = input.selectionStart ?? input.value.length;
    const after = input.value.slice(caret).replace(/[^\d,]/g, '').length;
    const text = formatMoneyText(input.value, event.inputType === 'insertFromPaste');
    if (text === input.value) return;
    input.value = text;
    let position = text.length;
    for (let left = after; left > 0 && position > 0; position--) if (/[\d,]/.test(text[position - 1])) left--;
    input.setSelectionRange?.(position, position);
  }, true);
  // Hapus tepat di titik pemisah: lompati titiknya supaya angka di sebelahnya yang terhapus.
  root.addEventListener('keydown', (event) => {
    const input = moneyInput(event);
    if (!input || input.selectionStart !== input.selectionEnd) return;
    const at = input.selectionStart;
    if (event.key === 'Backspace' && input.value[at - 1] === '.') input.setSelectionRange(at - 1, at - 1);
    if (event.key === 'Delete' && input.value[at] === '.') input.setSelectionRange(at + 1, at + 1);
  }, true);
  root.addEventListener('focusout', (event) => {
    const input = moneyInput(event);
    if (input?.value.endsWith(',')) input.value = input.value.slice(0, -1);
  }, true);
}

/** Angka di tabel tanpa "Rp" berulang; nol cukup tanda hubung supaya yang terisi lebih mudah dicari. */
export function tableAmount(value, signed = false) {
  const rounded = Math.round(Number(value) || 0);
  if (!rounded) return '<span class="amount-zero">–</span>';
  return `${rounded < 0 ? '−' : signed ? '+' : ''}${Math.abs(rounded).toLocaleString('id-ID')}`;
}

/** Kepala halaman yang sama untuk semua tab: judul di kiri, tombol di kanan. */
export function pageHead({ eyebrow, title, sub, actions = '' }) {
  return `<header class="page-head"><div><div class="eyebrow">${esc(eyebrow)}</div><h1>${esc(title)}</h1><p class="sub">${esc(sub)}</p></div>${actions ? `<div class="page-actions">${actions}</div>` : ''}</header>`;
}

const ROLE_LABELS = { pemohon: 'Pemohon', approver: 'Approver', qc: 'QC', admin: 'Admin' };
export const roleLabel = (role) => ROLE_LABELS[role] || role || '-';

export function formatTanggalID(isoDate) {
  if (!isoDate) return '-';
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC'
  }).format(new Date(`${isoDate}T00:00:00Z`));
}

let noticeTimer = null;

/** Pesan singkat. Memakai popover supaya tetap terlihat di atas dialog yang sedang terbuka. */
export function showNotice(text) {
  const el = document.getElementById('notice');
  if (!el) return;
  clearTimeout(noticeTimer);
  const popover = typeof el.showPopover === 'function';
  if (popover) {
    el.popover = 'manual';
    // Ditutup dulu agar pindah ke lapisan paling atas.
    if (el.matches(':popover-open')) el.hidePopover();
  }
  el.textContent = text;
  el.classList.add('show');
  if (popover) el.showPopover();
  noticeTimer = setTimeout(() => {
    el.classList.remove('show');
    if (popover && el.matches(':popover-open')) el.hidePopover();
  }, Math.min(12000, Math.max(4000, String(text).length * 70)));
}

/** True jika ada isian di dialog terbuka yang akan hilang bila dialognya digambar ulang. */
export function hasUnsavedDialogInput(root = document) {
  return [...root.querySelectorAll('dialog[open] input, dialog[open] textarea, dialog[open] select')].some((field) => {
    if (field.type === 'file') return field.files?.length > 0;
    if (field.type === 'checkbox' || field.type === 'radio') return field.checked !== field.defaultChecked;
    if (field.tagName === 'SELECT') return field.selectedIndex > 0 && !field.options[field.selectedIndex].defaultSelected;
    return field.value !== field.defaultValue;
  });
}
