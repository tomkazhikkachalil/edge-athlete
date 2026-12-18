import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'fs';
import path from 'path';
import {
  QUIET_DEFAULTS,
  QUIET_TYPES,
  inQuietWindow,
  isQuietMinute,
  isQuietNow,
  localMinuteOfDay,
  minuteToClock,
  quietEndsAt,
  quietPrefsFrom,
  shouldHold,
  zoneOf,
} from '../quiet-hours';

// Dec 18 2026 (mig 348). Tom: the social notifications wait during a person's
// quiet hours and are each sent when the hours end; time-sensitive ones buzz
// at any hour; on by default 22:00–08:00, the person can turn it off and set
// their own hours.

vi.mock('../send-server', () => ({ sendToSubscription: vi.fn(async () => 'sent') }));
vi.mock('../config-server', () => ({ vapidConfig: () => ({ publicKey: 'p', privateKey: 'k', subject: 'mailto:qa@example.com' }) }));

import { runPushSweep } from '../sweep-server';
import { sendToSubscription } from '../send-server';

const read = (f: string) => readFileSync(path.join(process.cwd(), f), 'utf8');
// Dec 12 2026: Toronto is UTC−5, Sydney UTC+11.
const toronto = (hour: number, minute = 0) => Date.UTC(2026, 11, 12, hour + 5, minute);
const TZ = 'America/Toronto';

describe('the window', () => {
  it('the default is 22:00 to 08:00 and crosses midnight', () => {
    expect(QUIET_DEFAULTS).toEqual({ enabled: true, startMin: 1320, endMin: 480 });
    expect(inQuietWindow(1320, 480, 1319)).toBe(false);
    expect(inQuietWindow(1320, 480, 1320)).toBe(true);
    expect(inQuietWindow(1320, 480, 0)).toBe(true);
    expect(inQuietWindow(1320, 480, 479)).toBe(true);
    expect(inQuietWindow(1320, 480, 480)).toBe(false);
  });
  it('a window inside one day, and one that never opens', () => {
    expect(inQuietWindow(780, 840, 779)).toBe(false);
    expect(inQuietWindow(780, 840, 800)).toBe(true);
    expect(inQuietWindow(780, 840, 840)).toBe(false);
    expect(inQuietWindow(600, 600, 600)).toBe(false);
  });
  it('the pickers move in half hours', () => {
    for (const ok of [0, 30, 480, 1320, 1410]) expect(isQuietMinute(ok)).toBe(true);
    for (const bad of [-30, 15, 1440, 22.5, '480', null, Number.NaN]) expect(isQuietMinute(bad)).toBe(false);
    expect(minuteToClock(1320)).toBe('22:00');
    expect(minuteToClock(450)).toBe('07:30');
  });
});

describe('whose clock', () => {
  it('reads the minute of the day in a zone; one instant differs by zone', () => {
    expect(localMinuteOfDay(TZ, toronto(23, 15))).toBe(23 * 60 + 15);
    expect(localMinuteOfDay('Australia/Sydney', toronto(23, 15))).toBe(15 * 60 + 15);
    expect(localMinuteOfDay('Asia/Kolkata', Date.UTC(2026, 11, 12, 0, 0))).toBe(5 * 60 + 30);
  });
  it('an unknown or unreadable zone is never quiet', () => {
    for (const zone of [null, undefined, '', 'Mars/Olympus']) {
      expect(localMinuteOfDay(zone, toronto(23))).toBeNull();
      expect(isQuietNow(QUIET_DEFAULTS, zone, toronto(23))).toBe(false);
    }
  });
  it('is the most recently used device with a zone', () => {
    expect(zoneOf([])).toBeNull();
    expect(zoneOf([{ time_zone: null, updated_at: '2026-12-12T10:00:00Z' }])).toBeNull();
    expect(
      zoneOf([
        { time_zone: 'Europe/London', updated_at: '2026-12-10T10:00:00Z' },
        { time_zone: TZ, updated_at: '2026-12-12T10:00:00Z' },
        { time_zone: null, updated_at: '2026-12-13T10:00:00Z' },
      ]),
    ).toBe(TZ);
  });
  it('follows the clocks changing', () => {
    // Mar 8 2026, Toronto: 07:30 EDT is 11:30 UTC, 08:00 EDT is 12:00 UTC.
    expect(isQuietNow(QUIET_DEFAULTS, TZ, Date.UTC(2026, 2, 8, 11, 30))).toBe(true);
    expect(isQuietNow(QUIET_DEFAULTS, TZ, Date.UTC(2026, 2, 8, 12, 0))).toBe(false);
  });
});

describe('the person\'s own hours', () => {
  it('a missing row, or one written before 348, is the default; never "off" by accident', () => {
    expect(quietPrefsFrom(null)).toEqual(QUIET_DEFAULTS);
    expect(quietPrefsFrom({})).toEqual(QUIET_DEFAULTS);
    expect(quietPrefsFrom({ quiet_hours_enabled: null, quiet_start_min: 9999, quiet_end_min: -1 })).toEqual(QUIET_DEFAULTS);
    expect(quietPrefsFrom({ quiet_start_min: 600, quiet_end_min: 600 })).toEqual(QUIET_DEFAULTS);
  });
  it('their own window is used, and off is off', () => {
    const own = quietPrefsFrom({ quiet_hours_enabled: true, quiet_start_min: 23 * 60, quiet_end_min: 6 * 60 });
    expect(isQuietNow(own, TZ, toronto(22, 30))).toBe(false);
    expect(isQuietNow(own, TZ, toronto(23))).toBe(true);
    expect(isQuietNow(own, TZ, toronto(30))).toBe(false);
    expect(isQuietNow(quietPrefsFrom({ quiet_hours_enabled: false }), TZ, toronto(23))).toBe(false);
  });
  it('ends at the end time on that clock', () => {
    expect(quietEndsAt(QUIET_DEFAULTS, TZ, toronto(23, 15, ))).toBe(toronto(32));
    expect(quietEndsAt(QUIET_DEFAULTS, TZ, toronto(31, 59))).toBe(toronto(32));
    expect(quietEndsAt(QUIET_DEFAULTS, TZ, toronto(12))).toBeNull();
    expect(quietEndsAt(QUIET_DEFAULTS, null, toronto(23))).toBeNull();
  });
});

describe('what is held', () => {
  it('the social types, and only those', () => {
    expect([...QUIET_TYPES].sort()).toEqual(
      ['achievement', 'comment', 'comment_reply', 'follow_accepted', 'follow_request', 'like', 'mention', 'new_follower', 'new_message', 'tag'].sort(),
    );
    for (const type of QUIET_TYPES) expect(shouldHold(type, QUIET_DEFAULTS, TZ, toronto(23))).toBe(true);
    for (const type of QUIET_TYPES) expect(shouldHold(type, QUIET_DEFAULTS, TZ, toronto(12))).toBe(false);
  });
  it('anything time-sensitive buzzes at any hour', () => {
    for (const type of [
      'event_reminder', 'event_update', 'event_cancelled', 'session_reminder', 'sport_event_reminder', 'sport_event_live',
      'carpool_update', 'carpool_offer', 'safety_alert', 'calendar_alert', 'post_pending_approval', 'follow_request_guardian',
      'control_ask', 'ticket_critical', 'a_type_added_later',
    ]) {
      expect(shouldHold(type, QUIET_DEFAULTS, TZ, toronto(23))).toBe(false);
    }
  });
  it('every held type is one the database allows', () => {
    const sql = read('database/migrations/333_family_closing.sql');
    for (const type of QUIET_TYPES) expect(sql).toContain(`'${type}'`);
  });
});

// ── The sweep, against a stand-in for the database ──────────────────────────
interface Row { id: string; user_id: string; type: string; created_at: string; is_read: boolean; pushed_at: string | null; push_held_until: string | null; title: string; message: string; action_url: string; post_id: null; metadata: null }

function fakeDb(seed: { notifications: Row[]; devices: unknown[]; prefs: unknown[] }) {
  const db = seed;
  const from = (table: string) => {
    const filters: Array<(r: Row) => boolean> = [];
    let patch: Partial<Row> | null = null;
    const run = () => {
      if (table === 'push_subscriptions') return { data: db.devices, error: null };
      if (table === 'notification_preferences') return { data: db.prefs, error: null };
      const hit = db.notifications.filter(r => filters.every(f => f(r)));
      if (patch) for (const r of hit) Object.assign(r, patch);
      return { data: hit.map(r => ({ ...r })), error: null, count: hit.length };
    };
    const b: Record<string, unknown> = {};
    b.update = (p: Partial<Row>) => { patch = p; return b; };
    b.select = () => b;
    b.is = (col: keyof Row, v: null) => { filters.push(r => r[col] === v); return b; };
    b.eq = (col: keyof Row, v: unknown) => { filters.push(r => r[col] === v); return b; };
    b.gte = (col: keyof Row, v: string) => { filters.push(r => (r[col] as string) >= v); return b; };
    b.lt = (col: keyof Row, v: string) => { filters.push(r => (r[col] as string) < v); return b; };
    b.lte = (col: keyof Row, v: string) => { filters.push(r => r[col] !== null && (r[col] as string) <= v); return b; };
    b.in = (col: keyof Row, vs: unknown[]) => { if (table === 'notifications') filters.push(r => vs.includes(r[col])); return b; };
    b.then = (resolve: (v: unknown) => void) => resolve(run());
    return b;
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { admin: { from } as any, db };
}

const note = (id: string, type: string, at: number, over: Partial<Row> = {}): Row => ({
  id, user_id: 'me', type, created_at: new Date(at).toISOString(), is_read: false, pushed_at: null, push_held_until: null,
  title: id, message: 'm', action_url: '/feed', post_id: null, metadata: null, ...over,
});
const device = (zone: string | null) => ({ id: 'd1', profile_id: 'me', endpoint: 'https://push.example/s/1', p256dh: 'p', auth: 'a', failure_count: 0, time_zone: zone, updated_at: '2026-12-12T00:00:00Z' });
const sentIds = () => vi.mocked(sendToSubscription).mock.calls.map(c => (c[3] as { id: string }).id);

describe('runPushSweep with quiet hours', () => {
  beforeEach(() => vi.mocked(sendToSubscription).mockClear());
  afterEach(() => vi.restoreAllMocks());

  it('at night a like waits and a reminder goes; in the morning the like is sent once', async () => {
    const night = toronto(23);
    const { admin, db } = fakeDb({ notifications: [note('like', 'like', night - 60_000), note('reminder', 'event_reminder', night - 60_000)], devices: [device(TZ)], prefs: [] });
    expect(await runPushSweep(admin, new Date(night))).toMatchObject({ claimed: 2, held: 1, sent: 1, released: 0 });
    expect(sentIds()).toEqual(['reminder']);
    expect(db.notifications[0].push_held_until).toBe(new Date(toronto(32)).toISOString());

    // Still night: nothing moves.
    expect(await runPushSweep(admin, new Date(toronto(30)))).toMatchObject({ claimed: 0, released: 0, sent: 0 });
    // 08:00: sent, the mark cleared, and never again.
    expect(await runPushSweep(admin, new Date(toronto(32)))).toMatchObject({ released: 1, sent: 1 });
    expect(sentIds()).toEqual(['reminder', 'like']);
    expect(db.notifications[0].push_held_until).toBeNull();
    expect(await runPushSweep(admin, new Date(toronto(32, 1)))).toMatchObject({ released: 0, sent: 0 });
  });

  it('no zone, quiet hours off, or daytime: nothing is held', async () => {
    for (const [zone, prefs, at] of [
      [null, [], toronto(23)],
      [TZ, [{ user_id: 'me', push_enabled: true, quiet_hours_enabled: false, quiet_start_min: 1320, quiet_end_min: 480 }], toronto(23)],
      [TZ, [], toronto(14)],
    ] as const) {
      vi.mocked(sendToSubscription).mockClear();
      const { admin } = fakeDb({ notifications: [note('like', 'like', at - 60_000)], devices: [device(zone)], prefs: [...prefs] });
      const out = await runPushSweep(admin, new Date(at));
      expect(out.held ?? 0).toBe(0);
      expect(sentIds()).toEqual(['like']);
    }
  });

  it('the person\'s own hours are the ones used', async () => {
    const prefs = [{ user_id: 'me', push_enabled: true, quiet_hours_enabled: true, quiet_start_min: 1380, quiet_end_min: 360 }];
    const early = fakeDb({ notifications: [note('a', 'like', toronto(22, 29))], devices: [device(TZ)], prefs });
    expect((await runPushSweep(early.admin, new Date(toronto(22, 30)))).held ?? 0).toBe(0);
    const late = fakeDb({ notifications: [note('b', 'like', toronto(23, 4))], devices: [device(TZ)], prefs });
    expect(await runPushSweep(late.admin, new Date(toronto(23, 5)))).toMatchObject({ held: 1 });
    expect(late.db.notifications[0].push_held_until).toBe(new Date(toronto(30)).toISOString());
  });

  it('a held row read meanwhile gets no buzz; one released into hours still quiet is held again', async () => {
    const due = new Date(toronto(23)).toISOString();
    const stamped = { pushed_at: due, push_held_until: due };
    const { admin, db } = fakeDb({
      notifications: [note('read', 'like', toronto(22), { ...stamped, is_read: true }), note('again', 'comment', toronto(22), stamped)],
      devices: [device(TZ)],
      prefs: [],
    });
    expect(await runPushSweep(admin, new Date(toronto(23, 30)))).toMatchObject({ released: 1, held: 1, sent: 0 });
    expect(sentIds()).toEqual([]);
    expect(db.notifications[0].push_held_until).toBeNull();
    expect(db.notifications[1].push_held_until).toBe(new Date(toronto(32)).toISOString());
  });

  it('the morning obeys the burst rule: the newest three, likes on one post as one', async () => {
    const due = new Date(toronto(32)).toISOString();
    const held = (id: string, type: string, minute: number, over: Partial<Row> = {}) => note(id, type, toronto(23, minute), { pushed_at: due, push_held_until: due, ...over });
    const { admin } = fakeDb({
      notifications: [held('c1', 'comment', 1), held('c2', 'comment', 2), held('c3', 'mention', 3), held('c4', 'new_follower', 4), held('c5', 'tag', 5)],
      devices: [device(TZ)],
      prefs: [],
    });
    expect(await runPushSweep(admin, new Date(toronto(32)))).toMatchObject({ released: 5, sent: 3 });
    expect(sentIds()).toEqual(['c3', 'c4', 'c5']);
  });

  it('push switched off stays off, whatever the hour', async () => {
    const { admin } = fakeDb({ notifications: [note('r', 'event_reminder', toronto(12))], devices: [device(TZ)], prefs: [{ user_id: 'me', push_enabled: false }] });
    await runPushSweep(admin, new Date(toronto(12, 1)));
    expect(sentIds()).toEqual([]);
  });
});

describe('the wiring', () => {
  it('migration 348 names what the code reads and writes', () => {
    const sql = read('database/migrations/348_push_quiet_hours.sql');
    for (const col of ['quiet_hours_enabled', 'quiet_start_min', 'quiet_end_min', 'time_zone', 'push_held_until']) expect(sql).toContain(`ADD COLUMN IF NOT EXISTS ${col}`);
    expect(sql).toContain('DEFAULT 1320');
    expect(sql).toContain('DEFAULT 480');
  });
  it('a device reports its zone; the route keeps only a real one and never drops a known one', () => {
    expect(read('src/lib/push/client.ts')).toMatch(/timeZone: deviceTimeZone\(\)/);
    expect(read('src/app/api/push/subscriptions/route.ts')).toMatch(/parsed\.data\.timeZone && isValidTimeZone\(parsed\.data\.timeZone\) \? \{ time_zone: parsed\.data\.timeZone \} : \{\}/);
  });
  it('changing the hours makes what is waiting due, and equal times are refused', () => {
    const route = read('src/app/api/notifications/preferences/route.ts');
    expect(route).toMatch(/\.update\(\{ push_held_until: new Date\(\)\.toISOString\(\) \}\)\s*\.eq\('user_id', user\.id\)\s*\.not\('push_held_until', 'is', null\)/);
    expect(route).toContain('Quiet hours must start and end at different times');
  });
  it('before 348 has run, the sweep still honours "push off"', () => {
    expect(read('src/lib/push/sweep-server.ts')).toMatch(/if \(prefsRead\.error\) throw prefsRead\.error;/);
  });
});
