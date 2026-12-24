import type React from 'react';
import type { DirectChatChannel, DirectChatThread } from '../types/store';
import { getClientSessionToken } from '../utils/authSessionToken';
import type { StoreContextType } from './storeTypes';

export interface DirectChatActionDeps {
  sessionToken: string | null;
  isOwnerLoggedIn: boolean;
  isServiceLoggedIn: boolean;
  customerChatChannel: DirectChatChannel;
  customerChatThreadsByChannel: {
    owner: DirectChatThread | null;
    manager: DirectChatThread | null;
  };
  syncRef: React.MutableRefObject<{ cv: number }>;
  setDirectChatThreads: React.Dispatch<React.SetStateAction<DirectChatThread[]>>;
  setCustomerChatThreads: React.Dispatch<React.SetStateAction<DirectChatThread[]>>;
  setCustomerChatChannel: React.Dispatch<React.SetStateAction<DirectChatChannel>>;
  setCustomerChatOrderRef: React.Dispatch<React.SetStateAction<number | null>>;
  setIsCustomerChatOpen: React.Dispatch<React.SetStateAction<boolean>>;
}

interface ChatApiResponse {
  ok?: boolean;
  error?: string;
  cv?: number;
  thread?: DirectChatThread;
}

export function createDirectChatActions(deps: DirectChatActionDeps) {
  const {
    sessionToken,
    isOwnerLoggedIn,
    isServiceLoggedIn,
    customerChatChannel,
    customerChatThreadsByChannel,
    syncRef,
    setDirectChatThreads,
    setCustomerChatThreads,
    setCustomerChatChannel,
    setCustomerChatOrderRef,
    setIsCustomerChatOpen
  } = deps;

  const markDirectChatRead: StoreContextType['markDirectChatRead'] = async (
    targetCustomerNumber?: string,
    channel?: DirectChatChannel
  ): Promise<void> => {
    const tok = getClientSessionToken() || sessionToken;
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (tok) headers['Authorization'] = `Bearer ${tok}`;
    const isStaff = isOwnerLoggedIn || isServiceLoggedIn;
    const staffChannel: DirectChatChannel = isOwnerLoggedIn ? 'owner' : 'manager';
    const resolvedChannel: DirectChatChannel = isStaff ? staffChannel : (channel || customerChatChannel);
    try {
      const res = await fetch('/api/chat/read', {
        method: 'POST',
        headers,
        credentials: 'include',
        body: JSON.stringify(
          isStaff
            ? (targetCustomerNumber ? { customerNumber: targetCustomerNumber, channel: staffChannel } : { channel: staffChannel })
            : { channel: resolvedChannel }
        )
      });
      if (!res.ok) return;
      const d = (await res.json().catch(() => ({}))) as ChatApiResponse;
      if (typeof d.cv === 'number') syncRef.current.cv = d.cv;
      if (isStaff) {
        if (targetCustomerNumber) {
          setDirectChatThreads((cur) =>
            cur.map((t) =>
              t.customerNumber === targetCustomerNumber
                ? d.thread && d.thread.customerNumber === targetCustomerNumber
                  ? d.thread
                  : { ...t, unreadForManager: 0 }
                : t
            )
          );
        }
      } else {
        setCustomerChatThreads((cur) =>
          cur.map((t) => {
            const ch = t.channel === 'owner' ? 'owner' : 'manager';
            if (ch !== resolvedChannel) return t;
            return d.thread ? d.thread : { ...t, unreadForCustomer: 0 };
          })
        );
      }
    } catch {
      /* next sync reconciles */
    }
  };

  const sendDirectChatMessage: StoreContextType['sendDirectChatMessage'] = async (
    text: string,
    targetCustomerNumber?: string,
    orderNumber?: number,
    channel?: DirectChatChannel
  ): Promise<{ ok: boolean; error?: string }> => {
    const clean = text.trim();
    if (!clean) return { ok: false, error: 'Please type a message.' };
    const tok = getClientSessionToken() || sessionToken;
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (tok) headers['Authorization'] = `Bearer ${tok}`;
    const isStaff = isOwnerLoggedIn || isServiceLoggedIn;
    const resolvedChannel: DirectChatChannel = isStaff
      ? (isOwnerLoggedIn ? 'owner' : 'manager')
      : (channel || customerChatChannel);
    try {
      const res = await fetch('/api/chat/messages', {
        method: 'POST',
        headers,
        credentials: 'include',
        body: JSON.stringify({
          text: clean,
          channel: resolvedChannel,
          ...(targetCustomerNumber ? { customerNumber: targetCustomerNumber } : {}),
          ...(orderNumber ? { orderNumber } : {})
        })
      });
      const d = (await res.json().catch(() => ({}))) as ChatApiResponse;
      if (!res.ok || !d.ok) {
        return { ok: false, error: d.error || 'Could not send message right now.' };
      }
      if (typeof d.cv === 'number') syncRef.current.cv = d.cv;
      if (d.thread) {
        const updatedThread = d.thread;
        if (isStaff) {
          setDirectChatThreads((cur) => {
            const others = cur.filter((t) => t.customerNumber !== updatedThread.customerNumber);
            return [updatedThread, ...others].sort(
              (a, b) => new Date(b.lastMessageAt).getTime() - new Date(a.lastMessageAt).getTime()
            );
          });
        } else {
          const tChannel: DirectChatChannel = updatedThread.channel === 'owner' ? 'owner' : 'manager';
          setCustomerChatThreads((cur) => {
            const others = cur.filter((t) => (t.channel === 'owner' ? 'owner' : 'manager') !== tChannel);
            return [updatedThread, ...others].sort(
              (a, b) => new Date(b.lastMessageAt).getTime() - new Date(a.lastMessageAt).getTime()
            );
          });
        }
      }
      return { ok: true };
    } catch {
      return { ok: false, error: 'Network error. Please try again.' };
    }
  };

  const openCustomerChat: StoreContextType['openCustomerChat'] = (orderNumber?: number, channel?: DirectChatChannel) => {
    const ownerUnread = customerChatThreadsByChannel.owner?.unreadForCustomer || 0;
    const managerUnread = customerChatThreadsByChannel.manager?.unreadForCustomer || 0;
    const initialChannel: DirectChatChannel =
      channel || (ownerUnread > 0 && managerUnread === 0 ? 'owner' : 'manager');
    setCustomerChatChannel(initialChannel);
    setCustomerChatOrderRef(typeof orderNumber === 'number' && orderNumber > 0 ? orderNumber : null);
    setIsCustomerChatOpen(true);
    const active = customerChatThreadsByChannel[initialChannel];
    if (active && active.unreadForCustomer > 0) {
      void markDirectChatRead(undefined, initialChannel);
    }
  };

  const closeCustomerChat: StoreContextType['closeCustomerChat'] = () => {
    setIsCustomerChatOpen(false);
    setCustomerChatOrderRef(null);
  };

  return {
    markDirectChatRead,
    sendDirectChatMessage,
    openCustomerChat,
    closeCustomerChat
  };
}
