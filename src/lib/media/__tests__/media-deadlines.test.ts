import { describe, it, expect, vi } from 'vitest';
import { ensureSeekableDuration, MEDIA_EVENT_DEADLINE_MS } from '../poster';
import { POSTER_GRAB_DEADLINE_MS, POSTER_RETRY_DEADLINE_MS } from '../poster-plan';
import { mediaFailureContext } from '../report-failure';

// Nov 28 2026 (media on a real iPhone, part 2): no wait on a media event is
// without an end, and a caught failure leaves a trace.

/** A stand-in for a <video> whose events the test fires by hand. */
function fakeVideo(duration: number) {
  const listeners = new Set<() => void>();
  const video = {
    duration,
    currentTime: 0,
    addEventListener: (_: string, fn: () => void) => { listeners.add(fn); },
    removeEventListener: (_: string, fn: () => void) => { listeners.delete(fn); },
  };
  return { video: video as unknown as HTMLVideoElement, raw: video, fire: () => listeners.forEach(fn => fn()), listeners };
}

describe('ensureSeekableDuration', () => {
  it('a known duration answers at once', async () => {
    expect(await ensureSeekableDuration(fakeVideo(12.5).video)).toBe(12.5);
  });
  it('an unknown duration waits for the browser to say, then rewinds', async () => {
    const v = fakeVideo(Infinity);
    const waiting = ensureSeekableDuration(v.video);
    v.raw.duration = 8;
    v.fire();
    expect(await waiting).toBe(8);
    expect(v.raw.currentTime).toBe(0);
    expect(v.listeners.size).toBe(0);
  });
  it('a browser that never says ends at the deadline with what it has, and lets go of the listener', async () => {
    vi.useFakeTimers();
    try {
      const v = fakeVideo(Infinity);
      let answer: number | null = null;
      void ensureSeekableDuration(v.video, 500).then(d => { answer = d; });
      await vi.advanceTimersByTimeAsync(499);
      expect(answer).toBeNull();
      await vi.advanceTimersByTimeAsync(2);
      expect(answer).toBe(Infinity);
      expect(v.listeners.size).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
  it("the event deadline is longer than the callers' own races, so those still decide first", () => {
    expect(MEDIA_EVENT_DEADLINE_MS).toBeGreaterThan(POSTER_GRAB_DEADLINE_MS);
    expect(MEDIA_EVENT_DEADLINE_MS).toBeGreaterThan(POSTER_RETRY_DEADLINE_MS);
  });
});

describe('mediaFailureContext', () => {
  it('carries facts about the file, never its name', () => {
    const ctx = mediaFailureContext({ step: 'queue-upload:composer', kind: 'network', message: 'The upload was interrupted', file: { type: 'video/quicktime', size: 31.46 * 1024 * 1024 } });
    expect(ctx).toEqual({
      level: 'warning',
      tags: { area: 'media', step: 'queue-upload:composer', failure: 'network', media: 'video' },
      extra: { message: 'The upload was interrupted', type: 'video/quicktime', megabytes: 31.5 },
    });
  });
  it('an empty type and a missing file are "unknown"; a long message is cut', () => {
    const ctx = mediaFailureContext({ step: 'hole-attach', message: 'x'.repeat(900), file: { type: '', size: 0 } });
    expect(ctx.tags).toEqual({ area: 'media', step: 'hole-attach', media: 'unknown' });
    expect(ctx.extra.type).toBe('unknown');
    expect(String(ctx.extra.message)).toHaveLength(300);
    expect(mediaFailureContext({ step: 's', message: 'm' }).extra.megabytes).toBe(-1);
  });
});
