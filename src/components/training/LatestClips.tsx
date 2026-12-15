'use client';

import SetMediaThumb from '@/components/workouts/SetMediaThumb';
import type { TrainingClip } from '@/lib/training/clips';
import TrainingCard, { TrainingCardError, TrainingCardSkeleton, useCardLoad } from './TrainingCard';

interface ClipsAnswer {
  clips?: TrainingClip[];
  hidden?: boolean;
}

/**
 * The Overview's latest clips (Training tab redesign, Task A, Dec 14 2026):
 * the newest three photos or videos attached to a set. A clip opens the
 * workout it was recorded in. With none (or when the workouts are private)
 * the row is not drawn — never an empty frame.
 */
export default function LatestClips({ profileId, reloadKey, onOpen }: { profileId: string; reloadKey: number; onOpen: (sessionId: string) => void }) {
  const { load, retry } = useCardLoad<ClipsAnswer>(`/api/profile/${profileId}/training/clips`, reloadKey);
  if (load.status === 'loading') return <TrainingCardSkeleton rows={1} tall />;
  if (load.status === 'error') return <TrainingCardError what="Latest clips" onRetry={retry} />;
  const clips = load.data.clips ?? [];
  if (load.data.hidden || clips.length === 0) return null;
  return (
    <TrainingCard heading="Latest clips" data-training-clips={clips.length}>
      {/* Three tiles across a phone; on a wide screen the row stops growing (a tile is a thumbnail, not a poster). */}
      <ul className="grid max-w-[30rem] grid-cols-3 gap-2">
        {clips.map((clip, i) => (
          <li key={`${clip.sessionId}:${i}`} className="min-w-0">
            <button
              type="button"
              onClick={() => onOpen(clip.sessionId)}
              aria-label={`${clip.exercise} ${clip.type === 'video' ? 'clip' : 'photo'}: open the workout`}
              className="ea-interactive relative block aspect-[3/4] w-full overflow-hidden rounded-xl"
              style={{ backgroundColor: 'var(--mech-recess)' }}
              data-training-clip={clip.sessionId}
            >
              <SetMediaThumb url={clip.url} type={clip.type} thumbnailUrl={clip.thumbnailUrl} blurHash={clip.blurHash} size={240} className="absolute inset-0 h-full w-full object-cover" />
              <span className="absolute inset-x-0 bottom-0 truncate px-2 py-1 text-left text-xs font-semibold text-white" style={{ backgroundColor: 'rgb(0 0 0 / 0.55)' }} aria-hidden="true">
                {clip.exercise}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </TrainingCard>
  );
}
