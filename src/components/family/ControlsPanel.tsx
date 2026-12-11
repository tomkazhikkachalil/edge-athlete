'use client';

import { useCallback, useEffect, useState } from 'react';
import ConfirmModal from '@/components/ConfirmModal';
import { useToast } from '@/components/Toast';
import FaIcon from '@/components/FaIcon';
import { faEye } from '@/lib/icons/fa/eye';
import {
  CONTROL_PRESETS,
  CONTROL_ROWS,
  GUARDIAN_LINE,
  LEVEL_LABEL,
  PRESETS,
  PRESET_LABEL,
  ROW_LABEL,
  athleteLine,
  commentModerationFor,
  levelsFor,
  presetOf,
  type ControlLevel,
  type ControlPreset,
  type Controls,
} from '@/lib/family/controls';
import { CARD, Eyebrow, Lamp, type Tone } from './ui';

/**
 * Family console, screen 8 (docs/specs/family-console.md, Phase 2): how
 * involved the guardian is, per athlete. Quick set on top, then five rows of
 * a three-way choice. Every change saves at once through
 * /api/guardian/athletes/[id]/controls — the one writer.
 */

export const LEVEL_TONE: Record<ControlLevel, Tone> = { together: 'brand', heads_up: 'warn', their_own: 'ok' };

const PRESET_BLURB: Record<ControlPreset, string> = {
  close: 'You are part of everything. Private profile, no messages.',
  growing: 'They post and comment, you get a heads up. Private profile, mutual fans can message.',
  ready: 'Mostly their own. Public profile, fans can message.',
};

interface ControlsPayload {
  controls: Controls;
  suggested: ControlPreset;
  saved: boolean;
  /** 338: the guardian allows weight suggestions in the gym for this athlete. */
  weightSuggestions?: boolean;
  /** 339: visitors see this athlete's age (the number, never the birth date). */
  showAge?: boolean;
  /** The athlete's age, worked out by the route: used when the page did not pass one. */
  age?: number | null;
  updatedAt: string | null;
  updatedByName: string | null;
  visibility: string | null;
  messagingPermission: string | null;
  visibilityHeld?: boolean;
}

export interface SafetySync {
  visibility?: string | null;
  messaging_permission?: string | null;
  comment_moderation?: 'held' | 'instant';
}

export function Legend({ own = 'Their own' }: { own?: string }) {
  return (
    <p className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs text-muted">
      <span className="inline-flex items-center gap-1.5"><Lamp tone="brand" />Together</span>
      <span className="inline-flex items-center gap-1.5"><Lamp tone="warn" />Heads up</span>
      <span className="inline-flex items-center gap-1.5"><Lamp tone="ok" />{own}</span>
    </p>
  );
}

export default function ControlsPanel({
  athleteId,
  firstName,
  age,
  guardianFirstName,
  canEdit,
  visibility,
  messagingPermission,
  onSafetyChanged,
  presetCardsOnly = false,
  onPresetApplied,
  held = false,
  onBusyChange,
}: {
  athleteId: string;
  firstName: string;
  age: number | null;
  guardianFirstName: string;
  /** False for a view-only seat. */
  canEdit: boolean;
  /** The page's live values, so the Quick set follows a change made in the folds below. */
  visibility: string | null;
  messagingPermission: string | null;
  /** Tell the page what else changed (a preset also sets who sees and who can message). */
  onSafetyChanged: (patch: SafetySync) => void;
  /** Setup step 4: only the three preset cards. */
  presetCardsOnly?: boolean;
  onPresetApplied?: (preset: ControlPreset) => void;
  /** The page is saving one of the same settings (who sees, who can message, comments): wait for it. */
  held?: boolean;
  /** Tell the page a save here is in flight, so its own switches wait too. */
  onBusyChange?: (busy: boolean) => void;
}) {
  const { showError, showNotice } = useToast();
  const [data, setData] = useState<ControlsPayload | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  // One busy state for both writers of the same settings (Dec 8 2026): a
  // preset here and a switch on the page could cross on the wire.
  const blocked = busy || held;
  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);
  const [confirmPreset, setConfirmPreset] = useState<ControlPreset | null>(null);
  const [asAthlete, setAsAthlete] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const res = await fetch(`/api/guardian/athletes/${athleteId}/controls`, { cache: 'no-store' });
      if (!res.ok) throw new Error();
      setData((await res.json()) as ControlsPayload);
    } catch {
      setFailed(true);
    }
  }, [athleteId]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount; state lands after the await
    void load();
  }, [load]);

  /** A switch of its own (weight suggestions, the age): one change through the same route; put back if the save is refused. */
  const saveSwitch = async (key: 'weightSuggestions' | 'showAge', on: boolean) => {
    if (!data || blocked || !canEdit) return;
    const before = data;
    setData({ ...data, [key]: on });
    setBusy(true);
    try {
      const res = await fetch(`/api/guardian/athletes/${athleteId}/controls`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [key]: on }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Could not save the change');
      setData(json as ControlsPayload);
    } catch (e) {
      setData(before);
      showError('Not saved', e instanceof Error ? e.message : 'Please try again');
    } finally {
      setBusy(false);
    }
  };

  const save = async (body: { rows?: Partial<Controls>; preset?: ControlPreset }, optimistic?: Controls) => {
    if (!data || blocked || !canEdit) return;
    const before = data;
    if (optimistic) setData({ ...data, controls: optimistic });
    setBusy(true);
    try {
      const res = await fetch(`/api/guardian/athletes/${athleteId}/controls`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Could not save the change');
      const next = json as ControlsPayload;
      setData(next);
      // Co-managers (327): the change loosens a row and the family asked
      // that both guardians agree. Nothing was saved; the other is asked.
      if ((json as { waiting?: boolean }).waiting) {
        showNotice('Sent to the other guardian', 'Nothing changes until they agree.');
        return;
      }
      onSafetyChanged({
        visibility: next.visibility,
        messaging_permission: next.messagingPermission,
        comment_moderation: commentModerationFor(next.controls.comments),
      });
      if (body.preset) {
        if (next.visibilityHeld) {
          showNotice(`${PRESET_LABEL[body.preset]} is set, but the profile stays private`, `${firstName}'s profile can go public once consent is approved.`);
        }
        onPresetApplied?.(body.preset);
      }
    } catch (e) {
      setData(before);
      showError('Not saved', e instanceof Error ? e.message : 'Please try again');
    } finally {
      setBusy(false);
    }
  };

  if (failed) {
    return (
      <div className={`${CARD} mb-4 px-4 py-4 text-sm text-secondary`} data-family-controls="error">
        Controls could not be loaded.{' '}
        <button type="button" onClick={() => void load()} className="font-semibold text-brand-fg">Try again</button>
      </div>
    );
  }
  if (!data) {
    return <div className={`${CARD} mb-4 h-40 animate-pulse`} data-family-controls="loading" aria-hidden="true" />;
  }

  const preset = presetOf(data.controls, visibility ?? data.visibility, messagingPermission ?? data.messagingPermission);
  const knownAge = age ?? data.age ?? null;
  const suggestion = knownAge !== null ? `Suggested for ${knownAge}: ${PRESET_LABEL[data.suggested]}` : `Suggested: ${PRESET_LABEL[data.suggested]}`;

  const confirm = confirmPreset && (
    <ConfirmModal
      isOpen
      title={`Set ${firstName} to ${PRESET_LABEL[confirmPreset]}?`}
      message={`${PRESET_BLURB[confirmPreset]} This changes all five rows, who sees ${firstName} and who can message. You can change any of them afterwards.`}
      confirmText={`Set ${PRESET_LABEL[confirmPreset]}`}
      cancelText="Not now"
      confirmButtonClass="bg-brand hover:bg-brand-hover"
      onConfirm={() => {
        const p = confirmPreset;
        setConfirmPreset(null);
        void save({ preset: p }, PRESETS[p].controls);
      }}
      onCancel={() => setConfirmPreset(null)}
    />
  );

  if (presetCardsOnly) {
    return (
      <div className="flex flex-col gap-3" data-family-controls="setup">
        <p className="text-sm text-secondary">{suggestion}. You can change this any time.</p>
        {CONTROL_PRESETS.map(key => (
          <button
            key={key}
            type="button"
            disabled={blocked || !canEdit}
            aria-pressed={preset === key}
            onClick={() => void save({ preset: key }, PRESETS[key].controls)}
            data-family-preset={key}
            className={`${CARD} px-4 py-3 text-left transition-colors disabled:opacity-60 ${preset === key ? '!border-brand bg-brand-soft' : ''}`}
          >
            <span className="flex items-center gap-2 text-base font-bold text-primary">
              {PRESET_LABEL[key]}
              {data.suggested === key && <span className="rounded-md bg-brand-soft px-1.5 py-0.5 text-[11px] font-bold text-brand-fg-strong">Suggested</span>}
            </span>
            <span className="mt-0.5 block text-sm text-secondary">{PRESET_BLURB[key]}</span>
          </button>
        ))}
      </div>
    );
  }

  return (
    <div className="mb-4 flex flex-col gap-3" data-family-controls="ready">
      {/* Quick set */}
      <div className={`${CARD} px-4 py-3`}>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <Eyebrow>Quick set</Eyebrow>
          <span className="text-xs text-muted">{suggestion}</span>
        </div>
        <div className="grid grid-cols-3 gap-2" role="group" aria-label="Quick set">
          {CONTROL_PRESETS.map(key => (
            <button
              key={key}
              type="button"
              disabled={blocked || !canEdit}
              aria-pressed={preset === key}
              onClick={() => (preset === key ? undefined : setConfirmPreset(key))}
              data-family-preset={key}
              className={`min-h-[44px] rounded-xl border px-1 text-xs font-bold uppercase tracking-[0.08em] transition-colors disabled:opacity-60 ${
                preset === key ? 'border-brand bg-brand-soft text-brand-fg-strong' : 'border-border-strong text-muted hover:text-primary'
              }`}
            >
              {PRESET_LABEL[key]}
            </button>
          ))}
        </div>
        <p className="mt-2 text-xs text-muted" data-family-preset-current={preset ?? 'custom'}>
          {preset ? PRESET_BLURB[preset] : 'Custom: your own mix of the rows below.'}
        </p>
      </div>

      {/* You and [Athlete] */}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-1 pt-1">
        <Eyebrow>You and {firstName}</Eyebrow>
        <button
          type="button"
          aria-pressed={asAthlete}
          onClick={() => setAsAthlete(v => !v)}
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-border-strong px-2.5 text-xs font-semibold text-secondary hover:bg-surface-muted"
          data-family-athlete-view=""
        >
          <FaIcon icon={faEye} className="text-[11px]" />
          {asAthlete ? 'Back to your view' : `${firstName} sees this`}
        </button>
      </div>
      <Legend />

      {CONTROL_ROWS.map(row => {
        const level = data.controls[row];
        return (
          <div key={row} className={`${CARD} px-4 py-3`} data-family-control-row={row} data-level={level}>
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
              <span className="inline-flex items-center gap-2 text-sm font-bold text-primary">
                <Lamp tone={LEVEL_TONE[level]} />
                {ROW_LABEL[row]}
              </span>
              <span className="text-xs text-muted">
                {asAthlete ? athleteLine(row, level, guardianFirstName) : GUARDIAN_LINE[row][level]}
              </span>
            </div>
            {!asAthlete && (
              <div role="radiogroup" aria-label={ROW_LABEL[row]} className="grid gap-1 rounded-xl border border-border bg-surface-sunken p-1" style={{ gridTemplateColumns: `repeat(${levelsFor(row).length}, minmax(0, 1fr))` }}>
                {levelsFor(row).map(option => (
                  <button
                    key={option}
                    type="button"
                    role="radio"
                    aria-checked={level === option}
                    disabled={blocked || !canEdit}
                    onClick={() => (level === option ? undefined : void save({ rows: { [row]: option } }, { ...data.controls, [row]: option }))}
                    className={`min-h-[40px] rounded-lg border px-1 text-sm font-semibold transition-colors disabled:opacity-60 ${
                      level === option ? 'border-brand bg-surface-raised text-brand-fg-strong' : 'border-transparent text-muted hover:text-primary'
                    }`}
                  >
                    {LEVEL_LABEL[option]}
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })}
      {/* Weight suggestions (338, Tom Dec 10 2026): one switch of its own, off by default. Not a level: the quick sets
          leave it alone. Said in words, never by the switch's colour alone. */}
      {!asAthlete && (
        <div className={`${CARD} px-4 py-3`} data-family-weight-suggestions={data.weightSuggestions ? 'on' : 'off'}>
          <Eyebrow>Gym</Eyebrow>
          <div className="mt-2 flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold text-primary">Weight suggestions</p>
              <p className="text-xs text-muted" data-family-weight-suggestions-line="">
                {data.weightSuggestions
                  ? `Allowed. ${firstName} does a short test in a workout first, then the app suggests the weight for the next set. ${firstName} can switch them off.`
                  : `Off. The app does not suggest weights to ${firstName}.`}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={!!data.weightSuggestions}
              aria-label={`Allow weight suggestions for ${firstName}`}
              disabled={blocked || !canEdit}
              onClick={() => void saveSwitch('weightSuggestions', !data.weightSuggestions)}
              data-family-weight-suggestions-switch=""
              className={`relative h-7 w-12 shrink-0 rounded-full border transition-colors disabled:opacity-60 ${data.weightSuggestions ? 'border-brand bg-brand' : 'border-border-strong bg-surface-sunken'}`}
            >
              <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${data.weightSuggestions ? 'left-6' : 'left-0.5'}`} />
            </button>
          </div>
        </div>
      )}
      {/* The age (339, Tom Dec 10 2026): a visitor sees a child's age only when a guardian turns this on, and then the
          number only. Off by default; a switch of its own, like the one above. */}
      {!asAthlete && (
        <div className={`${CARD} px-4 py-3`} data-family-show-age={data.showAge ? 'on' : 'off'}>
          <Eyebrow>Profile</Eyebrow>
          <div className="mt-2 flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold text-primary">Show age</p>
              <p className="text-xs text-muted" data-family-show-age-line="">
                {data.showAge
                  ? `Shown. People who can see ${firstName}'s profile see their age${knownAge !== null ? ` (${knownAge})` : ''}. The birth date is never shown.`
                  : `Hidden. Only you and ${firstName} see their age.`}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={!!data.showAge}
              aria-label={`Show ${firstName}'s age on their profile`}
              disabled={blocked || !canEdit}
              onClick={() => void saveSwitch('showAge', !data.showAge)}
              data-family-show-age-switch=""
              className={`relative h-7 w-12 shrink-0 rounded-full border transition-colors disabled:opacity-60 ${data.showAge ? 'border-brand bg-brand' : 'border-border-strong bg-surface-sunken'}`}
            >
              <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${data.showAge ? 'left-6' : 'left-0.5'}`} />
            </button>
          </div>
        </div>
      )}
      {asAthlete && (
        <p className="px-1 text-center text-xs text-muted">
          This is what {firstName} sees in their Settings, with an Ask button on each row.
        </p>
      )}
      {!asAthlete && data.controls.chats_adults === 'together' && (
        <p className="px-1 text-xs text-muted">
          Chats with adults: an adult and {firstName} only chat with you in the chat, whoever writes first. A group chat with an adult in it opens
          for {firstName} once you join, and you see the whole group. This is true for adults {firstName} follows too. You only see chats you
          have joined. Chats between kids are never shown to you.
        </p>
      )}
      {data.saved && data.updatedAt && (
        <p className="px-1 text-xs text-muted">
          Last changed {new Date(data.updatedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
          {data.updatedByName ? ` by ${data.updatedByName}` : ''}.
        </p>
      )}
      {confirm}
    </div>
  );
}
