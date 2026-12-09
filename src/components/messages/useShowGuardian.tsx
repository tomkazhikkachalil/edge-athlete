'use client';

import { useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import ConfirmModal from '@/components/ConfirmModal';
import { useAuth } from '@/lib/auth';
import { useToast } from '@/components/Toast';

// "Show this to my guardian" for a chat surface that is not the full chat
// screen (the desktop dock, Dec 8 2026). The same lever as ChatWindow's
// shield: a managed athlete sends their guardians a pointer to the
// conversation, never what was said (POST /api/messages/[id]/escalate; the
// server's 403 is the backstop). `confirm` is the dialog to render.
export function useShowGuardian(conversationId: string): { supervised: boolean; open: () => void; confirm: ReactNode } {
  const { profile } = useAuth();
  const { showError, showNotice } = useToast();
  const [asking, setAsking] = useState(false);
  const [sending, setSending] = useState(false);
  const supervised = profile?.supervision_state === 'supervised';

  const send = async () => {
    if (sending) return;
    setSending(true);
    try {
      const res = await fetch(`/api/messages/${conversationId}/escalate`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not notify your guardian');
      setAsking(false);
      showNotice('Your guardian was notified', 'Nothing from this chat was shared.');
    } catch (e) {
      showError('Could not notify your guardian', e instanceof Error ? e.message : undefined);
    } finally {
      setSending(false);
    }
  };

  const confirm = asking && typeof document !== 'undefined'
    ? createPortal(
        <ConfirmModal
          isOpen
          title="Show this to my guardian?"
          message="Your guardian gets a note that you want them to look at this conversation. They'll see who it's with — never what was said."
          confirmText={sending ? 'Sending…' : 'Notify my guardian'}
          confirmButtonClass="bg-brand hover:bg-brand-hover"
          cancelText="Cancel"
          onConfirm={() => void send()}
          onCancel={() => setAsking(false)}
        />,
        document.body
      )
    : null;
  return { supervised, open: () => setAsking(true), confirm };
}
