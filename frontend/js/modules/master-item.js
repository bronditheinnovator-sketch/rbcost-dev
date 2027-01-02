import { esc, showNotice, pageHead, tableAmount } from '../shared.js';
import { RBC_RPC } from '../api/rbcost-rpc.js';
import {
  createMekariIndex, describeMatchDifferences, isExcludedLv1, matchExcelItem, matchItemKey, matchLv1Key, matchNameKey
} from '../../../domain/item-matching-rules.js';

const MATCH_STORAGE_KEY = 'rbcost.masterItem.matchDecisions.v1';
const MATCH_ROW_LIMIT = 200;
const CATALOG_ROW_LIMIT = 1000;
// Keputusan pemilik data: Gordyn memakai harga aktual tertinggi dari baris-barisnya.
const HIGHEST_PRICE_IDS = new Set(['104800958']);
const MATCH_LABELS = {
  exact: 'Cocok otomatis', file: 'ID dari file', confirmed: 'Dipilih peninjau', review: 'Perlu ditinjau',
  none: 'Tidak ada saran', create: 'Buat di Mekari', skip: 'Dilewati', excluded: 'Tidak diimpor', invalid: 'ID bermasalah'
};

const SOURCE_CATEGORY_LABELS = { 'SUBKON-PM': 'SUBKON PM', 'SUBKON-PURLOG': 'SUBKON-PURLOG' };

function normalize(value) {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/^[a-z]\.\s*/i, '').replace(/[^a-z0-9]+/g, ' ').trim();
}
function normalizeHeader(value) {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '');
}
function parseNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  let raw = String(value).trim().replace(/[^0-9,.-]/g, '');
  if (!raw) return null;
  if (raw.includes('.') && raw.includes(',')) raw = raw.replace(/\./g, '').replace(',', '.');
  else if (raw.includes(',')) raw = /,\d{3}$/.test(raw) ? raw.replace(/,/g, '') : raw.replace(',', '.');
  else if ((raw.match(/\./g) || []).length > 1) raw = raw.replace(/\./g, '');
  const result = Number(raw);
  return Number.isFinite(result) ? result : null;
}
function currency(value) {
  return value === null || value === undefined ? '—' : 'Rp ' + Math.round(value).toLocaleString('id-ID');
}
function sourceGroupKey(row) {
  return [row.raw_lv1, row.raw_lv2, row.raw_lv3].map(value => String(value || '').trim()).join('¦');
}
function canonicalLv1(raw) {
  const value = String(raw || '').trim();
  return SOURCE_CATEGORY_LABELS[value.toUpperCase()] || (['MATERIAL', 'UPAH'].includes(value.toUpperCase()) ? value.toUpperCase() : value);
}
function isSingleLevelSource(group) { return ['UPAH', 'SUBKON PM'].includes(canonicalLv1(group.raw_lv1).toUpperCase()); }
export function suggestMapping(group, taxonomy) {
  if (isSingleLevelSource(group)) return null;
  const lv1 = canonicalLv1(group.raw_lv1);
  const lv2 = String(group.raw_lv2 || '').replace(/^[A-Z]\.\s*/i, '').trim();

  // Legacy Excel groups several metal families together. Suggest the existing
  // Mekari "Besi Hollow" LV2 for review; never auto-confirm this broad alias.
  if (lv1 === 'MATERIAL' && normalize(lv2) === normalize('Besi, Metal / Logam Composite')) {
    const metalMatch = taxonomy.find(path =>
      path.lv1 === 'MATERIAL' && normalize(path.lv2) === normalize('Besi Hollow')
    );
    return metalMatch ? { lv1: metalMatch.lv1, lv2: metalMatch.lv2 } : null;
  }

  const match = taxonomy.find(path => path.lv1 === lv1 && normalize(path.lv2) === normalize(lv2));
  return match ? { lv1: match.lv1, lv2: match.lv2 } : null;
}
function identityIssues(item) {
  const issues = [];
  if (!item.mekari_item_id) issues.push('Mekari ID kosong');
  if (item.mapping_status && item.mapping_status.toLowerCase() !== 'mapped') issues.push('Status mapping bukan Mapped');
  if (!item.mekari_nama_produk || !item.mekari_lv1) issues.push('Metadata Mekari belum lengkap');
  if (item.mekari_lv1.toUpperCase() === 'MATERIAL' && !item.mekari_lv2) issues.push('LV2 Mekari kosong');
  return issues;
}
function withMekariProduct(item, product, status) {
  const next = {
    ...item, mekari_item_id: String(product.id), mekari_kode_produk: product.kode || '',
    mekari_nama_produk: product.nama, mekari_satuan: product.satuan || '', mekari_lv1: product.lv1 || '',
    mekari_lv2: product.lv2 || '', mekari_lv3: product.lv3 || '', mapping_status: 'Mapped',
    category_source: 'mekari', match_status: status
  };
  next.issues = [...item.source_issues, ...identityIssues(next)];
  return next;
}
/**
 * Mencocokkan hasil parser dengan daftar Mekari terbaru dan keputusan peninjau.
 * Item tanpa keputusan tetap tanpa Mekari ID sehingga tidak dapat diimpor.
 */
export function applyMekariMatches(parsedItems, products, decisions = new Map()) {
  const index = createMekariIndex(products);
  return parsedItems.map(item => {
    // Berlaku juga untuk file yang sudah memiliki Mekari ID per pekerjaan.
    if (isExcludedLv1(item.raw_lv1)) return { ...item, issues: [], match_status: 'excluded', match_candidates: [] };
    if (item.mekari_item_id) {
      const product = index.byId.get(item.mekari_item_id);
      if (item.mapping_status && item.mapping_status.toLowerCase() !== 'mapped') {
        return { ...item, match_status: 'invalid', match_candidates: [] };
      }
      const problem = !product ? 'Mekari ID tidak ditemukan pada daftar Mekari terbaru'
        : item.mekari_nama_produk && matchNameKey(item.mekari_nama_produk) !== matchNameKey(product.nama)
          ? 'Nama produk Mekari di file berbeda dari daftar Mekari terbaru' : '';
      if (problem) return { ...item, issues: [...item.issues, problem], match_status: 'invalid', match_candidates: [] };
      return { ...withMekariProduct(item, product, 'file'), match_candidates: [] };
    }
    const match = matchExcelItem(item, index);
    if (match.status === 'excluded') return { ...item, match_status: 'excluded', match_candidates: [] };
    if (match.status === 'exact') return { ...withMekariProduct(item, match.product, 'exact'), match_candidates: [] };
    const decision = decisions.get(matchItemKey(item));
    const chosen = decision?.action === 'pick' ? index.byId.get(String(decision.id)) : null;
    if (chosen) return { ...withMekariProduct(item, chosen, 'confirmed'), match_candidates: match.candidates };
    const status = ['create', 'skip'].includes(decision?.action) ? decision.action : match.status;
    return { ...item, match_status: status, match_candidates: match.candidates };
  });
}
/** RUMAH adalah sumber harga utama. KOST hanya menambah item baru dan tidak mengubah item yang sudah ada. */
export function isKostSource(source, fileName = '') {
  return String(source).toUpperCase() === 'KOST' || /kost/i.test(String(fileName));
}
/**
 * Mekari ID yang sudah tersimpan. Melempar error bila daftar mungkin tidak lengkap,
 * karena item lama yang dikira baru akan menimpa harga RUMAH.
 */
export function existingMekariIds(rows) {
  if (!Array.isArray(rows)) throw new Error('Daftar item RBCost tidak dapat dibaca.');
  // Daftar yang terpotong selalu berjumlah bulat sesuai batas fungsi database, misalnya 1.000.
  if (rows.length && rows.length % 500 === 0) throw new Error('Daftar item RBCost mungkin terpotong, sehingga item baru tidak dapat dipastikan.');
  const ids = new Set(rows.map(row => String(row.mekari_item_id || '').trim()
    || (row.sumber === 'mekari_v79' ? String(row.sumber_id || '').trim() : '')
    || (/^MKR-(.+)$/.exec(String(row.kode || ''))?.[1] || '')).filter(Boolean));
  if (!ids.size) throw new Error('Belum ada item RUMAH di RBCost. Import RUMAH lebih dahulu.');
  if (!rows.some(row => row.jenis_item === 'subkon_qc')) throw new Error('Item Subkon Purlog dari RUMAH belum ada di RBCost. Import ulang RUMAH lebih dahulu.');
  return ids;
}
/** existingIds hanya diisi untuk KOST. */
export function selectImportable(groups, existingIds = null) {
  return groups.filter(group => !group.issues.length && !existingIds?.has(group.mekari_item_id));
}
export function buildMatchCsv(items) {
  const cell = value => {
    const text = typeof value === 'number' ? String(value) : String(value ?? '').replace(/^[=+\-@\t\r]/, "'$&");
    return '"' + text.replace(/"/g, '""') + '"';
  };
  const head = ['baris_excel', 'nama_excel', 'satuan', 'lv1', 'lv2', 'harga_aktual', 'status', 'mekari_id', 'mekari_nama', 'catatan'];
  const lines = items.map(item => [
    item.source_row, item.nama, item.base_uom, item.raw_lv1, item.raw_lv2, item.actual_price,
    MATCH_LABELS[item.match_status] || '', item.mekari_item_id, item.mekari_nama_produk, item.issues.join('; ')
  ]);
  return '\ufeff' + [head, ...lines].map(line => line.map(cell).join(',')).join('\r\n');
}
export function parseWorkbookRows(workbook) {
  const sheet = workbook.Sheets.Raw;
  if (!sheet) throw new Error('Sheet "Raw" tidak ditemukan. Pilih workbook database item operasional.');
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: null, raw: true });
  const headerIndex = rows.findIndex(row => {
    const h = row.map(normalizeHeader);
    return h.includes('rawcategory1') && h.includes('rawcategory2') && h.includes('rawbaseqtyuom') && h.some(x => x.startsWith('nama'));
  });
  if (headerIndex < 0) throw new Error('Header sheet Raw tidak dikenali. Pastikan file memakai format database item RUMAH/KOST.');
  const headers = rows[headerIndex].map(normalizeHeader);
  const find = (...names) => headers.findIndex(h => names.includes(h));
  const ix = {
    kode: find('kode'), lv1: find('rawcategory1'), lv2: find('rawcategory2'), lv3: find('rawcategory3'),
    nama: headers.findIndex(h => h.startsWith('nama')),
    auxQty: find('auxqty'), auxUom: find('rawauxqtyuom'), conversion: find('rawneededinauxqty'),
    baseUom: find('rawbaseqtyuom'), planned: find('rencanarawcostbaseqty'), input: find('inputharga'), actual: find('aktualrawcostbaseqty'),
    excelKode: find('excelkode'), mekariId: find('mekariitemid'), mekariCode: find('mekarikodeproduk'),
    mekariName: find('mekarinamaproduk'), mekariUom: find('mekarisatuan'),
    mekariLv1: find('mekarilv1'), mekariLv2: find('mekarilv2'), mekariLv3: find('mekarilv3'),
    mappingStatus: find('mappingstatus')
  };
  const get = (row, key) => ix[key] < 0 ? null : row[ix[key]];
  const items = [], skipped = [];
  for (let i = headerIndex + 1; i < rows.length; i += 1) {
    const row = rows[i], name = String(get(row, 'nama') ?? '').trim(), baseUom = String(get(row, 'baseUom') ?? '').trim();
    if (!name || !baseUom) {
      if (name && !baseUom) skipped.push({ row: i + 1, name });
      continue;
    }
    const auxUom = String(get(row, 'auxUom') ?? '').trim();
    const auxQtyRaw = get(row, 'auxQty');
    // Qty alternatif yang kosong memakai placeholder 1; satuan alternatif tidak ikut diimpor.
    const auxPlaceholder = Boolean(auxUom) && String(auxQtyRaw ?? '').trim() === '';
    const auxQty = auxPlaceholder ? 1 : parseNumber(auxQtyRaw);
    const rawNeed = parseNumber(get(row, 'conversion'));
    const conversion = auxUom && auxQty > 0 && rawNeed !== null ? rawNeed / auxQty : null;
    const item = {
      source_row: i + 1, kode: String(get(row, 'kode') ?? '').trim(),
      raw_lv1: String(get(row, 'lv1') ?? '').trim(), raw_lv2: String(get(row, 'lv2') ?? '').trim(),
      raw_lv3: String(get(row, 'lv3') ?? '').trim(), nama: name,
      excel_kode: String(get(row, 'excelKode') ?? '').trim(),
      mekari_item_id: String(get(row, 'mekariId') ?? '').trim(),
      mekari_kode_produk: String(get(row, 'mekariCode') ?? '').trim(),
      mekari_nama_produk: String(get(row, 'mekariName') ?? '').trim(),
      mekari_satuan: String(get(row, 'mekariUom') ?? '').trim(),
      mekari_lv1: String(get(row, 'mekariLv1') ?? '').trim(),
      mekari_lv2: String(get(row, 'mekariLv2') ?? '').trim(),
      mekari_lv3: String(get(row, 'mekariLv3') ?? '').trim(),
      mapping_status: String(get(row, 'mappingStatus') ?? '').trim(),
      aux_placeholder: auxPlaceholder, aux_qty: auxQty, aux_uom: auxUom, raw_neededin_aux_qty: rawNeed, qty_per_aux: conversion,
      base_uom: baseUom, planned_price: parseNumber(get(row, 'planned')),
      input_price: parseNumber(get(row, 'input')), actual_price: parseNumber(get(row, 'actual')), issues: []
    };
    if (!item.raw_lv1 || (!isSingleLevelSource(item) && !item.raw_lv2)) item.issues.push('Kategori sumber kosong');
    if (auxUom && (auxQty === null || auxQty <= 0)) item.issues.push('Qty alternatif kosong/tidak valid');
    if (auxUom && (rawNeed === null || rawNeed <= 0)) item.issues.push('Jumlah satuan dasar alternatif tidak valid');
    if (auxUom && (!conversion || conversion <= 0)) item.issues.push('Konversi satuan tidak valid');
    if (item.actual_price !== null && item.actual_price < 0) item.issues.push('Harga aktual tidak boleh negatif');
    item.source_issues = [...item.issues];
    item.issues.push(...identityIssues(item));
    items.push(item);
  }
  return { items, skipped };
}
function buildGroups(items, taxonomy) {
  const map = new Map();
  for (const item of items) {
    const key = sourceGroupKey(item);
    if (!map.has(key)) map.set(key, { key, raw_lv1: item.raw_lv1, raw_lv2: item.raw_lv2, raw_lv3: item.raw_lv3, count: 0 });
    map.get(key).count += 1;
  }
  return [...map.values()].map(group => ({ ...group, suggested: suggestMapping(group, taxonomy) }))
    .sort((a,b) => String(a.raw_lv1).localeCompare(String(b.raw_lv1),'id') || String(a.raw_lv2).localeCompare(String(b.raw_lv2),'id') || String(a.raw_lv3).localeCompare(String(b.raw_lv3),'id'));
}


function mekariCategory(row) {
  const lv1 = canonicalLv1(row.mekari_lv1).toUpperCase();
  return { lv1, lv2: ['UPAH', 'SUBKON PM'].includes(lv1) ? null : row.mekari_lv2 };
}
export function buildImportPayload(sourceItems, confirmedMappings = new Map()) {
  const byId = new Map();
  for (const item of sourceItems) {
    const id = String(item.mekari_item_id || '').trim();
    if (!id || isExcludedLv1(item.raw_lv1)) continue;
    if (!byId.has(id)) byId.set(id, []);
    byId.get(id).push(item);
  }
  return [...byId.entries()].map(([id, rows]) => {
    const first = rows[0], usesHighestPrice = HIGHEST_PRICE_IDS.has(id);
    const issues = [];
    const mappedTargets = rows.map(row => row.category_source === 'mekari' ? mekariCategory(row) : isSingleLevelSource(row)
      ? { lv1: canonicalLv1(row.raw_lv1).toUpperCase(), lv2: null, automatic: true }
      : confirmedMappings.get(sourceGroupKey(row)) || null);
    const target = mappedTargets.find(Boolean) || null;
    if (mappedTargets.some(value => !value)) issues.push('Kategori sumber belum dikonfirmasi');
    if (target && mappedTargets.some(value =>
      !value || value.lv1 !== target.lv1 || (value.lv2 || '') !== (target.lv2 || '')
    )) issues.push('Baris dengan Mekari ID sama memiliki mapping kategori berbeda');
    const jenisMap = { MATERIAL: 'material', UPAH: 'upah', 'SUBKON PM': 'subkon_pm', 'SUBKON-PM': 'subkon_pm', 'SUBKON-PURLOG': 'subkon_qc', 'SUBKON PURLOG': 'subkon_qc' };
    const lv1 = String(first.mekari_lv1 || '').trim().toUpperCase();
    const jenis = jenisMap[lv1] || '';
    if (!jenis) issues.push('LV1 Mekari belum memiliki aturan jenis_item');
    if (rows.some(row => row.nama !== first.nama || row.base_uom !== first.base_uom || row.mekari_nama_produk !== first.mekari_nama_produk || row.mekari_lv1 !== first.mekari_lv1 || row.mekari_lv2 !== first.mekari_lv2 || row.mekari_lv3 !== first.mekari_lv3 || (!usesHighestPrice && row.actual_price !== first.actual_price))) {
      issues.push('Data operasional/metadata berbeda antarbaris dengan Mekari ID sama');
    }
    if (rows.some(row => isExcludedLv1(row.mekari_lv1))) issues.push('Upah/Subkon PM tidak disimpan sebagai item');
    if (rows.some(row => row.issues.length)) issues.push('Satu atau lebih baris sumber memiliki catatan pemeriksaan');
    if (!first.nama || !first.base_uom || !first.mekari_nama_produk || !first.mekari_lv1) issues.push('Field wajib kosong');
    if (rows.some(row => row.mapping_status.toLowerCase() !== 'mapped')) issues.push('Status mapping harus Mapped pada seluruh baris sumber');
    return {
      mekari_item_id: id,
      excel_rows: rows.map(row => row.source_row).sort((a,b) => a-b),
      excel_kode: first.excel_kode || first.kode,
      nama: first.nama,
      satuan: first.base_uom.toLowerCase() === 'm1' ? 'm' : first.base_uom,
      kelompok: target?.lv1 || '',
      subkelompok: target?.lv2 || '',
      jenis_item: jenis,
      // Harga 0 berarti belum diisi: null membuat database mempertahankan harga yang sudah ada.
      actual_price: (usesHighestPrice ? Math.max(...rows.map(row => row.actual_price ?? 0)) : first.actual_price) || null,
      mekari_kode_produk: first.mekari_kode_produk || null,
      mekari_nama_produk: first.mekari_nama_produk,
      mekari_satuan: first.mekari_satuan || null,
      mekari_lv1: first.mekari_lv1,
      mekari_lv2: first.mekari_lv2 || null,
      mekari_lv3: first.mekari_lv3 || null,
      issues
    };
  });
}

const SERVICE_ITEM_TYPES = new Set(['upah', 'subkon_pm']);

export function matchesItemType(item, type) {
  if (!type || type === 'all') return true;
  return type === 'jasa' ? SERVICE_ITEM_TYPES.has(item.jenis_item) : item.jenis_item === type;
}

/** ID terpilih yang statusnya memang akan berubah. */
export function statusChangeTargets(items, selectedIds, active) {
  return items.filter(item => selectedIds.has(item.id) && (item.aktif === true) !== active);
}

const DELETE_LIMIT = 1000;
/** Upah dan Subkon PM tidak lagi memakai item. Jenis lain hanya boleh dihapus bila tanpa Mekari ID. */
export function deletableItems(items, selectedIds) {
  return items.filter(item => selectedIds.has(item.id)
    && (item.jenis_item === 'upah' || item.jenis_item === 'subkon_pm' || !String(item.mekari_item_id || '').trim()));
}

const CATALOG_TYPE = { material: 'Material', subkon_qc: 'Subkon Purlog', upah: 'Upah', subkon_pm: 'Subkon PM' };
function renderCatalogRows(items, allItems, selectedIds) {
  if (!items.length) return '<tr><td colspan="6">Tidak ada item yang cocok.</td></tr>';

  return items.map(item => {
    const index = allItems.indexOf(item);
    return `
      <tr>
        <td><div class="master-catalog-name"><input type="checkbox" data-catalog-select="${esc(item.id)}" aria-label="Pilih ${esc(item.nama || 'item')}" ${selectedIds.has(item.id) ? 'checked' : ''}><div><strong>${esc(item.nama || 'Tanpa nama')}</strong><small>${esc(item.kode || 'Tanpa kode')}</small></div></div></td>
        <td>${esc(item.kelompok || '—')}<small>${esc(item.subkelompok || '')}</small></td>
        <td>${esc(item.satuan || '—')}<small>${esc(CATALOG_TYPE[item.jenis_item] || item.jenis_item || '—')}</small></td>
        <td><span class="tag ${item.aktif === true ? 'closed' : 'cancelled'}">${item.aktif === true ? 'Aktif' : 'Nonaktif'}</span></td>
        <td class="num">${tableAmount(item.harga_referensi)}</td>
        <td><button type="button" class="button secondary master-detail-button" data-catalog-index="${index}">Detail</button> <button type="button" class="button secondary master-detail-button" data-catalog-toggle="${esc(item.id)}">${item.aktif === true ? 'Nonaktifkan' : 'Aktifkan'}</button></td>
      </tr>`;
  }).join('');
}

export function renderMasterItem(state) {
  if (!state.profile?.is_admin) return '<div class="eyebrow">Master Item</div><h1>Akses Admin diperlukan</h1><section class="box"><p>Akun ini tidak memiliki hak untuk mengelola Master Item.</p></section>';
  return `
    ${pageHead({
      eyebrow: 'Master Data · Admin', title: 'Master Item',
      sub: 'Kelola katalog item dan isi dari Excel database operasional.',
      actions: '<button type="button" class="button secondary" id="masterCatalogReload">Muat ulang</button>'
    })}
    <div class="stat-grid" id="masterCatalogStats">
      <div><span>Total item</span><strong>—</strong></div>
      <div><span>Item aktif</span><strong>—</strong></div>
      <div><span>Memiliki Mekari ID</span><strong>—</strong></div>
      <div><span>Belum memiliki Mekari ID</span><strong>—</strong></div>
    </div>

    <section class="box master-catalog-box">
      <div class="panel-head">
        <div><h2>Katalog Item</h2><p class="project-form-help">Harga referensi dalam rupiah.</p></div>
        <div class="panel-filters">
          <label class="project-field panel-search">
            <span>Cari katalog</span>
            <input id="masterCatalogSearch" type="search" placeholder="Cari kode, nama, kategori, atau Mekari ID...">
          </label>
          <label class="project-field">
            <span>Status</span>
            <select id="masterCatalogFilter">
              <option value="all">Semua item</option>
              <option value="active">Aktif</option>
              <option value="inactive">Nonaktif</option>
              <option value="has-mekari">Sudah terhubung Mekari</option>
              <option value="no-mekari">Belum memiliki Mekari ID</option>
            </select>
          </label>
          <label class="project-field">
            <span>Jenis</span>
            <select id="masterCatalogType">
              <option value="all">Semua jenis</option>
              <option value="material">Material</option>
              <option value="jasa">Upah dan Subkon PM</option>
              <option value="upah">Upah</option>
              <option value="subkon_pm">Subkon PM</option>
              <option value="subkon_qc">Subkon Purlog</option>
            </select>
          </label>
        </div>
      </div>

      <div class="master-catalog-bulk">
        <label><input type="checkbox" id="masterCatalogSelectAll"> <span id="masterCatalogSelectAllLabel">Pilih semua hasil</span></label>
        <span id="masterCatalogSelected" class="project-form-help" aria-live="polite">Belum ada item dipilih.</span>
        <button type="button" class="button secondary" id="masterCatalogDeactivate" disabled>Nonaktifkan</button>
        <button type="button" class="button secondary" id="masterCatalogActivate" disabled>Aktifkan</button>
        <button type="button" class="button secondary danger-text" id="masterCatalogDelete" disabled title="Untuk Upah, Subkon PM, dan item tanpa Mekari ID">Hapus</button>
      </div>

      <div id="masterCatalogStatus" class="master-import-status" aria-live="polite">Memuat katalog item...</div>

      <div class="table-wrap master-item-preview-wrap">
        <table class="data-table project-table master-item-preview-table master-catalog-table">
          <thead><tr><th>Nama item</th><th>Kelompok</th><th>Satuan / jenis</th><th>Status</th><th class="num">Harga referensi</th><th>Aksi</th></tr></thead>
          <tbody id="masterCatalogRows"><tr><td colspan="6">Memuat data katalog...</td></tr></tbody>
        </table>
      </div>

      <div class="master-catalog-pagination">
        <p class="project-form-help" id="masterCatalogFootnote">Menunggu data katalog.</p>
        <div class="master-catalog-page-controls">
          <label>Baris
            <select id="masterCatalogPageSize"><option value="10">10</option><option value="20" selected>20</option><option value="50">50</option><option value="100">100</option></select>
          </label>
          <button type="button" class="button secondary" id="masterCatalogFirst" disabled>«</button>
          <button type="button" class="button secondary" id="masterCatalogPrev" disabled>‹</button>
          <div id="masterCatalogPageNumbers" class="master-catalog-page-numbers"></div><span id="masterCatalogPage" hidden>Halaman 1</span>
          <button type="button" class="button secondary" id="masterCatalogNext" disabled>›</button>
          <button type="button" class="button secondary" id="masterCatalogLast" disabled>»</button>
          <label>Ke
            <input id="masterCatalogJump" type="number" min="1" value="1">
          </label>
          <button type="button" class="button secondary" id="masterCatalogGo">Buka</button>
        </div>
      </div>
      <dialog id="masterCatalogDetail" class="detail-dialog">
        <div class="detail-shell">
          <div class="detail-head"><div><div class="eyebrow">Detail item</div><h2 id="masterCatalogDetailTitle">Detail item</h2><p id="masterCatalogDetailCode"></p></div><button type="button" class="button secondary" id="masterCatalogDetailClose">Tutup</button></div>
          <div id="masterCatalogDetailBody" class="detail-body master-catalog-detail-body"></div>
        </div>
      </dialog>
    </section>
    <section class="box master-source-box">
      <div class="master-step-heading"><span>01</span><div><h2>Ambil database operasional</h2><p>Unggah Excel tim apa adanya. RBCost mencocokkan setiap item ke daftar Mekari terbaru dari Notion.</p></div></div>
      <div class="master-source-controls">
        <label class="project-field" for="masterItemSource"><span>Jenis database</span><select id="masterItemSource"><option value="RUMAH">RUMAH</option><option value="KOST">KOST · hanya item baru</option></select></label>
        <label class="project-field" for="masterItemFile"><span>File Excel (.xlsx)</span><input id="masterItemFile" type="file" accept=".xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"></label>
      </div>
      <p class="project-form-help">Parser hanya membaca sheet <code>Raw</code>. Sheet RAB, FG, AHS, dan laporan lain tidak diproses.</p>
      <div id="masterItemStatus" class="master-import-status" aria-live="polite">Belum ada file dipilih.</div>
    </section>
    <section class="box master-analysis-box" id="masterItemAnalysis" hidden>
      <div class="master-step-heading"><span>02</span><div><h2>Hasil pembacaan</h2><p>Data dipisahkan menjadi identitas item, satuan, konversi, dan referensi harga.</p></div></div>
      <div class="stat-grid" id="masterItemStats"></div>
      <div class="master-item-note"><strong>Struktur satuan terdeteksi</strong><p>Satuan dasar berasal dari <code>Raw-baseQTY-UOM</code>. Satuan alternatif berasal dari <code>Raw-auxQTY-UOM</code>, dengan faktor konversi dari <code>RawNeededinAuxQty</code>. Harga Rencana, Input Harga, dan Aktual tetap terpisah.</p></div>
      <div id="masterMatchSection" hidden>
        <div class="master-step-heading master-step-heading-spaced"><span>03</span><div><h2>Cocokkan ke Mekari</h2><p>Nama, satuan, dan LV1 yang sama dicocokkan otomatis. Item lain perlu dipilih oleh peninjau. Upah, Subkon PM, dan Alat Aset tidak diimpor; pekerjaan Upah/Subkon PM ditulis langsung saat Pengajuan. Kategori mengikuti produk Mekari yang dipilih.</p></div></div>
        <div class="panel-filters"><label class="project-field"><span>Tampilkan</span><select id="masterMatchFilter"></select></label><button type="button" class="button secondary" id="masterMatchDownload">Unduh hasil (CSV)</button></div>
        <div class="table-wrap master-mapping-wrap"><table class="data-table project-table master-mapping-table master-match-table"><thead><tr><th>Item Excel</th><th>Harga aktual</th><th>Produk Mekari</th><th>Status</th><th>Aksi</th></tr></thead><tbody id="masterMatchRows"></tbody></table></div>
        <p class="project-form-help" id="masterMatchFootnote"></p>
        <datalist id="masterMatchProducts"></datalist>
      </div>
      <div id="masterCategorySection">
      <div class="master-step-heading master-step-heading-spaced"><span>03</span><div><h2>Mapping kategori sumber</h2><p>Setiap kombinasi kategori Excel perlu dipasangkan ke LV1/LV2 Mekari. Saran otomatis belum dianggap disetujui.</p></div></div>
      <div class="master-mapping-toolbar"><span id="masterMappingProgress">0 kategori dipetakan</span><button type="button" class="button secondary" id="masterAcceptSuggestions">Konfirmasi semua saran yang cocok</button></div>
      <div class="table-wrap master-mapping-wrap"><table class="data-table project-table master-mapping-table"><thead><tr><th>Kategori sumber Excel</th><th>Item</th><th>Tujuan LV1 / LV2 Mekari</th><th>Status</th><th>Aksi</th></tr></thead><tbody id="masterMappingRows"></tbody></table></div>
      </div>
      <div class="master-step-heading master-step-heading-spaced"><span>04</span><div><h2>Preview item</h2><p>Contoh hasil ekstraksi. Belum ada data yang ditulis ke database.</p></div></div>
      <div class="panel-filters"><label class="project-field panel-search"><span>Cari item</span><input id="masterItemSearch" type="search" placeholder="Cari kode, nama, atau kategori..."></label><label class="project-field"><span>Filter</span><select id="masterItemStatusFilter"><option value="all">Semua item</option><option value="issues">Perlu pemeriksaan</option><option value="missing-code">Kode lama kosong (opsional)</option><option value="unmapped">Kategori belum dipetakan</option><option value="alt-unit">Memiliki satuan alternatif</option><option value="ready">Tidak ada catatan & kategori terpetakan</option></select></label></div>
      <div class="table-wrap master-item-preview-wrap"><table class="data-table project-table master-item-preview-table"><thead><tr><th>No. item</th><th>Item & catatan pemeriksaan</th><th>Kategori sumber</th><th>Satuan dasar</th><th>Satuan alternatif / konversi</th><th>Harga rencana</th><th>Harga input</th><th>Harga aktual</th></tr></thead><tbody id="masterItemPreviewRows"></tbody></table></div>
      <p class="project-form-help" id="masterItemPreviewFootnote"></p>
      <div class="master-import-actions"><button type="button" class="button secondary" id="masterItemReset">Hapus hasil pembacaan</button></div>
      <div class="master-import-actions"><button type="button" class="button primary" id="masterItemImport" disabled>Import item siap</button><span id="masterItemImportStatus" class="project-form-help">Import terkunci sampai seluruh item lolos validasi.</span></div><p class="master-import-status master-import-status-warning">Database aktif sudah memiliki RPC impor Master Item V7.9 dan kolom excel_rows. Item hanya dapat diimpor setelah memiliki Mekari ID dan lolos validasi. Harga utama berasal dari RUMAH; import KOST hanya menambah item baru dan tidak mengubah item yang sudah ada.</p>
    </section>`;
}

export function loadDecisions() {
  try {
    const saved = JSON.parse(window.localStorage.getItem(MATCH_STORAGE_KEY) || '[]');
    return new Map(Array.isArray(saved) ? saved : []);
  } catch { return new Map(); }
}
export function saveDecisions(decisions) {
  try { window.localStorage.setItem(MATCH_STORAGE_KEY, JSON.stringify([...decisions])); return true; }
  catch { return false; }
}

/** Daftar produk Mekari terbaru dari Notion. Hanya untuk Admin. */
export async function fetchMekariProducts(state) {
  const { session } = await state.bridge.initialize();
  const response = await fetch('/api/mekari-products', {
    cache: 'no-store', headers: { authorization: 'Bearer ' + (session?.access_token || '') }
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !Array.isArray(data?.products)) {
    throw new Error(data?.error || 'Daftar produk Mekari tidak dapat dimuat.');
  }
  return data.products;
}

export function bindMasterItem(state) {
  if (!state.profile?.is_admin) return;
  const fileInput = document.getElementById('masterItemFile'), sourceSelect = document.getElementById('masterItemSource');
  const status = document.getElementById('masterItemStatus'), analysis = document.getElementById('masterItemAnalysis');
  const stats = document.getElementById('masterItemStats'), mappingRows = document.getElementById('masterMappingRows');
  const mappingProgress = document.getElementById('masterMappingProgress'), previewRows = document.getElementById('masterItemPreviewRows');
  const footnote = document.getElementById('masterItemPreviewFootnote');
  const searchInput = document.getElementById('masterItemSearch'), statusFilter = document.getElementById('masterItemStatusFilter');
  let searchTerm = '', selectedStatus = 'all', skippedRows = 0;
  let taxonomy = [], items = [], groups = [];
  let parsedItems = [], products = [], productsById = new Map(), fileName = '', matchFilter = 'todo', readToken = 0;
  let existingIds = null, existingError = '';
  const decisions = loadDecisions();
  const matchSection = document.getElementById('masterMatchSection'), categorySection = document.getElementById('masterCategorySection');
  const matchRows = document.getElementById('masterMatchRows'), matchFilterSelect = document.getElementById('masterMatchFilter');
  const matchFootnote = document.getElementById('masterMatchFootnote'), matchProducts = document.getElementById('masterMatchProducts');
  if (fileInput) fileInput.disabled = true;
  const confirmed = new Map();

  const catalogRows = document.getElementById('masterCatalogRows');
  const catalogStats = document.getElementById('masterCatalogStats');
  const catalogStatus = document.getElementById('masterCatalogStatus');
  const catalogSearch = document.getElementById('masterCatalogSearch');
  const catalogFilter = document.getElementById('masterCatalogFilter');
  const catalogFootnote = document.getElementById('masterCatalogFootnote');
  const catalogPageLabel = document.getElementById('masterCatalogPage');
  const catalogPrev = document.getElementById('masterCatalogPrev');
  const catalogNext = document.getElementById('masterCatalogNext');
  const catalogFirst = document.getElementById('masterCatalogFirst');
  const catalogLast = document.getElementById('masterCatalogLast');
  const catalogPageNumbers = document.getElementById('masterCatalogPageNumbers');
  const catalogPageSizeSelect = document.getElementById('masterCatalogPageSize');
  const catalogJump = document.getElementById('masterCatalogJump');
  const catalogGo = document.getElementById('masterCatalogGo');
  const catalogDetail = document.getElementById('masterCatalogDetail');
  const catalogDetailBody = document.getElementById('masterCatalogDetailBody');
  const catalogDetailTitle = document.getElementById('masterCatalogDetailTitle');
  const catalogDetailCode = document.getElementById('masterCatalogDetailCode');
  const catalogDetailClose = document.getElementById('masterCatalogDetailClose');
  const catalogReload = document.getElementById('masterCatalogReload');
  const catalogType = document.getElementById('masterCatalogType');
  const catalogSelectAll = document.getElementById('masterCatalogSelectAll');
  const catalogSelectAllLabel = document.getElementById('masterCatalogSelectAllLabel');
  const catalogSelected = document.getElementById('masterCatalogSelected');
  const catalogDeactivate = document.getElementById('masterCatalogDeactivate');
  const catalogActivate = document.getElementById('masterCatalogActivate');
  const catalogDelete = document.getElementById('masterCatalogDelete');

  let catalogItems = [];
  let catalogPage = 1;
  let catalogLoaded = false;
  let catalogLoading = false;
  let catalogPageSize = 20;
  let catalogSaving = false;
  const selectedIds = new Set();

  function getFilteredCatalog() {
    const query = (catalogSearch?.value || '').trim().toLocaleLowerCase('id-ID');
    const filter = catalogFilter?.value || 'all';

    return catalogItems.filter(item => {
      const haystack = [
        item.kode, item.nama, item.kelompok, item.subkelompok,
        item.satuan, item.jenis_item, item.excel_kode,
        item.mekari_item_id, item.mekari_kode_produk,
        item.mekari_nama_produk, item.mekari_lv1,
        item.mekari_lv2, item.mekari_lv3
      ].join(' ').toLocaleLowerCase('id-ID');

      const matchesSearch = !query || haystack.includes(query);
      const hasMekari = Boolean(String(item.mekari_item_id || '').trim());
      const matchesFilter =
        filter === 'all' ||
        (filter === 'active' && item.aktif === true) ||
        (filter === 'inactive' && item.aktif !== true) ||
        (filter === 'has-mekari' && hasMekari) ||
        (filter === 'no-mekari' && !hasMekari);

      return matchesSearch && matchesFilter && matchesItemType(item, catalogType?.value);
    });
  }

  function renderSelection(filtered = getFilteredCatalog()) {
    const count = value => value.toLocaleString('id-ID');
    const chosen = filtered.filter(item => selectedIds.has(item.id)).length;
    const toDeactivate = statusChangeTargets(catalogItems, selectedIds, false).length;
    const toActivate = statusChangeTargets(catalogItems, selectedIds, true).length;
    catalogSelectAll.checked = filtered.length > 0 && chosen === filtered.length;
    catalogSelectAll.indeterminate = chosen > 0 && chosen < filtered.length;
    catalogSelectAll.disabled = catalogSaving || !filtered.length;
    catalogSelectAllLabel.textContent = 'Pilih semua ' + count(filtered.length) + ' hasil';
    catalogSelected.textContent = selectedIds.size ? count(selectedIds.size) + ' item dipilih.' : 'Belum ada item dipilih.';
    catalogDeactivate.textContent = 'Nonaktifkan' + (toDeactivate ? ' (' + count(toDeactivate) + ')' : '');
    catalogActivate.textContent = 'Aktifkan' + (toActivate ? ' (' + count(toActivate) + ')' : '');
    catalogDeactivate.disabled = catalogSaving || !toDeactivate;
    catalogActivate.disabled = catalogSaving || !toActivate;
    // Terkunci bila pilihan memuat item Mekari, supaya tidak ada item yang diam-diam dilewati.
    const toDelete = deletableItems(catalogItems, selectedIds).length;
    const canDelete = toDelete > 0 && toDelete === selectedIds.size && toDelete <= DELETE_LIMIT;
    catalogDelete.textContent = 'Hapus' + (canDelete ? ' (' + count(toDelete) + ')' : '');
    catalogDelete.disabled = catalogSaving || !canDelete;
    const locked = selectedIds.size - toDelete;
    if (locked) catalogSelected.textContent += ' Hapus terkunci: ' + count(locked) + ' item Material/Purlog punya Mekari ID. Gunakan Nonaktifkan.';
    else if (toDelete > DELETE_LIMIT) catalogSelected.textContent += ' Hapus terkunci: maksimal ' + count(DELETE_LIMIT) + ' item sekaligus.';
  }

  async function deleteItems() {
    const targets = deletableItems(catalogItems, selectedIds);
    if (catalogSaving || !targets.length || targets.length !== selectedIds.size) return;
    const names = targets.slice(0, 15).map(item => '• ' + (item.nama || 'Tanpa nama') + ' (' + (item.satuan || '-') + ')').join('\n');
    const more = targets.length > 15 ? '\n• dan ' + (targets.length - 15).toLocaleString('id-ID') + ' item lainnya' : '';
    if (!window.confirm('HAPUS PERMANEN ' + targets.length.toLocaleString('id-ID') + ' item?\n\n' + names + more + '\n\nItem tidak bisa dikembalikan dari RBCost. Riwayat pengajuan tetap ada.')) return;

    catalogSaving = true;
    renderCatalog();
    catalogStatus.textContent = 'Menghapus item...';
    try {
      const result = await state.bridge.callRpc(RBC_RPC.HAPUS_PRODUK, { p_ids: targets.map(item => item.id) });
      if (result?.ok !== true) throw new Error('Penghapusan belum dapat dipastikan. Klik Muat ulang untuk memeriksanya.');
      const removed = new Set(targets.map(item => item.id));
      catalogItems = catalogItems.filter(item => !removed.has(item.id));
      selectedIds.clear();
      catalogStatus.textContent = targets.length.toLocaleString('id-ID') + ' item dihapus.';
    } catch (error) {
      const message = error?.message || 'Item gagal dihapus.';
      catalogStatus.textContent = /could not find the function|PGRST202/i.test(message)
        ? 'Fungsi hapus belum terpasang di database. Jalankan migration 20261231120000_delete_non_mekari_items.sql.' : message;
    } finally {
      catalogSaving = false;
      renderCatalog();
      showNotice(catalogStatus.textContent);
    }
  }

  async function changeItemStatus(ids, active) {
    if (catalogSaving) return;
    const targets = statusChangeTargets(catalogItems, ids, active);
    if (!targets.length) return;
    const names = targets.slice(0, 5).map(item => '• ' + (item.nama || 'Tanpa nama')).join('\n');
    const more = targets.length > 5 ? '\n• dan ' + (targets.length - 5).toLocaleString('id-ID') + ' item lainnya' : '';
    const effect = active
      ? 'Item akan bisa dipilih lagi di Pengajuan.'
      : 'Item tidak bisa dipilih lagi di Pengajuan. Riwayat lama tetap ada, dan item bisa diaktifkan lagi.';
    if (!window.confirm((active ? 'Aktifkan ' : 'Nonaktifkan ') + targets.length.toLocaleString('id-ID') + ' item?\n\n' + names + more + '\n\n' + effect)) return;

    catalogSaving = true;
    renderCatalog();
    catalogStatus.textContent = 'Menyimpan status item...';
    try {
      const result = await state.bridge.callRpc(RBC_RPC.UBAH_STATUS_PRODUK, { p_ids: targets.map(item => item.id), p_aktif: active });
      if (result?.ok !== true) throw new Error('Status item belum dapat dipastikan. Klik Muat ulang untuk memeriksanya.');
      const changed = new Set(targets.map(item => item.id));
      catalogItems = catalogItems.map(item => changed.has(item.id) ? { ...item, aktif: active } : item);
      selectedIds.clear();
      catalogStatus.textContent = targets.length.toLocaleString('id-ID') + ' item ' + (active ? 'diaktifkan.' : 'dinonaktifkan.');
    } catch (error) {
      const message = error?.message || 'Status item gagal disimpan.';
      catalogStatus.textContent = /could not find the function|PGRST202/i.test(message)
        ? 'Fungsi ubah status belum terpasang di database. Jalankan migration 20261231110000_toggle_master_item_status.sql.' : message;
    } finally {
      catalogSaving = false;
      renderCatalog();
      showNotice(catalogStatus.textContent);
    }
  }

  function renderCatalog() {
    const filtered = getFilteredCatalog();
    const totalPages = Math.max(1, Math.ceil(filtered.length / catalogPageSize));
    catalogPage = Math.min(catalogPage, totalPages);

    const start = (catalogPage - 1) * catalogPageSize;
    const pageItems = filtered.slice(start, start + catalogPageSize);
    const activeCount = catalogItems.filter(item => item.aktif === true).length;
    const mekariCount = catalogItems.filter(
      item => Boolean(String(item.mekari_item_id || '').trim())
    ).length;

    catalogStats.innerHTML = [
      ['Total item', catalogItems.length],
      ['Item aktif', activeCount],
      ['Memiliki Mekari ID', mekariCount],
      ['Belum memiliki Mekari ID', catalogItems.length - mekariCount]
    ].map(([label, value]) =>
      '<div><span>' + esc(label) + '</span><strong>' +
      Number(value).toLocaleString('id-ID') + '</strong></div>'
    ).join('');

    catalogRows.innerHTML = renderCatalogRows(pageItems, catalogItems, selectedIds);
    if (catalogSaving) catalogRows.querySelectorAll('input,button').forEach(control => { control.disabled = true; });
    renderSelection(filtered);
    const shownFrom = filtered.length ? start + 1 : 0;
    const shownTo = Math.min(start + catalogPageSize, filtered.length);

    catalogFootnote.textContent =
      'Menampilkan ' + shownFrom.toLocaleString('id-ID') + '–' +
      shownTo.toLocaleString('id-ID') + ' dari ' +
      filtered.length.toLocaleString('id-ID') +
      ' item hasil pencarian. Total database: ' +
      catalogItems.length.toLocaleString('id-ID') + ' item.';

    catalogPageLabel.textContent = 'Halaman ' + catalogPage + ' dari ' + totalPages;
    catalogPrev.disabled = catalogPage <= 1;
    catalogNext.disabled = catalogPage >= totalPages;
    catalogFirst.disabled = catalogPage <= 1;
    catalogLast.disabled = catalogPage >= totalPages;
    catalogJump.max = String(totalPages);
    catalogJump.value = String(catalogPage);
    const pages = [];
    const firstPage = Math.max(1, Math.min(catalogPage - 2, totalPages - 4));
    const lastPage = Math.min(totalPages, firstPage + 4);
    for (let page = firstPage; page <= lastPage; page += 1) {
      pages.push('<button type="button" class="button secondary master-page-number' +
        (page === catalogPage ? ' active' : '') + '" data-page="' + page +
        '" aria-current="' + (page === catalogPage ? 'page' : 'false') + '">' + page + '</button>');
    }
    catalogPageNumbers.innerHTML = pages.join('');
  }

  async function loadCatalog() {
    if (catalogLoading) return;
    catalogLoading = true;
    catalogReload.disabled = true;
    catalogStatus.textContent = 'Mengambil data katalog dari database...';

    try {
      const result = await state.bridge.callRpc(
        RBC_RPC.DAFTAR_PRODUK_ADMIN,
        { p_cari: '' }
      );

      if (!Array.isArray(result)) {
        throw new Error('Format data katalog tidak sesuai. RPC harus mengembalikan array JSON.');
      }

      catalogItems = result;
      selectedIds.clear();
      catalogLoaded = true;
      catalogPage = 1;
      renderCatalog();
      catalogStatus.textContent =
        result.length === CATALOG_ROW_LIMIT
          ? 'Hanya 1.000 item pertama yang tampil. Jalankan migration 20261231110000_toggle_master_item_status.sql untuk melihat semuanya.'
          : 'Katalog berhasil dimuat dari database RBCost.';
    } catch (error) {
      catalogStatus.textContent = error?.message || 'Gagal mengambil data katalog.';
      if (!catalogLoaded) {
        catalogRows.innerHTML = '<tr><td colspan="6">Data katalog gagal dimuat.</td></tr>';
        catalogFootnote.textContent = 'Periksa koneksi, hak akses Admin, dan RPC katalog.';
      }
      showNotice(catalogStatus.textContent);
    } finally {
      catalogLoading = false;
      catalogReload.disabled = false;
    }
  }

  // Pilihan dikosongkan saat hasil berubah, supaya item yang tidak terlihat tidak ikut diubah.
  catalogSearch?.addEventListener('input', () => {
    selectedIds.clear();
    catalogPage = 1;
    renderCatalog();
  });

  [catalogFilter, catalogType].forEach(select => select?.addEventListener('change', () => {
    selectedIds.clear();
    catalogPage = 1;
    renderCatalog();
  }));

  catalogSelectAll?.addEventListener('change', () => {
    getFilteredCatalog().forEach(item => catalogSelectAll.checked ? selectedIds.add(item.id) : selectedIds.delete(item.id));
    renderCatalog();
  });
  catalogRows?.addEventListener('change', event => {
    const id = event.target.dataset?.catalogSelect;
    if (!id) return;
    if (event.target.checked) selectedIds.add(id); else selectedIds.delete(id);
    renderSelection();
  });
  catalogRows?.addEventListener('click', event => {
    const id = event.target.closest('button[data-catalog-toggle]')?.dataset.catalogToggle;
    const item = id && catalogItems.find(entry => entry.id === id);
    if (item) changeItemStatus(new Set([id]), item.aktif !== true);
  });
  catalogDeactivate?.addEventListener('click', () => changeItemStatus(selectedIds, false));
  catalogActivate?.addEventListener('click', () => changeItemStatus(selectedIds, true));
  catalogDelete?.addEventListener('click', deleteItems);

  catalogPrev?.addEventListener('click', () => {
    if (catalogPage > 1) {
      catalogPage -= 1;
      renderCatalog();
    }
  });

  catalogNext?.addEventListener('click', () => {
    const totalPages = Math.max(1, Math.ceil(getFilteredCatalog().length / catalogPageSize));
    if (catalogPage < totalPages) { catalogPage += 1; renderCatalog(); }
  });
  catalogFirst?.addEventListener('click', () => { catalogPage = 1; renderCatalog(); });
  catalogLast?.addEventListener('click', () => {
    catalogPage = Math.max(1, Math.ceil(getFilteredCatalog().length / catalogPageSize));
    renderCatalog();
  });
  catalogPageNumbers?.addEventListener('click', event => {
    const button = event.target.closest('button[data-page]');
    if (!button) return;
    catalogPage = Number(button.dataset.page);
    renderCatalog();
  });
  catalogPageSizeSelect?.addEventListener('change', () => {
    catalogPageSize = Number(catalogPageSizeSelect.value) || 20;
    catalogPage = 1;
    renderCatalog();
  });
  catalogGo?.addEventListener('click', () => {
    const totalPages = Math.max(1, Math.ceil(getFilteredCatalog().length / catalogPageSize));
    const target = Number(catalogJump.value);
    if (Number.isInteger(target) && target >= 1 && target <= totalPages) {
      catalogPage = target;
      renderCatalog();
    } else {
      catalogJump.value = String(catalogPage);
    }
  });
  catalogRows?.addEventListener('click', event => {
    const button = event.target.closest('button[data-catalog-index]');
    if (!button) return;
    const item = catalogItems[Number(button.dataset.catalogIndex)];
    if (!item) return;
    const category = [item.mekari_lv1, item.mekari_lv2, item.mekari_lv3].filter(Boolean).join(' › ') || '—';
    const fields = [
      ['Nama operasional', item.nama], ['Kode internal', item.kode],
      ['Kelompok', [item.kelompok, item.subkelompok].filter(Boolean).join(' › ')],
      ['Satuan', item.satuan], ['Jenis item', CATALOG_TYPE[item.jenis_item] || item.jenis_item],
      ['Harga referensi', currency(item.harga_referensi)],
      ['Status', item.aktif === true ? 'Aktif' : 'Nonaktif'],
      ['Mekari Item ID', item.mekari_item_id], ['Kode produk Mekari', item.mekari_kode_produk],
      ['Nama produk Mekari', item.mekari_nama_produk], ['Kategori Mekari', category],
      ['Satuan Mekari', item.mekari_satuan], ['Kode Excel (referensi lama)', item.excel_kode],
      ['Jumlah baris Excel', item.excel_rows]
    ];
    catalogDetailTitle.textContent = item.nama || 'Tanpa nama';
    catalogDetailCode.textContent = item.kode || 'Tanpa kode';
    catalogDetailBody.innerHTML = fields.map(([label, value]) =>
      '<div class="master-detail-field"><span>' + esc(label) + '</span><strong>' +
      esc(value === null || value === undefined || value === '' ? '—' : value) +
      '</strong></div>').join('');
    if (!catalogDetail.open) catalogDetail.showModal();
  });
  catalogDetailClose?.addEventListener('click', () => catalogDetail.close());
  catalogDetail?.addEventListener('click', event => {
    if (event.target === catalogDetail) catalogDetail.close();
  });

  catalogReload?.addEventListener('click', loadCatalog);

  loadCatalog();


  async function loadTaxonomy() {
    const response = await fetch('./data/mekari-taxonomy.json', { cache: 'no-cache' });
    if (!response.ok) throw new Error('Referensi kategori Mekari tidak dapat dimuat.');
    const data = await response.json(); taxonomy = Array.isArray(data.paths) ? data.paths : [];
  }
  function renderMappings() {
    const paths = [...new Map(taxonomy.filter(p => p.lv2).map(p => [p.lv1 + '¦' + p.lv2, {lv1:p.lv1,lv2:p.lv2}])).values()]
      .sort((a,b) => a.lv1.localeCompare(b.lv1,'id') || a.lv2.localeCompare(b.lv2,'id'));
    mappingRows.innerHTML = groups.map(group => {
      const bypass = isSingleLevelSource(group), saved = confirmed.get(group.key), suggestedKey = group.suggested ? group.suggested.lv1 + '¦' + group.suggested.lv2 : '';
      const current = saved ? saved.lv1 + '¦' + saved.lv2 : suggestedKey;
      const options = ['<option value="">Pilih kategori Mekari...</option>', ...paths.map(p => {
        const value=p.lv1+'¦'+p.lv2;
        return '<option value="'+esc(value)+'"'+(value===current?' selected':'')+'>'+esc(p.lv1+' › '+p.lv2)+'</option>';
      })].join('');
      const label=[group.raw_lv1,group.raw_lv2,group.raw_lv3].filter(Boolean).join(' › ');
      if (bypass) {
        const target = canonicalLv1(group.raw_lv1).toUpperCase();
        confirmed.set(group.key, { lv1: target, lv2: null, automatic: true });
        return `<tr><td><strong>${esc(label || '(kategori kosong)')}</strong><small>LV2/LV3 sumber diabaikan sesuai aturan ${esc(target)}.</small></td><td>${group.count.toLocaleString('id-ID')}</td><td><strong>${esc(target)}</strong></td><td><span class="tag closed">Otomatis · tanpa mapping</span></td><td>—</td></tr>`;
      }
      return `<tr><td><strong>${esc(label || '(kategori kosong)')}</strong><small>${group.suggested ? 'Saran: '+esc(group.suggested.lv1+' › '+group.suggested.lv2) : 'Tidak ada kecocokan otomatis'}</small></td><td>${group.count.toLocaleString('id-ID')}</td><td><select class="master-map-select" aria-label="Kategori tujuan">${options}</select></td><td>${confirmed.has(group.key)?'<span class="tag closed">Dikonfirmasi</span>':'<span class="tag wait">Belum dikonfirmasi</span>'}</td><td><button type="button" class="button secondary master-map-confirm" data-group-key="${esc(group.key)}">${confirmed.has(group.key)?'Ubah':'Konfirmasi'}</button></td></tr>`;
    }).join('');
    mappingProgress.textContent=confirmed.size+' dari '+groups.length+' kombinasi kategori dikonfirmasi';
  }
  async function loadExistingIds() {
    return existingMekariIds(await state.bridge.callRpc(RBC_RPC.DAFTAR_PRODUK_ADMIN, { p_cari: '' }));
  }
  async function refreshExistingIds() {
    existingIds = null; existingError = '';
    if (!isKostSource(sourceSelect.value, fileName)) return;
    try { existingIds = await loadExistingIds(); }
    catch (error) { existingError = error?.message || 'Daftar item RBCost tidak dapat dibaca.'; }
  }
  function refreshMatches() {
    items = products.length ? applyMekariMatches(parsedItems, products, decisions) : parsedItems;
    groups = buildGroups(items, taxonomy);
    renderPreview();
  }
  function matchGroups() {
    const is = (...names) => item => names.includes(item.match_status);
    return [
      ['todo', 'Perlu ditinjau', is('review', 'none', 'invalid')], ['confirmed', 'Dipilih peninjau', is('confirmed')],
      ['create', 'Buat di Mekari', is('create')], ['skip', 'Dilewati', is('skip')],
      ['auto', 'Cocok otomatis / ID dari file', is('exact', 'file')],
      ['excluded', 'Tidak diimpor (Upah, Subkon, Alat Aset)', is('excluded')]
    ];
  }
  function renderMatches() {
    matchSection.hidden = !products.length;
    categorySection.hidden = products.length > 0;
    if (!products.length) return;
    const options = matchGroups();
    matchFilterSelect.innerHTML = options.map(([key, label, test]) =>
      '<option value="'+key+'"'+(key===matchFilter?' selected':'')+'>'+esc(label)+' ('+items.filter(test).length.toLocaleString('id-ID')+')</option>').join('');
    const shown = items.filter(options.find(([key]) => key === matchFilter)[2]);
    matchRows.innerHTML = shown.slice(0, MATCH_ROW_LIMIT).map(item => {
      const reviewable = ['review', 'none', 'confirmed', 'create', 'skip'].includes(item.match_status);
      const decided = ['confirmed', 'create', 'skip'].includes(item.match_status);
      const candidates = item.match_candidates || [];
      const chosen = item.mekari_item_id ? productsById.get(item.mekari_item_id) : null;
      const picker = decided || !reviewable ? '' :
        (candidates.length ? '<select class="master-map-select master-match-candidate" aria-label="Saran produk Mekari"><option value="">Pilih saran...</option>'
          + candidates.map(c => '<option value="'+esc(c.product.id)+'">'+Math.round(c.score*100)+'% · '+esc(c.product.nama)+' ['+esc(c.product.satuan)+']</option>').join('')+'</select>' : '')
        + '<input class="master-map-select master-match-search" type="search" list="masterMatchProducts" placeholder="Atau cari di daftar Mekari..." aria-label="Cari produk Mekari">'
        + '<div class="master-match-warning" aria-live="polite"></div>';
      const productHtml = item.mekari_item_id
        ? '<strong>'+esc(item.mekari_nama_produk)+'</strong><small>'+esc([item.mekari_item_id, item.mekari_satuan, item.mekari_lv1, item.mekari_lv2].filter(Boolean).join(' · '))+'</small>'
          + (chosen && item.match_status === 'confirmed' ? '<div class="master-match-warning">'+esc(describeMatchDifferences(item, chosen).join(' · '))+'</div>' : '')
        : picker || '—';
      const button = (action, label) => '<button type="button" class="button secondary" data-match-action="'+action+'">'+label+'</button>';
      const actions = decided ? button('undo', 'Ubah') : reviewable ? button('pick', 'Pakai')+button('create', 'Buat di Mekari')+button('skip', 'Lewati') : '—';
      const tag = ['exact', 'file', 'confirmed'].includes(item.match_status) ? 'closed' : ['skip', 'excluded'].includes(item.match_status) ? 'cancelled' : 'wait';
      return '<tr data-source-row="'+item.source_row+'"><td><strong>'+esc(item.nama)+'</strong><small>Baris '+item.source_row+' · '+esc([item.base_uom, item.raw_lv1, item.raw_lv2].filter(Boolean).join(' · '))+'</small></td>'
        + '<td>'+currency(item.actual_price)+'</td><td>'+productHtml+'</td><td><span class="tag '+tag+'">'+esc(MATCH_LABELS[item.match_status] || '—')+'</span>'
        + (item.match_status === 'invalid' ? '<small>'+esc(item.issues.join('; '))+'</small>' : '')+'</td><td class="master-match-actions">'+actions+'</td></tr>';
    }).join('') || '<tr><td colspan="5">Tidak ada item pada kelompok ini.</td></tr>';
    matchFootnote.textContent = 'Menampilkan '+Math.min(shown.length, MATCH_ROW_LIMIT).toLocaleString('id-ID')+' dari '+shown.length.toLocaleString('id-ID')
      + ' item. Keputusan tersimpan di browser ini dan dipakai lagi untuk item yang sama.';
  }
  function selectedProduct(row) {
    const typed = row.querySelector('.master-match-search')?.value.trim() || '';
    if (typed) return productsById.get(typed.split(' · ')[0]) || null;
    return productsById.get(row.querySelector('.master-match-candidate')?.value || '') || null;
  }
  function renderPreview() {
    const skippedCount = skippedRows;
    const withAlt=items.filter(i=>i.aux_uom).length, issueCount=items.filter(i=>i.issues.length).length;
    const importGroups = buildImportPayload(items, confirmed);
    const missingIdRows = items.filter(item => !item.mekari_item_id && !isExcludedLv1(item.raw_lv1)).length;
    const kost = isKostSource(sourceSelect.value, fileName);
    const held = importGroups.filter(x => x.issues.length).length;
    const readyCount = importGroups.length - held;
    stats.innerHTML=[['Baris Excel terbaca',items.length],['Mekari ID unik',importGroups.length],['Siap import',readyCount],['ID ditahan',held],['Baris tanpa ID',missingIdRows]]
      .map(([label,value])=>'<div><span>'+esc(label)+'</span><strong>'+Number(value).toLocaleString('id-ID')+'</strong></div>').join('');
    const filtered = items.filter(item => {
      const haystack = [item.kode,item.nama,item.raw_lv1,item.raw_lv2,item.raw_lv3,item.base_uom,item.aux_uom].join(' ').toLocaleLowerCase('id-ID');
      const matchesSearch = !searchTerm || haystack.includes(searchTerm);
      const singleLevel = item.category_source === 'mekari' || isSingleLevelSource(item), mapped = singleLevel || confirmed.has(sourceGroupKey(item));
      const matchesStatus = selectedStatus === 'all' || (selectedStatus === 'issues' && item.issues.length > 0) || (selectedStatus === 'missing-code' && !item.kode) || (selectedStatus === 'unmapped' && !singleLevel && !mapped) || (selectedStatus === 'alt-unit' && !!item.aux_uom) || (selectedStatus === 'ready' && item.issues.length === 0 && mapped);
      return matchesSearch && matchesStatus;
    });
    previewRows.innerHTML=filtered.map((item,index)=>{
      const category=[item.raw_lv1,item.raw_lv2,item.raw_lv3].filter(Boolean).join(' › ');
      const unit=item.aux_uom?(item.aux_qty??'—')+' '+esc(item.aux_uom)+' = '+(item.raw_neededin_aux_qty??'—')+' '+esc(item.base_uom)+(item.qty_per_aux?' <small>(1 '+esc(item.aux_uom)+' = '+item.qty_per_aux.toLocaleString('id-ID',{maximumFractionDigits:4})+' '+esc(item.base_uom)+')</small>':''):'—';
      const issueText=item.issues.length?'<span class="master-item-issue-text">'+esc(item.issues.join('; '))+'</span>':'<span class="master-item-no-issue">'+(item.aux_placeholder?'Qty alternatif kosong, memakai 1':'Tidak ada catatan')+'</span>';
      return `<tr class="${item.issues.length?'master-row-invalid':''}"><td><strong>${index+1}</strong><small>Baris Excel: ${item.source_row}</small></td><td><strong>${esc(item.kode||'Tanpa kode lama (opsional)')}</strong><small>${esc(item.nama)}</small><div class="master-item-inline-issue"><span class="master-item-issue-label">Pemeriksaan</span>${issueText}</div></td><td>${esc(category)}</td><td>${esc(item.base_uom)}</td><td>${unit}</td><td>${currency(item.planned_price)}</td><td>${currency(item.input_price)}</td><td>${currency(item.actual_price)}</td></tr>`;
    }).join('');
    footnote.textContent='Menampilkan '+filtered.length.toLocaleString('id-ID')+' dari '+items.length.toLocaleString('id-ID')+' baris Excel. '+skippedCount.toLocaleString('id-ID')+' baris dilewati. Import menggabungkan baris dengan Mekari ID yang sama.';
    status.textContent='Berhasil membaca '+sourceSelect.value+': '+items.length.toLocaleString('id-ID')+' baris dari sheet Raw.';
    const importButton = document.getElementById('masterItemImport');
    const importStatus = document.getElementById('masterItemImportStatus');
    const ready = kost && !existingIds ? [] : selectImportable(importGroups, kost ? existingIds : null);
    if (importButton) importButton.disabled = ready.length === 0;
    if (importStatus) importStatus.textContent = kost
      ? (existingIds
        ? ready.length.toLocaleString('id-ID')+' item baru siap diimport. '+(readyCount-ready.length).toLocaleString('id-ID')+' item sudah ada di RBCost dan tidak diubah, termasuk harganya.'
        : 'Import KOST belum tersedia: '+(existingError || 'memeriksa item yang sudah ada...'))
      : (held || missingIdRows)
      ? ready.length.toLocaleString('id-ID')+' ID siap diimport; '+held.toLocaleString('id-ID')+' ID ditahan dan '+missingIdRows.toLocaleString('id-ID')+' baris tanpa ID tidak ikut dikirim.'
      : ready.length.toLocaleString('id-ID')+' ID unik lolos validasi. Import akan upsert berdasarkan Mekari ID.';
    analysis.hidden=false; renderMatches(); renderMappings();
  }
  function reset() { readToken+=1; parsedItems=[]; products=[]; productsById=new Map(); existingIds=null; existingError=''; fileName=''; matchFilter='todo'; items=[]; groups=[]; skippedRows=0; confirmed.clear(); searchTerm=''; selectedStatus='all'; if(searchInput)searchInput.value=''; if(statusFilter)statusFilter.value='all'; fileInput.value=''; analysis.hidden=true; status.textContent='Belum ada file dipilih.'; }
  searchInput?.addEventListener('input', () => { searchTerm = searchInput.value.trim().toLocaleLowerCase('id-ID'); renderPreview(); });
  statusFilter?.addEventListener('change', () => { selectedStatus = statusFilter.value; renderPreview(); });
  fileInput?.addEventListener('change',async()=>{
    const file=fileInput.files?.[0]; if(!file)return;
    if(!window.XLSX){status.textContent='Library pembaca Excel belum termuat. Muat ulang halaman.';return;}
    const token=(readToken+=1);
    status.textContent='Membaca workbook...';
    try {
      const workbook=XLSX.read(await file.arrayBuffer(),{type:'array',cellDates:true});
      if(token!==readToken)return;
      const parsed=parseWorkbookRows(workbook); parsedItems=parsed.items; skippedRows=parsed.skipped.length; confirmed.clear();
      fileName=file.name; matchFilter='todo'; products=[]; productsById=new Map();
      if(/kost/i.test(fileName))sourceSelect.value='KOST';
      status.textContent='Mengambil daftar produk Mekari dari Notion...';
      let productError='';
      try { products=await fetchMekariProducts(state); }
      catch(error) { productError=error?.message||'Daftar produk Mekari tidak dapat dimuat.'; }
      await refreshExistingIds();
      if(token!==readToken)return;
      productsById=new Map(products.map(p=>[String(p.id),p]));
      matchProducts.innerHTML=products.filter(p=>!isExcludedLv1(p.lv1)&&!isExcludedLv1(p.nama)).map(p=>'<option value="'+esc(p.id+' · '+p.nama+' ['+p.satuan+']')+'"></option>').join('');
      refreshMatches();
      if(productError){
        status.textContent+=' Pencocokan Mekari tidak tersedia: '+productError+' Item tanpa Mekari ID tidak dapat diimpor.';
        showNotice(productError);
      } else status.textContent+=' Dicocokkan dengan '+products.length.toLocaleString('id-ID')+' produk Mekari.';
    } catch(error) { if(token!==readToken)return; reset(); status.textContent=error?.message||'Workbook gagal dibaca.'; showNotice(status.textContent); }
  });
  sourceSelect?.addEventListener('change', async () => {
    if (!parsedItems.length) return;
    const token = readToken;
    existingIds = null; existingError = '';
    renderPreview();
    await refreshExistingIds();
    if (token === readToken) renderPreview();
  });
  matchFilterSelect?.addEventListener('change', () => { matchFilter = matchFilterSelect.value; renderMatches(); });
  matchRows?.addEventListener('input', event => {
    const row = event.target.closest('tr[data-source-row]'); if (!row) return;
    if (event.target.matches('.master-match-candidate')) { const search = row.querySelector('.master-match-search'); if (search) search.value = ''; }
    const item = items.find(x => x.source_row === Number(row.dataset.sourceRow)), product = selectedProduct(row);
    const warning = row.querySelector('.master-match-warning');
    if (warning) warning.textContent = item && product ? describeMatchDifferences(item, product).join(' · ') : '';
  });
  matchRows?.addEventListener('click', event => {
    const button = event.target.closest('[data-match-action]'); if (!button) return;
    const row = button.closest('tr'), item = items.find(x => x.source_row === Number(row.dataset.sourceRow)); if (!item) return;
    const action = button.dataset.matchAction, key = matchItemKey(item);
    if (action === 'undo') decisions.delete(key);
    else if (action === 'pick') {
      const product = selectedProduct(row);
      if (!product) { showNotice('Pilih saran atau produk dari daftar Mekari terlebih dahulu.'); return; }
      if (isExcludedLv1(product.lv1) || isExcludedLv1(product.nama)) { showNotice('Upah/Subkon PM tidak disimpan sebagai item.'); return; }
      decisions.set(key, { action, id: String(product.id) });
    } else decisions.set(key, { action });
    if (!saveDecisions(decisions)) showNotice('Keputusan berlaku sekarang, tetapi tidak dapat disimpan di browser ini. Unduh CSV sebagai cadangan.');
    refreshMatches();
  });
  document.getElementById('masterMatchDownload')?.addEventListener('click', () => {
    const url = URL.createObjectURL(new Blob([buildMatchCsv(items)], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url; link.download = 'hasil-pencocokan-' + sourceSelect.value + '.csv'; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  mappingRows?.addEventListener('click',event=>{
    const button=event.target.closest('.master-map-confirm'); if(!button)return;
    const group=groups.find(g=>g.key===button.dataset.groupKey), select=button.closest('tr')?.querySelector('.master-map-select');
    if(!group||!select?.value){showNotice('Pilih kategori LV1 dan LV2 Mekari terlebih dahulu.');return;}
    const [lv1,lv2]=select.value.split('¦'); confirmed.set(group.key,{lv1,lv2}); renderMappings();
  });
  document.getElementById('masterAcceptSuggestions')?.addEventListener('click',()=>{
    let count=0; for(const group of groups)if(group.suggested&&!confirmed.has(group.key)){confirmed.set(group.key,group.suggested);count++;}
    renderMappings(); showNotice(count?count+' saran kategori dikonfirmasi.':'Tidak ada saran baru yang dapat dikonfirmasi.');
  });
  document.getElementById('masterItemReset')?.addEventListener('click',reset);
  document.getElementById('masterItemImport')?.addEventListener('click', async () => {
    const button = document.getElementById('masterItemImport');
    const importStatus = document.getElementById('masterItemImportStatus');
    const kost = isKostSource(sourceSelect.value, fileName);
    if (kost) {
      // Diperiksa ulang tepat sebelum import agar harga RUMAH tidak tertimpa.
      button.disabled = true;
      await refreshExistingIds();
      renderPreview();
      if (!existingIds) { showNotice(existingError); return; }
    }
    const allGroups = buildImportPayload(items, confirmed);
    const heldCount = allGroups.filter(item => item.issues.length).length;
    const missingIdRows = items.filter(item => !item.mekari_item_id && !isExcludedLv1(item.raw_lv1)).length;
    const payload = selectImportable(allGroups, kost ? existingIds : null).map(({issues, ...item}) => item);
    if (!payload.length) {
      showNotice('Belum ada Mekari ID yang lolos validasi untuk diimport.');
      return;
    }
    if (!window.confirm(kost ? 'Tambahkan '+payload.length.toLocaleString('id-ID')+' item baru dari KOST? Item yang sudah ada di RBCost tidak diubah, termasuk harganya.' : 'Import '+payload.length.toLocaleString('id-ID')+' Mekari ID unik ke RBCost? '+heldCount.toLocaleString('id-ID')+' ID bermasalah dan '+missingIdRows.toLocaleString('id-ID')+' baris tanpa ID akan ditahan. Data lama di luar ID ini tidak akan dihapus.')) return;
    button.disabled = true;
    importStatus.textContent = 'Mengirim import ke database...';
    try {
      const result = await state.bridge.callRpc(RBC_RPC.IMPORT_MASTER_ITEM_V79, { p_items: payload });
      importStatus.textContent = 'Import selesai: '+Number(result?.baru || 0).toLocaleString('id-ID')+' baru, '+Number(result?.diperbarui || 0).toLocaleString('id-ID')+' diperbarui. '+heldCount.toLocaleString('id-ID')+' ID dan '+missingIdRows.toLocaleString('id-ID')+' baris tanpa ID tetap ditahan.';
      showNotice(importStatus.textContent);
      await loadCatalog();
    } catch (error) {
      importStatus.textContent = error?.message || 'Import gagal.';
      showNotice(importStatus.textContent);
    } finally {
      button.disabled = false;
    }
  });
  loadTaxonomy().then(() => {
    if (fileInput) fileInput.disabled = false;
    status.textContent = 'Referensi kategori Mekari siap. Pilih file Excel untuk mulai membaca.';
  }).catch(error=>{status.textContent=error?.message||'Referensi kategori gagal dimuat.';showNotice(status.textContent);});
}
