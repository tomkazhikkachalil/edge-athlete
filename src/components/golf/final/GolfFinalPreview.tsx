'use client';

import type { ReactNode } from 'react';
import type { FinalPreviewModel } from '@/lib/golf/final-preview';
import type { CoverItem } from './CoverCarousel';
import PlayerCards from './PlayerCards';
import RoundPlate, { type PlateDate } from './RoundPlate';

/**
 * THE final preview of a golf round (Tom's spec, Nov 30 2026): what the
 * player sees just before the round is posted. One component for every golf
 * round — an already-played round on the composer's last step, a finished
 * live round on its draft page; indoor and outdoor, 9 and 18 holes, solo and
 * with partners. The differences between them are in the view-model
 * (`finalPreviewModel`, src/lib/golf/final-preview.ts), never in a fork here.
 *
 * It draws; it owns nothing. The round plate (with the cover when there is
 * media), the players with their cards, then the host's `story` — its media
 * keys and caption, which stay the host's own (capture, upload and the
 * caption field are unchanged). The footer (Back and the slide to post) is
 * the host's too: it is pinned by each screen's own frame.
 *
 * A phone stacks plate, players, story. From 900 px the plate and the story
 * share a 440 px column and the players take the rest (globals.css
 * `.ea-mech-final`).
 */
interface GolfFinalPreviewProps {
  model: FinalPreviewModel;
  /** The post's media in order: the first is the cover. */
  cover: readonly CoverItem[];
  /** "Edit" on the plate: back to the step that holds the round's details. */
  onEdit?: () => void;
  /** Present when the date can be changed. */
  date?: PlateDate;
  /** The host's media keys and caption. */
  story: ReactNode;
  /** A line under the story (the logo's credit). */
  credit?: ReactNode;
}

export type { CoverItem } from './CoverCarousel';
export type { PlateDate } from './RoundPlate';

export default function GolfFinalPreview({ model, cover, onEdit, date, story, credit }: GolfFinalPreviewProps) {
  return (
    <div className="ea-mech-final" data-final-round="" data-round-step="finish">
      <div className="ea-mech-final-plate min-w-0">
        <RoundPlate model={model} cover={cover} onEdit={onEdit} date={date} />
      </div>
      <div className="ea-mech-final-side min-w-0">
        <PlayerCards players={model.players} solo={model.solo} />
      </div>
      <div className="ea-mech-final-story flex min-w-0 flex-col gap-3" data-final-story="">
        {story}
        {credit}
      </div>
    </div>
  );
}
