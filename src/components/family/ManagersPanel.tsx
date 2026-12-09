'use client';

// Family console, Phase 5 (docs/specs/family-console.md, screen 10): who
// manages this athlete and what each can do, how the guardians decide, the
// caller's own alerts, and the shared record. Inviting and removing people
// stays in "Guardians and family" below it (the same requests as before).

import { useCallback, useEffect, useRef, useState } from 'react';
import { useToast } from '@/components/Toast';
import {
  ABILITY_LABEL, ABILITY_LINE, ALERT_CHOICES, ALERT_LABEL, MANAGER_ABILITIES, roleWord, type AlertChoice, type ManagerAbility,
} from '@/lib/family/managers';
import { BTN_GHOST, BTN_PRIMARY, CARD, CARD_WARN, Eyebrow, LoadFailed, loadFailed, RingAvatar } from './ui';
import { agreementWords, type AgreementChange } from '@/lib/family/managers';

export interface ManagerPerson {
  user_id: string;
  role: 'guardian' | 'viewer';
  first_name: string | null;
  last_name: string | null;
  full_name: string | null;
  avatar_url: string | null;
  abilities?: ManagerAbility[];
  label?: string | null;
  isYou?: boolean;
}

interface ManagersData {
  isGuardian: boolean;
  alerts: AlertChoice;
  loosenNeedsBoth: boolean;
  guardianCount: number;
  agreement: { id: string; requestedByName: string; mine: boolean; aboutYou?: boolean; change: AgreementChange } | null;
  recent: Array<{ id: string; line: string; createdAt: string }>;
}

const DOT: Record<ManagerAbility | 'controls', string> = {
  schedule: 'bg-amber-500',
  controls: 'bg-violet-500',
  approvals: 'bg-emerald-500',
  chats: 'bg-sky-500',
};
const LAMPS: Array<ManagerAbility | 'controls'> = ['schedule', 'controls', 'approvals', 'chats'];

const nameOf = (p: ManagerPerson) => p.full_name || [p.first_name, p.last_name].filter(Boolean).join(' ') || 'Someone';
const when = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

/** Which notices one manager gets about one athlete. Used here and on a helper's family home. */
export function AlertChooser({ athleteId, value, onChange }: { athleteId: string; value: AlertChoice; onChange: (v: AlertChoice) => void }) {
  const { showError } = useToast();
  const [busy, setBusy] = useState(false);
  const pick = async (choice: AlertChoice) => {
    if (busy || choice === value) return;
    const before = value;
    onChange(choice);
    setBusy(true);
    try {
      const res = await fetch(`/api/guardian/athletes/${athleteId}/managers`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ alerts: choice }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Please try again');
    } catch (e) {
      onChange(before);
      showError('Not saved', e instanceof Error ? e.message : 'Please try again');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div role="radiogroup" aria-label="Your alerts" className="flex flex-wrap gap-2" data-family-alerts={value}>
      {ALERT_CHOICES.map(choice => (
        <button
          key={choice}
          type="button"
          role="radio"
          aria-checked={value === choice}
          disabled={busy}
          onClick={() => pick(choice)}
          className={`ea-interactive min-h-[44px] rounded-full border px-3.5 text-sm font-semibold ${
            value === choice ? 'border-brand bg-brand-soft text-brand-fg' : 'border-border-strong bg-surface text-secondary'
          }`}
        >
          {ALERT_LABEL[choice]}
        </button>
      ))}
    </div>
  );
}

export default function ManagersPanel({
  athleteId, firstName, people, onPeopleChanged, onControlsChanged,
}: {
  athleteId: string;
  firstName: string;
  people: ManagerPerson[];
  /** Refetch the people (the page owns that list). */
  onPeopleChanged: () => void;
  /** An agreement was applied: Controls changed. */
  onControlsChanged?: () => void;
}) {
  const { showError, showNotice } = useToast();
  const [exporting, setExporting] = useState(false);
  const [data, setData] = useState<ManagersData | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/guardian/athletes/${athleteId}/managers`, { cache: 'no-store' });
      if (res.ok) setData(await res.json());
      // 403 / 404 is an answer: the section stays hidden.
      setFailed(!res.ok && loadFailed(res.status));
    } catch {
      setFailed(true);
    }
  }, [athleteId]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount; state lands after the await
    void load();
  }, [load]);

  // A ref beside the state: two taps in one frame both read `busy` as false.
  const sending = useRef(false);
  // Did the last save come back as a request to the other guardian?
  const lastWaiting = useRef(false);
  const send = async (url: string, method: string, body: unknown, fail: string): Promise<boolean> => {
    if (sending.current) return false;
    sending.current = true;
    setBusy(true);
    try {
      const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || fail);
      lastWaiting.current = json.waiting === true;
      return true;
    } catch (e) {
      showError('Not saved', e instanceof Error ? e.message : fail);
      return false;
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  const toggle = async (person: ManagerPerson, ability: ManagerAbility) => {
    const has = (person.abilities ?? []).includes(ability);
    const abilities = has ? (person.abilities ?? []).filter(a => a !== ability) : [...(person.abilities ?? []), ability];
    if (await send(`/api/guardian/athletes/${athleteId}/guardians`, 'PATCH', { userId: person.user_id, abilities }, 'Could not save the change')) {
      onPeopleChanged();
      load();
    }
  };

  const answer = async (agree: boolean) => {
    if (!data?.agreement) return;
    if (await send(`/api/guardian/control-agreements/${data.agreement.id}`, 'POST', { decision: agree ? 'agree' : 'not_yet' }, 'Could not record the decision')) {
      if (agree) {
        showNotice('Agreed', agreementWords(data.agreement.change, data.agreement.requestedByName, firstName, !!data.agreement.aboutYou).done);
        onControlsChanged?.();
      }
      load();
    }
  };

  const setSwitch = async (on: boolean) => {
    // Nothing is shown as changed for a tap that was never sent.
    if (!data || sending.current) return;
    setData(d => (d ? { ...d, loosenNeedsBoth: on } : d));
    if (!(await send(`/api/guardian/athletes/${athleteId}/managers`, 'PATCH', { loosenNeedsBoth: on }, 'Could not save the change'))) {
      setData(d => (d ? { ...d, loosenNeedsBoth: !on } : d));
    } else {
      // Turning it off with a second guardian is a request: the reload shows
      // the switch still on and the waiting card.
      if (!on && lastWaiting.current) showNotice('Sent to the other guardian', 'It turns off when they agree.');
      load();
    }
  };

  if (!data) return failed ? <LoadFailed what="Managers and Recent" onRetry={() => void load()} className="mb-3" /> : null;
  const editable = data.isGuardian;
  // 6c: the whole record as a spreadsheet file. Guardians only (the route).
  const exportRecord = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const res = await fetch(`/api/guardian/athletes/${athleteId}/record`, { method: 'POST' });
      if (!res.ok) throw new Error('Could not export the record');
      const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? 'family-record.csv';
      const href = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = href;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(href);
    } catch (e) {
      showError(e instanceof Error ? e.message : 'Could not export the record');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="mb-4 flex flex-col gap-3" data-family-managers="ready">
      {data.agreement && (
        <div className={`${CARD_WARN} px-4 py-3`} data-family-agreement={data.agreement.mine ? 'mine' : 'theirs'}>
          {data.agreement.mine ? (
            <p className="text-sm text-secondary">
              {agreementWords(data.agreement.change, data.agreement.requestedByName, firstName).mineWaiting}
            </p>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <p className="min-w-0 flex-1 basis-48 text-sm font-semibold text-primary">
                {agreementWords(data.agreement.change, data.agreement.requestedByName, firstName, !!data.agreement.aboutYou).ask}.
                <span className="block text-xs font-normal text-muted">Nothing changes until you agree.</span>
              </p>
              <div className="flex shrink-0 gap-2">
                <button type="button" disabled={busy} onClick={() => answer(false)} className={BTN_GHOST}>Not yet</button>
                <button type="button" disabled={busy} onClick={() => answer(true)} className={BTN_PRIMARY}>Agree</button>
              </div>
            </div>
          )}
        </div>
      )}

      <div className={`${CARD} px-4 py-3`}>
        <Eyebrow>Managers</Eyebrow>
        <ul className="mt-2 flex flex-col">
          {people.map(person => {
            const abilities = person.role === 'guardian' ? [...MANAGER_ABILITIES] : person.abilities ?? [];
            const isOpen = open === person.user_id;
            const helper = person.role === 'viewer';
            return (
              <li key={person.user_id} className="border-b border-border-subtle py-2.5 last:border-b-0" data-family-manager={person.user_id}>
                <button
                  type="button"
                  disabled={!helper || !editable}
                  aria-expanded={helper && editable ? isOpen : undefined}
                  onClick={() => setOpen(isOpen ? null : person.user_id)}
                  className="flex min-h-[44px] w-full items-center gap-3 text-left"
                >
                  <RingAvatar src={person.avatar_url} name={nameOf(person)} size={32} ring="none" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-primary">
                      {nameOf(person)}{person.isYou ? ' (you)' : ''}
                    </span>
                    <span className="block text-xs text-muted" data-family-manager-role="">{roleWord({ ...person, can_schedule: abilities.includes('schedule'), can_approvals: abilities.includes('approvals'), can_chats: abilities.includes('chats') })}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1.5" aria-label={`Can: ${[...(person.role === 'guardian' ? ['Controls'] : []), ...abilities.map(a => ABILITY_LABEL[a])].join(', ') || 'view only'}`}>
                    {LAMPS.map(lamp => {
                      const on = lamp === 'controls' ? person.role === 'guardian' : abilities.includes(lamp);
                      return <span key={lamp} aria-hidden="true" title={ABILITY_LABEL[lamp]} data-lamp={lamp} data-on={on} className={`inline-block h-2.5 w-2.5 rounded-full ${on ? DOT[lamp] : 'bg-surface-sunken border border-border'}`} />;
                    })}
                  </span>
                </button>
                {helper && editable && isOpen && (
                  <div className="mt-2 flex flex-col gap-2 pb-1">
                    <div className="flex flex-wrap gap-2">
                      {MANAGER_ABILITIES.map(ability => {
                        const on = abilities.includes(ability);
                        return (
                          <button
                            key={ability}
                            type="button"
                            role="switch"
                            aria-checked={on}
                            disabled={busy}
                            onClick={() => toggle(person, ability)}
                            data-family-ability={ability}
                            className={`ea-interactive min-h-[44px] rounded-full border px-3.5 text-sm font-semibold ${
                              on ? 'border-brand bg-brand-soft text-brand-fg' : 'border-border-strong bg-surface text-secondary'
                            }`}
                          >
                            {ABILITY_LABEL[ability]}
                          </button>
                        );
                      })}
                    </div>
                    <p className="text-xs text-muted">
                      {abilities.length === 0 ? 'View only: sees schedules and family updates.' : abilities.map(a => ABILITY_LINE[a]).join('. ') + '.'} Only guardians change Controls.
                    </p>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted">
          {LAMPS.map(lamp => (
            <span key={lamp} className="inline-flex items-center gap-1"><span aria-hidden="true" className={`inline-block h-2 w-2 rounded-full ${DOT[lamp]}`} />{ABILITY_LABEL[lamp]}</span>
          ))}
        </p>
      </div>

      <div className={`${CARD} px-4 py-3`}>
        <Eyebrow>How you decide</Eyebrow>
        <div className="mt-2 flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-primary">Loosening controls</p>
            <p className="text-xs text-muted">
              {data.loosenNeedsBoth ? 'Both guardians agree before a control gives more freedom.' : 'Either guardian can change Controls.'} Making things stricter never needs agreement.
              {data.guardianCount < 2 ? ' Applies once there are two guardians.' : ''}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={data.loosenNeedsBoth}
            aria-label="Both guardians must agree to loosen a control"
            disabled={!editable || busy}
            onClick={() => setSwitch(!data.loosenNeedsBoth)}
            data-family-loosen-switch=""
            className={`relative h-7 w-12 shrink-0 rounded-full border transition-colors ${data.loosenNeedsBoth ? 'border-brand bg-brand' : 'border-border-strong bg-surface-sunken'}`}
          >
            <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${data.loosenNeedsBoth ? 'left-6' : 'left-0.5'}`} />
          </button>
        </div>
        <p className="mt-2 text-xs text-muted">Approvals: first to act. Everyone sees who did it.</p>
      </div>

      <div className={`${CARD} px-4 py-3`}>
        <Eyebrow>Your alerts for {firstName}</Eyebrow>
        <div className="mt-2">
          <AlertChooser athleteId={athleteId} value={data.alerts} onChange={alerts => setData({ ...data, alerts })} />
        </div>
        <p className="mt-2 text-xs text-muted">Safety alerts always reach a guardian.</p>
      </div>

      {data.recent.length > 0 && (
        <div className={`${CARD} px-4 py-3`} data-family-recent="">
          <div className="flex items-center justify-between gap-3">
            <Eyebrow>Recent</Eyebrow>
            {data.isGuardian && (
              <button type="button" disabled={exporting} onClick={() => void exportRecord()} className="inline-flex min-h-[44px] items-center text-sm font-semibold text-brand-fg disabled:opacity-50" data-family-export="">
                {exporting ? 'Preparing…' : 'Export record'}
              </button>
            )}
          </div>
          <ul className="mt-2 flex flex-col gap-1.5">
            {data.recent.map(r => (
              <li key={r.id} className="flex items-baseline justify-between gap-3 text-sm text-secondary">
                <span className="min-w-0">{r.line}</span>
                <span className="shrink-0 text-xs text-muted">{when(r.createdAt)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
