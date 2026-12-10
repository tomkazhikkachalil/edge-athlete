import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/uuid';
import { requireAuth, getSupabaseAdmin } from '@/lib/auth-server';
import { filterTrainingRows, aspectHidden } from '@/lib/training-privacy';
import { fetchTrainingPrivacy } from '@/lib/training-privacy-server';
import { toProxyUrl } from '@/lib/media/proxy-url';
import { reportRouteError } from '@/lib/observability/report';
import { TESTED_MAX_SOURCE, TESTED_MAX_SOURCES } from '@/lib/workouts/tested-max';
import { resolveActivityAccess } from '@/lib/activities/read-server';
import { ageForViewer, dobOf } from '@/lib/profiles/age';
import { ageForVisitors } from '@/lib/profiles/age-server';

/**
 * GET /api/vitals?profileId=xxx
 * Returns all body-metrics entries + training posts + athlete birthday for a profile.
 * Public profiles are visible without auth; private profiles require owner auth.
 */
// Viewer-dependent (the owner's rows, a follower's, a block): every answer is `private, no-store`.
export async function GET(request: NextRequest) {
  const response = await readTrainingRows(request);
  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}

async function readTrainingRows(request: NextRequest): Promise<NextResponse | Response> {
  try {
    const supabase = getSupabaseAdmin();
    const { searchParams } = new URL(request.url);
    const profileId = searchParams.get('profileId');
    if (profileId && !isUuid(profileId)) {
      return NextResponse.json({ error: 'Invalid profile ID' }, { status: 400 });
    }

    if (!profileId) {
      return NextResponse.json({ error: 'profileId is required' }, { status: 400 });
    }

    // Optional auth — needed for private profile access
    let currentUserId: string | null = null;
    try {
      const user = await requireAuth(request);
      currentUserId = user.id;
    } catch {
      currentUserId = null;
    }

    // Check profile visibility (+ current body metrics for the summary strip)
    const { data: profile } = await supabase
      .from('profiles')
      .select('id, visibility, birthday, dob, supervision_state, height_cm, weight_kg, weight_display, weight_unit, first_name, avatar_url')
      .eq('id', profileId)
      .single();

    if (!profile) {
      return NextResponse.json({ error: 'Profile not found' }, { status: 404 });
    }

    // The ONE gate of Training's readers (resolveActivityAccess — "one wave" phase 2, Nov 2026): a block either
    // way, a departed athlete, a private profile's accepted followers, and a guardian as the owner. This route kept
    // its own visibility + follow check until now, which never asked about a block.
    const access = currentUserId === profileId ? ({ ok: true, audience: 'owner' } as const) : await resolveActivityAccess(supabase, currentUserId, profileId);
    if (!access.ok) {
      return NextResponse.json({ error: 'This profile is private' }, { status: 403 });
    }
    const isOwner = access.audience === 'owner';

    // Training privacy (migration 122): the profile itself is viewable, so a
    // master-hidden section answers 200 with a hidden flag and empty
    // payloads — the client renders a friendly lock card, not an error.
    // Own query, not part of the select above: pre-122 it degrades to
    // all-visible instead of failing the route.
    const privacy = await fetchTrainingPrivacy(supabase, profileId);
    if (!isOwner && privacy.hidden) {
      return NextResponse.json({
        hidden: true,
        vitals: [],
        trainingPosts: [],
        athleteBirthday: null,
        currentBodyMetrics: null,
        profile: {
          firstName: profile.first_name ?? null,
          avatarUrl: profile.avatar_url ?? null,
        },
      });
    }
    const bodyHidden = aspectHidden(privacy, 'body', isOwner);

    // body-metrics entries (immutable time-series, newest first). Bounded: without a
    // limit PostgREST silently caps at 1000 and would drop the OLDEST entries
    // once an athlete crossed it (a daily logger, inside a year), corrupting
    // every chart's baseline. 2000 newest covers years of real logging; the
    // dashboard derivations already operate on a bounded set. Full history
    // pagination is tracked in the hardening backlog.
    const { data: bodyMetrics, error: bodyMetricsError } = await supabase
      .from('athlete_vitals')
      .select('*')
      .eq('profile_id', profileId)
      .order('recorded_at', { ascending: false })
      .limit(2000);

    if (bodyMetricsError) {
      reportRouteError('Error fetching body metrics:', bodyMetricsError);
      return NextResponse.json({ error: 'Failed to load body metrics' }, { status: 500 });
    }

    // Fetch training posts for this profile (post_category = 'training',
    // migration 077 — 'training' is a category, not a sport_key, since then).
    // Non-owners (even permitted viewers of a public profile) must NOT see
    // the athlete's PRIVATE training posts — filter to public for them.
    let trainingQuery = supabase
      .from('posts')
      .select(`
        id,
        caption,
        sport_key,
        post_category,
        stats_data,
        visibility,
        created_at,
        likes_count,
        comments_count,
        saves_count,
        profile:profile_id (
          id,
          first_name,
          middle_name,
          last_name,
          full_name,
          avatar_url,
          handle
        ),
        media:post_media (
          id,
          media_url,
          media_type,
          display_order,
          thumbnail_url,
          blur_hash
        ),
        likes:post_likes (
          profile_id
        )
      `)
      .eq('profile_id', profileId)
      .eq('post_category', 'training')
      // Published only, owner included (269): the owner's hidden results are
      // listed by results/hidden-list.ts, never here; a draft or a moderated
      // post has no place in Training Activity.
      .eq('status', 'published')
      .order('created_at', { ascending: false })
      .limit(20);

    if (!isOwner) {
      trainingQuery = trainingQuery.eq('visibility', 'public');
    }
    // The viewer's OWN like only (Oct 4 2026): the card tests
    // `likes.some(l => l.profile_id === viewer)`, and a full like list is
    // capped at 1000 rows by PostgREST — the heart went empty on a popular post.
    if (currentUserId) {
      trainingQuery = trainingQuery.eq('likes.profile_id', currentUserId);
    }

    const { data: trainingPostsRaw, error: postsError } = await trainingQuery;

    if (postsError) {
      reportRouteError('Error fetching training posts:', postsError);
      // Non-fatal: return the body metrics even if posts fail
    }

    // The age (Tom, Dec 10 2026): the date of birth leaves the server only for the owner's side. A visitor gets the
    // age as a NUMBER, worked out here, and on a supervised profile only when a guardian turned it on (339).
    const dob = dobOf(profile);
    const age = isOwner ? ageForViewer({ dob, supervised: false, guardianShowsAge: false }, true, new Date()) : await ageForVisitors(supabase, profileId, dob, profile.supervision_state ?? null);

    return NextResponse.json({
      // Aspect filter: body rows drop when body is private, the rest when
      // records is private. Owners always get everything.
      vitals: filterTrainingRows(bodyMetrics || [], privacy, isOwner),
      // Training posts are ordinary posts — their media is post media, proxied
      // under each post's id (governed by the post rule).
      trainingPosts: (trainingPostsRaw || []).map((p) => {
        const post = p as { id: string; media?: Array<{ media_url: string }> };
        return {
          ...post,
          media: (post.media || []).map((m) => ({
            ...m,
            media_url: toProxyUrl(m.media_url, { type: 'post', id: post.id }) ?? m.media_url,
          })),
        };
      }),
      // dob is what Edit Profile saves; birthday is a legacy column kept as
      // fallback. Owner's side only: it dates the "age at this entry" notes,
      // and a run of those would let a visitor work the birthday out.
      athleteBirthday: isOwner ? dob : null,
      currentBodyMetrics: {
        // Height/weight follow the body aspect. The age is a number for
        // everyone; the date of birth is the owner's side's alone.
        heightCm: bodyHidden ? null : profile.height_cm ?? null,
        weightKg: bodyHidden ? null : profile.weight_kg ?? null,
        weightDisplay: bodyHidden ? null : profile.weight_display ?? null,
        weightUnit: bodyHidden ? null : profile.weight_unit ?? null,
        age,
        dob: isOwner ? profile.dob ?? null : null,
      },
      // The dashboard hero's greeting line — display data the viewer can
      // already see on the profile page itself, nothing new is exposed.
      profile: {
        firstName: profile.first_name ?? null,
        avatarUrl: profile.avatar_url ?? null,
      },
      // Owner-only: seeds the settings modal's privacy toggles.
      ...(isOwner ? { trainingPrivacy: privacy } : {}),
    });
  } catch (error) {
    reportRouteError('GET /api/vitals error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

/**
 * POST /api/vitals
 * Add a new body-metric entry. Entries are immutable — this always creates, never updates.
 */
export async function POST(request: NextRequest) {
  try {
    const supabase = getSupabaseAdmin();
    const user = await requireAuth(request);

    const body = await request.json();
    const {
      metric_key,
      metric_category,
      metric_label,
      value,
      value_display,
      unit,
      notes,
      recorded_at,
      linked_post_id,
    } = body;

    if (!metric_key || !metric_category || !metric_label || !unit) {
      return NextResponse.json(
        { error: 'metric_key, metric_category, metric_label, and unit are required' },
        { status: 400 }
      );
    }

    if (value === null || value === undefined) {
      return NextResponse.json({ error: 'value is required' }, { status: 400 });
    }

    const numericValue = Number(value);
    if (isNaN(numericValue) || !isFinite(numericValue)) {
      return NextResponse.json({ error: 'value must be a valid number' }, { status: 400 });
    }

    // A TESTED MAX (Training redesign PR 6, Nov 11 2026 — tested-max.ts): a best the athlete
    // types in on an exercise's page. It is folded with the logged sets, so its shape is held
    // here: a strength row keyed by the exercise's identity, a positive weight or rep count.
    const isTestedMax = body.source === TESTED_MAX_SOURCE;
    if (isTestedMax) {
      const okKey = typeof metric_key === 'string' && /^[\p{L}\p{N}_]{1,80}$/u.test(metric_key);
      const okUnit = unit === 'lbs' || unit === 'kg' || unit === 'reps';
      const okDate = recorded_at === undefined || recorded_at === null || (typeof recorded_at === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(recorded_at) && recorded_at <= new Date(Date.now() + 86_400_000).toISOString().slice(0, 10));
      if (metric_category !== 'strength' || !okKey || !okUnit || !okDate || typeof metric_label !== 'string' || metric_label.trim().length === 0 || metric_label.length > 80 || !(numericValue > 0) || numericValue > 5000) {
        return NextResponse.json({ error: 'A tested max needs an exercise, a weight or rep count above zero, and a date that is not in the future.' }, { status: 400 });
      }
    }

    const { data, error } = await supabase
      .from('athlete_vitals')
      .insert({
        profile_id: user.id,
        metric_key,
        metric_category,
        metric_label,
        value: numericValue,
        value_display: value_display || null,
        unit,
        notes: notes || null,
        recorded_at: recorded_at || new Date().toISOString().split('T')[0],
        // 'tested_max' = a best typed in on an exercise's page (PR 6). 'edge_vitals' = the copy the
        // old finish-step confirm wrote; still accepted from a tab opened before the deploy, and
        // never read as a best (tested-max.ts).
        source: ['manual', 'edge_vitals', TESTED_MAX_SOURCE].includes(body.source) ? body.source : 'manual',
        linked_post_id: linked_post_id || null,
      })
      .select()
      .single();

    if (error) {
      reportRouteError('Error inserting body metric:', error);
      return NextResponse.json({ error: 'Failed to save the body metric' }, { status: 500 });
    }

    return NextResponse.json({ vital: data }, { status: 201 });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('POST /api/vitals error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

/**
 * DELETE /api/vitals?id=<uuid> — remove ONE tested max (Training redesign PR 6).
 * athlete_vitals is append-only for the Data API (010: no UPDATE or DELETE
 * policy), and a mistyped tested max would otherwise be the athlete's best
 * for ever. This is the one door: the signed-in athlete's OWN strength row
 * that THEY entered (`manual` / `tested_max`) — never a body measurement, a
 * test result or another athlete's row. The screen names what is lost before
 * it calls this. 404 for anything else, indistinguishable from not-found.
 */
export async function DELETE(request: NextRequest) {
  try {
    const user = await requireAuth(request);
    const id = new URL(request.url).searchParams.get('id');
    if (!id || !isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from('athlete_vitals')
      .delete()
      .eq('id', id)
      .eq('profile_id', user.id)
      .eq('metric_category', 'strength')
      .in('source', [...TESTED_MAX_SOURCES])
      .select('id');
    if (error) {
      reportRouteError('Error deleting tested max:', error);
      return NextResponse.json({ error: 'Could not remove it' }, { status: 500 });
    }
    if (!data || data.length === 0) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('DELETE /api/vitals error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

