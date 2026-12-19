'use client';

import { X } from 'lucide-react';
import MediaGridItem, { type MediaItem } from '../media/MediaGridItem';

/**
 * One tagged post. It is THE profile grid tile (MediaGridItem: one shell, one
 * bottom panel, sized from the tile — Tom's spec, Dec 18 2026), with two
 * things of its own:
 *   • the row under the name says WHO tagged you (the post's author — that is
 *     what a tagged surface is about): one face and "by Name";
 *   • the owner's "Remove tag" control in the top-left corner.
 * No green "Tagged" chip: every tile here is tagged by definition.
 */

/** The same row the Media tab reads: one endpoint, one shape. */
export type TaggedItem = MediaItem;

interface TaggedTileProps {
  item: TaggedItem;
  isOwnProfile: boolean;
  /** Whose score a shared round leads with, as on the other grids. */
  viewerId?: string;
  onClick: () => void;
  onUntag: () => void;
}

function taggerName(item: TaggedItem): string {
  const first = item.profile_first_name?.trim();
  const last = item.profile_last_name?.trim();
  if (first || last) return [first, last].filter(Boolean).join(' ');
  return item.profile_full_name ?? 'Unknown athlete';
}

export default function TaggedTile({ item, isOwnProfile, viewerId, onClick, onUntag }: TaggedTileProps) {
  const name = taggerName(item);

  return (
    /* The wrap is the tile's size, so the control beside the tile is sized
       from the tile as well (`.ea-tile-wrap` in globals.css). */
    <div className="ea-tile-wrap group/tag relative grid" data-tagged-tile="">
      <MediaGridItem
        item={item}
        viewerId={viewerId}
        onClick={onClick}
        taggedBy={{ name, avatarUrl: item.profile_avatar_url }}
        label={item.caption || `Post by ${name}`}
        cornerControl={isOwnProfile}
      />

      {/* Owner-only untag — outside the tile button (nested buttons are
          invalid HTML and break click targets). pointer-coarse: because this
          is the ONLY untag affordance on the surface — hover-revealed meant
          it did not exist on touch at all. */}
      {isOwnProfile && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onUntag();
          }}
          aria-label={`Remove tag from post by ${name}`}
          data-tile-untag=""
          className="ea-tile-untag absolute z-10 flex after:absolute after:content-[''] after:-inset-2.5 items-center justify-center rounded-full bg-black/55 text-white opacity-0 transition-opacity group-hover/tag:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100 hover:bg-black/75 active:bg-black/75"
        >
          <X aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
