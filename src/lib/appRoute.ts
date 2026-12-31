export type AppRouteMode = 'member' | 'admin';

function getRouteBasePrefix(): string {
  const raw = typeof import.meta.env?.BASE_URL === 'string' ? import.meta.env.BASE_URL.trim() : '/';
  if (!raw || raw === '/') return '';
  return `/${raw.replace(/^\/+|\/+$/g, '')}`;
}

const ROUTE_BASE_PREFIX = getRouteBasePrefix();
export const MEMBER_ROUTE_PATH = ROUTE_BASE_PREFIX ? `${ROUTE_BASE_PREFIX}/` : '/';
export const ADMIN_ROUTE_PATH = `${ROUTE_BASE_PREFIX}/admin`;
export const ADMIN_STANDALONE_PATH = `${ROUTE_BASE_PREFIX}/admin.html`;
const ROUTE_CHANGE_EVENT = 'vinclub:route-change';
const ADMIN_PREVIEW_MEMBER_KEY = 'vinclub.admin.preview_member.v1';

function stripBasePrefix(pathname: string): string {
  const clean = pathname.replace(/\/+$/, '') || '/';
  if (ROUTE_BASE_PREFIX && (clean === ROUTE_BASE_PREFIX || clean.startsWith(`${ROUTE_BASE_PREFIX}/`))) {
    return clean.slice(ROUTE_BASE_PREFIX.length) || '/';
  }
  return clean;
}

/** Kiểm tra có đang chạy trên trang HTML độc lập của Quản trị viên (admin.html) hay không. */
export function isStandaloneAdminDocument(): boolean {
  if (typeof document === 'undefined') return false;
  return document.getElementById('admin-root') !== null;
}

/** Kiểm tra URL hiện tại có đang ở trang Quản trị viên độc lập (/admin hoặc /admin.html) hay không. */
export function isAdminRoutePath(): boolean {
  if (typeof window === 'undefined') return false;
  if (isStandaloneAdminDocument()) return true;
  const relPath = stripBasePrefix(window.location.pathname);
  if (relPath === '/admin' || relPath === '/admin.html' || relPath.startsWith('/admin/')) {
    return true;
  }
  if (window.location.search.includes('admin=1') || window.location.hash === '#admin') {
    return true;
  }
  return false;
}

export function getCurrentAppRoute(): AppRouteMode {
  return isAdminRoutePath() ? 'admin' : 'member';
}

/** Chuẩn hóa các đường dẫn cũ (?admin=1 hoặc #admin) về trang Quản trị viên độc lập. */
export function normalizeAdminRouteIfNeeded(): void {
  if (typeof window === 'undefined') return;
  if (!isAdminRoutePath()) return;
  const pathname = window.location.pathname.replace(/\/+$/, '') || '/';
  const isCleanAdminPath = pathname === ADMIN_ROUTE_PATH || pathname === ADMIN_STANDALONE_PATH;
  if (!isCleanAdminPath || window.location.search.includes('admin=1') || window.location.hash === '#admin') {
    window.history.replaceState(null, '', ADMIN_ROUTE_PATH);
  }
}

export function navigateToAdminRoute(replace = false): void {
  if (typeof window === 'undefined') return;
  setAdminMemberPreviewEnabled(false);
  // Nếu đang ở trang Hội viên (index.html), điều hướng hẳn sang trang Quản trị viên độc lập (/admin)
  if (!isStandaloneAdminDocument()) {
    if (replace) {
      window.location.replace(ADMIN_ROUTE_PATH);
    } else {
      window.location.assign(ADMIN_ROUTE_PATH);
    }
    return;
  }
  const current = window.location.pathname.replace(/\/+$/, '') || '/';
  if (current !== ADMIN_ROUTE_PATH || window.location.search || window.location.hash) {
    if (replace) {
      window.history.replaceState(null, '', ADMIN_ROUTE_PATH);
    } else {
      window.history.pushState(null, '', ADMIN_ROUTE_PATH);
    }
  }
  window.dispatchEvent(new CustomEvent(ROUTE_CHANGE_EVENT));
}

export function navigateToMemberRoute(replace = false): void {
  if (typeof window === 'undefined') return;
  // Nếu đang ở trang Quản trị viên độc lập (admin.html), điều hướng hẳn về trang Hội viên độc lập (/)
  if (isStandaloneAdminDocument()) {
    if (replace) {
      window.location.replace(MEMBER_ROUTE_PATH);
    } else {
      window.location.assign(MEMBER_ROUTE_PATH);
    }
    return;
  }
  const current = window.location.pathname;
  if (current !== MEMBER_ROUTE_PATH || window.location.search || window.location.hash) {
    if (replace) {
      window.history.replaceState(null, '', MEMBER_ROUTE_PATH);
    } else {
      window.history.pushState(null, '', MEMBER_ROUTE_PATH);
    }
  }
  window.dispatchEvent(new CustomEvent(ROUTE_CHANGE_EVENT));
}

export function subscribeAppRoute(callback: (route: AppRouteMode) => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const handleChange = () => callback(getCurrentAppRoute());
  window.addEventListener('popstate', handleChange);
  window.addEventListener('hashchange', handleChange);
  window.addEventListener(ROUTE_CHANGE_EVENT, handleChange);
  return () => {
    window.removeEventListener('popstate', handleChange);
    window.removeEventListener('hashchange', handleChange);
    window.removeEventListener(ROUTE_CHANGE_EVENT, handleChange);
  };
}

/**
 * Đánh dấu Quản trị viên chủ động bấm "Về ứng dụng hội viên" để xem thử giao diện hội viên
 * trong phiên hiện tại mà không bị tự động đẩy ngược về /admin.
 */
export function isAdminMemberPreviewEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.sessionStorage.getItem(ADMIN_PREVIEW_MEMBER_KEY) === '1';
  } catch {
    return false;
  }
}

export function setAdminMemberPreviewEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    if (enabled) {
      window.sessionStorage.setItem(ADMIN_PREVIEW_MEMBER_KEY, '1');
    } else {
      window.sessionStorage.removeItem(ADMIN_PREVIEW_MEMBER_KEY);
    }
  } catch {
    // Bỏ qua nếu trình duyệt chặn sessionStorage
  }
}
