/**
 * Pembungkus koneksi ke Supabase (Auth PKCE & pemanggilan RPC).
 * Saat mode simulasi lokal, panggilan RPC ditangani oleh state contoh atau dikembalikan aman.
 */

export function createSupabaseBridge(config = {}) {
  return {
    url: config.supabaseUrl || '',
    schema: config.schema || 'rbcost_uji',
    storageBucket: config.storageBucket || 'rbcost-bukti-uji',
    isConfigured() {
      return Boolean(this.url);
    },
    async callRpc(fnName, params = {}) {
      if (!this.isConfigured()) {
        throw new Error(`Supabase belum dikonfigurasi untuk RPC ${fnName}.`);
      }
      // Implementasi fetch ke `/rest/v1/rpc/${fnName}` akan dipasang bersama token sesi PKCE.
      return { fnName, params };
    }
  };
}
