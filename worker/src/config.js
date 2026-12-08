/**
 * Membaca konfigurasi publik environment Worker (tanpa menyertakan secret).
 */

export function getPublicConfig(env = {}) {
  return {
    appEnv: env.APP_ENV || 'uji',
    supabaseUrl: env.SUPABASE_URL || '',
    schema: env.SUPABASE_SCHEMA || 'rbcost_uji',
    storageBucket: env.STORAGE_BUCKET || 'rbcost-bukti-uji'
  };
}
