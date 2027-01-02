import { esc, exactAmount, formatRupiah, parseMoney, showNotice } from '../shared.js';
import { RBC_RPC } from '../api/rbcost-rpc.js';
import { matchLv1Key } from '../../../domain/item-matching-rules.js';
import { BUDGET_TYPES, compareBudget } from '../../../domain/budget-import-rules.js';
import { budgetCompareHtml, budgetRpcError } from './budget-import.js';

const REVISION_STATUS = { menunggu: ['wait', 'Menunggu'], disetujui: ['closed', 'Disetujui'], ditolak: ['rejected', 'Ditolak'], dibatalkan: ['cancelled', 'Dibatalkan'] };
const revisionTypes = Object.values(BUDGET_TYPES);
const typeLabel = jenis => revisionTypes.find(type => type.jenis === jenis)?.label || jenis;
const isSingleType = jenis => jenis === 'upah' || jenis === 'subkon_pm';
const spent = category => (Number(category.nilai_aktual) || 0) + (Number(category.nilai_komitmen) || 0);
const pathLabel = (...parts) => parts.filter(Boolean).join(' › ');

/** Tombol yang boleh tampil. Database tetap memeriksa hak yang sama. */
export function revisionActions(revision, role, userId) {
  if (revision.status !== 'menunggu') return [];
  const own = revision.diajukan_oleh === userId, admin = role === 'admin';
  return [
    ...(admin || (role === 'approver' && !own) ? ['setujui', 'tolak'] : []),
    ...(admin || own ? ['batalkan'] : [])
  ];
}

export function revisionText(revision) {
  const from = pathLabel(revision.kategori_lv2, revision.kategori);
  if (revision.jenis === 'pindah') return { title: `Pindahkan ${formatRupiah(revision.jumlah)}`, detail: `${from} → ${pathLabel(revision.ke_kategori_lv2, revision.ke_kategori)}` };
  if (revision.jenis === 'import') return { title: `Import budget ${formatRupiah(revision.nilai_lama)} → ${formatRupiah(revision.nilai_baru)}`, detail: revision.sumber ? 'File: ' + revision.sumber : 'Draft dari Excel' };
  if (revision.jenis === 'baru') {
    const category = revision.kategori_baru || {};
    return { title: `Kategori baru ${formatRupiah(revision.nilai_baru)}`, detail: isSingleType(category.jenis_item) ? typeLabel(category.jenis_item) : pathLabel(typeLabel(category.jenis_item), category.lv2, category.lv3) };
  }
  const difference = Number(revision.nilai_baru) - Number(revision.nilai_lama);
  return { title: `${formatRupiah(revision.nilai_lama)} → ${formatRupiah(revision.nilai_baru)} (${difference > 0 ? '+' : '−'}${formatRupiah(Math.abs(difference))})`, detail: from };
}

function revisionHtml(revision, role, userId) {
  const [tone, label] = REVISION_STATUS[revision.status] || ['', revision.status], text = revisionText(revision);
  const date = value => value ? new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium' }).format(new Date(value)) : '-';
  const buttons = { setujui: ['button', 'Setujui'], tolak: ['button secondary', 'Tolak'], batalkan: ['button secondary', 'Batalkan usulan'] };
  return `<article class="budget-revision">
    <div><strong>${esc(text.title)}</strong> <span class="tag ${tone}">${esc(label)}</span><p>${esc(text.detail)}</p>
      <small>${esc(revision.nama_pengusul || '-')} · ${date(revision.dibuat_pada)} · Alasan: ${esc(revision.alasan)}</small>
      ${revision.diputuskan_pada ? `<small>${esc(label)} oleh ${esc(revision.nama_pemutus || '-')} · ${date(revision.diputuskan_pada)}${revision.catatan_keputusan ? ' · ' + esc(revision.catatan_keputusan) : ''}</small>` : ''}</div>
    <div class="budget-revision-actions">${revision.jenis === 'import' && revision.status === 'menunggu' ? `<button type="button" class="button" data-revision-preview="${esc(revision.id)}">Lihat pratinjau</button>` : ''}${revisionActions(revision, role, userId).filter(action => revision.jenis !== 'import' || action === 'batalkan').map(action => `<button type="button" class="${buttons[action][0]}" data-revision-action="${action}" data-revision-id="${esc(revision.id)}">${buttons[action][1]}</button>`).join('')}</div>
  </article>`;
}

export function revisionListHtml(revisions, role, userId) {
  const pending = revisions.filter(r => r.status === 'menunggu'), done = revisions.filter(r => r.status !== 'menunggu');
  const list = rows => rows.map(r => revisionHtml(r, role, userId)).join('');
  return `<h2>Revisi budget</h2>
    ${pending.length ? list(pending) : '<p class="project-form-help">Tidak ada usulan yang menunggu keputusan.</p>'}
    ${done.length ? `<details><summary>Riwayat revisi (${done.length})</summary>${list(done)}</details>` : ''}`;
}

/** Pratinjau draft import. Keputusannya diambil di sini supaya isinya dilihat dulu. */
async function openImportDraft(state, { projectId, revision, role, userId, decide }) {
  document.getElementById('budgetDraftDialog')?.remove();
  const dialog = document.createElement('dialog');
  dialog.id = 'budgetDraftDialog';
  dialog.className = 'budget-detail-dialog';
  const actions = revisionActions(revision, role, userId).filter(action => action !== 'batalkan');
  dialog.innerHTML = `<div class="budget-detail-shell">
    <header class="budget-detail-head"><div><div class="eyebrow">Draft budget · belum berlaku</div><h2>${esc(revision.sumber || 'Import budget')}</h2><p>Diajukan ${esc(revision.nama_pengusul || '-')} · Alasan: ${esc(revision.alasan)}</p></div><button type="button" class="button secondary" data-close>Tutup</button></header>
    <div class="budget-detail-content" data-body><p class="project-form-help">Memuat pratinjau...</p></div>
    <footer class="budget-import-actions">${actions.length ? '<button type="button" class="button secondary" data-decide="tolak">Tolak</button><button type="button" class="button" data-decide="setujui" disabled>Setujui budget</button>' : '<span class="project-form-help">Menunggu keputusan Approver atau Admin.</span>'}</footer>
  </div>`;
  document.body.appendChild(dialog);
  let waitingCount = 0;
  const body = dialog.querySelector('[data-body]'), approve = dialog.querySelector('[data-decide="setujui"]');
  dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => dialog.remove());
  dialog.querySelector('footer').addEventListener('click', async event => {
    const button = event.target.closest('[data-decide]');
    if (!button || button.disabled) return;
    const buttons = [...dialog.querySelectorAll('[data-decide]')], before = buttons.map(el => el.disabled);
    buttons.forEach(el => { el.disabled = true; });
    if (await decide(revision.id, button.dataset.decide, waitingCount)) dialog.close();
    else buttons.forEach((el, i) => { el.disabled = before[i]; });
  });
  dialog.showModal();
  try {
    const data = await state.bridge.callRpc(RBC_RPC.PRATINJAU_IMPORT_BUDGET, { p_proyek_id: projectId, p_revisi_id: revision.id });
    const comparison = compareBudget(data?.kategori || [], data?.pengajuan || []);
    waitingCount = comparison.waitingCount;
    body.innerHTML = budgetCompareHtml(comparison, data?.item || []);
    if (approve) approve.disabled = comparison.conflicts.length > 0;
  } catch (error) { body.innerHTML = `<p class="project-form-help">${esc(budgetRpcError(error, 'Pratinjau gagal dimuat.'))}</p>`; }
}

function openRevisionForm(state, { projectId, categories, onDone }) {
  document.getElementById('budgetRevisionDialog')?.remove();
  const dialog = document.createElement('dialog');
  dialog.id = 'budgetRevisionDialog';
  dialog.className = 'order-proof-delete-dialog';
  const options = categories.map(k => `<option value="${esc(k.id)}">${esc(isSingleType(k.jenis_item) ? typeLabel(k.jenis_item) : pathLabel(typeLabel(k.jenis_item), k.subkelompok, k.nama))}</option>`).join('');
  const missingTypes = revisionTypes.filter(({ jenis }) => !isSingleType(jenis) || !categories.some(k => k.jenis_item === jenis));
  dialog.innerHTML = `<form class="order-proof-delete-content budget-revision-form" novalidate>
    <h2>Ajukan revisi budget</h2><p class="project-form-help">Budget baru berubah setelah disetujui Approver.</p>
    <label class="project-field"><span>Jenis revisi</span><select name="jenis">${categories.length ? '<option value="ubah">Ubah nilai kategori</option><option value="pindah">Pindahkan ke kategori lain</option>' : ''}<option value="baru">Tambah kategori baru</option></select></label>
    <label class="project-field" data-for="ubah pindah"><span data-from-label>Kategori</span><select name="kategori">${options}</select></label>
    <label class="project-field" data-for="pindah"><span>Pindahkan ke</span><select name="ke">${options}</select></label>
    <label class="project-field" data-for="baru"><span>Jenis kategori</span><select name="tipe">${missingTypes.map(({ jenis, label }) => `<option value="${jenis}">${esc(label)}</option>`).join('')}</select></label>
    <label class="project-field" data-for="baru" data-levels><span>LV2</span><input name="lv2" list="revisionLv2" maxlength="200" autocomplete="off"></label>
    <label class="project-field" data-for="baru" data-levels><span>LV3</span><input name="lv3" list="revisionLv3" maxlength="200" autocomplete="off"></label>
    <datalist id="revisionLv2"></datalist><datalist id="revisionLv3"></datalist>
    <label class="project-field"><span data-value-label>Nilai baru</span><input name="nilai" type="text" inputmode="numeric" autocomplete="off" data-money placeholder="Contoh: 5.000.000"></label>
    <p class="project-form-help" data-hint></p>
    <label class="project-field"><span>Alasan (wajib 3–500 karakter)</span><textarea name="alasan" rows="2" maxlength="500"></textarea></label>
    <p class="pr-reject-error" role="alert" hidden></p>
    <div class="order-proof-delete-actions"><button type="button" class="button secondary" data-cancel>Batal</button><button type="submit" class="button">Ajukan revisi</button></div>
  </form>`;
  document.body.appendChild(dialog);
  const form = dialog.querySelector('form'), field = form.elements, errorBox = dialog.querySelector('[role="alert"]'), submit = dialog.querySelector('[type="submit"]');
  // Kunci tetap sama selama form terbuka, supaya kirim ulang tidak membuat dua usulan.
  const operationId = window.crypto?.randomUUID?.() || String(Date.now()) + Math.random();
  let paths = [];
  const category = () => categories.find(k => k.id === field.kategori.value);
  const update = () => {
    const jenis = field.jenis.value, current = category(), amount = parseMoney(field.nilai.value) || 0;
    dialog.querySelectorAll('[data-for]').forEach(el => { el.hidden = !el.dataset.for.split(' ').includes(jenis) || (el.hasAttribute('data-levels') && isSingleType(field.tipe.value)); });
    dialog.querySelector('[data-from-label]').textContent = jenis === 'pindah' ? 'Ambil dari' : 'Kategori';
    dialog.querySelector('[data-value-label]').textContent = { ubah: 'Nilai budget baru', pindah: 'Jumlah yang dipindahkan', baru: 'Budget kategori baru' }[jenis];
    const typed = amount ? ' Yang kamu isi: ' + formatRupiah(amount) + '.' : '';
    dialog.querySelector('[data-hint]').textContent = (jenis === 'baru' || !current ? '' : jenis === 'ubah'
      ? `Budget sekarang ${formatRupiah(current.nilai_budget)}. Minimal ${formatRupiah(spent(current))} karena sudah terpakai.`
      : `Sisa yang bisa dipindahkan ${formatRupiah(Math.max(0, Number(current.nilai_budget) - spent(current)))}.`) + typed;
    const own = paths.filter(p => BUDGET_TYPES[matchLv1Key(p.lv1)]?.jenis === field.tipe.value);
    const list = values => [...new Set(values.filter(Boolean))].map(value => `<option value="${esc(value)}"></option>`).join('');
    dialog.querySelector('#revisionLv2').innerHTML = list(own.map(p => p.lv2));
    dialog.querySelector('#revisionLv3').innerHTML = list(own.filter(p => p.lv2 === field.lv2.value).map(p => p.lv3));
  };
  form.addEventListener('input', update);
  form.addEventListener('change', update);
  dialog.querySelector('[data-cancel]').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => dialog.remove());
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const jenis = field.jenis.value, current = category(), reason = field.alasan.value.trim();
    const typed = parseMoney(field.nilai.value);
    const amount = jenis === 'baru' || !current ? typed : jenis === 'ubah'
      ? exactAmount(typed, current.nilai_budget, spent(current))
      : exactAmount(typed, Number(current.nilai_budget) - spent(current));
    const fail = message => { errorBox.textContent = message; errorBox.hidden = false; };
    if (!Number.isFinite(amount)) { fail('Isi nilai revisi dengan benar.'); return; }
    if (reason.length < 3) { fail('Alasan minimal 3 karakter.'); return; }
    submit.disabled = true; errorBox.hidden = true;
    try {
      const result = await state.bridge.callRpc(RBC_RPC.AJUKAN_REVISI_BUDGET, {
        p_proyek_id: projectId, p_jenis: jenis, p_alasan: reason, p_nilai: amount,
        p_kategori_id: jenis === 'baru' ? null : field.kategori.value,
        p_ke_kategori_id: jenis === 'pindah' ? field.ke.value : null,
        p_kategori_baru: jenis === 'baru' ? { jenis_item: field.tipe.value, lv2: field.lv2.value.trim(), lv3: field.lv3.value.trim() } : null,
        p_operation_id: operationId
      });
      if (result?.ok !== true) throw new Error('Usulan belum dapat dipastikan. Muat ulang untuk memeriksanya.');
      dialog.close();
      showNotice('Usulan revisi terkirim dan menunggu persetujuan.');
      await onDone?.();
    } catch (error) { fail(budgetRpcError(error, 'Usulan revisi gagal dikirim.')); submit.disabled = false; }
  });
  update();
  dialog.showModal();
  fetch('./data/mekari-taxonomy.json').then(r => r.ok ? r.json() : null)
    .then(data => { paths = Array.isArray(data?.paths) ? data.paths : []; update(); }).catch(() => {});
}

/** Memasang daftar revisi dan tombolnya di halaman Budgeting. */
export function bindBudgetRevisions(state, { projectId, role, getCategories, onChanged }) {
  const section = document.getElementById('budgetRevisions'), openButton = document.getElementById('budgetReviseOpen');
  const userId = state.profile?.user_id;
  let revisions = [];
  async function refresh() {
    try {
      const data = await state.bridge.callRpc(RBC_RPC.DAFTAR_REVISI_BUDGET, { p_proyek_id: projectId });
      revisions = data?.revisi || [];
      section.innerHTML = revisionListHtml(revisions, role, userId);
      section.hidden = !revisions.length;
    } catch (error) {
      revisions = [];
      section.innerHTML = `<h2>Revisi budget</h2><p class="project-form-help">${esc(budgetRpcError(error, 'Daftar revisi gagal dimuat.'))}</p>`;
      section.hidden = false;
    }
  }
  openButton?.addEventListener('click', () => openRevisionForm(state, { projectId, categories: getCategories(), onDone: refresh }));
  /** true jika keputusan tersimpan. */
  async function decide(revisionId, action, waitingCount = 0) {
    const isImport = revisions.find(r => r.id === revisionId)?.jenis === 'import';
    let note = '';
    if (action === 'tolak') {
      note = (window.prompt('Alasan penolakan (minimal 3 karakter):') || '').trim();
      if (note.length < 3) { showNotice('Penolakan dibatalkan karena alasannya belum diisi.'); return false; }
    } else if (!window.confirm(action === 'setujui' ? (isImport ? 'Setujui budget ini? Seluruh budget proyek diganti.' + (waitingCount ? ' ' + waitingCount + ' pengajuan yang masih menunggu tidak akan punya budget yang cukup.' : '') : 'Setujui revisi ini? Budget langsung berubah.') : 'Batalkan usulan revisi ini?')) return false;
    section.querySelectorAll('button').forEach(el => { el.disabled = true; });
    let saved = false;
    try {
      await state.bridge.callRpc(RBC_RPC.PUTUSKAN_REVISI_BUDGET, { p_revisi_id: revisionId, p_aksi: action, p_catatan: note });
      saved = true;
      showNotice({ setujui: 'Revisi disetujui. Budget sudah berubah.', tolak: 'Revisi ditolak.', batalkan: 'Usulan dibatalkan.' }[action]);
    } catch (error) { showNotice(budgetRpcError(error, 'Keputusan gagal disimpan.')); }
    await onChanged();
    return saved;
  }
  section.addEventListener('click', event => {
    const preview = event.target.closest('[data-revision-preview]'), button = event.target.closest('[data-revision-action]');
    if (button) { decide(button.dataset.revisionId, button.dataset.revisionAction); return; }
    const revision = preview && revisions.find(r => r.id === preview.dataset.revisionPreview);
    if (revision) openImportDraft(state, { projectId, revision, role, userId, decide });
  });
  const pending = () => revisions.filter(r => r.status === 'menunggu');
  return { refresh, hasPending: () => pending().length > 0, hasImportDraft: () => pending().some(r => r.jenis === 'import') };
}
