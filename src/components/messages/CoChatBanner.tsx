'use client';

import { coChatBanner } from '@/lib/family/cochat';
import type { Conversation } from '@/types/messages';

/** Co-chat (326): the line under a thread's header that says a parent is in
 *  the room, or that the chat waits for one. Renders nothing for an ordinary
 *  chat. One component for the full page and the dock. */
export default function CoChatBanner({ conversation, currentUserId, compact = false }: { conversation: Conversation; currentUserId: string; compact?: boolean }) {
  const banner = coChatBanner(conversation, (conversation.participants ?? []).filter(p => !p.left_at), currentUserId);
  if (!banner) return null;
  return (
    <p
      data-cochat-banner={banner.tone}
      className={`shrink-0 border-b border-border-subtle text-center font-semibold ${compact ? 'px-2 py-1 text-[11px]' : 'px-3 py-1.5 text-xs'} ${
        banner.tone === 'ok' ? 'bg-success-soft text-success-fg' : 'bg-warning-soft text-warning-fg'
      }`}
    >
      {banner.text}
    </p>
  );
}
