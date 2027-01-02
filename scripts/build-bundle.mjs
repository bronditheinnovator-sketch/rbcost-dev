import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Script } from 'node:vm';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FRONTEND = resolve(ROOT, 'frontend');
const DIST = resolve(ROOT, 'dist');

const BUNDLE_ORDER = [
  'domain/request-rules.js',
  'domain/order-rules.js',
  'domain/qc-rules.js',
  'domain/budget-rules.js',
  'domain/rejection-rules.js',
  'domain/item-matching-rules.js',
  'domain/budget-import-rules.js',
  'frontend/js/shared.js',
  'frontend/js/api/rbcost-rpc.js',
  'frontend/js/api/supabase-client.js',
  'frontend/js/services/rap-parser.js',
  'frontend/js/modules/pengajuan.js',
  'frontend/js/modules/hapus-transaksi.js',
  'frontend/js/modules/bukti-preview.js',
  'frontend/js/modules/pemesanan.js',
  'frontend/js/modules/qc.js',
  'frontend/js/modules/budget-import.js',
  'frontend/js/modules/budget-revisi.js',
  'frontend/js/modules/budget-detail.js',
  'frontend/js/modules/budgeting.js',
  'frontend/js/modules/kalkulator.js',
  'frontend/js/modules/admin-master.js',
  'frontend/js/modules/master-item.js',
  'frontend/js/app.js'
];

/**
 * Menghapus sintaks import/export ES module agar file modular dapat digabungkan
 * menjadi satu index.html untuk Cloudflare Workers Static Assets.
 */
function stripModuleSyntax(source) {
  return source
    .replace(/^\s*import\s+[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '')
    .replace(/^\s*export\s+(?=function|const|let|var|class|async)/gm, '');
}

const htmlTemplate = readFileSync(resolve(FRONTEND, 'index.html'), 'utf8');
const cssContent = readFileSync(resolve(FRONTEND, 'styles/main.css'), 'utf8');

const bundledJs = BUNDLE_ORDER.map((relPath) => {
  const code = readFileSync(resolve(ROOT, relPath), 'utf8');
  return `/* === ${relPath} === */\n${stripModuleSyntax(code).trim()}`;
}).join('\n\n');

const bundleScript = `(() => {\n${bundledJs}\n})();`;

// Validate the concatenated source as JavaScript before embedding it in HTML.
new Script(bundleScript, { filename: 'rbcost-static-bundle.js' });

// Fungsi pengganti mencegah pola seperti $& di dalam kode ditafsirkan oleh String.replace.
const finalHtml = htmlTemplate
  .replace('<link rel="stylesheet" href="./styles/main.css">', () => `<style>\n${cssContent}\n</style>`)
  .replace('<script type="module" src="./js/app.js"></script>', () => `<script>\n${bundleScript}\n</script>`);

if (finalHtml.includes('type="module" src="./js/app.js"')) {
  throw new Error('Tag app.js belum berhasil diganti saat proses bundling.');
}

mkdirSync(DIST, { recursive: true });
const outFile = resolve(DIST, 'index.html');
writeFileSync(outFile, finalHtml, 'utf8');

// Keep the versioned Mekari category reference beside the generated static page.
const dataDir = resolve(DIST, 'data');
mkdirSync(dataDir, { recursive: true });
writeFileSync(
  resolve(dataDir, 'mekari-taxonomy.json'),
  readFileSync(resolve(FRONTEND, 'data/mekari-taxonomy.json'), 'utf8'),
  'utf8'
);

const sha256 = createHash('sha256').update(finalHtml, 'utf8').digest('hex');
console.log(`Static asset selesai: ${outFile}`);
console.log(`Ukuran            : ${Buffer.byteLength(finalHtml, 'utf8')} bytes`);
console.log(`SHA-256           : ${sha256}`);
