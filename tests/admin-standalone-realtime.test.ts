import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  buildProjectSupabaseRow,
  supabaseRowToProject,
} from '../src/lib/projectRowMapper';
import type { InvestmentProject } from '../src/types';

const ROOT = process.cwd();

function readText(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

test('Standalone Admin Portal entry files exist and are isolated from Member UI', () => {
  const adminHtml = readText('admin.html');
  assert.match(adminHtml, /id="admin-root"/, 'admin.html must define #admin-root mount container');
  assert.match(adminHtml, /src="\/src\/admin-main\.tsx"/, 'admin.html must boot /src/admin-main.tsx');
  assert.doesNotMatch(adminHtml, /\/src\/main\.jsx/, 'admin.html must not load member main.jsx');

  const adminMain = readText('src/admin-main.tsx');
  assert.match(adminMain, /StandaloneAdminApp/, 'admin-main.tsx must render StandaloneAdminApp');
  assert.doesNotMatch(adminMain, /from '\.\/App/, 'admin-main.tsx must not import member App');

  const standaloneApp = readText('src/pages/StandaloneAdminApp.tsx');
  assert.match(standaloneApp, /AdminAppPage/, 'StandaloneAdminApp must mount AdminAppPage');
  assert.match(standaloneApp, /useAccount/, 'StandaloneAdminApp must connect to live useAccount state');
  assert.doesNotMatch(
    standaloneApp,
    /HeroBanner|MemberCard|FeatureGrid|ProfilePage|TopUpPage|WithdrawPage/,
    'StandaloneAdminApp must not bundle member-only UI components',
  );
});

test('Vite config, _redirects, and appRoute support standalone /admin and /admin.html', () => {
  const viteConfig = readText('vite.config.js');
  assert.match(viteConfig, /admin:\s*path\.resolve\(process\.cwd\(\),\s*'admin\.html'\)/);
  assert.match(viteConfig, /standaloneAdminRoutePlugin/);
  assert.match(viteConfig, /entries:\s*\['index\.html',\s*'admin\.html'\]/);

  const redirects = readText('public/_redirects');
  assert.match(redirects, /^\/admin\s+\/admin\.html\s+200/m);
  assert.match(redirects, /^\/admin\/\*\s+\/admin\.html\s+200/m);
  assert.match(redirects, /^\/\*\s+\/index\.html\s+200/m);

  const appRoute = readText('src/lib/appRoute.ts');
  assert.match(appRoute, /export const ADMIN_STANDALONE_PATH/);
  assert.match(appRoute, /isStandaloneAdminDocument/);
  assert.match(appRoute, /relPath === '\/admin\.html'/);
});

test('buildProjectSupabaseRow and supabaseRowToProject preserve every editable project parameter', () => {
  const sample: InvestmentProject = {
    id: 'vh-global-gate-test',
    brand: 'Vinhomes',
    name: 'Vinhomes Global Gate Phân khu Tinh Hoa',
    location: 'Đông Anh, Hà Nội',
    scaleText: '385 ha · Đô thị sinh thái',
    profitRate: '+14.5%',
    profitRateNum: 14.5,
    durationText: '60 phút',
    durationMinutes: 60,
    minInvestmentText: '100 Tr',
    minInvestmentRaw: 100_000_000,
    maxInvestmentRaw: 5_000_000_000,
    progressPercent: 72,
    image: '/assets/projects/vf-haiphong-ev-hub.webp',
    panoramaImage: '/assets/projects/vf-vgreen-charging-pano.webp',
    badge: 'Mở bán đợt 2',
    paymentTerms: 'Trả gốc và lãi tự động ngay khi đáo hạn',
    projectValuation: '12.500 tỷ VNĐ',
    description: 'Thông số cập nhật trực tiếp từ trang quản trị viên',
    isOpen: false,
    scheduledOpenAt: 1798765432000,
    openedAt: 1798765000000,
    autoCloseAt: 1798769000000,
    autoNotifyOnToggle: true,
    lastAutoEventKey: 'open:1798765000000',
  };

  const row = buildProjectSupabaseRow(sample);
  assert.equal(row.project_key, sample.id);
  assert.equal(row.is_open, false);
  assert.equal(row.profit_rate_num, 14.5);
  assert.equal(row.duration_minutes, 60);
  assert.equal(row.min_investment, 100_000_000);
  assert.equal(row.max_investment, 5_000_000_000);
  assert.equal(row.progress_percent, 72);
  assert.equal(row.badge, sample.badge);
  assert.equal(row.project_valuation, sample.projectValuation);

  const restored = supabaseRowToProject(row);
  assert.equal(restored.id, sample.id);
  assert.equal(restored.brand, sample.brand);
  assert.equal(restored.name, sample.name);
  assert.equal(restored.location, sample.location);
  assert.equal(restored.scaleText, sample.scaleText);
  assert.equal(restored.profitRate, sample.profitRate);
  assert.equal(restored.profitRateNum, sample.profitRateNum);
  assert.equal(restored.durationText, sample.durationText);
  assert.equal(restored.durationMinutes, sample.durationMinutes);
  assert.equal(restored.minInvestmentRaw, sample.minInvestmentRaw);
  assert.equal(restored.maxInvestmentRaw, sample.maxInvestmentRaw);
  assert.equal(restored.progressPercent, sample.progressPercent);
  assert.equal(restored.image, sample.image);
  assert.equal(restored.panoramaImage, sample.panoramaImage);
  assert.equal(restored.badge, sample.badge);
  assert.equal(restored.paymentTerms, sample.paymentTerms);
  assert.equal(restored.projectValuation, sample.projectValuation);
  assert.equal(restored.description, sample.description);
  assert.equal(restored.isOpen, false);
  assert.equal(restored.scheduledOpenAt, sample.scheduledOpenAt);
  assert.equal(restored.openedAt, sample.openedAt);
  assert.equal(restored.autoCloseAt, sample.autoCloseAt);
  assert.equal(restored.autoNotifyOnToggle, true);
  assert.equal(restored.lastAutoEventKey, sample.lastAutoEventKey);
});

test('Admin realtime migration defines atomic balance RPC, self-service RPCs, app_settings RLS, and realtime publication', () => {
  const sql = readText('supabase/migrations/20261231090000_admin_realtime_ops_and_balance_rpc.sql');

  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.app_settings/i);
  assert.match(sql, /ALTER TABLE public\.app_settings ENABLE ROW LEVEL SECURITY/i);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.admin_adjust_balance_atomic/i);
  assert.match(sql, /FOR UPDATE/i, 'admin_adjust_balance_atomic must lock user row');
  assert.match(sql, /INSERT INTO public\.ledger_entries/i, 'admin_adjust_balance_atomic must write immutable ledger entry');
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.admin_adjust_balance_atomic[\s\S]*FROM PUBLIC, anon, authenticated/i);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.admin_adjust_balance_atomic[\s\S]*TO service_role/i);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.submit_deposit_request_self/i);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.mark_direct_message_read_self/i);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.sign_direct_message_contract_self/i);
  assert.match(sql, /REPLICA IDENTITY FULL/i);
  assert.match(sql, /ALTER PUBLICATION supabase_realtime ADD TABLE/i);
});

test('Edge Function admin-ops exposes atomic adjust-balance route and emits realtime transaction notifications', () => {
  const fnSource = readText('supabase/functions/admin-ops/index.ts');
  assert.match(fnSource, /\^users\\\/\(\[\^\/\]\+\)\\\/adjust-balance\$/);
  assert.match(fnSource, /admin_adjust_balance_atomic/);
  assert.match(fnSource, /from\('notifications'\)\.insert/);

  const apiSource = readText('src/lib/serverOpsApi.ts');
  assert.match(apiSource, /export async function adjustUserBalanceViaServer/);
  assert.match(apiSource, /function buildServerDirectNotice/);
});

test('useAccount realtime subscriptions cover CSKH chat, wallet transactions, projects, direct messages, and settings', () => {
  const hookSource = readText('src/hooks/useAccount.ts');

  for (const table of [
    'users',
    'transactions',
    'investment_contracts',
    'interest_logs',
    'cskh_messages',
    'investment_projects',
    'project_statuses',
    'direct_messages',
    'app_settings',
  ]) {
    assert.match(
      hookSource,
      new RegExp(`table:\\s*'${table}'`),
      `useAccount.ts must subscribe to Supabase Realtime changes for table '${table}'`,
    );
  }

  assert.match(hookSource, /adjustUserBalanceViaServer\(/, 'admin.adjustUserPoints must call atomic server RPC');
  assert.match(hookSource, /supabaseRowToProject\(/, 'useAccount.ts must decode full project rows via supabaseRowToProject');
  assert.match(hookSource, /new BroadcastChannel/, 'useAccount.ts must keep cross-tab BroadcastChannel realtime sync');
});

test('Admin Control Center provides live approval queue, quick balance adjust, 1-click project open/close, and safe links', () => {
  const portal = readText('src/components/admin-v2/AdminPortalV2.tsx');
  const liveOps = readText('src/components/admin-v2/LiveOpsControlBar.tsx');
  const cards = readText('src/components/admin-v2/PropertyCards.tsx');

  assert.match(portal, /LivePendingOpsPanel/);
  assert.match(portal, /QuickBalanceAdjustModal/);
  assert.match(portal, /onQuickToggleStatus/);
  assert.match(portal, /onQuickEdit/);
  assert.match(portal, /href=\{MEMBER_ROUTE_PATH\}/);
  assert.match(cards, /onQuickToggleStatus/);
  assert.match(cards, /onQuickEdit/);

  // Security & iframe compliance: never use window.open or window.alert in new/updated Admin modules
  for (const [label, src] of [
    ['StandaloneAdminApp.tsx', readText('src/pages/StandaloneAdminApp.tsx')],
    ['LiveOpsControlBar.tsx', liveOps],
    ['AdminPortalV2.tsx', portal],
    ['PropertyCards.tsx', cards],
  ]) {
    assert.doesNotMatch(src, /window\.open\(/, `${label} must not call window.open()`);
    assert.doesNotMatch(src, /window\.alert\(/, `${label} must not call window.alert()`);
  }
});
