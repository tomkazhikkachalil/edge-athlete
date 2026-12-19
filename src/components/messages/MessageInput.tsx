'use client';

import { useState, useRef, useCallback, useEffect, useReducer } from 'react';
import Image from 'next/image';
import { supabase } from '@/lib/supabase';
import EmojiPickerButton from '@/components/EmojiPickerButton';
import GifPickerModal from '@/components/GifPickerModal';
import { formatDisplayName } from '@/lib/formatters';
import type { Message, ParticipantProfile } from '@/types/messages';
import MentionSuggestions from '@/components/MentionSuggestions';
import { useMentionTypeahead, type MentionCandidate } from '@/hooks/useMentionTypeahead';
import { MediaEditor } from '@/components/media-editor';
import CaptureInputs from '@/components/media/CaptureInputs';
import { usePopoverDismiss } from '@/hooks/usePopoverDismiss';
import { validateFiles } from '@/lib/media/validation';
import { isOptimizableImageSrc } from '@/lib/media/image-src';
import {
  CHEVRON_PX,
  COMPOSER_MAX_HEIGHT,
  COMPOSER_MIN_HEIGHT,
  GIF_POPOVER_MIN_VIEWPORT_PX,
  LEADING_OPEN_PX,
  canSendMessage,
  composerLeadingReducer,
  composerTextareaHeight,
  initialLeadingOpen,
} from './composer-layout';
import GifPicker from '@/components/GifPicker';
import { uploadPostMedia } from '@/lib/media/upload';
import { draftTextMessage, ownProfile, postPendingMessage } from '@/lib/messages/send-client';
import type { EditedMedia, EditorConfig, MediaAsset } from '@/lib/media/types';
import { MAX_UPLOAD_BYTES } from '@/lib/media/upload-rules';
import FaIcon from '@/components/FaIcon';
import { faCamera } from '@/lib/icons/fa/camera';
import { faChevronRight } from '@/lib/icons/fa/chevron-right';
import { faCirclePlay } from '@/lib/icons/fa/circle-play';
import { faImages } from '@/lib/icons/fa/images';
import { faPaperPlane } from '@/lib/icons/fa/paper-plane';
import { faPaperclip } from '@/lib/icons/fa/paperclip';
import { faSpinner } from '@/lib/icons/fa/spinner';
import { faVideo } from '@/lib/icons/fa/video';
import { faXmark } from '@/lib/icons/fa/xmark';

interface Props {
  conversationId: string;
  currentUserId: string;
  /** Called with the sender's pending bubble at once, then again with the stored message (the same id). Media messages come once, stored. */
  onSend: (message: Message) => void;
  /** A pending text message's send failed: the host marks its bubble (Retry lives there). */
  onSendFailed?: (messageId: string, error: string) => void;
  disabled?: boolean;
  replyingTo?: Message | null;
  onCancelReply?: () => void;
  // Draft support (chat dock): seed the input and observe every text
  // change (typing, emoji insertion, clear-on-send) from one place.
  // Behavior is unchanged when these props are absent.
  initialText?: string;
  onTextChange?: (text: string) => void;
  /**
   * Active members of the conversation — the @mention typeahead source
   * (members only, filtered locally; free-form @names of non-members are
   * deliberately allowed as inert text). Absent = no typeahead.
   */
  participants?: ParticipantProfile[];
  /** Take focus on mount (the profile's Message door, Oct 14 2026): the
   *  keyboard opens at once on Android and desktop; iOS raises it only
   *  inside a tap, so there the caret lands and one tap opens it. */
  autoFocus?: boolean;
  /** Co-chat (326): "Message the group". */
  placeholder?: string;
}

const MESSAGE_EDITOR_CONFIG: EditorConfig = {
  aspectRatios: ['free', '1:1', '16:9'],
  allowVideo: true, // trim/split/cover via WebCodecs; degrades to pass-through without it
  maxAssets: 1,
  output: { maxDimension: 1600, mime: 'image/jpeg', quality: 0.85 },
};

const MAX_FILE_SIZE = MAX_UPLOAD_BYTES;

export default function MessageInput({ conversationId, currentUserId, onSend, onSendFailed, disabled = false, replyingTo, onCancelReply, initialText, onTextChange, participants, autoFocus = false, placeholder }: Props) {
  const [text, setText] = useState(initialText ?? '');
  // iMessage-style leading cluster. One-way latch: typing collapses it,
  // emptying the field does NOT re-expand (see composer-layout for why).
  // Seeded from initialText so a restored dock draft mounts already collapsed
  // instead of flashing expand->collapse.
  const [{ leadingOpen }, dispatchLeading] = useReducer(
    composerLeadingReducer,
    initialText,
    initialLeadingOpen
  );
  // GIF picker presentation. A popover on desktop (anchored to the field, like
  // the emoji panel); a bottom sheet below sm, where the keyboard leaves only
  // ~350px of visible viewport and a 360px popover would be off-screen.
  // SSR-safe default false -> sheet; no flash is possible because the picker
  // only renders after a click, long after this effect has settled.
  const [gifPopover, setGifPopover] = useState(false);
  useEffect(() => {
    const media = window.matchMedia(`(min-width: ${GIF_POPOVER_MIN_VIEWPORT_PX}px)`);
    const apply = () => setGifPopover(media.matches);
    apply();
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, []);

  const [attachedFile, setAttachedFile] = useState<File | null>(null);
  const [attachedPreview, setAttachedPreview] = useState<string | null>(null);
  const [attachedType, setAttachedType] = useState<'image' | 'video' | null>(null);
  const [gifUrl, setGifUrl] = useState<string | null>(null);
  const [showGifPicker, setShowGifPicker] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);
  // Capture popover off the paperclip (Take photo / Record video / Library).
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const attachMenuRef = useRef<HTMLDivElement>(null);
  usePopoverDismiss(attachMenuRef, attachMenuOpen, () => setAttachMenuOpen(false));
  const typingChannelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Autofocus textarea when entering reply mode
  useEffect(() => {
    if (replyingTo && textareaRef.current) {
      textareaRef.current.focus();
    }
  }, [replyingTo]);

  // The Message door's "keyboard ready": focus once the field is enabled.
  useEffect(() => {
    if (autoFocus && !disabled && textareaRef.current) textareaRef.current.focus();
  }, [autoFocus, disabled]);

  // Draft observer (chat dock): one effect covers every text mutation —
  // typing, emoji insertion, and the clear-on-send reset.
  const onTextChangeRef = useRef(onTextChange);
  useEffect(() => {
    onTextChangeRef.current = onTextChange;
  }, [onTextChange]);
  useEffect(() => {
    onTextChangeRef.current?.(text);
  }, [text]);

  // Broadcast typing indicator
  const broadcastTyping = useCallback(() => {
    if (!typingChannelRef.current) {
      typingChannelRef.current = supabase.channel(`typing:${conversationId}`);
      typingChannelRef.current.subscribe();
    }
    typingChannelRef.current.send({
      type: 'broadcast',
      event: 'typing',
      payload: { user_id: currentUserId },
    });

    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    typingTimeoutRef.current = setTimeout(() => {
      typingChannelRef.current?.unsubscribe();
      typingChannelRef.current = null;
    }, 2000);
  }, [conversationId, currentUserId]);

  const handleTextChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setText(e.target.value);
    dispatchLeading({ type: 'TEXT_CHANGED', text: e.target.value });
    if (e.target.value) broadcastTyping();

    // Auto-resize. The bounds live in composer-layout so the inline style
    // below and this measurement cannot drift apart.
    const ta = textareaRef.current;
    if (ta) {
      ta.style.height = 'auto';
      ta.style.height = composerTextareaHeight(ta.scrollHeight) + 'px';
    }
  };

  // @mention typeahead: MEMBERS ONLY, filtered locally (never a network
  // call) — free-form @names of non-members stay inert by design. Drafts
  // observe every setText via the effect above, so the splice path needs no
  // extra plumbing.
  const fieldWrapRef = useRef<HTMLDivElement | null>(null);
  const mentionTypeahead = useMentionTypeahead({
    value: text,
    setValue: (next) => {
      setText(next);
      dispatchLeading({ type: 'TEXT_CHANGED', text: next });
      requestAnimationFrame(() => {
        const ta = textareaRef.current;
        if (ta) {
          ta.style.height = 'auto';
          ta.style.height = composerTextareaHeight(ta.scrollHeight) + 'px';
        }
      });
    },
    textareaRef,
    sync: true,
    getCandidates: (query: string): MentionCandidate[] => {
      if (!participants || participants.length === 0) return [];
      const q = query.toLowerCase();
      return participants
        .filter((p): p is ParticipantProfile & { handle: string } =>
          !!p.handle && p.id !== currentUserId
        )
        .filter(
          (p) =>
            q.length === 0 ||
            p.handle.toLowerCase().includes(q) ||
            (p.full_name ?? '').toLowerCase().includes(q) ||
            (p.first_name ?? '').toLowerCase().includes(q) ||
            (p.last_name ?? '').toLowerCase().includes(q)
        )
        .slice(0, 8)
        .map((p) => ({
          id: p.id,
          handle: p.handle,
          full_name: p.full_name,
          first_name: p.first_name,
          last_name: p.last_name,
          avatar_url: p.avatar_url,
        }));
    },
  });

  // Insert emoji at cursor position
  const handleEmojiSelect = (emoji: string) => {
    const ta = textareaRef.current;
    const pos = ta?.selectionStart ?? text.length;
    const next = text.slice(0, pos) + emoji + text.slice(pos);
    setText(next);
    // An emoji is text: inserting one into an empty field collapses the
    // leading cluster exactly as typing a character does.
    dispatchLeading({ type: 'TEXT_CHANGED', text: next });
    // Restore cursor after the inserted emoji
    requestAnimationFrame(() => {
      if (ta) {
        ta.focus();
        ta.setSelectionRange(pos + emoji.length, pos + emoji.length);
      }
    });
  };

  // GIF selected — no upload needed, URL goes straight to API
  const handleGifSelect = (url: string) => {
    // Clear any file attachment
    if (attachedPreview && !gifUrl) URL.revokeObjectURL(attachedPreview);
    setAttachedFile(null);
    setGifUrl(url);
    setAttachedPreview(url);
    setAttachedType('image');
    setError('');
  };

  // Picked file goes through the shared media editor before attaching;
  // validation mirrors the server allowlist at pick time.
  const [editorAssets, setEditorAssets] = useState<MediaAsset[] | null>(null);

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    handlePickedFile(file);
  };

  // Shared by the library input and the capture inputs — both end in the
  // same single-file validate → editor path.
  const handlePickedFile = (file: File) => {
    const { accepted, rejected } = validateFiles([file], {
      maxBytes: MAX_FILE_SIZE,
      allowVideo: true,
      maxCount: 1,
    });
    if (rejected.length > 0) {
      setError(rejected[0].message);
      return;
    }
    setError('');
    setEditorAssets([{
      id: `${Date.now()}`,
      file: accepted[0],
      kind: accepted[0].type.startsWith('video/') ? 'video' as const : 'image' as const,
    }]);
  };

  const handleEditorDone = (results: EditedMedia[]) => {
    setEditorAssets(null);
    const result = results[0];
    if (!result) return;
    // Clear any GIF
    setGifUrl(null);
    if (attachedPreview) URL.revokeObjectURL(attachedPreview);
    setAttachedFile(result.file);
    setAttachedPreview(result.previewUrl);
    setAttachedType(result.kind);
    setError('');
  };

  const removeAttachment = () => {
    if (attachedPreview && !gifUrl) URL.revokeObjectURL(attachedPreview);
    setAttachedFile(null);
    setAttachedPreview(null);
    setAttachedType(null);
    setGifUrl(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // The mention dropdown owns arrows/Enter/Tab/Escape while open — Enter
    // must select the highlighted member, not send the message.
    if (mentionTypeahead.onKeyDown(e)) return;
    // isComposing guard: without it, pressing Enter to COMMIT a Japanese or
    // Chinese IME composition sends the half-composed text instead.
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleSend = async () => {
    if (disabled) return;
    if (!text.trim() && !attachedFile && !gifUrl) return;

    // A text message is on screen NOW (chat speed, Dec 18 2026): the bubble
    // is drawn "sending" with the id this device chose, the POST runs behind
    // it, and the next message can be sent before this one is answered. A
    // failure marks the bubble (Retry there); the words never come back
    // into the field, because they never left the screen.
    if (!attachedFile && !gifUrl) {
      const draft = draftTextMessage({ conversationId, sender: ownProfile(participants, currentUserId), content: text.trim(), parentId: replyingTo?.id ?? null });
      setError('');
      setText('');
      dispatchLeading({ type: 'SENT' });
      if (textareaRef.current) textareaRef.current.style.height = 'auto';
      // The host reads the reply target to build the preview: tell it before the reply is cancelled.
      onSend(draft);
      onCancelReply?.();
      const result = await postPendingMessage(conversationId, draft);
      if (result.ok) onSend(result.message);
      else onSendFailed?.(draft.id, result.error);
      return;
    }

    if (sending) return;

    setSending(true);
    setError('');
    // The field clears NOW (the next message can start while this one is in
    // flight; nothing blurs); an error puts the text back.
    const sentText = text;
    const sentReply = replyingTo;
    setText('');
    dispatchLeading({ type: 'SENT' });
    onCancelReply?.();
    if (textareaRef.current) textareaRef.current.style.height = 'auto';

    try {
      let mediaUrl: string | null = null;
      let mediaType: 'image' | 'video' | null = null;

      if (gifUrl) {
        // GIF: use CDN URL directly, no upload
        mediaUrl = gifUrl;
        mediaType = 'image';
      } else if (attachedFile) {
        // Regular file: upload first (owner derived server-side from session)
        const uploaded = await uploadPostMedia(attachedFile);
        mediaUrl = uploaded.url;
        mediaType = uploaded.type;
      }

      const msgType = (attachedFile || gifUrl) ? attachedType! : 'text';
      const body: Record<string, unknown> = { type: msgType };
      if (sentText.trim()) body.content = sentText.trim();
      if (mediaUrl) { body.media_url = mediaUrl; body.media_type = mediaType; }
      if (sentReply) body.parent_message_id = sentReply.id;

      const res = await fetch(`/api/messages/${conversationId}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Failed to send');
      }

      const data = await res.json();
      onSend(data.message as Message);
      // The attachment goes only once it is sent (a failed upload keeps it).
      removeAttachment();
    } catch (err) {
      setText(sentText);
      setError(err instanceof Error ? err.message : 'Failed to send message');
    } finally {
      setSending(false);
    }
  };

  const canSend = canSendMessage({
    text,
    hasAttachment: attachedFile !== null,
    hasGif: gifUrl !== null,
    sending,
    disabled,
  });

  const replyingSenderName = replyingTo?.sender
    ? formatDisplayName(replyingTo.sender.first_name, null, replyingTo.sender.last_name, replyingTo.sender.full_name)
    : '';

  const replyPreviewText = replyingTo
    ? (replyingTo.content
        ? (replyingTo.content.length > 80 ? replyingTo.content.slice(0, 80) + '…' : replyingTo.content)
        : replyingTo.type === 'image' ? 'Photo'
        : replyingTo.type === 'video' ? 'Video'
        : replyingTo.type === 'gif_reaction' ? 'GIF'
        : replyingTo.type === 'shared_post'
          ? (replyingTo.shared_post?.caption
              ? (replyingTo.shared_post.caption.length > 50 ? replyingTo.shared_post.caption.slice(0, 50) + '…' : replyingTo.shared_post.caption)
              : 'Shared a post')
        : replyingTo.type === 'shared_profile' ? 'Shared a profile'
        : 'Message')
    : '';

  // Determine the best thumbnail for the reply preview
  const replyThumbnailUrl = replyingTo
    ? (replyingTo.media_url && (replyingTo.type === 'image' || replyingTo.media_type === 'image' || replyingTo.type === 'gif_reaction')
        ? replyingTo.media_url
        : replyingTo.type === 'shared_post' && replyingTo.shared_post?.media?.[0]?.media_type === 'image'
          ? replyingTo.shared_post.media[0].media_url
          : replyingTo.type === 'shared_profile' && replyingTo.shared_profile?.avatar_url
            ? replyingTo.shared_profile.avatar_url
            : null)
    : null;

  return (
    <div className="border-t border-border bg-surface shrink-0" data-composer="">
      {/* Reply preview bar */}
      {replyingTo && (
        <div className="flex items-center gap-2 px-4 py-2 bg-surface-muted border-b border-border">
          <div className="w-1 h-8 bg-violet-500 rounded-full shrink-0" />
          <div className="flex-1 min-w-0">
            <p className="text-xs font-semibold text-brand-fg truncate">
              Replying to {replyingSenderName}
            </p>
            <p className="text-xs text-muted truncate">{replyPreviewText}</p>
          </div>
          {replyThumbnailUrl && (
            // src is polymorphic — Supabase media/avatar, a Google OAuth
            // avatar, or a Giphy gif_reaction. The guard optimizes only the
            // first and passes the rest through untouched.
            <Image
              src={replyThumbnailUrl}
              alt=""
              width={40}
              height={40}
              className="w-10 h-10 rounded object-cover shrink-0"
              unoptimized={!isOptimizableImageSrc(replyThumbnailUrl)}
            />
          )}
          {replyingTo.type === 'video' && !replyThumbnailUrl && (
            <div className="w-10 h-10 bg-gray-800 rounded flex items-center justify-center shrink-0">
              <FaIcon icon={faCirclePlay} className="text-white text-sm" />
            </div>
          )}
          <button
            type="button"
            onClick={onCancelReply}
            className="shrink-0 p-1 text-faint hover:text-tertiary transition-colors"
            title="Cancel reply"
          >
            <FaIcon icon={faXmark} className="text-sm" />
          </button>
        </div>
      )}

      <div className="px-4 py-3">
      {/* Attachment preview */}
      {attachedPreview && (
        <div className="mb-2 relative inline-block">
          {attachedType === 'image' ? (
            // Raw <img>: blob: object URL (or a Giphy URL when a GIF is
            // attached). The optimizer fetches server-side and cannot read a
            // client-only URL; next/image force-sets unoptimized for these.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={attachedPreview} alt="Attachment" className="h-16 w-16 object-cover rounded-lg border border-border" />
          ) : (
            <div className="h-16 w-16 bg-gray-800 rounded-lg flex items-center justify-center">
              <FaIcon icon={faCirclePlay} className="text-white text-2xl" />
            </div>
          )}
          <button
            type="button"
            onClick={removeAttachment}
            aria-label="Remove attachment"
            className="absolute -top-1.5 -right-1.5 w-5 h-5 bg-red-500 text-white rounded-full flex items-center justify-center hover:bg-red-600"
          >
            <FaIcon icon={faXmark} className="text-xs" />
          </button>
        </div>
      )}

      {/* Error */}
      {error && (
        <p role="alert" className="text-xs text-red-600 dark:text-red-400 mb-2">{error}</p>
      )}

      <div className="flex items-end gap-1">
        {/* Leading media cluster — ONE flex item holding two counter-animating
            boxes, so the collapsed state has one gap-1, not two stray ones.
            Both stay mounted and animate width between explicit px constants:
            `auto` cannot be interpolated, and the buttons carry explicit w-10
            because FontAwesome is an icon FONT whose glyph width differs
            before and after load — a padding-sized button would not reliably
            add up to LEADING_OPEN_PX on a cold cache.
            inert + aria-hidden keeps whichever box is at zero width out of the
            tab order and unclickable. Same idiom as the chat dock's morph.
            Touch targets: these buttons are h-11 (44px) rather than carrying
            the usual after: extender — overflow-hidden on these wrappers
            CLIPS pseudo-elements, hit-testing included. Heights are free to
            grow (only the WIDTHS are pinned to composer-layout constants),
            and the send button already makes the row 44px tall. */}
        {/* Capture-everywhere round: the paperclip opens a 3-option popover
            (Take photo / Record video / Library). CaptureInputs' hidden
            inputs land HERE, direct children of this cluster div — outside
            both inert width-animating boxes, so programmatic .click() is
            never swallowed (the same reason the library input lives at the
            component root). The popover panel is also a direct child: the
            inert boxes are overflow-hidden, which would clip it. */}
        <CaptureInputs onFiles={files => handlePickedFile(files[0])} allowVideo>
          {({ openPhoto, openVideo }) => (
            <div ref={attachMenuRef} className="relative shrink-0 flex items-end">
              <div
                className="overflow-hidden transition-[width,opacity] duration-200 ease-out"
                style={{ width: leadingOpen ? 0 : CHEVRON_PX, opacity: leadingOpen ? 0 : 1 }}
                inert={leadingOpen}
                aria-hidden={leadingOpen}
              >
                <button
                  type="button"
                  onClick={() => dispatchLeading({ type: 'TOGGLE' })}
                  disabled={disabled || sending}
                  className="w-10 h-11 flex items-center justify-center text-faint hover:text-violet-500 active:text-violet-500 transition-colors disabled:opacity-40"
                  aria-label="Show attachment and GIF buttons"
                  title="More options"
                  aria-expanded={leadingOpen}
                >
                  <FaIcon icon={faChevronRight} className="text-sm" />
                </button>
              </div>

              <div
                className="overflow-hidden transition-[width,opacity] duration-200 ease-out flex items-end"
                style={{ width: leadingOpen ? LEADING_OPEN_PX : 0, opacity: leadingOpen ? 1 : 0 }}
                inert={!leadingOpen}
                aria-hidden={!leadingOpen}
              >
                {/* Attachment */}
                <button
                  type="button"
                  onClick={() => setAttachMenuOpen(open => !open)}
                  disabled={disabled || sending}
                  className="w-10 h-11 shrink-0 flex items-center justify-center text-faint hover:text-tertiary active:text-tertiary transition-colors disabled:opacity-40"
                  aria-label="Attach file"
                  title="Attach a photo or video"
                  aria-expanded={attachMenuOpen}
                >
                  <FaIcon icon={faPaperclip} className="text-lg" />
                </button>
                {/* GIF */}
                <button
                  type="button"
                  onClick={() => {
                    // The sheet wants the whole strip: let the keyboard go first.
                    if (!showGifPicker) textareaRef.current?.blur();
                    setShowGifPicker(prev => !prev);
                  }}
                  disabled={disabled || sending}
                  data-gif-picker-toggle
                  className="w-10 h-11 shrink-0 flex items-center justify-center text-faint hover:text-violet-500 active:text-violet-500 transition-colors disabled:opacity-40 text-xs font-bold"
                  aria-label="Send GIF"
                  title="Send a GIF"
                >
                  GIF
                </button>
              </div>

              {attachMenuOpen && (
                <div className="absolute bottom-12 left-0 z-20 w-52 rounded-lg border border-border bg-surface-raised shadow-lg py-1">
                  <button
                    type="button"
                    onClick={() => {
                      setAttachMenuOpen(false);
                      openPhoto();
                    }}
                    className="w-full px-3 min-h-[40px] text-left text-sm text-secondary hover:bg-surface-sunken flex items-center gap-2"
                  >
                    <FaIcon icon={faCamera} className="w-4 text-center" /> Take photo
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAttachMenuOpen(false);
                      openVideo?.();
                    }}
                    className="w-full px-3 min-h-[40px] text-left text-sm text-secondary hover:bg-surface-sunken flex items-center gap-2"
                  >
                    <FaIcon icon={faVideo} className="w-4 text-center" /> Record video
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAttachMenuOpen(false);
                      fileInputRef.current?.click();
                    }}
                    className="w-full px-3 min-h-[40px] text-left text-sm text-secondary hover:bg-surface-sunken flex items-center gap-2"
                  >
                    <FaIcon icon={faImages} className="w-4 text-center" /> Choose from library
                  </button>
                </div>
              )}
            </div>
          )}
        </CaptureInputs>
        {/* Text field. The wrapper is the emoji button's positioning context,
            so it must never get overflow-hidden — that would clip the picker
            panel. `pr-12` reserves the button's gutter on EVERY line, which is
            why text can't run underneath it at any height. */}
        <div ref={fieldWrapRef} className="relative flex-1 min-w-0">
          <MentionSuggestions
            open={mentionTypeahead.open}
            candidates={mentionTypeahead.candidates}
            activeIndex={mentionTypeahead.activeIndex}
            anchorRef={fieldWrapRef}
            onHover={mentionTypeahead.setActiveIndex}
            onSelect={mentionTypeahead.select}
            onClose={mentionTypeahead.close}
          />
          <textarea
            ref={textareaRef}
            value={text}
            onChange={handleTextChange}
            onKeyDown={handleKeyDown}
            placeholder={replyingTo ? 'Reply…' : placeholder ?? 'Message…'}
            rows={1}
            // Never disabled for a send in flight: a disabled field blurs,
            // and on a phone that closes the keyboard — reopened on the next
            // tap with a relayout every message (Oct 14 2026). The Send
            // button carries `sending`.
            disabled={disabled}
            className="w-full resize-none border border-border-strong rounded-2xl pl-4 pr-12 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500 disabled:opacity-40 overflow-y-auto block"
            style={{ minHeight: COMPOSER_MIN_HEIGHT, maxHeight: COMPOSER_MAX_HEIGHT }}
          />
          {/* Emoji stays pinned inside the field's trailing edge in every
              state — it is text entry, unlike GIF/attachments which are media
              insertion and collapse away.

              This strip is CONGRUENT WITH THE FIELD (inset-y-0 right-0), not
              shrink-wrapped around the button, and that is the whole trick:
              the panel anchors to the strip, so `bottom-full` resolves to the
              FIELD'S TOP at every height and `right-0` to the field's right
              edge. The panel therefore lines up with the chat box and rises
              with it as it grows 40->120px, with no measurement or observer.
              `pr-1` lives inside the containing block, so the button still
              sits 4px in and looks identical to before.
              pointer-events-none is load-bearing: the strip now spans the full
              field height, so without it clicking the right gutter of a
              multi-line composer would stop moving the caret. */}
          <div className="absolute inset-y-0 right-0 pr-1 flex items-end pointer-events-none">
            <EmojiPickerButton
              onEmojiSelect={handleEmojiSelect}
              align="right"
              anchor="container"
              disabled={disabled || sending}
              className="pointer-events-auto"
            />
          </div>

          {/* GIF popover is a SIBLING of the emoji strip inside the field
              wrapper, so it shares the same containing block and gets the
              identical right-edge alignment and growth tracking. It must not
              live in the leading cluster — that box is overflow-hidden and
              would clip it to zero width the moment the user types, and it
              would vanish when the GIF button collapses away. */}
          {showGifPicker && gifPopover && (
            <GifPicker
              variant="popover"
              onGifSelect={handleGifSelect}
              onClose={() => setShowGifPicker(false)}
            />
          )}
        </div>

        {/* Send button */}
        <button
          type="button"
          onClick={handleSend}
          // The tap must not move focus off the field (iOS would drop the
          // keyboard between messages); click still fires.
          onPointerDown={e => e.preventDefault()}
          disabled={!canSend}
          className="shrink-0 w-11 h-11 bg-brand text-white rounded-full flex items-center justify-center hover:bg-brand-hover transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
          aria-label="Send message"
        >
          {sending ? (
            <FaIcon icon={faSpinner} spin className="text-sm" />
          ) : (
            <FaIcon icon={faPaperPlane} className="text-sm" />
          )}
        </button>
      </div>
      </div>

      {/* Hidden file input lives at the component root, NOT inside the button
          row: the leading buttons sit in an `inert` subtree when collapsed,
          and an inert ancestor can swallow a programmatic .click(). */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*,video/*"
        className="hidden"
        onChange={handleFileSelect}
        onClick={e => { (e.target as HTMLInputElement).value = ''; }}
      />

      {/* GIF picker is a fixed-inset modal — rendering it as a flex child of
          the button row made it a zero-width flex item plus a stray gap. */}
      {showGifPicker && !gifPopover && (
        <GifPickerModal
          title="Send a GIF"
          onGifSelect={handleGifSelect}
          onClose={() => setShowGifPicker(false)}
        />
      )}

      {/* Shared media editor (z-[65]) */}
      {editorAssets && (
        <MediaEditor
          assets={editorAssets}
          config={MESSAGE_EDITOR_CONFIG}
          onDone={handleEditorDone}
          onCancel={() => {
            setEditorAssets(null);
            if (fileInputRef.current) fileInputRef.current.value = '';
          }}
        />
      )}
    </div>
  );
}
