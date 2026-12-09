// Family console, Phase 6b (docs/specs/family-console.md): "Who's taking
// them" and emergency info for coaches. Pure rules, no imports.

// ── Who's taking them ───────────────────────────────────────────────────────

export interface RideRow {
  event_id: string;
  profile_id: string;
  taker_id: string | null;
  asked_id: string | null;
  set_by?: string | null;
}

export interface RidePerson { id: string; firstName: string }

export type RideState =
  | { kind: 'taken'; takerId: string }
  | { kind: 'asked'; askedId: string }
  | { kind: 'open' };

export function rideState(row: RideRow | null | undefined): RideState {
  if (row?.taker_id) return { kind: 'taken', takerId: row.taker_id };
  if (row?.asked_id) return { kind: 'asked', askedId: row.asked_id };
  return { kind: 'open' };
}

/** "[Name] is taking Maya" / "You are taking Maya" / "Asked Alex" / "Who's taking Maya?" */
export function rideLine(state: RideState, athleteFirstName: string, viewerId: string, nameOf: (id: string) => string): string {
  if (state.kind === 'taken') return state.takerId === viewerId ? `You are taking ${athleteFirstName}` : `${nameOf(state.takerId)} is taking ${athleteFirstName}`;
  if (state.kind === 'asked') return state.askedId === viewerId ? `You were asked to take ${athleteFirstName}` : `Asked ${nameOf(state.askedId)}`;
  return `Who’s taking ${athleteFirstName}?`;
}

/** The person "Ask [name]" goes to: another manager who can do Schedule. */
export function askTarget(people: readonly RidePerson[], viewerId: string, state: RideState): RidePerson | null {
  const skip = state.kind === 'asked' ? state.askedId : null;
  return people.find(p => p.id !== viewerId && p.id !== skip) ?? people.find(p => p.id !== viewerId) ?? null;
}

export const RIDE_CARD_HOURS = 24;

/** Does this event make a Needs you card now? Starts within 24 hours, has
 *  not started, and nobody is taking them. */
export function rideNeedsCard(startsAtMs: number, nowMs: number, state: RideState): boolean {
  if (state.kind === 'taken') return false;
  return startsAtMs > nowMs && startsAtMs - nowMs <= RIDE_CARD_HOURS * 3_600_000;
}

// ── Emergency info for coaches ──────────────────────────────────────────────

export type EmergencySetting = 'never' | 'during_events';
export function isEmergencySetting(v: unknown): v is EmergencySetting {
  return v === 'never' || v === 'during_events';
}
export const EMERGENCY_LABEL: Record<EmergencySetting, string> = { never: 'Never', during_events: 'During events' };

const HOUR = 3_600_000;
/** An event with no end is taken to last two hours. */
const DEFAULT_LENGTH = 2 * HOUR;
/** However long the event says it is, the window counts twelve hours of it:
 *  an end date far away must not be a standing key to medical notes. */
export const EMERGENCY_MAX_LENGTH = 12 * HOUR;

/** The event must have existed this long before its window opens: an event
 *  made a minute ago is not a key to medical notes. Counted from when it was
 *  MADE, not last changed: a coach who fixes the field mid-game must not
 *  lose the info for half an hour. (Moving an old event to now stays
 *  possible; every view is recorded and the guardians see it in Recent.) */
export const EMERGENCY_SETTLE_MS = 30 * 60_000;

/**
 * Open from one hour before the start to one hour after the end, and only
 * for an event made at least thirty minutes ago whose start was not moved
 * in the last thirty minutes (334: moving the start to "now" must not open
 * it at once). Unreadable = closed.
 */
export function emergencyWindowOpen(startsAt: string | null, endsAt: string | null, nowMs: number, createdAt: string | null, startMovedAt: string | null = null): boolean {
  const start = startsAt ? Date.parse(startsAt) : NaN;
  if (!Number.isFinite(start)) return false;
  const written = createdAt ? Date.parse(createdAt) : NaN;
  if (!Number.isFinite(written) || nowMs - written < EMERGENCY_SETTLE_MS) return false;
  if (startMovedAt) {
    const moved = Date.parse(startMovedAt);
    if (!Number.isFinite(moved) || nowMs - moved < EMERGENCY_SETTLE_MS) return false;
  }
  const parsedEnd = endsAt ? Date.parse(endsAt) : NaN;
  const end = Number.isFinite(parsedEnd) && parsedEnd >= start ? Math.min(parsedEnd, start + EMERGENCY_MAX_LENGTH) : start + DEFAULT_LENGTH;
  return nowMs >= start - HOUR && nowMs <= end + HOUR;
}

export interface EmergencyInfo { contactName: string | null; contactPhone: string | null; medicalNotes: string | null }

/** The two fields of a registration's answers, and nothing else. */
export function emergencyFromAnswers(answers: unknown): EmergencyInfo | null {
  const a = (answers && typeof answers === 'object' ? answers : {}) as Record<string, unknown>;
  const c = (a.emergencyContact && typeof a.emergencyContact === 'object' ? a.emergencyContact : {}) as Record<string, unknown>;
  const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const info = { contactName: text(c.name), contactPhone: text(c.phone), medicalNotes: text(a.medicalNotes) };
  return info.contactName || info.contactPhone || info.medicalNotes ? info : null;
}
