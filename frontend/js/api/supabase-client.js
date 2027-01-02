/**
 * Supabase browser bridge for RBCost.
 *
 * The browser uses the public API schema (public) for approved RPC calls.
 * The internal application tables remain in the private rbcost schema.
 * Only a Supabase publishable key is accepted here; never use service_role.
 */
import { readableAmounts } from '../shared.js';

export function createSupabaseBridge(config = {}) {
  const supabaseUrl = String(config.supabaseUrl || '').trim();
  const publishableKey = String(config.supabasePublishableKey || '').trim();
  const apiSchema = String(config.apiSchema || 'public').trim() || 'public';
  const databaseSchema = String(config.databaseSchema || 'rbcost').trim() || 'rbcost';
  const storageBucket = String(config.storageBucket || 'rbcost-bukti').trim();
  let client = null;

  function getClient() {
    if (client) return client;

    if (!supabaseUrl || !publishableKey) {
      throw new Error('Konfigurasi Supabase belum lengkap. Periksa SUPABASE_URL dan SUPABASE_PUBLISHABLE_KEY di Cloudflare.');
    }

    const sdk = globalThis.supabase;
    if (!sdk || typeof sdk.createClient !== 'function') {
      throw new Error('Supabase JavaScript SDK belum berhasil dimuat. Periksa koneksi CDN atau pemblokir script.');
    }

    client = sdk.createClient(supabaseUrl, publishableKey, {
      db: { schema: apiSchema },
      auth: {
        flowType: 'pkce',
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true
      }
    });

    return client;
  }

  return {
    url: supabaseUrl,
    apiSchema,
    databaseSchema,
    storageBucket,

    isConfigured() {
      return Boolean(supabaseUrl && publishableKey && globalThis.supabase?.createClient);
    },

    async initialize() {
      const supabaseClient = getClient();
      const { data, error } = await supabaseClient.auth.getSession();
      if (error) throw error;
      return { client: supabaseClient, session: data.session };
    },

    onAuthStateChange(callback) {
      return getClient().auth.onAuthStateChange(callback);
    },

    async signInWithGoogle(redirectTo = window.location.origin) {
      const { data, error } = await getClient().auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo,
          queryParams: {
            prompt: 'select_account'
          }
        }
      });
      if (error) throw error;
      return data;
    },

    async signOut() {
      const { error } = await getClient().auth.signOut();
      if (error) throw error;
    },

    async callRpc(fnName, params = {}) {
      if (!/^rbcost_[a-z0-9_]+$/.test(String(fnName))) {
        throw new Error('Nama RPC tidak termasuk namespace RBCost yang diizinkan.');
      }
      const { data, error } = await getClient().rpc(fnName, params);
      if (error) {
        error.message = readableAmounts(error.message);
        throw error;
      }
      return data;
    },

    async uploadStorage(path, file) {
      const { data, error } = await getClient().storage
        .from(storageBucket)
        .upload(path, file, { contentType: file.type, upsert: false });
      if (error) throw error;
      return data;
    },

    async removeStorage(path) {
      const { data, error } = await getClient().storage
        .from(storageBucket)
        .remove([path]);
      if (error) throw error;
      return data;
    },

    async createSignedStorageUrl(path, expiresIn = 300) {
      const { data, error } = await getClient().storage
        .from(storageBucket)
        .createSignedUrl(path, expiresIn);
      if (error) throw error;
      return data.signedUrl;
    }
  };
}
