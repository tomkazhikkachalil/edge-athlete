import { defineConfig, devices } from '@playwright/test';
import { E2E_BASE_URL, bypassHeaders } from './e2e/helpers/qa-user';
import { POLAR_E2E_ENV } from './e2e/helpers/polar-mock';
import { YOUTUBE_E2E_ENV } from './e2e/helpers/youtube-mock';
import { PUSH_E2E_ENV } from './e2e/helpers/push-mock';
import { WEATHER_E2E_ENV } from './e2e/helpers/weather-mock';

/**
 * The e2e suite — runs against a real Supabase backend: STAGING by default
 * (.env.local), production only through `npm run test:e2e:prod`. Global setup
 * creates disposable private-visibility QA users and teardown always deletes
 * them. Locally the env comes from .env.local (loaded by the helpers for
 * setup, and by next itself for the server); in CI the `smoke` job injects
 * repo secrets, skips green when they are absent, and runs only the tests
 * tagged `{ tag: '@smoke' }` (`npm run test:e2e:smoke` — see ci.yml).
 *
 * Target: localhost by default; set E2E_BASE_URL to smoke a real deployment
 * (the local server is then not started). Either way the DATA side is the
 * same real Supabase project, so this only changes which server is exercised.
 *
 * webServer readiness pings `/` (public, 200 without auth) rather than
 * /api/health: Playwright treats a non-2xx as "not ready yet", which would
 * turn a mis-envved 503 into an opaque timeout. health.spec.ts asserts the
 * health endpoint explicitly instead, as the suite's first real check.
 */
export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global-setup.ts',
  globalTeardown: './e2e/global-teardown.ts',
  timeout: 60_000,
  // One retry in CI, and one when smoking a real deployment: over a network
  // a cold serverless function can push a 15s assertion window past the edge.
  // That is environmental, NOT a licence to paper over product flakiness —
  // anything that fails twice is treated as a real defect and investigated.
  retries: process.env.CI || !E2E_BASE_URL.includes('localhost') ? 1 : 0,
  // One worker: specs share a single QA user, and feed-post asserts on that
  // user's own content — parallel specs could interleave.
  workers: 1,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: E2E_BASE_URL,
    // Layout must be measured with mobile emulation OFF — under emulation
    // Chrome expands the layout viewport and real overflows read as clean.
    // That applies to the narrow `mobile` project too: it shrinks the
    // VIEWPORT only, never turns emulation on.
    isMobile: false,
    viewport: { width: 1280, height: 800 },
    trace: 'on-first-retry',
    storageState: 'e2e/.auth/state.json',
    // A Vercel preview needs the automation-bypass header on every request.
    extraHTTPHeaders: bypassHeaders(),
  },
  // Web & Mobile Ship Together (CLAUDE.md): specs tagged @mobile run at phone
  // width; everything else keeps the desktop viewport. grep/grepInvert are
  // complementary so each spec runs in exactly one project.
  projects: [
    { name: 'desktop', grepInvert: /@mobile|@tablet/ },
    {
      name: 'mobile',
      grep: /@mobile/,
      use: {
        viewport: { width: 390, height: 844 },
        // A fake camera for the in-app camera spec (Chromium only; WebKit has
        // no fake device, so that spec skips itself there).
        permissions: ['camera', 'microphone'],
        launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
      },
    },
    // The phone ENGINE, not just the phone width (Sep 2026): Tom's iPhone runs
    // Chrome for iOS, which is WebKit under Chrome's UI. Everything above is
    // Chromium; this project runs the same @mobile specs on WebKit so an
    // engine-only difference (EXIF in createImageBitmap, IndexedDB, WebGL)
    // fails here before it fails on a phone. `npx playwright install webkit`.
    {
      name: 'webkit-mobile',
      grep: /@mobile/,
      // serviceWorkers: 'block' (speed round 2, Oct 4 2026): Playwright's
      // WebKit stalls a page's own fetches under ANY service-worker fetch
      // handler — the installed app's static cache (public/sw.js, ON in
      // production) made every page load here hang at the first API call. A
      // real iPhone does not do this (Tom's device passed the gate), so the
      // worker is kept out of THIS harness only; the Chromium projects still
      // run with it and prove the cache (e2e/sw-static-cache.spec.ts).
      use: { browserName: 'webkit', viewport: { width: 390, height: 844 }, serviceWorkers: 'block' },
    },
    // The ANDROID profile (every-phone round, Oct 9 2026 — Tom: "Apple,
    // android, google, etc."): Chromium again, but as a Pixel 7 — the Android
    // user agent, touch, DPR 2.6, 412×915 and mobile EMULATION ON. Three phone
    // projects, three questions: `mobile` is the honest layout ruler (emulation
    // OFF — see `use` above), `webkit-mobile` is the iPhone engine, `android`
    // is the device a Pixel / Samsung / any Android phone presents (the install
    // prompt branch, touch events, the Android UA every `installMode` and push
    // rule reads). The same fake camera as `mobile`. Nothing to install.
    {
      name: 'android',
      grep: /@mobile/,
      use: {
        ...devices['Pixel 7'],
        permissions: ['camera', 'microphone'],
        launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
      },
    },
    // BRAVE on Android (every-browser round, Oct 16 2026 — a Brave user could
    // not change their cover photo): the `android` phone plus Shields at their
    // defaults — Brave's filter lists blocking and hiding, canvas farbling,
    // no Network Information, push that rejects (e2e/helpers/brave.ts, wired
    // into every context by e2e/helpers/test.ts). bypassCSP: the blocker hides
    // elements with an injected <style>, which our nonce CSP would refuse;
    // real Brave injects past a page's CSP, so this matches it. The lists are
    // fetched into e2e/.cache/ once a week.
    {
      name: 'brave-android',
      grep: /@mobile/,
      use: {
        ...devices['Pixel 7'],
        bypassCSP: true,
        permissions: ['camera', 'microphone'],
        launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--test-third-party-cookie-phaseout'] },
      },
    },
    // FIREFOX (Gecko) at phone width (every-browser round): the third engine —
    // Firefox for Android is the one major phone browser that is neither
    // Chromium nor WebKit. Firefox has no isMobile emulation, so this is the
    // width and touch, not the Android UA. `npx playwright install firefox`.
    {
      name: 'firefox-mobile',
      grep: /@mobile/,
      use: { browserName: 'firefox', viewport: { width: 390, height: 844 }, hasTouch: true },
    },
    // The SMALLEST phone (Dec 9 2026): 320 x 568, the narrow end of "every
    // size". Only the family console's @mobile specs for now (their screens
    // carry the densest rows: Controls, the review deck, Managers); widen the
    // match when another area is proven at this width. Chromium, emulation
    // off, like `mobile`: a layout ruler, not a device.
    {
      name: 'phone-320',
      grep: /@mobile/,
      testMatch: /family-.*\.spec\.ts/,
      use: { viewport: { width: 320, height: 568 } },
    },
    // The TABLET (Dec 14 2026, Tom: tablets follow the large-screen track).
    // The app's switch between its two layouts is `lg`, 1024 px: a tablet held
    // sideways (1180 x 820, an iPad Air) is past it and gets the large-screen
    // layout; held upright (820 x 1180) it is under it and gets the phone
    // layout. Two layout rulers (Chromium with touch, no device emulation),
    // limited to the specs tagged @tablet. Those specs are @smoke too (Dec 16
    // 2026), so the CI smoke job (`--grep @smoke`, every project) runs them here.
    {
      name: 'tablet-landscape',
      grep: /@tablet/,
      use: { viewport: { width: 1180, height: 820 }, hasTouch: true },
    },
    {
      name: 'tablet-portrait',
      grep: /@tablet/,
      use: { viewport: { width: 820, height: 1180 }, hasTouch: true },
    },
  ],
  // Only build/serve locally. Targeting a real deployment (E2E_BASE_URL) must
  // NOT spin up a local server — it would be the wrong code under test and
  // would mask whatever is actually deployed.
  webServer: E2E_BASE_URL.includes('localhost')
    ? {
        command: 'npm run build && npm run start',
        // A stand-in Polar for the LOCAL server only (e2e/polar.spec.ts runs
        // it on this port): the real hosts are never called from a test, and
        // a deployment ignores POLAR_MOCK_BASE in production by itself. The
        // same for phone notifications: throwaway VAPID keys and a stand-in
        // push service (e2e/push.spec.ts).
        env: { ...POLAR_E2E_ENV, ...PUSH_E2E_ENV, ...WEATHER_E2E_ENV, ...YOUTUBE_E2E_ENV },
        url: `${E2E_BASE_URL}/`,
        reuseExistingServer: !process.env.CI,
        timeout: 300_000,
      }
    : undefined,
});
