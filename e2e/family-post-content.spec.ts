import { createClient } from '@supabase/supabase-js';
import { test, expect } from './helpers/test';
import { adminClient, createQaChild, createQaUser, deleteQaUser, mintStorageState, requireEnv, E2E_BASE_URL } from './helpers/qa-user';
import { shadowPassword } from '../src/lib/auth/shadow-password';

// Migration 334 (docs/specs/family-console.md, "Leftovers"): the words and
// the media of a managed athlete's PUBLISHED post are not a browser's to
// change; the app's own edit goes back through the Posts level; and the
// database stamps the moment an event's start is moved.
test('a managed athlete\'s published post: a direct table call changes nothing, the app\'s edit waits for a guardian again, a guardian\'s edit does not', async ({ browser }) => {
  test.setTimeout(180_000);
  const admin = adminClient();
  const { url, anonKey } = requireEnv();
  const n = Date.now().toString(36).slice(-5);
  const ids: string[] = [];
  try {
    const parent = await createQaUser({ displayName: 'Jordan Lee', firstName: 'Jordan', lastName: 'Lee' });
    ids.push(parent.id);
    const maya = await createQaChild(parent.id, { firstName: 'Maya', lastName: 'Lee', handle: `qapost${n}`, ageYears: 12 });
    const password = shadowPassword();
    await admin.auth.admin.updateUserById(maya, { password });
    const seed = async (profileId: string, caption: string) => {
      const { data, error } = await admin.from('posts').insert({ profile_id: profileId, caption, hashtags: ['approved'], status: 'published', visibility: 'private' }).select('id').single();
      expect(error, error?.message).toBeNull();
      const media = await admin.from('post_media').insert({ post_id: data!.id, media_url: `https://example.invalid/approved-${n}.jpg`, media_type: 'image', display_order: 1, width: 320, height: 240 });
      expect(media.error, media.error?.message).toBeNull();
      return data!.id as string;
    };
    const post = await seed(maya, `approved ${n}`);
    const read = async (id: string) => (await admin.from('posts').select('caption, hashtags, status').eq('id', id).single()).data;
    const mediaOf = async (id: string) => ((await admin.from('post_media').select('media_url').eq('post_id', id)).data ?? []).map(m => m.media_url as string).sort();

    // ── A direct table call with the athlete's own session (no app screen).
    const child = createClient(url, anonKey, { auth: { autoRefreshToken: false, persistSession: false } });
    const signedIn = await child.auth.signInWithPassword({ email: `${maya}@minors.invalid`, password });
    expect(signedIn.error, signedIn.error?.message).toBeNull();
    await child.from('posts').update({ caption: `rewritten ${n}`, hashtags: ['other'], location_label: 'Somewhere' }).eq('id', post);
    await child.from('post_media').update({ media_url: `https://example.invalid/swapped-${n}.jpg` }).eq('post_id', post);
    await child.from('post_media').insert({ post_id: post, media_url: `https://example.invalid/added-${n}.jpg`, media_type: 'image', display_order: 2 });
    await child.from('post_media').delete().eq('post_id', post);
    expect(await read(post)).toEqual({ caption: `approved ${n}`, hashtags: ['approved'], status: 'published' });
    expect(await mediaOf(post)).toEqual([`https://example.invalid/approved-${n}.jpg`]);

    // ── The app's own edit by the athlete: saved, and waiting for a guardian
    // again (nothing saved in Controls = Together).
    const childCtx = await browser.newContext({ storageState: { cookies: [], origins: [] }, baseURL: E2E_BASE_URL });
    const ctx = await browser.newContext({ storageState: (await mintStorageState(parent)) as never, baseURL: E2E_BASE_URL });
    let res = await ctx.request.post(`/api/guardian/athletes/${maya}/credentials`, { data: { mode: 'pin', secret: '482915' } });
    expect(res.ok(), await res.text()).toBe(true);
    res = await childCtx.request.post('/api/auth/username-login', { data: { username: `qapost${n}`, secret: '482915' } });
    expect(res.ok(), await res.text()).toBe(true);
    // A save that changes nothing people read stays published.
    res = await childCtx.request.put('/api/posts', { data: { postId: post, caption: `approved ${n}`, hashtags: ['approved'] } });
    expect(res.ok(), await res.text()).toBe(true);
    expect((await read(post))?.status).toBe('published');
    res = await childCtx.request.put('/api/posts', { data: { postId: post, caption: `new words ${n}`, hashtags: ['approved'] } });
    expect(res.ok(), await res.text()).toBe(true);
    expect(await read(post)).toEqual({ caption: `new words ${n}`, hashtags: ['approved'], status: 'pending_approval' });
    const { data: bells } = await admin.from('notifications').select('type, metadata').eq('user_id', parent.id).eq('type', 'post_pending_approval');
    expect((bells ?? []).some(b => (b.metadata as { post_id?: string; edited?: boolean } | null)?.post_id === post && (b.metadata as { edited?: boolean }).edited === true)).toBe(true);

    // ── A guardian's edit of a published post is the guardian's own word.
    const second = await seed(maya, `second ${n}`);
    res = await ctx.request.put('/api/posts', { data: { postId: second, caption: `guardian words ${n}`, hashtags: ['approved'] } });
    expect(res.ok(), await res.text()).toBe(true);
    expect(await read(second)).toEqual({ caption: `guardian words ${n}`, hashtags: ['approved'], status: 'published' });

    // ── An adult's own post is theirs to edit as before.
    const own = await seed(parent.id, `mine ${n}`);
    res = await ctx.request.put('/api/posts', { data: { postId: own, caption: `mine, edited ${n}`, hashtags: [] } });
    expect(res.ok(), await res.text()).toBe(true);
    expect((await read(own))?.status).toBe('published');

    // ── The moment an event's start was moved is the database's to write.
    const { data: event, error: eventError } = await admin.from('events').insert({ organizer_id: parent.id, title: `QA skate ${n}`, starts_at: new Date(Date.now() + 86_400_000).toISOString(), ends_at: new Date(Date.now() + 90_000_000).toISOString(), timezone: 'America/Toronto', category: 'practice' }).select('id, starts_at_changed_at').single();
    expect(eventError, eventError?.message).toBeNull();
    expect(event?.starts_at_changed_at).toBeNull();
    const stamp = async () => (await admin.from('events').select('starts_at_changed_at').eq('id', event!.id).single()).data?.starts_at_changed_at as string | null;
    await admin.from('events').update({ title: `QA skate, renamed ${n}`, starts_at_changed_at: '2020-01-01T00:00:00Z' }).eq('id', event!.id);
    expect(await stamp()).toBeNull();
    await admin.from('events').update({ starts_at: new Date(Date.now() + 600_000).toISOString() }).eq('id', event!.id);
    const moved = await stamp();
    expect(moved).not.toBeNull();
    expect(Math.abs(Date.now() - Date.parse(moved!))).toBeLessThan(120_000);
    await admin.from('events').delete().eq('id', event!.id);

    for (const c of [ctx, childCtx]) await c.close();
  } finally {
    for (const id of ids) await deleteQaUser(id).catch(() => {});
  }
});
