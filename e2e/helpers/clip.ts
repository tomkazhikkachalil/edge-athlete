import type { Page } from '@playwright/test';

/**
 * A real clip recorded in the browser (canvas.captureStream + MediaRecorder):
 * `seconds` long, noisy so it does not compress to nothing, at `bitsPerSecond`.
 * Also the Infinity-duration case MediaRecorder files present. Null where the
 * browser has no MediaRecorder.
 */
export async function recordClip(page: Page, { seconds, bitsPerSecond, width = 640, height = 360 }: { seconds: number; bitsPerSecond: number; width?: number; height?: number }): Promise<{ name: string; mimeType: string; buffer: Buffer } | null> {
  const made = await page.evaluate(async ({ seconds, bitsPerSecond, width, height }) => {
    if (!('MediaRecorder' in window)) return null;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d')!;
    const stream = canvas.captureStream(30);
    const mime = MediaRecorder.isTypeSupported('video/webm') ? 'video/webm' : 'video/mp4';
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: bitsPerSecond });
    const chunks: BlobPart[] = [];
    rec.ondataavailable = e => chunks.push(e.data);
    const stopped = new Promise<Blob>(resolve => {
      rec.onstop = () => resolve(new Blob(chunks, { type: mime }));
    });
    rec.start(500);
    const t0 = performance.now();
    const noise = ctx.createImageData(width, height);
    await new Promise<void>(resolve => {
      const draw = () => {
        const t = performance.now() - t0;
        // Noise: every frame differs everywhere, so the encoder spends its bits.
        const d = noise.data;
        for (let i = 0; i < d.length; i += 4) {
          const v = (Math.random() * 255) | 0;
          d[i] = v; d[i + 1] = (v * 7) & 255; d[i + 2] = (v * 13) & 255; d[i + 3] = 255;
        }
        ctx.putImageData(noise, 0, 0);
        if (t < seconds * 1000) requestAnimationFrame(draw);
        else {
          rec.stop();
          resolve();
        }
      };
      draw();
    });
    const blob = await stopped;
    const buf = new Uint8Array(await blob.arrayBuffer());
    let s = '';
    const step = 0x8000;
    for (let i = 0; i < buf.length; i += step) s += String.fromCharCode(...buf.subarray(i, i + step));
    return { data: btoa(s), mime };
  }, { seconds, bitsPerSecond, width, height });
  if (!made) return null;
  return { name: made.mime === 'video/mp4' ? 'clip.mp4' : 'clip.webm', mimeType: made.mime, buffer: Buffer.from(made.data, 'base64') };
}
