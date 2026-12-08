// Pure core of the rate limiter: config + key/header arithmetic, no
// framework or Supabase imports so the node-only vitest suite can cover it
// (the storage-sweep/guardian-invites pattern). The server glue that talks
// to Postgres lives in ./rate-limit.ts and re-exports everything here.

export interface RateLimitRule {
  /** Requests allowed per window. */
  max: number;
  windowSeconds: number;
  /** 'ip' = unauthenticated surface; 'user' = per-account. */
  keyBy: 'ip' | 'user';
  /** Optional 429 body override (login UIs surface this text). */
  message?: string;
  /** SHADOW: count and LOG what would be refused, never refuse (maintenance
   *  pass, Oct 10 2026 — Tom: "log hits before blocking anyone"). A shadow
   *  bucket becomes a real one only after its logs show real traffic sits
   *  well under it. */
  shadow?: boolean;
}

const ATTEMPTS_MESSAGE = 'Too many attempts. Please wait a few minutes.';

// The single tuning surface. One named action per throttled behaviour;
// actions shared across routes ('upload', 'like') pool their budget on
// purpose. Windows are fixed (reset windowSeconds after the first hit),
// enforced atomically in Postgres by rate_limit_hit() (migration 094).
export const RATE_LIMITS = {
  // ── Unauthenticated (IP-keyed): no account cost to an attacker ──────────
  contact: { max: 5, windowSeconds: 600, keyBy: 'ip' },
  // Program 2, D (Sep 11 2026): a public org-site form — per visitor, and a
  // per-SITE day cap (keyed 'user' with the site id as the identifier).
  'site-form': { max: 5, windowSeconds: 600, keyBy: 'ip' },
  'site-form-site': { max: 50, windowSeconds: 86400, keyBy: 'user' },
  // The contact list (266, Oct 19 2026): a sign-up or an inquiry from the coming-soon page.
  contacts: { max: 5, windowSeconds: 3600, keyBy: 'ip' },
  // The seen mark (267, Oct 19 2026): one per account per day by design; the bucket only stops a runaway client.
  seen: { max: 10, windowSeconds: 60, keyBy: 'user' },
  signup: { max: 5, windowSeconds: 3600, keyBy: 'ip' },
  activate: { max: 5, windowSeconds: 900, keyBy: 'ip', message: ATTEMPTS_MESSAGE },
  // Two buckets on username-login: the per-(ip,username) bucket alone lets a
  // distributed attacker probe many usernames from one IP — the plain-IP
  // bucket closes that.
  'username-login': { max: 5, windowSeconds: 900, keyBy: 'ip', message: ATTEMPTS_MESSAGE },
  'username-login-ip': { max: 20, windowSeconds: 900, keyBy: 'ip', message: ATTEMPTS_MESSAGE },
  reauth: { max: 5, windowSeconds: 900, keyBy: 'ip', message: ATTEMPTS_MESSAGE },
  // The admin console's own sign-in (Oct 19 2026): the username-login pair — per IP, then per IP + email.
  'admin-login-ip': { max: 20, windowSeconds: 900, keyBy: 'ip', message: ATTEMPTS_MESSAGE },
  'admin-login': { max: 5, windowSeconds: 900, keyBy: 'ip', message: ATTEMPTS_MESSAGE },
  'handle-check': { max: 30, windowSeconds: 60, keyBy: 'ip' },
  // Real-user page timings beacons (305): a page sends one batch; sixty a minute from one address is a browser, more is a script.
  'page-timings': { max: 60, windowSeconds: 60, keyBy: 'ip' },
  // Course picker search — anonymous-reachable and it reads cross-user
  // course history; the golf_courses catalog makes it a scraping target.
  // 120/min, not 30: a typing user fires one request per debounced
  // keystroke plus browse-on-focus, and 30 was hit in normal composing
  // (Tom, Aug 23). Still throttles enumeration to a crawl.
  'course-search': { max: 120, windowSeconds: 60, keyBy: 'ip' },
  // Weather at a course (Oct 29 2026): GET /api/weather — anonymous-reachable
  // by construction and CDN-cached 10 min per 2-decimal cell, so the function
  // runs on misses only; 60/min per IP is a scraper's pace, never a screen's
  // (one call per course per tap). Shadow first, until the logs say.
  weather: { max: 60, windowSeconds: 60, keyBy: 'ip', shadow: true },
  // Site Builder phase 2: publish / discard / restore / label on a site's
  // draft — a manager's deliberate acts, separate from the `org-site`
  // content bucket the draft edits already spend.
  'org-site-revisions': { max: 60, windowSeconds: 3600, keyBy: 'user' },
  // Contest Place E1: GET /api/contests/[id] — anonymous-reachable (a public
  // competition's contest answers signed-out) and a fan-out read (entrants,
  // results, stat lines, media). Same budget as the other anonymous reads:
  // a person clicking around never nears 120/min; enumeration crawls.
  'contest-view': { max: 120, windowSeconds: 60, keyBy: 'ip' },
  // Recruiting skeleton R3: a scout's shortlist writes (add / note / remove)
  // — deliberate acts by a signed-in scout; generous, per account.
  'scout-shortlist': { max: 120, windowSeconds: 3600, keyBy: 'user' },
  // ⌘K + Explore search — anonymous-reachable fan-out over profiles, posts,
  // clubs and courses (search_all, migration 112). Same budget and rationale
  // as course-search: a typing user fires one debounced request per
  // keystroke, so 30/min breaks normal use; 120 still crawls enumeration.
  search: { max: 120, windowSeconds: 60, keyBy: 'ip' },
  // Paste and go (Nov 6 2026): one YouTube read per pasted link, per person — a quota unit each.
  'video-lookup': { max: 60, windowSeconds: 60, keyBy: 'user' },
  // Org Pages R4: the in-app org gallery read fans out ~10 queries (two
  // gates re-run per read); ip-keyed because visitors of a public org may
  // call it signed out. One page load = one call.
  'org-gallery': { max: 60, windowSeconds: 60, keyBy: 'ip' },
  // Guardian-invite peek — unauthenticated (parents open it accountless)
  // and a valid hit names the invited email; keep token guessing costly.
  'invite-peek': { max: 30, windowSeconds: 60, keyBy: 'ip' },
  // The personal upload link (PR 3) — unauthenticated by design (a phone's
  // automation has no session); the token is 256 bits, so this bounds cost,
  // not guessing. Generous: phones behind one carrier NAT share an address.
  'activity-inbound': { max: 600, windowSeconds: 3600, keyBy: 'ip' },

  // ── Authenticated (user-keyed): spam-shaped or expensive writes ─────────
  'account-delete': { max: 5, windowSeconds: 900, keyBy: 'user', message: ATTEMPTS_MESSAGE },
  // 240 an hour (Oct 22 2026, was 60): a photo every 15 s for an hour — the
  // bucket a photo-heavy workout actually meets (one photo = one intent here
  // + one complete), raised before write-general goes real (Tom's rule).
  upload: { max: 240, windowSeconds: 3600, keyBy: 'user' },
  'post-create': { max: 30, windowSeconds: 3600, keyBy: 'user' },
  // Videos (296): link a game, edit it, add / edit / remove a marker — one bucket for every write on /api/videos.
  'video-write': { max: 60, windowSeconds: 3600, keyBy: 'user' },
  // Results-kept (241): hide / show a result on your own profile — cheap and reversible, not unbounded.
  'result-visibility': { max: 60, windowSeconds: 3600, keyBy: 'user' },
  // Favourite sports (285): a star tap in the sport picker — cheap and reversible, `like`'s shape.
  'favourite-sports': { max: 120, windowSeconds: 3600, keyBy: 'user' },
  // The sport picker's LAST tag (Nov 23 2026): one small read each time the picker opens.
  'last-sport': { max: 240, windowSeconds: 3600, keyBy: 'user' },
  // The golf Players step's QUICK ADD row (Nov 24 2026): one read each time the step opens.
  'recent-partners': { max: 240, windowSeconds: 3600, keyBy: 'user' },
  // The unit system (293): a Metric / Imperial or °F / °C tap — cheap and reversible, the favourites' shape.
  units: { max: 120, windowSeconds: 3600, keyBy: 'user' },
  'comment-create': { max: 60, windowSeconds: 600, keyBy: 'user' },
  // A comment's edit, moderation action or delete (hole 8, Nov 7 2026): its own
  // budget, not the create's — a moderator clearing a queue is not a flood.
  'comment-edit': { max: 60, windowSeconds: 600, keyBy: 'user' },
  // Tagging people on a post, and untagging yourself (hole 8, Nov 7 2026).
  'tag-write': { max: 120, windowSeconds: 600, keyBy: 'user' },
  // The two signed-in typeaheads — @mentions and the calendar's guest picker —
  // each keystroke is a `search_people_for` query (303). The client debounces
  // at 250 ms, so 120/min (2 a second) never meets a typist; a held key does.
  // Per account (both routes require a session); the IP-keyed `search` bucket
  // is the ⌘K palette's, anonymous-reachable.
  'people-search': { max: 120, windowSeconds: 60, keyBy: 'user' },
  like: { max: 120, windowSeconds: 600, keyBy: 'user' },
  // Impact beacon (252): per IP, never a 429 — the route answers 204 even when
  // limited (the csp-report precedent); the budget only caps the database work.
  'post-views': { max: 120, windowSeconds: 60, keyBy: 'ip' },
  // Play (244): a live-round cheer — a tap, so generous, but a held finger is not a flood.
  cheer: { max: 60, windowSeconds: 60, keyBy: 'user' },
  // Play (244): sending a friend challenge — a contact act, so a daily budget.
  challenge: { max: 20, windowSeconds: 86_400, keyBy: 'user' },
  // Activities (245): saving an activity — the recorder's door (the file import left Oct 13 2026; the key stays).
  'activity-import': { max: 60, windowSeconds: 3600, keyBy: 'user' },
  // Live Activities (251): photos attached to an activity (≤ 20 per activity; a recording's burst).
  'activity-media': { max: 120, windowSeconds: 3600, keyBy: 'user' },
  // Connected apps (247): connect, rotate the upload link, disconnect — a handful of deliberate taps, never a loop.
  'connection-write': { max: 30, windowSeconds: 3600, keyBy: 'user' },
  // The personal upload link (PR 3): per LINK (keyed by the connection id) —
  // a bridge app syncing every few minutes with a backlog is ~20/h.
  'activity-inbound-link': { max: 120, windowSeconds: 3600, keyBy: 'user' },
  follow: { max: 60, windowSeconds: 3600, keyBy: 'user' },
  'conversation-create': { max: 20, windowSeconds: 3600, keyBy: 'user' },
  'message-send': { max: 120, windowSeconds: 600, keyBy: 'user' },
  'message-report': { max: 10, windowSeconds: 3600, keyBy: 'user' },
  'guardian-escalate': { max: 10, windowSeconds: 3600, keyBy: 'user' },
  // Support & Reporting (Spec 1): filing a ticket and replying on one.
  'ticket-create': { max: 10, windowSeconds: 3600, keyBy: 'user' },
  'ticket-reply': { max: 30, windowSeconds: 3600, keyBy: 'user' },
  // Authority PR 4: the Edge Athlete team's recovery writes — deliberate,
  // one ticket at a time; 60/h is a long recovery session, not a script.
  'authority-admin': { max: 60, windowSeconds: 3600, keyBy: 'user' },
  // Spec 2: muting is cheap and silent, but not unbounded.
  'mute': { max: 30, windowSeconds: 3600, keyBy: 'user' },
  // Athlete creation only. Household block-adds and apply-to-all used to
  // share this 5/day bucket (Wave 4/5), which meant a parent doing a normal
  // setup evening — add two kids, apply defaults, block one account — could
  // starve athlete creation. Each family now has its own bucket below.
  'guardian-athlete-create': { max: 5, windowSeconds: 86400, keyBy: 'user' },
  // Household block-adds: a safety action, so the budget must never starve a
  // guardian mid-incident; 20/day is far past real use while still capping a
  // runaway client.
  'guardian-block': { max: 20, windowSeconds: 86400, keyBy: 'user' },
  // Apply-to-all household defaults: idempotent bulk write, rare by nature.
  'guardian-household-apply': { max: 10, windowSeconds: 86400, keyBy: 'user' },
  // Family console Controls (323): an athlete's Ask rings every guardian.
  'control-ask': { max: 10, windowSeconds: 86400, keyBy: 'user' },
  // Family console (Dec 8 2026): every write a guardian or helper makes on
  // an athlete's settings, an Ask, a request to agree, a co-chat seat.
  'family-settings': { max: 120, windowSeconds: 3600, keyBy: 'user' },
  // Lock and unlock ring every guardian each time.
  'family-lock': { max: 20, windowSeconds: 3600, keyBy: 'user' },
  // "Who's taking them": an ask rings the other guardian.
  'family-rides': { max: 60, windowSeconds: 3600, keyBy: 'user' },
  'family-share-card': { max: 10, windowSeconds: 86400, keyBy: 'user' },
  // The record export reads everything the athlete has.
  'family-record-export': { max: 3, windowSeconds: 86400, keyBy: 'user' },
  // A coach reading emergency info: the list and each athlete's card.
  'emergency-info': { max: 60, windowSeconds: 3600, keyBy: 'user' },
  'co-guardian-invite': { max: 10, windowSeconds: 86400, keyBy: 'user' },
  'credentials-set': { max: 10, windowSeconds: 3600, keyBy: 'user' },
  'invite-claim': { max: 10, windowSeconds: 3600, keyBy: 'user' },
  'gif-search': { max: 60, windowSeconds: 600, keyBy: 'user' },
  // League join/leave toggle — same shape as 'follow' but tighter: joining
  // is rarer than following and a join fan-outs a notification to the owner.
  'league-join': { max: 30, windowSeconds: 3600, keyBy: 'user' },
  // Roster offers fan out one notification each (0.3) — league-join's shape.
  'roster-offer': { max: 30, windowSeconds: 3600, keyBy: 'user' },
  // Phase 5: family registration submissions — a household registers a
  // handful of kids across a couple of orgs, never dozens an hour.
  registration: { max: 20, windowSeconds: 3600, keyBy: 'user' },
  // Owner-set mutations (0.8) notify and are rare by nature.
  'owner-change': { max: 10, windowSeconds: 3600, keyBy: 'user' },
  // "Start a league" submissions — rare by nature, each lands in the admin
  // queue; 3/day per user keeps a griefing account from flooding it while
  // never touching a genuine requester (one pending at a time anyway).
  'league-request': { max: 3, windowSeconds: 86400, keyBy: 'user' },
  // Clubs mirror the league buckets (117): same shapes, same rationale.
  'club-join': { max: 30, windowSeconds: 3600, keyBy: 'user' },
  'club-request': { max: 3, windowSeconds: 86400, keyBy: 'user' },
  // Affiliation invites/requests (118) — org-manager actions; 20/h never
  // touches a real manager and, with delete-on-decline, is the backstop
  // against re-invite spam.
  affiliation: { max: 20, windowSeconds: 3600, keyBy: 'user' },
  // Events program (PR 4): creating / editing an event and its roster is a
  // setup-evening shape (bursty, like org structure); joins and follows are
  // the follow bucket's shape; the event GET is anonymous-reachable for a
  // public or link event, so it is IP-keyed like contest-view.
  'sport-event': { max: 120, windowSeconds: 3600, keyBy: 'user' },
  'sport-event-join': { max: 60, windowSeconds: 3600, keyBy: 'user' },
  'sport-event-view': { max: 240, windowSeconds: 60, keyBy: 'ip' },
  // Org structure CRUD (phase 1) — setup evenings are BURSTY (a league
  // owner creating 8 divisions × 30 teams × entries in one sitting);
  // affiliation's 20/h would starve that, the guardian-split lesson.
  // 120/h still caps a runaway client.
  'org-structure': { max: 120, windowSeconds: 3600, keyBy: 'user' },
  // Competition CRUD (phase 2) — same bursty-setup reasoning: entering 30
  // teams and scheduling a weekend's slate happens in one sitting.
  'org-competitions': { max: 120, windowSeconds: 3600, keyBy: 'user' },
  // Site create/publish (phase 3) — rare, deliberate actions.
  'org-site': { max: 30, windowSeconds: 3600, keyBy: 'user' },
  // The site editor's autosave (Site Builder hardening H2): one PUT 1.5 s
  // after every drag, resize or option change — an ordinary session made
  // ~30 of them and exhausted the org-site hour, after which every save
  // silently 429'd. Its own bucket; the 300/h still caps a runaway client.
  'org-site-draft': { max: 300, windowSeconds: 3600, keyBy: 'user' },
  // Sports-team website program, N3: the newsroom composer autosaves a post
  // as the manager types (the site draft's reasoning) — its own bucket.
  'org-site-news-draft': { max: 300, windowSeconds: 3600, keyBy: 'user' },
  // Phase 6e S6: announce to members — a megaphone, a few a day.
  'org-announce': { max: 5, windowSeconds: 86400, keyBy: 'user' },
  // Page CRUD (phase 3 R3) — its own bucket: a save-happy block-editor
  // session must not burn the 30/h org-site budget.
  'org-site-pages': { max: 120, windowSeconds: 3600, keyBy: 'user' },
  // Custom-domain claim/verify/check (phase 6b C1): each attempt does a
  // DNS lookup and/or a Vercel call — rare, deliberate, and never bursty.
  'org-domain': { max: 10, windowSeconds: 3600, keyBy: 'user' },
  // Org claim (phase 1 R2) — the invite-peek/claim mirror: peeks IP-keyed
  // to keep token guessing costly; claims user-keyed and rare.
  // Roster paste-import (phase 1 R3): each request mints up to 50 stubs
  // (auth user + profile + 3 membership rows + invite each); 10/h clears a
  // real club evening while capping a runaway client.
  'roster-import': { max: 10, windowSeconds: 3600, keyBy: 'user' },
  // A player without an account, added from a video's tag form (game film
  // round 2, Nov 13 2026): ONE stub per request — a whole game's two rosters
  // in an evening, never a runaway client.
  'tag-placeholder': { max: 60, windowSeconds: 3600, keyBy: 'user' },
  // Athlete claim (phase 1 R3): peek IP-keyed (token-guess cost); the
  // claim itself is IP-keyed too — the adult path is ACCOUNTLESS by
  // design (no merge machinery; the stub becomes your account), so there
  // is no user to key on. A shared-NAT family claiming 10+ kids in an
  // hour hits it — accepted, retry next hour.
  'athlete-claim-peek': { max: 30, windowSeconds: 60, keyBy: 'ip' },
  // Family console (330): opening a recruiting share card link, signed in or out.
  'share-card': { max: 30, windowSeconds: 60, keyBy: 'ip' },
  'athlete-claim': { max: 10, windowSeconds: 3600, keyBy: 'ip' },
  'org-claim-peek': { max: 30, windowSeconds: 60, keyBy: 'ip' },
  'org-claim': { max: 10, windowSeconds: 3600, keyBy: 'user' },
  // Org staff program (178): invites are owner-minted (20/h is a busy
  // season's staffing); the public peek and the redeem mirror org-claim.
  'staff-invite': { max: 20, windowSeconds: 3600, keyBy: 'user' },
  'staff-invite-peek': { max: 30, windowSeconds: 60, keyBy: 'ip' },
  'staff-invite-redeem': { max: 10, windowSeconds: 3600, keyBy: 'user' },
  // Calendar event creation — org events fan a team_update out to every
  // member (uncapped membership), so creation gets post-create parity.
  'event-create': { max: 30, windowSeconds: 3600, keyBy: 'user' },
  // Carpool offers/claims (Wave 9, mig 139): each fans a notification out
  // to the event's guests or the driver; 20/h never touches real use.
  'carpool-offer': { max: 20, windowSeconds: 3600, keyBy: 'user' },
  'carpool-claim': { max: 20, windowSeconds: 3600, keyBy: 'user' },
  // Group rounds create a post + fan out to N participants — post-create
  // parity; late adds are rarer but batched, 60/h never touches real use.
  'group-post-create': { max: 30, windowSeconds: 3600, keyBy: 'user' },
  'group-post-add': { max: 60, windowSeconds: 3600, keyBy: 'user' },
  // CSP violation sink: anon-reachable, a broken page can fire dozens of
  // reports per load. On limit the route still 204s (never 429 a reporter).
  'csp-report': { max: 30, windowSeconds: 60, keyBy: 'ip' },
  // Authenticated media proxy (/api/media/[token]). Speed round 2: a VALID
  // token is never rate-limited — the HMAC is the gate, the cost is bounded
  // and the CDN absorbs repeats; this bucket used to be a DB write on every
  // image view. Kept for the kill-switch form (`media` is still a known
  // action); the proxy itself now charges only MISSES:
  media: { max: 600, windowSeconds: 60, keyBy: 'ip' },
  // …a forged, garbage or expired token. 60/min per IP is a scraper's pace,
  // never a page's (a page never produces a miss).
  'media-miss': { max: 60, windowSeconds: 60, keyBy: 'ip' },
  // Phone notifications (248): a device turning them on or off. A browser
  // re-subscribes on every app start when its endpoint rotated; 30/h is
  // several devices' worth of normal use.
  'push-subscribe': { max: 30, windowSeconds: 3600, keyBy: 'user' },
  // The getServerAuth write routes get their buckets (Nov 2 2026): until
  // then they met NO limiter, not even the shadow one. Each is per account
  // and generous — the ceiling is a script's pace, never a person's.
  // Save / unsave a post: a toggle, the like's pace.
  'post-save': { max: 120, windowSeconds: 600, keyBy: 'user' },
  // A handle rename (self or a managed athlete): rare by nature.
  'handle-update': { max: 10, windowSeconds: 3600, keyBy: 'user' },
  // Golf scores as they are entered — a scorecard's holes, a group's
  // players, the quick-entry grid's per-hole saves: 600 in ten minutes is
  // one save a second for the whole window.
  'golf-score': { max: 600, windowSeconds: 600, keyBy: 'user' },
  // A group post's edits after creation (fields, media, attestation).
  'group-post-edit': { max: 120, windowSeconds: 3600, keyBy: 'user' },
  // Account settings writes (theme, body-metrics privacy, sport settings, equipment
  // prefs, media presets, the Get Started dismissal).
  'settings-write': { max: 120, windowSeconds: 3600, keyBy: 'user' },
  // The account's own data as a file (Nov 2 2026): every row of theirs,
  // read table by table — three a day is a person, more is a script.
  'account-export': { max: 3, windowSeconds: 86400, keyBy: 'user', message: 'You can download your data three times a day — try again tomorrow.' },
  // A body measurement logged (Body Metrics).
  'body-metrics-write': { max: 120, windowSeconds: 3600, keyBy: 'user' },
  // Every authenticated WRITE (POST/PUT/PATCH/DELETE through requireAuth),
  // per account, in SHADOW — logged, never refused (maintenance pass, Oct 10
  // 2026). Generous on purpose: two writes a second for a whole minute is
  // far beyond a person; the log says whether anyone real comes near it.
  // Since Oct 22 2026 the check runs INLINE in requireAuth (before the
  // handler) and every would-block is recorded in Sentry by account and
  // route; it goes real (shadow off) once a few days of that show nobody
  // legitimate near it — Tom's rule. The 429, when it comes, says so plainly.
  'write-general': { max: 120, windowSeconds: 60, keyBy: 'user', shadow: true, message: 'Slow down — try again in a moment.' },
} as const satisfies Record<string, RateLimitRule>;

export type RateLimitAction = keyof typeof RATE_LIMITS;

/** First hop of an x-forwarded-for header, trimmed; null when absent/empty. */
export function firstForwardedIp(xff: string | null): string | null {
  if (!xff) return null;
  const first = xff.split(',')[0]?.trim();
  return first ? first : null;
}

export function buildRateLimitKey(
  action: string,
  identifier: string,
  extraKey?: string
): string {
  return `${action}:${identifier}${extraKey ? `:${extraKey}` : ''}`;
}

const RETRY_AFTER_CAP_SECONDS = 86400;

/** Sanitize an RPC-returned retry-after into a usable header value. */
export function clampRetryAfter(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n) || n <= 0) return 1;
  return Math.min(Math.ceil(n), RETRY_AFTER_CAP_SECONDS);
}

/** Returns human-readable violations; empty array = config is sound. */
export function validateRateLimitConfig(
  cfg: Record<string, RateLimitRule>
): string[] {
  const violations: string[] = [];
  for (const [action, rule] of Object.entries(cfg)) {
    if (!action || action.includes(':')) {
      violations.push(`action "${action}" is empty or contains ':' (the key separator)`);
    }
    if (!Number.isInteger(rule.max) || rule.max <= 0) {
      violations.push(`${action}: max must be a positive integer`);
    }
    if (!Number.isInteger(rule.windowSeconds) || rule.windowSeconds <= 0) {
      violations.push(`${action}: windowSeconds must be a positive integer`);
    }
    if (rule.keyBy !== 'ip' && rule.keyBy !== 'user') {
      violations.push(`${action}: keyBy must be 'ip' or 'user'`);
    }
  }
  return violations;
}

/**
 * The route a write hit, as a tag: `METHOD /api/path` with the dynamic
 * segments collapsed (a UUID or a number → `[id]`), so Sentry groups a
 * route's would-blocks instead of one per row (Oct 22 2026).
 */
export function routeLabel(method: string, pathname: string): string {
  const path = pathname
    .split('/')
    .map(seg => (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(seg) || /^\d+$/.test(seg) ? '[id]' : seg))
    .join('/');
  return `${(method || 'GET').toUpperCase()} ${path}`;
}
