'use client';

import { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import dynamic from 'next/dynamic';
import LazyImage from '@/components/LazyImage';
import GifPickerModal from '@/components/GifPickerModal';
import MessageBubble from '@/components/messages/MessageBubble';
import MessageInput from '@/components/messages/MessageInput';
import CoChatBanner from '@/components/messages/CoChatBanner';
import { COCHAT_PLACEHOLDER, bubbleRole, sendRefusal } from '@/lib/family/cochat';
import TypingIndicator from '@/components/messages/TypingIndicator';
import { useMiniThread } from './useMiniThread';
import { conversationIdentity, isConversationPartnerOnline } from './conversation-identity';
import { loadDraft, saveDraft } from './drafts';
import type { Conversation } from '@/types/messages';
import { DOCK_SURFACE_HEIGHT } from './dock-state';
import FaIcon from '@/components/FaIcon';
import { faMinus } from '@/lib/icons/fa/minus';
import { faUpRightAndDownLeftFromCenter } from '@/lib/icons/fa/up-right-and-down-left-from-center';
import { faXmark } from '@/lib/icons/fa/xmark';
import { faShieldHalved } from '@/lib/icons/fa/shield-halved';
import { useShowGuardian } from '@/components/messages/useShowGuardian';
import GroupFaces from '@/components/messages/GroupFaces';
import ChatNoticeLine from '@/components/messages/ChatNoticeLine';
import { chatTimeline } from '@/lib/messages/notices';

// The post window a shared post opens (the same one the feed and the full chat
// open). Loaded only when a shared post is tapped: the dock is on every page.
const PostDetailModal = dynamic(() => import('@/components/PostDetailModal'), { ssr: false });

// A fully working conversation in miniature: the same MessageBubble /
// MessageInput / TypingIndicator the full page uses, the same endpoints,
// smaller chrome. "Open full view" jumps to /messages?c=<id> — one system,
// two doors. Note: the rounded shell deliberately avoids overflow-hidden
// so the emoji/reaction popovers can escape the window bounds.

export default function MiniChatWindow({
  conversation,
  currentUserId,
  minimized,
  onlineIds,
  onMinimize,
  onClose,
  onOpenFull,
}: {
  conversation: Conversation;
  currentUserId: string;
  minimized: boolean;
  onlineIds: Set<string>;
  onMinimize: () => void;
  onClose: () => void;
  onOpenFull: () => void;
}) {
  const draftTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // A managed athlete's lever, in the dock too (the full chat has it in its header).
  const showGuardian = useShowGuardian(conversation.id);
  const initialDraft = useMemo(() => loadDraft(conversation.id), [conversation.id]);
  // A shared post, tapped (Tom, Dec 19 2026): it opens in the post window, as it does from the feed and the
  // full chat. In the dock a tap used to do nothing, so the small card was all there was to see.
  const [viewingPostId, setViewingPostId] = useState<string | null>(null);

  const identity = conversationIdentity(conversation, currentUserId);
  // Active members' profiles — @mention source + render resolve set.
  const activeParticipantProfiles = useMemo(
    () => (conversation.participants ?? []).filter(p => !p.left_at).map(p => p.profile),
    [conversation]
  );
  const thread = useMiniThread(conversation.id, currentUserId, minimized, activeParticipantProfiles);
  const { title, avatarUrl, initials, isGroup } = identity;
  const online = isConversationPartnerOnline(identity, onlineIds);

  const handleTextChange = (text: string) => {
    if (draftTimerRef.current) clearTimeout(draftTimerRef.current);
    if (text === '') {
      // Write-through on empty so send reliably clears the draft.
      saveDraft(conversation.id, '');
      return;
    }
    draftTimerRef.current = setTimeout(() => saveDraft(conversation.id, text), 400);
  };

  return (
    <div
      data-testid="mini-chat-window"
      className="w-80 bg-surface-raised rounded-t-lg shadow-2xl border border-border border-b-0 flex flex-col"
      /* Shared with the expanded panel so the two line up — see
         DOCK_SURFACE_HEIGHT for why 30rem specifically. */
      style={{ height: DOCK_SURFACE_HEIGHT }}
    >
      {/* Header */}
      {/* bg-brand-chrome, not bg-brand: own message bubbles ARE bg-brand, so a
          brand-coloured bar let a bubble scrolled to the top merge into it.
          The metal underline gives the seam a hard edge either way. */}
      <div className="relative ea-metal-underline flex items-center gap-2 px-3 py-2 bg-brand-chrome text-white rounded-t-lg shrink-0">
        <span className="relative shrink-0">
          <span className="block w-7 h-7 rounded-full overflow-hidden bg-violet-400">
            {avatarUrl ? (
              <LazyImage src={avatarUrl} alt={title} className="w-full h-full object-cover" />
            ) : (
              <GroupFaces
                conversation={conversation}
                viewerId={currentUserId}
                className="w-full h-full text-[10px]"
                fallback={
                  <span className="w-full h-full flex items-center justify-center text-[10px] font-semibold text-white">
                    {initials}
                  </span>
                }
              />
            )}
          </span>
          {online && (
            <span className="absolute bottom-0 right-0 w-2 h-2 bg-emerald-400 border border-brand rounded-full"></span>
          )}
        </span>
        <span className="flex-1 text-sm font-semibold truncate">{title}</span>
        {showGuardian.supervised && (
          <button
            type="button"
            onClick={showGuardian.open}
            aria-label="Show this to my guardian"
            title="Show this to my guardian"
            data-show-guardian="dock"
            className="w-6 h-6 rounded hover:bg-violet-500 flex items-center justify-center"
          >
            <FaIcon icon={faShieldHalved} className="text-[10px]" />
          </button>
        )}
        <button
          type="button"
          onClick={onOpenFull}
          aria-label="Open full view"
          title="Open full view"
          className="w-6 h-6 rounded hover:bg-violet-500 flex items-center justify-center"
        >
          <FaIcon icon={faUpRightAndDownLeftFromCenter} className="text-[10px]" />
        </button>
        <button
          type="button"
          onClick={onMinimize}
          aria-label="Minimize"
          title="Minimize"
          className="w-6 h-6 rounded hover:bg-violet-500 flex items-center justify-center"
        >
          <FaIcon icon={faMinus} className="text-[10px]" />
        </button>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close chat"
          title="Close"
          className="w-6 h-6 rounded hover:bg-violet-500 flex items-center justify-center"
        >
          <FaIcon icon={faXmark} className="text-xs" />
        </button>
      </div>

      {showGuardian.confirm}
      <CoChatBanner conversation={conversation} currentUserId={currentUserId} compact />

      {/* Messages — newest-first + column-reverse = free stick-to-bottom. */}
      <div className="flex-1 overflow-y-auto flex flex-col-reverse px-2 py-2 gap-1 bg-surface-muted/50">
        {thread.loading ? (
          <div className="flex justify-center py-8">
            <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-brand"></div>
          </div>
        ) : thread.messages.length === 0 && thread.notices.length === 0 ? (
          <p className="text-xs text-faint text-center py-8">Say hi 👋</p>
        ) : (
          <>
            {/* Newest first (the column is reversed): the timeline, turned over. */}
            {chatTimeline(thread.messages, thread.notices).reverse().map(item => {
              if (item.kind === 'notice') {
                return <ChatNoticeLine key={`notice-${item.notice.id}`} notice={item.notice} viewerId={currentUserId} />;
              }
              const message = item.message;
              return (
              <MessageBubble
                key={message.id}
                message={message}
                isOwn={message.sender_id === currentUserId}
                showSender={isGroup && message.sender_id !== currentUserId}
                onDelete={thread.handleDelete}
                onToggleReaction={thread.handleToggleReaction}
                onGifReact={thread.setGifReactingMessageId}
                onReply={thread.handleReply}
                onMessageEdited={thread.handleMessageEdited}
                onRetry={thread.handleRetry}
                onDropPending={thread.handleDropPending}
                onViewPost={setViewingPostId}
                participants={activeParticipantProfiles}
                roleLabel={bubbleRole((conversation.participants ?? []).find(p => p.profile_id === message.sender_id))}
              />
              );
            })}
            {thread.hasMore && (
              <button
                type="button"
                onClick={thread.loadOlder}
                disabled={thread.loadingMore}
                className="text-xs text-brand-fg hover:underline py-1.5 disabled:opacity-50"
              >
                {thread.loadingMore ? 'Loading…' : 'Load earlier messages'}
              </button>
            )}
          </>
        )}
      </div>

      <TypingIndicator conversationId={conversation.id} currentUserId={currentUserId} />

      <div className="shrink-0 border-t border-border-subtle">
        <MessageInput
          conversationId={conversation.id}
          currentUserId={currentUserId}
          onSend={thread.handleSend}
          onSendFailed={thread.handleSendFailed}
          replyingTo={thread.replyingTo}
          onCancelReply={thread.handleCancelReply}
          initialText={initialDraft}
          onTextChange={handleTextChange}
          participants={activeParticipantProfiles}
          disabled={!!sendRefusal(conversation)}
          placeholder={conversation.cochat_for ? COCHAT_PLACEHOLDER : undefined}
        />
      </div>

      {/* On the page itself, not inside the dock's corner: the window covers the screen, as it does from the feed. */}
      {viewingPostId && typeof document !== 'undefined' && createPortal(
        <PostDetailModal
          key={viewingPostId}
          postId={viewingPostId}
          isOpen
          onClose={() => setViewingPostId(null)}
          currentUserId={currentUserId}
        />,
        document.body,
      )}

      {thread.gifReactingMessageId && (
        <GifPickerModal
          title="React with a GIF"
          onGifSelect={thread.handleGifReactSelect}
          onClose={() => thread.setGifReactingMessageId(null)}
        />
      )}
    </div>
  );
}
