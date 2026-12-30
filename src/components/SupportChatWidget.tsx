import { useEffect, useRef } from 'react';

interface SupportUserContext {
  id: string;
  email?: string;
  name?: string;
  tier?: string;
}

interface SupportChatWidgetProps {
  user: SupportUserContext | null;
}

interface TawkApi {
  onLoad?: () => void;
  setAttributes?: (attributes: Record<string, string>, callback: (error?: unknown) => void) => void;
  logout?: (callback: (error?: unknown) => void) => void;
  hideWidget?: () => void;
  showWidget?: () => void;
}

declare global {
  interface Window {
    $crisp?: unknown[];
    CRISP_WEBSITE_ID?: string;
    Tawk_API?: TawkApi;
    Tawk_LoadStart?: Date;
  }
}

type Provider = 'crisp' | 'tawk';

let loadedProvider: Provider | null = null;
let loadedWidgetId: string | null = null;
let previousUserId: string | null = null;
let tawkReady = false;
let active = false;
let tawkUpdating = false;
let tawkNeedsUpdate = false;
let latestUser: SupportUserContext | null = null;

function rememberUser(provider: Provider, id: string | null) {
  previousUserId = id;
  try {
    const key = `vinclub_support_chat_user_${provider}`;
    if (id) window.localStorage.setItem(key, id);
    else window.localStorage.removeItem(key);
  } catch (error) {
    console.warn('Không thể lưu trạng thái phiên chat:', error);
  }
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
          else if (active) api.showWidget?.();
        });
        return;
      }
    }
    tawkUpdating = false;
    if (active) api.showWidget?.();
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

function setUser(provider: Provider, user: SupportUserContext | null) {
  latestUser = user;
  if (provider === 'crisp') updateCrisp(user);
  else updateTawk();
}

function mountWidget(provider: Provider, widgetId: string) {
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
      script.src = 'https://client.crisp.chat/l.js';
    } else {
      window.Tawk_API = window.Tawk_API || {};
      window.Tawk_API.onLoad = () => {
        tawkReady = true;
        if (active) updateTawk();
        else window.Tawk_API?.hideWidget?.();
      };
      window.Tawk_LoadStart = new Date();
      script.src = `https://embed.tawk.to/${widgetId}`;
    }
    document.body.appendChild(script);
  }
  if (provider === 'crisp') window.$crisp?.push(['do', 'chat:show']);
  return true;
}

export function SupportChatWidget({ user }: SupportChatWidgetProps) {
  const userRef = useRef(user);
  userRef.current = user;
  const provider = import.meta.env.VITE_CHAT_PROVIDER?.trim() || 'none';
  const widgetId = import.meta.env.VITE_CHAT_WIDGET_ID?.trim() || '';
  const userId = user?.id;
  const email = user?.email;
  const name = user?.name;
  const tier = user?.tier;

  useEffect(() => {
    if (provider === 'none') return;
    if (provider !== 'crisp' && provider !== 'tawk') {
      console.error('VITE_CHAT_PROVIDER phải là crisp, tawk hoặc none.');
      return;
    }
    const validId = provider === 'crisp' ? /^[\w-]+$/.test(widgetId) : /^[\w-]+\/[\w-]+$/.test(widgetId);
    if (!validId) {
      console.error('VITE_CHAT_WIDGET_ID không hợp lệ cho nhà cung cấp chat.');
      return;
    }
    latestUser = userRef.current;
    if (!mountWidget(provider, widgetId)) return;
    return () => {
      active = false;
      if (provider === 'crisp') window.$crisp?.push(['do', 'chat:hide']);
      else window.Tawk_API?.hideWidget?.();
    };
  }, [provider, widgetId]);

  useEffect(() => {
    if (active && loadedProvider === provider) setUser(provider, userRef.current);
  }, [provider, userId, email, name, tier]);

  return null;
}
