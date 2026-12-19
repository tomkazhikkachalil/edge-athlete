'use client';

import type { ReactNode } from 'react';
import LazyImage from '@/components/LazyImage';
import { formatDisplayName, getInitials } from '@/lib/formatters';
import { groupFaces } from '@/lib/messages/notices';
import type { Conversation } from '@/types/messages';

/**
 * A group with no picture shows its members (Tom, Dec 18 2026): up to three
 * faces in the round frame the picture would fill — one whole, two side by
 * side, three as one tall and two stacked. `groupFaces` chooses whose (the
 * others before you, a photo before none). Anything that is not a group, and
 * a group nobody is in, draws `fallback` (the caller's own initials circle).
 * The frame's size and shape are the caller's `className`: this component
 * sets neither.
 */
export default function GroupFaces({ conversation, viewerId, className, fallback }: { conversation: Conversation; viewerId: string; className: string; fallback: ReactNode }) {
  const faces = conversation.type === 'group' ? groupFaces(conversation.participants, viewerId) : [];
  if (faces.length === 0) return <>{fallback}</>;
  const face = (p: (typeof faces)[number], cell: string) => {
    const name = formatDisplayName(p.profile?.first_name, null, p.profile?.last_name, p.profile?.full_name);
    return p.profile?.avatar_url ? (
      <LazyImage key={p.profile_id} src={p.profile.avatar_url} alt="" className={`${cell} h-full w-full object-cover`} width={48} height={48} />
    ) : (
      <span key={p.profile_id} className={`${cell} flex h-full w-full items-center justify-center bg-violet-500 font-semibold text-white`} style={{ fontSize: faces.length === 1 ? '0.8em' : '0.55em' }}>
        {getInitials(name)}
      </span>
    );
  };
  return (
    <span
      className={`${className} grid shrink-0 gap-px overflow-hidden rounded-full bg-surface ${faces.length === 1 ? 'grid-cols-1' : 'grid-cols-2'} ${faces.length === 3 ? 'grid-rows-2' : 'grid-rows-1'}`}
      data-group-faces={faces.length}
      aria-hidden="true"
    >
      {faces.map((p, i) => face(p, faces.length === 3 && i === 0 ? 'row-span-2' : ''))}
    </span>
  );
}
