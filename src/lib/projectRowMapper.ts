import {
  DEFAULT_PROJECTS,
  formatMinInvestmentText,
  formatProfitRateStr,
  getDefaultImageForBrand,
  parseProfitRateNum,
  resolveProjectImage,
  resolveProjectPanorama,
} from '../data/projects';
import type { InvestmentBrand, InvestmentProject } from '../types';

const VALID_BRANDS: readonly InvestmentBrand[] = [
  'Vinhomes',
  'VinFast',
  'Vinpearl',
  'Quỹ VinGroup',
];

function clampStr(value: unknown, max: number, fallback = ''): string {
  if (typeof value !== 'string') return fallback;
  return value.length > max ? value.slice(0, max) : value;
}

function sanitizeId(raw: string, fallbackPrefix = 'id'): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  return cleaned || `${fallbackPrefix}-${Date.now()}`;
}

function normalizeProjectBrand(raw: unknown): InvestmentBrand {
  return typeof raw === 'string' && (VALID_BRANDS as readonly string[]).includes(raw)
    ? (raw as InvestmentBrand)
    : 'Vinhomes';
}

function isSafeDisplayImage(value: unknown, maxLen: number): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLen) return false;
  return (
    trimmed.startsWith('data:image/') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('/')
  );
}

function sanitizeProjectImage(raw: unknown, brand: InvestmentBrand, projectId = ''): string {
  const fallback =
    (projectId ? DEFAULT_PROJECTS.find((p) => p.id === projectId)?.image : undefined) ??
    getDefaultImageForBrand(brand);
  if (isSafeDisplayImage(raw, 280_000)) {
    return resolveProjectImage(projectId, raw.trim(), brand);
  }
  return fallback;
}

function sanitizeProjectPanorama(raw: unknown, projectId = ''): string | undefined {
  if (typeof raw === 'string' && raw.trim() === '') return undefined;
  if (isSafeDisplayImage(raw, 340_000)) {
    return resolveProjectPanorama(projectId, raw.trim());
  }
  return resolveProjectPanorama(projectId, undefined);
}

function parseOptionalEpochMs(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
    return Math.round(val);
  }
  if (typeof val === 'string' && val.trim().length > 0) {
    const parsed = Date.parse(val);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return null;
}

/** Ánh xạ 1:1 từ bản ghi `public.investment_projects` (Supabase Postgres) sang `InvestmentProject`. */
export function supabaseRowToProject(row: Record<string, unknown>): InvestmentProject {
  const projectKey = sanitizeId(String(row.project_key ?? row.id ?? 'proj'), 'proj');
  const brand = normalizeProjectBrand(row.brand);
  const rawRateNum =
    typeof row.profit_rate_num === 'number'
      ? row.profit_rate_num
      : typeof row.profit_rate_num === 'string' && row.profit_rate_num.trim() !== ''
        ? Number(row.profit_rate_num)
        : NaN;
  const rateNum =
    Number.isFinite(rawRateNum) && rawRateNum > 0
      ? Math.max(0.01, Math.min(1000, Math.round(rawRateNum * 100) / 100))
      : parseProfitRateNum(typeof row.profit_rate_label === 'string' ? row.profit_rate_label : '2%');
  const profitRate =
    typeof row.profit_rate_label === 'string' && row.profit_rate_label.trim()
      ? clampStr(row.profit_rate_label.trim(), 24)
      : formatProfitRateStr(rateNum);

  const rawMin = Number(row.duration_minutes);
  const durationMinutes =
    Number.isFinite(rawMin) && rawMin >= 1
      ? Math.max(1, Math.min(525_600, Math.round(rawMin)))
      : 10;
  const durationText =
    typeof row.duration_text === 'string' &&
    row.duration_text.trim().length > 0 &&
    /phút/i.test(row.duration_text)
      ? clampStr(row.duration_text.trim(), 40)
      : `${durationMinutes} phút`;

  const rawMinInv = Number(row.min_investment);
  const minInvestmentRaw =
    Number.isFinite(rawMinInv) && rawMinInv > 0
      ? Math.min(1_000_000_000_000, Math.round(rawMinInv))
      : 20_000_000;
  const rawMaxInv = Number(row.max_investment);
  const maxInvestmentRaw =
    Number.isFinite(rawMaxInv) && rawMaxInv >= minInvestmentRaw
      ? Math.min(1_000_000_000_000, Math.round(rawMaxInv))
      : Math.max(minInvestmentRaw, minInvestmentRaw * 100);

  const rawProgress = Number(row.progress_percent);
  const progressPercent = Number.isFinite(rawProgress)
    ? Math.max(0, Math.min(100, Math.round(rawProgress)))
    : 50;
  const rawSort = Number(row.sort_order);
  const sortOrder = Number.isFinite(rawSort) ? Math.max(0, Math.round(rawSort)) : 100;
  const isOpen = row.is_open !== false;

  const description =
    typeof row.description === 'string' && row.description.trim().length > 0
      ? clampStr(row.description.trim(), 1200)
      : typeof row.subtitle === 'string'
        ? clampStr(row.subtitle.trim(), 1200)
        : '';

  return {
    id: projectKey,
    brand,
    name: clampStr(row.name, 200, 'Gói dự án VinClub'),
    location: clampStr(row.location, 120, 'Việt Nam'),
    scaleText: clampStr(row.scale_text, 120, 'Đang cập nhật'),
    image: sanitizeProjectImage(row.image_url, brand, projectKey),
    panoramaImage: sanitizeProjectPanorama(row.panorama_image, projectKey),
    badge: clampStr(
      row.badge,
      120,
      isOpen ? `ĐANG MỞ ĐẦU TƯ • ${brand.toUpperCase()}` : `TẠM ĐÓNG • ${brand.toUpperCase()}`,
    ),
    profitRate,
    profitRateNum: rateNum,
    durationText,
    durationMinutes,
    durationDays: durationMinutes,
    minInvestmentText: formatMinInvestmentText(minInvestmentRaw),
    minInvestmentRaw,
    maxInvestmentRaw,
    projectValuation: clampStr(
      row.project_valuation,
      160,
      'Theo hồ sơ phê duyệt hệ sinh thái VinGroup',
    ),
    paymentTerms: clampStr(
      row.payment_terms,
      300,
      'Thanh toán gốc và lợi nhuận toàn kỳ trực tiếp về tài khoản đối soát',
    ),
    description,
    progressPercent,
    isOpen,
    sortOrder,
    scheduledOpenAt: parseOptionalEpochMs(row.scheduled_open_at),
    openedAt: parseOptionalEpochMs(row.opened_at),
    autoCloseAt: parseOptionalEpochMs(row.auto_close_at),
    autoNotifyOnToggle: Boolean(row.auto_notify_on_toggle),
    lastAutoEventKey:
      typeof row.last_auto_event_key === 'string' && row.last_auto_event_key.trim()
        ? clampStr(row.last_auto_event_key.trim(), 80)
        : undefined,
  };
}

/** Tạo payload chuẩn để upsert vào `public.investment_projects` (Supabase Postgres). */
export function buildProjectSupabaseRow(project: InvestmentProject): Record<string, unknown> {
  const cleanId = sanitizeId(project.id, 'proj');
  const brand = normalizeProjectBrand(project.brand);
  const rawRate =
    typeof project.profitRateNum === 'number' &&
    Number.isFinite(project.profitRateNum) &&
    project.profitRateNum > 0
      ? project.profitRateNum
      : parseProfitRateNum(project.profitRate);
  const profitRateNum = Math.max(0.01, Math.min(1000, Math.round(rawRate * 100) / 100));
  const rawMinutes =
    typeof project.durationMinutes === 'number' &&
    Number.isFinite(project.durationMinutes) &&
    project.durationMinutes >= 1
      ? project.durationMinutes
      : Number(project.durationDays) || 10;
  const durationMinutes = Math.max(1, Math.min(525_600, Math.round(rawMinutes)));
  const minInvestment = Math.max(
    1,
    Math.min(1_000_000_000_000, Math.round(Number(project.minInvestmentRaw) || 20_000_000)),
  );
  const maxCandidate = Math.round(Number(project.maxInvestmentRaw) || minInvestment * 100);
  const maxInvestment = Math.max(minInvestment, Math.min(1_000_000_000_000, maxCandidate));
  const progressPercent = Math.max(
    0,
    Math.min(100, Math.round(Number(project.progressPercent) || 50)),
  );
  const sortOrder = Math.max(0, Math.min(100_000, Math.round(Number(project.sortOrder) || 0)));
  const isOpen = project.isOpen !== false;
  const description = clampStr(project.description?.trim() ?? '', 1200);
  const subtitle = clampStr(description.slice(0, 200), 200);
  const toIsoOrNull = (val: number | null | undefined): string | null =>
    typeof val === 'number' && Number.isFinite(val) && val > 0
      ? new Date(Math.round(val)).toISOString()
      : null;

  return {
    project_key: cleanId,
    brand,
    name: clampStr(project.name.trim(), 200, 'Gói dự án VinClub'),
    location: clampStr(project.location.trim(), 120, 'Việt Nam'),
    scale_text: clampStr(project.scaleText.trim(), 120, 'Đang cập nhật'),
    subtitle: subtitle || null,
    description: description || null,
    profit_rate_label: clampStr(project.profitRate?.trim() || formatProfitRateStr(profitRateNum), 24),
    profit_rate_num: profitRateNum,
    duration_text: clampStr(
      project.durationText?.trim() && /phút/i.test(project.durationText)
        ? project.durationText.trim()
        : `${durationMinutes} phút`,
      40,
    ),
    duration_minutes: durationMinutes,
    min_investment: minInvestment,
    max_investment: maxInvestment,
    progress_percent: progressPercent,
    is_open: isOpen,
    sort_order: sortOrder,
    image_url: sanitizeProjectImage(project.image, brand, cleanId),
    panorama_image: sanitizeProjectPanorama(project.panoramaImage, cleanId) ?? null,
    badge: clampStr(
      project.badge?.trim() ||
        (isOpen ? `ĐANG MỞ ĐẦU TƯ • ${brand.toUpperCase()}` : `TẠM ĐÓNG • ${brand.toUpperCase()}`),
      120,
    ),
    payment_terms: clampStr(
      project.paymentTerms?.trim() ||
        'Thanh toán gốc và lợi nhuận toàn kỳ trực tiếp về tài khoản đối soát',
      300,
    ),
    project_valuation: clampStr(
      project.projectValuation?.trim() || 'Theo hồ sơ phê duyệt hệ sinh thái VinGroup',
      160,
    ),
    scheduled_open_at: toIsoOrNull(project.scheduledOpenAt),
    opened_at: toIsoOrNull(project.openedAt),
    auto_close_at: toIsoOrNull(project.autoCloseAt),
    auto_notify_on_toggle: Boolean(project.autoNotifyOnToggle),
    last_auto_event_key: project.lastAutoEventKey
      ? clampStr(project.lastAutoEventKey.trim(), 80)
      : null,
  };
}
