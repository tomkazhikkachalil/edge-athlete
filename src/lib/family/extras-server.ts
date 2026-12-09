// Family console, Phase 6c (docs/specs/family-console.md): the weekly recap,
// the recruiting share card and the family record. Server only. The share
// card's table (330) has ONE writer: this file.

import { createHash, randomBytes } from 'crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { FEATURE_FLAGS } from '../features';
import { activityLine } from './managers';
import { RECORD_MAX, recordArea, type RecordLine } from './record';
import {
  golfBestThisWeek, liveShare, recapSince, shareExpiry, shareState, SHARE_TOKEN_RE,
  type Recap, type ShareCard, type ShareDays,
} from './share-card';

type Admin = SupabaseClient;
const enabled = () => FEATURE_FLAGS.FEATURE_GUARDIAN_PROFILES && FEATURE_FLAGS.FEATURE_FAMILY_CONSOLE_V2;
const hashToken = (raw: string) => createHash('sha256').update(raw).digest('hex');

// ── The weekly recap ────────────────────────────────────────────────────────

const count = async (q: PromiseLike<{ count: number | null; error: unknown }>): Promise<number> => {
  const { count: n, error } = await q;
  return error ? 0 : n ?? 0;
};

/**
 * One athlete's last seven days, from what is already recorded. Read only.
 * Posts: published ones (what a guardian approved or the athlete posted
 * under their Controls). Activities: what the athlete did not mark "only
 * me". Never throws: a recap that cannot be read is no card.
 */
export async function readRecap(admin: Admin, athleteId: string, nowMs = Date.now()): Promise<Recap> {
  const none: Recap = { athleteId, activities: 0, bests: 0, posts: 0, photoUrl: null };
  if (!enabled()) return none;
  try {
    const since = recapSince(nowMs);
    const sinceDay = since.slice(0, 10);
    const [activities, workouts, rounds, postsRes] = await Promise.all([
      count(admin.from('activities').select('id', { count: 'exact', head: true }).eq('profile_id', athleteId).eq('only_me', false).gte('started_at', since)),
      count(admin.from('workout_sessions').select('id', { count: 'exact', head: true }).eq('profile_id', athleteId).eq('status', 'completed').is('profile_hidden_at', null).gte('started_at', since)),
      admin.from('golf_rounds').select('date, gross_score, holes, is_complete').eq('profile_id', athleteId).eq('is_complete', true).is('profile_hidden_at', null).order('date', { ascending: false }).limit(400),
      admin.from('posts').select('id, created_at, status').eq('profile_id', athleteId).gte('created_at', since).is('hidden_at', null).is('profile_hidden_at', null).order('created_at', { ascending: false }).limit(60),
    ]);
    const golf = (rounds.data ?? []) as Array<{ date: string; gross_score: number | null; holes: number | null }>;
    const posts = ((postsRes.data ?? []) as Array<{ id: string; status: string | null }>).filter(p => p.status === null || p.status === 'published');

    let bests = golfBestThisWeek(golf, sinceDay) ? 1 : 0;
    const { readBestsSources } = await import('../workouts/bests-server');
    const src = await readBestsSources(admin, athleteId, { visitor: true });
    if (src.ok) {
      const { bestsOf, foldBests, newPRs } = await import('../workouts/prs');
      const week = src.workouts.filter(s => s.startedAt >= since);
      if (week.length > 0) {
        const history = foldBests(src.sessions.filter(s => s.startedAt < since).map(s => bestsOf(s.exercises)));
        const hits = newPRs(foldBests(week.map(s => bestsOf(s.exercises))), history);
        bests += new Set(hits.map(h => h.exerciseId)).size; // one best per exercise
      }
    }

    let photoUrl: string | null = null;
    if (posts.length > 0) {
      const { data: media } = await admin
        .from('post_media')
        .select('post_id, media_url, media_type, thumbnail_url, display_order')
        .in('post_id', posts.map(p => p.id))
        .order('display_order', { ascending: true });
      const order = new Map(posts.map((p, i) => [p.id, i]));
      const first = [...(media ?? [])].sort((a, b) => (order.get(a.post_id as string) ?? 0) - (order.get(b.post_id as string) ?? 0))
        .map(m => ((m.media_type as string | null)?.startsWith('video') ? (m.thumbnail_url as string | null) : ((m.thumbnail_url as string | null) || (m.media_url as string | null))))
        .find(Boolean);
      photoUrl = first ?? null;
    }
    return {
      athleteId,
      activities: activities + workouts + golf.filter(r => r.date >= sinceDay).length,
      bests,
      posts: posts.length,
      photoUrl,
    };
  } catch (e) {
    console.error('[family] recap read failed:', e);
    return none;
  }
}

// ── The recruiting share card ───────────────────────────────────────────────

interface ShareCardRow { id: string; profile_id: string; expires_at: string; revoked_at: string | null; created_at: string }
const SHARE_SELECT = 'id, profile_id, expires_at, revoked_at, created_at';

export async function readShare(admin: Admin, athleteId: string, nowMs = Date.now()): Promise<ShareCardRow | null> {
  if (!enabled()) return null;
  const { data } = await admin.from('athlete_share_cards').select(SHARE_SELECT).eq('profile_id', athleteId).is('revoked_at', null).order('created_at', { ascending: false }).limit(20);
  return liveShare((data ?? []) as ShareCardRow[], nowMs);
}

/** A new link. Any earlier link stops working: one at a time. The raw
 *  token is returned once and never stored. */
export async function makeShare(admin: Admin, actorId: string, athleteId: string, days: ShareDays, nowMs = Date.now()): Promise<{ token: string; row: ShareCardRow } | null> {
  if (!enabled()) return null;
  const now = new Date(nowMs).toISOString();
  await admin.from('athlete_share_cards').update({ revoked_at: now }).eq('profile_id', athleteId).is('revoked_at', null);
  const token = randomBytes(32).toString('base64url');
  const { data, error } = await admin
    .from('athlete_share_cards')
    .insert({ profile_id: athleteId, token_hash: hashToken(token), created_by: actorId, expires_at: shareExpiry(nowMs, days) })
    .select(SHARE_SELECT)
    .single();
  if (error || !data) {
    console.error('[family] share card insert failed:', error?.message);
    return null;
  }
  const { recordFamilyActivity } = await import('./managers-server');
  await recordFamilyActivity(admin, athleteId, actorId, 'share_card_made', { days });
  return { token, row: data as ShareCardRow };
}

export async function revokeShare(admin: Admin, actorId: string, athleteId: string): Promise<boolean> {
  if (!enabled()) return false;
  const { data, error } = await admin.from('athlete_share_cards').update({ revoked_at: new Date().toISOString() }).eq('profile_id', athleteId).is('revoked_at', null).select('id');
  if (error) return false;
  if ((data ?? []).length > 0) {
    const { recordFamilyActivity } = await import('./managers-server');
    await recordFamilyActivity(admin, athleteId, actorId, 'share_card_off', {});
  }
  return true;
}

/**
 * The card behind a link, or null (unknown, expired, turned off, the
 * athlete is gone, no longer managed, or locked). What it shows: the name,
 * the photo, the sport, the school, the class year, the height, and the
 * headline numbers a visitor to the athlete's public Stats would see. No
 * handle, no id, no way to message.
 */
export async function readShareCard(admin: Admin, token: string, nowMs = Date.now()): Promise<ShareCard | null> {
  if (!enabled() || !SHARE_TOKEN_RE.test(token)) return null;
  const { data: row } = await admin.from('athlete_share_cards').select(SHARE_SELECT).eq('token_hash', hashToken(token)).maybeSingle();
  if (!row || shareState(row as ShareCardRow, nowMs) !== 'on') return null;
  const athleteId = (row as ShareCardRow).profile_id;
  const [{ data: p }, { data: lock }] = await Promise.all([
    admin.from('profiles').select('id, first_name, last_name, full_name, avatar_url, sport, school, class_year, graduation_year, height_cm, supervision_state, departed_at, deletion_requested_at').eq('id', athleteId).maybeSingle(),
    admin.from('athlete_locks').select('profile_id').eq('profile_id', athleteId).maybeSingle(),
  ]);
  // A parked account (deletion asked for, Dec 8 2026) shows nothing either.
  if (!p || p.departed_at || p.deletion_requested_at || p.supervision_state !== 'supervised' || lock) return null;

  const sport = (p.sport as string | null) || null;
  let tiles: Array<{ label: string; value: string }> = [];
  try {
    if (sport === 'golf') {
      const { data: rounds } = await admin.from('golf_rounds').select('gross_score, par').eq('profile_id', athleteId).eq('is_complete', true).is('profile_hidden_at', null).order('date', { ascending: false }).limit(10);
      const { buildGolfStatsTiles } = await import('../sports/server/golf');
      tiles = buildGolfStatsTiles((rounds ?? []) as Array<{ gross_score: number | null; par: number | null }>)?.tiles ?? [];
    } else if (sport) {
      const { readSportProfile, sportProfilePayload } = await import('../sport-profile/sport-profile-server');
      const read = await readSportProfile(admin, athleteId, sport, null, { isOwner: false, actsForProfile: false });
      if (read) tiles = sportProfilePayload(read, false).career.tiles.filter(t => !!t.value).map(t => ({ label: t.label, value: t.value as string }));
    }
  } catch (e) {
    console.error('[family] share card stats failed:', e);
  }
  return {
    name: (p.full_name || [p.first_name, p.last_name].filter(Boolean).join(' ') || 'Athlete') as string,
    avatarUrl: (p.avatar_url as string | null) ?? null,
    sport,
    school: (p.school as string | null) || null,
    classOf: (p.graduation_year as number | null) ?? (p.class_year as number | null) ?? null,
    heightCm: (p.height_cm as number | null) ?? null,
    tiles: tiles.slice(0, 6),
    expiresAt: (row as ShareCardRow).expires_at,
  };
}

// ── The family record ───────────────────────────────────────────────────────

const CONSENT_WORD: Record<string, string> = { granted: 'gave consent', withdrawn: 'withdrew consent', superseded: 'consent replaced by a newer one', review_approved: 'consent review approved', review_rejected: 'consent review rejected' };

/** One time format (the database prints 5 or 6 decimals): the file sorts as text. */
const iso = (t: string) => new Date(t).toISOString();

/** Everything the family did, newest first: consent, approvals, control
 *  and manager changes, emergency info views. Guardians only (the route). */
export async function readRecord(admin: Admin, athleteId: string, athleteFirstName: string): Promise<{ lines: RecordLine[]; truncated: boolean }> {
  const [{ data: acts }, { data: consents }] = await Promise.all([
    admin.from('family_activity').select('actor_id, kind, detail, created_at').eq('profile_id', athleteId).order('created_at', { ascending: false }).limit(RECORD_MAX + 1),
    admin.from('consent_records').select('guardian_user_id, method, action, policy_version, created_at').eq('profile_id', athleteId).order('created_at', { ascending: false }).limit(500),
  ]);
  const rows = acts ?? [];
  const truncated = rows.length > RECORD_MAX;
  const ids = [...new Set([...rows.map(r => r.actor_id as string | null), ...(consents ?? []).map(c => c.guardian_user_id as string | null)].filter((v): v is string => !!v))];
  const { data: people } = ids.length
    ? await admin.from('profiles').select('id, first_name, last_name, full_name').in('id', ids)
    : { data: [] as Array<{ id: string; first_name: string | null; last_name: string | null; full_name: string | null }> };
  const nameOf = (id: string | null) => {
    const p = (people ?? []).find(x => x.id === id);
    return (p?.full_name || [p?.first_name, p?.last_name].filter(Boolean).join(' ') || 'Someone') as string;
  };
  const lines: RecordLine[] = [];
  for (const r of rows.slice(0, RECORD_MAX)) {
    const detail = (r.detail as Record<string, unknown>) ?? {};
    // A coach's view names the coach (the detail), not a manager.
    const who = r.kind === 'emergency_viewed' && typeof detail.name === 'string' ? detail.name : nameOf(r.actor_id as string | null);
    lines.push({ at: iso(r.created_at as string), area: recordArea(r.kind as string), who, what: activityLine(r.kind as string, who, athleteFirstName, detail) });
  }
  for (const c of consents ?? []) {
    const who = nameOf(c.guardian_user_id as string | null);
    const word = CONSENT_WORD[(c.action as string) ?? ''] ?? `consent: ${c.action ?? 'recorded'}`;
    lines.push({
      at: iso(c.created_at as string), area: 'Consent', who,
      what: `${who} ${word}${c.method ? ` (${String(c.method).replace(/_/g, ' ')})` : ''}${c.policy_version ? `, policy ${c.policy_version}` : ''}`,
    });
  }
  return { lines, truncated };
}
