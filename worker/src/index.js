/**
 * Cloudflare Worker routes for RBCost.
 *
 * Cloudflare Workers Static Assets serves the compiled frontend.
 * The Worker handles the public bootstrap config, the health endpoint, and the
 * Mekari product list (Admin and Pemohon only) read from Notion.
 */

import { getPublicConfig } from './config.js';
import { getMekariProducts } from './mekari-products.js';
import { jsonResponse, securityHeaders } from './headers.js';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/health') {
      const config = getPublicConfig(env);
      return jsonResponse({
        ok: true,
        service: 'rbcost-worker',
        env: config.appEnv,
        apiSchema: config.apiSchema,
        databaseSchema: config.databaseSchema
      });
    }

    if (url.pathname === '/api/config') {
      return jsonResponse(getPublicConfig(env));
    }

    if (url.pathname === '/api/mekari-products') {
      const { status, body } = await getMekariProducts({
        method: request.method,
        authorization: request.headers.get('authorization') || '',
        env
      });
      return jsonResponse(body, status);
    }

    return new Response('Endpoint tidak ditemukan.', {
      status: 404,
      headers: securityHeaders('text/plain; charset=utf-8')
    });
  }
};
