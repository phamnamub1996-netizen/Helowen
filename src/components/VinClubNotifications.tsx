import { memo, useEffect, useId, useMemo, useState } from 'react';
import { ArrowLeft, Bell, BellRing, CheckCheck, CheckCircle2, PlusSquare, Send, Share, X } from 'lucide-react';
import {
  classifyVinClubNotification,
  formatRelativeNotificationTime,
  formatVinClubSmsBody,
  isNotificationReadForUser,
  type VinClubNotification,
  type VinClubNotificationGroup,
} from '../hooks/useVinClubNotifications';
import {
  getBackgroundPushStatus,
  sendTestBackgroundPush,
  subscribeDeviceToWebPush,
  subscribePushStatusChange,
  type BackgroundPushStatus,
} from '../lib/pwaPush';
import type { InvestmentProject } from '../types';

/** Logo cánh chim chữ V vàng đồng VinClub trên nền trắng bo góc rounded-xl */
function VinClubAppTile() {
  const uid = useId().replace(/:/g, '');
  const mainGradId = `vcGoldMain-${uid}`;
  const wingGradId = `vcGoldWing-${uid}`;

  return (
    <span
      aria-hidden="true"
      className="grid size-12 shrink-0 place-items-center rounded-xl border border-black/8 bg-white shadow-[0_2px_8px_rgba(15,23,42,0.08)]"
    >
      <svg
        viewBox="0 0 64 64"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="size-9"
      >
        <defs>
          <linearGradient id={mainGradId} x1="12" y1="8" x2="52" y2="56" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#9C6A1D" />
            <stop offset="28%" stopColor="#E6C36A" />
            <stop offset="56%" stopColor="#F8E7B2" />
            <stop offset="82%" stopColor="#C9963B" />
            <stop offset="100%" stopColor="#8E5E14" />
          </linearGradient>
          <linearGradient id={wingGradId} x1="6" y1="30" x2="38" y2="54" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#F4E2A9" />
            <stop offset="52%" stopColor="#D6A954" />
            <stop offset="100%" stopColor="#9D6A1A" />
          </linearGradient>
        </defs>
        {/* Thân cánh lớn vươn lên tạo dáng chữ V mềm mại */}
        <path
          d="M46.5 9.5C37.2 12.2 28.4 20.6 26.8 31.8C26.1 36.8 27.6 41.2 29.8 44.5C26.1 45.6 22.1 45.7 18.8 44.8C24.2 49.6 32.1 52.8 40.3 51.8C44.8 51.2 47.4 48.2 46.6 43.9C45.8 39.7 41.6 35.8 38.7 31.4C35.2 26.1 35.4 18.4 42.3 12.8C43.9 11.5 45.4 10.4 46.5 9.5Z"
          fill={`url(#${mainGradId})`}
        />
        {/* Cánh phụ bên trái vuốt cong */}
        <path
          d="M11.5 31.8C17.9 32.4 24.4 35.8 28.9 40.6C26.3 41.9 23.2 42.6 19.6 42.2C23.5 39.8 21.8 36.4 11.5 31.8Z"
          fill={`url(#${wingGradId})`}
        />
      </svg>
    </span>
  );
}

/** Tách thông tin dự án từ nội dung/dự án khớp để dựng Banner Rich Media khi chưa có ảnh composite dựng sẵn */
function resolveProjectBannerDetails(
  item: VinClubNotification,
  projects: InvestmentProject[] = [],
) {
  const matched = item.actionUrl
    ? projects.find((p) => p.id === item.actionUrl)
    : undefined;

  const titleParts = item.title.split('·').map((s) => s.trim()).filter(Boolean);
  const openTimeFromTitle = titleParts.find((part) => /mở lúc/i.test(part));
  const rawName = (item.projectName || matched?.name || titleParts[0] || 'DỰ ÁN VINCLUB').trim();
  const headline = rawName.toLocaleUpperCase('vi-VN');

  const lines = (item.content || '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const subtitle = lines[0] || matched?.name || rawName;
  const scaleText = matched?.scaleText
    ? matched.scaleText.toLowerCase().startsWith('quy mô')
      ? matched.scaleText
      : `Quy mô: ${matched.scaleText}`
    : matched?.location
      ? `Vị trí: ${matched.location}`
      : 'Hệ sinh thái đầu tư VinClub';

  const durationFromContent = item.content.match(/Kỳ hạn:\s*([^·\n]+)/i)?.[1]?.trim();
  const profitFromContent = item.content.match(/Lợi nhuận(?: kỳ)?:\s*([^·\n]+)/i)?.[1]?.trim();
  const minFromContent = item.content.match(/Tối thiểu:\s*([^·\n]+)/i)?.[1]?.trim();

  const profitValue = item.interestRate || profitFromContent || matched?.profitRate || '6,3%';
  const durationValue =
    durationFromContent ||
    matched?.durationText ||
    (matched?.durationMinutes ? `${matched.durationMinutes} phút` : '3450 phút');
  const minValue = item.minInvest || minFromContent || matched?.minInvestmentText || '50.000.000 đ';
  const topBadge = (item.badgeText || 'SẮP MỞ NHẬN VỐN').toLocaleUpperCase('vi-VN');
  const openTimeText = (openTimeFromTitle || 'MỞ LÚC 16:30').toLocaleUpperCase('vi-VN');
  const photoUrl = item.imageUrl || matched?.image || '/assets/projects/vp-phuquoc-united.webp';

  // Ảnh composite do Admin dựng sẵn từ Canvas (`data:image/`) hoặc banner sẵn có (không cần đè thêm chữ)
  const isPreRenderedBanner = Boolean(
    item.imageUrl &&
      (item.imageUrl.startsWith('data:image/') || item.imageUrl.includes('IMG_1994')),
  );

  return {
    isPreRenderedBanner,
    photoUrl,
    headline,
    subtitle,
    scaleText,
    topBadge,
    openTimeText,
    profitValue,
    durationValue,
    minValue,
  };
}

function ProjectRichBanner({
  item,
  projects,
}: {
  item: VinClubNotification;
  projects?: InvestmentProject[];
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const info = resolveProjectBannerDetails(item, projects);

  // Nếu Admin đã dựng sẵn ảnh banner hoàn chỉnh (có đầy đủ chữ, badge & 3 thẻ vàng kim)
  if (info.isPreRenderedBanner && !imgFailed) {
    return (
      <div className="relative mt-2.5 w-full overflow-hidden rounded-2xl border border-[#d6b368]/65 bg-[#042D3E] shadow-[0_6px_18px_rgba(4,34,48,0.22)]">
        <img
          src={info.photoUrl}
          alt={info.subtitle}
          referrerPolicy="no-referrer"
          draggable={false}
          onError={() => setImgFailed(true)}
          className="block aspect-[1120/360] w-full object-cover"
        />
      </div>
    );
  }

  // Banner Rich Media dựng trực tiếp bằng HTML/CSS khớp mẫu thiết kế Vinpearl Phú Quốc
  return (
    <div className="relative mt-2.5 w-full overflow-hidden rounded-2xl border border-[#d6b368]/75 bg-linear-to-r from-[#042D3E] via-[#07475B] to-[#0B6478] text-white shadow-[0_8px_22px_rgba(4,34,48,0.24)]">
      {/* Ảnh phối cảnh dự án bên phải */}
      {!imgFailed && info.photoUrl && (
        <img
          src={info.photoUrl}
          alt={info.subtitle}
          referrerPolicy="no-referrer"
          draggable={false}
          onError={() => setImgFailed(true)}
          className="pointer-events-none absolute inset-y-0 right-0 h-full w-[64%] object-cover object-center"
        />
      )}

      {/* Lớp phủ chuyển sắc xanh ngọc mượt để chữ đọc sắc nét */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-linear-to-r from-[#042B3C] via-[#064155]/95 via-52% to-[#074D61]/15"
      />
      {/* Ánh sáng nhẹ phía cạnh trên */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-6 top-0 h-px bg-linear-to-r from-transparent via-[#F6E2A5]/85 to-transparent"
      />

      {/* 2 Badge xếp chồng góc trên bên phải */}
      <div className="relative z-10 flex flex-col px-3.5 pt-2.5 pb-3 sm:px-4">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1 pr-1">
            <h4 className="truncate bg-linear-to-b from-[#F9E8B2] via-[#E3C175] to-[#C89C47] bg-clip-text text-[14px] leading-tight font-extrabold tracking-tight text-transparent sm:text-[15.5px]">
              {info.headline}
            </h4>
            <p className="mt-0.5 line-clamp-2 text-[11.5px] leading-snug font-bold text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.45)] sm:text-[12.5px]">
              {info.subtitle}
            </p>
            <p className="mt-1 truncate text-[10.5px] font-medium text-cyan-50/90">
              {info.scaleText}
            </p>
          </div>

          <div className="flex shrink-0 flex-col items-end">
            <span className="rounded-md border border-[#F0D995]/85 bg-linear-to-b from-[#0F6577] to-[#073949] px-2 py-0.5 text-[9px] font-extrabold tracking-wide whitespace-nowrap text-white shadow-sm">
              {info.topBadge}
            </span>
            <span className="-mt-0.5 rounded-b-md border border-t-0 border-[#FFF3CA]/70 bg-linear-to-r from-[#EED697] via-[#D4B064] to-[#E5C57D] px-2 py-0.5 text-[9px] font-extrabold tracking-wide whitespace-nowrap text-[#151820] shadow-xs tabular-nums">
              {info.openTimeText}
            </span>
          </div>
        </div>

        {/* 3 thẻ thông số vàng kim phía dưới */}
        <div className="mt-2.5 grid grid-cols-3 gap-1.5 sm:gap-2">
          <div className="rounded-lg border border-[#FFF4D1]/70 bg-linear-to-br from-[#F2DEA3] via-[#D8B56C] to-[#BE9549] px-1.5 py-1 text-center shadow-sm">
            <p className="truncate text-[9px] font-semibold text-[#262B35]">Lợi nhuận kỳ:</p>
            <p className="truncate text-[11.5px] font-extrabold text-[#11151E] tabular-nums sm:text-[12.5px]">
              {info.profitValue}
            </p>
          </div>
          <div className="rounded-lg border border-[#FFF4D1]/70 bg-linear-to-br from-[#F2DEA3] via-[#D8B56C] to-[#BE9549] px-1.5 py-1 text-center shadow-sm">
            <p className="truncate text-[9px] font-semibold text-[#262B35]">Kỳ hạn:</p>
            <p className="truncate text-[11.5px] font-extrabold text-[#11151E] tabular-nums sm:text-[12.5px]">
              {info.durationValue}
            </p>
          </div>
          <div className="rounded-lg border border-[#FFF4D1]/70 bg-linear-to-br from-[#F2DEA3] via-[#D8B56C] to-[#BE9549] px-1.5 py-1 text-center shadow-sm">
            <p className="truncate text-[9px] font-semibold text-[#262B35]">Tối thiểu:</p>
            <p className="truncate text-[10.5px] font-extrabold text-[#11151E] tabular-nums sm:text-[12px]">
              {info.minValue}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
 * 1. ICON QUẢ CHUÔNG THÔNG BÁO TRÊN HEADER (NotificationBell)
 * ============================================================================ */

export interface NotificationBellProps {
  unreadCount: number;
  onClick: () => void;
  variant?: 'hero' | 'header';
  className?: string;
}

export function NotificationBell({
  unreadCount,
  onClick,
  variant = 'hero',
  className = '',
}: NotificationBellProps) {
  const displayBadge = unreadCount > 99 ? '99+' : String(unreadCount);
  const baseClass =
    variant === 'hero'
      ? 'relative grid min-h-[44px] min-w-[44px] size-11 shrink-0 place-items-center rounded-full border border-white/25 bg-black/30 text-white backdrop-blur-md transition duration-150 hover:bg-black/40 active:scale-95 focus-visible:outline-2 focus-visible:outline-white'
      : 'relative grid min-h-[44px] min-w-[44px] size-11 shrink-0 place-items-center rounded-full text-white transition duration-150 hover:bg-white/10 active:scale-95 active:bg-white/15 focus-visible:outline-2 focus-visible:outline-white';

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={unreadCount > 0 ? `Thông báo, ${unreadCount} chưa đọc` : 'Thông báo'}
      className={`${baseClass} ${className}`}
    >
      <Bell size={22} strokeWidth={1.85} className="sm:size-[23px]" />
      {unreadCount > 0 && (
        <span className="pointer-events-none absolute top-0.5 right-0 flex min-h-[18px] min-w-[18px] items-center justify-center rounded-full bg-linear-to-br from-rose-500 via-red-600 to-amber-500 px-1 text-[10.5px] leading-none font-bold text-white shadow-[0_2px_8px_rgba(225,29,72,0.55)] ring-1.5 ring-white/90 tabular-nums">
          {displayBadge}
        </span>
      )}
    </button>
  );
}

/* ============================================================================
 * 2. NỘI DUNG 1 MỤC THÔNG BÁO (2 CỘT + RICH MEDIA BANNER)
 * ============================================================================ */

const STATUS_BADGE_CLASSES = {
  amber: 'bg-amber-100 text-amber-900 ring-amber-200',
  emerald: 'bg-emerald-100 text-emerald-900 ring-emerald-200',
  rose: 'bg-rose-100 text-rose-900 ring-rose-200',
  sky: 'bg-sky-100 text-sky-900 ring-sky-200',
} as const;

const NotificationRowContent = memo(function NotificationRowContent({
  item,
  isRead,
  nowMs,
  projects,
}: {
  item: VinClubNotification;
  isRead: boolean;
  nowMs: number;
  projects?: InvestmentProject[];
}) {
  const relTime = formatRelativeNotificationTime(item.createdMs, nowMs);
  const meta = classifyVinClubNotification(item);
  const isFinancial = meta.group === 'balance' || meta.group === 'investment';
  const isProject = meta.group === 'upcoming';
  const bodyText = isFinancial ? formatVinClubSmsBody(item) : item.content;

  return (
    <div className="w-full min-w-0 text-left">
      <div className="flex items-start gap-3">
        <VinClubAppTile />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-2">
            <span className="truncate text-[14.5px] leading-tight font-bold text-neutral-950">
              {meta.heading}
            </span>
            <span className="inline-flex shrink-0 items-center gap-1.5 text-[12px] leading-none font-normal text-neutral-600 tabular-nums">
              {!isRead && (
                <span
                  aria-label="Chưa đọc"
                  className="size-2 shrink-0 rounded-full bg-amber-500"
                />
              )}
              <span>{relTime}</span>
            </span>
          </div>

          {/* Nhãn loại giao dịch + trạng thái */}
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            <span className="inline-flex max-w-full items-center rounded-md bg-neutral-100 px-2 py-0.5 text-[11px] font-semibold text-neutral-800 ring-1 ring-neutral-200/80">
              {meta.kindLabel}
            </span>
            {meta.statusLabel && (
              <span
                className={`inline-flex max-w-full items-center rounded-md px-2 py-0.5 text-[11px] font-semibold ring-1 ${STATUS_BADGE_CLASSES[meta.statusTone]}`}
              >
                {meta.statusLabel}
              </span>
            )}
          </div>

          {/* Số tiền (+/-) & Số dư sau biến động */}
          {isFinancial && (meta.deltaDisplay || meta.balanceAfterDisplay) && (
            <div className="mt-1.5 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 rounded-xl bg-white/65 px-2.5 py-1.5 ring-1 ring-black/6">
              {meta.deltaDisplay && (
                <span
                  className={`text-[14px] font-extrabold tabular-nums ${
                    meta.isRejectedDeposit
                      ? 'text-neutral-500 line-through'
                      : meta.isDebit
                        ? 'text-rose-700'
                        : 'text-emerald-700'
                  }`}
                >
                  {meta.deltaDisplay}
                </span>
              )}
              {meta.balanceAfterDisplay && (
                <span className="text-[11.5px] font-medium text-neutral-700 tabular-nums">
                  SD: <strong className="font-semibold text-neutral-900">{meta.balanceAfterDisplay}</strong>
                </span>
              )}
            </div>
          )}

          {meta.group === 'investment' && meta.projectCode && (
            <p className="mt-1 truncate text-[12px] font-medium text-neutral-700">
              Mã dự án: <span className="font-mono font-semibold text-neutral-900">{meta.projectCode}</span>
              {item.projectName ? ` · ${item.projectName}` : ''}
            </p>
          )}

          {!isProject && bodyText && (
            <p className="mt-1 line-clamp-2 text-[12.5px] leading-[1.4] font-normal break-words text-neutral-800 tabular-nums">
              {bodyText}
            </p>
          )}

          <p className="mt-1 text-[11px] text-neutral-500 tabular-nums">{meta.fullTimeStr}</p>
        </div>
      </div>

      {isProject && <ProjectRichBanner item={item} projects={projects} />}
    </div>
  );
});

/* ============================================================================
 * 3. BẢNG THÔNG BÁO THẢ TỪ TRÊN XUỐNG KÍNH MỜ ĐỤC TRONG (NotificationDropdown)
 * ============================================================================ */

export interface NotificationDropdownProps {
  open: boolean;
  onClose: () => void;
  currentUserId: string;
  notifications: VinClubNotification[];
  unreadCount: number;
  loading: boolean;
  projects?: InvestmentProject[];
  onMarkAsRead: (id: string) => Promise<void>;
  onMarkAllAsRead: () => Promise<void>;
  onSelectProject?: (item: VinClubNotification) => void;
  onSelectNotification?: (item: VinClubNotification) => void;
  onNotify?: (text: string) => void;
}

export function NotificationDropdown({
  open,
  onClose,
  currentUserId,
  notifications,
  unreadCount,
  loading,
  projects,
  onMarkAsRead,
  onMarkAllAsRead,
  onSelectProject,
  onSelectNotification,
  onNotify,
}: NotificationDropdownProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [pushStatus, setPushStatus] = useState<BackgroundPushStatus>('default');
  const [pushBusy, setPushBusy] = useState(false);
  const [testBusy, setTestBusy] = useState(false);
  const [showIosGuide, setShowIosGuide] = useState(false);
  const [inlineHint, setInlineHint] = useState<string | null>(null);
  const [activeFilter, setActiveFilter] = useState<'all' | VinClubNotificationGroup>('all');
  const [selectedDetail, setSelectedDetail] = useState<VinClubNotification | null>(null);

  const filteredNotifications = useMemo(() => {
    if (activeFilter === 'all') return notifications;
    return notifications.filter((n) => classifyVinClubNotification(n).group === activeFilter);
  }, [notifications, activeFilter]);

  const selectedDetailMeta = useMemo(
    () => (selectedDetail ? classifyVinClubNotification(selectedDetail) : null),
    [selectedDetail],
  );

  // Tự động cập nhật thời gian tương đối mỗi 30 giây & đồng bộ trạng thái Web Push nền khi mở ngăn kéo
  useEffect(() => {
    if (!open) {
      setSelectedDetail(null);
      return undefined;
    }
    setNowMs(Date.now());
    setInlineHint(null);
    const refreshPush = () => {
      void getBackgroundPushStatus().then(setPushStatus);
    };
    refreshPush();
    const unsubPush = subscribePushStatusChange(refreshPush);
    const timer = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => {
      unsubPush();
      window.clearInterval(timer);
    };
  }, [open]);

  // Đóng nhanh bằng phím Escape
  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const handleEnableBackgroundPush = async () => {
    if (pushBusy) return;
    if (pushStatus === 'ios-needs-install') {
      setShowIosGuide((v) => !v);
      return;
    }
    setPushBusy(true);
    setInlineHint(null);
    try {
      const res = await subscribeDeviceToWebPush();
      setPushStatus(res.status);
      if (res.ok && res.status === 'subscribed') {
        const msg = 'Đã bật thông báo ra màn hình điện thoại ngay cả khi tắt ứng dụng.';
        setInlineHint(msg);
        onNotify?.(msg);
      } else if (res.status === 'ios-needs-install') {
        setShowIosGuide(true);
      } else if (res.error) {
        setInlineHint(res.error);
        onNotify?.(res.error);
      }
    } finally {
      setPushBusy(false);
    }
  };

  const handleSendLockScreenTest = async () => {
    if (testBusy) return;
    setTestBusy(true);
    setInlineHint(null);
    try {
      const res = await sendTestBackgroundPush(5);
      if (res.ok) {
        const msg = 'Sẽ gửi thông báo sau 5 giây — bạn có thể thoát ứng dụng hoặc khóa màn hình để kiểm tra.';
        setInlineHint(msg);
        onNotify?.(msg);
      } else {
        const msg = res.error || 'Chưa gửi được thông báo thử nghiệm.';
        setInlineHint(msg);
        onNotify?.(msg);
      }
    } finally {
      setTestBusy(false);
    }
  };

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Trung tâm thông báo VinClub"
      onClick={onClose}
      className="fixed inset-0 z-[94] flex flex-col items-center justify-start bg-slate-950/32 px-3 pt-[calc(env(safe-area-inset-top,0px)+0.75rem)] pb-6 backdrop-blur-[3px] transition-opacity duration-200 sm:px-6 sm:pt-5"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="animate-vc-notif-drop flex max-h-[84dvh] w-full max-w-[430px] flex-col overflow-hidden rounded-3xl border border-white/45 bg-white/78 text-neutral-950 shadow-[0_24px_64px_rgba(8,24,38,0.28),inset_0_1px_0_rgba(255,255,255,0.75)] backdrop-blur-xl"
      >
        {/* Thanh đầu gọn gàng */}
        <div className="flex items-center justify-between gap-2 border-b border-black/10 px-4 py-2.5 sm:px-5">
          <div className="flex min-w-0 items-baseline gap-2">
            <h2 className="truncate text-[16px] font-bold tracking-tight text-neutral-950">
              Thông báo
            </h2>
            {unreadCount > 0 && (
              <span className="shrink-0 text-[12.5px] font-medium text-neutral-600 tabular-nums">
                · {unreadCount} chưa đọc
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={() => void onMarkAllAsRead()}
                className="inline-flex min-h-[44px] items-center gap-1 rounded-xl px-2.5 text-[12.5px] font-semibold whitespace-nowrap text-[#077d8e] transition hover:bg-black/5 active:scale-95"
              >
                <CheckCheck size={15} strokeWidth={2} />
                <span>Đọc tất cả</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Đóng bảng thông báo"
              className="grid min-h-[44px] min-w-[44px] size-11 place-items-center rounded-full text-neutral-700 transition hover:bg-black/8 active:scale-95"
            >
              <X size={19} strokeWidth={2} />
            </button>
          </div>
        </div>

        {/* Bộ lọc nhóm thông báo mobile-first */}
        {!selectedDetail && (
          <div
            role="tablist"
            aria-label="Lọc nhóm thông báo"
            className="no-scrollbar flex shrink-0 flex-nowrap gap-1.5 overflow-x-auto border-b border-black/8 px-3.5 py-2 sm:px-5"
          >
            {(
              [
                { id: 'all', label: 'Tất cả' },
                { id: 'balance', label: 'Biến động số dư' },
                { id: 'investment', label: 'Gói đầu tư' },
                { id: 'upcoming', label: 'Dự án sắp mở' },
              ] as const
            ).map((tab) => {
              const active = activeFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveFilter(tab.id)}
                  className={`min-h-[38px] shrink-0 rounded-full px-3 text-[12px] font-semibold whitespace-nowrap transition active:scale-95 ${
                    active
                      ? 'bg-[#077d8e] text-white shadow-xs'
                      : 'bg-white/75 text-neutral-700 ring-1 ring-black/10 hover:bg-white'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        )}

        {/* Thanh kích hoạt thông báo nền ra màn hình khóa điện thoại */}
        {pushStatus !== 'unsupported' && (
          <div className="border-b border-black/10 bg-white/45 px-4 py-2.5 sm:px-5">
            {pushStatus === 'subscribed' ? (
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2 text-[12px] font-medium text-emerald-800">
                  <CheckCircle2 size={15} className="shrink-0 text-emerald-600" />
                  <span className="truncate">Tự động hiện trên màn hình khóa</span>
                </div>
                <button
                  type="button"
                  disabled={testBusy}
                  onClick={() => void handleSendLockScreenTest()}
                  className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-xl bg-black/6 px-3 text-[11.5px] font-semibold text-neutral-800 transition hover:bg-black/10 active:scale-95 disabled:opacity-60"
                >
                  <Send size={12} />
                  <span>{testBusy ? 'Đang hẹn...' : 'Thử sau 5s'}</span>
                </button>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[12.5px] font-semibold text-neutral-900">
                    {pushStatus === 'ios-needs-install'
                      ? 'Nhận thông báo khi tắt app trên iPhone'
                      : pushStatus === 'denied'
                        ? 'Trình duyệt đang chặn thông báo'
                        : 'Nhận thông báo ra màn hình điện thoại'}
                  </p>
                  <p className="truncate text-[11.5px] text-neutral-600">
                    {pushStatus === 'ios-needs-install'
                      ? 'Thêm VinClub vào Màn hình chính để nhận tin ngoài màn hình khóa.'
                      : pushStatus === 'denied'
                        ? 'Bật lại quyền Thông báo trong Cài đặt trình duyệt.'
                        : 'Tự động báo số dư & dự án mới mà không cần mở ứng dụng.'}
                  </p>
                </div>
                {pushStatus !== 'denied' && (
                  <button
                    type="button"
                    disabled={pushBusy}
                    onClick={() => void handleEnableBackgroundPush()}
                    className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl bg-[#077d8e] px-3.5 text-[12px] font-semibold text-white shadow-xs transition hover:bg-[#056170] active:scale-95 disabled:opacity-60"
                  >
                    <BellRing size={13} />
                    <span>
                      {pushStatus === 'ios-needs-install'
                        ? showIosGuide
                          ? 'Ẩn cách bật'
                          : 'Cách bật'
                        : pushBusy
                          ? 'Đang bật...'
                          : 'Bật ngay'}
                    </span>
                  </button>
                )}
              </div>
            )}

            {showIosGuide && pushStatus === 'ios-needs-install' && (
              <ol className="mt-2.5 space-y-1.5 rounded-2xl border border-black/8 bg-white/75 p-2.5 text-[11.5px] leading-snug text-neutral-700">
                <li>
                  1. Nhấn nút <strong>Chia sẻ</strong>{' '}
                  <Share size={12} className="mb-0.5 inline text-[#077d8e]" /> ở thanh dưới Safari.
                </li>
                <li>
                  2. Chọn <PlusSquare size={12} className="mb-0.5 inline text-[#077d8e]" />{' '}
                  <strong>&ldquo;Thêm vào Màn hình chính&rdquo;</strong> → Nhấn <strong>Thêm</strong>.
                </li>
                <li>
                  3. Mở biểu tượng <strong>VinClub</strong> ngoài màn hình chính và nhấn{' '}
                  <strong>Bật ngay</strong>.
                </li>
              </ol>
            )}

            {inlineHint && (
              <p className="mt-1.5 text-[11.5px] leading-snug font-medium text-[#066272]">
                {inlineHint}
              </p>
            )}
          </div>
        )}

        {/* Chi tiết thông báo hoặc Danh sách thông báo */}
        <div className="no-scrollbar flex-1 overflow-y-auto overscroll-contain px-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-5">
          {selectedDetail && selectedDetailMeta ? (
            <div className="space-y-3 py-4">
              <button
                type="button"
                onClick={() => setSelectedDetail(null)}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-2 text-[13px] font-semibold text-[#077d8e] hover:bg-black/5 active:scale-95"
              >
                <ArrowLeft size={16} />
                <span>Quay lại danh sách</span>
              </button>

              <div className="rounded-2xl border border-black/8 bg-white/85 p-4 shadow-xs space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-[16px] font-bold text-neutral-950">
                      {selectedDetailMeta.heading}
                    </h3>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <span className="inline-flex items-center rounded-md bg-neutral-100 px-2 py-0.5 text-[11px] font-semibold text-neutral-800 ring-1 ring-neutral-200/80">
                        {selectedDetailMeta.kindLabel}
                      </span>
                      {selectedDetailMeta.statusLabel && (
                        <span
                          className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-semibold ring-1 ${STATUS_BADGE_CLASSES[selectedDetailMeta.statusTone]}`}
                        >
                          {selectedDetailMeta.statusLabel}
                        </span>
                      )}
                    </div>
                  </div>
                  <VinClubAppTile />
                </div>

                {selectedDetailMeta.group === 'upcoming' && (
                  <ProjectRichBanner item={selectedDetail} projects={projects} />
                )}

                <dl className="divide-y divide-black/6 text-[13px]">
                  {selectedDetailMeta.deltaDisplay && (
                    <div className="flex items-center justify-between gap-2 py-2">
                      <dt className="text-neutral-600">Số tiền giao dịch</dt>
                      <dd
                        className={`text-[15px] font-extrabold tabular-nums ${
                          selectedDetailMeta.isRejectedDeposit
                            ? 'text-neutral-500 line-through'
                            : selectedDetailMeta.isDebit
                              ? 'text-rose-700'
                              : 'text-emerald-700'
                        }`}
                      >
                        {selectedDetailMeta.deltaDisplay}
                      </dd>
                    </div>
                  )}
                  {selectedDetailMeta.balanceAfterDisplay && (
                    <div className="flex items-center justify-between gap-2 py-2">
                      <dt className="text-neutral-600">Số dư sau biến động</dt>
                      <dd className="font-bold text-neutral-950 tabular-nums">
                        {selectedDetailMeta.balanceAfterDisplay}
                      </dd>
                    </div>
                  )}
                  {selectedDetailMeta.projectCode && (
                    <div className="flex items-center justify-between gap-2 py-2">
                      <dt className="text-neutral-600">Mã dự án</dt>
                      <dd className="font-mono font-semibold text-neutral-950">
                        {selectedDetailMeta.projectCode}
                      </dd>
                    </div>
                  )}
                  {selectedDetail.projectName && (
                    <div className="flex items-center justify-between gap-2 py-2">
                      <dt className="shrink-0 text-neutral-600">Tên gói dự án</dt>
                      <dd className="min-w-0 truncate text-right font-semibold text-neutral-950">
                        {selectedDetail.projectName}
                      </dd>
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-2 py-2">
                    <dt className="text-neutral-600">Thời gian</dt>
                    <dd className="font-medium text-neutral-900 tabular-nums">
                      {selectedDetailMeta.fullTimeStr}
                    </dd>
                  </div>
                </dl>

                {selectedDetail.content && (
                  <div className="rounded-xl bg-neutral-100/80 p-3 text-[12.5px] leading-relaxed break-words whitespace-pre-line text-neutral-800">
                    {selectedDetail.content}
                  </div>
                )}

                <div className="grid grid-cols-1 gap-2 pt-1 sm:grid-cols-2">
                  {(selectedDetailMeta.group === 'upcoming' ||
                    selectedDetailMeta.group === 'balance' ||
                    selectedDetailMeta.group === 'investment') && (
                    <button
                      type="button"
                      onClick={() => {
                        const target = selectedDetail;
                        setSelectedDetail(null);
                        if (onSelectNotification) {
                          onSelectNotification(target);
                        } else if (target.type === 'project') {
                          onSelectProject?.(target);
                        }
                      }}
                      className="min-h-[44px] w-full rounded-xl bg-[#077d8e] px-4 text-[13.5px] font-semibold text-white shadow-xs transition hover:bg-[#056170] active:scale-[0.98]"
                    >
                      {selectedDetailMeta.group === 'upcoming'
                        ? 'Xem gói dự án'
                        : 'Xem lịch sử giao dịch'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setSelectedDetail(null)}
                    className="min-h-[44px] w-full rounded-xl bg-neutral-200/80 px-4 text-[13.5px] font-semibold text-neutral-800 transition hover:bg-neutral-300/80 active:scale-[0.98]"
                  >
                    Đóng chi tiết
                  </button>
                </div>
              </div>
            </div>
          ) : loading && filteredNotifications.length === 0 ? (
            <div className="space-y-4 py-5">
              {[0, 1, 2].map((idx) => (
                <div key={idx} className="flex items-start gap-3 border-b border-black/10 pb-4 last:border-b-0">
                  <div className="size-12 shrink-0 animate-pulse rounded-xl bg-black/10" />
                  <div className="flex-1 space-y-2 pt-1">
                    <div className="h-3.5 w-1/3 animate-pulse rounded bg-black/10" />
                    <div className="h-3.5 w-2/3 animate-pulse rounded bg-black/10" />
                    <div className="h-3 w-full animate-pulse rounded bg-black/8" />
                  </div>
                </div>
              ))}
            </div>
          ) : filteredNotifications.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-4 py-12 text-center">
              <VinClubAppTile />
              <p className="mt-3.5 text-[15px] font-bold text-neutral-900">
                Chưa có thông báo trong mục này
              </p>
              <p className="mt-1 max-w-[260px] text-[13px] leading-relaxed text-neutral-600">
                Biến động số dư, gói đầu tư và dự án sắp diễn ra sẽ hiển thị tức thì tại đây.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-black/10">
              {filteredNotifications.map((item) => {
                const isRead = isNotificationReadForUser(item, currentUserId);
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => {
                        void onMarkAsRead(item.id);
                        setSelectedDetail(item);
                      }}
                      className={`block min-h-[44px] w-full py-3.5 text-left transition-colors duration-150 hover:bg-white/35 active:bg-white/50 focus-visible:rounded-2xl ${
                        isRead ? 'opacity-82' : 'opacity-100'
                      }`}
                    >
                      <NotificationRowContent
                        item={item}
                        isRead={isRead}
                        nowMs={nowMs}
                        projects={projects}
                      />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
 * 4. BANNER THÔNG BÁO THẢ TỪ TRÊN XUỐNG REAL-TIME (NotificationToast)
 * ============================================================================ */

export interface NotificationToastProps {
  notification: VinClubNotification | null;
  projects?: InvestmentProject[];
  onDismiss: () => void;
  onOpen: (item: VinClubNotification) => void;
}

export function NotificationToast({
  notification,
  projects,
  onDismiss,
  onOpen,
}: NotificationToastProps) {
  const [toastNowMs, setToastNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (notification) setToastNowMs(Date.now());
  }, [notification?.id]);

  if (!notification) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-3 top-[calc(env(safe-area-inset-top,0px)+0.75rem)] z-[96] flex justify-center sm:inset-x-6"
    >
      <div
        onClick={() => onOpen(notification)}
        className="animate-vc-notif-drop pointer-events-auto relative w-full max-w-[420px] cursor-pointer overflow-hidden rounded-3xl border border-white/50 bg-white/88 px-4 py-3.5 text-neutral-950 shadow-[0_20px_50px_rgba(8,24,38,0.26),inset_0_1px_0_rgba(255,255,255,0.8)] backdrop-blur-xl transition-transform duration-150 active:scale-[0.985]"
      >
        <button
          type="button"
          aria-label="Ẩn thông báo"
          onClick={(e) => {
            e.stopPropagation();
            onDismiss();
          }}
          className="absolute top-1 right-1 z-10 grid min-h-[44px] min-w-[44px] place-items-center rounded-full text-neutral-600 transition hover:bg-black/8 hover:text-neutral-950"
        >
          <span className="grid size-7 place-items-center rounded-full bg-black/6">
            <X size={14} strokeWidth={2.2} />
          </span>
        </button>

        <div className="pr-8">
          <NotificationRowContent
            item={notification}
            isRead={false}
            nowMs={toastNowMs}
            projects={projects}
          />
        </div>
      </div>
    </div>
  );
}
