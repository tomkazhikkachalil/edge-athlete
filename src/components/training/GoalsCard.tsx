'use client';

import { useMemo, useState } from 'react';
import { Minus, Plus, X } from 'lucide-react';
import ConfirmModal from '@/components/ConfirmModal';
import {
  GOAL_KINDS,
  MAX_ACTIVE_GOALS,
  checkTarget,
  formatGoalValue,
  goalProgress,
  goalReached,
  goalStatusLine,
  goalTitle,
  goalsForCard,
  steppedTarget,
  suggestedTarget,
  type GoalKind,
  type GoalOption,
  type TrainingGoal,
} from '@/lib/training/goals';
import TrainingCard, { TrainingCardError, TrainingCardSkeleton, useCardLoad } from './TrainingCard';

/**
 * Progress → Goals (Training tab redesign, Task F, Dec 15 2026). Up to three
 * active goals, each a bar from where the athlete was the day the goal was
 * made to its target, then the ones reached ("Reached") until removed. Goals
 * are the athlete's alone: this card is drawn on the athlete's side only (the
 * athlete, or a full guardian who reads and changes nothing), and the route
 * answers nobody else.
 *
 * "Add goal" is a step inside the card: what the goal is for (a lift, a
 * fitness test, body weight, workouts a week), the item, a target on plus and
 * minus keys, an optional date, and a bar of now against the target.
 */

interface Answer {
  goals: TrainingGoal[];
  options: GoalOption[];
  activeCount: number;
}

/** The reader's Monday, 00:00 in their own time zone: "workouts a week" counts from it. */
function mondayIso(): string {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.toISOString();
}

const dayLabel = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};
const todayKey = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export default function GoalsCard({ profileId, canEdit, reloadKey }: { profileId: string; /** The athlete themself: a guardian reads only. */ canEdit: boolean; reloadKey: number }) {
  const [mine, setMine] = useState(0);
  const [weekStart] = useState(mondayIso);
  const { load, retry } = useCardLoad<Answer>(`/api/training/goals?profileId=${profileId}&weekStart=${encodeURIComponent(weekStart)}`, reloadKey + mine);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<TrainingGoal | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');

  if (load.status === 'loading') return <TrainingCardSkeleton rows={3} />;
  if (load.status === 'error') return <TrainingCardError what="Goals" onRetry={retry} />;
  const shown = goalsForCard(load.data.goals);
  // A guardian with nothing to read gets no card at all.
  if (!canEdit && shown.length === 0) return null;
  const atCap = load.data.activeCount >= MAX_ACTIVE_GOALS;

  const remove = async () => {
    if (!removing) return;
    setBusy(true);
    setFailed('');
    try {
      const res = await fetch(`/api/training/goals/${removing.id}`, { method: 'DELETE', credentials: 'include' });
      if (!res.ok) throw new Error(String(res.status));
      setMine(n => n + 1);
    } catch {
      setFailed('The goal could not be removed. Try again.');
    } finally {
      setBusy(false);
      setRemoving(null);
    }
  };

  if (adding) {
    return (
      <NewGoal
        options={load.data.options}
        weekStart={weekStart}
        onClose={() => setAdding(false)}
        onSaved={() => {
          setAdding(false);
          setMine(n => n + 1);
        }}
      />
    );
  }

  return (
    <TrainingCard heading="Goals" data-training-goals={shown.length}>
      {shown.length === 0 ? (
        <p className="text-sm" style={{ color: 'var(--mech-label)' }} data-goals-empty="">No goal yet</p>
      ) : (
        <ul className="space-y-3">
          {shown.map(goal => {
            const reached = goal.state === 'reached' || goalReached(goal.targetValue, goal.current, goal.lowerIsBetter);
            const percent = reached ? 100 : goalProgress(goal.startValue, goal.targetValue, goal.current);
            return (
              <li key={goal.id} data-goal={goal.id} data-goal-state={reached ? 'reached' : 'active'} data-goal-kind={goal.kind}>
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-sm font-semibold" data-goal-title="">{goalTitle(goal)}</span>
                  <span className="ea-mech-readout shrink-0 text-sm" data-goal-target="">{formatGoalValue(goal.targetValue, goal.unit)}</span>
                  {canEdit && (
                    <button type="button" onClick={() => setRemoving(goal)} className="-my-2 -mr-2 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full" style={{ color: 'var(--mech-label)' }} aria-label={`Remove the goal for ${goalTitle(goal)}`} data-goal-remove="">
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  )}
                </div>
                <div className="mt-1 h-2 overflow-hidden rounded-full" style={{ backgroundColor: 'var(--gym-track)' }} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-label={`${goalTitle(goal)}: ${percent}% of the way`} data-goal-bar={percent}>
                  <div className="h-full rounded-full" style={{ width: `${percent}%`, backgroundColor: reached ? 'var(--mech-gold)' : 'var(--gym-primary)' }} />
                </div>
                <div className="mt-1 flex flex-wrap justify-between gap-x-3 text-xs" style={{ color: 'var(--mech-label)' }}>
                  <span data-goal-status="" style={reached ? { color: 'var(--mech-gold-text)', fontWeight: 700 } : undefined}>{reached ? 'Reached' : goalStatusLine(goal)}</span>
                  <span data-goal-now="">
                    {goal.current === null ? 'Nothing recorded yet' : `Now ${formatGoalValue(goal.current, goal.unit)}`}
                    {goal.targetDate && !reached ? ` · by ${dayLabel(goal.targetDate)}` : ''}
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {failed && <p className="mt-2 text-sm" style={{ color: 'var(--mech-danger-text)' }} role="alert">{failed}</p>}
      {canEdit && (
        <>
          <button type="button" onClick={() => setAdding(true)} disabled={atCap} className="ea-gym-key mt-3 inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-full px-4 text-sm font-semibold disabled:opacity-40" data-goal-add="">
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add goal
          </button>
          {atCap && <p className="mt-2 text-xs" style={{ color: 'var(--mech-label)' }} data-goal-cap="">{MAX_ACTIVE_GOALS} goals at a time. Remove one to add another.</p>}
        </>
      )}
      <ConfirmModal
        isOpen={removing !== null}
        title="Remove this goal?"
        message={removing ? `The goal for ${goalTitle(removing)} leaves this card. Your workouts, bests and weigh-ins stay as they are.` : ''}
        confirmText={busy ? 'Removing…' : 'Remove'}
        cancelText="Keep it"
        onConfirm={remove}
        onCancel={() => setRemoving(null)}
        overlayZClass="z-[60]"
      />
    </TrainingCard>
  );
}

function NewGoal({ options, weekStart, onClose, onSaved }: { options: GoalOption[]; weekStart: string; onClose: () => void; onSaved: () => void }) {
  const [kind, setKind] = useState<GoalKind>('lift');
  const ofKind = useMemo(() => options.filter(o => o.kind === kind && !o.taken), [options, kind]);
  const [itemRef, setItemRef] = useState<string | null>(null);
  const option = ofKind.find(o => o.itemRef === itemRef) ?? ofKind[0] ?? null;
  // The target the athlete set by hand for this item; until then, one step past where they are.
  const [typed, setTyped] = useState<{ key: string; value: number } | null>(null);
  const [date, setDate] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const optionKey = option ? `${option.kind}:${option.itemRef ?? ''}` : '';
  const start = option ? (option.kind === 'workouts_per_week' ? 0 : option.current ?? 0) : 0;
  const first = !option ? 0 : option.kind === 'workouts_per_week' ? 3 : option.kind === 'body_weight' ? option.current ?? 0 : suggestedTarget(start, option.unit, option.lowerIsBetter);
  const target = typed && typed.key === optionKey ? typed.value : first;
  const taken = options.some(o => o.kind === kind && o.taken) && ofKind.length === 0;
  const needsValue = option !== null && option.kind === 'body_weight' && option.current === null;
  const check = option && !needsValue ? checkTarget(option.kind, start, target, option.lowerIsBetter) : null;
  // The bar previews now against the target (for a time to beat, the target against now).
  const preview = !option || option.current === null || target <= 0 ? 0 : Math.round(Math.min(100, Math.max(0, (option.lowerIsBetter || (option.kind === 'body_weight' && target < option.current) ? target / option.current : option.current / target) * 100)));

  const save = async () => {
    if (!option || !check?.ok) return;
    setSaving(true);
    setError('');
    try {
      const res = await fetch('/api/training/goals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ kind: option.kind, itemRef: option.itemRef, targetValue: target, targetDate: date || null, weekStart }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) return setError(body.error || 'The goal could not be saved. Try again.');
      onSaved();
    } catch {
      setError('The goal could not be saved. Try again.');
    } finally {
      setSaving(false);
    }
  };

  const step = 'ea-gym-key inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full disabled:opacity-40';
  return (
    <TrainingCard
      heading="New goal"
      trailing={
        <button type="button" onClick={onClose} className="-my-3 -mr-2 inline-flex h-11 w-11 items-center justify-center rounded-full" style={{ color: 'var(--mech-label)' }} aria-label="Close without adding a goal" data-goal-new-close="">
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      }
      data-goal-new={kind}
    >
      <div className="grid grid-cols-2 gap-2" role="group" aria-label="What the goal is for">
        {GOAL_KINDS.map(k => (
          <button key={k.id} type="button" aria-pressed={kind === k.id} onClick={() => { setKind(k.id); setItemRef(null); setError(''); }} className="ea-gym-key min-h-[44px] rounded-full px-2 text-sm font-semibold" data-goal-kind-key={k.id}>
            {k.label}
          </button>
        ))}
      </div>

      {!option ? (
        <p className="mt-3 text-sm" style={{ color: 'var(--mech-label)' }} data-goal-new-none="">
          {taken ? 'You already have a goal for that. Remove it to set a new one.' : kind === 'lift' ? 'Log a lift first, then set a goal for it.' : kind === 'test' ? 'Record a fitness test first, then set a goal for it.' : 'Nothing to set a goal for yet.'}
        </p>
      ) : needsValue ? (
        <p className="mt-3 text-sm" style={{ color: 'var(--mech-label)' }} data-goal-new-none="">Weigh in first, then set a goal for your weight.</p>
      ) : (
        <>
          {(kind === 'lift' || kind === 'test') && (
            <label className="mt-3 block">
              <span className="ea-mech-micro block">{kind === 'lift' ? 'Lift' : 'Fitness test'}</span>
              <span className="ea-gym-well mt-2 flex h-[48px] items-center rounded-[14px] px-3">
                <select value={option.itemRef ?? ''} onChange={e => { setItemRef(e.target.value); setError(''); }} className="ea-mech-slot-input w-full bg-transparent text-base" data-goal-item="">
                  {ofKind.map(o => (
                    <option key={o.itemRef} value={o.itemRef ?? ''}>{o.name}</option>
                  ))}
                </select>
              </span>
            </label>
          )}

          <div className="mt-3">
            <span className="ea-mech-micro block">Target</span>
            <div className="mt-2 flex items-center justify-between gap-3" role="group" aria-label="Target">
              <button type="button" onClick={() => setTyped({ key: optionKey, value: steppedTarget(target, option.unit, -1) })} className={step} aria-label="Lower the target" data-goal-target-down="">
                <Minus className="h-4 w-4" aria-hidden="true" />
              </button>
              <span className="ea-mech-readout text-2xl" data-goal-new-target="">{formatGoalValue(target, option.unit)}</span>
              <button type="button" onClick={() => setTyped({ key: optionKey, value: steppedTarget(target, option.unit, 1) })} className={step} aria-label="Raise the target" data-goal-target-up="">
                <Plus className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="mt-3 h-2 overflow-hidden rounded-full" style={{ backgroundColor: 'var(--gym-track)' }} aria-hidden="true" data-goal-preview={preview}>
              <div className="h-full rounded-full" style={{ width: `${preview}%`, backgroundColor: 'var(--gym-primary)' }} />
            </div>
            <p className="mt-1 text-xs" style={{ color: 'var(--mech-label)' }} data-goal-new-now="">
              {option.current === null ? 'Nothing recorded yet' : `Now ${formatGoalValue(option.current, option.unit)}${option.kind === 'workouts_per_week' ? ' this week' : ''}`}
            </p>
          </div>

          <label className="mt-3 block">
            <span className="ea-mech-micro block">Date (optional)</span>
            <span className="ea-gym-well mt-2 flex h-[48px] items-center rounded-[14px] px-3">
              <input type="date" value={date} min={todayKey()} onChange={e => setDate(e.target.value)} className="ea-mech-slot-input w-full bg-transparent text-base" data-goal-date="" />
            </span>
          </label>

          {(error || (check && !check.ok)) && (
            <p className="mt-2 text-sm" style={{ color: error ? 'var(--mech-danger-text)' : 'var(--mech-label)' }} role={error ? 'alert' : undefined} data-goal-new-error="">
              {error || (check && !check.ok ? check.error : '')}
            </p>
          )}
          <button type="button" onClick={save} disabled={saving || !check?.ok} className="ea-gym-gold mt-3 flex min-h-[52px] w-full items-center justify-center rounded-[14px] text-base font-bold disabled:opacity-60" data-goal-save="">
            {saving ? 'Saving…' : 'Save goal'}
          </button>
        </>
      )}
    </TrainingCard>
  );
}
