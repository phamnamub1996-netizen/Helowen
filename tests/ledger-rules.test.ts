import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();

function readMigration(filename: string): string {
  return fs.readFileSync(path.join(ROOT, 'supabase/migrations', filename), 'utf8');
}

test('Immutable ledger and audit log triggers block UPDATE/DELETE', () => {
  const rpcSql = readMigration('20260101000004_ledger_and_atomic_rpcs.sql');
  assert.match(rpcSql, /CREATE OR REPLACE FUNCTION public\.prevent_immutable_mutation\(\)/i);
  assert.match(rpcSql, /ON public\.ledger_entries\b/i);
  assert.match(rpcSql, /ON public\.admin_audit_logs\b/i);
  assert.match(rpcSql, /BEFORE UPDATE OR DELETE/i);
});

test('Atomic RPCs enforce FOR UPDATE locks, QR 10-min expiry, and receipt_sha256 dedupe', () => {
  const domainSql = readMigration('20260101000003_full_domain_tables.sql');
  const rpcSql = readMigration('20260101000004_ledger_and_atomic_rpcs.sql');

  assert.match(domainSql, /receipt_sha256/i, 'transactions must track receipt_sha256');
  assert.match(domainSql, /pending.*reviewing.*verified.*rejected/is, 'transaction status lifecycle must include reviewing/verified/rejected');
  assert.match(domainSql, /payment_method.*'wallet'/is, 'investment_contracts default payment_method must be wallet');
  assert.match(domainSql, /'Vinhomes'.*'VinFast'.*'Vinpearl'.*'Quỹ VinGroup'/s, 'brand CHECK constraint must preserve 4 standard brands');
  assert.match(domainSql, /legacy_firebase_uid/i, 'users must keep legacy_firebase_uid mapping column');

  assert.match(rpcSql, /FOR UPDATE/i, 'Balance-mutating RPCs must lock rows with FOR UPDATE');
  assert.match(rpcSql, /interval '10 minutes'/i, 'QR session must expire after 10 minutes');
  assert.match(rpcSql, /'interest'/i, 'Daily interest settlement must record kind = interest');
  assert.match(rpcSql, /CREATE OR REPLACE FUNCTION public\.verify_ledger_integrity\(\)/i);
  assert.match(rpcSql, /CREATE OR REPLACE FUNCTION public\.admin_delete_user_cascade\(/i);

  const wheelContractSql = readMigration('20260101000006_wheel_and_contract_rpcs.sql');
  assert.match(wheelContractSql, /CREATE OR REPLACE FUNCTION public\.wheel_buy_spin_atomic\(/i);
  assert.match(wheelContractSql, /CREATE OR REPLACE FUNCTION public\.wheel_spin_settle_atomic\(/i);
  assert.match(wheelContractSql, /CREATE OR REPLACE FUNCTION public\.create_investment_contract_atomic\(/i);
  assert.match(wheelContractSql, /FOR UPDATE/i);
  assert.match(wheelContractSql, /'wallet'/i);

  const wheelEdge = fs.readFileSync(path.join(ROOT, 'supabase/functions/wheel/index.ts'), 'utf8');
  assert.match(wheelEdge, /wheel_buy_spin_atomic/);
  assert.match(wheelEdge, /wheel_spin_settle_atomic/);

  const walletRpcSql = readMigration('20260101000007_wallet_gift_withdraw_rpcs.sql');
  for (const fnName of [
    'redeem_gift_atomic',
    'withdraw_request_atomic',
    'settle_investment_contract_atomic',
    'update_presence_self',
    'append_signed_contract_ids_self',
  ]) {
    assert.match(
      walletRpcSql,
      new RegExp(`CREATE OR REPLACE FUNCTION public\\.${fnName}\\(`, 'i'),
      `Missing RPC public.${fnName} in migration 000007`,
    );
  }
  assert.match(walletRpcSql, /FOR UPDATE/i);
  assert.match(walletRpcSql, /ledger_entries/i);
  assert.match(
    walletRpcSql,
    /GRANT EXECUTE ON FUNCTION public\.settle_investment_contract_atomic\([^)]+\) TO service_role;/i,
    'settle_investment_contract_atomic must be restricted to service_role',
  );

  const adminEdge = fs.readFileSync(path.join(ROOT, 'supabase/functions/admin-ops/index.ts'), 'utf8');
  assert.match(adminEdge, /settle_investment_contract_atomic/);
});

test('No Supabase cron SQL file embeds hardcoded secrets', () => {
  const sqlDir = path.join(ROOT, 'supabase/migrations');
  for (const file of fs.readdirSync(sqlDir).filter((f) => f.endsWith('.sql'))) {
    const content = fs.readFileSync(path.join(sqlDir, file), 'utf8');
    assert.equal(
      /eyJhbGciOi[A-Za-z0-9_-]{10,}/.test(content),
      false,
      `Hardcoded JWT found in ${file}`,
    );
    assert.equal(
      /x-cron-secret['"]?\s*[:=]\s*['"][A-Za-z0-9_-]{12,}['"]/i.test(content),
      false,
      `Hardcoded CRON_SECRET found in ${file}`,
    );
  }
});
