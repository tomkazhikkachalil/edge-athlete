'use client';

import VideoFrame from '../media/VideoFrame';
import LazyImage from '@/components/LazyImage';
import { formatDisplayName, getInitials } from '@/lib/formatters';
import type { SharedPostPreviewData } from '@/types/messages';
import FaIcon from '@/components/FaIcon';
import { faShareNodes } from '@/lib/icons/fa/share-nodes';

interface Props {
  post: SharedPostPreviewData;
  onClick?: () => void;
}

export default function SharedPostPreview({ post, onClick }: Props) {
  const thumbnail = post.media?.[0];
  const authorName = formatDisplayName(
    post.profile?.first_name,
    null,
    post.profile?.last_name,
    post.profile?.full_name
  );

  const handleClick = () => {
    onClick?.();
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      className="w-full text-left rounded-lg border border-border bg-surface-muted hover:bg-surface-sunken transition-colors overflow-hidden"
    >
      {thumbnail && (
        <div className="w-full bg-gray-200 dark:bg-stone-800 overflow-hidden">
          {thumbnail.media_type === 'image' ? (
            <LazyImage
              src={thumbnail.media_url}
              alt="Post media"
              className="w-full h-auto max-h-80 object-contain"
              width={320}
              height={320}
            />
          ) : (
            <div onClick={e => e.stopPropagation()}>
              <VideoFrame
                src={thumbnail.media_url}
                poster={thumbnail.thumbnail_url}
                playable
                controls
                fit="contain"
                alt="Post video"
                className="w-full aspect-video max-h-80"
              />
            </div>
          )}
        </div>
      )}
      <div className="p-3">
        <div className="flex items-center gap-1.5 text-xs text-faint mb-1.5">
          <FaIcon icon={faShareNodes} />
          <span>Shared post</span>
        </div>
        {/* What was scored or done (Dec 19 2026): a round, a game, a workout or an activity says so on the card. */}
        {post.summary && (
          <div className="mb-2 min-w-0" data-shared-post-summary="">
            <p className="text-sm font-semibold text-primary truncate">{post.summary.primaryLine}</p>
            {post.summary.secondaryLine && <p className="text-xs text-secondary truncate">{post.summary.secondaryLine}</p>}
          </div>
        )}
        {post.caption && (
          <p className="text-sm text-primary line-clamp-3 mb-2">{post.caption}</p>
        )}
        <div className="flex items-center gap-2">
          {post.profile?.avatar_url ? (
            <LazyImage
              src={post.profile.avatar_url}
              alt={authorName}
              className="w-5 h-5 rounded-full object-cover"
              width={20}
              height={20}
            />
          ) : (
            <div className="w-5 h-5 rounded-full bg-violet-500 flex items-center justify-center text-white text-xs font-bold shrink-0">
              {getInitials(authorName)}
            </div>
          )}
          <span className="text-xs font-medium text-secondary truncate">{authorName}</span>
        </div>
      </div>
    </button>
  );
}
