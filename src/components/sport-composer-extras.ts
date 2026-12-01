// ── Sport composer slot map ───────────────────────────────────────────────────
// CreatePostModal is sport-agnostic: it owns the general path and the
// stat-line path, and renders ONE slot where a sport's bespoke composer UI
// goes. Golf is the only sport with a bespoke composer today; a future sport
// with its own deep composer adds a section component here (a stat-line sport
// needs nothing — see src/lib/sports/stat-schemas.ts).

import type { ComponentType, ReactNode } from 'react';
import type { SportKey } from '@/lib/sports/SportRegistry';
import GolfComposerSection, { type GolfComposerValue } from '@/components/golf/GolfComposerSection';

/** The value a sport section reports up. Golf-only today; future bespoke
 *  sports widen this into a discriminated union. */
export type SportComposerValue = GolfComposerValue;

export interface SportComposerExtraProps {
  userId: string;
  /** True while this section's sport is the composer's selected post type.
   *  Sections stay MOUNTED while inactive so their state survives switching
   *  sports and back — before extraction the state lived inline in
   *  CreatePostModal and outlived the postType toggle the same way. Reset
   *  happens by remount: CreatePostModal keys the slot on its reset counter. */
  active: boolean;
  /** Fires on every internal change with everything the parent's submit,
   *  validation, footer-hint and preview paths read. */
  onChange: (value: SportComposerValue) => void;
  /** "Generate caption from scorecard" — the caption box belongs to the parent. */
  onCaptionGenerated: (caption: string) => void;
  /** Crash-draft restore (G1, Sep 2026): a previously reported value to
   *  seed the section's initial state from. Read ONCE as useState
   *  initializers — the slot is remount-keyed, so a new seed only takes
   *  effect through a remount, matching the reset-by-remount contract. */
  seed?: SportComposerValue;
  /** The golf round as steps (Oct 28 2026): the section draws the step frame
   *  and its footer in place of the composer's, so the composer hands it the
   *  submit (`onFinish` = handleSubmit), the in-flight state and
   *  the line the busy finish shows (the upload progress, else the mode's
   *  own); `finishSlot` is the composer's caption + media block, rendered by
   *  the section on its last step for an already-played round. */
  onFinish?: () => void;
  busy?: boolean;
  busyLabel?: string;
  finishSlot?: ReactNode;
  /** The mechanical dialect (Nov 23 2026): the composer's sport row ("Golf ·
   *  Change · Remove"), drawn by the section's step frame beside its step
   *  counter; and the section tells the composer how wide its dialog is on a
   *  desktop — 'narrow' (480 px: the round type, the course search),
   *  'wide' (760 px: a picked course and every later step) or 'full'
   *  (920 px: the picked course with its scorecard open). */
  lead?: ReactNode;
  onFrame?: (frame: 'narrow' | 'wide' | 'full' | 'card') => void;
  /** The final preview (Nov 30 2026): the composer's media in order (the
   *  first is the cover on the round plate), whether a file is still
   *  uploading (the slide waits and says so), and whether the post went out
   *  (the slide turns green). */
  coverItems?: ReadonlyArray<{ id: string; url: string; type: 'image' | 'video'; posterUrl?: string | null; durationSeconds?: number | null }>;
  uploading?: boolean;
  posted?: boolean;
}

export const SPORT_COMPOSER_EXTRAS: Partial<Record<SportKey, ComponentType<SportComposerExtraProps>>> = {
  golf: GolfComposerSection,
};
