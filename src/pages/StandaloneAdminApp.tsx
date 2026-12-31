import { useCallback, useEffect, useRef, useState } from 'react';
import AdminAppPage from './AdminAppPage';
import { useAccount } from '../hooks/useAccount';
import { useLiveAppSync } from '../hooks/useLiveAppSync';
import { useMobileViewport } from '../hooks/useMobileViewport';
import {
  navigateToMemberRoute,
  setAdminMemberPreviewEnabled,
} from '../lib/appRoute';
import {
  initPwaInstallCapture,
  registerAppServiceWorker,
} from '../lib/pwaPush';

/**
 * Ứng dụng Quản trị viên hoàn toàn độc lập (entry point riêng: /admin.html & /admin).
 * Không tải hay trộn giao diện người dùng (Member App), đồng thời giữ kết nối hai chiều
 * theo thời gian thực tới toàn bộ hoạt động hội viên qua Supabase Realtime & BroadcastChannel.
 */
export default function StandaloneAdminApp() {
  const account = useAccount();
  const liveSync = useLiveAppSync();
  const mobileViewport = useMobileViewport();
  const [toast, setToast] = useState<{ id: number; text: string } | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    initPwaInstallCapture();
    void registerAppServiceWorker();
  }, []);

  const notify = useCallback((text: string) => {
    const clean = text.trim();
    if (!clean) return;
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToast({ id: Date.now(), text: clean });
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 3400);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const handleSwitchToMemberApp = useCallback(() => {
    setAdminMemberPreviewEnabled(true);
    navigateToMemberRoute();
  }, []);

  const handleLogout = useCallback(() => {
    void account.signOutFirebase().then(() => {
      notify('Đã đăng xuất phiên Quản trị viên');
    });
  }, [account, notify]);

  return (
    <div className="relative h-full w-full overflow-hidden">
      {!mobileViewport.isOnline && (
        <div
          role="status"
          aria-live="polite"
          className="fixed inset-x-0 top-0 z-[98] border-b border-amber-400/30 bg-amber-500/95 px-4 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2 text-center text-xs font-semibold text-slate-950 shadow-md"
        >
          Đang mất kết nối mạng — dữ liệu quản trị sẽ tự đồng bộ lại ngay khi có mạng.
        </div>
      )}
      <AdminAppPage
        account={account}
        serverCronStatus={liveSync.serverCronStatus}
        updatingVersion={liveSync.updatingVersion}
        deferredUpdateReady={liveSync.deferredUpdateReady}
        onApplyUpdateNow={liveSync.applyUpdateNow}
        toast={toast}
        onNotify={notify}
        onSwitchToMemberApp={handleSwitchToMemberApp}
        onLogout={handleLogout}
      />
    </div>
  );
}
