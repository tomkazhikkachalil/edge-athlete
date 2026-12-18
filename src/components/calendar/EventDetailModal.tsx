'use client';
import { invalidate } from '@/lib/net/query-cache';

import { useEffect, useState, useRef } from 'react';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { isOptimizableImageSrc } from '@/lib/media/image-src';
import { format } from 'date-fns';
import { X, CalendarDays, Dumbbell, Play, Bookmark } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { canStartEventWorkout } from '@/lib/calendar/event-routine';
import { useBodyScrollLock } from '@/hooks/useBodyScrollLock';
import { useToast } from '@/components/Toast';
import ConfirmModal from '@/components/ConfirmModal';
import ScopeChooserModal from './ScopeChooserModal';
import { formatDisplayName, getInitials } from '@/lib/formatters';
import { categoryColor, CATEGORY_LABELS } from '@/lib/calendar/categories';
import { allDayDayLabels } from '@/lib/calendar/grid';
import { describeRecurrence } from '@/lib/calendar/recurrence';
import { REMINDER_OPTIONS, REMINDER_LABELS } from '@/lib/calendar/reminders';
import type { EventDetail, EventGuest, MyStatus, ViewerAccess } from './types';
import FaIcon from '@/components/FaIcon';
import { FEATURE_FLAGS } from '@/lib/features';
import EmergencyInfoSection from './EmergencyInfoSection';
import { faArrowsRotate } from '@/lib/icons/fa/arrows-rotate';
import { faBell } from '@/lib/icons/fa/bell';
import { faCarSide } from '@/lib/icons/fa/car-side';
import { faDownload } from '@/lib/icons/fa/download';
import { faEnvelope } from '@/lib/icons/fa/envelope';
import { faLocationDot } from '@/lib/icons/fa/location-dot';
import { faPeopleGroup } from '@/lib/icons/fa/people-group';
import MyRideLine from '@/components/family/MyRideLine';
import { viewerTimeZone } from '@/lib/calendar/venue-time';

// The event's home: full details, live guest list with per-person status,
// the organizer's running tally, and the viewer's respond buttons. The
// organizer's copy is the single source of truth — this modal always
// re-fetches on open.

const STATUS_PILLS: Record<string, { label: string; classes: string }> = {
  accepted: { label: 'Going', classes: 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300' },
  declined: { label: 'Declined', classes: 'bg-red-100 dark:bg-red-950/60 text-red-600 dark:text-red-400' },
  maybe: { label: 'Maybe', classes: 'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300' },
  invited: { label: 'Pending', classes: 'bg-surface-sunken text-tertiary' },
};

function whenLines(event: EventDetail): { primary: string; secondary: string | null } {
  if (event.all_day) {
    const days = allDayDayLabels(event);
    const label = (key: string) => {
      const [y, m, d] = key.split('-').map(Number);
      return format(new Date(y, m - 1, d), 'EEE, MMM d, yyyy');
    };
    const primary = days.length === 1
      ? `${label(days[0])} · All day`
      : `${label(days[0])} – ${label(days[days.length - 1])} · All day`;
    return { primary, secondary: null };
  }
  const start = new Date(Date.parse(event.starts_at));
  const end = new Date(Date.parse(event.ends_at));
  const sameDay = start.toDateString() === end.toDateString();
  const primary = sameDay
    ? `${format(start, 'EEE, MMM d, yyyy')} · ${format(start, 'h:mm a')} – ${format(end, 'h:mm a')}`
    : `${format(start, 'EEE, MMM d, h:mm a')} – ${format(end, 'EEE, MMM d, h:mm a')}`;
  const viewerTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  let secondary: string | null = null;
  if (event.timezone !== viewerTz) {
    const inEventTz = new Intl.DateTimeFormat('en-US', {
      timeZone: event.timezone, hour: 'numeric', minute: '2-digit',
    });
    secondary = `${inEventTz.format(start)} – ${inEventTz.format(end)} in ${event.timezone.replace(/_/g, ' ')}`;
  }
  return { primary, secondary };
}

function guestName(guest: EventGuest): string {
  if (guest.invited_email) return guest.invited_email;
  return formatDisplayName(
    guest.profiles?.first_name, null, guest.profiles?.last_name, guest.profiles?.full_name
  ) || 'Someone';
}

export default function EventDetailModal({
  eventId,
  isOpen,
  onClose,
  onChanged,
  onEdit,
}: {
  eventId: string | null;
  isOpen: boolean;
  onClose: () => void;
  onChanged: () => void;
  onEdit: (event: EventDetail) => void;
}) {
  const { user } = useAuth();
  const router = useRouter();
  const { showError, showNotice } = useToast();
  const [event, setEvent] = useState<EventDetail | null>(null);
  const [viewerAccess, setViewerAccess] = useState<ViewerAccess | null>(null);
  const [loading, setLoading] = useState(false);
  const [responding, setResponding] = useState(false);
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [pendingResponse, setPendingResponse] = useState<MyStatus | null>(null);
  const [savingReminder, setSavingReminder] = useState(false);
  const [startingWorkout, setStartingWorkout] = useState(false);
  const [savingRoutine, setSavingRoutine] = useState(false);
  const [routineSaved, setRoutineSaved] = useState(false);
  // Captured at fetch time (render must stay pure); the modal refetches on
  // every open, so the CTA's day-window gate is evaluated freshly per open.
  const [loadedAt, setLoadedAt] = useState(0);
  useBodyScrollLock(isOpen);


  // Clearing the previous event is synchronisation, so the old one never
  // paints while the new fetch is in flight; the fetch stays an effect.
  const [syncedTarget, setSyncedTarget] = useState({ isOpen, eventId });
  if (syncedTarget.isOpen !== isOpen || syncedTarget.eventId !== eventId) {
    setSyncedTarget({ isOpen, eventId });
    if (isOpen && eventId) setEvent(null);
  }

  // B4 (Sep 2026): restore-in-flight — declared with the hooks, above the
  // early return (rules-of-hooks).
  const [restoring, setRestoring] = useState(false);

  // Loader defined inside the effect and published on a ref: respond() and
  // the reminder handler both `await load()` before continuing, so a
  // fire-and-forget reloadKey bump would let them run against stale state.
  const loadRef = useRef<() => Promise<void>>(async () => {});
  useEffect(() => {
    const run = async () => {
        if (!eventId) return;
        setLoading(true);
        try {
          const res = await fetch(`/api/calendar/events/${eventId}`);
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            showError('Event unavailable', data.error || 'This event could not be loaded.');
            onClose();
            return;
          }
          setEvent(data.event);
          setViewerAccess(data.viewer_access ?? null);
          setLoadedAt(Date.now());
        } catch {
          showError('Event unavailable', 'This event could not be loaded.');
          onClose();
        } finally {
          setLoading(false);
        }
    };
    loadRef.current = run;
    if (isOpen && eventId) run();
  }, [isOpen, eventId, onClose, showError]);

  if (!isOpen) return null;

  const isOrganizer = !!event && !!user && event.organizer_id === user.id;
  const myGuestRow = event?.guests.find(g => g.profile_id === user?.id) ?? null;
  const cancelled = event?.status === 'cancelled';

  // B4 (Sep 2026): a cancelled event needs a way back — restore is the
  // safe direction, so no confirm. THIS occurrence only (the API's rule).
  const restoreEvent = async () => {
    if (!event || restoring) return;
    setRestoring(true);
    try {
      const res = await fetch(`/api/calendar/events/${event.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ restore: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showError('Could not restore', data.error || 'Please try again.');
        return;
      }
      await loadRef.current();
      onChanged();
    } catch {
      showError('Could not restore', 'Please try again.');
    } finally {
      setRestoring(false);
    }
  };

  const respond = async (status: MyStatus, scope: 'this' | 'series') => {
    if (!event || responding) return;
    setResponding(true);
    try {
      const res = await fetch(`/api/calendar/events/${event.id}/respond`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, scope }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { showError('Could not respond', data.error || 'Please try again.'); return; }
      await loadRef.current();
      onChanged();
    } catch {
      showError('Could not respond', 'Please try again.');
    } finally {
      setResponding(false);
    }
  };

  const handleRespondTap = (status: MyStatus) => {
    // Recurring events ask the scope question (series is the default —
    // "invitations cover the whole series"); one-off events respond directly.
    if (event?.series_id) setPendingResponse(status);
    else respond(status, 'this');
  };

  const setReminder = async (minutes: number) => {
    if (!event || savingReminder) return;
    setSavingReminder(true);
    try {
      const res = await fetch(`/api/calendar/events/${event.id}/reminder`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ minutes }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { showError('Could not save', data.error || 'Please try again.'); return; }
      await loadRef.current();
    } catch {
      showError('Could not save', 'Please try again.');
    } finally {
      setSavingReminder(false);
    }
  };

  // Start THIS VIEWER'S own session from the event's routine (copy-on-start;
  // the shared routine is never mutated). TrainingTab's 409-resume pattern.
  const startWorkout = async () => {
    if (!event || startingWorkout) return;
    setStartingWorkout(true);
    try {
      const res = await fetch('/api/workouts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ mode: 'live', timeZone: viewerTimeZone(), eventId: event.id }),
      });
      const data = await res.json().catch(() => null);
      if (res.status === 409 && data?.activeSessionId) {
        showError('Workout in progress', 'Resuming your workout in progress.');
        router.push(`/app/workout/${data.activeSessionId}`);
        return;
      }
      if (!res.ok) throw new Error(data?.error || 'Failed to start workout');
      router.push(`/app/workout/${data.session.id}`);
    } catch (err) {
      showError('Error', err instanceof Error ? err.message : 'Failed to start workout');
      setStartingWorkout(false);
    }
  };

  // Guest "save to my routines": the routine copies into the VIEWER's own
  // presets (no FK back — same immutability copy-on-start relies on). The
  // guest already legitimately holds the exercise list (the detail GET gave
  // it to them), and /api/workout-routines is strictly owner-scoped, so this
  // creates rows only in their own account. The Workout page's saveRoutine
  // is the precedent.
  const saveRoutineToPresets = async () => {
    if (!event?.routine || savingRoutine) return;
    setSavingRoutine(true);
    try {
      const res = await fetch('/api/workout-routines', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          name: event.routine.name,
          exercises: event.routine.exercises,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        // 409 = same-name routine already saved; 400 = the 30-routine cap.
        showError('Not saved', data.error || 'Could not save the routine');
        return;
      }
      invalidate('/api/workout-routines');
      setRoutineSaved(true);
      showNotice('Routine saved', `Pick “${event.routine.name}” next time you start a workout.`);
    } catch (err) {
      console.error('Failed to save routine:', err);
      showError('Not saved', 'Could not save the routine. Please try again.');
    } finally {
      setSavingRoutine(false);
    }
  };

  const cancelEvent = async (scope: 'this' | 'following' | 'series') => {
    if (!event) return;
    setConfirmingCancel(false);
    try {
      const res = await fetch(`/api/calendar/events/${event.id}?scope=${scope}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { showError('Could not cancel', data.error || 'Please try again.'); return; }
      showNotice(
        scope === 'this' ? 'Event cancelled' : scope === 'following' ? 'Events cancelled' : 'Series cancelled',
        'Every guest has been notified.'
      );
      onChanged();
      onClose();
    } catch {
      showError('Could not cancel', 'Please try again.');
    }
  };

  const tally = event
    ? {
        going: event.guests.filter(g => g.status === 'accepted').length,
        maybe: event.guests.filter(g => g.status === 'maybe').length,
        pending: event.guests.filter(g => g.status === 'invited').length,
        declined: event.guests.filter(g => g.status === 'declined').length,
      }
    : null;
  const when = event ? whenLines(event) : null;
  const color = event ? categoryColor(event.category) : null;

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
      <div className="bg-surface-raised rounded-lg shadow-xl max-w-lg w-full max-h-modal overflow-y-auto">
        <div className="flex items-center justify-between p-6 border-b border-border">
          <div className="flex items-center gap-3 min-w-0">
            <span className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${color ? color.bg : 'bg-brand'}`}>
              <CalendarDays className="w-5 h-5 text-white" />
            </span>
            <h2 className="text-lg font-bold text-primary truncate">
              {event?.title ?? 'Event'}
            </h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="ea-icon-btn inline-flex items-center justify-center text-faint hover:text-tertiary shrink-0">
            <X className="w-5 h-5" />
          </button>
        </div>

        {loading || !event ? (
          <div className="flex justify-center py-16">
            <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-brand"></div>
          </div>
        ) : (
          <div className="p-6 space-y-4">
            {cancelled && (
              <div role="alert" className="flex flex-wrap items-center gap-2 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 px-4 py-3 rounded-md text-sm font-medium">
                <span className="flex-1 min-w-40">This event was cancelled by the organizer.</span>
                {isOrganizer && (
                  <button
                    type="button"
                    onClick={() => void restoreEvent()}
                    disabled={restoring}
                    className="min-h-[36px] px-3 rounded-lg border border-red-300 dark:border-red-700 text-sm font-semibold hover:bg-red-100 dark:hover:bg-red-900/40 transition-colors disabled:opacity-50"
                  >
                    {restoring ? 'Restoring…' : 'Restore event'}
                  </button>
                )}
              </div>
            )}

            <div className="space-y-1.5 text-sm">
              <p className="text-primary font-medium">{when!.primary}</p>
              {when!.secondary && <p className="text-muted text-xs">{when!.secondary}</p>}
              {event.location && (
                <p className="text-secondary">
                  <FaIcon icon={faLocationDot} className="text-decor mr-1.5" />
                  {event.location}
                </p>
              )}
              <p className="text-muted text-xs">
                <span className={`inline-block w-2 h-2 rounded-full mr-1 ${color!.dot}`} />
                {CATEGORY_LABELS[event.category] ?? event.category}
              </p>
              {event.series && (
                <p className="text-muted text-xs">
                  <FaIcon icon={faArrowsRotate} className="text-decor mr-1" />
                  {describeRecurrence(event.series, event.timezone)}
                </p>
              )}
              {(event.league_id || event.club_id || event.division_id || event.team_id) &&
                event.org_name && (
                  <p className="text-muted text-xs">
                    <FaIcon icon={faPeopleGroup} className="text-decor mr-1" />
                    {event.league_id
                      ? 'League event'
                      : event.club_id
                        ? 'Club event'
                        : event.division_id
                          ? 'Division event'
                          : 'Team event'}{' '}
                    ·{' '}
                    {event.league_id || event.club_id ? (
                      <a
                        href={event.league_id ? `/league/${event.league_id}` : `/club/${event.club_id}`}
                        className="text-brand-fg hover:underline font-medium"
                      >
                        {event.org_name}
                      </a>
                    ) : (
                      // Scoped events carry no org id client-side — name only.
                      <span className="font-medium">{event.org_name}</span>
                    )}
                  </p>
                )}
              {/* Contest Place E3: a mirror event's way back to its contest. */}
              {event.contest_id && (
                <p className="text-sm">
                  <a
                    href={`/event/${event.contest_id}`}
                    className="text-brand-fg hover:underline font-medium inline-flex items-center min-h-[36px]"
                    data-event-contest-link={event.contest_id}
                  >
                    View event →
                  </a>
                </p>
              )}
              {!cancelled && (
                <p className="text-xs pt-0.5">
                  <a
                    href={`/api/calendar/events/${event.id}/ics`}
                    className="text-brand-fg hover:underline font-medium"
                  >
                    <FaIcon icon={faDownload} className="mr-1" />
                    Add to calendar
                  </a>
                </p>
              )}
            </div>

            {event.description && (
              <p className="text-sm text-secondary whitespace-pre-wrap border-t border-border-subtle pt-3">
                {event.description}
              </p>
            )}

            {/* Scheduled workout — the attached routine + start CTA. Every
                viewer starts their OWN session; the routine itself is only
                editable by its owner in Settings. */}
            {event.routine && (() => {
              const canStart = canStartEventWorkout({
                status: event.status,
                starts_at: event.starts_at,
                ends_at: event.ends_at,
                timezone: event.timezone,
                isOrganizer,
                myStatus: myGuestRow?.status ?? null,
                now: loadedAt,
              });
              return (
                <div className="border-t border-border-subtle pt-3">
                  <div className="flex items-center gap-2 mb-2">
                    <Dumbbell className="w-4 h-4 text-orange-600" aria-hidden="true" />
                    <p className="text-sm font-semibold text-primary">{event.routine.name}</p>
                    {event.routine.source === 'snapshot' && isOrganizer && (
                      <span className="text-xs text-faint">
                        saved copy — the original routine was deleted
                      </span>
                    )}
                  </div>
                  <ul className="space-y-1 mb-3">
                    {event.routine.exercises.map((exercise, index) => (
                      <li key={`${exercise.name}-${index}`} className="text-sm text-secondary">
                        {exercise.name}
                        <span className="text-muted">
                          {' — '}{exercise.targetSets} {exercise.targetSets === 1 ? 'set' : 'sets'}
                        </span>
                      </li>
                    ))}
                  </ul>
                  {!cancelled && (
                    canStart ? (
                      <button
                        type="button"
                        onClick={startWorkout}
                        disabled={startingWorkout}
                        className="w-full flex items-center justify-center gap-2 bg-brand text-white py-2 rounded-lg text-sm font-bold hover:bg-brand-hover transition min-h-[44px] disabled:opacity-50"
                      >
                        {startingWorkout ? (
                          <span className="animate-spin rounded-full h-4 w-4 border-b-2 border-white" aria-hidden="true" />
                        ) : (
                          <Play className="w-4 h-4" aria-hidden="true" />
                        )}
                        Start This Workout
                      </button>
                    ) : (
                      <p className="w-full text-center py-2 rounded-lg text-sm font-medium text-muted bg-surface-muted border border-border min-h-[44px] flex items-center justify-center">
                        {myGuestRow?.status === 'declined' && !isOrganizer
                          ? 'Respond Yes or Maybe to start this workout'
                          : 'Available on the day of the event'}
                      </p>
                    )
                  )}
                  {/* Guests keep a copy: the routine otherwise vanishes from
                      their world after the event. Organizers own it already
                      (offering it to them guarantees a same-name 409). */}
                  {!isOrganizer && !cancelled && (
                    <button
                      type="button"
                      onClick={saveRoutineToPresets}
                      disabled={savingRoutine || routineSaved}
                      className="mt-2 w-full flex items-center justify-center gap-2 border border-border-strong text-secondary py-2 rounded-lg text-sm font-semibold hover:bg-surface-muted transition min-h-[44px] disabled:opacity-60"
                    >
                      <Bookmark className="w-4 h-4" aria-hidden="true" />
                      {routineSaved ? 'Saved to my routines' : 'Save to my routines'}
                    </button>
                  )}
                </div>
              );
            })()}

            {/* Respond (guests, plus org members with no guest row yet —
                their first response creates one; no selected state until
                a row exists). Never on cancelled events. */}
            {((myGuestRow && myGuestRow.role !== 'organizer') ||
              (!myGuestRow && viewerAccess === 'org_member')) &&
              !cancelled && (
              <div className="border-t border-border-subtle pt-3">
                <p className="text-sm font-semibold text-primary mb-2">Are you going?</p>
                <div className="flex gap-2">
                  {([
                    { value: 'accepted', label: 'Yes' },
                    { value: 'maybe', label: 'Maybe' },
                    { value: 'declined', label: 'No' },
                  ] as const).map(opt => (
                    <button
                      key={opt.value}
                      type="button"
                      disabled={responding}
                      onClick={() => handleRespondTap(opt.value)}
                      className={`flex-1 py-2 rounded-lg text-sm font-medium border transition min-h-[44px] disabled:opacity-50 ${
                        myGuestRow?.status === opt.value
                          ? 'bg-brand text-white border-brand'
                          : 'bg-surface text-secondary border-border-strong hover:border-violet-400'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Reminder (any viewer with a guest row, organizer included) */}
            {myGuestRow && !cancelled && (
              <div className="border-t border-border-subtle pt-3 flex items-center gap-2 flex-wrap">
                <label htmlFor="ev-reminder" className="text-sm font-semibold text-primary">
                  <FaIcon icon={faBell} className="text-decor mr-1.5" />
                  Remind me
                </label>
                <select
                  id="ev-reminder"
                  value={myGuestRow.reminder_minutes}
                  disabled={savingReminder}
                  onChange={e => setReminder(Number(e.target.value))}
                  className="px-2 py-1.5 border border-border-strong rounded-lg text-sm focus:ring-2 focus:ring-violet-500 focus:outline-none disabled:opacity-50"
                >
                  {REMINDER_OPTIONS.map(m => (
                    <option key={m} value={m}>{REMINDER_LABELS[m]}</option>
                  ))}
                </select>
                {event.series_id && (
                  <span className="text-xs text-faint">This event only</span>
                )}
              </div>
            )}

            {/* Guest list + tally */}
            <div className="border-t border-border-subtle pt-3">
              <div className="flex items-center justify-between mb-2">
                <p className="text-sm font-semibold text-primary">
                  Guests ({event.guests.length})
                </p>
                {tally && (
                  <p className="text-xs text-muted">
                    {tally.going} going · {tally.maybe} maybe · {tally.pending} pending · {tally.declined} declined
                  </p>
                )}
              </div>
              <div className="space-y-1.5 max-h-52 overflow-y-auto">
                {event.guests.map(guest => {
                  const name = guestName(guest);
                  const pill = STATUS_PILLS[guest.status] ?? STATUS_PILLS.invited;
                  return (
                    <div key={guest.id} className="flex items-center gap-2">
                      <span className="relative w-7 h-7 rounded-full overflow-hidden bg-violet-100 dark:bg-violet-950/60 flex items-center justify-center shrink-0">
                        {guest.invited_email ? (
                          <FaIcon icon={faEnvelope} className="text-decor text-xs" />
                        ) : guest.profiles?.avatar_url ? (
                          <Image
                            src={guest.profiles.avatar_url}
                            alt=""
                            fill
                            sizes="28px"
                            className="object-cover"
                            unoptimized={!isOptimizableImageSrc(guest.profiles.avatar_url)}
                          />
                        ) : (
                          <span className="text-[10px] font-semibold text-brand-fg-strong">{getInitials(name)}</span>
                        )}
                      </span>
                      <span className="text-sm text-primary truncate flex-grow min-w-0">
                        {name}
                        {guest.role === 'organizer' && (
                          <span className="ml-1.5 text-xs text-brand-fg font-medium">Organizer</span>
                        )}
                      </span>
                      {guest.role !== 'organizer' && (
                        <span className={`text-xs font-medium px-2 py-0.5 rounded-full shrink-0 ${pill.classes}`}>
                          {pill.label}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Carpool (Wave 9, mig 139): rides its own tables so nothing
                leaks into ICS/emails; the section self-hides for viewers
                the API 404s (non-participants). */}
            {!cancelled && <CarpoolSection eventId={event.id} viewerId={user?.id ?? null} />}

            {/* Family console (329): emergency info for this event's coach, inside
                the event's window. Redesign builds only; hides itself otherwise. */}
            {/* A managed athlete sees who is taking them (Dec 8 2026). */}
            {!cancelled && <MyRideLine eventId={event.id} />}
            {!cancelled && FEATURE_FLAGS.FEATURE_FAMILY_CONSOLE_V2 && <EmergencyInfoSection eventId={event.id} />}

            {/* Organizer controls */}
            {isOrganizer && !cancelled && (
              <div className="border-t border-border-subtle pt-3 flex gap-3">
                <button
                  type="button"
                  onClick={() => onEdit(event)}
                  className="flex-1 bg-brand text-white py-2 rounded-lg text-sm font-medium hover:bg-brand-hover transition min-h-[44px]"
                >
                  Edit event
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmingCancel(true)}
                  className="flex-1 border border-red-300 dark:border-red-700 text-red-600 dark:text-red-400 py-2 rounded-lg text-sm font-medium hover:bg-red-50 dark:hover:bg-red-950/40 transition min-h-[44px]"
                >
                  Cancel event
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* One-off events keep the binary confirm; series get the scope question. */}
      <ConfirmModal
        isOpen={confirmingCancel && !event?.series_id}
        title="Cancel this event?"
        message="Every guest will be notified and the event will leave their calendars. This cannot be undone."
        confirmText="Yes, cancel it"
        cancelText="Keep the event"
        onConfirm={() => cancelEvent('this')}
        onCancel={() => setConfirmingCancel(false)}
      />
      <ScopeChooserModal
        isOpen={confirmingCancel && !!event?.series_id}
        title="Cancel repeating event"
        message="Guests will be notified. This cannot be undone."
        options={[
          { value: 'this', label: 'This event only' },
          { value: 'following', label: 'This and following events' },
          { value: 'series', label: 'The entire series' },
        ]}
        defaultValue="this"
        confirmText="Cancel event"
        destructive
        onConfirm={scope => cancelEvent(scope)}
        onCancel={() => setConfirmingCancel(false)}
      />
      <ScopeChooserModal
        isOpen={pendingResponse !== null}
        title="This is a repeating event"
        message={
          pendingResponse === 'accepted' ? 'Say yes to…'
          : pendingResponse === 'declined' ? 'Say no to…'
          : 'Answer maybe for…'
        }
        options={[
          { value: 'series', label: 'All events in the series' },
          { value: 'this', label: 'Just this event' },
        ]}
        defaultValue="series"
        confirmText="Send response"
        onConfirm={scope => {
          const status = pendingResponse!;
          setPendingResponse(null);
          respond(status, scope as 'this' | 'series');
        }}
        onCancel={() => setPendingResponse(null)}
      />
    </div>
  );
}

// ── Carpool section (Wave 9) ─────────────────────────────────────────────────
// Self-contained: fetches its own offers (a 404 means the viewer isn't a
// participant — render nothing), claims/releases first-person, and offers
// seats via a two-field inline form. Deliberately no acting-as: the driver
// is whoever is holding the phone.

interface CarpoolOffer {
  id: string;
  driverProfileId: string;
  driverName: string;
  seatsTotal: number;
  seatsLeft: number;
  note: string | null;
  claims: Array<{ id: string; riderProfileId: string; riderName: string; seats: number }>;
}

function CarpoolSection({ eventId, viewerId }: { eventId: string; viewerId: string | null }) {
  const [offers, setOffers] = useState<CarpoolOffer[] | null>(null);
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [offering, setOffering] = useState(false);
  const [seats, setSeats] = useState(2);
  const [note, setNote] = useState('');

  // Event switches reset synchronously DURING render (the modal's own
  // syncedTarget idiom) so stale offers never paint; the fetch stays an
  // effect and only sets state post-await.
  const [syncedEventId, setSyncedEventId] = useState(eventId);
  if (syncedEventId !== eventId) {
    setSyncedEventId(eventId);
    setOffers(null);
    setVisible(false);
  }

  // Loader defined INSIDE the effect (what clears set-state-in-effect) and
  // published on a ref so act() can await a refresh — the consent page's
  // documented pattern.
  const reloadRef = useRef<() => Promise<void>>(async () => {});
  useEffect(() => {
    const run = async () => {
      try {
        const res = await fetch(`/api/calendar/events/${eventId}/carpool`);
        if (!res.ok) { setVisible(false); return; }
        const data = await res.json();
        setOffers(data.offers ?? []);
        setVisible(true);
      } catch {
        setVisible(false);
      }
    };
    reloadRef.current = run;
    run();
  }, [eventId]);

  const act = async (fn: () => Promise<Response>) => {
    setBusy(true);
    setError('');
    try {
      const res = await fn();
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Something went wrong');
      await reloadRef.current();
      setOffering(false);
      setNote('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  };

  if (!visible || offers === null) return null;
  const myOffer = offers.find(o => o.driverProfileId === viewerId) ?? null;

  return (
    <div className="border-t border-border-subtle pt-3">
      <div className="flex items-center justify-between mb-2">
        <p className="text-sm font-semibold text-primary">
          <FaIcon icon={faCarSide} className="text-xs mr-1.5 text-muted" />
          Carpool
        </p>
        {!myOffer && !offering && (
          <button
            type="button"
            onClick={() => setOffering(true)}
            className="text-xs font-semibold text-brand-fg hover:underline min-h-[32px]"
          >
            Offer seats
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-xs text-red-600 dark:text-red-400 mb-2">{error}</p>
      )}
      {offers.length === 0 && !offering && (
        <p className="text-xs text-muted">No rides offered yet.</p>
      )}
      <div className="space-y-2">
        {offers.map(o => {
          const mine = o.driverProfileId === viewerId;
          const myClaim = o.claims.find(c => c.riderProfileId === viewerId) ?? null;
          return (
            <div key={o.id} className="flex items-start justify-between gap-2 flex-wrap bg-surface-sunken rounded-lg px-3 py-2">
              <div className="min-w-0">
                <p className="text-sm text-primary">
                  {o.driverName}{mine && <span className="text-muted"> (you)</span>} · {o.seatsLeft} of {o.seatsTotal} seat{o.seatsTotal === 1 ? '' : 's'} free
                </p>
                {o.note && <p className="text-xs text-muted">{o.note}</p>}
                {o.claims.length > 0 && (
                  <p className="text-xs text-tertiary mt-0.5">
                    Riding: {o.claims.map(c => `${c.riderName}${c.seats > 1 ? ` (${c.seats})` : ''}`).join(', ')}
                  </p>
                )}
              </div>
              <span className="shrink-0">
                {mine ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => act(() => fetch(`/api/calendar/events/${eventId}/carpool`, { method: 'DELETE' }))}
                    className="text-xs font-semibold text-red-600 dark:text-red-400 hover:underline min-h-[32px] disabled:opacity-50"
                  >
                    Remove offer
                  </button>
                ) : myClaim ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => act(() => fetch(`/api/calendar/events/${eventId}/carpool/claim`, {
                      method: 'DELETE',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ offerId: o.id }),
                    }))}
                    className="text-xs font-semibold text-secondary hover:underline min-h-[32px] disabled:opacity-50"
                  >
                    Release seat{myClaim.seats > 1 ? 's' : ''}
                  </button>
                ) : o.seatsLeft > 0 ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => act(() => fetch(`/api/calendar/events/${eventId}/carpool/claim`, {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ offerId: o.id, seats: 1 }),
                    }))}
                    className="text-xs font-semibold text-brand-fg hover:underline min-h-[32px] disabled:opacity-50"
                  >
                    Claim a seat
                  </button>
                ) : (
                  <span className="text-xs text-muted">Full</span>
                )}
              </span>
            </div>
          );
        })}
      </div>
      {offering && (
        <form
          onSubmit={e => {
            e.preventDefault();
            void act(() => fetch(`/api/calendar/events/${eventId}/carpool`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ seatsTotal: seats, note: note.trim() || undefined }),
            }));
          }}
          className="mt-2 flex flex-wrap items-center gap-2"
        >
          <label className="text-xs text-secondary" htmlFor="carpool-seats">Seats</label>
          <select
            id="carpool-seats"
            value={seats}
            onChange={e => setSeats(Number(e.target.value))}
            disabled={busy}
            className="px-2 py-2 min-h-[44px] border border-border-strong rounded-lg text-sm bg-surface text-primary"
          >
            {[1, 2, 3, 4, 5, 6, 7, 8].map(n => <option key={n} value={n}>{n}</option>)}
          </select>
          <input
            type="text"
            value={note}
            onChange={e => setNote(e.target.value.slice(0, 200))}
            placeholder="Note (e.g. leaving from the north lot)"
            aria-label="Carpool note"
            disabled={busy}
            className="flex-grow min-w-[160px] px-3 py-2 min-h-[44px] border border-border-strong rounded-lg text-sm bg-surface text-primary"
          />
          <button
            type="submit"
            disabled={busy}
            className="px-3 py-2 min-h-[44px] inline-flex items-center bg-brand hover:bg-brand-hover text-white rounded-lg text-sm font-semibold transition-colors disabled:opacity-50"
          >
            Offer
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => setOffering(false)}
            className="px-3 py-2 min-h-[44px] inline-flex items-center border border-border-strong rounded-lg text-sm font-semibold text-secondary hover:bg-surface-muted transition-colors disabled:opacity-50"
          >
            Cancel
          </button>
        </form>
      )}
    </div>
  );
}
