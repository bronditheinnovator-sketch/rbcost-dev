/**
 * Entry point Cloudflare Worker untuk RBCost (menggantikan WebApp.gs di Apps Script).
 */

import { getPublicConfig } from './config.js';
import { jsonResponse, securityHeaders } from './headers.js';

const APP_SHELL_PLACEHOLDER = `<!doctype html>
<html lang="id">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>RBCost — Kerangka Worker</title></head>
<body style="font-family:system-ui,sans-serif;padding:24px;color:#173b2f;background:#f5f8f4">
  <h1>RBCost Worker Skeleton</h1>
  <p>Jalankan <code>npm run build:bundle</code> untuk menghasilkan bundel HTML dari folder <code>frontend/</code>.</p>
</body>
</html>`;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/health') {
      const cfg = getPublicConfig(env);
      return jsonResponse({ ok: true, service: 'rbcost-worker', env: cfg.appEnv, schema: cfg.schema });
    }

    if (url.pathname === '/api/config') {
      return jsonResponse(getPublicConfig(env));
    }

    if (url.pathname === '/' || url.pathname === '/index.html') {
      const html = env.APP_HTML || APP_SHELL_PLACEHOLDER;
      return new Response(html, {
        status: 200,
        headers: securityHeaders('text/html; charset=utf-8')
      });
    }

    return new Response('Halaman tidak ditemukan.', {
      status: 404,
      headers: securityHeaders('text/plain; charset=utf-8')
    });
  }
};
