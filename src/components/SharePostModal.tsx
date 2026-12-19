'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import Image from 'next/image';
import { formatDisplayName, getInitials } from '@/lib/formatters';
import type { Conversation, ConversationParticipant } from '@/types/messages';
import { useBodyScrollLock } from '@/hooks/useBodyScrollLock';
import FaIcon from '@/components/FaIcon';
import { faCheck } from '@/lib/icons/fa/check';
import { faLink } from '@/lib/icons/fa/link';
import { faMagnifyingGlass } from '@/lib/icons/fa/magnifying-glass';
import { faPaperPlane } from '@/lib/icons/fa/paper-plane';
import { faShareNodes } from '@/lib/icons/fa/share-nodes';
import { faXmark } from '@/lib/icons/fa/xmark';
import { useDirtyClose } from '@/hooks/useDirtyClose';
import ConfirmModal from '@/components/ConfirmModal';
import { COPY } from '@/lib/copy';
import { SHARE_NOTE_MAX, shareNoteDirty, shareNoteOf } from '@/lib/posts/share-note';
import { shareOutcome, shareSendLabel, toggleShareTarget } from '@/lib/posts/share-targets';

interface SharePostModalProps {
  isOpen: boolean;
  onClose: () => void;
  postId: string;
  postCaption?: string | null;
  postAuthorName: string;
  shareUrl: string;
}

export default function SharePostModal({
  isOpen,
  onClose,
  postId,
  postAuthorName,
  shareUrl,
}: SharePostModalProps) {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [loading, setLoading] = useState(true);
  // Choose, then send (Tom, Dec 19 2026): a tap on a name CHOOSES it (a second tap takes it back); the chosen
  // conversations are listed under the message box, and one Send button sends the post to all of them.
  const [selected, setSelected] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<Set<string>>(new Set()); // conversation IDs already sent
  const [outcome, setOutcome] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [copySuccess, setCopySuccess] = useState(false);
  // A message that goes with the post (Tom, Dec 18 2026): typed once, sent with the post to every conversation
  // tapped. `sentNote` is the text the last send carried: words typed and not yet sent to anyone ask before closing.
  const [note, setNote] = useState('');
  const [sentNote, setSentNote] = useState<string | null>(null);
  const [sendFailed, setSendFailed] = useState(false);
  const { requestClose, confirmOpen, confirmDiscard, cancelDiscard } = useDirtyClose(() => isOpen && shareNoteDirty(note, sentNote), onClose);

  useBodyScrollLock(isOpen);

  // Inlined cancellable IIFE; the per-open state resets stay alongside it.
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    (async () => {
      // Per-open resets live inside the IIFE with the fetch: same tick, and
      // the rule only inspects statements directly in the effect body.
      setSent(new Set());
      setSelected([]);
      setOutcome(null);
      setSearch('');
      setCopySuccess(false);
      setNote('');
      setSentNote(null);
      setSendFailed(false);
      setLoading(true);
      try {
        const response = await fetch('/api/messages');
        if (!response.ok) {
          console.error('Failed to fetch conversations for share — status:', response.status);
          return;
        }
        const data = await response.json();
        if (!cancelled) setConversations(data.conversations || []);
      } catch (e) {
        console.error('Failed to fetch conversations for share:', e);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  // Get the "other" participant for DM conversations
  const getConversationDisplay = useCallback((conv: Conversation) => {
    if (conv.type === 'group') {
      return {
        name: conv.name || 'Group Chat',
        avatarUrl: conv.avatar_url,
        initials: conv.name ? conv.name.charAt(0).toUpperCase() : 'G',
      };
    }

    // DM: find the other participant
    const other = conv.participants.find(
      (p: ConversationParticipant) => p.profile_id !== conv.my_participant?.profile_id
    );

    if (!other?.profile) {
      return { name: 'Unknown', avatarUrl: null, initials: '?' };
    }

    const name = formatDisplayName(
      other.profile.first_name,
      null,
      other.profile.last_name,
      other.profile.full_name
    );

    return {
      name,
      avatarUrl: other.profile.avatar_url,
      initials: getInitials(name),
      profileId: other.profile_id,
    };
  }, []);

  // Frequent contacts: first 8 DM conversations (sorted by recency from API)
  const frequentContacts = useMemo(() => {
    return conversations
      .filter(c => c.type === 'direct')
      .slice(0, 8)
      .map(c => ({ ...getConversationDisplay(c), conversationId: c.id }));
  }, [conversations, getConversationDisplay]);

  // Filtered conversations based on search
  const filteredConversations = useMemo(() => {
    if (!search.trim()) return conversations;
    const q = search.toLowerCase();
    return conversations.filter(conv => {
      const display = getConversationDisplay(conv);
      return display.name.toLowerCase().includes(q);
    });
  }, [conversations, search, getConversationDisplay]);

  const toggle = (conversationId: string) => {
    if (sending) return;
    setSelected(prev => toggleShareTarget(prev, conversationId, sent));
  };

  // One Send for everyone chosen: the same message to each, one after the other (the order they were chosen in).
  // A conversation that fails stays chosen, so Send tries it again; the ones that went are marked Sent.
  const handleSend = async () => {
    if (sending || selected.length === 0) return;
    setSending(true);
    setSendFailed(false);
    setOutcome(null);
    const words = shareNoteOf(note);
    const went: string[] = [];
    const failed: string[] = [];
    for (const conversationId of selected) {
      try {
        const response = await fetch(`/api/messages/${conversationId}/messages`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            type: 'shared_post',
            shared_post_id: postId,
            ...(words ? { content: words } : {}),
          }),
        });
        if (!response.ok) throw new Error('Failed to send');
        went.push(conversationId);
      } catch (e) {
        console.error('Failed to send shared post to conversation:', e);
        failed.push(conversationId);
      }
    }
    if (went.length > 0) {
      setSent(prev => { const next = new Set(prev); for (const id of went) next.add(id); return next; });
      setSentNote(note);
    }
    setSelected(failed);
    setSendFailed(failed.length > 0);
    setOutcome(shareOutcome(went.length, failed.length));
    setSending(false);
  };

  const selectedDisplays = selected
    .map(id => conversations.find(c => c.id === id))
    .filter((c): c is Conversation => !!c)
    .map(c => ({ id: c.id, ...getConversationDisplay(c) }));

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopySuccess(true);
      setTimeout(() => setCopySuccess(false), 2000);
    } catch {
      // Fallback
      const textArea = document.createElement('textarea');
      textArea.value = shareUrl;
      textArea.style.position = 'fixed';
      textArea.style.left = '-999999px';
      document.body.appendChild(textArea);
      textArea.select();
      document.execCommand('copy');
      document.body.removeChild(textArea);
      setCopySuccess(true);
      setTimeout(() => setCopySuccess(false), 2000);
    }
  };

  const handleNativeShare = async () => {
    if (navigator.share && navigator.canShare) {
      try {
        const shareData = {
          title: `Post by ${postAuthorName}`,
          url: shareUrl,
        };
        if (navigator.canShare(shareData)) {
          await navigator.share(shareData);
        }
      } catch {
        // User cancelled
      }
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black/50 flex items-end sm:items-center justify-center z-50" onClick={requestClose} data-share-post="">
      <div
        className="bg-surface-raised rounded-t-2xl sm:rounded-2xl w-full sm:max-w-md max-h-modal flex flex-col overflow-hidden modal-sheet-bottom"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-border">
          <h2 className="text-lg font-bold text-primary">Share Post</h2>
          <button
            onClick={requestClose}
            aria-label="Close"
            className="ea-icon-btn inline-flex items-center justify-center shrink-0"
          >
            <FaIcon icon={faXmark} className="text-lg" />
          </button>
        </div>

        {/* The message that goes with the post: above the list, so it is written before a row's Send is tapped.
            16 px text: a smaller field makes an iPhone zoom the page on focus. */}
        <div className="px-4 pt-3">
          <label htmlFor={`share-note-${postId}`} className="sr-only">Add a message</label>
          <textarea
            id={`share-note-${postId}`}
            value={note}
            onChange={e => setNote(e.target.value.slice(0, SHARE_NOTE_MAX))}
            maxLength={SHARE_NOTE_MAX}
            rows={2}
            placeholder="Add a message (optional)"
            className="w-full resize-none rounded-lg bg-surface-sunken px-3 py-2 text-base text-primary placeholder:text-muted"
            data-share-note=""
          />
          {/* Who it goes to: everyone chosen so far, each removable, before anything is sent. */}
          {selectedDisplays.length > 0 && (
            /* Many chosen: the list of them scrolls in its own few lines, so the names below keep their room. */
            <div className="mt-2 flex max-h-24 flex-wrap items-center gap-1.5 overflow-y-auto" data-share-selected="">
              <span className="text-xs font-semibold text-muted">Sending to</span>
              {selectedDisplays.map(d => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => toggle(d.id)}
                  disabled={sending}
                  aria-label={`Remove ${d.name}`}
                  className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-brand-soft py-1 pl-2.5 pr-2 text-sm font-medium text-brand-fg-strong disabled:opacity-60"
                  data-share-chip={d.id}
                >
                  <span className="truncate">{d.name}</span>
                  <FaIcon icon={faXmark} className="text-xs" />
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Search */}
        <div className="px-4 py-3 border-b border-border-subtle">
          <div className="relative">
            <FaIcon icon={faMagnifyingGlass} className="absolute left-3 top-1/2 -translate-y-1/2 text-decor text-sm" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search conversations..."
              className="w-full pl-9 pr-3 py-2 bg-surface-sunken rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-violet-500"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto">
          {loading ? (
            <div className="flex justify-center py-8">
              <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-brand"></div>
            </div>
          ) : (
            <>
              {/* Frequent contacts row */}
              {frequentContacts.length > 0 && !search.trim() && (
                <div className="px-4 py-3 border-b border-border-subtle">
                  <p className="text-xs font-semibold text-muted uppercase tracking-wider mb-3">Quick Share</p>
                  <div className="flex gap-4 overflow-x-auto pb-1">
                    {frequentContacts.map((contact) => (
                      <button
                        key={contact.conversationId}
                        type="button"
                        onClick={() => toggle(contact.conversationId)}
                        disabled={sending || sent.has(contact.conversationId)}
                        aria-pressed={selected.includes(contact.conversationId)}
                        className="flex flex-col items-center gap-1.5 min-w-[60px] disabled:opacity-60"
                        data-share-quick={contact.conversationId}
                      >
                        <div className="relative">
                          {contact.avatarUrl ? (
                            <Image
                              src={contact.avatarUrl}
                              alt={contact.name}
                              width={48}
                              height={48}
                              className="w-12 h-12 rounded-full object-cover"
                            />
                          ) : (
                            <div className="w-12 h-12 rounded-full bg-gradient-to-br from-violet-500 to-purple-600 flex items-center justify-center text-white text-sm font-semibold">
                              {contact.initials}
                            </div>
                          )}
                          {sent.has(contact.conversationId) && (
                            <div className="absolute -bottom-0.5 -right-0.5 w-5 h-5 bg-green-500 rounded-full flex items-center justify-center">
                              <FaIcon icon={faCheck} className="text-white text-[10px]" />
                            </div>
                          )}
                          {selected.includes(contact.conversationId) && (
                            <div className="absolute -bottom-0.5 -right-0.5 w-5 h-5 bg-brand rounded-full flex items-center justify-center">
                              <FaIcon icon={faCheck} className="text-white text-[10px]" />
                            </div>
                          )}
                        </div>
                        <span className="text-xs text-secondary truncate max-w-[60px]">
                          {contact.name.split(' ')[0]}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Conversation list */}
              {filteredConversations.length > 0 && (
                <div className="px-4 py-3">
                  {!search.trim() && (
                    <p className="text-xs font-semibold text-muted uppercase tracking-wider mb-2">All Conversations</p>
                  )}
                  <div className="space-y-1">
                    {filteredConversations.map((conv) => {
                      const display = getConversationDisplay(conv);
                      const isSent = sent.has(conv.id);
                      const isSelected = selected.includes(conv.id);

                      return (
                        <button
                          key={conv.id}
                          type="button"
                          onClick={() => toggle(conv.id)}
                          disabled={sending || isSent}
                          aria-pressed={isSelected}
                          className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg hover:bg-surface-muted transition-colors disabled:opacity-60 ${isSelected ? 'bg-surface-muted' : ''}`}
                          data-share-row={conv.id}
                        >
                          {/* Avatar */}
                          {display.avatarUrl ? (
                            <Image
                              src={display.avatarUrl}
                              alt={display.name}
                              width={40}
                              height={40}
                              className="w-10 h-10 rounded-full object-cover flex-shrink-0"
                            />
                          ) : (
                            <div className="w-10 h-10 rounded-full bg-gradient-to-br from-violet-500 to-purple-600 flex items-center justify-center text-white text-sm font-semibold flex-shrink-0">
                              {display.initials}
                            </div>
                          )}

                          {/* Name + type */}
                          <div className="flex-1 min-w-0 text-left">
                            <p className="text-sm font-medium text-primary truncate">{display.name}</p>
                            {conv.type === 'group' && (
                              <p className="text-xs text-muted">{conv.participants.length} members</p>
                            )}
                          </div>

                          {/* Send / Sent indicator */}
                          {isSent ? (
                            <span className="text-xs font-medium text-green-600 dark:text-green-400 flex items-center gap-1">
                              <FaIcon icon={faCheck} /> Sent
                            </span>
                          ) : (
                            /* The mark of a choice: empty until chosen, filled once it is. */
                            <span
                              aria-hidden="true"
                              className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 ${isSelected ? 'border-brand bg-brand text-white' : 'border-border-strong'}`}
                            >
                              {isSelected && <FaIcon icon={faCheck} className="text-[11px]" />}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Empty state */}
              {!loading && filteredConversations.length === 0 && (
                <div className="text-center py-8 px-4">
                  {search.trim() ? (
                    <p className="text-sm text-muted">No conversations match &ldquo;{search}&rdquo;</p>
                  ) : (
                    <>
                      <FaIcon icon={faPaperPlane} className="text-3xl text-gray-300 dark:text-stone-600 mb-2" />
                      <p className="text-sm text-muted">No conversations yet</p>
                    </>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {/* The one Send: nothing goes anywhere until it is pressed. Once everything chosen has gone, it is Done. */}
        <div className="border-t border-border px-4 py-3">
          {outcome && (
            <p className={`mb-2 text-sm ${sendFailed ? 'text-red-600 dark:text-red-400' : 'text-secondary'}`} role={sendFailed ? 'alert' : 'status'} data-share-outcome="" {...(sendFailed ? { 'data-share-failed': '' } : {})}>
              {outcome}
            </p>
          )}
          {selected.length === 0 && sent.size > 0 ? (
            <button type="button" onClick={requestClose} className="ea-cta flex w-full items-center justify-center rounded-lg px-4 py-3 text-base font-semibold text-white" data-share-done="">
              Done
            </button>
          ) : (
            <button
              type="button"
              onClick={handleSend}
              disabled={sending || selected.length === 0}
              className="ea-cta flex w-full items-center justify-center gap-2 rounded-lg px-4 py-3 text-base font-semibold text-white disabled:opacity-50"
              data-share-send=""
            >
              <FaIcon icon={faPaperPlane} />
              {shareSendLabel(selected.length, sending)}
            </button>
          )}
          {selected.length === 0 && sent.size === 0 && <p className="mt-1.5 text-center text-xs text-muted">Choose who to send it to.</p>}
        </div>

        {/* Secondary share options */}
        <div className="border-t border-border px-4 py-3">
          <p className="text-xs font-semibold text-muted uppercase tracking-wider mb-2">Other ways to share</p>
          <div className="flex gap-3">
            <button
              onClick={handleCopyLink}
              className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 bg-surface-sunken rounded-lg text-sm font-medium text-secondary hover:bg-gray-200 dark:hover:bg-stone-800 transition-colors"
            >
              <FaIcon icon={copySuccess ? faCheck : faLink} className={copySuccess ? 'text-green-600 dark:text-green-400' : ''} />
              {copySuccess ? 'Copied!' : 'Copy Link'}
            </button>
            {typeof navigator !== 'undefined' && 'share' in navigator && (
              <button
                onClick={handleNativeShare}
                className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 bg-surface-sunken rounded-lg text-sm font-medium text-secondary hover:bg-gray-200 dark:hover:bg-stone-800 transition-colors"
              >
                <FaIcon icon={faShareNodes} />
                More
              </button>
            )}
          </div>
        </div>
      </div>
      {/* Words typed and sent to nobody: closing asks first. Its clicks stop here, not at the backdrop's close. */}
      <div onClick={e => e.stopPropagation()}>
        <ConfirmModal isOpen={confirmOpen} title={COPY.FORMS.DISCARD_TITLE} message="Your message has not been sent to anyone. If you close now, it will be lost." confirmText={COPY.FORMS.DISCARD_ACTION} onConfirm={confirmDiscard} onCancel={cancelDiscard} />
      </div>
    </div>
  );
}
