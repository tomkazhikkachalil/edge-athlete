// ── The final preview of a golf round (Tom's spec, Nov 30 2026) ──────────────
// Pure: no React, no fetch, only this folder's other pure rules. EVERY golf
// round ends on one preview before it is posted: an already-played round in
// the composer, and a finished live round on its draft page. Two adapters
// (composer state, the saved round) build a `FinalPreviewInput`; this file
// turns it into the one view-model the preview draws. The rules:
//   • the course name is shown ONCE (X1): a club with several courses reads
//     club on the first line, course before the place on the second;
//   • the nines shown are the ROUND's (a 9-hole round shows its nine alone);
//   • a player who has not played every hole of the round wears "Thru N";
//     a player with no hole at all shows a line with no numbers and never
//     opens;
//   • stats count over the holes the player actually PLAYED: fairways over
//     the played holes that have one (not a par 3), greens over the played
//     holes. A player with scores and no stat recorded has no stats row;
//   • temperature and wind speak ONE unit system (X2): °C with km/h, or °F
//     with mph, never mixed;
//   • players keep the order given: the person posting, then partners in the
//     order they were added (X3). Nobody is ranked here.

import { playedScoreName } from './played-entry';
import { scoreMark, type ScoreMarkKind, type ScoreTone } from './score-card';
import { WIND_RANGE, weatherWord } from './round-steps';

export type PreviewUnits = 'metric' | 'imperial';

export interface PreviewHole {
  hole_number: number;
  strokes?: number | null;
  putts?: number | null;
  fairway_hit?: boolean | null;
  green_in_regulation?: boolean | null;
  penalties?: readonly string[] | null;
}

const played = (h: PreviewHole): h is PreviewHole & { strokes: number } => typeof h.strokes === 'number' && h.strokes > 0;
const clean = (s: string | null | undefined): string => (typeof s === 'string' ? s.trim() : '');
const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

// ── The course, named once (X1) ──────────────────────────────────────────────
export interface CourseNaming {
  name: string;
  clubName?: string | null;
  sectionName?: string | null;
  city?: string | null;
  region?: string | null;
  country?: string | null;
}

/** "Ottawa, ON": city and region; the country only when neither is known. */
export function coursePlace(course: Pick<CourseNaming, 'city' | 'region' | 'country'>): string {
  const parts = [clean(course.city), clean(course.region)].filter(Boolean);
  return parts.length > 0 ? parts.join(', ') : clean(course.country);
}

/** The course inside its club: the section's name, or the course's own name
 *  with the club's name taken off its front ("Club, Course", "Club - Course").
 *  Empty when the course IS the club. */
function courseWithinClub(course: CourseNaming, club: string): string {
  const section = clean(course.sectionName);
  if (section && !same(section, club)) return section;
  const name = clean(course.name);
  if (!name || same(name, club)) return '';
  if (name.toLowerCase().startsWith(club.toLowerCase())) {
    const rest = name.slice(club.length).replace(/^[\s,:\-–—·|]+/, '').trim();
    // A two-nine combination is saved as "Club (Front & Back)".
    const inner = /^\((.+)\)$/.exec(rest)?.[1].trim() ?? rest;
    return same(inner, club) ? '' : inner;
  }
  return name;
}

/** The plate's two lines. One course: its name, then the place. A club with
 *  several courses: the club, then "Course · place". */
export function courseTitle(course: CourseNaming): { title: string; sub: string } {
  const place = coursePlace(course);
  const club = clean(course.clubName);
  const name = clean(course.name);
  if (!club) return { title: name, sub: place };
  const within = courseWithinClub(course, club);
  if (!within) return { title: club, sub: place };
  return { title: club, sub: [within, place].filter(Boolean).join(' · ') };
}

/** The badge's letters when the course has no logo: the first letters of its
 *  first two words that start with a letter or a digit. "?" for none. */
export function courseInitials(title: string): string {
  const words = clean(title).split(/\s+/).filter(w => /^[\p{L}\p{N}]/u.test(w));
  const letters = words.slice(0, 2).map(w => Array.from(w)[0].toUpperCase()).join('');
  return letters || '?';
}

// ── Small words ──────────────────────────────────────────────────────────────
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Nov 28" from "2026-11-28" (a timestamp's date part is read the same way).
 *  No Date object, so no time zone can move the day. */
export function shortDate(date: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date);
  const month = m ? MONTHS[Number(m[2]) - 1] : undefined;
  if (!m || !month) return date;
  return `${month} ${Number(m[3])}`;
}

const DASH = '–';

/** "69.9/118"; a side the tee does not know is a dash; null when neither is. */
export function rtgSlp(rating: number | null | undefined, slope: number | null | undefined): string | null {
  const r = typeof rating === 'number' && Number.isFinite(rating) ? String(rating) : null;
  const s = typeof slope === 'number' && Number.isFinite(slope) ? String(Math.round(slope)) : null;
  if (r === null && s === null) return null;
  return `${r ?? DASH}/${s ?? DASH}`;
}

/** The indoor putting rule in the plate's words. */
export function puttingWords(mode: string, gimmeFeet: number): string {
  if (mode === 'gimme') return `Gimme inside ${Math.round(gimmeFeet)} ft`;
  if (mode === 'auto_2') return 'Auto 2 putt';
  return 'Putt out';
}

// ── Conditions in one unit system (X2) ───────────────────────────────────────
/** The wind bands in km/h (the mph bands of `WIND_RANGE`, rounded to whole
 *  kilometres: 5 mph is 8 km/h, 10 is 16, 20 is 32). */
export const WIND_RANGE_KMH: Readonly<Record<string, string>> = {
  calm: '0 to 8 km/h',
  light: '8 to 16 km/h',
  moderate: '16 to 32 km/h',
  strong: '32+ km/h',
};

export interface ConditionsParts {
  /** The stored sky key (the icon follows it); '' when none. */
  sky: string;
  skyWord: string | null;
  temperature: string | null;
  wind: string | null;
}

/** The conditions row's parts; null when nothing was recorded (the row is
 *  hidden). The temperature is stored in °F. */
export function conditionsParts(input: { weather?: string | null; tempF?: number | null; windBand?: string | null; units: PreviewUnits }): ConditionsParts | null {
  const sky = clean(input.weather);
  const skyWord = sky ? weatherWord(sky) : null;
  const f = typeof input.tempF === 'number' && Number.isFinite(input.tempF) ? input.tempF : null;
  const temperature = f === null ? null : input.units === 'metric' ? `${Math.round(((f - 32) * 5) / 9)} °C` : `${Math.round(f)} °F`;
  const band = clean(input.windBand);
  const wind = band ? (input.units === 'metric' ? WIND_RANGE_KMH[band] : WIND_RANGE[band]) ?? null : null;
  if (!skyWord && temperature === null && wind === null) return null;
  return { sky: skyWord ? sky : '', skyWord, temperature, wind };
}

// ── The nines of the round ───────────────────────────────────────────────────
export type NineLabel = 'Out' | 'In';

/** The round's holes as nines: 1–9 is "Out", 10–18 is "In". A nine with no
 *  hole on the round is not shown. */
export function shownNines(holeNumbers: readonly number[]): Array<{ label: NineLabel; holes: number[] }> {
  const sorted = [...new Set(holeNumbers)].filter(n => Number.isInteger(n) && n >= 1 && n <= 18).sort((a, b) => a - b);
  const out = sorted.filter(n => n <= 9);
  const back = sorted.filter(n => n >= 10);
  const nines: Array<{ label: NineLabel; holes: number[] }> = [];
  if (out.length > 0) nines.push({ label: 'Out', holes: out });
  if (back.length > 0) nines.push({ label: 'In', holes: back });
  return nines;
}

// ── A player's stats over the holes played ───────────────────────────────────
export interface PlayedStats {
  putts: number;
  firHit: number;
  /** Played holes that have a fairway (not a par 3). */
  firHoles: number;
  girHit: number;
  /** Played holes. */
  girHoles: number;
  drops: number;
}

/** The stats row, or null when the player has no played hole or no stat was
 *  recorded on any of them (scores only: the row is hidden). */
export function playedStats(holes: readonly PreviewHole[], parOf: (hole: number) => number): PlayedStats | null {
  const stats: PlayedStats = { putts: 0, firHit: 0, firHoles: 0, girHit: 0, girHoles: 0, drops: 0 };
  let recorded = false;
  for (const h of holes) {
    if (!played(h)) continue;
    stats.girHoles += 1;
    const fairway = parOf(h.hole_number) !== 3;
    if (fairway) stats.firHoles += 1;
    if (typeof h.putts === 'number') {
      stats.putts += h.putts;
      recorded = true;
    }
    if (typeof h.fairway_hit === 'boolean') {
      recorded = true;
      if (fairway && h.fairway_hit) stats.firHit += 1;
    }
    if (typeof h.green_in_regulation === 'boolean') {
      recorded = true;
      if (h.green_in_regulation) stats.girHit += 1;
    }
    const drops = h.penalties?.length ?? 0;
    if (drops > 0) {
      stats.drops += drops;
      recorded = true;
    }
  }
  return stats.girHoles > 0 && recorded ? stats : null;
}

// ── The view-model ───────────────────────────────────────────────────────────
export interface FinalPreviewInput {
  course: CourseNaming & { logoUrl?: string | null };
  indoor: boolean;
  /** "Stroke Play", as the format step words it. */
  formatLabel: string;
  /** The course's par when known; otherwise the round's holes are summed. */
  par?: number | null;
  /** YYYY-MM-DD, the day the round was played. */
  date: string;
  tee: { name: string; colour?: string | null; yards?: number | null; rating?: number | null; slope?: number | null } | null;
  /** Outdoor only. */
  conditions?: { weather?: string | null; tempF?: number | null; windBand?: string | null } | null;
  /** Indoor only. */
  putting?: { mode: string; gimmeFeet: number } | null;
  units: PreviewUnits;
  /** The ROUND's holes (a 9-hole round names its nine). */
  holeNumbers: readonly number[];
  parOf: (hole: number) => number;
  /** The person posting first, then partners in the order added. */
  players: ReadonlyArray<{ id: string; name: string; avatarUrl?: string | null; holes: readonly PreviewHole[] }>;
}

export interface PreviewCell {
  hole: number;
  /** null: not played, an empty cell. */
  strokes: number | null;
  tone: ScoreTone;
  mark: ScoreMarkKind;
}

export interface PreviewNine {
  label: NineLabel;
  cells: PreviewCell[];
  /** The nine's strokes over its played holes; null before any. */
  total: number | null;
}

export interface PreviewPlayer {
  id: string;
  name: string;
  avatarUrl: string | null;
  /** The player's place in the round (their colour follows it). */
  index: number;
  /** Holes played, when fewer than the round's; null when finished or none. */
  thru: number | null;
  /** "E", "+3", "−2"; null with no hole played. */
  toPar: string | null;
  /** Even or under par (the number is drawn in the good colour). */
  atOrUnderPar: boolean;
  strokes: number | null;
  /** False with no hole played: the line has no chevron and never opens. */
  opens: boolean;
  nines: PreviewNine[];
  stats: PlayedStats | null;
}

export interface FinalPreviewModel {
  course: { title: string; sub: string; initials: string; logoUrl: string | null };
  /** "Outdoor · Stroke Play". */
  divider: string;
  /** "Par 72"; null when no par is known. */
  par: string | null;
  date: string;
  tee: { name: string; colour: string | null; yards: string; rtgSlp: string } | null;
  /** Outdoor with something recorded; otherwise null (no row). */
  conditions: ConditionsParts | null;
  /** Indoor: the putting rule in words; otherwise null. */
  putting: string | null;
  players: PreviewPlayer[];
  /** One player: the card is always open and has no chevron. */
  solo: boolean;
}

function toParWord(toPar: number): string {
  if (toPar === 0) return 'E';
  return toPar > 0 ? `+${toPar}` : `−${Math.abs(toPar)}`;
}

function previewPlayer(
  player: FinalPreviewInput['players'][number],
  index: number,
  nines: ReturnType<typeof shownNines>,
  parOf: (hole: number) => number,
): PreviewPlayer {
  const onRound = new Set(nines.flatMap(n => n.holes));
  const byHole = new Map<number, PreviewHole & { strokes: number }>();
  for (const h of player.holes) if (played(h) && onRound.has(h.hole_number)) byHole.set(h.hole_number, h);

  let strokes = 0;
  let toPar = 0;
  const cards: PreviewNine[] = nines.map(nine => {
    let total = 0;
    let any = false;
    const cells = nine.holes.map((hole): PreviewCell => {
      const h = byHole.get(hole);
      if (!h) return { hole, strokes: null, tone: 'text', mark: 'none' };
      const par = parOf(hole);
      total += h.strokes;
      any = true;
      strokes += h.strokes;
      toPar += h.strokes - par;
      return { hole, strokes: h.strokes, tone: playedScoreName(h.strokes, par).tone, mark: scoreMark(h.strokes, par) };
    });
    return { label: nine.label, cells, total: any ? total : null };
  });

  const count = byHole.size;
  return {
    id: player.id,
    name: player.name,
    avatarUrl: player.avatarUrl ?? null,
    index,
    thru: count > 0 && count < onRound.size ? count : null,
    toPar: count > 0 ? toParWord(toPar) : null,
    atOrUnderPar: count > 0 && toPar <= 0,
    strokes: count > 0 ? strokes : null,
    opens: count > 0,
    nines: cards,
    stats: playedStats([...byHole.values()], parOf),
  };
}

export function finalPreviewModel(input: FinalPreviewInput): FinalPreviewModel {
  const nines = shownNines(input.holeNumbers);
  const naming = courseTitle(input.course);
  const title = naming.title || 'Golf round';

  const known = typeof input.par === 'number' && input.par > 0 ? input.par : null;
  const summed = nines.flatMap(n => n.holes).reduce((s, hole) => {
    const par = input.parOf(hole);
    return Number.isFinite(par) && par > 0 && s !== null ? s + par : null;
  }, 0 as number | null);
  const par = known ?? (summed !== null && summed > 0 ? summed : null);

  const teeName = clean(input.tee?.name);
  const tee = input.tee && teeName
    ? {
        name: teeName,
        colour: input.tee.colour ?? null,
        yards: typeof input.tee.yards === 'number' && input.tee.yards > 0 ? Math.round(input.tee.yards).toLocaleString('en-US') : DASH,
        rtgSlp: rtgSlp(input.tee.rating, input.tee.slope) ?? DASH,
      }
    : null;

  return {
    course: { title, sub: naming.sub, initials: courseInitials(title), logoUrl: input.course.logoUrl ?? null },
    divider: `${input.indoor ? 'Indoor' : 'Outdoor'} · ${input.formatLabel}`,
    par: par === null ? null : `Par ${par}`,
    date: shortDate(input.date),
    tee,
    conditions: input.indoor || !input.conditions ? null : conditionsParts({ ...input.conditions, units: input.units }),
    putting: input.indoor && input.putting ? puttingWords(input.putting.mode, input.putting.gimmeFeet) : null,
    players: input.players.map((p, i) => previewPlayer(p, i, nines, input.parOf)),
    solo: input.players.length === 1,
  };
}

/** "5/7": a stat's hit count over its holes. */
export function statFraction(hit: number, of: number): string {
  return `${hit}/${of}`;
}
