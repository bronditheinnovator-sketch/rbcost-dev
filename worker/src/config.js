/**
 * Public bootstrap configuration for the browser client.
 * Only the publishable key is returned; never expose service-role credentials.
 */

export function getPublicConfig(env = {}) {
  return {
    appEnv: env.APP_ENV || 'dev',
    supabaseUrl: env.SUPABASE_URL || '',
    supabasePublishableKey: env.SUPABASE_PUBLISHABLE_KEY || '',
    apiSchema: env.SUPABASE_API_SCHEMA || 'public',
    databaseSchema: env.SUPABASE_DATABASE_SCHEMA || 'rbcost',
    storageBucket: env.STORAGE_BUCKET || 'rbcost-bukti'
  };
}
