import { DEFAULT_PROJECTS } from './projects';
import type {
  AdminAuditLogRecord,
  AdminUserRecord,
  CskhChatMessage,
  DirectInboxMessage,
  InvestmentProject,
  ReferralConfig,
} from '../types';

export const DEFAULT_REFERRAL_CONFIG: ReferralConfig = {
  codes: ['V-ECU'],
  required: false,
};

export const DEFAULT_CUSTOMER_CSKH_QUICK_REPLIES: string[] = [
  'Nạp tiền VNĐ',
  'Rút tiền VNĐ',
  'Gặp tư vấn viên',
];

export const DEFAULT_ADMIN_CSKH_QUICK_REPLIES: string[] = [
  'Yêu cầu nạp tiền VNĐ của bạn đã được tiếp nhận và đang kiểm tra.',
  'Admin đã phê duyệt giao dịch VNĐ của bạn, vui lòng kiểm tra lại số dư.',
  'Nhờ bạn gửi thêm ảnh biên lai chuyển khoản để bộ phận đối soát xử lý ngay.',
];

export interface VinClubSharedState {
  currency?: 'VND';
  fundPackagesSeeded?: boolean;
  activeUserId: string;
  users: AdminUserRecord[];
  deletedUserIds?: string[];
  projects: InvestmentProject[];
  projectsInitialized: boolean;
  projectStatuses: Record<string, boolean>;
  cskhMessages: CskhChatMessage[];
  cskhUnreadByAdmin: Record<string, number>;
  customerCskhQuickReplies: string[];
  adminCskhQuickReplies: string[];
  referralConfig: ReferralConfig;
  adminAuditLogs: AdminAuditLogRecord[];
  directMessages: DirectInboxMessage[];
}

export function buildDefaultProjectStatuses(
  projects: InvestmentProject[] = DEFAULT_PROJECTS,
): Record<string, boolean> {
  const map: Record<string, boolean> = {};
  projects.forEach((p) => {
    map[p.id] = p.isOpen ?? true;
  });
  return map;
}

/**
 * Khởi tạo trạng thái sạch cho phiên sản phẩm (không chứa dữ liệu hội viên giả / mock).
 * Toàn bộ hồ sơ hội viên, số dư VNĐ, giao dịch và hội thoại được nạp trực tiếp từ Supabase.
 */
export function createInitialSharedState(): VinClubSharedState {
  const defaultProjects = DEFAULT_PROJECTS.map((p) => ({ ...p }));
  return {
    currency: 'VND',
    fundPackagesSeeded: true,
    activeUserId: '',
    users: [],
    deletedUserIds: [],
    projects: defaultProjects,
    projectsInitialized: false,
    projectStatuses: buildDefaultProjectStatuses(defaultProjects),
    cskhMessages: [],
    cskhUnreadByAdmin: {},
    customerCskhQuickReplies: [...DEFAULT_CUSTOMER_CSKH_QUICK_REPLIES],
    adminCskhQuickReplies: [...DEFAULT_ADMIN_CSKH_QUICK_REPLIES],
    referralConfig: {
      codes: [...DEFAULT_REFERRAL_CONFIG.codes],
      required: DEFAULT_REFERRAL_CONFIG.required,
    },
    adminAuditLogs: [],
    directMessages: [],
  };
}
