'use client';

import { noticeText } from '@/lib/messages/notices';
import type { ChatNotice } from './useChatNotices';

/**
 * A notice in a chat: one quiet, centred line between the messages ("Sam
 * added Alex"). Not a bubble — it has no sender, no time, no actions.
 */
export default function ChatNoticeLine({ notice, viewerId }: { notice: ChatNotice; viewerId: string }) {
  const text = noticeText(notice, viewerId);
  if (!text) return null;
  return (
    <p className="mx-auto my-2 max-w-[85%] break-words text-center text-xs text-muted" data-chat-notice={notice.kind}>
      {text}
    </p>
  );
}
