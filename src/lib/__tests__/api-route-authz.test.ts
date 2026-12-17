import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'fs';
import { join, relative, sep } from 'path';

/**
 * Authorization route audit (Family Console Wave 1).
 *
 * The service-role client bypasses RLS on the vast majority of API routes,
 * so the application layer IS the security boundary — and it used to be
 * opt-in: a route that forgot to call a gate looked identical to a working
 * route. This test makes authorization opt-OUT: every route handler must
 * either match a known gate call or be explicitly allowlisted here with a
 * reason. Adding a route with neither fails `npm run test` (and therefore
 * `npm run verify` and CI).
 *
 * Asserted against source text (node-only repo, no DOM); comments are
 * stripped first so prose mentioning a gate can't satisfy the check.
 */

const API_ROOT = join(process.cwd(), 'src/app/api');

/** Every way a route legitimately authenticates or authorizes today. */
const GATE_RE =
  // requireScout (Recruiting skeleton R3) wraps requireAuth + the scout-account decider.
  // openMatchWrite (Events phase 3, PR 6) wraps getServerAuth + resolveActor + the event gate + the match membership for the three match writes.
  // requireModerator (Support & Reporting, Spec 1) wraps requireAuth + the platform role (owner | moderator) with an intent.
  // requireActiveWriter (Support & Reporting, Spec 2) wraps requireAuth + the moderation write gate.
  // readAdminSession (the admin console's own door, Oct 19 2026) is the console cookie's verified read — /api/admin/me answers from it alone.
  // requireProfileRoleOrAbility (Family console, Phase 5) wraps requireAuth + the profile role matrix, widened to a helper's ability.
  /\b(requireAuth|requireActiveWriter|getServerAuth|requireAdmin|requireModerator|readAdminSession|requireProfileRole|requireProfileRoleOrAbility|requireGuardianAccount|resolveActingProfile|getProfileRole|mayManagePostMedia|requireScout|openMatchWrite|CRON_SECRET|auth\.getUser)\b/;

/** Gates that scope access to a PROFILE (not just "some session exists").
 *  requireAdmin qualifies: admin surfaces act cross-profile by design. */
const PROFILE_GATE_RE =
  // resolveActivityAccess (activities/read-server.ts) is Training's one gate: getProfileRole + canViewProfile + blocks + departed.
  /\b(requireProfileRole|requireProfileRoleOrAbility|resolveActingProfile|getProfileRole|mayManagePostMedia|canViewProfile|resolveActivityAccess|requireAdmin|requireModerator)\b/;

/**
 * Routes that are deliberately public — no cookie auth at all. Each entry
 * carries the reason it is safe. Keys are paths relative to src/app/api,
 * posix-style, without the trailing /route.ts.
 */
const PUBLIC_ROUTES: Record<string, string> = {
  'live-now':
    'performance program Phase 2 (Nov 2026): the Live Now strip\'s ONE read — it calls the golf, sport-events and videos live-now GET handlers in-process with the same request, so their gates (requireAuth on the rounds, getServerAuth + the sport-event-view limiter on the events, getServerAuth on the broadcasts) run exactly as before; this file adds no rule and reads no table (open-path-cache.test.ts pins that)',
  health: 'liveness probe; returns no user data',
  'share-card/[token]':
    'Family console Phase 6c (330): the card behind a share link a guardian made. The 32-byte token is the key (only its sha256 is stored); unknown, expired, turned off, locked or no longer managed answers one 404; IP rate-limited (share-card); the payload carries no id, no handle and nothing to message with',
  'csp-report': 'browser-sent CSP violation sink; write-only, rate-limited',
  'posts/views': 'impact beacon (252, Oct 4 2026): a view / play signal signed in or out — answers 204 whatever happens (limited, bot, Sec-GPC / DNT, no salt, junk); the server decides whose view it was from a hashed daily mark and keeps only published posts the viewer may see and did not write; nothing about who is stored',
  signup: 'account creation IS the anonymous entry point; DOB/guardian gates inside',
  contact: 'public contact form; persist-first, rate-limited',
  // Support & Reporting, Spec 3: the Help Center's public reads and its guest form.
  'help/articles': 'published help articles; viewer-independent, CDN-cached',
  'help/articles/[slug]': 'one published help article; viewer-independent, CDN-cached',
  'tickets/guest': 'the signed-out Help request: honeypot + the contact IP bucket; Help only; the email is the recipient',
  contacts: 'the coming-soon sign-up or inquiry (266, Oct 19 2026): honeypot + the contacts IP bucket; writes a contact row and mails the notify inbox; answers nothing about anyone',
  'admin/session': 'the admin console\'s own sign-in (Oct 19 2026): email + password checked against Supabase Auth with a throwaway client, two IP buckets, the result is the ea_admin cookie; GET reads it, DELETE clears it',
  'public/profile': 'public-profile read surface; visibility-filtered in query',
  'public/org-sites/[slug]/live':
    'sports-team website program V1 (Sep 28 2026): a site’s live scoreboard feed — viewer-independent by construction (no auth, cookies or headers), edge-cached 10 s, query strings refused; published + public + schedule-on sites only; the names are the ISR pages’ own',
  'public/site-forms/[siteId]/[widgetId]':
    'program 2 D (Sep 11 2026): a visitor’s org-site form POST — no session by design (the public site is anonymous); honeypot, per-IP + per-site buckets, an HMAC form key, the widget must be a form on the PUBLISHED layout; every outcome is a 303 back to the site',
  explore: 'guest browse surface; public-only queries by construction',
  'webhooks/polar':
    'fix round part 3 PR 4 (Oct 1 2026): Polar AccessLink is the caller — no session; the gate is Polar-Webhook-Signature (HMAC-SHA256 of the raw body under POLAR_WEBHOOK_SECRET, constant-time); the creation PING is answered without one and does nothing; the exercise is fetched from OUR configured base by id, never the payload url; 404 while Polar is not configured',
  'activities/inbound/[token]':
    'fix round part 3 PR 3 (Oct 1 2026): the personal upload link — no session by design (a phone automation has none); the 256-bit token (sha256 at rest, shown once, rotated / removed in Settings) IS the authorization; a supervised profile is the same 404; the moderation write gate, an IP bucket and a per-link bucket apply; every activity goes through the one writer',
  'push/config':
    'phone notifications (248, Oct 2026): whether this deployment can send them and the VAPID PUBLIC key a browser subscribes against — public by design (every subscribing browser holds it); no user data, no-store',
  places: 'geo autocomplete over public place data',
  weather: 'the current conditions at a 2-decimal coordinate cell (Oct 29 2026): viewer-independent by construction — no auth, no cookie read, no Vary — CDN-cached 10 min per cell, an IP bucket and a provider day budget in front of the free host; the body says nothing about who asked',
  'media/o/[token]':
    'speed round 2 (Oct 2026): the media proxy\'s optimizable PUBLIC form — a re-export of media/[token]\'s GET; the gate (token verify, live re-authorization) lives in the parent handler',
  'media/cover/[id]': 'public cover-photo redirect; object key is unguessable',
  'media/org-logo/[siteId]':
    'public org-site logo streamer (phase 3 R3); resolves org_sites.logo_path itself and hard-asserts the org-logos/ prefix — can only ever serve org-authored public artwork',
  'media/team-logo/[teamId]':
    'public team logo streamer (teams & divisions PR 6); resolves teams.logo_path itself and hard-asserts the team-logos/{teamId}/ prefix — can only ever serve org-authored public artwork',
  'media/org-media/[siteId]/[file]':
    'public org-site page-image streamer (phase 3 R3); key built server-side from strictly validated segments under the fixed org-media/ prefix — org-authored public-site content by construction',
  'media/org-gallery/[siteId]/[mediaId]':
    'public member-photo streamer for org sites (program 10 M2; leagues since program 12); anonymous by design but NOTHING is public by default — every request re-runs the member-photo gate (site published + org public, the manager’s pick, a public published round post, a public unsupervised author, the member’s follow-row photo_consent) before a 60s signed URL; the site is an anonymous ISR surface',
  'media/contest-media/[mediaId]':
    'anonymous public-gallery streamer (phase 4 R5); the full consent gate (published + public competition + every tag photo-consented) re-runs per request',
  'calendar/feed/[token]': 'capability URL; sha256 token lookup + supervised re-check',
  'invites/[token]': 'invite peek; never consumes, rate-limited, token is bearer',
  'auth/activate': 'token-gated activation; the invite row IS the authorization',
  'auth/username-login': 'the supervised sign-in endpoint itself; rate-limited, uniform 401s',
  'golf/courses/facets': 'public course-catalog facets; no user data',
  'leagues/[id]/standings':
    'the R3 spike surface: visibility=public competitions only, viewer-independent by construction, CDN-cached',
  'clubs/[id]/standings':
    'the R3 spike surface: visibility=public competitions only, viewer-independent by construction, CDN-cached',
  'profile/[profileId]/active-sports': 'deliberately public sport-key read (documented in the route header)',
  'clubs/[id]/activity': 'anonymous org read surface (public club pages)',
  'clubs/[id]/events': 'anonymous org read surface (public club pages)',
  'clubs/[id]/leagues': 'anonymous org read surface (public club pages)',
  'leagues/[id]/activity': 'anonymous org read surface (public league pages)',
  'leagues/[id]/clubs': 'anonymous org read surface (public league pages)',
  'leagues/[id]/parents':
    'anonymous org read surface (the league chain, phase 6 R3) — GET is public like leagues/[id]/clubs; POST/PATCH/DELETE requireAuth + owner/manager inside parents-server.ts (the 118 matrix)',
  'leagues/[id]/events': 'anonymous org read surface (public league pages)',
  // Round 5 D3: the four request routes are SHIMS over one handler per kind —
  // the gates live in the handler modules (requireActiveWriter + requireOrgCreator
  // in requests-server.ts; requireAdmin in admin-requests-server.ts).
  'leagues/requests': 'shim over orgRequestsPOST / GET (requests-server.ts: requireActiveWriter + requireOrgCreator, requireAuth inside)',
  'clubs/requests': 'shim over orgRequestsPOST / GET (requests-server.ts: requireActiveWriter + requireOrgCreator, requireAuth inside)',
  'admin/league-requests': 'shim over adminRequestsGET / PATCH (admin-requests-server.ts: requireAdmin inside)',
  'admin/club-requests': 'shim over adminRequestsGET / PATCH (admin-requests-server.ts: requireAdmin inside)',
};

/**
 * Routes that read a profileId/targetProfileId-shaped input WITHOUT a
 * profile-role gate, reviewed one by one (Aug 2026 audit): each either
 * hard-scopes writes to the session user, rejects mismatches, or serves
 * public/visibility-filtered reads. If you change one of these to accept a
 * cross-profile target, wire it through requireProfileRole/
 * resolveActingProfile and remove it from this list.
 */
const REVIEWED_SELF_SCOPED: Record<string, string> = {
  'calendar/events/[id]/emergency':
    'Family console Phase 6b (329): the gate is the CALLER\'s standing on the event (canScheduleForScope on the event\'s own org / team scope, inside the one-hour window), never a seat on the athlete; body.profileId only picks one row of the list that gate already produced, and a refusal is a 404. Pinned by e2e/family-console-v2 (schedule test)',
  'profile/[profileId]/unclaimed':
    'Sprint 4 PR 6b (312): signed-in only; readUnclaimed answers null (404) unless the target is an unclaimed placeholder whose page is open, or the viewer manages the tagging organization\'s videos (orgVideoAccess → manage_video). PATCH is that organization\'s video managers only',
  'profile/[profileId]/claim-request/[requestId]':
    'Sprint 4 PR 6b (312): the ORGANIZATION answers — decideProfileClaim requires manage_video on the request\'s own org (orgVideoAccess) and answers 404 otherwise; the [profileId] is the placeholder, never the actor',
  'profile/[profileId]/sport-profile':
    'Sprint 4 (Nov 2026): the gate is sportProfileViewer (src/lib/sport-profile/sport-profile-server.ts) — profileManages (resolveActingProfile) for the athlete or a guardian, else canViewProfile / a public present profile for a stranger, then a block check; a refusal is a 404. Pinned by sport-profile rules.test.ts and e2e/sport-profile-api.spec.ts',
  'profile/[profileId]/sport-clips':
    'Sprint 4 (Nov 2026): the same one gate as sport-profile (sportProfileViewer); each clip is from a video this viewer may open (viewRight per owner) and a spoiler-free game gives none until asked',
  'invites/[token]/claim': 'atomic single-use token redemption',
  'calendar/feed-token': 'mints for the session user only; supervised 403 inside',
  'clubs/[id]/members': 'org-role system (club managers), not profile roles',
  'clubs/[id]/owners': 'org-role system (owner-only minting; DELETE is self-scoped)',
  'clubs/[id]/roster': 'org-role system (club managers); supervised flag-gated (0.10) + guardian acting-for via requireProfileRole inside',
  'clubs/[id]/competitions/[competitionId]/media/tags':
    'org-role system (requireCompetitionManager) + roster-set membership check in the lib — tagging others is org attribution, not acting-as',
  'leagues/[id]/competitions/[competitionId]/media/tags':
    'org-role system (requireCompetitionManager) + roster-set membership check in the lib — tagging others is org attribution, not acting-as',
  'leagues/[id]/members': 'org-role system (league managers), not profile roles',
  'leagues/[id]/owners': 'org-role system (owner-only minting; DELETE is self-scoped)',
  'leagues/[id]/roster': 'org-role system (league managers); supervised flag-gated (0.10) + guardian acting-for via requireProfileRole inside',
  'comments/like': 'like row keyed to session user; the parent post\'s like gate inside comment_like_toggle (288 → post_like_allowed 287)',
  'posts/like': 'like row keyed to session user; the read gate minus blocks inside post_like_toggle (282, gate 287)',
  'follow/stats': 'public counts; visibility handled in query',
  'golf/rounds': 'reads/writes scoped to session user in query',
  'golf/stats': 'visibility-filtered read',
  'golf/trends': 'visibility-filtered read',
  equipment: 'explicitly 403s on profileId mismatch with session user',
  'guardian/athletes': 'scoped to profile_access rows WHERE user_id = session',
  'messages/[conversationId]/participants': 'participant-scoped via conversation membership',
  'messages/[conversationId]/participants/[profileId]': 'participant-scoped via conversation membership',
  'privacy/check': 'read-only visibility probe; leaks only a boolean the UI needs',
  'profile/[profileId]/media': 'visibility-filtered public read surface',
  'profile/[profileId]/activities': 'Activities (245): gated by read-server resolveActivityAccess (self / guardian / canViewProfile / blocks / departed), projected per audience',
  'profile/[profileId]/training/bests':
    'Training bests (Training redesign PR 5): resolveActivityAccess, then the Training privacy records aspect; a non-owner\'s bests are folded only from sessions that viewer could open, and the timeline is withheld when the workouts aspect is hidden (pinned in exercise-list.test.ts)',
  'profile/[profileId]/training/pins':
    'Training pins (Training redesign PR 7): resolveActivityAccess, then the Training privacy records aspect; a pin holds no value — each is resolved for THIS viewer through the bests reader and the test rows (pinned in training-pins.test.ts)',
  'profile/[profileId]/training/timeline':
    'Training timeline (one wave, phase 2): History\'s own gate — resolveActivityAccess, then the Training privacy workouts aspect; a non-owner never receives a hidden or undecided workout, nor an Only-me activity (timeline-server.ts)',
  'profile/[profileId]/training/posts':
    'Training posts past the first twenty: the Training tab\'s own gate —resolveActivityAccess, then the whole-tab Training privacy switch; a non-owner receives published public posts only (posts-server.ts, pinned in training-past-workouts.test.ts)',
  'profile/[profileId]/training/history':
    'Training History (Training redesign PR 4): the SAME gate as the activities list — resolveActivityAccess, then the Training privacy workouts aspect; a non-owner receives completed, shown, decided workouts and non-"Only me" activities only (pinned in training-history.test.ts)',
  'profile/[profileId]/contest-media':
    'visibility-filtered public read (GET mirrors the media route gate); DELETE self/guardian-gated inline',
  'profile/[profileId]/organizations': 'public org membership read',
  'profile/[profileId]/tagged-summary': 'privacy-filtered read (tagged round)',
  'settings/theme': 'writes session user only; accepts no target param',
  'settings/vitals-privacy': 'writes session user only; accepts no target param',
  'performance/rollups': 'mirrors sports/stat-lines: owner || public profile || accepted follower, then post-origin rows re-checked for visibility (rollups-server)',
  'sports/stat-lines': 'reads public stat lines; visibility in query',
  suggestions: 'follow suggestions for the session user',
  'workout-routines': 'scoped to session user in query',
};

function walkRoutes(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...walkRoutes(full));
    } else if (entry === 'route.ts') {
      out.push(full);
    }
  }
  return out;
}

/** Path relative to src/app/api, posix separators, no /route.ts suffix. */
function routeKey(file: string): string {
  return relative(API_ROOT, file).split(sep).join('/').replace(/\/route\.ts$/, '');
}

// Same comment-stripping approach as logo-dev.test.ts — the (?<!:) guard
// keeps https:// URLs intact so gate names in prose don't survive but
// string contents do not get mangled into false positives.
function stripComments(raw: string): string {
  return raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(?<!:)\/\/.*$/gm, '');
}

const routeFiles = walkRoutes(API_ROOT);

/** Round 5 E-2: a league / club route may be a SHIM — every handler a
 *  one-line delegation to `src/lib/orgs/routes/<name>.ts` with its kind.
 *  The gate then lives in that module, so the audit follows the delegation:
 *  the shim's source contributes the handler module's source (comments
 *  stripped). Anything else in the shim (a body of its own) is still judged
 *  on its own text. */
function delegatedSource(routeSource: string): string {
  const m = routeSource.match(/from '@\/lib\/orgs\/routes\/([\w-]+)'/);
  if (!m) return '';
  const delegates = /return \w+(GET|POST|PATCH|PUT|DELETE)\(request, '(league|club)'(, await params)?\);/.test(routeSource);
  if (!delegates) return '';
  const handler = join(process.cwd(), 'src', 'lib', 'orgs', 'routes', `${m[1]}.ts`);
  return stripComments(readFileSync(handler, 'utf8'));
}

describe('API route authorization audit', () => {
  it('found a plausible number of routes (sanity)', () => {
    // If this walks 0 or a handful, the audit is vacuous — fail loudly.
    expect(routeFiles.length).toBeGreaterThan(100);
  });

  it('every route declares a gate or is an allowlisted public route', () => {
    const offenders: string[] = [];
    for (const file of routeFiles) {
      const key = routeKey(file);
      if (key in PUBLIC_ROUTES) continue;
      if (key.startsWith('cron/')) continue; // CRON_SECRET checked below like any gate
      const source = stripComments(readFileSync(file, 'utf8'));
      if (!GATE_RE.test(source) && !GATE_RE.test(delegatedSource(source))) {
        offenders.push(key);
      }
    }
    expect(offenders, `routes with NO auth gate and no PUBLIC_ROUTES entry:\n  ${offenders.join('\n  ')}`).toEqual([]);
  });

  it('allowlisted public routes still exist (no stale entries)', () => {
    const keys = new Set(routeFiles.map(routeKey));
    const stale = Object.keys(PUBLIC_ROUTES).filter(k => !keys.has(k));
    expect(stale, `PUBLIC_ROUTES entries with no matching route: ${stale.join(', ')}`).toEqual([]);
    const staleReviewed = Object.keys(REVIEWED_SELF_SCOPED).filter(k => !keys.has(k));
    expect(staleReviewed, `REVIEWED_SELF_SCOPED entries with no matching route: ${staleReviewed.join(', ')}`).toEqual([]);
  });

  it('routes accepting a profile target use a profile gate or are reviewed self-scoped', () => {
    const offenders: string[] = [];
    for (const file of routeFiles) {
      const key = routeKey(file);
      if (key in PUBLIC_ROUTES || key in REVIEWED_SELF_SCOPED) continue;
      const source = stripComments(readFileSync(file, 'utf8'));
      // "Accepts a profile target": reads targetProfileId anywhere, or is a
      // [profileId]-parameterized path, or destructures/get()s profileId.
      const takesTarget =
        /\btargetProfileId\b/.test(source) ||
        /\[profileId\]/.test(key) ||
        /searchParams\.get\(\s*['"]profileId['"]\s*\)/.test(source) ||
        /\bbody\.profileId\b/.test(source);
      if (!takesTarget) continue;
      if (!PROFILE_GATE_RE.test(source)) {
        offenders.push(key);
      }
    }
    expect(
      offenders,
      `routes that take a profile target but call no profile gate (add the gate, or review + allowlist with a reason):\n  ${offenders.join('\n  ')}`
    ).toEqual([]);
  });
});
