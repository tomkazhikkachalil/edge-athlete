import { describe, expect, it } from 'vitest';
import { tileTimeAgo, tileTimeLabel } from '../tile-time';

// A grid tile's short "time ago" (profile grid tile, Dec 18 2026).

const NOW = new Date(2026, 11, 18, 12, 0, 0).getTime();
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

describe('a tile says the time short', () => {
  it('now, minutes, hours, days, weeks', () => {
    expect(tileTimeAgo(ago(20_000), NOW)).toBe('now');
    expect(tileTimeAgo(ago(5 * MIN), NOW)).toBe('5m ago');
    expect(tileTimeAgo(ago(59 * MIN), NOW)).toBe('59m ago');
    expect(tileTimeAgo(ago(3 * HOUR), NOW)).toBe('3h ago');
    expect(tileTimeAgo(ago(2 * DAY), NOW)).toBe('2d ago');
    expect(tileTimeAgo(ago(6 * DAY + 23 * HOUR), NOW)).toBe('6d ago');
    expect(tileTimeAgo(ago(7 * DAY), NOW)).toBe('1w ago');
    expect(tileTimeAgo(ago(29 * DAY), NOW)).toBe('4w ago');
  });
  it('then months and years, always as a time ago', () => {
    expect(tileTimeAgo(ago(30 * DAY), NOW)).toBe('1 mo ago');
    expect(tileTimeAgo(ago(100 * DAY), NOW)).toBe('3 mo ago');
    expect(tileTimeAgo(ago(364 * DAY), NOW)).toBe('12 mo ago');
    expect(tileTimeAgo(ago(365 * DAY), NOW)).toBe('1y ago');
    expect(tileTimeAgo(ago(800 * DAY), NOW)).toBe('2y ago');
  });
  it('a clock that is behind never says the future; a date that cannot be read says nothing', () => {
    expect(tileTimeAgo(new Date(NOW + HOUR).toISOString(), NOW)).toBe('now');
    expect(tileTimeAgo('not a date', NOW)).toBeNull();
    expect(tileTimeAgo(null, NOW)).toBeNull();
  });
  it('the long form for a screen reader', () => {
    expect(tileTimeLabel(ago(20_000), NOW)).toBe('just now');
    expect(tileTimeLabel(ago(MIN), NOW)).toBe('1 minute ago');
    expect(tileTimeLabel(ago(3 * HOUR), NOW)).toBe('3 hours ago');
    expect(tileTimeLabel(ago(14 * DAY), NOW)).toBe('2 weeks ago');
    expect(tileTimeLabel(ago(100 * DAY), NOW)).toBe('3 months ago');
    expect(tileTimeLabel(ago(365 * DAY), NOW)).toBe('1 year ago');
    expect(tileTimeLabel('nope', NOW)).toBeNull();
  });
});
