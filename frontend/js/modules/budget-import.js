import { esc, formatRupiah, showNotice } from '../shared.js';
import { RBC_RPC } from '../api/rbcost-rpc.js';
import { RAP_DEFAULT_TABS, RAP_HEADER_SYNONYMS, findRapColumnIndex } from '../services/rap-parser.js';
import { fetchMekariProducts, loadDecisions, saveDecisions } from './master-item.js';
import { matchItemKey, matchLv1Key } from '../../../domain/item-matching-rules.js';
import { BUDGET_TYPES, budgetPayload, compareBudget, matchBudgetItems, readBudgetRows, summarizeBudget } from '../../../domain/budget-import-rules.js';

const BUDGET_COLUMNS = ['nama', 'qty', 'satuan', 'harsat', 'subtotal'];
export const BUDGET_MIGRATION = '20261231210000_budget_reimport_draft.sql';

export function budgetRpcError(error, fallback) {
  const message = error?.message || fallback;
  return /could not find the function|PGRST202/i.test(message)
    ? 'Fitur ini belum terpasang di database. Jalankan migration ' + BUDGET_MIGRATION + '.' : message;
}

const COMPARE_LABEL = { bentrok: ['rejected', 'Tidak cukup'], baru: ['closed', 'Baru'], hilang: ['cancelled', 'Dihapus'], turun: ['review', 'Turun'], naik: ['wait', 'Naik'], tetap: ['', 'Tetap'] };
const typeName = jenis => Object.values(BUDGET_TYPES).find(type => type.jenis === jenis)?.label || jenis;

/** Pengajuan menunggu yang budgetnya hilang atau tidak cukup setelah import. Hanya peringatan. */
function waitingRequestsHtml({ waiting, waitingCount }) {
  if (!waiting.length) return '';
  return `<div class="budget-import-issues budget-import-warning" role="status"><strong>Perhatian: ${waitingCount.toLocaleString('id-ID')} pengajuan yang masih menunggu tidak akan punya budget yang cukup.</strong>
    <ul>${waiting.map(group => `<li>${esc([group.lv2, group.lv3].filter(Boolean).join(' › '))}: ${group.ada ? 'sisa budget nanti ' + formatRupiah(group.sisa) + ', yang diajukan ' + formatRupiah(group.nilai) : 'tidak ada di budget baru'}.
      <ul>${group.requests.map(r => `<li><strong>${esc(r.nomor)}</strong> · ${esc(r.nama_pemohon || '-')} · ${esc(r.item)} · ${formatRupiah(r.nilai)}</li>`).join('')}</ul></li>`).join('')}</ul>
    <p>Import tetap bisa dilanjutkan, tetapi pengajuan itu tidak bisa disetujui sampai budgetnya ditambah.</p></div>`;
}

/** Budget lama dibanding budget baru. `items` hanya ada saat memeriksa draft. */
export function budgetCompareHtml(comparison, items = []) {
  const money = value => `${value > 0 ? '+' : value < 0 ? '−' : ''}${formatRupiah(Math.abs(value))}`;
  const key = (...parts) => parts.join('¦').toLowerCase();
  const grouped = new Map();
  for (const item of items) {
    const group = key(item.jenis_item, item.lv2, item.lv3);
    grouped.set(group, [...(grouped.get(group) || []), item]);
  }
  const row = r => {
    const [tone, label] = COMPARE_LABEL[r.status], own = grouped.get(key(r.jenis_item, r.kunci_lv2, r.kunci_lv3)) || [];
    return `<tr><td><strong>${esc(r.lv3)}</strong> <span class="tag ${tone}">${label}</span><small>${esc([typeName(r.jenis_item), r.lv2].filter(Boolean).join(' › '))}</small>
      ${own.length ? `<details><summary>${own.length.toLocaleString('id-ID')} item</summary><ul>${own.map(i => `<li>${esc(i.nama_item)} <small>${Number(i.qty).toLocaleString('id-ID')} ${esc(i.satuan)}</small> <strong>${formatRupiah(i.nilai_total)}</strong></li>`).join('')}</ul></details>` : ''}</td>
      <td>${formatRupiah(r.lama)}</td><td>${r.ada ? formatRupiah(r.baru) : '-'}</td><td>${money(r.selisih)}</td><td>${formatRupiah(r.terpakai)}</td><td class="${r.sisa < 0 ? 'budget-negative' : ''}">${money(r.sisa).replace('+', '')}</td></tr>`;
  };
  const table = rows => `<div class="budget-detail-table-wrap"><table class="budget-detail-table budget-compare"><thead><tr><th>Kategori</th><th>Lama</th><th>Baru</th><th>Selisih</th><th>Terpakai</th><th>Sisa nanti</th></tr></thead><tbody>${rows.map(row).join('')}</tbody></table></div>`;
  const changed = comparison.rows.filter(r => r.status !== 'tetap'), same = comparison.rows.filter(r => r.status === 'tetap');
  return `<div class="budget-compare-total"><span>Budget lama <strong>${formatRupiah(comparison.lama)}</strong></span><span>Budget baru <strong>${formatRupiah(comparison.baru)}</strong></span><span>Selisih <strong>${money(comparison.baru - comparison.lama)}</strong></span><span>Sudah terpakai <strong>${formatRupiah(comparison.terpakai)}</strong></span></div>
    ${comparison.conflicts.length ? `<div class="budget-import-issues" role="alert"><strong>Ditolak: ${comparison.conflicts.length} kategori tidak mencukupi yang sudah terpakai.</strong><ul>${comparison.conflicts.map(r => `<li>${esc([r.lv2, r.lv3].filter(Boolean).join(' › '))} terpakai ${formatRupiah(r.terpakai)}, ${r.ada ? 'budget barunya hanya ' + formatRupiah(r.baru) : 'tidak ada di budget baru'}.</li>`).join('')}</ul></div>` : ''}
    ${waitingRequestsHtml(comparison)}
    ${changed.length ? table(changed) : '<p class="project-form-help">Tidak ada nilai kategori yang berubah.</p>'}
    ${same.length ? `<details class="budget-import-categories"><summary>${same.length.toLocaleString('id-ID')} kategori tetap sama</summary>${table(same)}</details>` : ''}`;
}

/** Membaca kedua sheet rencana dari workbook SheetJS. */
export function readBudgetWorkbook(workbook) {
  return RAP_DEFAULT_TABS.map(name => {
    const sheet = workbook.Sheets[name];
    if (!sheet) throw new Error('Sheet "' + name + '" tidak ditemukan. Pilih Excel RAP proyek.');
    const rows = window.XLSX.utils.sheet_to_json(sheet, { header: 1, defval: null, raw: true });
    const columnsOf = row => Object.fromEntries(BUDGET_COLUMNS.map(key => [key, findRapColumnIndex(row, RAP_HEADER_SYNONYMS[key])]));
    const headerIndex = rows.slice(0, 20).findIndex(row => new Set(Object.values(columnsOf(row)).filter(i => i >= 0)).size === BUDGET_COLUMNS.length);
    if (headerIndex < 0) throw new Error('Judul kolom di sheet "' + name + '" tidak dikenali.');
    return readBudgetRows(rows, headerIndex, columnsOf(rows[headerIndex]), name);
  });
}

function unmatchedRowHtml(item, products) {
  const lv1 = matchLv1Key(item.raw_lv1);
  const paths = [...new Map(products.filter(p => matchLv1Key(p.lv1) === lv1 && p.lv2 && p.lv3)
    .map(p => [p.lv2 + '¦' + p.lv3, p])).entries()].sort((a, b) => a[0].localeCompare(b[0]));
  return `<tr><td><strong>${esc(item.nama)}</strong><small>Baris ${item.row} · ${esc(item.base_uom)}</small></td><td>${formatRupiah(item.nilai)}</td>
    <td><select data-budget-pick="${esc(matchItemKey(item))}" aria-label="Kategori untuk ${esc(item.nama)}"><option value="">Pilih...</option>
      ${item.candidates.length ? `<optgroup label="Item Mekari yang mirip">${item.candidates.map(c => `<option value="${esc(JSON.stringify({ action: 'pick', id: String(c.product.id) }))}">${esc(c.product.nama)} [${esc(c.product.satuan)}]</option>`).join('')}</optgroup>` : ''}
      <optgroup label="Kategori saja">${paths.map(([, p]) => `<option value="${esc(JSON.stringify({ action: 'category', lv2: p.lv2, lv3: p.lv3 }))}">${esc(p.lv2)} › ${esc(p.lv3)}</option>`).join('')}</optgroup>
    </select></td></tr>`;
}

export function budgetPreviewHtml(sheets, summary, products, existing) {
  const count = value => value.toLocaleString('id-ID');
  return `
    <div class="budget-detail-table-wrap"><table class="budget-detail-table"><thead><tr><th>Kelompok</th><th>Item</th><th>Kategori</th><th>Budget</th></tr></thead>
      <tbody>${summary.groups.map(g => `<tr><td>${esc(g.label)}</td><td>${count(g.count)}</td><td>${count(g.categories.length)}</td><td>${formatRupiah(g.total)}</td></tr>`).join('')}
      <tr class="budget-import-total"><td>Total</td><td>${count(summary.groups.reduce((n, g) => n + g.count, 0))}</td><td>${count(summary.groups.reduce((n, g) => n + g.categories.length, 0))}</td><td>${formatRupiah(summary.total)}</td></tr></tbody></table></div>
    <p class="project-form-help">Total di Excel: ${sheets.map(s => esc(s.sheet) + ' ' + (s.declared === null ? 'tidak ditemukan' : formatRupiah(s.declared))).join(' · ')}</p>
    ${summary.issues.length ? `<div class="budget-import-issues" role="alert"><strong>Belum bisa disimpan:</strong><ul>${summary.issues.slice(0, 20).map(text => `<li>${esc(text)}</li>`).join('')}</ul>${summary.issues.length > 20 ? `<p>Dan ${count(summary.issues.length - 20)} masalah lain.</p>` : ''}</div>` : ''}
    ${summary.unmatched.length ? `<h3>${count(summary.unmatched.length)} item belum punya kategori</h3><p class="project-form-help">Pilih item Mekari yang sama, atau cukup kategorinya.</p>
      <div class="budget-detail-table-wrap budget-import-unmatched"><table class="budget-detail-table"><thead><tr><th>Item di Excel</th><th>Budget</th><th>Masuk ke</th></tr></thead><tbody>${summary.unmatched.map(item => unmatchedRowHtml(item, products)).join('')}</tbody></table></div>` : ''}
    ${summary.zeroPrice.length ? `<p class="budget-detail-note">${count(summary.zeroPrice.length)} item harganya masih 0, jadi budgetnya Rp 0: ${esc(summary.zeroPrice.slice(0, 5).map(i => i.nama).join(', '))}${summary.zeroPrice.length > 5 ? ', ...' : ''}</p>` : ''}
    <details class="budget-import-categories"><summary>Lihat kategori yang akan dibuat</summary>${summary.groups.map(g => `<h4>${esc(g.label)}</h4><ul>${g.categories.map(c => `<li>${esc([c.lv2, c.lv3].filter(Boolean).join(' › '))} <small>${count(c.count)} item</small> <strong>${formatRupiah(c.total)}</strong></li>`).join('')}</ul>`).join('')}</details>
    ${existing.count ? '<div id="budgetImportCompare"></div>' : ''}
    ${existing.count && existing.direct ? `<label class="budget-import-replace"><input type="checkbox" id="budgetImportReplace"> Ganti budget lama proyek ini (${count(existing.count)} kategori, ${formatRupiah(existing.total)})</label>` : ''}`;
}

/** Admin langsung menyimpan; Pemohon mengirim draft untuk disetujui. Hak dan syaratnya tetap diperiksa di database. */
export function openBudgetImport(state, { projectId, projectLabel, role, categories, onDone }) {
  document.getElementById('budgetImportDialog')?.remove();
  const direct = role === 'admin', saveLabel = direct ? 'Simpan budget' : 'Kirim untuk disetujui';
  const dialog = document.createElement('dialog');
  dialog.id = 'budgetImportDialog';
  dialog.className = 'budget-detail-dialog';
  dialog.innerHTML = `<div class="budget-detail-shell">
    <header class="budget-detail-head"><div><div class="eyebrow">Import budget</div><h2>${esc(projectLabel)}</h2><p>Pilih Excel RAP yang volumenya sudah terisi. ${direct ? 'Budget langsung berlaku setelah kamu menekan Simpan.' : 'Budget baru berlaku setelah disetujui Approver.'}</p></div><button type="button" class="button secondary" data-close>Tutup</button></header>
    <div class="budget-detail-content">
      <label class="project-field"><span>File Excel</span><input type="file" accept=".xlsx,.xls,.xlsm" id="budgetImportFile"></label>
      <p class="project-form-help" id="budgetImportStatus" role="status">Belum ada file dipilih.</p>
      <div id="budgetImportPreview"></div>
      ${direct ? '' : `<label class="project-field" id="budgetImportReasonWrap" hidden><span>Alasan (wajib 3–500 karakter)</span><textarea id="budgetImportReason" rows="2" maxlength="500">${categories.length ? '' : 'Budget awal proyek'}</textarea></label>`}
    </div>
    <footer class="budget-import-actions"><button type="button" class="button" id="budgetImportSave" disabled>${saveLabel}</button></footer>
  </div>`;
  document.body.appendChild(dialog);
  const find = selector => dialog.querySelector(selector);
  const status = find('#budgetImportStatus'), preview = find('#budgetImportPreview'), save = find('#budgetImportSave'), input = find('#budgetImportFile');
  // Kunci tetap sama selama isinya sama, supaya kirim ulang tidak membuat dua draft.
  let operationId = '';
  const existing = { direct, count: categories.length, total: categories.reduce((sum, k) => sum + (Number(k.nilai_budget) || 0), 0) };
  const decisions = loadDecisions();
  let sheets = [], products = [], items = [], summary = null, fileName = '', token = 0, compareToken = 0, comparison = null, saving = false;

  const updateSave = () => {
    const replace = find('#budgetImportReplace');
    const reason = find('#budgetImportReason'), allowed = Boolean(summary?.ready) && (!existing.count || Boolean(comparison && !comparison.conflicts.length));
    if (reason) find('#budgetImportReasonWrap').hidden = !allowed;
    save.disabled = saving || !allowed || Boolean(replace && !replace.checked) || Boolean(reason && reason.value.trim().length < 3);
  };
  const refresh = () => {
    const replaced = find('#budgetImportReplace')?.checked;
    items = matchBudgetItems(sheets.flatMap(sheet => sheet.items), products, decisions);
    summary = summarizeBudget(sheets, items);
    preview.innerHTML = budgetPreviewHtml(sheets, summary, products, existing);
    if (replaced && find('#budgetImportReplace')) find('#budgetImportReplace').checked = true;
    status.textContent = fileName + (summary.ready ? direct ? ' · siap disimpan.' : ' · siap dikirim.' : ' · belum bisa disimpan, lihat keterangan di bawah.');
    operationId = window.crypto?.randomUUID?.() || String(Date.now()) + Math.random();
    compare();
    updateSave();
  };
  /** Bandingkan dengan budget yang berjalan. Hasilnya dihitung database, sama seperti saat disimpan. */
  const compare = async () => {
    const current = (compareToken += 1);
    comparison = null;
    if (!existing.count || !summary.ready) return;
    const area = find('#budgetImportCompare');
    area.innerHTML = '<p class="project-form-help">Membandingkan dengan budget sekarang...</p>';
    try {
      const data = await state.bridge.callRpc(RBC_RPC.PRATINJAU_IMPORT_BUDGET, { p_proyek_id: projectId, p_items: budgetPayload(items) });
      if (current !== compareToken) return;
      comparison = compareBudget(data?.kategori || [], data?.pengajuan || []);
      area.innerHTML = '<h3>Perubahan dari budget sekarang</h3>' + budgetCompareHtml(comparison);
      if (comparison.conflicts.length) status.textContent = fileName + ' · ditolak, lihat kategori yang tidak cukup di bawah.';
      else if (comparison.waiting.length) status.textContent += ' Ada ' + comparison.waitingCount + ' pengajuan menunggu yang budgetnya tidak cukup, lihat di bawah.';
    } catch (error) {
      if (current !== compareToken) return;
      area.innerHTML = '';
      status.textContent = budgetRpcError(error, 'Budget tidak dapat dibandingkan. Pilih ulang filenya.');
    }
    updateSave();
  };

  find('[data-close]').addEventListener('click', () => { if (!saving) dialog.close(); });
  dialog.addEventListener('cancel', event => { if (saving) event.preventDefault(); });
  dialog.addEventListener('close', () => { token += 1; compareToken += 1; dialog.remove(); });
  find('#budgetImportReason')?.addEventListener('input', updateSave);
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    if (!file) return;
    const current = (token += 1);
    summary = null; comparison = null; compareToken += 1; preview.innerHTML = ''; updateSave();
    if (!window.XLSX) { status.textContent = 'Library pembaca Excel belum termuat. Muat ulang halaman.'; return; }
    try {
      status.textContent = 'Membaca Excel...';
      const workbook = window.XLSX.read(await file.arrayBuffer(), { type: 'array', sheets: RAP_DEFAULT_TABS });
      const parsed = readBudgetWorkbook(workbook);
      status.textContent = 'Mengambil daftar produk Mekari...';
      const loaded = products.length ? products : await fetchMekariProducts(state);
      if (current !== token) return;
      sheets = parsed; products = loaded; fileName = file.name;
      refresh();
    } catch (error) {
      if (current === token) status.textContent = error?.message || 'Excel tidak dapat dibaca.';
    }
  });
  preview.addEventListener('change', event => {
    const pick = event.target.closest('[data-budget-pick]');
    if (!pick) { updateSave(); return; }
    if (!pick.value) return;
    const decision = JSON.parse(pick.value);
    decisions.set(pick.dataset.budgetPick, decision);
    // Pilihan "kategori saja" hanya berlaku untuk import ini, bukan untuk Master Item.
    if (decision.action === 'pick') saveDecisions(new Map([...loadDecisions(), [pick.dataset.budgetPick, decision]]));
    refresh();
  });
  save.addEventListener('click', async () => {
    if (save.disabled) return;
    saving = true; input.disabled = true; updateSave(); save.textContent = direct ? 'Menyimpan...' : 'Mengirim...';
    try {
      const payload = { p_proyek_id: projectId, p_items: budgetPayload(items), p_total: summary.total, p_sumber: fileName };
      const result = direct
        ? await state.bridge.callRpc(RBC_RPC.IMPORT_BUDGET, { ...payload, p_ganti: Boolean(find('#budgetImportReplace')?.checked) })
        : await state.bridge.callRpc(RBC_RPC.AJUKAN_IMPORT_BUDGET, { ...payload, p_alasan: find('#budgetImportReason').value.trim(), p_operation_id: operationId });
      if (result?.ok !== true) throw new Error('Penyimpanan belum dapat dipastikan. Muat ulang untuk memeriksanya.');
      saving = false;
      dialog.close();
      showNotice(!direct ? 'Draft budget terkirim dan menunggu persetujuan.' : 'Budget tersimpan: ' + formatRupiah(result.total) + ' dalam ' + result.kategori + ' kategori.');
      await onDone?.();
    } catch (error) {
      saving = false;
      status.textContent = budgetRpcError(error, 'Budget gagal disimpan.');
      showNotice(status.textContent);
    } finally {
      input.disabled = false; save.textContent = saveLabel; updateSave();
    }
  });
  dialog.showModal();
}
