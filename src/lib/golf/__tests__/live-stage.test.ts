import { describe, expect, it } from 'vitest';
import { finalPreviewModel, type FinalPreviewInput, type PreviewHole } from '../final-preview';
import { finalTitleLine, followedPlayerId, holeTitleLine, liveStageModel, playerCurrentHole, stepFollowed } from '../live-stage';
import { projectHoleStage } from '../hole-stage-svg';
import { buildLiveFeed, feedWords, mergeCheers, sinceLabel, type FeedCheer } from '../live-feed';
import { WATCH_ID_KEY, countWatchers, newWatcherId, watchChannel, watcherId, watchersLabel } from '../../play/watchers';

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const holes = (numbers: number[], strokes = 4): PreviewHole[] => numbers.map(n => ({ hole_number: n, strokes }));
const model = (players: FinalPreviewInput['players'], holeNumbers = range(1, 18)) =>
  finalPreviewModel({ course: { name: 'Pine Hollow' }, indoor: false, formatLabel: 'Stroke Play', date: '2026-12-01', tee: null, units: 'metric', holeNumbers, parOf: () => 4, players });

describe('the followed player', () => {
  it('starts on the owner; a pick wins while that player is in the round', () => {
    expect(followedPlayerId(['a', 'b', 'c'], null, 'b')).toBe('b');
    expect(followedPlayerId(['a', 'b', 'c'], 'c', 'b')).toBe('c');
    expect(followedPlayerId(['a', 'b'], 'gone', 'b')).toBe('b');
    expect(followedPlayerId(['a', 'b'], 'gone', 'also-gone')).toBe('a');
    expect(followedPlayerId([], 'a', 'a')).toBeNull();
  });
  it('the arrows move along the round\'s order and stop at the ends', () => {
    expect(stepFollowed(['a', 'b', 'c'], 'a', 1)).toBe('b');
    expect(stepFollowed(['a', 'b', 'c'], 'c', 1)).toBe('c');
    expect(stepFollowed(['a', 'b', 'c'], 'a', -1)).toBe('a');
    expect(stepFollowed(['a', 'b', 'c'], null, 1)).toBe('a');
    expect(stepFollowed([], 'a', 1)).toBeNull();
  });
});

describe('a player\'s current hole', () => {
  it('the first hole of the round without a score; a skipped hole counts', () => {
    const m = model([{ id: 'a', name: 'A', holes: holes([1, 2, 3, 5]) }]);
    expect(playerCurrentHole(m.players[0])).toBe(4);
    expect(playerCurrentHole(model([{ id: 'a', name: 'A', holes: [] }]).players[0])).toBe(1);
  });
  it('a back nine starts at 10; a full card has none', () => {
    expect(playerCurrentHole(model([{ id: 'a', name: 'A', holes: holes([10, 11]) }], range(10, 18)).players[0])).toBe(12);
    expect(playerCurrentHole(model([{ id: 'a', name: 'A', holes: holes(range(1, 9)) }], range(1, 9)).players[0])).toBeNull();
  });
});

describe('the stage model', () => {
  const m = model([
    { id: 'owner', name: 'Tom', avatarUrl: 't.jpg', holes: [...holes([1, 2]), { hole_number: 3, strokes: 3 }] },
    { id: 'p2', name: 'Sam', holes: holes([1], 6) },
    { id: 'p3', name: 'Lee', holes: [] },
  ]);
  it('the scoreboard: every player in order, holes through, score to par (E before any hole)', () => {
    const s = liveStageModel(m, null, 'owner');
    expect(s.followedId).toBe('owner');
    expect(s.rows.map(r => [r.id, r.index, r.thru, r.toPar, r.atOrUnderPar, r.followed])).toEqual([
      ['owner', 0, 3, '−1', true, true],
      ['p2', 1, 1, '+2', false, false],
      ['p3', 2, 0, 'E', true, false],
    ]);
    expect(s.rows[0]).toMatchObject({ name: 'Tom', avatarUrl: 't.jpg', strokes: 11 });
    expect(s.rows[2].strokes).toBeNull();
  });
  it('the strip is the followed player\'s card, with the hole being played marked', () => {
    const s = liveStageModel(m, null, 'owner');
    expect(s.strip).toHaveLength(18);
    expect(s.strip[2]).toEqual({ hole: 3, strokes: 3, tone: 'good', mark: 'circle', current: false });
    expect(s.strip.filter(c => c.current).map(c => c.hole)).toEqual([4]);
    expect([s.currentHole, s.stageHole]).toEqual([4, 4]);
    expect(s.followed?.id).toBe('owner');
  });
  it('following another player moves the strip and the stage', () => {
    const s = liveStageModel(m, 'p2', 'owner');
    expect(s.rows.map(r => r.followed)).toEqual([false, true, false]);
    expect(s.strip[0]).toMatchObject({ hole: 1, strokes: 6, mark: 'double-square' });
    expect(s.stageHole).toBe(2);
  });
  it('a full card: nothing is current, the stage stays on the last hole; nine holes are nine cells', () => {
    const nine = model([{ id: 'a', name: 'A', holes: holes(range(10, 18)) }], range(10, 18));
    const s = liveStageModel(nine, null, 'a');
    expect(s.strip).toHaveLength(9);
    expect(s.strip.some(c => c.current)).toBe(false);
    expect([s.currentHole, s.stageHole]).toEqual([null, 18]);
  });
  it('no players: an empty stage', () => {
    expect(liveStageModel({ players: [] }, null, 'x')).toEqual({ followedId: null, rows: [], strip: [], currentHole: null, stageHole: null, followed: null });
  });
  it('the title line leaves out what the hole does not know', () => {
    expect(holeTitleLine(5, 538)).toBe('PAR 5 · 538 YDS');
    expect(holeTitleLine(4, null)).toBe('PAR 4');
    expect(holeTitleLine(null, 0)).toBe('');
  });
  it('a final round reads the course: par, yards and tee, each only when known', () => {
    const tee = { name: 'White', colour: null, yards: '6,711', rtgSlp: '71.2 / 128' };
    expect(finalTitleLine({ par: 'Par 72', tee })).toBe('PAR 72 · 6,711 YDS · WHITE');
    expect(finalTitleLine({ par: 'Par 72', tee: { ...tee, yards: '–' } })).toBe('PAR 72 · WHITE');
    expect(finalTitleLine({ par: null, tee: null })).toBe('');
    expect(finalTitleLine({ par: 'Par 36', tee: null })).toBe('PAR 36');
  });
});

describe('the hole, drawn tee-down in the stage\'s box', () => {
  const box = { width: 390, height: 396, inset: { top: 90, right: 70, bottom: 130, left: 20 } };
  const nums = (path: string) => path.split(/[ML Z]+/).filter(Boolean).map(Number);
  it('a hole played due east is turned so the tee is at the bottom and the flag straight above it', () => {
    const d = projectHoleStage({ line: [[45.0, -75.004], [45.0, -75.002], [45.0, -75.0]], ...box })!;
    expect(d.viewBox).toBe('0 0 390 396');
    expect(d.tee!.y).toBeGreaterThan(d.flag.y);
    expect(Math.abs(d.tee!.x - d.flag.x)).toBeLessThan(0.2);
    // Fitted to the inset box's height, centred across it.
    expect(d.tee!.y).toBeCloseTo(396 - 130, 0);
    expect(d.flag.y).toBeCloseTo(90, 0);
    expect(d.tee!.x).toBeCloseTo(20 + (390 - 20 - 70) / 2, 0);
    expect(d.green).toBeNull();
  });
  it('whatever the direction of play, the green is at the top', () => {
    for (const line of [[[45.004, -75], [45, -75]], [[45, -75], [45.003, -75.003]], [[45, -75], [44.999, -74.996]]] as [number, number][][]) {
      const d = projectHoleStage({ line, ...box })!;
      expect(d.tee!.y).toBeGreaterThan(d.flag.y);
      expect(Math.abs(d.tee!.x - d.flag.x)).toBeLessThan(0.2);
    }
  });
  it('a dogleg stays inside the insets, and the flag stands on the green\'s centre', () => {
    const ring: [number, number][] = [[45.0031, -75.0001], [45.0031, 0 - 74.9999], [45.0033, -74.9999], [45.0033, -75.0001], [45.0031, -75.0001]];
    const d = projectHoleStage({ line: [[45.0, -75.0], [45.0015, -75.0012], [45.003, -75.0]], ring, ...box })!;
    const xs: number[] = [];
    const ys: number[] = [];
    for (const path of [d.path!, d.green!]) nums(path).forEach((n, i) => (i % 2 === 0 ? xs : ys).push(n));
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(20 - 0.1);
    expect(Math.max(...xs)).toBeLessThanOrEqual(390 - 70 + 0.1);
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(90 - 0.1);
    expect(Math.max(...ys)).toBeLessThanOrEqual(396 - 130 + 0.1);
    expect(d.green!.endsWith(' Z')).toBe(true);
    // The flag is inside the outline's box, above the line's last point or level with it.
    const gy = nums(d.green!).filter((_, i) => i % 2 === 1);
    expect(d.flag.y).toBeGreaterThan(Math.min(...gy));
    expect(d.flag.y).toBeLessThan(Math.max(...gy));
  });
  it('a green alone is drawn north up with its flag; nothing to draw is null', () => {
    const ring: [number, number][] = [[45, -75], [45, -74.9998], [45.0002, -74.9998], [45.0002, -75]];
    const d = projectHoleStage({ ring, ...box })!;
    expect(d.path).toBeNull();
    expect(d.tee).toBeNull();
    expect(d.green).toMatch(/^M /);
    expect(projectHoleStage({ line: [[45, -75]], ...box })).toBeNull();
    expect(projectHoleStage({ line: null, ring: [], ...box })).toBeNull();
    expect(projectHoleStage({ line: [[45, -75], [45.001, -75]], width: 0, height: 396 })).toBeNull();
  });
});

describe('the feed', () => {
  const players = [
    { id: 'tom', name: 'Tom', index: 0, holes: [{ hole_number: 5, strokes: 4, created_at: '2026-12-01T15:10:00Z' }, { hole_number: 6, strokes: 3, created_at: '2026-12-01T15:25:00Z' }, { hole_number: 7, created_at: '2026-12-01T15:30:00Z' }] },
    { id: 'sam', name: 'Sam', index: 1, holes: [{ hole_number: 5, strokes: 7, created_at: '2026-12-01T15:12:00Z' }] },
  ];
  const cheer = (id: string, key: string, at: string, by: [string, string] | null): FeedCheer => ({ id, cheer: key, at, by: by ? { id: by[0], name: by[1] } : null });
  const feed = (viewerId: string | null, cheers: FeedCheer[] = []) =>
    buildLiveFeed({ players, parOf: () => 4, media: [{ id: 'm1', uploaded_by: 'tom', created_at: '2026-12-01T15:26:00Z', segment_number: 6, media_type: 'image' }, { id: 'm2', uploaded_by: 'gone', created_at: '2026-12-01T15:05:00Z', segment_number: null, media_type: 'video' }], cheers, startedAt: '2026-12-01T14:41:00Z', viewerId });
  const clock = () => '9:41 AM';

  it('newest first, the round\'s start always last; a hole without strokes is no event', () => {
    const items = feed(null);
    expect(items.map(i => i.id)).toEqual(['media:m1', 'hole:tom:6', 'hole:sam:5', 'hole:tom:5', 'media:m2', 'start']);
    expect(items.map(i => feedWords(i, clock))).toEqual([
      { name: 'Tom', rest: 'posted a photo on hole 6' },
      { name: 'Tom', rest: 'finished hole 6' },
      { name: 'Sam', rest: 'finished hole 5' },
      { name: 'Tom', rest: 'finished hole 5' },
      { name: 'A player', rest: 'posted a video' },
      { name: 'Round started', rest: '9:41 AM' },
    ]);
  });
  it('a hole\'s chip: the score and its name in its tone; birdie or better is lit', () => {
    const items = feed(null);
    expect(items[1]).toMatchObject({ kind: 'hole', chip: '3 BIRDIE', tone: 'good', lit: true });
    expect(items[3]).toMatchObject({ chip: '4 PAR', tone: 'good', lit: false });
    expect(items[2]).toMatchObject({ chip: '7 TRIPLE', tone: 'bad', lit: false });
  });
  it('the viewer\'s own rows say You', () => {
    expect(feedWords(feed('tom')[0], clock).name).toBe('You');
    expect(feedWords(feed('tom')[2], clock).name).toBe('Sam');
    // The row keeps the player's own name (their picture's initials come from it).
    expect(feed('tom')[0]).toMatchObject({ name: 'Tom', you: true });
  });
  it('cheers in a row from one sender with one emoji are one row with a count', () => {
    const cheers = [
      cheer('c1', 'fire', '2026-12-01T15:40:00Z', ['fan', 'Sam R.']),
      cheer('c2', 'fire', '2026-12-01T15:40:05Z', ['fan', 'Sam R.']),
      cheer('c3', 'fire', '2026-12-01T15:40:09Z', ['fan', 'Sam R.']),
      cheer('c4', 'clap', '2026-12-01T15:41:00Z', ['fan', 'Sam R.']),
      cheer('c5', 'fire', '2026-12-01T15:42:00Z', ['me', 'Me']),
      cheer('c6', 'fire', '2026-12-01T15:43:00Z', ['fan', 'Sam R.']),
    ];
    const merged = mergeCheers(cheers, 'me');
    expect(merged.map(c => [c.cheer, c.count, c.you, c.at.slice(14, 19)])).toEqual([
      ['fire', 1, false, '43:00'],
      ['fire', 1, true, '42:00'],
      ['clap', 1, false, '41:00'],
      ['fire', 3, false, '40:09'],
    ]);
    expect(merged.map(c => feedWords(c, clock))).toEqual([
      { name: 'Sam R.', rest: 'cheered' },
      { name: 'You', rest: 'cheered' },
      { name: 'Sam R.', rest: 'cheered' },
      { name: 'Sam R.', rest: 'cheered ×3' },
    ]);
    // A merged row's id is its oldest cheer's: one more on top does not remount it.
    expect(merged[3].id).toBe('cheer:c1');
    expect(feed('me', cheers)[0]).toMatchObject({ kind: 'cheer', cheer: 'fire', count: 1 });
  });
  it('cheers with no name read as a number of people', () => {
    const merged = mergeCheers([cheer('a', 'wow', '2026-12-01T15:00:00Z', null), cheer('b', 'wow', '2026-12-01T15:00:02Z', null), cheer('c', 'clap', '2026-12-01T15:01:00Z', null)], 'me');
    expect(merged.map(c => feedWords(c, clock))).toEqual([{ name: '1 person', rest: 'cheered' }, { name: '2 people', rest: 'cheered' }]);
    expect(merged.every(c => !c.you)).toBe(true);
  });
  it('the time since', () => {
    const at = '2026-12-01T15:00:00Z';
    const t = Date.parse(at);
    expect(sinceLabel(at, t + 20_000)).toBe('now');
    expect(sinceLabel(at, t + 2 * 60_000)).toBe('2m');
    expect(sinceLabel(at, t + 14 * 60_000 + 59_000)).toBe('14m');
    expect(sinceLabel(at, t + 3 * 3_600_000)).toBe('3h');
    expect(sinceLabel(at, t + 49 * 3_600_000)).toBe('2d');
    expect(sinceLabel(at, t - 5_000)).toBe('now');
    expect(sinceLabel('nonsense', t)).toBe('');
  });
});

describe('who is watching', () => {
  it('one key per browser: stored once, read back, never the account id', () => {
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    const bytes = () => Uint8Array.from({ length: 16 }, (_, i) => i * 7);
    const first = watcherId(storage, bytes);
    expect(first).toMatch(/^w[0-9a-f]{32}$/);
    expect(store.get(WATCH_ID_KEY)).toBe(first);
    expect(watcherId(storage, () => new Uint8Array(16).fill(255))).toBe(first);
    expect(newWatcherId([0, 15, 255])).toBe('w000fff');
  });
  it('a stored value that is not an id is replaced; a device that cannot store still gets one', () => {
    const storage = { getItem: () => 'user-123', setItem: () => { throw new Error('full'); } };
    expect(watcherId(storage, () => new Uint8Array(16).fill(1))).toBe(`w${'01'.repeat(16)}`);
    expect(watcherId(null, () => new Uint8Array(16).fill(2))).toBe(`w${'02'.repeat(16)}`);
  });
  it('the count is one per key; the label stops at 99+', () => {
    expect(countWatchers({ a: [{}], b: [{}, {}] })).toBe(2);
    expect(countWatchers(null)).toBe(0);
    expect(watchersLabel(7)).toBe('7');
    expect(watchersLabel(120)).toBe('99+');
    expect(watchChannel('gp1')).toBe('round-watch:gp1');
  });
});
