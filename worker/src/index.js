/**
 * Cloudflare Worker routes for RBCost.
 *
 * Cloudflare Workers Static Assets serves the compiled frontend.
 * The Worker only handles the public bootstrap config and health endpoint.
 */

import { getPublicConfig } from './config.js';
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

    return new Response('Endpoint tidak ditemukan.', {
      status: 404,
      headers: securityHeaders('text/plain; charset=utf-8')
    });
  }
};
