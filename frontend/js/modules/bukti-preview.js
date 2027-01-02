import { esc } from '../shared.js';

/** Panel bukti di sisi kanan dialog detail. Dipakai Pemesanan dan QC. */
export function proofPanelHtml() {
  return `
    <aside class="order-proof-preview-panel" aria-label="Preview bukti" hidden>
      <div class="order-proof-preview-head">
        <strong data-proof-title>Preview bukti</strong>
        <div class="order-proof-preview-tools">
          <button type="button" class="button secondary" data-proof-tool="out" aria-label="Perkecil" title="Perkecil">−</button>
          <button type="button" class="button secondary" data-proof-tool="reset" title="Kembali ke 100%">100%</button>
          <button type="button" class="button secondary" data-proof-tool="in" aria-label="Perbesar" title="Perbesar">+</button>
          <button type="button" class="button secondary" data-proof-tool="close">Tutup preview</button>
        </div>
      </div>
      <div class="order-proof-preview-body" aria-live="polite"></div>
    </aside>`;
}

/**
 * Menghubungkan panel dengan dialognya. Tombol pembuka memakai data-path, data-mime, dan data-name.
 * Semua elemen dicari saat dipakai, jadi isi dialog boleh digambar ulang.
 */
export function bindProofPanel(dialog, getUrl) {
  const find = (selector) => dialog.querySelector(selector);
  const body = () => find('.order-proof-preview-body');
  let zoom = 1, drag = null, current = '', request = 0;

  function applyZoom() {
    const image = find('img.order-proof-preview-media');
    if (image) {
      image.style.width = zoom * 100 + '%';
      image.style.maxWidth = image.style.maxHeight = zoom === 1 ? '100%' : 'none';
      image.style.height = 'auto';
      image.style.cursor = zoom > 1 ? 'grab' : 'default';
    }
    const [out, reset, enlarge] = ['out', 'reset', 'in'].map((tool) => find(`[data-proof-tool="${tool}"]`));
    if (!reset) return;
    reset.textContent = Math.round(zoom * 100) + '%';
    out.disabled = reset.disabled = !image || zoom <= 1;
    enlarge.disabled = !image || zoom >= 3;
  }

  /** Menandai bukti yang sedang tampil. Panel ditutup jika buktinya sudah tidak ada. */
  function sync() {
    let found = false;
    dialog.querySelectorAll('[data-path]').forEach((button) => {
      const active = Boolean(current) && button.dataset.path === current;
      button.classList.toggle('is-previewed', active);
      found ||= active;
    });
    if (current && !found) close();
  }

  function close() {
    request += 1; current = ''; zoom = 1; drag = null;
    dialog.classList.remove('has-proof-preview');
    const panel = find('.order-proof-preview-panel');
    if (panel) { panel.hidden = true; body().classList.remove('is-dragging'); body().replaceChildren(); }
    sync();
  }

  async function open(button) {
    const { path, mime = '', name = 'Bukti' } = button.dataset;
    const turn = ++request;
    current = path; zoom = 1;
    find('.order-proof-preview-panel').hidden = false;
    dialog.classList.add('has-proof-preview');
    find('[data-proof-title]').textContent = name;
    body().innerHTML = '<span class="pr-muted">Memuat preview...</span>';
    applyZoom(); sync();
    button.scrollIntoView?.({ block: 'nearest' });
    let content;
    try {
      const url = esc(await getUrl(path));
      content = mime.startsWith('image/')
        ? `<img class="order-proof-preview-media" src="${url}" alt="${esc(name)}">`
        : mime === 'application/pdf'
          ? `<iframe class="order-proof-preview-media order-proof-preview-pdf" src="${url}" title="${esc(name)}"></iframe>`
          : 'Format file ini belum mendukung preview.';
    } catch (error) {
      content = esc(error?.message || 'File bukti tidak dapat dimuat.');
    }
    // Bukti lain sudah dibuka atau panel sudah ditutup selama file ini dimuat.
    if (turn !== request) return;
    body().innerHTML = content;
    find('img.order-proof-preview-media')?.addEventListener('error', () => { if (turn === request) { body().textContent = 'File bukti tidak dapat dimuat.'; applyZoom(); } });
    applyZoom();
  }

  dialog.addEventListener('click', (event) => {
    const tool = event.target.closest('[data-proof-tool]')?.dataset.proofTool;
    if (!tool) return;
    if (tool === 'close') { close(); return; }
    zoom = tool === 'reset' ? 1 : Math.min(3, Math.max(1, zoom + (tool === 'in' ? 0.25 : -0.25)));
    applyZoom();
  });
  dialog.addEventListener('pointerdown', (event) => {
    if (event.pointerType !== 'mouse' || zoom <= 1 || !event.target.closest('img.order-proof-preview-media')) return;
    drag = { x: event.clientX, y: event.clientY, left: body().scrollLeft, top: body().scrollTop };
    body().classList.add('is-dragging');
    body().setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  dialog.addEventListener('pointermove', (event) => {
    if (!drag) return;
    body().scrollLeft = drag.left - (event.clientX - drag.x);
    body().scrollTop = drag.top - (event.clientY - drag.y);
  });
  const stopDrag = () => { if (drag) { drag = null; body()?.classList.remove('is-dragging'); } };
  dialog.addEventListener('pointerup', stopDrag);
  dialog.addEventListener('pointercancel', stopDrag);
  dialog.addEventListener('close', close);

  return { open, close, sync };
}
