import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { resolveLiveRow } from '@/lib/notification-live';

// Nov 30 2026: a LIVE notification takes its actor from the server (the list
// read's own source), never from a browser read of `profiles` — RLS answers
// nothing there for a private account the viewer does not follow, and the row
// showed the type icon instead of the avatar until a reload.
const read = (f: string) => fs.readFileSync(path.join(process.cwd(), f), 'utf8');

type Row = { id: string; type: string; actor_id?: string; actor?: { id: string; avatar_url?: string } | null };
const raw: Row = { id: 'n1', type: 'follow_request', actor_id: 'p1' };

describe('resolveLiveRow', () => {
  it('the server row wins, over the raw one (the actor arrives, the raw fields stay)', () => {
    const out = resolveLiveRow(raw, { notification: { id: 'n1', type: 'follow_request', actor: { id: 'p1', avatar_url: 'https://x/a.jpg' } } });
    expect(out).toEqual({ id: 'n1', type: 'follow_request', actor_id: 'p1', actor: { id: 'p1', avatar_url: 'https://x/a.jpg' } });
  });
  it('a hidden actor (muted / blocked) → no row, as a reload would show none', () => {
    expect(resolveLiveRow(raw, { hidden: true })).toBeNull();
  });
  it('no answer → the raw row: a live notification is never lost', () => {
    expect(resolveLiveRow(raw, null)).toBe(raw);
    expect(resolveLiveRow(raw, undefined)).toBe(raw);
  });
  it('an answer for another row, or an error body, is not used', () => {
    expect(resolveLiveRow(raw, { notification: { id: 'other', type: 'like' } })).toBe(raw);
    expect(resolveLiveRow(raw, { error: 'Notification not found' } as never)).toBe(raw);
  });
});

describe('the live path asks the server', () => {
  const provider = read('src/lib/notifications.tsx');
  const route = read('src/app/api/notifications/[id]/route.ts');
  const pure = read('src/lib/notification-live.ts');
  it('the provider makes no browser read of profiles; it asks the one-row route and applies the rule', () => {
    expect(provider).not.toMatch(/\.from\('profiles'\)/);
    expect(provider).toMatch(/fetch\(`\/api\/notifications\/\$\{raw\.id\}`/);
    expect(provider).toMatch(/const incoming = resolveLiveRow\(raw, answer\);\s*if \(!incoming\) return;/);
  });
  it('the route: the owner\'s row only, the list read\'s actor keys, the hidden rule, never cached', () => {
    const get = route.slice(route.indexOf('export async function GET('), route.indexOf('export async function PATCH('));
    expect(get).toMatch(/await requireAuth\(request\)/);
    expect(get).toMatch(/\.eq\('id', id\)\s*\.eq\('user_id', user\.id\)/);
    expect(get).toMatch(/\.select\('id, first_name, middle_name, last_name, full_name, avatar_url, handle'\)/);
    expect(get).toMatch(/if \(hidden\.has\(actorId\)\) \{\s*return NextResponse\.json\(\{ hidden: true \}, \{ headers: NO_STORE \}\);/);
    expect(get).toMatch(/if \(error instanceof Response\) return error;/);
    expect(route).toMatch(/const NO_STORE = \{ 'Cache-Control': 'private, no-store' \};/);
    expect(get.match(/NextResponse\.json\(/g)?.length).toBe(get.match(/NO_STORE/g)?.length);
  });
  it('the rule is a zero-import module', () => {
    expect(pure).not.toMatch(/^import /m);
  });
  it('both surfaces render the actor through the shared, host-guarded avatar', () => {
    expect(read('src/app/(app)/app/notifications/page.tsx')).not.toMatch(/from 'next\/image'/);
    expect(read('src/app/(app)/app/notifications/page.tsx')).toMatch(/<AvatarImage/);
    expect(read('src/components/NotificationBell.tsx')).toMatch(/<AvatarImage/);
  });
});
