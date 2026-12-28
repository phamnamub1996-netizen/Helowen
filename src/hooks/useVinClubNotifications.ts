import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getSupabaseClient } from '../lib/supabase';
import { markSupabaseNotificationRead } from '../lib/supabaseData';

export interface TimestampLike {
  toMillis: () => number;
  seconds: number;
  nanoseconds: number;
}

function makeTimestamp(ms: number): TimestampLike {
  const safe = Number.isFinite(ms) ? ms : Date.now();
  return {
    toMillis: () => safe,
    seconds: Math.floor(safe / 1000),
    nanoseconds: (safe % 1000) * 1_000_000,
  };
}

type DocumentData = Record<string, unknown>;
import {
  formatBankingCommaNumber,
  formatShortVietnamTimestamp,
  maskBankingAccount,
  parseBalanceAlertNotice,
} from '../lib/balanceAlert';
import { playSoftNotificationChime } from '../lib/soundAlert';
import { sendSystemPushNotification } from '../lib/pwaPush';
import type { DirectInboxMessage } from '../types';

export type VinClubNotificationType = 'in' | 'out' | 'project' | 'system';

export interface VinClubNotification {
  id: string;
  userId: string;
  type: VinClubNotificationType;
  title: string;
  content: string;
  // Thông tin biến động số dư (in / out)
  amount?: string;
  balance?: string;
  account?: string;
  // Thông tin dự án Rich Media (project)
  imageUrl?: string;
  projectName?: string;
  badgeText?: string;
  interestRate?: string;
  minInvest?: string;
  actionUrl?: string;
  // Trạng thái đọc & thời gian
  isRead: boolean;
  readByUserIds?: string[];
  createdAt: TimestampLike | null;
  createdMs: number;
  source: 'firestore' | 'legacy';
  dbNumericId?: number;
}

const NOTIFICATIONS_TABLE = 'notifications';

export function isNotificationReadForUser(
  item: VinClubNotification,
  currentUserId: string,
): boolean {
  if (item.userId === 'all') {
    if (Array.isArray(item.readByUserIds) && item.readByUserIds.includes(currentUserId)) {
      return true;
    }
    return Boolean(item.isRead);
  }
  return Boolean(item.isRead);
}

/**
 * Định dạng thời gian tương đối tiếng Việt gọn gàng:
 * "bây giờ", "1 phút trước", "2 phút trước", "1 giờ trước", "2 ngày trước"...
 */
export function formatRelativeNotificationTime(createdMs: number, nowMs: number = Date.now()): string {
  const diffSec = Math.max(0, Math.floor((nowMs - createdMs) / 1000));
  if (diffSec < 45) return 'bây giờ';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${Math.max(1, diffMin)} phút trước`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} giờ trước`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 7) return `${diffDay} ngày trước`;
  const d = new Date(createdMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${String(d.getFullYear()).slice(-2)}`;
}

/** Chuyển đổi số tiền bất kỳ sang dạng dấu phẩy SMS Banking (VD: 36,990,000) */
function normalizeCommaAmount(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (!digits) return '0';
  return formatBankingCommaNumber(Number(digits));
}

export type VinClubNotificationGroup = 'balance' | 'investment' | 'upcoming' | 'system';

export interface ClassifiedNotificationMeta {
  group: VinClubNotificationGroup;
  heading: string;
  kindLabel: string;
  statusLabel: string | null;
  statusTone: 'amber' | 'emerald' | 'rose' | 'sky';
  deltaDisplay: string | null;
  isDebit: boolean;
  balanceAfterDisplay: string | null;
  projectCode: string | null;
  fullTimeStr: string;
  isRejectedDeposit: boolean;
}

export function formatFullNotificationTime(createdMs: number): string {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Ho_Chi_Minh',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date(createdMs));
    const pick = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
    const hh = pick('hour') === '24' ? '00' : pick('hour');
    return `${pick('day')}/${pick('month')}/${pick('year')} ${hh}:${pick('minute')}`;
  } catch {
    return formatShortVietnamTimestamp(new Date(createdMs));
  }
}

export function classifyVinClubNotification(item: VinClubNotification): ClassifiedNotificationMeta {
  const titleLower = (item.title || '').toLowerCase();
  const contentLower = (item.content || '').toLowerCase();
  const badgeLower = (item.badgeText || '').toLowerCase();
  const combined = `${titleLower} ${contentLower} ${badgeLower}`;
  const fullTimeStr = formatFullNotificationTime(item.createdMs);

  // Extract explicit amount (+/-) and balance after transaction
  const smsMatch = (item.content || '').match(
    /GD:\s*([+-][\d.,]+\s*(?:VND|VNĐ))[^|]*\|\s*[^|]*\|\s*SD:\s*([\d.,]+\s*(?:VND|VNĐ))/i,
  );
  const rawDelta =
    item.amount ||
    smsMatch?.[1]?.replace(/\s+/g, '') ||
    (item.content || '').match(/([+-]\s*[\d.,]+\s*(?:VND|VNĐ|đồng|đ))/i)?.[1]?.replace(/\s+/g, '') ||
    null;
  const rawBalance =
    item.balance ||
    smsMatch?.[2]?.replace(/\s+/g, '') ||
    (item.content || '').match(/(?:SD:|Số dư(?:\s*sau(?:\s*GD|\s*biến động)?)?:?)\s*([\d.,]+\s*(?:VND|VNĐ|đồng|đ))/i)?.[1]?.trim() ||
    null;

  const projectCodeMatch = (item.content || '').match(
    /(?:Mã(?:\s*dự án|\s*DA|\s*HĐ)?|Code|Ref):\s*([A-Z0-9_-]{3,40})/i,
  );
  const projectCode = projectCodeMatch?.[1] ?? (item.type === 'project' ? item.actionUrl || null : null);

  // 4. Gói dự án sắp diễn ra
  if (item.type === 'project') {
    return {
      group: 'upcoming',
      heading: 'Gói dự án sắp diễn ra',
      kindLabel: 'Dự án sắp mở',
      statusLabel: item.badgeText || 'Sắp mở nhận vốn',
      statusTone: 'sky',
      deltaDisplay: null,
      isDebit: false,
      balanceAfterDisplay: null,
      projectCode,
      fullTimeStr,
      isRejectedDeposit: false,
    };
  }

  // 3. Gói đầu tư (đầu tư dự án / giải ngân / phân bổ vốn)
  const isInvestment =
    badgeLower.includes('đầu tư') ||
    titleLower.includes('gói đầu tư') ||
    titleLower.includes('đầu tư dự án') ||
    item.id.startsWith('ntf-inv-') ||
    item.id.startsWith('dm-inv-') ||
    contentLower.includes('phân bổ vốn') ||
    contentLower.includes('giải ngân vốn');

  if (isInvestment) {
    const isPayout =
      titleLower.includes('tất toán') ||
      contentLower.includes('tất toán') ||
      (rawDelta?.startsWith('+') ?? false);
    return {
      group: 'investment',
      heading: 'Gói đầu tư',
      kindLabel: 'Đầu tư dự án',
      statusLabel: isPayout ? 'Hoàn tất' : 'Đã giải ngân',
      statusTone: 'emerald',
      deltaDisplay: rawDelta,
      isDebit: !isPayout && (item.type === 'out' || Boolean(rawDelta?.startsWith('-'))),
      balanceAfterDisplay: rawBalance,
      projectCode,
      fullTimeStr,
      isRejectedDeposit: false,
    };
  }

  // 1 & 2. Biến động số dư (Nạp tiền / Rút tiền / Lãi / Điều chỉnh)
  const isBalance =
    item.type === 'in' ||
    item.type === 'out' ||
    titleLower.includes('biến động số dư') ||
    combined.includes('nạp tiền') ||
    combined.includes('rút tiền') ||
    combined.includes('hoàn tiền');

  if (isBalance) {
    const isDeposit =
      badgeLower.includes('nạp') ||
      combined.includes('yêu cầu nạp') ||
      combined.includes('nạp tiền') ||
      combined.includes('nap tien') ||
      combined.includes('từ chối nạp') ||
      combined.includes('tu choi nap') ||
      item.id.includes('nap-');
    const isWithdraw =
      badgeLower.includes('rút') ||
      combined.includes('rút tiền') ||
      combined.includes('rut tien') ||
      combined.includes('hoàn tiền') ||
      combined.includes('hoan tien') ||
      item.id.includes('rut-');

    let kindLabel = 'Biến động ví';
    if (isDeposit && !isWithdraw) kindLabel = 'Nạp tiền';
    else if (isWithdraw) kindLabel = 'Rút tiền';
    else if (combined.includes('lãi') || item.id.includes('dm-int-')) kindLabel = 'Lãi 09:00';

    let statusLabel: string | null = null;
    let statusTone: 'amber' | 'emerald' | 'rose' | 'sky' = item.type === 'out' ? 'rose' : 'emerald';
    let isRejectedDeposit = false;

    if (combined.includes('hoàn tiền') || combined.includes('hoan tien')) {
      statusLabel = 'Hoàn tiền';
      statusTone = 'sky';
    } else if (combined.includes('từ chối') || combined.includes('tu choi')) {
      statusLabel = 'Từ chối';
      statusTone = 'rose';
      if (isDeposit) isRejectedDeposit = true;
    } else if (combined.includes('chờ duyệt') || combined.includes('cho duyet')) {
      statusLabel = 'Chờ duyệt';
      statusTone = 'amber';
    } else if (
      combined.includes('đang xử lý') ||
      combined.includes('dang xu ly') ||
      combined.includes('chờ phê duyệt') ||
      combined.includes('cho phe duyet') ||
      combined.includes('đang giữ')
    ) {
      statusLabel = 'Đang xử lý';
      statusTone = 'amber';
    } else if (isWithdraw) {
      statusLabel = 'Hoàn tất';
      statusTone = 'emerald';
    } else {
      statusLabel = 'Thành công';
      statusTone = 'emerald';
    }

    return {
      group: 'balance',
      heading: 'Biến động số dư',
      kindLabel,
      statusLabel,
      statusTone,
      deltaDisplay: rawDelta,
      isDebit: !isRejectedDeposit && (item.type === 'out' || Boolean(rawDelta?.startsWith('-'))),
      balanceAfterDisplay: rawBalance,
      projectCode,
      fullTimeStr,
      isRejectedDeposit,
    };
  }

  return {
    group: 'system',
    heading: item.title || 'Thông báo hệ thống',
    kindLabel: 'Hệ thống',
    statusLabel: null,
    statusTone: 'sky',
    deltaDisplay: null,
    isDebit: false,
    balanceAfterDisplay: null,
    projectCode,
    fullTimeStr,
    isRejectedDeposit: false,
  };
}

/**
 * Chuẩn hóa nội dung biến động số dư (in/out) sang đúng mẫu SMS Banking VinClub:
 * giữ nguyên nội dung thực tế cho Nạp tiền / Rút tiền / Đầu tư dự án.
 */
export function formatVinClubSmsBody(item: VinClubNotification): string {
  const raw = (item.content || '').trim();
  if (/^TK\s+\S+\s*\|\s*GD:\s*[+-]/i.test(raw)) {
    return raw;
  }

  const isDebit = item.type === 'out';
  const sign = isDebit ? '-' : '+';
  const defaultNd = isDebit
    ? 'RUT TIEN ve tai khoan ngan hang ca nhan'
    : 'VINCLUB cong tien thanh cong';

  const legacyMatch = raw.match(
    /^SD TK\s+(\S+)\s+([+-])([\d.,]+)\s*(?:VNĐ|VND|đồng|đ)\s+(?:lúc|luc)\s+(\d{2})-(\d{2})-(\d{4})\s+(\d{2}:\d{2})(?::\d{2})?\.\s*SD\s+([\d.,]+)\s*(?:đồng|VNĐ|VND|đ)\.(?:\s*(?:Mã|Ref)\s+.*?(?:\.\s*)?([^.]+)\.?)?/i,
  );
  if (legacyMatch) {
    const maskedAcc = maskBankingAccount(legacyMatch[1]);
    const matchSign = legacyMatch[2] === '-' ? '-' : '+';
    const amt = normalizeCommaAmount(legacyMatch[3]);
    const shortDate = `${legacyMatch[4]}/${legacyMatch[5]}/${legacyMatch[6].slice(-2)} ${legacyMatch[7]}`;
    const bal = normalizeCommaAmount(legacyMatch[8]);
    const nd =
      legacyMatch[9]?.trim() ||
      (matchSign === '-' ? 'RUT TIEN ve tai khoan ngan hang ca nhan' : 'VINCLUB cong tien thanh cong');
    return `TK ${maskedAcc}|GD: ${matchSign}${amt}VND | ${shortDate} |SD:${bal}VND|ND: ${nd}`;
  }

  if (raw) {
    return raw;
  }

  if (item.amount || item.balance) {
    const maskedAcc = maskBankingAccount(item.account || '18xxx018');
    const amt = normalizeCommaAmount(item.amount || '0');
    const bal = normalizeCommaAmount(item.balance || '0');
    const shortDate = formatShortVietnamTimestamp(new Date(item.createdMs));
    return `TK ${maskedAcc}|GD: ${sign}${amt}VND | ${shortDate} |SD:${bal}VND|ND: ${defaultNd}`;
  }

  return raw;
}

function mapFirestoreDoc(
  docId: string,
  data: DocumentData,
  currentUserId: string,
): VinClubNotification {
  const rawType = data.type;
  const type: VinClubNotificationType =
    rawType === 'in' || rawType === 'out' || rawType === 'project' || rawType === 'system'
      ? rawType
      : 'system';

  const maybeCreatedAt = data.createdAt as { toMillis?: unknown } | null | undefined;
  const createdAt: TimestampLike | null =
    maybeCreatedAt && typeof maybeCreatedAt.toMillis === 'function'
      ? (maybeCreatedAt as TimestampLike)
      : null;

  const readByUserIds = Array.isArray(data.readByUserIds)
    ? data.readByUserIds.filter((x): x is string => typeof x === 'string')
    : undefined;

  const userId = typeof data.userId === 'string' && data.userId ? data.userId : currentUserId;
  const rawIsRead = Boolean(data.isRead);
  const isRead =
    userId === 'all'
      ? rawIsRead || Boolean(readByUserIds?.includes(currentUserId))
      : rawIsRead;

  return {
    id: typeof data.id === 'string' && data.id ? data.id : docId,
    userId,
    type,
    title: typeof data.title === 'string' && data.title.trim() ? data.title.trim() : 'Thông báo VinClub',
    content: typeof data.content === 'string' ? data.content.trim() : '',
    amount: typeof data.amount === 'string' ? data.amount : undefined,
    balance: typeof data.balance === 'string' ? data.balance : undefined,
    account: typeof data.account === 'string' ? data.account : undefined,
    imageUrl: typeof data.imageUrl === 'string' ? data.imageUrl : undefined,
    projectName: typeof data.projectName === 'string' ? data.projectName : undefined,
    badgeText: typeof data.badgeText === 'string' ? data.badgeText : undefined,
    interestRate: typeof data.interestRate === 'string' ? data.interestRate : undefined,
    minInvest: typeof data.minInvest === 'string' ? data.minInvest : undefined,
    actionUrl: typeof data.actionUrl === 'string' ? data.actionUrl : undefined,
    isRead,
    readByUserIds,
    createdAt,
    createdMs: createdAt ? createdAt.toMillis() : Date.now(),
    source: 'firestore',
  };
}

function mapLegacyDirectMessage(
  msg: DirectInboxMessage,
  currentUserId: string,
): VinClubNotification {
  const parsedBalance = parseBalanceAlertNotice(msg);
  const createdMs = typeof msg.createdAt === 'number' && Number.isFinite(msg.createdAt)
    ? msg.createdAt
    : Date.now();
  const isRead = Array.isArray(msg.readByUserIds) && msg.readByUserIds.includes(currentUserId);

  if (parsedBalance.isBalance) {
    const lowerBody = (msg.body || '').toLowerCase();
    let badgeText: string | undefined;
    if (msg.id.startsWith('dm-nap-')) {
      badgeText = 'Nạp tiền · Chờ duyệt';
    } else if (msg.id.startsWith('dm-rut-')) {
      badgeText = 'Rút tiền · Đang xử lý';
    } else if (msg.id.startsWith('dm-reject-') && (lowerBody.includes('hoan tien') || lowerBody.includes('hoàn tiền'))) {
      badgeText = 'Rút tiền · Hoàn tiền';
    } else if (msg.id.startsWith('dm-reject-')) {
      badgeText = 'Nạp tiền · Từ chối';
    }
    return {
      id: msg.id,
      userId: msg.targetUserId,
      type: parsedBalance.isDebit ? 'out' : 'in',
      title: msg.title,
      content: msg.body,
      account: parsedBalance.accountText ?? undefined,
      amount: parsedBalance.deltaText ?? undefined,
      balance: parsedBalance.balanceText ?? undefined,
      projectName: msg.projectName,
      badgeText,
      isRead,
      createdAt: makeTimestamp(createdMs),
      createdMs,
      source: 'legacy',
    };
  }

  const isInvestmentLegacy =
    msg.id.startsWith('dm-inv-') ||
    (msg.title || '').toLowerCase().includes('gói đầu tư');
  if (isInvestmentLegacy) {
    return {
      id: msg.id,
      userId: msg.targetUserId,
      type: 'out',
      title: 'Gói đầu tư',
      content: msg.body,
      projectName: msg.projectName,
      badgeText: 'Đầu tư dự án',
      actionUrl: msg.projectId,
      isRead,
      createdAt: makeTimestamp(createdMs),
      createdMs,
      source: 'legacy',
    };
  }

  const isRejectedDeposit = (msg.title || '').toLowerCase().includes('từ chối yêu cầu nạp');
  if (isRejectedDeposit) {
    return {
      id: msg.id,
      userId: msg.targetUserId,
      type: 'in',
      title: 'Biến động số dư',
      content: msg.body,
      badgeText: 'Nạp tiền · Từ chối',
      isRead,
      createdAt: makeTimestamp(createdMs),
      createdMs,
      source: 'legacy',
    };
  }

  const isProject =
    Boolean(msg.projectId) ||
    Boolean(msg.image) ||
    msg.id.startsWith('dm-upcoming-') ||
    (msg.eventType != null && msg.eventType !== 'general');

  if (isProject) {
    return {
      id: msg.id,
      userId: msg.targetUserId,
      type: 'project',
      title: msg.title,
      content: msg.body,
      imageUrl: msg.image,
      projectName: msg.projectName || msg.title,
      badgeText: msg.id.startsWith('dm-upcoming-') ? 'SẮP MỞ NHẬN VỐN' : 'THÔNG BÁO DỰ ÁN',
      actionUrl: msg.projectId,
      isRead,
      createdAt: makeTimestamp(createdMs),
      createdMs,
      source: 'legacy',
    };
  }

  return {
    id: msg.id,
    userId: msg.targetUserId,
    type: 'system',
    title: msg.title,
    content: msg.body,
    isRead,
    createdAt: makeTimestamp(createdMs),
    createdMs,
    source: 'legacy',
  };
}

function mapSupabaseNotificationRow(
  row: Record<string, unknown>,
  activeUid: string,
): VinClubNotification {
  const rawType = typeof row.type === 'string' ? row.type : 'system';
  const type: VinClubNotificationType =
    rawType === 'in' || rawType === 'out' || rawType === 'project' || rawType === 'system'
      ? rawType
      : 'system';

  const createdRaw = row.created_at;
  const parsedMs =
    typeof createdRaw === 'string'
      ? Date.parse(createdRaw)
      : typeof createdRaw === 'number' && Number.isFinite(createdRaw)
        ? createdRaw
        : Date.now();
  const createdMs = Number.isFinite(parsedMs) ? parsedMs : Date.now();

  const isRead = Boolean(row.is_read);
  const id =
    typeof row.notif_key === 'string' && row.notif_key
      ? row.notif_key
      : row.id !== undefined && row.id !== null
        ? String(row.id)
        : `sb-${createdMs}`;
  const targetScope = row.target_scope === 'all' ? 'all' : 'user';
  const userId = targetScope === 'all' ? 'all' : activeUid;

  const title =
    typeof row.title === 'string' && row.title.trim() ? row.title.trim() : 'Thông báo VinClub';
  const content = typeof row.content === 'string' ? row.content.trim() : '';

  return {
    id,
    userId,
    type,
    title,
    content,
    amount: typeof row.amount_text === 'string' ? row.amount_text : undefined,
    balance: typeof row.balance_text === 'string' ? row.balance_text : undefined,
    account: typeof row.account_mask === 'string' ? row.account_mask : undefined,
    projectName: typeof row.project_name === 'string' ? row.project_name : undefined,
    badgeText: typeof row.badge_text === 'string' ? row.badge_text : undefined,
    actionUrl: typeof row.action_url === 'string' ? row.action_url : undefined,
    isRead,
    createdAt: makeTimestamp(createdMs),
    createdMs,
    source: 'firestore',
  };
}

export interface UseVinClubNotificationsOptions {
  currentUserId: string | null | undefined;
  enabled?: boolean;
  isFirebaseAuthenticated?: boolean;
  legacyDirectMessages?: DirectInboxMessage[];
  onMarkLegacyRead?: (id: string) => void;
  onMarkAllLegacyRead?: () => void;
}

export interface UseVinClubNotificationsResult {
  notifications: VinClubNotification[];
  unreadCount: number;
  loading: boolean;
  activeToast: VinClubNotification | null;
  dismissToast: () => void;
  markAsRead: (id: string) => Promise<void>;
  markAllAsRead: () => Promise<void>;
}

export function useVinClubNotifications({
  currentUserId,
  enabled = true,
  isFirebaseAuthenticated = false,
  legacyDirectMessages = [],
  onMarkLegacyRead,
  onMarkAllLegacyRead,
}: UseVinClubNotificationsOptions): UseVinClubNotificationsResult {
  const [firestoreItems, setFirestoreItems] = useState<VinClubNotification[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [activeToast, setActiveToast] = useState<VinClubNotification | null>(null);

  const isFirstSnapshotRef = useRef<boolean>(true);
  const knownFirestoreIdsRef = useRef<Set<string>>(new Set());
  const legacyInitUidRef = useRef<string | null>(null);
  const knownLegacyIdsRef = useRef<Set<string>>(new Set());
  const toastTimerRef = useRef<number | null>(null);

  const triggerDropdownToast = useCallback((item: VinClubNotification) => {
    setActiveToast(item);
    playSoftNotificationChime();

    const meta = classifyVinClubNotification(item);
    const pushBody =
      meta.group === 'balance' || meta.group === 'investment'
        ? formatVinClubSmsBody(item)
        : item.projectName || item.content || item.title;

    void sendSystemPushNotification({
      title: `VinClub · ${meta.heading}`,
      body: pushBody,
      tag: `vinclub-ntf-${item.id}`,
      action: 'notifications',
    });

    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    const durationMs = item.type === 'project' ? 6500 : 5500;
    toastTimerRef.current = window.setTimeout(() => {
      setActiveToast((curr) => (curr?.id === item.id ? null : curr));
      toastTimerRef.current = null;
    }, durationMs);
  }, []);

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setActiveToast(null);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  // 1. Real-time Supabase Postgres Realtime listener trên bảng `public.notifications`
  useEffect(() => {
    isFirstSnapshotRef.current = true;
    knownFirestoreIdsRef.current = new Set();
    setActiveToast(null);

    const activeUid = currentUserId?.trim();
    const supabase = getSupabaseClient();
    const canListen = Boolean(enabled && activeUid && isFirebaseAuthenticated && supabase);

    if (!canListen || !activeUid || !supabase) {
      setFirestoreItems([]);
      setLoading(false);
      return undefined;
    }

    setLoading(true);
    let cancelled = false;

    const loadNotifications = async () => {
      try {
        const { data, error } = await supabase
          .from(NOTIFICATIONS_TABLE)
          .select(
            'id, notif_key, target_scope, type, title, content, amount_text, balance_text, account_mask, project_name, badge_text, action_url, is_read, created_at',
          )
          .order('created_at', { ascending: false })
          .limit(40);
        if (cancelled || error) {
          setLoading(false);
          return;
        }
        const mapped = (data ?? [])
          .map((row) => mapSupabaseNotificationRow(row as Record<string, unknown>, activeUid))
          .sort((a, b) => b.createdMs - a.createdMs);

        if (isFirstSnapshotRef.current) {
          mapped.forEach((item) => knownFirestoreIdsRef.current.add(item.id));
          isFirstSnapshotRef.current = false;
        } else {
          const newestAdded = mapped.find((item) => !knownFirestoreIdsRef.current.has(item.id));
          mapped.forEach((item) => knownFirestoreIdsRef.current.add(item.id));
          if (newestAdded) {
            triggerDropdownToast(newestAdded);
          }
        }

        setFirestoreItems(mapped);
      } catch {
        // Giữ nguyên danh sách hiện tại nếu mạng gián đoạn
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void loadNotifications();

    const channel = supabase
      .channel(`vinclub-notifications-${activeUid}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: NOTIFICATIONS_TABLE },
        () => {
          void loadNotifications();
        },
      )
      .subscribe();

    return () => {
      cancelled = true;
      void supabase.removeChannel(channel);
    };
  }, [currentUserId, enabled, isFirebaseAuthenticated, triggerDropdownToast]);

  // 2. Bắt thông báo mới từ luồng cục bộ (dành cho tài khoản không qua Firestore hoặc tin gửi trực tiếp)
  useEffect(() => {
    const uid = currentUserId?.trim() || null;
    const onlyNotifs = legacyDirectMessages.filter((m) => m.kind === 'notification');

    if (legacyInitUidRef.current !== uid) {
      legacyInitUidRef.current = uid;
      knownLegacyIdsRef.current = new Set(onlyNotifs.map((m) => m.id));
      return;
    }

    if (!enabled || !uid) return;

    const fresh = onlyNotifs.filter((m) => !knownLegacyIdsRef.current.has(m.id));
    if (fresh.length === 0) return;

    fresh.forEach((m) => knownLegacyIdsRef.current.add(m.id));
    const latest = fresh[0];
    const mirroredId = `ntf-${latest.id}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 120);
    // Nếu Firestore realtime đã bắt được cùng sự kiện này rồi thì không bung toast trùng
    if (knownFirestoreIdsRef.current.has(mirroredId) || knownFirestoreIdsRef.current.has(latest.id)) {
      return;
    }
    triggerDropdownToast(mapLegacyDirectMessage(latest, uid));
  }, [legacyDirectMessages, currentUserId, enabled, triggerDropdownToast]);

  // 3. Hợp nhất danh sách Firestore + legacy (loại bỏ trùng lặp, sắp xếp mới nhất lên trên)
  const notifications = useMemo(() => {
    const uid = currentUserId?.trim() || 'guest';
    const byId = new Map<string, VinClubNotification>();

    firestoreItems.forEach((item) => {
      byId.set(item.id, item);
    });

    legacyDirectMessages
      .filter((m) => m.kind === 'notification')
      .forEach((msg) => {
        const mapped = mapLegacyDirectMessage(msg, uid);
        const mirroredId = `ntf-${msg.id}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 120);
        if (!byId.has(mapped.id) && !byId.has(mirroredId)) {
          byId.set(mapped.id, mapped);
        }
      });

    return Array.from(byId.values()).sort((a, b) => b.createdMs - a.createdMs);
  }, [firestoreItems, legacyDirectMessages, currentUserId]);

  const unreadCount = useMemo(() => {
    const uid = currentUserId?.trim() || 'guest';
    return notifications.filter((item) => !isNotificationReadForUser(item, uid)).length;
  }, [notifications, currentUserId]);

  // 4. Đánh dấu đã đọc 1 thông báo qua Supabase RPC `mark_notification_read`
  const markAsRead = useCallback(
    async (id: string) => {
      const uid = currentUserId?.trim();
      const target = notifications.find((item) => item.id === id);
      if (!target) return;

      if (uid && isNotificationReadForUser(target, uid)) return;

      if (target.source === 'legacy') {
        onMarkLegacyRead?.(id);
        return;
      }

      if (!uid) return;

      setFirestoreItems((prev) =>
        prev.map((item) =>
          item.id === id
            ? {
                ...item,
                isRead: true,
                readByUserIds:
                  item.userId === 'all'
                    ? Array.from(new Set([...(item.readByUserIds ?? []), uid]))
                    : item.readByUserIds,
              }
            : item,
        ),
      );

      if (id.startsWith('ntf-')) {
        onMarkLegacyRead?.(id.slice(4));
      }

      if (typeof target.dbNumericId === 'number' && Number.isFinite(target.dbNumericId)) {
        await markSupabaseNotificationRead(target.dbNumericId).catch(() => false);
      }
    },
    [currentUserId, notifications, onMarkLegacyRead],
  );

  // 5. Đánh dấu tất cả đã đọc qua Supabase RPC `mark_notification_read`
  const markAllAsRead = useCallback(async () => {
    const uid = currentUserId?.trim();
    const unread = notifications.filter((item) => !isNotificationReadForUser(item, uid || 'guest'));
    if (unread.length === 0) return;

    if (unread.some((item) => item.source === 'legacy')) {
      onMarkAllLegacyRead?.();
    }

    const remoteUnread = unread.filter((item) => item.source === 'firestore');
    if (remoteUnread.length === 0 || !uid) return;

    setFirestoreItems((prev) =>
      prev.map((item) => ({
        ...item,
        isRead: true,
        readByUserIds:
          item.userId === 'all'
            ? Array.from(new Set([...(item.readByUserIds ?? []), uid]))
            : item.readByUserIds,
      })),
    );

    await Promise.all(
      remoteUnread
        .filter((item) => typeof item.dbNumericId === 'number' && Number.isFinite(item.dbNumericId))
        .map((item) => markSupabaseNotificationRead(item.dbNumericId as number).catch(() => false)),
    );
  }, [currentUserId, notifications, onMarkAllLegacyRead]);

  return {
    notifications,
    unreadCount,
    loading,
    activeToast,
    dismissToast,
    markAsRead,
    markAllAsRead,
  };
}
