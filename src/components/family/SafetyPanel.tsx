'use client';

// Family console, Phase 6a (docs/specs/family-console.md, screens 8 and 14):
// Lock now (hold to lock, tap to unlock), club-verified adults, quiet hours.
// One request each to /api/guardian/athletes/[id]/safety, the one writer.

import { useCallback, useEffect, useRef, useState } from 'react';
import { useToast } from '@/components/Toast';
import { CLUB_VERIFIED_LABEL, CLUB_VERIFIED_LINE, LOCK_EFFECTS, quietLine, type ClubVerifiedSetting, type QuietHours } from '@/lib/family/safety';
import { BTN_GHOST, BTN_PRIMARY, CARD, Eyebrow } from './ui';

interface SafetyData {
  locked: { at: string; byName: string | null } | null;
  unlockWaiting: { mine: boolean } | null;
  clubVerified: ClubVerifiedSetting;
  quiet: QuietHours | null;
  visibility: string | null;
  messagingPermission: string | null;
}

const HOLD_MS = 2000;
const RING = 2 * Math.PI * 44;

export default function SafetyPanel({
  athleteId,
  firstName,
  part,
  canEdit,
  onProfileChanged,
}: {
  athleteId: string;
  firstName: string;
  /** `lock`: the dial, above Controls. `rows`: the two settings, below them. */
  part: 'lock' | 'rows';
  canEdit: boolean;
  /** The lock moved who sees the profile and who can message. */
  onProfileChanged?: (patch: { visibility: string | null; messaging_permission: string | null }) => void;
}) {
  const { showError, showNotice } = useToast();
  const [data, setData] = useState<SafetyData | null>(null);
  const [busy, setBusy] = useState(false);
  const [holding, setHolding] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [editingQuiet, setEditingQuiet] = useState(false);
  const [start, setStart] = useState('21:00');
  const [end, setEnd] = useState('07:00');

  const url = `/api/guardian/athletes/${athleteId}/safety`;
  const take = useCallback((next: SafetyData) => {
    setData(next);
    if (next.quiet) {
      setStart(next.quiet.start);
      setEnd(next.quiet.end);
    }
  }, []);
  const load = useCallback(async () => {
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (res.ok) take((await res.json()) as SafetyData);
    } catch {
      // The panel stays hidden; Controls above it still work.
    }
  }, [url, take]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount; state lands after the await
    void load();
  }, [load]);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const send = async (method: 'POST' | 'PATCH', body: unknown): Promise<(SafetyData & { waiting?: boolean }) | null> => {
    if (busy || !canEdit) return null;
    setBusy(true);
    try {
      const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Could not save the change');
      take(json as SafetyData);
      return json as SafetyData & { waiting?: boolean };
    } catch (e) {
      showError(e instanceof Error ? e.message : 'Could not save the change');
      return null;
    } finally {
      setBusy(false);
    }
  };

  const setLock = async (action: 'lock' | 'unlock') => {
    const next = await send('POST', { action });
    if (!next) return;
    onProfileChanged?.({ visibility: next.visibility, messaging_permission: next.messagingPermission });
    if (action === 'lock') showNotice(`${firstName}'s account is locked.`);
    else if (next.waiting) showNotice('Sent to the other guardian. It unlocks when they agree.');
    else showNotice(`${firstName}'s account is unlocked. Settings are back to how they were.`);
  };

  const stopHold = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setHolding(false);
  };
  const startHold = () => {
    if (!canEdit || busy || data?.locked || timer.current) return;
    setHolding(true);
    timer.current = setTimeout(() => {
      timer.current = null;
      setHolding(false);
      void setLock('lock');
    }, HOLD_MS);
  };

  if (!data) return null;

  if (part === 'lock') {
    const locked = !!data.locked;
    return (
      <div className={`${CARD} mb-3 flex flex-wrap items-center gap-4 px-4 py-4 ${locked ? '!border-danger-border' : ''}`} data-family-lock={locked ? 'locked' : 'open'}>
        <button
          type="button"
          disabled={!canEdit || busy || (locked && !!data.unlockWaiting)}
          aria-label={locked ? `Unlock ${firstName}'s account` : `Hold for two seconds to lock ${firstName}'s account`}
          aria-pressed={locked}
          onPointerDown={locked ? undefined : startHold}
          onPointerUp={stopHold}
          onPointerLeave={stopHold}
          onPointerCancel={stopHold}
          onKeyDown={e => {
            if (!locked && !e.repeat && (e.key === ' ' || e.key === 'Enter')) startHold();
          }}
          onKeyUp={stopHold}
          onClick={locked ? () => void setLock('unlock') : undefined}
          onContextMenu={e => e.preventDefault()}
          data-family-lock-dial=""
          className="relative grid h-24 w-24 shrink-0 touch-none select-none place-items-center rounded-full disabled:opacity-60"
        >
          <svg viewBox="0 0 100 100" className="absolute inset-0 h-full w-full -rotate-90" aria-hidden="true">
            <circle cx="50" cy="50" r="44" fill="none" strokeWidth="6" className="stroke-border-strong" />
            <circle
              cx="50" cy="50" r="44" fill="none" strokeWidth="6" strokeLinecap="round"
              className="stroke-danger"
              strokeDasharray={RING}
              strokeDashoffset={locked || holding ? 0 : RING}
              style={{ transition: holding ? `stroke-dashoffset ${HOLD_MS}ms linear` : 'stroke-dashoffset 150ms ease-out' }}
            />
          </svg>
          <span className={`text-xs font-bold uppercase tracking-[0.1em] ${locked ? 'text-danger-fg' : 'text-primary'}`}>{locked ? 'Locked' : holding ? 'Keep holding' : 'Lock now'}</span>
        </button>
        <div className="min-w-0 flex-1 basis-48">
          <Eyebrow>Lock now</Eyebrow>
          {locked ? (
            <>
              <p className="mt-1 text-sm font-semibold text-primary">
                {data.locked?.byName ? `${data.locked.byName} locked ${firstName}'s account.` : `${firstName}'s account is locked.`}
              </p>
              <p className="mt-0.5 text-xs text-muted" data-family-lock-note="">
                {data.unlockWaiting
                  ? data.unlockWaiting.mine ? 'Waiting for the other guardian to agree to unlock.' : 'The other guardian asked to unlock. Answer it in Needs you.'
                  : 'Tap to unlock. Settings go back to how they were.'}
              </p>
            </>
          ) : (
            <>
              <p className="mt-1 text-sm text-secondary">Hold for two seconds to freeze {firstName}&rsquo;s account.</p>
              <ul className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted">
                {LOCK_EFFECTS.map(line => <li key={line}>{line}</li>)}
              </ul>
            </>
          )}
        </div>
      </div>
    );
  }

  const tz = (() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    } catch {
      return 'UTC';
    }
  })();

  return (
    <div className="mb-4 flex flex-col gap-3" data-family-safety="ready">
      <div className={`${CARD} px-4 py-3`}>
        <Eyebrow>Club verified adults</Eyebrow>
        <p className="mt-1 text-xs text-muted">Coaches and staff at a club {firstName} is on the roster of. You are in the chat either way.</p>
        <div className="mt-2 grid grid-cols-2 gap-2" role="group" aria-label="Club verified adults">
          {(['ask', 'pre_approved'] as const).map(key => (
            <button
              key={key}
              type="button"
              disabled={!canEdit || busy}
              aria-pressed={data.clubVerified === key}
              onClick={() => (data.clubVerified === key ? undefined : void send('PATCH', { clubVerified: key }))}
              data-family-club-verified={key}
              className={`min-h-[44px] rounded-xl border px-2 text-sm font-semibold transition-colors disabled:opacity-60 ${
                data.clubVerified === key ? 'border-brand bg-brand-soft text-brand-fg-strong' : 'border-border-strong text-muted hover:text-primary'
              }`}
            >
              {CLUB_VERIFIED_LABEL[key]}
            </button>
          ))}
        </div>
        <p className="mt-2 text-xs text-muted">{CLUB_VERIFIED_LINE[data.clubVerified]}.</p>
      </div>

      <div className={`${CARD} px-4 py-3`} data-family-quiet={data.quiet ? 'on' : 'off'}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <Eyebrow>Quiet hours</Eyebrow>
            <p className="mt-1 text-sm font-semibold text-primary" data-family-quiet-line="">{quietLine(data.quiet, false)}</p>
          </div>
          {canEdit && !editingQuiet && (
            <button type="button" className={BTN_GHOST} onClick={() => setEditingQuiet(true)} data-family-quiet-edit="">
              {data.quiet ? 'Change' : 'Set'}
            </button>
          )}
        </div>
        <p className="mt-1 text-xs text-muted">
          Messages to {firstName} wait until quiet hours end. Yours always get through, and {firstName} can still write.
        </p>
        {editingQuiet && (
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 text-xs text-muted">
              Starts
              <input type="time" value={start} onChange={e => setStart(e.target.value)} className="min-h-[44px] rounded-xl border border-border-strong bg-surface px-3 text-base text-primary" data-family-quiet-start="" />
            </label>
            <label className="flex flex-col gap-1 text-xs text-muted">
              Ends
              <input type="time" value={end} onChange={e => setEnd(e.target.value)} className="min-h-[44px] rounded-xl border border-border-strong bg-surface px-3 text-base text-primary" data-family-quiet-end="" />
            </label>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={BTN_PRIMARY}
                disabled={busy || !start || !end || start === end}
                onClick={async () => {
                  if (await send('PATCH', { quiet: { start, end, tz } })) setEditingQuiet(false);
                }}
                data-family-quiet-save=""
              >
                Save
              </button>
              {data.quiet && (
                <button
                  type="button"
                  className={BTN_GHOST}
                  disabled={busy}
                  onClick={async () => {
                    if (await send('PATCH', { quiet: null })) setEditingQuiet(false);
                  }}
                  data-family-quiet-off=""
                >
                  Turn off
                </button>
              )}
              <button type="button" className={BTN_GHOST} onClick={() => setEditingQuiet(false)}>Cancel</button>
            </div>
            <p className="w-full text-xs text-muted">Times are in {tz.replace(/_/g, ' ')}.</p>
          </div>
        )}
      </div>
    </div>
  );
}
