/**
 * Aturan membaca budget dari Excel RAP. Murni: tanpa DOM, fetch, atau database.
 *
 * Material dan Subkon Purlog masuk ke kategori Mekari 3 level. Upah dan Subkon PM masing-masing
 * satu kategori. Item dengan qty 0 dilewati. Budget hanya boleh disimpan jika jumlahnya sama
 * dengan total di Excel dan semua item bernilai sudah punya kategori.
 */
import { createMekariIndex, matchExcelItem, matchItemKey, matchLv1Key, matchUnitKey } from './item-matching-rules.js';

export const BUDGET_TYPES = {
  MATERIAL: { jenis: 'material', label: 'Material' },
  'SUBKON PURLOG': { jenis: 'subkon_qc', label: 'Subkon Purlog' },
  UPAH: { jenis: 'upah', label: 'Upah' },
  'SUBKON PM': { jenis: 'subkon_pm', label: 'Subkon PM' }
};
/** Selisih pembulatan yang masih dianggap sama, dalam Rupiah per sheet. */
export const BUDGET_TOTAL_TOLERANCE = 1;

export const roundMoney = (value) => Math.round((Number(value) + Number.EPSILON) * 100) / 100;
const isBudgetNumber = (value) => typeof value === 'number' && Number.isFinite(value);
const budgetText = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

/** Nama keramik diganti per proyek, tetapi kodenya tetap: "lantai L9", "dinding D5". */
export function tileCodeKey(name) {
  const match = /keramik\s*\/\s*ht\s+(?:utk\s+|untuk\s+)?(lantai|dinding)\b[\s.]*kode\s*:\s*([a-z]\d+)/i.exec(budgetText(name));
  return match ? (match[1] + ' ' + match[2]).toUpperCase() : '';
}

/**
 * Membaca satu sheet rencana. `columns` adalah indeks kolom nama, qty, satuan, harsat, subtotal.
 * Baris kelompok tidak punya qty: "MATERIAL" adalah kelompok utama, "A. Pasir Batu" subkelompok.
 */
export function readBudgetRows(rows, headerIndex, columns, sheet) {
  const items = [], issues = [];
  let group = null, section = '', groupName = '', computed = 0;
  const declared = rows.slice(0, headerIndex).flat().find(isBudgetNumber) ?? null;
  for (let i = headerIndex + 1; i < rows.length; i += 1) {
    const row = rows[i] || [], nama = budgetText(row[columns.nama]);
    const qtyCell = row[columns.qty], subtotalCell = row[columns.subtotal], priceCell = row[columns.harsat];
    const at = `${sheet} baris ${i + 1}`;
    if (qtyCell === null || qtyCell === undefined || qtyCell === '') {
      if (isBudgetNumber(subtotalCell) && subtotalCell !== 0) issues.push(`${at}: ada nilai tanpa qty.`);
      if (!nama) continue;
      if (/^[A-Z]{1,2}\.\s*/.test(nama)) section = nama.replace(/^[A-Z]{1,2}\.\s*/, '');
      else { groupName = nama; group = BUDGET_TYPES[matchLv1Key(nama)] || null; section = ''; }
      continue;
    }
    if (!isBudgetNumber(qtyCell)) { issues.push(`${at}: qty "${budgetText(qtyCell)}" bukan angka.`); continue; }
    if (qtyCell < 0) { issues.push(`${at}: qty negatif.`); continue; }
    if (qtyCell === 0 && !(isBudgetNumber(subtotalCell) && subtotalCell !== 0)) continue;
    if (!nama) { issues.push(`${at}: nama item kosong.`); continue; }
    if (!isBudgetNumber(subtotalCell) || subtotalCell < 0) { issues.push(`${at}: subtotal "${nama}" tidak valid.`); continue; }
    if (isBudgetNumber(priceCell) && Math.abs(qtyCell * priceCell - subtotalCell) > BUDGET_TOTAL_TOLERANCE) {
      issues.push(`${at}: subtotal "${nama}" tidak sama dengan qty × harga.`);
    }
    if (!group) { issues.push(`${at}: kelompok "${groupName || '-'}" tidak dikenali.`); continue; }
    computed += subtotalCell;
    items.push({
      row: i + 1, sheet, jenis_item: group.jenis, raw_lv1: groupName, section, nama,
      qty: qtyCell, base_uom: budgetText(row[columns.satuan]), nilai: subtotalCell
    });
  }
  if (declared === null) issues.push(`${sheet}: total di bagian atas sheet tidak ditemukan.`);
  else if (Math.abs(declared - computed) > BUDGET_TOTAL_TOLERANCE) issues.push(`${sheet}: jumlah item berbeda dari total di Excel.`);
  return { sheet, items, issues, declared, computed };
}

/** decisions: kunci item → { action: 'pick', id } atau { action: 'category', lv2, lv3 }. */
export function matchBudgetItems(items, products, decisions = new Map()) {
  const index = createMekariIndex(products), tiles = new Map();
  for (const entry of index.entries) {
    const code = tileCodeKey(entry.product.nama);
    if (!code) continue;
    const key = [code, entry.unitKey, entry.lv1Key].join('¦');
    tiles.set(key, tiles.has(key) ? null : entry.product);
  }
  const place = (item, product, status) => ({
    ...item, status, candidates: [], mekari_item_id: String(product.id),
    lv2: budgetText(product.lv2), lv3: budgetText(product.lv3 || product.lv2)
  });
  return items.map((item) => {
    if (item.jenis_item === 'upah' || item.jenis_item === 'subkon_pm') return { ...item, status: 'single', candidates: [], lv2: '', lv3: '' };
    const match = matchExcelItem(item, index);
    if (match.status === 'exact') return place(item, match.product, 'exact');
    const code = tileCodeKey(item.nama);
    const tile = code && tiles.get([code, matchUnitKey(item.base_uom), matchLv1Key(item.raw_lv1)].join('¦'));
    if (tile) return place(item, tile, 'tile');
    const decision = decisions.get(matchItemKey(item));
    const chosen = decision?.action === 'pick' ? index.byId.get(String(decision.id)) : null;
    if (chosen && matchLv1Key(chosen.lv1) === matchLv1Key(item.raw_lv1)) return { ...place(item, chosen, 'confirmed'), candidates: match.candidates };
    if (decision?.action === 'category') return { ...item, status: 'category', candidates: match.candidates, mekari_item_id: '', lv2: decision.lv2, lv3: decision.lv3 };
    return { ...item, status: 'review', lv2: '', lv3: '', candidates: match.candidates.filter((c) => matchLv1Key(c.product.lv1) === matchLv1Key(item.raw_lv1)) };
  });
}

/** Ringkasan pratinjau dan data yang dikirim. `ready` hanya true jika tidak ada yang menggantung. */
export function summarizeBudget(sheets, items) {
  const issues = sheets.flatMap((sheet) => sheet.issues);
  const unmatched = items.filter((item) => item.status === 'review' || (item.status !== 'single' && !item.lv2));
  const groups = Object.values(BUDGET_TYPES).map(({ jenis, label }) => {
    const own = items.filter((item) => item.jenis_item === jenis), categories = new Map();
    for (const item of own) {
      if (unmatched.includes(item)) continue;
      const key = [item.lv2, item.lv3].join('¦').toLowerCase();
      const category = categories.get(key) || { lv2: item.lv2, lv3: item.lv3 || label, count: 0, total: 0 };
      category.count += 1; category.total = roundMoney(category.total + roundMoney(item.nilai));
      categories.set(key, category);
    }
    return { jenis, label, count: own.length, total: roundMoney(own.reduce((sum, item) => sum + roundMoney(item.nilai), 0)), categories: [...categories.values()] };
  }).filter((group) => group.count);
  const total = roundMoney(groups.reduce((sum, group) => sum + group.total, 0));
  if (!issues.length && !(total > 0)) issues.push('Semua qty masih 0, jadi tidak ada budget yang bisa diimpor.');
  return { groups, total, issues, unmatched, zeroPrice: items.filter((item) => item.nilai === 0), ready: !issues.length && !unmatched.length };
}

export function budgetPayload(items) {
  return items.map((item) => ({
    jenis_item: item.jenis_item, lv2: item.lv2, lv3: item.lv3, nama_item: item.nama,
    kelompok: item.status === 'single' ? item.section : '', qty: item.qty, satuan: item.base_uom,
    nilai_total: roundMoney(item.nilai), mekari_item_id: item.mekari_item_id || null
  }));
}

const COMPARE_ORDER = ['bentrok', 'baru', 'hilang', 'turun', 'naik', 'tetap'];
/** Baris perbandingan dari database → status per kategori. `bentrok` berarti import akan ditolak. */
export function compareBudget(rows, requests = []) {
  // Pengajuan yang menunggu belum masuk Komitmen, jadi dihitung terpisah terhadap sisa budget baru.
  const waiting = rows.flatMap((row) => {
    const group = requests.filter((request) => row.kategori_id && request.kategori_id === row.kategori_id);
    if (!group.length) return [];
    const ada = row.nilai_baru !== null && row.nilai_baru !== undefined;
    const sisa = roundMoney((Number(row.nilai_baru) || 0) - (Number(row.nilai_aktual) || 0) - (Number(row.nilai_komitmen) || 0));
    const nilai = roundMoney(group.reduce((total, request) => total + (Number(request.nilai) || 0), 0));
    return sisa >= 0 && nilai > sisa ? [{ lv2: row.lv2 || '', lv3: row.lv3 || '', ada, sisa, nilai, requests: group }] : [];
  });
  const result = rows.map((row) => {
    const lama = roundMoney(Number(row.nilai_lama) || 0), ada = row.nilai_baru !== null && row.nilai_baru !== undefined;
    const baru = ada ? roundMoney(Number(row.nilai_baru) || 0) : 0;
    const terpakai = roundMoney((Number(row.nilai_aktual) || 0) + (Number(row.nilai_komitmen) || 0));
    const status = terpakai > baru ? 'bentrok' : !ada ? 'hilang' : !row.kategori_id ? 'baru' : baru > lama ? 'naik' : baru < lama ? 'turun' : 'tetap';
    return { jenis_item: row.jenis_item, lv2: row.lv2 || '', lv3: row.lv3 || '', kunci_lv2: row.kunci_lv2 ?? '', kunci_lv3: row.kunci_lv3 ?? '', ada, lama, baru, terpakai, selisih: roundMoney(baru - lama), sisa: roundMoney(baru - terpakai), status };
  }).filter((row) => row.status !== 'hilang' || row.lama > 0)
    .sort((a, b) => COMPARE_ORDER.indexOf(a.status) - COMPARE_ORDER.indexOf(b.status) || Math.abs(b.selisih) - Math.abs(a.selisih));
  const sum = (key) => roundMoney(result.reduce((total, row) => total + row[key], 0));
  return { rows: result, waiting, waitingCount: new Set(waiting.flatMap((group) => group.requests.map((request) => request.nomor))).size, conflicts: result.filter((row) => row.status === 'bentrok'), lama: sum('lama'), baru: sum('baru'), terpakai: sum('terpakai') };
}
