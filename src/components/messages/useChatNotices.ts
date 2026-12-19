'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { mergeNotices, type ChatNoticeLike } from '@/lib/messages/notices';
import type { Conversation } from '@/types/messages';

export type ChatNotice = ChatNoticeLike;

/**
 * The notices of one open chat (Tom, Dec 18 2026; migration 349). The thread
 * read hands each page's notices to `addNotices`; the live channel says when
 * a new one is written, and ONE read then brings it with its names and the
 * conversation as it now is (a rename, a picture, the people in it), handed
 * to `onConversation`. A notice is rare — a read per notice, never per
 * message. `topic` keeps the page's and the dock's channels apart.
 */
export function useChatNotices(conversationId: string | null | undefined, topic: string, onConversation?: (conversation: Conversation) => void) {
  const [held, setHeld] = useState<{ id: string | null; notices: ChatNotice[] }>({ id: null, notices: [] });
  const onConversationRef = useRef(onConversation);
  useEffect(() => {
    onConversationRef.current = onConversation;
  }, [onConversation]);

  const addNotices = useCallback(
    (more: readonly ChatNotice[] | null | undefined) => {
      if (!conversationId) return;
      setHeld(prev => {
        const have = prev.id === conversationId ? prev.notices : [];
        const next = mergeNotices(have, more ?? []);
        return prev.id === conversationId && next === prev.notices ? prev : { id: conversationId, notices: next };
      });
    },
    [conversationId]
  );

  useEffect(() => {
    if (!conversationId) return;
    const channel = supabase
      .channel(`${topic}:${conversationId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'conversation_events', filter: `conversation_id=eq.${conversationId}` },
        async (payload: { new: unknown }) => {
          const row = payload.new as { created_at?: string };
          if (!row?.created_at) return;
          try {
            const res = await fetch(`/api/messages/${conversationId}?limit=1&events_since=${encodeURIComponent(row.created_at)}`);
            if (!res.ok) return;
            const d = await res.json();
            addNotices(d.events as ChatNotice[]);
            if (d.conversation) onConversationRef.current?.(d.conversation as Conversation);
          } catch {
            // The notice is drawn the next time the chat is opened.
          }
        }
      )
      .subscribe();
    return () => {
      channel.unsubscribe();
    };
  }, [conversationId, topic, addNotices]);

  return { notices: held.id === conversationId ? held.notices : [], addNotices };
}
