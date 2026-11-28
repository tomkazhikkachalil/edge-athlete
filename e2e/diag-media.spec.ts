import path from 'path';
import { test, expect } from './helpers/test';
import { recordClip } from './helpers/clip';

// The media diagnostic page (Sep 3 2026, round 9): every step the composer
// runs on a picked file, logged on screen. Headless cannot run a camera, but
// the library input exercises the same pipeline; this pins that each step
// reports a line (with dimensions where it decodes) rather than stalling.
test('the media diagnostic logs every pipeline step for a library pick @mobile', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/app/diag/media');
  await expect(page.getByRole('heading', { name: 'Media diagnostic' })).toBeVisible({ timeout: 20_000 });

  const log = page.getByTestId('diag-log');
  await expect(log).toContainText('[env] webgl2', { timeout: 20_000 });
  await expect(log).toContainText('[ready]', { timeout: 20_000 });

  await page.getByTestId('diag-library-input').setInputFiles(path.join(__dirname, 'fixtures', 'photo.png'));

  await expect(log).toContainText('[change] library: 1 file(s)');
  await expect(log).toContainText('[file] photo.png · image/png');
  await expect(log).toContainText('[validate] accepted 1');
  await expect(log).toContainText(/\[img\.decode\] \d+×\d+ \d+ms/, { timeout: 30_000 });
  await expect(log).toContainText(/\[editor\] decodeImage \d+×\d+/, { timeout: 30_000 });
  await expect(log).toContainText(/\[renderImage\] image\/jpeg \d+KB/, { timeout: 30_000 });
  await expect(log).toContainText('[done]', { timeout: 30_000 });
  // Nothing failed along the way on an engine that supports the pipeline.
  await expect(log).not.toContainText('FAILED');
  await expect(log).not.toContainText('[unhandledrejection]');
});

// Nov 28 2026 (media on a real iPhone, part 3): the screens' own steps — the
// device copy, the tile's <video>, the poster grab, the real upload queue —
// on a clip LONGER than five seconds and past the resumable line, the shape
// no other test had. Each step reports a line; none fails or stalls.
test('the media diagnostic runs the screens\' steps on an 8-second clip @mobile', async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto('/app/diag/media');
  const log = page.getByTestId('diag-log');
  await expect(log).toContainText('[ready]', { timeout: 30_000 });

  const clip = await recordClip(page, { seconds: 8, bitsPerSecond: 8_000_000 });
  test.skip(!clip, 'MediaRecorder unavailable in this browser');
  await page.getByTestId('diag-library-input').setInputFiles(clip!);
  await expect(log).toContainText('[validate] accepted 1');
  await expect(log).toContainText('[done]', { timeout: 60_000 });

  await page.locator('[data-diag-pipeline]').click();
  await expect(log).toContainText(/\[pipeline\] device copy saved \d+ms/, { timeout: 30_000 });
  await expect(log).toContainText(/\[pipeline\] device copy read back \d+KB/, { timeout: 30_000 });
  await expect(log).toContainText(/\[pipeline\] tile video: frame ready \d+×\d+/, { timeout: 30_000 });
  await expect(log).toContainText(/\[pipeline\] poster \d+KB/, { timeout: 30_000 });
  await expect(log).toContainText(/\[pipeline\] queue tile \d+ms/, { timeout: 30_000 });
  await expect(log).toContainText(/\[pipeline\] queue (stored|processing) \d+ms/, { timeout: 150_000 });
  await expect(log).toContainText('[pipeline] done');
  await expect(log).not.toContainText('FAILED');
  await expect(log).not.toContainText('TIMEOUT');
  await expect(log).not.toContainText('[unhandledrejection]');
  // The clip's size, for the record: the log says what went through.
  console.log(`[diag-media] clip ${clip!.mimeType} ${Math.round(clip!.buffer.length / 1024)}KB`);
});
