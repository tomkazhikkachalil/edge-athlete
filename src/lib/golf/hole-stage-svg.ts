// ── One hole, drawn for the live stage (Tom's live stage spec, Dec 1 2026) ───
// Pure, zero imports. The stage at the top of a live round's page shows the
// hole being played, DRAWN from what the course's map data holds: the line of
// play (tee → green) and, when there is one, the green's outline. There is no
// fairway, bunker, water or pin in the data, so none is drawn; the flag
// stands on the green's centre (the outline's, else the line's last point).
//
// The hole is turned so the tee is at the bottom and the green at the top,
// and fitted, aspect kept, inside the box less its insets (the stage's own
// overlays: the top row, the cheer rail, the scoreboard). The projection is
// hole-svg.ts's (equirectangular about the shape's own centre), with the
// rotation and a box that is not square.

export type StagePoint = { x: number; y: number };

export interface HoleStageInput {
  /** [lat, lng] points, tee first. Fewer than two: no line. */
  line?: ReadonlyArray<readonly [number, number]> | null;
  /** The green's closed outline, [lat, lng]. */
  ring?: ReadonlyArray<readonly [number, number]> | null;
  width: number;
  height: number;
  inset?: { top?: number; right?: number; bottom?: number; left?: number };
}

export interface HoleStageDrawing {
  viewBox: string;
  /** The line of play, as an SVG path; null without a line. */
  path: string | null;
  /** The green's outline, as an SVG path; null without one. */
  green: string | null;
  tee: StagePoint | null;
  /** Where the flag stands. */
  flag: StagePoint;
}

const round1 = (n: number) => Math.round(n * 10) / 10;
const pair = (p: unknown): p is readonly [number, number] =>
  Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]);

/** The mean of an outline's corners (its closing point, when repeated, counted once). */
function centreOf(ring: ReadonlyArray<readonly [number, number]>): [number, number] {
  const closed = ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1];
  const pts = closed ? ring.slice(0, -1) : ring;
  return [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];
}

/** The hole in the stage's box, or null when there is nothing to draw. */
export function projectHoleStage(input: HoleStageInput): HoleStageDrawing | null {
  const line = (input.line ?? []).filter(pair);
  const ring = (input.ring ?? []).filter(pair);
  const hasLine = line.length >= 2;
  const hasRing = ring.length >= 3;
  if (!hasLine && !hasRing) return null;
  const { width, height } = input;
  if (!(width > 0) || !(height > 0)) return null;

  const all = [...(hasLine ? line : []), ...(hasRing ? ring : [])];
  const lat0 = all.reduce((s, p) => s + p[0], 0) / all.length;
  const lng0 = all.reduce((s, p) => s + p[1], 0) / all.length;
  const k = Math.cos((lat0 * Math.PI) / 180);
  // East and north of the shape's centre, in degrees of latitude.
  const local = (p: readonly [number, number]) => ({ x: (p[1] - lng0) * k, y: p[0] - lat0 });

  const flagAt = hasRing ? centreOf(ring) : line[line.length - 1];
  // Turn the tee → flag direction to straight up. A green alone keeps north up.
  let sin = 0;
  let cos = 1;
  if (hasLine) {
    const tee = local(line[0]);
    const flag = local(flagAt);
    const dx = flag.x - tee.x;
    const dy = flag.y - tee.y;
    const d = Math.hypot(dx, dy);
    if (d > 1e-12) {
      sin = dx / d;
      cos = dy / d;
    }
  }
  // Rotated, then screen space (y grows downward).
  const turn = (p: readonly [number, number]) => {
    const q = local(p);
    return { x: q.x * cos - q.y * sin, y: -(q.x * sin + q.y * cos) };
  };

  const turned = all.map(turn);
  const minX = Math.min(...turned.map(p => p.x));
  const maxX = Math.max(...turned.map(p => p.x));
  const minY = Math.min(...turned.map(p => p.y));
  const maxY = Math.max(...turned.map(p => p.y));
  const inset = { top: 0, right: 0, bottom: 0, left: 0, ...input.inset };
  const boxW = Math.max(1, width - inset.left - inset.right);
  const boxH = Math.max(1, height - inset.top - inset.bottom);
  const spanX = Math.max(maxX - minX, 1e-9);
  const spanY = Math.max(maxY - minY, 1e-9);
  const scale = Math.min(boxW / spanX, boxH / spanY);
  const offX = inset.left + (boxW - (maxX - minX) * scale) / 2;
  const offY = inset.top + (boxH - (maxY - minY) * scale) / 2;
  const place = (p: readonly [number, number]): StagePoint => {
    const t = turn(p);
    return { x: round1(offX + (t.x - minX) * scale), y: round1(offY + (t.y - minY) * scale) };
  };
  const pathOf = (pts: ReadonlyArray<readonly [number, number]>, close: boolean) =>
    pts.map(place).map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ') + (close ? ' Z' : '');

  return {
    viewBox: `0 0 ${width} ${height}`,
    path: hasLine ? pathOf(line, false) : null,
    green: hasRing ? pathOf(ring, true) : null,
    tee: hasLine ? place(line[0]) : null,
    flag: place(flagAt),
  };
}
