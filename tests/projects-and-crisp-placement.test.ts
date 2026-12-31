import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { DEFAULT_PROJECTS } from '../src/data/projects.ts';
import { mergeVisibleMemberProjects } from '../src/lib/projectCatalogMerge.ts';

const ROOT = process.cwd();

function readText(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

test('mergeVisibleMemberProjects keeps closed project cards visible when Admin closes some projects', () => {
  const openOnlyFromOldRls = DEFAULT_PROJECTS.slice(0, 2).map((p) => ({ ...p, isOpen: true }));
  const statuses: Record<string, boolean> = {};
  DEFAULT_PROJECTS.forEach((p, idx) => {
    statuses[p.id] = idx < 2;
  });

  const merged = mergeVisibleMemberProjects({
    remoteProjects: openOnlyFromOldRls,
    remoteStatuses: statuses,
    previousProjects: DEFAULT_PROJECTS,
    defaultProjects: DEFAULT_PROJECTS,
  });

  assert.equal(merged.projects.length, DEFAULT_PROJECTS.length);
  assert.equal(merged.projects.filter((p) => p.isOpen).length, 2);
  assert.equal(merged.projects.filter((p) => p.isOpen === false).length, DEFAULT_PROJECTS.length - 2);
});

test('mergeVisibleMemberProjects keeps all cards visible as closed even when Admin closes every project', () => {
  const allClosedStatuses: Record<string, boolean> = {};
  DEFAULT_PROJECTS.forEach((p) => {
    allClosedStatuses[p.id] = false;
  });

  const merged = mergeVisibleMemberProjects({
    remoteProjects: [],
    remoteStatuses: allClosedStatuses,
    previousProjects: [],
    defaultProjects: DEFAULT_PROJECTS,
  });

  assert.equal(merged.projects.length, DEFAULT_PROJECTS.length);
  assert.ok(merged.projects.every((p) => p.isOpen === false));
});

test('Supabase RLS migration and EcosystemInvestmentPage keep closed investment cards visible', () => {
  const migration = readText('supabase/migrations/20261231100000_public_view_closed_projects.sql');
  assert.match(migration, /CREATE POLICY projects_select_all/);
  assert.match(migration, /ON public\.investment_projects FOR SELECT/);
  assert.match(migration, /USING \(TRUE\)/);

  const page = readText('src/components/EcosystemInvestmentPage.tsx');
  assert.match(page, /PROJECTS_BY_BRAND/);
  assert.match(page, /Đang tạm đóng/);
  assert.match(page, /Tạm đóng nhận vốn/);
});

test('Crisp floating bubble is hidden globally and attached to Profile Help Center', () => {
  const externalChat = readText('src/lib/externalSupportChat.ts');
  assert.match(externalChat, /chat:hide/);
  assert.match(externalChat, /chat:closed/);
  assert.match(externalChat, /export function openExternalSupportChat/);
  assert.match(externalChat, /window\.\$crisp\.push\(\['do', 'chat:open'\]\)/);

  const supportWidget = readText('src/components/SupportChatWidget.tsx');
  assert.match(supportWidget, /export function SupportChatWidget/);
  assert.doesNotMatch(supportWidget, /export function openExternalSupportChat/);

  const profilePage = readText('src/components/ProfilePage.tsx');
  assert.match(profilePage, /openExternalSupportChat/);
  assert.match(profilePage, /Trung tâm trợ giúp & CSKH 24\/7/);
  assert.match(profilePage, /Mở khung nhắn tin hỗ trợ Crisp/);
});
