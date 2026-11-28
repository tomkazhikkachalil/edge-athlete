'use client';

/**
 * Timeline thumbnail strip: sequential seeks through ONE reused low-res
 * canvas. Extracted from TrimTimeline so ClipTimeline (multi-clip round)
 * shares the exact pipeline.
 */

import { useEffect, useState } from 'react';
import { thumbnailTimes } from '@/lib/media/video-math';

export const THUMB_COUNT = 8;
/** How long one load or seek may take before the strip gives up (poster.ts says why). */
const THUMB_EVENT_DEADLINE_MS = 8_000;

// Capture v2 (Sep 2026): the strip is computed once per (object URL, duration)
// for the editor's lifetime — the Cover tab used to re-run all eight seeks
// that the Clips tab had just done. Small (8 × ~2KB data URLs per video).
const thumbCache = new Map<string, string[]>();
const MAX_CACHED_VIDEOS = 12;

export function useTimelineThumbs(videoUrl: string, duration: number): string[] {
  const [thumbs, setThumbs] = useState<string[]>([]);

  useEffect(() => {
    if (!videoUrl || duration <= 0) return;
    let cancelled = false;
    const cacheKey = `${videoUrl}|${duration}`;
    (async () => {
      const cached = thumbCache.get(cacheKey);
      if (cached) {
        await Promise.resolve();
        if (!cancelled) setThumbs(cached);
        return;
      }
      const video = document.createElement('video');
      video.preload = 'metadata';
      video.muted = true;
      video.playsInline = true;
      video.src = videoUrl;
      // Every wait ends (Nov 28 2026): a phone may never fire these, and a
      // strip without thumbnails is better than a decoder held for good.
      const release = () => {
        video.onloadedmetadata = null;
        video.onseeked = null;
        video.onerror = null;
        video.removeAttribute('src');
        video.load();
      };
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('thumbnail video load timed out')), THUMB_EVENT_DEADLINE_MS);
        video.onloadedmetadata = () => { clearTimeout(timer); resolve(); };
        video.onerror = () => { clearTimeout(timer); reject(new Error('thumbnail video load failed')); };
      }).catch(() => undefined);
      if (cancelled || !video.videoWidth) {
        release();
        return;
      }
      // MediaRecorder files report Infinity until force-seeked once
      const { ensureSeekableDuration } = await import('@/lib/media/poster');
      await ensureSeekableDuration(video);
      if (cancelled) {
        release();
        return;
      }
      const canvas = document.createElement('canvas');
      const height = 56;
      canvas.height = height;
      canvas.width = Math.max(1, Math.round((video.videoWidth / video.videoHeight) * height));
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        release();
        return;
      }
      const urls: string[] = [];
      for (const time of thumbnailTimes(duration, THUMB_COUNT)) {
        if (cancelled) break;
        const seeked = await new Promise<boolean>(resolve => {
          const timer = setTimeout(() => resolve(false), THUMB_EVENT_DEADLINE_MS);
          video.onseeked = () => { clearTimeout(timer); resolve(true); };
          video.currentTime = time;
        });
        if (!seeked) break; // the strip stays as it is; the editor works without it
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        urls.push(canvas.toDataURL('image/jpeg', 0.5));
      }
      canvas.width = 0;
      canvas.height = 0;
      release();
      if (urls.length === THUMB_COUNT) {
        if (thumbCache.size >= MAX_CACHED_VIDEOS) thumbCache.delete(thumbCache.keys().next().value as string);
        thumbCache.set(cacheKey, urls);
      }
      if (!cancelled) setThumbs(urls);
    })();
    return () => {
      cancelled = true;
    };
  }, [videoUrl, duration]);

  return thumbs;
}
