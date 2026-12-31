import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  PlusSquare,
  Share,
  Smartphone,
  X,
} from 'lucide-react';
import {
  clearDeferredInstallPrompt,
  getDeferredInstallPrompt,
  initPwaInstallCapture,
  isAndroidDevice,
  isInAppBrowser,
  isIosDevice,
  isStandaloneMode,
  registerAppServiceWorker,
  subscribePwaInstallState,
  type BeforeInstallPromptEvent,
} from '../../lib/pwaPush';
import type { AppLanguage } from './types';

interface AdminPwaInstallButtonProps {
  language: AppLanguage;
  variant?: 'compact' | 'card';
  onNotify?: (text: string) => void;
}

export function AdminPwaInstallButton({
  language,
  variant = 'compact',
  onNotify,
}: AdminPwaInstallButtonProps) {
  const isVi = language === 'vi';
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(() =>
    getDeferredInstallPrompt(),
  );
  const [installed, setInstalled] = useState(() => isStandaloneMode());
  const [ios] = useState(() => isIosDevice());
  const [android] = useState(() => isAndroidDevice());
  const [inApp] = useState(() => isInAppBrowser());
  const [guideOpen, setGuideOpen] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    initPwaInstallCapture();
    void registerAppServiceWorker();

    const sync = () => {
      setDeferredPrompt(getDeferredInstallPrompt());
      setInstalled(isStandaloneMode());
    };

    const unsub = subscribePwaInstallState(sync);
    const onInstalled = () => {
      setInstalled(true);
      clearDeferredInstallPrompt();
      setGuideOpen(false);
      onNotify?.(
        isVi
          ? 'Đã cài VinClub Admin lên màn hình chính thành công!'
          : 'VinClub Admin installed on Home Screen!',
      );
    };

    sync();
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      unsub();
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, [isVi, onNotify]);

  const handleInstall = async () => {
    const promptEvent = deferredPrompt ?? getDeferredInstallPrompt();
    if (promptEvent) {
      try {
        await promptEvent.prompt();
        const choice = await promptEvent.userChoice;
        if (choice.outcome === 'accepted') {
          setInstalled(true);
          clearDeferredInstallPrompt();
          onNotify?.(
            isVi ? 'Đang thêm VinClub Admin vào màn hình chính...' : 'Adding VinClub Admin to Home Screen...',
          );
          return;
        }
      } catch {
        // Fallback to guided modal
      }
    }
    setGuideOpen(true);
  };

  if (variant === 'compact' && installed) {
    return null;
  }

  return (
    <>
      {variant === 'compact' ? (
        <button
          type="button"
          onClick={() => void handleInstall()}
          title={isVi ? 'Cài ứng dụng Admin trên điện thoại' : 'Install Admin App'}
          aria-label={isVi ? 'Cài ứng dụng Admin lên màn hình chính' : 'Install Admin App'}
          className="h-11 px-3 rounded-2xl bg-[#584CF4]/15 hover:bg-[#584CF4]/25 border border-[#584CF4]/40 text-[#B4AEFF] hover:text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors shrink-0 touch-manipulation"
        >
          <Download className="w-4 h-4 shrink-0" />
          <span className="hidden sm:inline">{isVi ? 'Cài App' : 'Install'}</span>
        </button>
      ) : (
        <div className="rounded-[24px] bg-[#252642] p-4 sm:p-5 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <span className="w-11 h-11 rounded-2xl bg-[#584CF4]/20 border border-[#584CF4]/35 text-[#8E85FF] flex items-center justify-center shrink-0">
                <Smartphone className="w-5 h-5" />
              </span>
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-white">
                  {isVi ? 'Ứng dụng di động (Android & iPhone)' : 'Mobile App (Android & iPhone)'}
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  {installed
                    ? isVi
                      ? 'Đang chạy ở chế độ ứng dụng độc lập toàn màn hình.'
                      : 'Running in standalone full-screen app mode.'
                    : isVi
                      ? 'Thêm VinClub Admin ra màn hình chính để quản trị mượt như app gốc trên Android & iPhone.'
                      : 'Add VinClub Admin to your Home Screen for a full-screen native experience on Android & iPhone.'}
                </p>
              </div>
            </div>
          </div>

          {installed ? (
            <div className="min-h-[44px] px-3.5 rounded-2xl bg-[#1BB97D]/15 border border-[#1BB97D]/30 text-[#1BB97D] text-xs font-bold flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{isVi ? 'Đã cài đặt trên màn hình chính' : 'Installed on Home Screen'}</span>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => void handleInstall()}
              className="w-full min-h-[46px] px-4 rounded-2xl bg-[#584CF4] hover:bg-[#665BFF] active:scale-[0.98] text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer transition-all shadow-lg shadow-[#584CF4]/25 touch-manipulation"
            >
              <Download className="w-4 h-4 shrink-0" />
              <span>
                {ios
                  ? isVi
                    ? 'Thêm vào Màn hình chính (iPhone / iPad)'
                    : 'Add to Home Screen (iPhone / iPad)'
                  : android
                    ? isVi
                      ? 'Cài đặt ứng dụng Admin (Android)'
                      : 'Install Admin App (Android)'
                    : isVi
                      ? 'Cài đặt VinClub Admin lên màn hình chính'
                      : 'Install VinClub Admin App'}
              </span>
            </button>
          )}
        </div>
      )}

      {guideOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={isVi ? 'Hướng dẫn cài đặt VinClub Admin' : 'Install VinClub Admin Guide'}
          className="fixed inset-0 z-[95] flex items-end sm:items-center justify-center bg-black/70 p-3 sm:p-4 backdrop-blur-xs"
          onClick={() => setGuideOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-3xl bg-[#22233E] border border-white/10 p-5 text-white shadow-2xl animate-sheet-up pb-safe"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <img
                  src="/icons/icon-192.png"
                  alt="VinClub Admin"
                  className="w-11 h-11 rounded-2xl border border-white/15 object-cover shrink-0"
                />
                <div className="min-w-0">
                  <h3 className="text-base font-bold text-white truncate">
                    {isVi ? 'Cài VinClub Admin' : 'Install VinClub Admin'}
                  </h3>
                  <p className="text-xs text-slate-400">
                    {ios
                      ? isVi
                        ? 'Hướng dẫn cho iPhone / iPad (Safari)'
                        : 'Guide for iPhone / iPad (Safari)'
                      : isVi
                        ? 'Hướng dẫn cho Android (Chrome / Samsung / Edge)'
                        : 'Guide for Android (Chrome / Samsung / Edge)'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label={isVi ? 'Đóng' : 'Close'}
                onClick={() => setGuideOpen(false)}
                className="w-10 h-10 rounded-full bg-white/8 hover:bg-white/15 text-slate-300 flex items-center justify-center shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {inApp && (
              <div className="mt-4 rounded-2xl bg-amber-500/15 border border-amber-400/30 p-3 text-xs text-amber-200 flex items-start gap-2.5">
                <ExternalLink className="w-4 h-4 shrink-0 mt-0.5 text-amber-300" />
                <p className="leading-relaxed">
                  {ios
                    ? isVi
                      ? 'Bạn đang mở trong ứng dụng (Zalo/Facebook/Messenger). Hãy bấm biểu tượng góc phải và chọn "Mở bằng Safari" để cài đặt lên màn hình chính.'
                      : 'You are in an in-app browser. Tap the menu icon and select "Open in Safari" to install.'
                    : isVi
                      ? 'Bạn đang mở trong trình duyệt tích hợp (Zalo/Facebook). Hãy bấm menu ⋮ và chọn "Mở bằng Chrome" để cài đặt 1 chạm.'
                      : 'You are in an in-app browser. Tap ⋮ and select "Open in Chrome" for 1-tap install.'}
                </p>
              </div>
            )}

            {ios ? (
              <ol className="mt-4 space-y-2.5 text-xs text-slate-200">
                <li className="flex items-start gap-2.5 rounded-2xl bg-[#191930] p-3">
                  <span className="w-6 h-6 rounded-full bg-[#584CF4] text-white font-bold flex items-center justify-center shrink-0">
                    1
                  </span>
                  <p className="leading-relaxed">
                    {isVi ? (
                      <>
                        Mở trang này bằng <strong>Safari</strong>, sau đó nhấn biểu tượng Chia sẻ{' '}
                        <Share className="inline w-3.5 h-3.5 mb-0.5 text-[#8E85FF]" /> ở thanh dưới.
                      </>
                    ) : (
                      <>
                        Open in <strong>Safari</strong> and tap Share{' '}
                        <Share className="inline w-3.5 h-3.5 mb-0.5 text-[#8E85FF]" /> on the bottom bar.
                      </>
                    )}
                  </p>
                </li>
                <li className="flex items-start gap-2.5 rounded-2xl bg-[#191930] p-3">
                  <span className="w-6 h-6 rounded-full bg-[#584CF4] text-white font-bold flex items-center justify-center shrink-0">
                    2
                  </span>
                  <p className="leading-relaxed">
                    {isVi ? (
                      <>
                        Chọn <PlusSquare className="inline w-3.5 h-3.5 mb-0.5 text-[#8E85FF]" />{' '}
                        <strong>&ldquo;Thêm vào Màn hình chính&rdquo;</strong> → nhấn <strong>Thêm</strong>.
                      </>
                    ) : (
                      <>
                        Select <PlusSquare className="inline w-3.5 h-3.5 mb-0.5 text-[#8E85FF]" />{' '}
                        <strong>&ldquo;Add to Home Screen&rdquo;</strong> → tap <strong>Add</strong>.
                      </>
                    )}
                  </p>
                </li>
              </ol>
            ) : (
              <ol className="mt-4 space-y-2.5 text-xs text-slate-200">
                <li className="flex items-start gap-2.5 rounded-2xl bg-[#191930] p-3">
                  <span className="w-6 h-6 rounded-full bg-[#584CF4] text-white font-bold flex items-center justify-center shrink-0">
                    1
                  </span>
                  <p className="leading-relaxed">
                    {isVi ? (
                      <>
                        Nhấn biểu tượng menu <strong>⋮</strong> ở góc trên bên phải trình duyệt Chrome / Samsung Internet / Edge.
                      </>
                    ) : (
                      <>
                        Tap the browser menu <strong>⋮</strong> in the top-right corner of Chrome / Samsung Internet / Edge.
                      </>
                    )}
                  </p>
                </li>
                <li className="flex items-start gap-2.5 rounded-2xl bg-[#191930] p-3">
                  <span className="w-6 h-6 rounded-full bg-[#584CF4] text-white font-bold flex items-center justify-center shrink-0">
                    2
                  </span>
                  <p className="leading-relaxed">
                    {isVi ? (
                      <>
                        Chọn <strong>&ldquo;Cài đặt ứng dụng&rdquo;</strong> hoặc{' '}
                        <strong>&ldquo;Thêm vào màn hình chính&rdquo;</strong> → nhấn <strong>Cài đặt</strong>.
                      </>
                    ) : (
                      <>
                        Choose <strong>&ldquo;Install app&rdquo;</strong> or{' '}
                        <strong>&ldquo;Add to Home screen&rdquo;</strong> → tap <strong>Install</strong>.
                      </>
                    )}
                  </p>
                </li>
              </ol>
            )}

            <button
              type="button"
              onClick={() => setGuideOpen(false)}
              className="mt-4 w-full min-h-[46px] rounded-2xl bg-[#584CF4] hover:bg-[#665BFF] text-white text-sm font-bold cursor-pointer transition-colors"
            >
              {isVi ? 'Đã hiểu' : 'Got it'}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
