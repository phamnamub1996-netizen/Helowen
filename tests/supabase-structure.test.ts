import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();

const EXPECTED_TABLES = [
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

const EXPECTED_FUNCTIONS = [
  'health',
  'search',
  'daily-interest',
  'admin-ops',
  'wheel',
  'push',
] as const;

function readText(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

test('Supabase CLI layout files and archived legacy folder exist', () => {
  const requiredFiles = [
    'supabase/config.toml',
    'supabase/seed.sql',
    'supabase/migrations/20260101000001_initial_schema.sql',
    'supabase/migrations/20260101000002_enable_rls_and_policies.sql',
    'supabase/migrations/20260101000003_full_domain_tables.sql',
    'supabase/migrations/20260101000004_ledger_and_atomic_rpcs.sql',
    'supabase/migrations/20260101000005_storage_buckets_rls.sql',
    'supabase/migrations/20260101000006_wheel_and_contract_rpcs.sql',
    'supabase/migrations/20260101000007_wallet_gift_withdraw_rpcs.sql',
    'supabase/migrations/20260101000008_auth_trigger_memberships_privileges.sql',
    'supabase/sql/supabase_sql_editor_bootstrap.sql',
    'supabase/functions/deno.json',
    'supabase/functions/_shared/cors.ts',
    'supabase/functions/_shared/auth.ts',
    'src/lib/supabase.ts',
    'src/lib/supabaseAuth.ts',
    'src/lib/supabaseData.ts',
    'src/db/index.ts',
    'src/db/drizzle.config.ts',
    'src/db/migrate.ts',
    'src/db/runSupabaseMigrations.ts',
    'legacy/firebase-node/server.mjs',
    'legacy/firebase-node/firestore.rules',
    'docs/ARCHITECTURE.md',
    'docs/SUPABASE_DEPLOY.md',
    '.github/workflows/supabase-ci.yml',
    '.github/workflows/deploy-supabase-functions.yml',
  ];

  for (const fn of EXPECTED_FUNCTIONS) {
    requiredFiles.push(`supabase/functions/${fn}/index.ts`, `supabase/functions/${fn}/deno.json`);
  }

  for (const rel of requiredFiles) {
    assert.equal(
      fs.existsSync(path.join(ROOT, rel)),
      true,
      `Missing required file: ${rel}`,
    );
  }

  assert.equal(
    fs.existsSync(path.join(ROOT, 'server.mjs')),
    false,
    'Root server.mjs must be archived under legacy/firebase-node/ to prevent dual execution',
  );
});

test('SQL migrations are numbered in order and cover all 17 tables with RLS enabled', () => {
  const migrationsDir = path.join(ROOT, 'supabase/migrations');
  const sqlFiles = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  assert.ok(sqlFiles.length >= 6, 'Expected at least 6 SQL migration files');
  for (const file of sqlFiles) {
    assert.match(file, /^\d{14}_[a-z0-9_]+\.sql$/, `Invalid migration filename: ${file}`);
  }

  const combinedSql = sqlFiles
    .map((f) => fs.readFileSync(path.join(migrationsDir, f), 'utf8'))
    .join('\n');

  for (const table of EXPECTED_TABLES) {
    assert.match(
      combinedSql,
      new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${table}\\b`, 'i'),
      `Missing CREATE TABLE for public.${table}`,
    );
    assert.match(
      combinedSql,
      new RegExp(`ALTER TABLE public\\.${table} ENABLE ROW LEVEL SECURITY;`, 'i'),
      `Missing ENABLE ROW LEVEL SECURITY for public.${table}`,
    );
  }

  for (const bucket of ['receipts', 'kyc-docs', 'cskh-attachments']) {
    assert.ok(combinedSql.includes(`'${bucket}'`), `Missing Storage bucket: ${bucket}`);
  }
});

test('No hardcoded SERVICE_ROLE_KEY, publishable keys, password hashes, or JWT secrets in active source or supabase files', () => {
  const targets = [
    'supabase/functions/_shared/auth.ts',
    'supabase/functions/_shared/cors.ts',
    ...EXPECTED_FUNCTIONS.map((fn) => `supabase/functions/${fn}/index.ts`),
    'src/lib/supabase.ts',
    'src/lib/supabaseAuth.ts',
    'src/lib/supabaseData.ts',
    'src/lib/passwordAuth.ts',
    'src/lib/serverOpsApi.ts',
    'src/lib/cloudSearchApi.ts',
    'src/lib/pwaPush.ts',
    'src/firebase.ts',
    'src/db/index.ts',
    'src/db/drizzle.config.ts',
    'src/db/migrate.ts',
    'src/db/runSupabaseMigrations.ts',
    'README.md',
    'docs/SUPABASE_DEPLOY.md',
    '.github/workflows/deploy-supabase-functions.yml',
  ];

  for (const rel of targets) {
    const content = readText(rel);
    assert.equal(
      /eyJhbGciOi[A-Za-z0-9_-]{10,}/.test(content),
      false,
      `Potential hardcoded JWT detected in ${rel}`,
    );
    assert.equal(
      /sb_publishable_[A-Za-z0-9_-]{10,}/.test(content),
      false,
      `Potential hardcoded Supabase publishable key detected in ${rel}`,
    );
    assert.equal(
      /SERVICE_ROLE_KEY\s*=\s*['"][^'"]{8,}['"]/.test(content),
      false,
      `Potential hardcoded SERVICE_ROLE_KEY detected in ${rel}`,
    );
    assert.equal(
      /postgresql:\/\/[^:\s]+:[^@\s<]{3,}@/.test(content),
      false,
      `Potential hardcoded PostgreSQL password URI detected in ${rel}`,
    );
    assert.equal(
      /ADMIN_CREDENTIAL_HASH/.test(content),
      false,
      `Hardcoded ADMIN_CREDENTIAL_HASH must not exist in ${rel}`,
    );
  }
});

test('.gitignore and .env.example follow Supabase & GitHub standards', () => {
  const gitignore = readText('.gitignore');
  for (const pattern of ['node_modules', '.env', '.env.local', 'supabase/.temp', 'dist']) {
    assert.ok(gitignore.includes(pattern), `.gitignore missing pattern: ${pattern}`);
  }

  const envExample = readText('.env.example');
  for (const key of [
    'VITE_SUPABASE_URL=',
    'VITE_SUPABASE_PUBLISHABLE_KEY=',
    'DATABASE_URL=',
    'SUPABASE_URL=',
    'SUPABASE_ANON_KEY=',
    'SUPABASE_SERVICE_ROLE_KEY=',
    'ALLOWED_ORIGINS=',
    'CRON_SECRET=',
    'VAPID_PUBLIC_KEY=',
  ]) {
    assert.ok(envExample.includes(key), `.env.example missing placeholder: ${key}`);
  }
  assert.equal(
    /VITE_SUPABASE_SERVICE_ROLE_KEY|VITE_DATABASE_URL|VITE_SUPABASE_ANON_KEY|NEXT_PUBLIC_SUPABASE_|VITE_FIREBASE_/i.test(
      envExample,
    ),
    false,
    '.env.example must not expose SERVICE_ROLE_KEY/DATABASE_URL with VITE_ prefix or legacy Firebase/SSR vars',
  );
  assert.equal(
    /sb_publishable_[A-Za-z0-9_-]{10,}|postgresql:\/\/[^:\s]+:[^@\s<]{3,}@/.test(envExample),
    false,
    '.env.example must not contain real publishable keys or PostgreSQL passwords',
  );
  const appEntry = readText('src/App.jsx');
  assert.equal(
    /DATABASE_URL|src\/db\//.test(appEntry),
    false,
    'Frontend App.jsx must never reference server-only DATABASE_URL or src/db/',
  );

  const deployWorkflow = readText('.github/workflows/deploy-supabase-functions.yml');
  assert.ok(
    deployWorkflow.includes('SUPABASE_ACCESS_TOKEN') &&
      deployWorkflow.includes('SUPABASE_PROJECT_REF'),
    'Edge Function deploy workflow must read SUPABASE_ACCESS_TOKEN and SUPABASE_PROJECT_REF from secrets',
  );
  for (const fn of EXPECTED_FUNCTIONS) {
    assert.ok(
      deployWorkflow.includes(fn),
      `Edge Function deploy workflow missing function: ${fn}`,
    );
  }
});

test('Confirmed business invariants & Supabase SSOT rules remain intact', () => {
  const qrView = readText('src/components/admin-v2/QrStudioView.tsx');
  assert.ok(qrView.includes('10 phút'), 'QR Studio 10-minute validity notice must be preserved');

  const cskhPage = readText('src/components/CskhPage.tsx');
  assert.ok(cskhPage.includes('cskh_support_avatar'), 'CSKH avatar import must be preserved');
  assert.ok(cskhPage.includes('Trực tuyến 24/7'), 'CSKH 24/7 online status must be preserved');

  const dailyEdge = readText('supabase/functions/daily-interest/index.ts');
  assert.ok(dailyEdge.includes('09:00 GMT+7'), 'Daily interest must use the fixed Vietnam 09:00 cutoff');
  assert.ok(dailyEdge.includes('isBeforeCutoff'), 'Daily interest must reject requests before 09:00');
  assert.equal(dailyEdge.includes('computeRandomPayoutSlot'), false, 'Daily interest must not use randomized payout slots');
  assert.ok(dailyEdge.includes('settle_daily_interest_user'), 'Edge function must call atomic RPC');
  assert.equal(dailyEdge.includes('forceAllDue'), false, 'Admin requests must not bypass the 09:00 cutoff');

  const cutoffMigration = readText('supabase/migrations/20261230132000_daily_interest_0900_cutoff.sql');
  assert.match(cutoffMigration, /clock_timestamp\(\)/i, 'Database clock must enforce the daily-interest cutoff');
  assert.match(cutoffMigration, /09:00:00/i, 'Database cutoff must be exactly 09:00 Vietnam time');
  assert.match(cutoffMigration, /BEFORE UPDATE OR DELETE ON public\.interest_logs/i, 'Interest logs must be immutable');

  const clientInterest = readText('src/services/dailyInterestService.ts');
  assert.equal(
    clientInterest.includes('runTransaction'),
    false,
    'Client-side Firestore daily interest settlement must be disabled',
  );
  assert.ok(
    clientInterest.includes('payout_date'),
    'dailyInterestService must query payout_date matching migration 000003',
  );

  const adminEdge = readText('supabase/functions/admin-ops/index.ts');
  assert.ok(
    adminEdge.includes('admin_delete_user_cascade') && adminEdge.includes('auth.admin.deleteUser'),
    'User deletion must sync Supabase Auth + DB cascade via admin-ops',
  );
  assert.ok(
    adminEdge.includes('[a-zA-Z0-9_:-]'),
    'admin-ops must validate identifiers before PostgREST .or() filters',
  );

  const pushEdge = readText('supabase/functions/push/index.ts');
  assert.ok(
    pushEdge.includes("subPath === 'send'") && pushEdge.includes("subPath === 'test'"),
    'push Edge Function must implement /send and /test routes',
  );
  assert.ok(
    pushEdge.includes('[a-zA-Z0-9_:-]'),
    'push Edge Function must validate targetUserId before PostgREST .or() filters',
  );

  const contractPayout = readText('src/services/contractPayoutService.ts');
  assert.equal(
    /firebase\/firestore|runTransaction/.test(contractPayout),
    false,
    'contractPayoutService must not execute client-side Firestore balance writes',
  );

  const profitHistory = readText('src/services/profitHistoryService.ts');
  assert.equal(
    /firebase\/firestore/.test(profitHistory),
    false,
    'profitHistoryService must read from Supabase instead of Firestore',
  );
  assert.ok(
    profitHistory.includes('investment_contracts') && profitHistory.includes('payout_date'),
    'profitHistoryService must read investment_contracts and interest_logs.payout_date',
  );

  const errorBoundary = readText('src/components/FirebaseErrorBoundary.tsx');
  assert.ok(
    errorBoundary.includes('signOutSupabase'),
    'FirebaseErrorBoundary must sign out via Supabase Auth',
  );
});

test('Zero Firebase SDK imports remain in the 5 migrated source files', () => {
  const migratedFiles = [
    'src/firebase.ts',
    'src/components/admin-v2/vinclubAdapter.ts',
    'src/hooks/useVinClubNotifications.ts',
    'src/lib/firestoreSync.ts',
    'src/hooks/useAccount.ts',
  ];

  const firebaseImportPattern = /from\s+['"]firebase\/(app|auth|firestore|storage|functions)['"]/;

  for (const rel of migratedFiles) {
    const content = readText(rel);
    assert.equal(
      firebaseImportPattern.test(content),
      false,
      `Forbidden Firebase SDK import found in ${rel}`,
    );
  }

  const firestoreSync = readText('src/lib/firestoreSync.ts');
  assert.equal(
    firestoreSync.includes('member_uid'),
    false,
    'firestoreSync must query public.users.uid (not non-existent member_uid)',
  );
  assert.ok(
    firestoreSync.includes('createInvestmentContractAtomic') &&
      firestoreSync.includes('approveKycViaServer') &&
      firestoreSync.includes('updateUserTierViaServer') &&
      firestoreSync.includes('redeemGiftAtomic(') &&
      firestoreSync.includes('withdrawRequestAtomic(') &&
      firestoreSync.includes('settleContractViaServer(') &&
      firestoreSync.includes('approvePointRequestViaServer(') &&
      firestoreSync.includes('rejectPointRequestViaServer(') &&
      firestoreSync.includes('updateMyPresence(') &&
      firestoreSync.includes('appendSignedContractIdsSelf('),
    'firestoreSync must route all money, KYC, tier, contract, status, and presence ops to real Supabase RPC / Edge Functions',
  );
  assert.equal(
    /payload\.(availableBalance|points)\s*=|userPatch\.(availableBalance|points)\s*=/.test(
      firestoreSync,
    ),
    false,
    'firestoreSync must not write balances directly from client',
  );

  const useAccount = readText('src/hooks/useAccount.ts');
  assert.ok(
    useAccount.includes('postgres_changes') && useAccount.includes('fetchSupabaseMyProfile'),
    'useAccount must sync read-only state via Supabase Postgres Realtime',
  );
});
