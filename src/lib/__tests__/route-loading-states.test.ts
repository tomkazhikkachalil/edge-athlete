import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { TAB_BAR_LINKS } from '../tab-bar';

// Route-level loading states (launch phase 3, PR I, Nov 4 2026): the heavy
// signed-in segments carry a loading.tsx that renders the SAME view the page
// shows while it fetches (RouteLoading), so the hand-off is one view, not two.
const SEGMENTS: Array<[string, string]> = [
  ['src/app/(app)/feed', 'Loading your feed...'],
  ['src/app/(app)/athlete/[id]', 'Loading athlete profile...'],
  ['src/app/(app)/u/[username]', 'Loading profile...'],
  ['src/app/(app)/settings', 'Loading...'],
  // Every tab and Messages answer a tap at once (Dec 17 2026): without one, the old page sat still for 0.2–0.8 s.
  ['src/app/(app)/sports/explore', 'Loading...'],
  ['src/app/(app)/live', 'Loading...'],
  ['src/app/(app)/calendar', 'Loading your calendar...'],
  ['src/app/(app)/athlete', 'Loading...'],
  ['src/app/(app)/messages', 'Loading your messages...'],
];
const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');

describe('route loading states', () => {
  it('each heavy segment has a loading.tsx rendering RouteLoading with the page\'s own words', () => {
    for (const [dir, message] of SEGMENTS) {
      const loading = read(`${dir}/loading.tsx`);
      expect(loading, dir).toContain("from '@/components/RouteLoading'");
      expect(loading, dir).toContain(`message="${message}"`);
      expect(loading, dir).not.toMatch(/^'use client'/m);
    }
  });
  it('the page\'s own fetching branch renders the same RouteLoading, with the same message', () => {
    for (const [dir, message] of SEGMENTS) {
      const page = read(`${dir}/page.tsx`);
      expect(page, dir).toContain("import RouteLoading from '@/components/RouteLoading';");
      expect(page, dir).toContain(`<RouteLoading message="${message}"`);
      // The old inline spinner is gone from the fetching branch — one view, one place.
      expect(page.match(/animate-spin rounded-full h-(8|12) w-(8|12) border-b-2 border-brand mx-auto/g) ?? [], dir).toHaveLength(0);
    }
  });
  it('every tab of the phone bar lands on a page with its own loading view, never on a redirect', () => {
    for (const { path: href } of TAB_BAR_LINKS) {
      const dir = `src/app/(app)${href}`;
      expect(fs.existsSync(path.join(process.cwd(), dir, 'loading.tsx')), href).toBe(true);
      expect(read(`${dir}/page.tsx`), href).not.toMatch(/\bredirect\(/);
    }
    // Above the /sports redirect a loading view would answer 200 in place of its 307.
    expect(fs.existsSync(path.join(process.cwd(), 'src/app/(app)/sports/loading.tsx'))).toBe(false);
  });
  it('RouteLoading is pure presentation: no hooks, no client boundary, a polite status region', () => {
    const src = read('src/components/RouteLoading.tsx');
    expect(src).not.toMatch(/^'use client'/m);
    expect(src).not.toMatch(/\buse[A-Z]\w*\(/);
    expect(src).toContain('role="status"');
    expect(src).toContain('aria-live="polite"');
    expect(src).toContain('data-route-loading');
  });
});
