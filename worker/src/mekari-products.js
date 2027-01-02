/**
 * GET /api/mekari-products — daftar produk Mekari dari Notion, untuk Admin dan Pemohon RBCost.
 *
 * Dipakai oleh Worker dan server preview lokal. NOTION_TOKEN hanya dipakai di server;
 * token tidak pernah dikirim ke browser maupun ditulis ke log atau pesan error.
 */

const NOTION_API = 'https://api.notion.com/v1';
const NOTION_VERSION = '2026-12-01';
const DEFAULT_DATA_SOURCE_ID = '84a2e391-0467-4269-ad3d-eb96079ce19e';
const PROPERTIES = ['ID Mekari', 'Kode Produk', 'Nama Produk', 'Satuan', 'LV1', 'LV2', 'LV3', 'Diarsipkan'];
const MAX_PAGES = 45;
const MAX_ATTEMPTS = 4;
const TIMEOUT_MS = 20000;

class RouteError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const wait = (ms) => new Promise((done) => setTimeout(done, ms));

/** Import Master Item dilakukan Admin; import budget dilakukan Admin atau Pemohon proyek. */
const mayReadProducts = (profile) => profile?.is_admin === true
  || (Array.isArray(profile?.proyek) && profile.proyek.some((p) => Array.isArray(p?.peran) && p.peran.includes('pemohon')));

async function requireImporter(authorization, env, fetchImpl) {
  if (!/^Bearer\s+\S+$/i.test(authorization || '')) throw new RouteError(401, 'Silakan masuk terlebih dahulu.');
  const base = String(env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const key = String(env.SUPABASE_PUBLISHABLE_KEY || '').trim();
  if (!base || !key) throw new RouteError(503, 'Konfigurasi Supabase di server belum lengkap.');

  let response;
  try {
    response = await fetchImpl(`${base}/rest/v1/rpc/rbcost_sesi`, {
      method: 'POST',
      headers: { apikey: key, authorization, 'content-type': 'application/json' },
      body: '{}',
      signal: AbortSignal.timeout(TIMEOUT_MS)
    });
  } catch {
    throw new RouteError(502, 'Hak akses tidak dapat diperiksa. Coba lagi.');
  }
  if (response.status === 401) throw new RouteError(401, 'Sesi login tidak berlaku. Silakan masuk kembali.');
  if (response.status >= 500) throw new RouteError(502, 'Hak akses tidak dapat diperiksa. Coba lagi.');
  const profile = response.ok ? await response.json().catch(() => null) : null;
  if (!mayReadProducts(profile)) throw new RouteError(403, 'Hanya Admin dan Pemohon yang dapat membaca daftar produk Mekari.');
}

async function queryNotionPage(url, token, cursor, fetchImpl, sleep) {
  for (let attempt = 1; ; attempt += 1) {
    let response = null;
    try {
      response = await fetchImpl(url, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'notion-version': NOTION_VERSION,
          'content-type': 'application/json'
        },
        body: JSON.stringify({ page_size: 100, ...(cursor ? { start_cursor: cursor } : {}) }),
        signal: AbortSignal.timeout(TIMEOUT_MS)
      });
      if (response.ok) return await response.json();
    } catch {
      response = null;
    }

    const status = response?.status || 0;
    if (status === 401) throw new RouteError(502, 'NOTION_TOKEN ditolak Notion. Periksa token di server.');
    if (status === 403) throw new RouteError(502, 'Koneksi Notion belum memiliki izin membaca konten.');
    if (status === 404) throw new RouteError(502, 'Database Produk Mekari Jurnal belum dibagikan ke koneksi Notion.');
    const retryable = status === 0 || status === 429 || status >= 500;
    if (!retryable || attempt >= MAX_ATTEMPTS) {
      throw new RouteError(502, `Notion gagal dibaca${status ? ` (HTTP ${status})` : ''}. Coba lagi.`);
    }
    const retryAfter = Number(response?.headers?.get('retry-after'));
    await sleep(retryAfter > 0 ? Math.min(retryAfter, 15) * 1000 : 500 * 2 ** (attempt - 1));
  }
}

function propertyText(property) {
  if (!property) return '';
  const value = property[property.type];
  if (Array.isArray(value)) return value.map((part) => part?.plain_text ?? '').join('').trim();
  if (value && typeof value === 'object') return String(value.name ?? value.string ?? value.number ?? '').trim();
  return String(value ?? '').trim();
}

async function readAllProducts(env, fetchImpl, sleep) {
  const token = String(env.NOTION_TOKEN || '').trim();
  if (!token) throw new RouteError(503, 'NOTION_TOKEN belum diatur di server.');
  const id = String(env.NOTION_PRODUCTS_DATA_SOURCE_ID || DEFAULT_DATA_SOURCE_ID).trim();
  const query = PROPERTIES.map((name) => `filter_properties=${encodeURIComponent(name)}`).join('&');
  const url = `${NOTION_API}/data_sources/${encodeURIComponent(id)}/query?${query}`;

  const products = [];
  let cursor = null;
  for (let page = 1; ; page += 1) {
    const data = await queryNotionPage(url, token, cursor, fetchImpl, sleep);
    if (!Array.isArray(data?.results) || data.request_status?.type === 'incomplete') {
      throw new RouteError(502, 'Daftar produk dari Notion tidak lengkap. Pencocokan dihentikan.');
    }
    for (const row of data.results) {
      const properties = row?.properties || {};
      if (!properties['ID Mekari'] || !properties['Nama Produk']) {
        throw new RouteError(502, 'Kolom ID Mekari atau Nama Produk tidak ditemukan di Notion.');
      }
      const productId = propertyText(properties['ID Mekari']);
      if (!productId || properties.Diarsipkan?.checkbox === true) continue;
      products.push({
        id: productId,
        kode: propertyText(properties['Kode Produk']),
        nama: propertyText(properties['Nama Produk']),
        satuan: propertyText(properties.Satuan),
        lv1: propertyText(properties.LV1),
        lv2: propertyText(properties.LV2),
        lv3: propertyText(properties.LV3)
      });
    }
    if (!data.has_more) break;
    if (!data.next_cursor || data.next_cursor === cursor || page >= MAX_PAGES) {
      throw new RouteError(502, 'Daftar produk dari Notion tidak lengkap. Pencocokan dihentikan.');
    }
    cursor = data.next_cursor;
  }
  if (!products.length) throw new RouteError(502, 'Daftar produk Mekari di Notion kosong.');
  return products;
}

/** Mengembalikan { status, body } agar dapat dipakai Worker maupun server Node. */
export async function getMekariProducts({ method = 'GET', authorization = '', env = {}, fetchImpl = fetch, sleep = wait }) {
  try {
    if (method !== 'GET') throw new RouteError(405, 'Metode tidak didukung.');
    await requireImporter(authorization, env, fetchImpl);
    const products = await readAllProducts(env, fetchImpl, sleep);
    return { status: 200, body: { jumlah: products.length, products } };
  } catch (error) {
    if (error instanceof RouteError) return { status: error.status, body: { error: error.message } };
    return { status: 500, body: { error: 'Daftar produk Mekari gagal diproses.' } };
  }
}
