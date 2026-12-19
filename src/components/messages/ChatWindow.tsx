'use client';

import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { useMessages } from '@/lib/messages';
import { formatDisplayName, getInitials } from '@/lib/formatters';
import LazyImage from '@/components/LazyImage';
import MessageBubble from './MessageBubble';
import MessageInput from './MessageInput';
import { useThreadScroll } from './useThreadScroll';
import TypingIndicator from './TypingIndicator';
import GroupSettingsModal from './GroupSettingsModal';
import CoChatBanner from './CoChatBanner';
import GroupFaces from './GroupFaces';
import ChatNoticeLine from './ChatNoticeLine';
import { useChatNotices } from './useChatNotices';
import { chatTimeline } from '@/lib/messages/notices';
import { COCHAT_PLACEHOLDER, bubbleRole, coChatHeader, sendRefusal } from '@/lib/family/cochat';
import PostDetailModal from '@/components/PostDetailModal';
import GifPickerModal from '@/components/GifPickerModal';
import { loadDraft, saveDraft } from '@/components/chat-dock/drafts';
import type { Message, Conversation, AggregatedReaction } from '@/types/messages';
import { requestDockConversation } from '@/lib/chat-dock-open';
import { useToast } from '@/components/Toast';
import { EVENT_READ_LIMIT, dropPending, markFailed, markSending, mergeMessage, messageFromEvent } from '@/lib/messages/pending';
import { postPendingMessage } from '@/lib/messages/send-client';
import ConfirmModal from '@/components/ConfirmModal';
import ReportSheet from '@/components/tickets/ReportSheet';
import FaIcon from '@/components/FaIcon';
import { faArrowDown } from '@/lib/icons/fa/arrow-down';
import { faArrowLeft } from '@/lib/icons/fa/arrow-left';
import { faBan } from '@/lib/icons/fa/ban';
import { faBell } from '@/lib/icons/fa/bell';
import { faBellSlash } from '@/lib/icons/fa/bell-slash';
import { faCircleExclamation } from '@/lib/icons/fa/circle-exclamation';
import { faDownLeftAndUpRightToCenter } from '@/lib/icons/fa/down-left-and-up-right-to-center';
import { faEllipsisVertical } from '@/lib/icons/fa/ellipsis-vertical';
import { faFlag } from '@/lib/icons/fa/flag';
import { faGear } from '@/lib/icons/fa/gear';
import { faMessage } from '@/lib/icons/fa/message';
import { faRightFromBracket } from '@/lib/icons/fa/right-from-bracket';
import { faShieldHalved } from '@/lib/icons/fa/shield-halved';
import { faSpinner } from '@/lib/icons/fa/spinner';
import { faUser } from '@/lib/icons/fa/user';
import { faUserClock } from '@/lib/icons/fa/user-clock';
import { faUsers } from '@/lib/icons/fa/users';

interface Props {
  conversationId: string;
  onBack?: () => void;
  /** The profile's Message door (Oct 14 2026): focus the composer once the thread has loaded. */
  autoFocusComposer?: boolean;
  /** The phone shell's keyboard state (useThreadViewport): opening it scrolls to the latest message. */
  keyboardOpen?: boolean;
}

export default function ChatWindow({ conversationId, onBack, autoFocusComposer = false, keyboardOpen = false }: Props) {
  const { user, profile } = useAuth();
  const router = useRouter();
  const { markConversationRead, addOptimisticMessage, removeConversation } = useMessages();

  const [conversation, setConversation] = useState<Conversation | null>(null);
  // Active members' profiles — the @mention source for the composer and the
  // resolve set for rendering mention links in bubbles.
  const activeParticipantProfiles = useMemo(
    () => (conversation?.participants ?? []).filter(p => !p.left_at).map(p => p.profile),
    [conversation]
  );
  // The live handler reads the members without re-subscribing when they change.
  const membersRef = useRef(activeParticipantProfiles);
  useEffect(() => {
    membersRef.current = activeParticipantProfiles;
  }, [activeParticipantProfiles]);
  // Draft persistence (dummy-proofing round) — same store as the dock.
  const initialDraft = useMemo(() => loadDraft(conversationId), [conversationId]);
  const draftTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handleDraftChange = (text: string) => {
    if (draftTimerRef.current) clearTimeout(draftTimerRef.current);
    if (text.trim() === '') {
      saveDraft(conversationId, '');
      return;
    }
    draftTimerRef.current = setTimeout(() => saveDraft(conversationId, text), 400);
  };
  const [messages, setMessages] = useState<Message[]>([]); // newest first
  const [hasMore, setHasMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const [showGroupSettings, setShowGroupSettings] = useState(false);
  const [viewingPostId, setViewingPostId] = useState<string | null>(null);
  const [gifReactingMessageId, setGifReactingMessageId] = useState<string | null>(null);
  const [replyingTo, setReplyingTo] = useState<Message | null>(null);
  const replyingToRef = useRef<Message | null>(null);
  const [error, setError] = useState('');

  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const messageRefsMap = useRef<Map<string, HTMLDivElement>>(new Map());
  const listRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);

  const currentUserId = user?.id ?? '';

  // The list is a plain column (newest at the DOM end); `messages` stays
  // newest-first in state (the realtime merge, the older-page append and the
  // send prepend are untouched). useThreadScroll is the one writer of its
  // scrollTop (Oct 14 2026 — column-reverse scrolled badly on WebKit and had
  // no rules: no landing at the latest, no keeping your place, no pill).
  const ordered = useMemo(() => messages.slice().reverse(), [messages]);
  // The notices (349) sit among the messages by time. A live notice brings
  // the conversation as it now is: its name, its picture, the people in it.
  const { notices, addNotices } = useChatNotices(conversationId, 'chatnotices', fresh => {
    setConversation(prev => (prev && prev.id === fresh.id ? { ...prev, name: fresh.name, avatar_url: fresh.avatar_url, participants: fresh.participants } : prev));
  });
  // `previous` is the message before this one (notices apart): the sender label's rule.
  const timeline = useMemo(() => {
    const index = new Map(ordered.map((m, i) => [m.id, i]));
    return chatTimeline(ordered, notices).map(item =>
      item.kind === 'notice' ? item : { ...item, previous: ordered[(index.get(item.message.id) ?? 0) - 1] as Message | undefined }
    );
  }, [ordered, notices]);
  const newest = messages[0] ?? null;
  const oldest = messages.length > 0 ? messages[messages.length - 1] : null;
  const scroll = useThreadScroll({
    listRef,
    contentRef,
    newestId: newest?.id ?? null,
    oldestId: oldest?.id ?? null,
    count: messages.length,
    newestIsOwn: !!newest && newest.sender_id === currentUserId,
    loading,
    keyboardOpen,
  });

  // Load initial conversation + messages
  useEffect(() => {
    if (!conversationId) return;

    let cancelled = false;

    async function load() {
      setLoading(true);
      setError('');
      try {
        const res = await fetch(`/api/messages/${conversationId}`);
        if (!res.ok) {
          const d = await res.json();
          throw new Error(d.error || 'Failed to load conversation');
        }
        const d = await res.json();
        if (cancelled) return;
        setConversation(d.conversation);
        setMessages(d.messages || []);
        addNotices(d.events);
        setHasMore(d.has_more ?? false);
        setNextCursor(d.next_cursor ?? null);

        // Mark as read
        markConversationRead(conversationId);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Failed to load');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    load();
    return () => { cancelled = true; };
  }, [conversationId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Realtime subscription for this conversation
  useEffect(() => {
    if (!conversationId || !user) return;

    const channel = supabase
      .channel(`chat:${conversationId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'messages',
          filter: `conversation_id=eq.${conversationId}`,
        },
        async (payload: { new: unknown }) => {
          const newMsg = payload.new as Message;

          // A plain text message is drawn from the event and the members this
          // chat holds — no read (Dec 18 2026: every message cost each open
          // chat a refetch of the thread, about a second on staging). Only a
          // message that needs more asks the server (`messageFromEvent` says
          // which): media, a shared post or profile, a reply, a GIF reaction.
          const local = messageFromEvent(newMsg, membersRef.current) as Message | null;
          if (local) {
            setMessages(prev => mergeMessage(prev, local));
            if (local.sender_id !== currentUserId) markConversationRead(conversationId);
            return;
          }
          const res = await fetch(`/api/messages/${conversationId}?limit=${EVENT_READ_LIMIT}`);
          if (res.ok) {
            const d = await res.json();
            const full = (d.messages as Message[]).find(m => m.id === newMsg.id);
            const msg = full ?? newMsg;
            // `mergeMessage` re-sorts: two quick events resolve their reads in any order.
            setMessages(prev => mergeMessage(prev, msg));
            if (msg.sender_id !== currentUserId) {
              markConversationRead(conversationId);
            }
          } else {
            setMessages(prev => mergeMessage(prev, newMsg));
          }
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'messages',
          filter: `conversation_id=eq.${conversationId}`,
        },
        (payload: { new: unknown }) => {
          const updated = payload.new as Message;
          setMessages(prev => prev.map(m => m.id === updated.id ? { ...m, ...updated } : m));
        }
      )
      // Listen for reaction_update broadcasts (emoji reactions from other users).
      // GIF reactions are now standalone messages, so a single top-level
      // search is sufficient.
      .on('broadcast', { event: 'reaction_update' }, (payload: { payload: { message_id: string; reactions: AggregatedReaction[] } }) => {
        const { message_id, reactions } = payload.payload;
        // The broadcast's `reacted` flags were computed for the SENDER —
        // recompute them for this viewer from the reactors list (falling back
        // to the prior local flag if reactors weren't included).
        setMessages(prev => prev.map(m => {
          if (m.id !== message_id) return m;
          const localized = reactions.map(r => ({
            ...r,
            reacted: r.reactors
              ? r.reactors.some(p => p.id === currentUserId)
              : (m.reactions?.find(pr => pr.emoji === r.emoji)?.reacted ?? false),
          }));
          return { ...m, reactions: localized };
        }));
      })
      .subscribe();

    channelRef.current = channel;
    return () => {
      channel.unsubscribe();
      channelRef.current = null;
    };
  }, [conversationId, user, currentUserId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Defined above the infinite-scroll effect that calls it: react-hooks/
  // immutability requires declaration before access in source order.
  // Relocating a useCallback is safe — React requires a consistent hook
  // order across renders, not a particular one, and this stays unconditional.
  const { beforePrepend } = scroll;
  const loadOlderMessages = useCallback(async () => {
    if (!nextCursor || loadingMore) return;
    beforePrepend();
    setLoadingMore(true);
    try {
      const res = await fetch(`/api/messages/${conversationId}?cursor=${encodeURIComponent(nextCursor)}`);
      if (res.ok) {
        const d = await res.json();
        setMessages(prev => [...prev, ...(d.messages || [])]);
        addNotices(d.events);
        setHasMore(d.has_more ?? false);
        setNextCursor(d.next_cursor ?? null);
      } else {
        console.error('Failed to load older messages — status:', res.status);
      }
    } catch (e) {
      console.error('Failed to load older messages:', e);
    } finally {
      setLoadingMore(false);
    }
  }, [conversationId, nextCursor, loadingMore, beforePrepend, addNotices]);

  // Infinite scroll — load older messages when sentinel enters view
  useEffect(() => {
    if (!hasMore || loadingMore) return;
    const sentinel = sentinelRef.current;
    if (!sentinel) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && hasMore && !loadingMore) {
          loadOlderMessages();
        }
      },
      { threshold: 0.1 }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMore, loadingMore, nextCursor]); // eslint-disable-line react-hooks/exhaustive-deps


  const handleSend = useCallback((message: Message) => {
    // Enrich with reply_to if this was a reply
    const replyTarget = replyingToRef.current;
    let enriched = message;
    if (message.parent_message_id && replyTarget && replyTarget.id === message.parent_message_id) {
      const senderName = replyTarget.sender
        ? (replyTarget.sender.full_name
          || [replyTarget.sender.first_name, replyTarget.sender.last_name].filter(Boolean).join(' ')
          || 'Unknown')
        : 'Unknown';
      enriched = {
        ...message,
        reply_to: {
          id: replyTarget.id,
          sender_id: replyTarget.sender_id,
          sender_name: senderName,
          type: replyTarget.type,
          content: replyTarget.content,
          media_url: replyTarget.media_url,
          deleted_at: replyTarget.deleted_at,
          shared_post: replyTarget.shared_post ?? null,
          shared_profile: replyTarget.shared_profile ?? null,
        },
      };
    }
    // One id is one message: the pending bubble, then the stored copy over it (src/lib/messages/pending.ts).
    setMessages(prev => mergeMessage(prev, enriched));
    addOptimisticMessage(conversationId, enriched);
  }, [conversationId, addOptimisticMessage]);

  /** A pending text message's send failed: its bubble stays, marked. */
  const handleSendFailed = useCallback((messageId: string) => {
    setMessages(prev => markFailed(prev, messageId));
  }, []);

  /** Retry on a failed bubble: the same message, the same id. */
  const handleRetry = useCallback(async (message: Message) => {
    setMessages(prev => markSending(prev, message.id));
    const result = await postPendingMessage(conversationId, message);
    setMessages(prev => (result.ok ? mergeMessage(prev, result.message) : markFailed(prev, message.id)));
  }, [conversationId]);

  /** Remove on a failed bubble: it was never stored. */
  const handleDropPending = useCallback((messageId: string) => {
    setMessages(prev => dropPending(prev, messageId));
  }, []);

  const handleDeleteMessage = useCallback(async (messageId: string) => {
    try {
      const res = await fetch(`/api/messages/${conversationId}/messages/${messageId}`, { method: 'DELETE' });
      if (res.ok) {
        setMessages(prev => prev.map(m =>
          m.id === messageId ? { ...m, deleted_at: new Date().toISOString() } : m
        ));
      } else {
        console.error('Failed to delete message — status:', res.status);
      }
    } catch (e) {
      console.error('Failed to delete message:', e);
    }
  }, [conversationId]);

  // Helper: update reactions on a message. GIF reactions are now standalone
  // messages, so a single top-level search is sufficient.
  const updateMessageReactions = useCallback(
    (messageId: string, updater: (reactions: AggregatedReaction[]) => AggregatedReaction[]) => {
      setMessages(prev => prev.map(m =>
        m.id === messageId
          ? { ...m, reactions: updater([...(m.reactions || [])]) }
          : m
      ));
    },
    []
  );

  // Helper: set reactions to an exact value (for authoritative server updates)
  const setMessageReactions = useCallback(
    (messageId: string, reactions: AggregatedReaction[]) => {
      setMessages(prev => prev.map(m =>
        m.id === messageId ? { ...m, reactions } : m
      ));
    },
    []
  );

  // Toggle emoji reaction on a message (works for any message in the stream,
  // including standalone GIF reactions).
  const handleToggleReaction = useCallback(async (messageId: string, emoji: string) => {
    // Snapshot current reactions BEFORE the optimistic mutation so we can revert on failure.
    let priorReactions: AggregatedReaction[] = [];

    // Optimistic update
    updateMessageReactions(messageId, (reactions) => {
      priorReactions = [...reactions]; // shallow copy is sufficient — items below are replaced, not mutated
      const idx = reactions.findIndex(r => r.emoji === emoji);
      if (idx >= 0) {
        const r = reactions[idx];
        if (r.reacted) {
          if (r.count <= 1) {
            reactions.splice(idx, 1);
          } else {
            reactions[idx] = { ...r, count: r.count - 1, reacted: false };
          }
        } else {
          reactions[idx] = { ...r, count: r.count + 1, reacted: true };
        }
      } else {
        reactions.push({ emoji, count: 1, reacted: true });
      }
      return reactions;
    });

    try {
      const res = await fetch(
        `/api/messages/${conversationId}/messages/${messageId}/reactions`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ emoji }),
        }
      );

      if (res.ok) {
        const data = await res.json();
        // Update with authoritative server state
        setMessageReactions(messageId, data.reactions);

        // Broadcast to other users
        channelRef.current?.send({
          type: 'broadcast',
          event: 'reaction_update',
          payload: { message_id: messageId, reactions: data.reactions },
        });
      } else {
        // Server rejected the toggle — restore the prior reactions so UI matches server state.
        setMessageReactions(messageId, priorReactions);
        console.error('Failed to toggle reaction — status:', res.status);
      }
    } catch (e) {
      // Network failure — restore the prior reactions so UI matches server state.
      setMessageReactions(messageId, priorReactions);
      console.error('Failed to toggle reaction:', e);
    }
  }, [conversationId, setMessageReactions, updateMessageReactions]);

  // Reply to a message
  const handleReply = useCallback((message: Message) => {
    setReplyingTo(message);
    replyingToRef.current = message;
    // Scroll the target into view so user sees what they're replying to —
    // within the LIST, never the window (the phone shell must not move).
    const el = messageRefsMap.current.get(message.id);
    const l = listRef.current;
    if (el && l) l.scrollTo({ top: el.offsetTop - l.clientHeight / 2 + el.offsetHeight / 2, behavior: 'smooth' });
  }, []);

  const handleCancelReply = useCallback(() => {
    setReplyingTo(null);
    replyingToRef.current = null;
  }, []);

  // Apply an authoritative edit to a message in local state.
  const handleMessageEdited = useCallback(
    (messageId: string, content: string, edited_at: string) => {
      setMessages(prev => prev.map(m =>
        m.id === messageId ? { ...m, content, edited_at } : m
      ));
    },
    []
  );

  // Scroll to a specific message (when tapping a quoted reply)
  const handleScrollToMessage = useCallback((messageId: string) => {
    const el = messageRefsMap.current.get(messageId);
    const l = listRef.current;
    if (el && l) {
      l.scrollTo({ top: el.offsetTop - l.clientHeight / 2 + el.offsetHeight / 2, behavior: 'smooth' });
      // Brief highlight
      el.classList.add('ring-2', 'ring-violet-400', 'ring-offset-1', 'rounded-xl');
      setTimeout(() => {
        el.classList.remove('ring-2', 'ring-violet-400', 'ring-offset-1', 'rounded-xl');
      }, 1500);
    }
  }, []);

  // Initiate a GIF reaction on a message
  const handleGifReact = useCallback((parentMessageId: string) => {
    setGifReactingMessageId(parentMessageId);
  }, []);

  // Send the GIF reaction message
  const handleGifReactSelect = useCallback(async (gifUrl: string) => {
    if (!gifReactingMessageId) return;
    const parentId = gifReactingMessageId;
    setGifReactingMessageId(null);

    try {
      const res = await fetch(`/api/messages/${conversationId}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'gif_reaction',
          media_url: gifUrl,
          media_type: 'image',
          parent_message_id: parentId,
        }),
      });

      if (res.ok) {
        const data = await res.json();
        const gifMsg = data.message as Message;
        // GIF reaction is a standalone reply now — prepend to the main
        // messages list (newest-first ordering). The POST response does
        // not include reply_to, so we synthesize it from the parent
        // message already in local state (same shape as handleSend does
        // for text replies). Dedupe in case the realtime INSERT got
        // there first.
        setMessages(prev => {
          if (prev.some(m => m.id === gifMsg.id)) return prev;
          const parentMsg = prev.find(m => m.id === parentId);
          let enriched = gifMsg;
          if (parentMsg) {
            const senderName = parentMsg.sender
              ? (parentMsg.sender.full_name
                || [parentMsg.sender.first_name, parentMsg.sender.last_name].filter(Boolean).join(' ')
                || 'Unknown')
              : 'Unknown';
            enriched = {
              ...gifMsg,
              reply_to: {
                id: parentMsg.id,
                sender_id: parentMsg.sender_id,
                sender_name: senderName,
                type: parentMsg.type,
                content: parentMsg.content,
                media_url: parentMsg.media_url,
                deleted_at: parentMsg.deleted_at,
                shared_post: parentMsg.shared_post ?? null,
                shared_profile: parentMsg.shared_profile ?? null,
              },
            };
          }
          return [enriched, ...prev];
        });
      } else {
        console.error('Failed to send GIF reaction — status:', res.status);
      }
    } catch (e) {
      console.error('Failed to send GIF reaction:', e);
    }
  }, [conversationId, gifReactingMessageId]);

  const handleMuteToggle = useCallback(async () => {
    if (!conversation) return;
    const isMuted = conversation.my_participant?.is_muted;
    try {
      const res = await fetch(`/api/messages/${conversationId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_muted: !isMuted }),
      });
      if (res.ok) {
        setConversation(prev => prev ? {
          ...prev,
          my_participant: { ...prev.my_participant, is_muted: !isMuted },
        } : prev);
      } else {
        console.error('Failed to toggle mute — status:', res.status);
      }
    } catch (e) {
      console.error('Failed to toggle mute:', e);
    }
    setShowMenu(false);
  }, [conversation, conversationId]);

  // C3 (Sep 2026): leave/block ride ConfirmModal like every other
  // destructive action here (portaled — the messages stacking rule); the
  // legacy native confirm()s are gone.
  const [confirmAction, setConfirmAction] = useState<'leave' | 'block' | null>(null);

  const handleLeave = useCallback(async () => {
    setConfirmAction(null);
    setShowMenu(false);
    try {
      const res = await fetch(`/api/messages/${conversationId}/participants/${currentUserId}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        removeConversation(conversationId);
        router.push('/messages');
      } else {
        console.error('Failed to leave conversation — status:', res.status);
      }
    } catch (e) {
      console.error('Failed to leave conversation:', e);
    }
  }, [conversationId, currentUserId, removeConversation, router]);

  const handleBlock = useCallback(async () => {
    if (!conversation || conversation.type !== 'direct') return;
    const other = conversation.participants.find(p => p.profile_id !== currentUserId);
    if (!other) return;
    setConfirmAction(null);
    setShowMenu(false);
    try {
      const res = await fetch('/api/messages/block', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ blockedId: other.profile_id }),
      });
      if (res.ok) {
        removeConversation(conversationId);
        router.push('/messages');
      } else {
        console.error('Failed to block user — status:', res.status);
      }
    } catch (e) {
      console.error('Failed to block user:', e);
    }
  }, [conversation, currentUserId, conversationId, removeConversation, router]);

  // Minimize to the chat dock: hand the conversation to the always-mounted
  // ChatDock (synchronous — state commits and persists first), then leave
  // the dock-suppressed /messages route so the window is immediately
  // visible. Known gap: at ≥1024px wide but <600px tall the button shows
  // (lg: is width-only) while the dock's viewport gate holds it back — the
  // window still persists and appears once the viewport qualifies.
  const handleMinimizeToDock = useCallback(() => {
    requestDockConversation(conversationId);
    router.push('/feed');
  }, [conversationId, router]);

  // Conversation header helpers
  // Co-chat (326): the adult's name and who is with them; null for any other chat.
  const coChat = conversation ? coChatHeader(conversation, conversation.participants, currentUserId) : null;
  const getHeaderName = () => {
    if (!conversation) return '';
    if (coChat) return coChat.title;
    if (conversation.type === 'group') return conversation.name || 'Group Chat';
    const other = conversation.participants.find(p => p.profile_id !== currentUserId);
    if (!other?.profile) return 'Unknown';
    return formatDisplayName(other.profile.first_name, null, other.profile.last_name, other.profile.full_name);
  };

  const getHeaderAvatar = () => {
    if (!conversation) return null;
    if (conversation.type === 'group') return conversation.avatar_url;
    const other = conversation.participants.find(p => p.profile_id !== currentUserId);
    return other?.profile?.avatar_url ?? null;
  };

  const getHeaderAvatarName = () => {
    if (!conversation) return '';
    if (coChat) return coChat.title;
    if (conversation.type === 'group') return conversation.name || 'Group';
    const other = conversation.participants.find(p => p.profile_id !== currentUserId);
    if (!other?.profile) return 'Unknown';
    return formatDisplayName(other.profile.first_name, null, other.profile.last_name, other.profile.full_name);
  };

  const isAdmin = conversation?.my_participant?.role === 'admin';
  const isMuted = conversation?.my_participant?.is_muted ?? false;
  const [reportThreadOpen, setReportThreadOpen] = useState(false);
  const isDM = conversation?.type === 'direct';
  const otherParticipant = isDM
    ? conversation?.participants.find(p => p.profile_id !== currentUserId)
    : null;
  // First-contact hold (131): the counterpart's row is held → their guardian
  // hasn't approved this conversation yet. Sender may keep writing.
  const otherHeld = Boolean(otherParticipant?.held_at);

  // "Show this to my guardian" (Wave 3): the child's escalation lever —
  // sends a conversation REF to the guardians, never content. Render only
  // for supervised viewers; the server 403 is the backstop.
  const viewerSupervised = profile?.supervision_state === 'supervised';
  const [showEscalateConfirm, setShowEscalateConfirm] = useState(false);
  const [escalating, setEscalating] = useState(false);
  const { showError, showNotice } = useToast();
  const handleEscalate = async () => {
    if (escalating) return;
    setEscalating(true);
    try {
      const res = await fetch(`/api/messages/${conversationId}/escalate`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not notify your guardian');
      setShowEscalateConfirm(false);
      showNotice('Your guardian was notified', 'Nothing from this chat was shared.');
    } catch (e) {
      showError('Could not notify your guardian', e instanceof Error ? e.message : undefined);
    } finally {
      setEscalating(false);
    }
  };

  // Determine if sender name should be shown for each message
  // Show sender name in group chats for consecutive messages from different senders
  const shouldShowSender = (msg: Message, prevMsg: Message | undefined): boolean => {
    if (!conversation || conversation.type !== 'group') return false;
    if (msg.sender_id === currentUserId) return false;
    // `prevMsg` is the OLDER message, rendered above.
    return !prevMsg || prevMsg.sender_id !== msg.sender_id;
  };

  if (loading) {
    return (
      <div className="flex flex-col h-full bg-surface items-center justify-center">
        <FaIcon icon={faSpinner} spin className="text-decor text-2xl" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex flex-col h-full bg-surface items-center justify-center px-4 text-center">
        <FaIcon icon={faCircleExclamation} className="text-red-400 text-3xl mb-3" />
        <p className="text-sm text-secondary mb-4">{error}</p>
        <button
          onClick={() => router.push('/messages')}
          className="inline-flex min-h-[44px] items-center px-3 text-brand-fg text-sm hover:underline active:underline"
        >
          Back to messages
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full bg-surface">
      {/* Header */}
      {/* No ea-metal-underline here: that class paints a white-alpha sheen
          designed to sit on the VIOLET dock header. This header is neutral
          (bg-surface), so the sheen was invisible in light and doubled the
          border in dark. border-b alone is the right edge for a neutral bar. */}
      <div className="flex items-center gap-3 px-4 py-3 border-b border-border shrink-0">
        {/* Back button (mobile) — 44px box, negative margins keep the icon's
            optical position against px-4 py-3 (was a ~26px target). */}
        {onBack && (
          <button
            onClick={onBack}
            className="shrink-0 flex min-w-[44px] min-h-[44px] -my-2 -ml-3 items-center justify-center text-tertiary hover:text-primary active:text-primary md:hidden"
            aria-label="Back"
          >
            <FaIcon icon={faArrowLeft} className="text-lg" />
          </button>
        )}

        {/* Avatar */}
        <div className="relative shrink-0">
          {getHeaderAvatar() ? (
            <LazyImage
              src={getHeaderAvatar()!}
              alt={getHeaderAvatarName()}
              className="w-10 h-10 rounded-full object-cover"
              width={40}
              height={40}
            />
          ) : conversation ? (
            <GroupFaces
              conversation={conversation}
              viewerId={currentUserId}
              className="w-10 h-10 text-sm"
              fallback={
                <div className="w-10 h-10 rounded-full bg-violet-500 flex items-center justify-center text-white font-semibold text-sm shrink-0">
                  {getInitials(getHeaderAvatarName())}
                </div>
              }
            />
          ) : (
            <div className="w-10 h-10 rounded-full bg-violet-500 flex items-center justify-center text-white font-semibold text-sm shrink-0">
              {getInitials(getHeaderAvatarName())}
            </div>
          )}
          {conversation?.type === 'group' && (
            <div className="absolute -bottom-0.5 -right-0.5 w-4 h-4 bg-gray-200 dark:bg-stone-800 rounded-full flex items-center justify-center">
              <FaIcon icon={faUsers} className="text-tertiary" style={{ fontSize: '7px' }} />
            </div>
          )}
        </div>

        {/* Name + subtitle */}
        <div className="flex-1 min-w-0">
          {/* min-h + -my grow the tap box without moving the header; the
              extension only overlaps the passive subtitle text below. */}
          <button
            onClick={() => {
              if (isDM && otherParticipant) {
                router.push(`/athlete/${otherParticipant.profile_id}`);
              }
            }}
            className={`flex min-h-[44px] -my-2 w-full items-center text-sm font-bold text-primary text-left ${isDM ? 'hover:underline active:underline' : ''}`}
          >
            <span className="truncate">{getHeaderName()}</span>
          </button>
          {coChat ? (
            <p className="text-xs text-faint truncate" data-cochat-subtitle="">{coChat.subtitle}</p>
          ) : conversation?.type === 'group' && (
            <p className="text-xs text-faint truncate">
              {conversation.participants.filter(p => !p.left_at).length} members
            </p>
          )}
          {isMuted && (
            <p className="text-xs text-faint flex items-center gap-1">
              <FaIcon icon={faBellSlash} style={{ fontSize: '9px' }} />
              Muted
            </p>
          )}
        </div>

        {/* A managed athlete's lever, in plain sight (SPEC screen 12, Dec 8
            2026): the same confirm the menu row opens. */}
        {viewerSupervised && (
          <button
            type="button"
            onClick={() => setShowEscalateConfirm(true)}
            aria-label="Show this to my guardian"
            title="Show this to my guardian"
            data-show-guardian=""
            className="ea-icon-btn flex shrink-0 min-w-[44px] min-h-[44px] -my-2 items-center justify-center text-brand-fg"
          >
            <FaIcon icon={faShieldHalved} />
          </button>
        )}

        {/* Minimize to dock — desktop-only (the dock is lg+) */}
        {(
          <button
            type="button"
            onClick={handleMinimizeToDock}
            aria-label="Minimize to chat dock"
            title="Minimize to dock"
            className="hidden lg:flex shrink-0 min-w-[44px] min-h-[44px] -my-2 text-faint hover:text-tertiary transition-colors items-center justify-center"
          >
            <FaIcon icon={faDownLeftAndUpRightToCenter} />
          </button>
        )}

        {/* Context menu */}
        <div className="relative shrink-0" ref={menuRef}>
          <button
            onClick={() => setShowMenu(prev => !prev)}
            className="flex min-w-[44px] min-h-[44px] -my-2 -mr-2 items-center justify-center text-faint hover:text-tertiary active:text-tertiary transition-colors"
            aria-label="Conversation options"
          >
            <FaIcon icon={faEllipsisVertical} />
          </button>

          {showMenu && (
            <>
              <div className="fixed inset-0 z-10" onClick={() => setShowMenu(false)} />
              <div className="absolute right-0 top-full mt-1 bg-surface-raised border border-border rounded-lg shadow-lg py-1 min-w-[180px] z-20">
                <button
                  onClick={handleMuteToggle}
                  className="w-full text-left px-4 py-2.5 text-sm text-secondary hover:bg-surface-muted flex items-center gap-3"
                >
                  <FaIcon icon={isMuted ? faBell : faBellSlash} className="w-4 text-center" />
                  {isMuted ? 'Unmute' : 'Mute'}
                </button>

                {isDM && otherParticipant && (
                  <button
                    onClick={() => {
                      router.push(`/athlete/${otherParticipant.profile_id}`);
                      setShowMenu(false);
                    }}
                    className="w-full text-left px-4 py-2.5 text-sm text-secondary hover:bg-surface-muted flex items-center gap-3"
                  >
                    <FaIcon icon={faUser} className="w-4 text-center" />
                    View Profile
                  </button>
                )}

                {!isDM && isAdmin && !conversation?.cochat_for && (
                  <button
                    onClick={() => { setShowGroupSettings(true); setShowMenu(false); }}
                    className="w-full text-left px-4 py-2.5 text-sm text-secondary hover:bg-surface-muted flex items-center gap-3"
                  >
                    <FaIcon icon={faGear} className="w-4 text-center" />
                    Group Settings
                  </button>
                )}

                <div className="border-t border-border-subtle my-1" />

                <button
                  onClick={() => setConfirmAction('leave')}
                  className="w-full text-left px-4 py-2.5 text-sm text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 flex items-center gap-3"
                >
                  <FaIcon icon={faRightFromBracket} className="w-4 text-center" />
                  Leave Conversation
                </button>

                {viewerSupervised && (
                  <button
                    onClick={() => { setShowMenu(false); setShowEscalateConfirm(true); }}
                    className="w-full text-left px-4 py-2.5 text-sm text-brand-fg-strong hover:bg-brand-soft flex items-center gap-3"
                  >
                    <FaIcon icon={faShieldHalved} className="w-4 text-center" />
                    Show this to my guardian
                  </button>
                )}

                {/* Spec 2: report the thread — the last 20 messages travel with the ticket. */}
                <button
                  onClick={() => { setShowMenu(false); setReportThreadOpen(true); }}
                  className="w-full text-left px-4 py-2.5 text-sm text-secondary hover:bg-surface-muted flex items-center gap-3"
                  data-thread-report=""
                >
                  <FaIcon icon={faFlag} className="w-4 text-center" />
                  Report conversation
                </button>
                {isDM && (
                  <button
                    onClick={() => setConfirmAction('block')}
                    className="w-full text-left px-4 py-2.5 text-sm text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 flex items-center gap-3"
                  >
                    <FaIcon icon={faBan} className="w-4 text-center" />
                    Block User
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* First-contact hold (131): the counterpart's guardian hasn't approved
          this conversation yet — say so honestly; composing stays open. */}
      {conversation && <CoChatBanner conversation={conversation} currentUserId={currentUserId} />}
      {otherHeld && (
        <div className="px-4 py-2 bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-900 text-xs font-medium text-amber-800 dark:text-amber-200 flex items-center gap-2">
          <FaIcon icon={faUserClock} />
          Waiting for their guardian to approve this conversation. You can keep
          writing — messages deliver once approved.
        </div>
      )}

      {/* Messages: a plain column, oldest at the top, newest at the bottom.
          `overflow-anchor: none` keeps useThreadScroll the one writer of
          scrollTop on a prepend (Chrome would anchor as well); overscroll
          containment stops the chain onto the page on a phone. */}
      <div className="relative flex-1 min-h-0">
        <div
          ref={listRef}
          data-thread-list=""
          onScroll={scroll.onScroll}
          className="relative h-full overflow-y-auto overscroll-contain [overflow-anchor:none] px-4 py-4"
        >
          {/* Sentinel at the top: loads older messages when it comes into view. */}
          {hasMore && (
            <div ref={sentinelRef} className="flex items-center justify-center py-4">
              {loadingMore ? (
                <FaIcon icon={faSpinner} spin className="text-decor" />
              ) : (
                <div className="h-4" />
              )}
            </div>
          )}

          <div ref={contentRef}>
            {timeline.map(item => {
              if (item.kind === 'notice') {
                return <ChatNoticeLine key={`notice-${item.notice.id}`} notice={item.notice} viewerId={currentUserId} />;
              }
              const msg = item.message;
              const previous = item.previous;
              return (
              <div
                key={msg.id}
                ref={(el) => {
                  if (el) messageRefsMap.current.set(msg.id, el);
                  else messageRefsMap.current.delete(msg.id);
                }}
                className={`transition-colors duration-300 rounded-xl ${
                  replyingTo?.id === msg.id ? 'bg-brand-soft ring-1 ring-violet-200' : ''
                }`}
              >
                <MessageBubble
                  message={msg}
                  isOwn={msg.sender_id === currentUserId}
                  showSender={shouldShowSender(msg, previous)}
                  onDelete={handleDeleteMessage}
                  onViewPost={setViewingPostId}
                  onToggleReaction={handleToggleReaction}
                  onGifReact={handleGifReact}
                  onReply={handleReply}
                  onScrollToMessage={handleScrollToMessage}
                  onMessageEdited={handleMessageEdited}
                  onRetry={handleRetry}
                  onDropPending={handleDropPending}
                  participants={activeParticipantProfiles}
                  roleLabel={bubbleRole(conversation?.participants.find(p => p.profile_id === msg.sender_id))}
                />
              </div>
              );
            })}
          </div>

          {/* Empty state */}
          {messages.length === 0 && notices.length === 0 && !loading && (
            <div className="flex flex-col items-center justify-center h-full text-center py-12">
              <div className="w-14 h-14 bg-surface-sunken rounded-full flex items-center justify-center mb-3">
                <FaIcon icon={faMessage} className="text-decor text-xl" />
              </div>
              <p className="text-sm font-semibold text-secondary mb-1">No messages yet</p>
              <p className="text-xs text-faint">Send the first message!</p>
            </div>
          )}
        </div>

        {/* A message arrived while you were reading history: a pill, not a yank. */}
        {scroll.unseenCount > 0 && (
          <button
            type="button"
            data-new-messages-pill=""
            onClick={() => scroll.scrollToBottom('smooth')}
            className="absolute bottom-3 left-1/2 -translate-x-1/2 z-10 min-h-[36px] px-3 rounded-full bg-brand text-white text-xs font-semibold shadow-lg inline-flex items-center gap-1.5"
          >
            {scroll.unseenCount === 1 ? 'New message' : `${scroll.unseenCount} new messages`}
            <FaIcon icon={faArrowDown} className="text-[10px]" />
          </button>
        )}
      </div>

      {/* Typing indicator */}
      <TypingIndicator conversationId={conversationId} currentUserId={currentUserId} />

      {/* Message input. Drafts ride the SAME store as the chat dock
          (chat-dock/drafts.ts — "persistence is the product"): a half-typed
          message survives navigation and refresh on this surface too, and
          the two surfaces share one draft per conversation. Keyed by
          conversation so switching threads re-seeds the right draft. */}
      <MessageInput
        key={conversationId}
        conversationId={conversationId}
        currentUserId={currentUserId}
        onSend={handleSend}
        onSendFailed={handleSendFailed}
        replyingTo={replyingTo}
        onCancelReply={handleCancelReply}
        initialText={initialDraft}
        onTextChange={handleDraftChange}
        participants={activeParticipantProfiles}
        autoFocus={autoFocusComposer}
        disabled={!!conversation && !!sendRefusal(conversation)}
        placeholder={conversation?.cochat_for ? COCHAT_PLACEHOLDER : undefined}
      />

      {/* Group Settings Modal */}
      {showGroupSettings && conversation && (
        <GroupSettingsModal
          conversation={conversation}
          currentUserId={currentUserId}
          onClose={() => setShowGroupSettings(false)}
          onUpdated={(updates) => {
            setConversation(prev => prev ? { ...prev, ...updates } : prev);
          }}
          onLeft={() => {
            setShowGroupSettings(false);
            removeConversation(conversationId);
            router.push('/messages');
          }}
        />
      )}

      {/* Post Detail Modal — opens when tapping a shared post */}
      <PostDetailModal
        postId={viewingPostId}
        isOpen={!!viewingPostId}
        onClose={() => setViewingPostId(null)}
        currentUserId={currentUserId}
      />

      {/* GIF Reaction Picker Modal */}
      {gifReactingMessageId && (
        <GifPickerModal
          title="React with a GIF"
          onGifSelect={handleGifReactSelect}
          onClose={() => setGifReactingMessageId(null)}
        />
      )}

      {/* Spec 2: the report sheet portals itself (z-[60]). */}
      {reportThreadOpen && (
        <ReportSheet
          target={{ type: 'conversation', id: conversationId, profileId: otherParticipant?.profile_id ?? null, noun: 'conversation' }}
          onClose={() => setReportThreadOpen(false)}
        />
      )}

      {/* Escalation confirm — portaled (messages surfaces are scroll/stacking
          traps; the MessageBubble delete-confirm precedent), ConfirmModal not
          the legacy native confirm(). */}
      {showEscalateConfirm &&
        createPortal(
          <ConfirmModal
            isOpen
            title="Show this to my guardian?"
            message="Your guardian gets a note that you want them to look at this conversation. They'll see who it's with — never what was said."
            confirmText={escalating ? 'Sending…' : 'Notify my guardian'}
            confirmButtonClass="bg-brand hover:bg-brand-hover"
            cancelText="Cancel"
            onConfirm={() => void handleEscalate()}
            onCancel={() => setShowEscalateConfirm(false)}
          />,
          document.body
        )}

      {/* Leave/block confirms — portaled like the escalation confirm. */}
      {confirmAction !== null &&
        createPortal(
          <ConfirmModal
            isOpen
            title={confirmAction === 'leave' ? 'Leave this conversation?' : 'Block this user?'}
            message={
              confirmAction === 'leave'
                ? 'You will stop receiving its messages. You can be re-added later.'
                : 'They will not be able to message you.'
            }
            confirmText={confirmAction === 'leave' ? 'Leave' : 'Block'}
            cancelText="Cancel"
            onConfirm={() => void (confirmAction === 'leave' ? handleLeave() : handleBlock())}
            onCancel={() => setConfirmAction(null)}
          />,
          document.body
        )}
    </div>
  );
}
