import { describe, it, expect } from 'vitest';
import { SWIPE_CLICK_GUARD_MS, SWIPE_MIN_PX, clampIndex, clickBelongsToSwipe, neighbourIndexes, swipeStep } from '../carousel';

describe('swipeStep (a post carousel: tap or swipe)', () => {
  it('a drag to the left is next, to the right is previous', () => {
    expect(swipeStep(-SWIPE_MIN_PX)).toBe(1);
    expect(swipeStep(-200)).toBe(1);
    expect(swipeStep(SWIPE_MIN_PX)).toBe(-1);
  });
  it('a tap or a small drag moves nothing', () => {
    expect(swipeStep(0)).toBe(0);
    expect(swipeStep(SWIPE_MIN_PX - 1)).toBe(0);
    expect(swipeStep(-(SWIPE_MIN_PX - 1))).toBe(0);
    expect(swipeStep(Number.NaN)).toBe(0);
  });
});

describe('clickBelongsToSwipe (a swipe never opens the post)', () => {
  it('a click right after a swipe is the swipe', () => {
    expect(clickBelongsToSwipe(1000, 1000)).toBe(true);
    expect(clickBelongsToSwipe(1000, 1000 + SWIPE_CLICK_GUARD_MS - 1)).toBe(true);
  });
  it('a later click, or one with no swipe before it, is a tap', () => {
    expect(clickBelongsToSwipe(1000, 1000 + SWIPE_CLICK_GUARD_MS)).toBe(false);
    expect(clickBelongsToSwipe(null, 5000)).toBe(false);
    // A clock that went backwards never swallows a tap.
    expect(clickBelongsToSwipe(1000, 900)).toBe(false);
  });
});

describe('neighbourIndexes (which pictures are held ready)', () => {
  it('holds the next one before any move, both once the person has moved', () => {
    expect(neighbourIndexes(0, 4, false, true)).toEqual([1]);
    expect(neighbourIndexes(1, 4, true, true)).toEqual([2, 0]);
  });
  it('the card wraps at its ends, the viewer does not', () => {
    expect(neighbourIndexes(3, 4, true, true)).toEqual([0, 2]);
    expect(neighbourIndexes(3, 4, true, false)).toEqual([2]);
    expect(neighbourIndexes(0, 4, true, false)).toEqual([1]);
    expect(neighbourIndexes(0, 4, true, true)).toEqual([1, 3]);
  });
  it('two items: the other one, once', () => {
    expect(neighbourIndexes(0, 2, true, true)).toEqual([1]);
    expect(neighbourIndexes(1, 2, true, true)).toEqual([0]);
  });
  it('one item, or an index outside the list: nothing', () => {
    expect(neighbourIndexes(0, 1, true, true)).toEqual([]);
    expect(neighbourIndexes(0, 0, true, true)).toEqual([]);
    expect(neighbourIndexes(5, 3, true, true)).toEqual([]);
    expect(neighbourIndexes(-1, 3, true, true)).toEqual([]);
  });
});

describe('clampIndex (the popup opens on the photo that was tapped)', () => {
  it('keeps a real index, pulls a stale one inside the list', () => {
    expect(clampIndex(2, 4)).toBe(2);
    expect(clampIndex(9, 4)).toBe(3);
    expect(clampIndex(-3, 4)).toBe(0);
  });
  it('nothing given, or nothing to show: the first', () => {
    expect(clampIndex(undefined, 4)).toBe(0);
    expect(clampIndex(null, 4)).toBe(0);
    expect(clampIndex(1.5, 4)).toBe(0);
    expect(clampIndex(2, 0)).toBe(0);
  });
});
