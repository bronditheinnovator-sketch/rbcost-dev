/**
 * Aturan pencocokan item Excel ke produk Mekari. Murni: tanpa DOM, fetch, atau database.
 *
 * Hanya nama + satuan + LV1 yang sama dengan tepat satu hasil yang dicocokkan otomatis.
 * Kemiripan nama hanya menghasilkan saran; keputusan tetap pada manusia.
 */

/** Tidak pernah masuk Master Item. Upah, Subkon PM, dan Subkon Purlog adalah kategori RBCost tanpa item. */
export const MATCH_EXCLUDED_LV1 = new Set(['UPAH', 'SUBKON PM', 'SUBKON PURLOG', 'ALAT ASET']);
export const MATCH_MIN_SCORE = 0.45;
export const MATCH_MAX_CANDIDATES = 5;

function matchCleanText(value) {
  return String(value ?? '').normalize('NFKC').toLowerCase()
    .replace(/\\\|/g, '|').replace(/[“”″]/g, '"').replace(/[‘’′]/g, "'").replace(/[–—]/g, '-')
    .replace(/\s+/g, ' ').trim();
}

/** Angka, ukuran, dan simbol seperti ≥ / ≤ dipertahankan; hanya spasi di sekitar tanda baca yang diabaikan. */
export function matchNameKey(value) {
  return matchCleanText(value).replace(/\s*([^\p{L}\p{N}\s])\s*/gu, '$1');
}

/** Nama Mekari berbentuk "Kelompok | Nama item". */
export function mekariItemName(value) {
  const text = String(value ?? '').replace(/\\\|/g, '|');
  const index = text.indexOf(' | ');
  return (index < 0 ? text : text.slice(index + 3)).trim();
}

export function matchUnitKey(value) {
  return matchCleanText(value).replace(/^m1(?=$|\s)/, 'm');
}

export function matchLv1Key(value) {
  return matchCleanText(value).replace(/[-_\s]+/g, ' ').toUpperCase();
}

export function isExcludedLv1(value) {
  return MATCH_EXCLUDED_LV1.has(matchLv1Key(value));
}

export function matchItemKey(item) {
  return [matchNameKey(item.nama), matchUnitKey(item.base_uom), matchLv1Key(item.raw_lv1)].join('¦');
}

function matchTokens(value) {
  return matchCleanText(value).match(/\d+(?:[.,/]\d+)*|[≥≤<>]|\p{L}+/gu) || [];
}

function matchBigrams(value) {
  const text = matchTokens(value).join(' '), counts = new Map();
  for (let i = 0; i < text.length - 1; i += 1) {
    const pair = text.slice(i, i + 2);
    counts.set(pair, (counts.get(pair) || 0) + 1);
  }
  return { counts, total: Math.max(text.length - 1, 0) };
}

function matchSimilarity(left, right) {
  if (!left.total || !right.total) return 0;
  let shared = 0;
  for (const [pair, count] of left.counts) shared += Math.min(count, right.counts.get(pair) || 0);
  return (2 * shared) / (left.total + right.total);
}

/** Daftar perbedaan yang harus dilihat peninjau sebelum memilih saran. */
export function describeMatchDifferences(item, product) {
  const warnings = [];
  const excel = matchTokens(item.nama), mekari = matchTokens(mekariItemName(product.nama));
  const only = (from, other, test) => [...new Set(from.filter(token => test(token) && !other.includes(token)))];
  const isSpec = token => /^[\d≥≤<>]/.test(token);
  const compare = (label, test) => {
    const a = only(excel, mekari, test), b = only(mekari, excel, test);
    if (a.length || b.length) warnings.push(label + ': Excel ' + (a.join(', ') || '—') + ' / Mekari ' + (b.join(', ') || '—'));
  };
  compare('Ukuran/angka berbeda', isSpec);
  compare('Merek/kata berbeda', token => !isSpec(token));
  if (matchUnitKey(item.base_uom) !== matchUnitKey(product.satuan)) {
    warnings.push('Satuan berbeda: Excel ' + (item.base_uom || '—') + ' / Mekari ' + (product.satuan || '—'));
  }
  if (matchLv1Key(item.raw_lv1) !== matchLv1Key(product.lv1)) {
    warnings.push('LV1 berbeda: Excel ' + (item.raw_lv1 || '—') + ' / Mekari ' + (product.lv1 || '—'));
  }
  return warnings;
}

export function createMekariIndex(products = []) {
  const byId = new Map(), byName = new Map();
  const entries = products.map(product => {
    const name = mekariItemName(product.nama);
    const entry = {
      product, nameKey: matchNameKey(name), unitKey: matchUnitKey(product.satuan),
      lv1Key: matchLv1Key(product.lv1), bigrams: matchBigrams(name)
    };
    byId.set(String(product.id), product);
    if (!byName.has(entry.nameKey)) byName.set(entry.nameKey, []);
    byName.get(entry.nameKey).push(entry);
    return entry;
  });
  return { entries, byId, byName };
}

/** status: exact | review | none | excluded */
export function matchExcelItem(item, index) {
  const lv1Key = matchLv1Key(item.raw_lv1);
  if (MATCH_EXCLUDED_LV1.has(lv1Key)) return { status: 'excluded', product: null, candidates: [] };

  const nameKey = matchNameKey(item.nama), unitKey = matchUnitKey(item.base_uom);
  const exact = (index.byName.get(nameKey) || []).filter(entry => entry.unitKey === unitKey && entry.lv1Key === lv1Key);
  if (exact.length === 1) return { status: 'exact', product: exact[0].product, candidates: [] };

  const bigrams = matchBigrams(item.nama);
  const candidates = index.entries
    .filter(entry => !isExcludedLv1(entry.lv1Key) && !isExcludedLv1(entry.product.nama))
    .map(entry => {
      const name = entry.nameKey === nameKey ? 1 : matchSimilarity(bigrams, entry.bigrams);
      const rank = name - (entry.lv1Key === lv1Key ? 0 : 0.15) - (entry.unitKey === unitKey ? 0 : 0.1);
      return { product: entry.product, score: name, rank };
    })
    .filter(candidate => candidate.score >= MATCH_MIN_SCORE)
    .sort((a, b) => b.rank - a.rank || String(a.product.id).localeCompare(String(b.product.id)))
    .slice(0, MATCH_MAX_CANDIDATES)
    .map(({ product, score }) => ({ product, score, warnings: describeMatchDifferences(item, product) }));
  return { status: candidates.length ? 'review' : 'none', product: null, candidates };
}
