/**
 * Poster-frame capture (browser-only). Deliberately plain <video> seek +
 * drawImage — NO WebCodecs — so poster selection works on every browser,
 * including ones where trimming is unavailable.
 */

import { fitWithin, MAX_CANVAS_DIM } from './limits';

const POSTER_MAX_DIM = 1280;

/** Why a grab failed — the poster plan (poster-plan.ts) decides from it whether to retry here or leave it to the server. */
export class PosterError extends Error {
  readonly failure: 'decode' | 'canvas' | 'timeout';
  constructor(failure: 'decode' | 'canvas' | 'timeout', message: string) {
    super(message);
    this.name = 'PosterError';
    this.failure = failure;
  }
}

/**
 * How long one media event may take (Nov 28 2026). `loadedmetadata`,
 * `durationchange` and `seeked` are not promised: WebKit on a phone can
 * hold a `<video preload="metadata">` at nothing (Low Power Mode, memory
 * pressure) and never fire them, and a wait with no end is a "Saving…" that
 * never ends. Longer than the callers' own races (poster-plan.ts: 6 s and
 * 10 s), so those still decide first; this only promises an end.
 */
export const MEDIA_EVENT_DEADLINE_MS = 12_000;

/** Let go of a `<video>`: without this its decoder and its file stay held. */
export function releaseVideo(video: HTMLVideoElement): void {
  video.onloadedmetadata = null;
  video.onseeked = null;
  video.onerror = null;
  try {
    video.removeAttribute('src');
    video.load();
  } catch {
    /* already gone */
  }
}

/**
 * MediaRecorder-produced files (screen recordings, in-browser captures)
 * report duration = Infinity until forced to the end once. Returns the real
 * duration and leaves the element seekable from 0. When the browser never
 * says, the deadline returns what the element has (callers treat a
 * non-finite duration as unknown).
 */
export async function ensureSeekableDuration(video: HTMLVideoElement, deadlineMs: number = MEDIA_EVENT_DEADLINE_MS): Promise<number> {
  if (Number.isFinite(video.duration) && video.duration > 0) return video.duration;
  return new Promise(resolve => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const done = (value: number) => {
      video.removeEventListener('durationchange', onDurationChange);
      if (timer !== null) clearTimeout(timer);
      resolve(value);
    };
    const onDurationChange = () => {
      if (Number.isFinite(video.duration) && video.duration > 0) {
        video.currentTime = 0;
        done(video.duration);
      }
    };
    timer = setTimeout(() => done(video.duration), deadlineMs);
    video.addEventListener('durationchange', onDurationChange);
    video.currentTime = Number.MAX_SAFE_INTEGER;
  });
}

function loadVideo(url: string, deadlineMs: number): Promise<HTMLVideoElement> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    const timer = setTimeout(() => {
      releaseVideo(video);
      reject(new PosterError('timeout', 'Video did not load in time'));
    }, deadlineMs);
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;
    video.onloadedmetadata = () => {
      clearTimeout(timer);
      resolve(video);
    };
    video.onerror = () => {
      clearTimeout(timer);
      releaseVideo(video);
      reject(new PosterError('decode', 'Video could not be loaded'));
    };
    video.src = url;
  });
}

function seek(video: HTMLVideoElement, time: number, deadlineMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new PosterError('timeout', 'Video seek did not finish in time')), deadlineMs);
    video.onseeked = () => {
      clearTimeout(timer);
      resolve();
    };
    video.onerror = () => {
      clearTimeout(timer);
      reject(new PosterError('decode', 'Video seek failed'));
    };
    const end = Number.isFinite(video.duration) ? Math.max(0, video.duration - 0.05) : time;
    video.currentTime = Math.min(Math.max(time, 0), end);
  });
}

/** Capture a jpeg poster frame at `timeSec` from a video file. Always ends:
 *  every wait has a deadline, and the `<video>` is released whatever happens. */
export async function capturePoster(file: File, timeSec: number, deadlineMs: number = MEDIA_EVENT_DEADLINE_MS): Promise<Blob> {
  const url = URL.createObjectURL(file);
  let video: HTMLVideoElement | null = null;
  try {
    video = await loadVideo(url, deadlineMs);
    await ensureSeekableDuration(video, deadlineMs);
    await seek(video, timeSec, deadlineMs);
    const size = fitWithin(
      Math.min(video.videoWidth, MAX_CANVAS_DIM),
      Math.min(video.videoHeight, MAX_CANVAS_DIM),
      POSTER_MAX_DIM
    );
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new PosterError('canvas', 'Canvas 2D context unavailable');
    ctx.drawImage(video, 0, 0, size.width, size.height);
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(b => (b ? resolve(b) : reject(new PosterError('canvas', 'Poster export failed'))), 'image/jpeg', 0.82)
    );
    canvas.width = 0;
    canvas.height = 0;
    return blob;
  } finally {
    if (video) releaseVideo(video);
    URL.revokeObjectURL(url);
  }
}
