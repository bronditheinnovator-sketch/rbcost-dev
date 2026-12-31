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
