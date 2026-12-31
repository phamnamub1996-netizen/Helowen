export interface SupportUserContext {
  id: string;
  email?: string;
  name?: string;
  tier?: string;
}

interface TawkApi {
  onLoad?: () => void;
  onChatMinimized?: () => void;
  onChatHidden?: () => void;
  setAttributes?: (attributes: Record<string, string>, callback: (error?: unknown) => void) => void;
  logout?: (callback: (error?: unknown) => void) => void;
  hideWidget?: () => void;
  showWidget?: () => void;
  maximize?: () => void;
  minimize?: () => void;
}

declare global {
  interface Window {
    $crisp?: unknown[];
    CRISP_WEBSITE_ID?: string;
    Tawk_API?: TawkApi;
    Tawk_LoadStart?: Date;
  }
}

export type ExternalChatProvider = 'crisp' | 'tawk';

let loadedProvider: ExternalChatProvider | null = null;
let loadedWidgetId: string | null = null;
let previousUserId: string | null = null;
let tawkReady = false;
let active = false;
let tawkUpdating = false;
let tawkNeedsUpdate = false;
let latestUser: SupportUserContext | null = null;
let crispListenersRegistered = false;
let externalChatUnreadCount = 0;

const unreadListeners = new Set<(count: number) => void>();

function setExternalUnreadCount(next: number) {
  externalChatUnreadCount = Math.max(0, Math.floor(next));
  unreadListeners.forEach((cb) => cb(externalChatUnreadCount));
}

export function getExternalChatUnreadCount(): number {
  return externalChatUnreadCount;
}

export function subscribeExternalChatUnread(listener: (count: number) => void): () => void {
  unreadListeners.add(listener);
  listener(externalChatUnreadCount);
  return () => {
    unreadListeners.delete(listener);
  };
}

export function getExternalChatProvider(): ExternalChatProvider | 'none' {
  const provider = import.meta.env.VITE_CHAT_PROVIDER?.trim().toLowerCase() || 'none';
  if (provider === 'crisp' || provider === 'tawk') return provider;
  return 'none';
}

export function isExternalChatConfigured(): boolean {
  const provider = getExternalChatProvider();
  if (provider === 'none') return false;
  const widgetId = import.meta.env.VITE_CHAT_WIDGET_ID?.trim() || '';
  return provider === 'crisp' ? /^[\w-]+$/.test(widgetId) : /^[\w-]+\/[\w-]+$/.test(widgetId);
}

/**
 * Mở hộp thoại nhắn tin Crisp/Tawk khi người dùng nhấn vào biểu tượng nhắn tin
 * gắn trong mục "Trung tâm trợ giúp & CSKH 24/7" tại trang Cá nhân.
 * Khi người dùng đóng khung chat, Crisp tự động ẩn bong bóng nổi để không che giao diện ứng dụng.
 */
export function openExternalSupportChat(): boolean {
  if (typeof window === 'undefined') return false;
  const provider = loadedProvider ?? getExternalChatProvider();
  if (provider === 'none' || !isExternalChatConfigured()) return false;

  if (provider === 'crisp') {
    window.$crisp = window.$crisp || [];
    setExternalUnreadCount(0);
    window.$crisp.push(['do', 'chat:show']);
    window.$crisp.push(['do', 'chat:open']);
    return true;
  }

  if (provider === 'tawk' && window.Tawk_API) {
    setExternalUnreadCount(0);
    window.Tawk_API.showWidget?.();
    window.Tawk_API.maximize?.();
    return true;
  }

  return false;
}

export function hideExternalSupportChat(): void {
  if (typeof window === 'undefined') return;
  const provider = loadedProvider ?? getExternalChatProvider();
  if (provider === 'crisp') {
    window.$crisp?.push(['do', 'chat:close']);
    window.$crisp?.push(['do', 'chat:hide']);
  } else if (provider === 'tawk') {
    window.Tawk_API?.minimize?.();
    window.Tawk_API?.hideWidget?.();
  }
}

function rememberUser(provider: ExternalChatProvider, id: string | null) {
  previousUserId = id;
  try {
    const key = `vinclub_support_chat_user_${provider}`;
    if (id) window.localStorage.setItem(key, id);
    else window.localStorage.removeItem(key);
  } catch (error) {
    console.warn('Không thể lưu trạng thái phiên chat:', error);
  }
}

function registerCrispLifecycleHandlers() {
  if (crispListenersRegistered || !window.$crisp) return;
  crispListenersRegistered = true;

  // Luôn ẩn bong bóng nổi mặc định của Crisp — chỉ hiện khi người dùng bấm biểu tượng nhắn tin ở Trung tâm trợ giúp (Cá nhân).
  window.$crisp.push(['do', 'chat:hide']);
  window.$crisp.push([
    'on',
    'chat:closed',
    () => {
      window.$crisp?.push(['do', 'chat:hide']);
    },
  ]);
  window.$crisp.push([
    'on',
    'chat:opened',
    () => {
      setExternalUnreadCount(0);
    },
  ]);
  window.$crisp.push([
    'on',
    'message:received',
    () => {
      setExternalUnreadCount(externalChatUnreadCount + 1);
    },
  ]);
}

function updateCrisp(user: SupportUserContext | null) {
  const crisp = window.$crisp;
  if (!crisp) return;
  if (previousUserId && previousUserId !== user?.id) {
    crisp.push(['do', 'session:reset']);
  }
  rememberUser('crisp', user?.id ?? null);
  if (!user) return;
  if (user.email) crisp.push(['set', 'user:email', [user.email]]);
  if (user.name) crisp.push(['set', 'user:nickname', [user.name]]);
  if (user.tier) crisp.push(['set', 'session:data', [[['tier', user.tier]]]]);
}

function updateTawk() {
  if (!tawkReady || tawkUpdating) {
    tawkNeedsUpdate = true;
    return;
  }
  const api = window.Tawk_API;
  if (!api?.setAttributes) {
    console.error('Không thể cập nhật hội viên: Tawk.to chưa cung cấp setAttributes.');
    return;
  }
  tawkNeedsUpdate = false;
  const user = latestUser;
  const apply = () => {
    if (!active) {
      tawkUpdating = false;
      tawkNeedsUpdate = true;
      return;
    }
    if (tawkNeedsUpdate) {
      tawkUpdating = false;
      updateTawk();
      return;
    }
    rememberUser('tawk', user?.id ?? null);
    if (user) {
      const attributes: Record<string, string> = {};
      if (user.name) attributes.name = user.name;
      if (user.email) attributes.email = user.email;
      if (user.tier) attributes.tier = user.tier;
      if (Object.keys(attributes).length) {
        tawkUpdating = true;
        api.setAttributes!(attributes, (error) => {
          if (error) console.error('Không thể cập nhật hội viên trên Tawk.to:', error);
          tawkUpdating = false;
          if (tawkNeedsUpdate && active) updateTawk();
          else api.hideWidget?.();
        });
        return;
      }
    }
    tawkUpdating = false;
    api.hideWidget?.();
  };
  if (previousUserId && previousUserId !== user?.id) {
    if (!api.logout) {
      console.error('Không thể xóa phiên Tawk.to khi đổi tài khoản.');
      api.hideWidget?.();
      return;
    }
    tawkUpdating = true;
    api.hideWidget?.();
    api.logout((error) => {
      if (error) {
        tawkUpdating = false;
        console.error('Không thể đăng xuất phiên Tawk.to:', error);
        return;
      }
      rememberUser('tawk', null);
      apply();
    });
  } else {
    apply();
  }
}

export function syncExternalSupportUser(provider: ExternalChatProvider, user: SupportUserContext | null): void {
  if (!active || loadedProvider !== provider) return;
  latestUser = user;
  if (provider === 'crisp') updateCrisp(user);
  else updateTawk();
}

export function mountExternalSupportWidget(
  provider: ExternalChatProvider,
  widgetId: string,
  initialUser: SupportUserContext | null,
): boolean {
  latestUser = initialUser;
  if (loadedProvider && (loadedProvider !== provider || loadedWidgetId !== widgetId)) {
    console.error('Chỉ có thể sử dụng một widget hỗ trợ trên mỗi trang.');
    return false;
  }
  active = true;
  if (!loadedProvider) {
    const externalWidget = document.querySelector(
      'script[src^="https://client.crisp.chat/"], script[src^="https://embed.tawk.to/"]',
    );
    if (externalWidget) {
      active = false;
      console.error('Trang đã có widget hỗ trợ được nhúng từ bên ngoài.');
      return false;
    }
    loadedProvider = provider;
    loadedWidgetId = widgetId;
    try {
      previousUserId = window.localStorage.getItem(`vinclub_support_chat_user_${provider}`);
    } catch (error) {
      console.warn('Không thể đọc trạng thái phiên chat:', error);
    }
    const script = document.createElement('script');
    script.id = `support-chat-${provider}`;
    script.async = true;
    script.onerror = () => console.error(`Không thể tải widget hỗ trợ ${provider}.`);
    if (provider === 'crisp') {
      window.$crisp = window.$crisp || [];
      window.CRISP_WEBSITE_ID = widgetId;
      registerCrispLifecycleHandlers();
      script.src = 'https://client.crisp.chat/l.js';
    } else {
      window.Tawk_API = window.Tawk_API || {};
      window.Tawk_API.onLoad = () => {
        tawkReady = true;
        window.Tawk_API?.hideWidget?.();
        if (active) updateTawk();
      };
      window.Tawk_API.onChatMinimized = () => {
        window.Tawk_API?.hideWidget?.();
      };
      window.Tawk_LoadStart = new Date();
      script.src = `https://embed.tawk.to/${widgetId}`;
    }
    document.body.appendChild(script);
  }
  // Luôn giữ bong bóng nổi ở trạng thái ẩn — điểm mở chat được gắn trực tiếp vào Trung tâm trợ giúp (Cá nhân).
  if (provider === 'crisp') {
    registerCrispLifecycleHandlers();
    window.$crisp?.push(['do', 'chat:hide']);
  } else {
    window.Tawk_API?.hideWidget?.();
  }
  return true;
}

export function unmountExternalSupportWidget(): void {
  active = false;
  hideExternalSupportChat();
}
