'use client';

import VideoFrame from '../media/VideoFrame';
import LazyImage from '@/components/LazyImage';
import SharedPostPreview from './SharedPostPreview';
import SharedProfilePreview from './SharedProfilePreview';
import MentionText from '@/components/MentionText';
import YouTubePlayer from '@/components/videos/YouTubePlayer';
import { parseYouTubeLink } from '@/lib/videos/youtube';
import { linkify } from '@/lib/help/body';
import { formatDisplayName } from '@/lib/formatters';
import type { Message, ParticipantProfile } from '@/types/messages';

interface Props {
  message: Message;
  isOwn: boolean;
  onViewPost?: (postId: string) => void;
  /** Active members — @tokens matching a member's handle become profile
   *  links; everything else renders as inert styled emphasis (deliberate
   *  "dummy" mentions of people outside the room). */
  participants?: ParticipantProfile[];
}

/**
 * The message body — every content type EXCEPT the editing state, which stays
 * in MessageBubble (EditMessageInline is live form state and must exist only
 * once). Shared by the real bubble in the thread and the long-press action
 * sheet's replica; the replica wraps this in `pointer-events-none`, which is
 * what neutralises SharedPostPreview's <button> and <video controls> there.
 */
/** The first link in the text that is a YouTube video, with the time it carries. */
function firstYouTubeLink(content: string): { id: string; startMs: number | null } | null {
  for (const part of linkify(content)) {
    if (part.kind !== 'link') continue;
    const link = parseYouTubeLink(part.href);
    if (link) return link;
  }
  return null;
}

export default function MessageBubbleContent({ message, isOwn, onViewPost, participants }: Props) {
  const resolveMention = (handle: string) => {
    const p = participants?.find(
      (x) => x.handle && x.handle.toLowerCase() === handle
    );
    return p?.handle
      ? {
          id: p.id,
          handle: p.handle,
          name: formatDisplayName(p.first_name, null, p.last_name, p.full_name),
        }
      : null;
  };
  // Videos (Phase 1b): the first YouTube link in a text message is a
  // click-to-play poster under the bubble — a preview, never a row; the
  // text keeps the link as the person typed it.
  const youtube = message.type === 'text' && message.content ? firstYouTubeLink(message.content) : null;
  const renderText = (content: string) => (
    <MentionText text={content} resolve={resolveMention} styleUnresolved />
  );
  // The metal rim is what stops an own-bubble dissolving into the (also
  // violet) chat header in the dock. Inset shadows, so bubble geometry is
  // unchanged — a real border would add 2px to every bubble in the thread.
  const bubbleBase = isOwn
    ? 'bg-brand text-white rounded-l-2xl rounded-tr-2xl ea-metal-rim-brand'
    : 'bg-surface-sunken text-primary rounded-r-2xl rounded-tl-2xl ea-metal-rim';

  return (
    <>
      {message.type === 'text' && (
        <>
          <div className={`px-4 py-2.5 ${bubbleBase} max-w-full`}>
            <p className="text-sm whitespace-pre-wrap break-words">{message.content && renderText(message.content)}</p>
          </div>
          {youtube && (
            <div className="mt-1 rounded-2xl overflow-hidden max-w-xs" data-message-youtube={youtube.id}>
              <YouTubePlayer videoId={youtube.id} title="YouTube video" startMs={youtube.startMs} playKey={0} />
            </div>
          )}
        </>
      )}

      {message.type === 'image' && message.media_url && (
        <div className="rounded-2xl overflow-hidden max-w-xs">
          <LazyImage
            src={message.media_url}
            alt="Sent image"
            className="w-full max-h-64 object-cover"
            width={300}
            height={256}
          />
          {/* Rim stripped: this caption strip is rounded-none inside a
              rounded-2xl overflow-hidden parent, so a square inset ring
              gets sliced diagonally at the bottom corners. */}
          {message.content && (
            <div className={`px-3 py-2 ${bubbleBase.replace(/ ea-metal-rim(-brand)?/, '')} rounded-none`}>
              <p className="text-sm whitespace-pre-wrap break-words">{renderText(message.content)}</p>
            </div>
          )}
        </div>
      )}

      {message.type === 'gif_reaction' && message.media_url && (
        <div className="rounded-2xl overflow-hidden max-w-xs border border-border">
          <LazyImage
            src={message.media_url}
            alt="GIF reply"
            className="w-full max-h-64 object-contain"
            width={300}
            height={256}
          />
        </div>
      )}

      {message.type === 'video' && message.media_url && (
        <div className="rounded-2xl overflow-hidden max-w-xs">
          <VideoFrame
            src={message.media_url}
            playable
            controls
            fit="contain"
            alt="Video message"
            className="w-full aspect-video max-h-64"
          />
          {message.content && (
            <div className={`px-3 py-2 ${bubbleBase.replace(/ ea-metal-rim(-brand)?/, '')} rounded-none`}>
              <p className="text-sm whitespace-pre-wrap break-words">{renderText(message.content)}</p>
            </div>
          )}
        </div>
      )}

      {/* A shared post, with the sender's words above it when they wrote some (the share window's message box,
          Dec 18 2026). The words stay when the post itself can no longer be shown to this reader. */}
      {message.type === 'shared_post' && (message.shared_post || message.content) && (
        <div className="max-w-xs">
          {message.content && (
            <div className={`px-4 py-2.5 ${bubbleBase} max-w-full ${message.shared_post ? 'mb-1' : ''}`} data-message-share-note="">
              <p className="text-sm whitespace-pre-wrap break-words">{renderText(message.content)}</p>
            </div>
          )}
          {message.shared_post && (
            <SharedPostPreview
              post={message.shared_post}
              onClick={message.shared_post_id && onViewPost
                ? () => onViewPost(message.shared_post_id!)
                : undefined
              }
            />
          )}
        </div>
      )}

      {message.type === 'shared_profile' && message.shared_profile && (
        <div className="max-w-xs">
          <SharedProfilePreview profile={message.shared_profile} />
        </div>
      )}
    </>
  );
}
