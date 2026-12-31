import { useEffect, useState } from 'react';
import {
  getMobilePlatform,
  isInAppBrowser,
  isStandaloneMode,
} from '../lib/pwaPush';

export interface MobileViewportState {
  isOnline: boolean;
  keyboardOpen: boolean;
  keyboardHeight: number;
  platform: 'ios' | 'android' | 'desktop';
  isStandalone: boolean;
  isInApp: boolean;
}

/**
 * Đồng bộ chiều cao hiển thị thực tế (`visualViewport`) và bàn phím ảo trên Android & iPhone (iOS Safari / PWA),
 * cập nhật các biến CSS `--app-height`, `--keyboard-height` và thuộc tính nền tảng lên `<html>`.
 */
export function useMobileViewport(): MobileViewportState {
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine !== false,
  );
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [isStandalone, setIsStandalone] = useState<boolean>(() => isStandaloneMode());
  const [platform] = useState<'ios' | 'android' | 'desktop'>(() => getMobilePlatform());
  const [isInApp] = useState<boolean>(() => isInAppBrowser());

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return undefined;

    const root = document.documentElement;
    root.dataset.platform = platform;
    root.dataset.standalone = isStandalone ? 'true' : 'false';
    root.dataset.inApp = isInApp ? 'true' : 'false';

    const syncViewportMetrics = () => {
      const vv = window.visualViewport;
      const layoutHeight = window.innerHeight || document.documentElement.clientHeight || 0;
      const visibleHeight = vv ? Math.round(vv.height) : layoutHeight;
      const offsetTop = vv ? Math.max(0, Math.round(vv.offsetTop)) : 0;
      const rawKeyboard = Math.max(0, Math.round(layoutHeight - visibleHeight - offsetTop));
      // Chỉ coi là bàn phím ảo đang mở khi chiều cao bị thu gọn >= 120px (tránh nhầm với thanh địa chỉ Safari).
      const activeKeyboard = rawKeyboard >= 120 ? rawKeyboard : 0;

      if (visibleHeight > 0) {
        root.style.setProperty('--app-height', `${visibleHeight}px`);
      }
      root.style.setProperty('--keyboard-height', `${activeKeyboard}px`);
      root.dataset.keyboardOpen = activeKeyboard > 0 ? 'true' : 'false';
      setKeyboardHeight(activeKeyboard);
      setIsStandalone(isStandaloneMode());
    };

    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    syncViewportMetrics();

    const vv = window.visualViewport;
    vv?.addEventListener('resize', syncViewportMetrics);
    vv?.addEventListener('scroll', syncViewportMetrics);
    window.addEventListener('resize', syncViewportMetrics);
    window.addEventListener('orientationchange', syncViewportMetrics);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    const standaloneMql = window.matchMedia?.('(display-mode: standalone)');
    const handleStandaloneChange = () => {
      const next = isStandaloneMode();
      root.dataset.standalone = next ? 'true' : 'false';
      setIsStandalone(next);
    };
    standaloneMql?.addEventListener?.('change', handleStandaloneChange);

    return () => {
      vv?.removeEventListener('resize', syncViewportMetrics);
      vv?.removeEventListener('scroll', syncViewportMetrics);
      window.removeEventListener('resize', syncViewportMetrics);
      window.removeEventListener('orientationchange', syncViewportMetrics);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      standaloneMql?.removeEventListener?.('change', handleStandaloneChange);
    };
  }, [isInApp, isStandalone, platform]);

  return {
    isOnline,
    keyboardOpen: keyboardHeight > 0,
    keyboardHeight,
    platform,
    isStandalone,
    isInApp,
  };
}
