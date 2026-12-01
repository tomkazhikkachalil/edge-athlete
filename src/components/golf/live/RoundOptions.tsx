'use client';

import { useEffect, useRef, useState } from 'react';
import ConfirmModal from '@/components/ConfirmModal';
import { useDeleteRound } from '@/hooks/useDeleteRound';
import { useEndRound } from '@/hooks/useEndRound';
import { COPY } from '@/lib/copy';
import { countPartnersWithScores } from '@/lib/golf/round-delete';
import { anyScoreRecorded } from '@/lib/results/kinds';
import type { CompleteGolfScorecard } from '@/types/group-posts';

/**
 * The round options (Tom's live stage spec, Dec 1 2026 — F2, A9): what were
 * three buttons on the round card. A bottom sheet on a phone; from 900 px a
 * small menu under the three dot key (the stylesheet places it).
 *
 * The actions are the round card's own, unchanged: Finish (the round's owner,
 * once it has a score; asked first; then the draft's page), Manage (the full
 * scorecard dialog), Delete (asked first, in the same words as before: a
 * round nobody scored is deleted, one with scores is discarded, and partners
 * who scored are counted in the question). A playing partner who does not own
 * the round gets one row, the full scorecard, where their media and their
 * own scores are.
 */
function Icon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" width={18} height={18} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d={d} />
    </svg>
  );
}
const FLAG = 'M6 21V4M6 5h11l-2.5 3.5L17 12H6';
const GEAR = 'M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7ZM12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1';
const TRASH = 'M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 12.5h9l1-12.5M10 11v5M14 11v5';
const TABLE = 'M4 5.5h16v13H4zM4 10h16M4 14.5h16M9.5 5.5v13';

export default function RoundOptions({ scorecard, owner, anchor, open, onClose, onManage, onFinished, onDeleted }: {
  scorecard: CompleteGolfScorecard;
  /** The round's owner: Finish, Manage, Delete. Otherwise (a playing partner): the full scorecard only. */
  owner: boolean;
  /** Where the three dot key is (px from the window's top and right): from 900 px the menu opens under it. */
  anchor?: { top: number; right: number } | null;
  open: boolean;
  onClose: () => void;
  /** Opens the full scorecard dialog. */
  onManage: () => void;
  onFinished: () => void;
  onDeleted: () => void;
}) {
  const { group_post, participants } = scorecard;
  const [ask, setAsk] = useState<'finish' | 'delete' | null>(null);
  const { endRound, ending } = useEndRound(group_post.id, onFinished);
  const { deleteRound, deleting } = useDeleteRound(group_post.id, onDeleted);
  const sheetRef = useRef<HTMLDivElement>(null);

  // Escape closes; the first row takes the focus when it opens.
  useEffect(() => {
    if (!open) return;
    sheetRef.current?.querySelector<HTMLElement>('button')?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const scored = anyScoreRecorded(participants);
  const partners = countPartnersWithScores(participants, group_post.creator_id);
  const canFinish = owner && group_post.status === 'active';
  const canDelete = owner && group_post.status !== 'completed';
  const row = 'live-stage-option flex h-[52px] w-full items-center gap-3 rounded-[14px] px-4 text-left text-[15px] font-semibold';

  return (
    <>
      {open && (
        <div className="live-stage-sheet-wrap fixed inset-0 z-[55]" data-live-options-open="">
          <button type="button" aria-label="Close the round options" className="live-stage-scrim absolute inset-0 h-full w-full cursor-default" onClick={onClose} tabIndex={-1} />
          <div ref={sheetRef} role="dialog" aria-modal="true" aria-label="Round options" className="live-stage-sheet ea-mech absolute flex flex-col gap-2 px-4 pb-6" style={anchor ? { ['--options-top' as string]: `${anchor.top}px`, ['--options-right' as string]: `${anchor.right}px` } : undefined}>
            <span aria-hidden="true" className="live-stage-grab mx-auto mb-1 mt-2 h-1 w-10 rounded-full" />
            {canFinish && (
              <button type="button" className={row} disabled={ending} onClick={() => { onClose(); setAsk('finish'); }} aria-label="Finish round" data-round-finish="">
                <span className="text-[color:var(--mech-accent-light)]"><Icon d={FLAG} /></span>Finish round
              </button>
            )}
            {owner ? (
              <button type="button" className={row} onClick={() => { onClose(); onManage(); }} data-round-manage="">
                <span className="text-[color:var(--mech-accent-light)]"><Icon d={GEAR} /></span>Manage round
              </button>
            ) : (
              <button type="button" className={row} onClick={() => { onClose(); onManage(); }} data-round-full-card="">
                <span className="text-[color:var(--mech-accent-light)]"><Icon d={TABLE} /></span>Full scorecard
              </button>
            )}
            {canDelete && (
              <button type="button" className={`${row} live-stage-option-delete`} disabled={deleting} onClick={() => { onClose(); setAsk('delete'); }} aria-label="Delete round" data-round-delete="">
                <Icon d={TRASH} />Delete round
              </button>
            )}
            <button type="button" className="ea-mech-btn h-[46px] w-full rounded-[14px] text-[15px] font-semibold text-[color:var(--mech-accent-light)]" onClick={onClose} data-round-options-cancel="">
              Cancel
            </button>
          </div>
        </div>
      )}

      <ConfirmModal
        isOpen={ask === 'finish'}
        title={COPY.FORMS.FINISH_ROUND_TITLE}
        message={COPY.FORMS.FINISH_ROUND_CONFIRM}
        confirmText={COPY.FORMS.FINISH_ROUND_ACTION}
        confirmButtonClass="bg-brand hover:bg-brand-hover"
        onConfirm={() => { setAsk(null); void endRound(); }}
        onCancel={() => setAsk(null)}
      />
      <ConfirmModal
        isOpen={ask === 'delete'}
        title={COPY.FORMS.DELETE_ROUND_TITLE}
        message={
          /* The round card's own words (SharedRoundQuickView), for a casual round. */
          !scored
            ? COPY.FORMS.DELETE_ROUND_CONFIRM
            : partners > 0
              ? COPY.FORMS.DISCARD_ROUND_CONFIRM_PARTNERS(partners)
              : COPY.FORMS.DISCARD_ROUND_CONFIRM
        }
        confirmText={COPY.FORMS.DELETE_ROUND_ACTION}
        onConfirm={() => { setAsk(null); void deleteRound(); }}
        onCancel={() => setAsk(null)}
      />
    </>
  );
}
