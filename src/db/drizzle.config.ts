import dotenv from 'dotenv';
import fs from 'node:fs';
import { defineConfig } from 'drizzle-kit';

dotenv.config({ path: '.env.local' });
dotenv.config();

function ensureSupabaseSslUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    const isSupabase = host.endsWith('.supabase.co') || host.endsWith('.supabase.com');
    if (isSupabase && !parsed.searchParams.has('sslmode')) {
      parsed.searchParams.set('sslmode', 'require');
      return parsed.toString();
    }
  } catch {
    // Giữ nguyên URI gốc nếu dùng cú pháp đặc thù
  }
  return rawUrl;
}

function resolveDrizzleCredentials() {
  const databaseUrl = (process.env.DATABASE_URL || process.env.SUPABASE_DB_URL || '').trim();
  if (databaseUrl) {
    return { url: ensureSupabaseSslUrl(databaseUrl) };
  }

  const rawHost = (process.env.SQL_HOST || '').trim();
  const instanceConn = (
    process.env.INSTANCE_CONNECTION_NAME ||
    process.env.CLOUDSQL_INSTANCE_CONNECTION_NAME ||
    ''
  ).trim();
  const resolvedHost =
    rawHost ||
    (instanceConn
      ? fs.existsSync(`/app/cloudsql/${instanceConn}`)
        ? `/app/cloudsql/${instanceConn}`
        : `/cloudsql/${instanceConn}`
      : '');

  const user = (process.env.SQL_ADMIN_USER || process.env.SQL_USER || '').trim();
  const password = process.env.SQL_ADMIN_PASSWORD ?? process.env.SQL_PASSWORD ?? '';
  const database = (process.env.SQL_DB_NAME || '').trim();
  const port = Number(process.env.SQL_PORT) || 5432;

  if (resolvedHost && user && database) {
    const isUnixSocket = resolvedHost.startsWith('/');
    const envSsl = (process.env.SQL_SSL || '').trim().toLowerCase();
    const isSupabase =
      resolvedHost.toLowerCase().endsWith('.supabase.co') ||
      resolvedHost.toLowerCase().endsWith('.supabase.com');
    const ssl =
      !isUnixSocket && (envSsl === 'true' || envSsl === 'require' || isSupabase)
        ? { rejectUnauthorized: process.env.SQL_SSL_REJECT_UNAUTHORIZED !== 'false' }
        : false;
    return {
      host: resolvedHost,
      port,
      user,
      password,
      database,
      ssl,
    };
  }

  throw new Error(
    'Missing PostgreSQL credentials for Drizzle Kit: set DATABASE_URL (in .env.local or server env) or discrete SQL_HOST/SQL_DB_NAME/SQL_USER credentials.',
  );
}

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  schemaFilter: ['public'],
  dbCredentials: resolveDrizzleCredentials(),
  verbose: true,
});
