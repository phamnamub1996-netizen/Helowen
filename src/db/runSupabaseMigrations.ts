import crypto from 'node:crypto';
import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';

dotenv.config({ path: '.env.local' });
dotenv.config();

/**
 * Server-side / CLI runner cho Supabase PostgreSQL (`DATABASE_URL`).
 * - `npm run db:check`            : kiểm tra kết nối PostgreSQL + liệt kê trạng thái 19 bảng public
 * - `npm run db:migrate:supabase` : chạy tuần tự các file `supabase/migrations/*.sql` trong transaction
 * - `npm run db:seed:supabase`    : chạy thêm `supabase/seed.sql` sau khi migration hoàn tất
 *
 * Bảo mật:
 * - Chỉ đọc `DATABASE_URL` (hoặc fallback `SUPABASE_DB_URL`) từ biến môi trường máy chủ / `.env.local`.
 * - Không bao giờ ghi log chuỗi kết nối hoặc mật khẩu PostgreSQL.
 */

const EXPECTED_PUBLIC_TABLES = [
  'users',
  'investment_projects',
  'investment_contracts',
  'transactions',
  'notifications',
  'search_catalog_items',
  'search_history',
  'search_analytics_daily',
  'qr_sessions',
  'interest_logs',
  'ledger_entries',
  'cskh_messages',
  'direct_messages',
  'wheel_days',
  'admin_audit_logs',
  'project_statuses',
  'push_subscriptions',
  'memberships',
  'privileges',
] as const;

function resolvePgPoolConfig(): {
  host: string;
  tlsEnabled: boolean;
  config: pg.PoolConfig;
} {
  const databaseUrl = (process.env.DATABASE_URL || process.env.SUPABASE_DB_URL || '').trim();
  if (!databaseUrl) {
    throw new Error(
      'Thiếu biến môi trường DATABASE_URL (chỉ đặt trong .env.local hoặc biến môi trường server, không đặt tiền tố VITE_).',
    );
  }

  let hostname = '';
  let sslModeParam = '';
  try {
    const parsed = new URL(databaseUrl);
    hostname = parsed.hostname.toLowerCase();
    sslModeParam = (parsed.searchParams.get('sslmode') || '').toLowerCase();
  } catch {
    throw new Error('DATABASE_URL không đúng định dạng PostgreSQL URI hợp lệ.');
  }

  const envSsl = (process.env.SQL_SSL || '').trim().toLowerCase();
  const isSupabase = hostname.endsWith('.supabase.co') || hostname.endsWith('.supabase.com');
  const disableSsl =
    envSsl === 'false' || envSsl === '0' || envSsl === 'disable' || sslModeParam === 'disable';
  const tlsEnabled =
    !disableSsl &&
    (envSsl === 'true' ||
      envSsl === '1' ||
      envSsl === 'require' ||
      sslModeParam === 'require' ||
      sslModeParam === 'verify-ca' ||
      sslModeParam === 'verify-full' ||
      isSupabase);

  const caInline = (process.env.SQL_SSL_CA || '').trim();
  const caFile = (process.env.PGSSLROOTCERT || '').trim();
  const ca = caInline
    ? caInline.replace(/\\n/g, '\n')
    : caFile && fs.existsSync(caFile)
      ? fs.readFileSync(caFile, 'utf8')
      : undefined;

  const ssl: pg.PoolConfig['ssl'] = tlsEnabled
    ? {
        rejectUnauthorized: process.env.SQL_SSL_REJECT_UNAUTHORIZED !== 'false',
        ...(ca ? { ca } : {}),
      }
    : false;

  return {
    host: hostname,
    tlsEnabled,
    config: {
      connectionString: databaseUrl,
      ssl,
      max: 2,
      connectionTimeoutMillis: 15000,
    },
  };
}

function readMigrationFiles(): { filename: string; sql: string; sha256: string }[] {
  const baseDir = path.resolve(process.cwd(), 'supabase', 'migrations');
  if (!fs.existsSync(baseDir)) {
    throw new Error('Không tìm thấy thư mục supabase/migrations.');
  }

  const entries = fs
    .readdirSync(baseDir)
    .filter((name) => /^\d{14}_[a-z0-9_]+\.sql$/.test(name))
    .sort();

  return entries.map((filename) => {
    const resolved = path.resolve(baseDir, filename);
    if (!resolved.startsWith(baseDir + path.sep)) {
      throw new Error(`Đường dẫn migration không hợp lệ: ${filename}`);
    }
    const sql = fs.readFileSync(resolved, 'utf8');
    const sha256 = crypto.createHash('sha256').update(sql).digest('hex');
    return { filename, sql, sha256 };
  });
}

async function inspectTables(client: pg.PoolClient) {
  const res = await client.query<{ table_name: string }>(
    `SELECT table_name
     FROM information_schema.tables
     WHERE table_schema = 'public'
       AND table_name = ANY($1::text[])`,
    [[...EXPECTED_PUBLIC_TABLES]],
  );
  const existing = new Set(res.rows.map((r) => r.table_name));
  const missing = EXPECTED_PUBLIC_TABLES.filter((t) => !existing.has(t));
  return {
    totalExpected: EXPECTED_PUBLIC_TABLES.length,
    presentCount: existing.size,
    missingTables: missing,
  };
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const checkOnly = args.has('--check');
  const runSeed = args.has('--seed');

  const resolved = resolvePgPoolConfig();
  const pool = new pg.Pool(resolved.config);
  const client = await pool.connect();

  try {
    const metaRes = await client.query<{ db: string; current_user: string }>(
      'SELECT current_database() AS db, current_user AS current_user',
    );
    const dbMeta = metaRes.rows[0];

    if (checkOnly) {
      const tableStatus = await inspectTables(client);
      console.log(
        JSON.stringify(
          {
            ok: tableStatus.missingTables.length === 0,
            mode: 'check',
            host: resolved.host,
            database: dbMeta?.db ?? 'postgres',
            tlsEnabled: resolved.tlsEnabled,
            ...tableStatus,
          },
          null,
          2,
        ),
      );
      if (tableStatus.missingTables.length > 0) {
        process.exitCode = 1;
      }
      return;
    }

    await client.query(`
      CREATE TABLE IF NOT EXISTS public._vinclub_sql_migrations (
        filename TEXT PRIMARY KEY,
        checksum_sha256 TEXT NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      ALTER TABLE public._vinclub_sql_migrations ENABLE ROW LEVEL SECURITY;
      REVOKE ALL ON TABLE public._vinclub_sql_migrations FROM PUBLIC, anon, authenticated;
    `);

    const appliedRes = await client.query<{ filename: string; checksum_sha256: string }>(
      'SELECT filename, checksum_sha256 FROM public._vinclub_sql_migrations',
    );
    const appliedMap = new Map(appliedRes.rows.map((r) => [r.filename, r.checksum_sha256]));

    const migrations = readMigrationFiles();
    const newlyApplied: string[] = [];
    const skipped: string[] = [];

    for (const migration of migrations) {
      if (appliedMap.has(migration.filename)) {
        skipped.push(migration.filename);
        continue;
      }
      await client.query('BEGIN');
      try {
        await client.query(migration.sql);
        await client.query(
          `INSERT INTO public._vinclub_sql_migrations (filename, checksum_sha256)
           VALUES ($1, $2)`,
          [migration.filename, migration.sha256],
        );
        await client.query('COMMIT');
        newlyApplied.push(migration.filename);
      } catch (err) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw new Error(
          `Lỗi khi chạy migration ${migration.filename}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    let seedExecuted = false;
    if (runSeed) {
      const seedPath = path.resolve(process.cwd(), 'supabase', 'seed.sql');
      if (fs.existsSync(seedPath)) {
        const seedSql = fs.readFileSync(seedPath, 'utf8');
        await client.query('BEGIN');
        try {
          await client.query(seedSql);
          await client.query('COMMIT');
          seedExecuted = true;
        } catch (err) {
          await client.query('ROLLBACK').catch(() => undefined);
          throw new Error(
            `Lỗi khi chạy supabase/seed.sql: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
    }

    const tableStatus = await inspectTables(client);
    console.log(
      JSON.stringify(
        {
          ok: tableStatus.missingTables.length === 0,
          mode: runSeed ? 'migrate+seed' : 'migrate',
          host: resolved.host,
          database: dbMeta?.db ?? 'postgres',
          tlsEnabled: resolved.tlsEnabled,
          newlyApplied,
          skippedCount: skipped.length,
          seedExecuted,
          ...tableStatus,
        },
        null,
        2,
      ),
    );
  } finally {
    client.release();
    await pool.end().catch(() => undefined);
  }
}

void main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : 'Unknown PostgreSQL CLI error';
  console.error(`[db:supabase] ${message}`);
  process.exitCode = 1;
});
