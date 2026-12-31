import { useEffect, useRef } from 'react';
import {
  getExternalChatProvider,
  isExternalChatConfigured,
  mountExternalSupportWidget,
  syncExternalSupportUser,
  unmountExternalSupportWidget,
  type SupportUserContext,
} from '../lib/externalSupportChat';

interface SupportChatWidgetProps {
  user: SupportUserContext | null;
}

export function SupportChatWidget({ user }: SupportChatWidgetProps) {
  const userRef = useRef(user);
  userRef.current = user;
  const provider = getExternalChatProvider();
  const widgetId = import.meta.env.VITE_CHAT_WIDGET_ID?.trim() || '';
  const userId = user?.id;
  const email = user?.email;
  const name = user?.name;
  const tier = user?.tier;

  useEffect(() => {
    if (provider === 'none') return;
    if (!isExternalChatConfigured()) {
      console.error('VITE_CHAT_WIDGET_ID không hợp lệ cho nhà cung cấp chat.');
      return;
    }
    if (!mountExternalSupportWidget(provider, widgetId, userRef.current)) return;
    return () => {
      unmountExternalSupportWidget();
    };
  }, [provider, widgetId]);

  useEffect(() => {
    if (provider === 'none') return;
    syncExternalSupportUser(provider, userRef.current);
  }, [provider, userId, email, name, tier]);

  return null;
}
