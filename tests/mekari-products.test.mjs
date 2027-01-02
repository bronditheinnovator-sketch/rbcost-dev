import test from 'node:test';
import assert from 'node:assert/strict';

import { getMekariProducts } from '../worker/src/mekari-products.js';
import worker from '../worker/src/index.js';

const TOKEN = 'rahasia-notion';
const env = { SUPABASE_URL: 'https://db.example', SUPABASE_PUBLISHABLE_KEY: 'publik', NOTION_TOKEN: TOKEN };
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers });
const text = value => ({ type: 'rich_text', rich_text: value ? [{ plain_text: value }] : [] });
const page = (id, archived = false) => ({
  properties: {
    'ID Mekari': text(id), 'Nama Produk': { type: 'title', title: [{ plain_text: 'Grup | Item ' + id }] },
    Satuan: text('m'), LV1: text('MATERIAL'), Diarsipkan: { type: 'checkbox', checkbox: archived }
  }
});

function setup({ profile = { is_admin: true }, profileStatus = 200, notion = [] } = {}) {
  const calls = [], sleeps = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url: String(url), options });
    if (String(url).startsWith('https://db.example')) return json(profile, profileStatus);
    return notion.shift()();
  };
  const run = (extra = {}) => getMekariProducts({
    authorization: 'Bearer user', env, fetchImpl, sleep: async ms => { sleeps.push(ms); }, ...extra
  });
  return { calls, sleeps, run };
}

test('Produk Mekari: tanpa login ditolak sebelum memanggil layanan apa pun', async () => {
  const { calls, run } = setup();
  assert.equal((await run({ authorization: '' })).status, 401);
  assert.equal(calls.length, 0);
  assert.equal((await worker.fetch(new Request('https://app.example/api/mekari-products'), env)).status, 401);
});

test('Produk Mekari: Pemohon di salah satu proyek boleh membaca', async () => {
  const { run } = setup({ profile: { is_admin: false, proyek: [{ peran: ['qc'] }, { peran: ['pemohon'] }] }, notion: [() => json({ results: [page('1')], has_more: false, next_cursor: null })] });
  assert.equal((await run()).status, 200);
});

test('Produk Mekari: selain Admin dan Pemohon ditolak dan Notion tidak dipanggil', async () => {
  for (const options of [{ profile: { is_admin: false } }, { profile: { is_admin: false, proyek: [{ peran: ['approver', 'qc'] }] } }, { profile: { is_admin: false, proyek: [{ peran: 'pemohon' }] } }, { profile: { is_admin: 'true' } }, { profileStatus: 400 }]) {
    const { calls, run } = setup(options);
    assert.equal((await run()).status, 403);
    assert.equal(calls.length, 1);
  }
});

test('Produk Mekari: semua halaman digabung, arsip dilewati, token tidak bocor', async () => {
  const { calls, run } = setup({ notion: [
    () => json({ results: [page('1'), page('2', true)], has_more: true, next_cursor: 'c2' }),
    () => json({ results: [page('3')], has_more: false, next_cursor: null })
  ] });
  const result = await run();
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.products.map(item => item.id), ['1', '3']);
  assert.equal(result.body.products[0].nama, 'Grup | Item 1');
  assert.equal(JSON.parse(calls[2].options.body).start_cursor, 'c2');
  assert.equal(calls[0].options.headers.authorization, 'Bearer user');
  assert.ok(!JSON.stringify(result).includes(TOKEN));
});

test('Produk Mekari: batas permintaan dicoba lagi sesuai Retry-After', async () => {
  const { sleeps, run } = setup({ notion: [
    () => json({}, 429, { 'retry-after': '2' }), () => json({ results: [page('1')], has_more: false })
  ] });
  assert.equal((await run()).status, 200);
  assert.deepEqual(sleeps, [2000]);
});

test('Produk Mekari: kegagalan atau daftar tidak lengkap tidak menghasilkan data parsial', async () => {
  const first = () => json({ results: [page('1')], has_more: true, next_cursor: 'c2' });
  const cases = [
    [first, () => json({ message: TOKEN }, 404)],
    [first, ...Array(4).fill(() => json({}, 500))],
    [() => json({ results: [page('1')], has_more: true, next_cursor: null })],
    [() => json({ results: [page('1')], has_more: false, request_status: { type: 'incomplete' } })],
    [() => json({ results: [], has_more: false })]
  ];
  for (const notion of cases) {
    const result = await setup({ notion }).run();
    assert.equal(result.status, 502);
    assert.equal(result.body.products, undefined);
    assert.ok(!JSON.stringify(result).includes(TOKEN));
  }
});

test('Produk Mekari: token yang belum diatur memberi pesan jelas', async () => {
  const result = await setup().run({ env: { ...env, NOTION_TOKEN: '' } });
  assert.equal(result.status, 503);
  assert.match(result.body.error, /NOTION_TOKEN/);
});
