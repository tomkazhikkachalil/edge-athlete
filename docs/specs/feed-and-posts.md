# Feed and posts: likes and impact, drafts, profile cover, posting audience

> Moved verbatim from CLAUDE.md "Key Conventions" on Oct 13 2026. Convention numbers are kept because code comments and docs cite them. Read the devlog entries each convention names (`docs/devlog.md`) before changing the code it describes.

## Convention 32 — Likes you can trust, and impact everyone can see (likes round, Oct 4 2026, #1081 + mig 252)

**Likes you can trust, and impact everyone can see (likes round, Oct 4 2026,
#1081 + mig 252)** — Tom: the count must be accurate; a heart must agree on
every surface; "an impact so you know 1000 ppl viewed your post." **The
TRIGGER adds or subtracts one; the nightly recount is the accuracy rule; a
route READS** (amended Oct 25 and Oct 26 2026, scale fix 4 and migration
277): the triggers on `post_likes`, `post_comments` (published only — a
status change moves the count by one) and `comment_likes` keep
`posts.likes_count`, `posts.comments_count` and `post_comments.likes_count`
by ±1 inside the write's own statement; `counters_recount()` corrects every
drifted row — once in 277 and every night from `/api/cron/daily`
(`src/lib/counters/recount-server.ts`), reporting how many it touched;
`POST /api/posts/like`, `POST /api/comments/like` and `POST`/`DELETE
/api/comments` READ the column and return it — they never count the rows nor
write the column (`counter-writes.test.ts`). History: until Oct 25 the routes
recounted and wrote too (two O(likes) counts and two `posts` writes per
like); until Oct 26 the triggers themselves recounted the whole set; a reader embeds only the
VIEWER's own like row (`.eq('likes.profile_id', viewer)` — PostgREST caps a
full embed at 1000, which emptied hearts on popular posts). **One liked truth
per tab** — `src/lib/likes/store.ts`: every like the viewer performs and every
read that resolved THEM (both `GET /api/posts` envelopes carry `viewer`) is
remembered; `PostCard` seeds its heart with `likedFor` (the store first, the
row second); `onLike(postId, nextLiked)` carries the card's intent — a parent
never re-derives it. The single-post GET is `private, no-store`. A heart that
is only a COUNT (the grid tile, `/u/`) is an OUTLINE. **The rhythm classes
(`gap-base`, `px-base`, …) are plain CSS** — `sm:gap-base` is silently dead;
use `sm:gap-6`; `spacing-variants.test.ts` forbids the pattern. **Impact**
(`docs/ANALYTICS.md` "Post impact"): `posts.views_count` / `plays_count`,
seen by everyone, one per person per post per UTC day from a hashed daily
mark (`post_view_marks`, posture A, pruned at 2 days) — never who; the
author's own looks never count; `POST /api/posts/views` answers 204 whatever
happens; `useViewBeacon` (half on screen for 1 s) and the video's 3 s are the
only sources; `bump_post_views` is the ONE writer of the counters.

> **Amended by trip-count PR 3 (Oct 27 2026, migration 282):** `POST /api/posts/like` is ONE call — `post_like_toggle(viewer, post)` applies the same visibility gate (owner, or public post by a public owner, or an accepted follower; else 404 `Post not found`), removes or inserts the like, and reads the trigger-written `likes_count` inside the same transaction; the route maps `liked` / `already_liked` / `unliked` / `not_found` onto the wire shape it always had (`{ action, message, likesCount }`). The triggers still do the counting (277) and the bell (190's `notify_post_like`); the function writes neither. A database ahead of 282 answers 503 `Like service updating` (no-store). Pins: `like-toggle-rpc.test.ts`; `counter-writes.test.ts` reads the column through the function for this route. Proof: `scripts/route-capture.mjs --post` before/after (nine records + anonymous), side effects equal (counts, like rows, bells). Trips 7 → 4 locally (3 on production). Devlog: "Trip-count PR 3" (Oct 27 2026).

> **Amended by the leftovers program PR 2 (Oct 28 2026, migration 287 — Tom: "same as reading, minus blocks"):** a like is allowed exactly when the post can be READ (`canReadPost`: the owner or a guardian always; everyone else only a PUBLISHED post, public+public or by an author they follow with an accepted follow) — and never across a block in either direction, and never on a departed account's post. `post_like_allowed(viewer, post)` is the one SQL spelling (288 reuses it for a comment's parent post); `post_like_toggle` calls it; a refusal is still the 404 `Post not found`, so a draft, a hidden post, a blocked viewer and a missing post read the same. A mute never refuses a like (one-way; the muter's feed hides the post). Pins: `like-toggle-rpc.test.ts` reads 287; `e2e/likes-gate.spec.ts` proves draft / hidden / blocked both ways / departed → 404, guardian and the owner's own draft → 200. **The comment like follows the parent post (PR 3, migration 288):** `comment_like_toggle` requires the comment published and `post_like_allowed` on its post — a comment on a draft or under a block answers 404 `Comment not found` (as does a missing comment, which used to 500); the route is one call on `requireAuth({ limit: 'like' })`; the wire shape `{ isLiked, likes_count }` is unchanged (`comment-like-rpc.test.ts`).

> **The Live Now strip sits BELOW the cards (the leftovers program PR 5, Oct 28 2026, zero DDL — Tom: "move it below the cards").** `LiveNowStrip` mounts when its first poll answers (`/api/golf/live-now` + `/api/sport-events/live-now`, then every 60 s) and reserves no space; between the composer and the Get Started card it pushed the card down by its height whenever a round was live — a measured layout shift (the Oct 26 maintenance pass caught it on Brave during a real round). The order on `/feed` is now composer → Get Started → Install → Push → **Live Now** → the scope tabs → the posts: the cards hold their place for good; only the posts under the strip can move, once, while a round is live. The strip's root carries `data-live-now`, which the `get-started-mobile` layout-shift spec excludes the way it excludes the suggestions block (`feed-live-now-place.test.ts` pins the order and the marker).

## Convention 33 — Finish and Post are two actions; nothing is ever auto-posted (Drafts round, Oct 6 2026, mig 253 the ONLY DDL — PR 1 of 5)

**Finish and Post are two actions; nothing is ever auto-posted (Drafts
round, Oct 6 2026, mig 253 the ONLY DDL — PR 1 of 5)** — Tom: a golf round
started and abandoned partway showed up on the feed and the profile. A
recorded thing is **In progress** (reopen → Resume / Finish / Discard), then
a **Draft** (Finish → a review screen; autosaved; the private Drafts area),
then **Posted** (an explicit Post). `draft` is a POST STATUS (the 223 / 241
pattern): every published-only reader skips it for free, and the OWNER
arms EXCLUDE it by name — the feed's both arms (`posts/route.ts`,
`status.neq.draft` / `status.not.in.(profile_hidden,draft)`) and the five
profile RPCs' `viewer_id = p.profile_id` arm (253 re-declares
`get_profile_{tagged,stats,statements,all}_media` + `get_profile_media_counts`
verbatim with `AND p.status <> 'draft'`; `drafts-readers.test.ts` pins all
of it). A round's post is born `draft` (`POST /api/group-posts`), readable by
its owner, their guardian and the round's PLAYERS (`GET /api/posts?postId`
— the live page's "View post" and the invite bell), by nobody else. **ONE
writer of draft → published: `src/lib/posts/publish-server.ts
publishDraftPost`** (409 `round_not_finished` until `group_posts.status =
'completed'`; guarded on `status = 'draft'`; stamps `created_at = now()` so
the post lands at the top of the feed WHEN POSTED — the completion-time
bump in `advanceRoundStatus` and the End Round PATCH is gone; an event
round's lifecycle keeps its own, event rounds never draft); the door is
`PATCH /api/posts {postId, action: 'post'}` behind the owner /
`write_content` gate. The feed's JavaScript round filter is DELETED —
status is the one rule for every list. A draft card has no like / comment /
share / save row and sends no view beacon. The supervised carve-out STAYS
(Tom, Oct 6): a supervised athlete's Post publishes directly. After Finish
the RECORD is live (the mirror, the handicap, round history, Training, the
dataset); only the social post waits. e2e: `e2e/helpers/drafts.ts
finishAndPost` / `postDraft` — a spec that wants a round on the feed or a
grid finishes AND posts it; `round-lifecycle.spec.ts` is the pin.
**The Drafts area (PR 2):** `src/lib/drafts/list.ts` (pure, zero imports)
is the ONE list — rounds in progress (`pending | active`: Resume; the
creator also Finish / Discard), drafts (`completed` + a `draft` post,
the CREATOR's only — one post per round), workouts in progress, the
recording on THIS phone (added client-side from IndexedDB); event rounds
never. `drafts/server.ts readDrafts` reads the person's OWN participant
rows (never the public group_posts listing); `GET /api/drafts` is
`private, no-store` (`?profileId` for a `write_content` guardian);
`useDrafts` is ONE fetch per page load shared by the header, the page
and (PR 4) the reopen prompt — every door that acts calls
`refreshDrafts()`. Routes `/athlete/drafts` (list) and
`/athlete/drafts/[postId]` (the REVIEW screen: the draft's card, notes
= `posts.caption` saved as you type, who can see it, Post / Keep as
draft / Delete through the results delete rule; a round still in
progress shows Resume + Finish) — static siblings of `/athlete/[id]`,
no new root slug. `draftReviewHref` is the one spelling (`round-route.ts`
re-exports it as `draftReviewPath`): the composer lands an already-played
round there (`afterCreatePath`), the creator's live page "View post" /
End Round landing goes there, the card's banner links there. Doors:
the header dropdown AND the drawer (with the count).
**The lifecycle (PR 3): nothing finishes at read time.** `round-finish.ts
finishRound` is the ONE Finish writer (guarded `pending | active →
completed`, then the mirror and the media; never the post) — the creator's
"Finish round" (PATCH `status: 'completed'`, offered once someone has
scored; a scoreless round is discarded), the Drafts list and the reopen
prompt all go through it; the score routes keep `advanceRoundStatus`
(every card full → completed) and mirror after it. The 6 h quiet rule,
`effectiveRoundStatus` and `isAbandonedPendingRound` are GONE: every
reader reads the STORED status; `isRoundLive` keeps its ±48 h date window
(the LIVE strip and badge mean "played now"); `pickLiveRound` (the resume
path, the prompt's source) is status-only — an in-progress round is in
progress however old. The daily sweep (`round-sweep.ts`, the ONE place an
untouched round is settled) applies `abandonedRoundAction` —
`ABANDON_AFTER_MS` = 7 days: an ACTIVE round untouched since its last
score is FINISHED as played (the record written, the post still a draft);
a PENDING round untouched since creation is DISCARDED (nothing was
recorded; the results delete cascade); an event's round never. Pinned:
the sweep never writes `posts.status`.
**The reopen prompt (PR 4):** `src/components/drafts/ReopenPromptHost.tsx`
is mounted ONCE in the `(app)` root layout (beside the install host):
once per app open (`sessionStorage ea:reopen-prompt:v1:<userId>`), after
the server list (`useDrafts().loaded`) AND the phone (IndexedDB) answered,
it asks about the ONE most recently touched in-progress thing
(`pickReopenCandidate`) — Resume / Finish / Discard / Not now — and
never over the thing itself (`reopen.ts reopenSkipsPath`: `/live/*`, the
recorder, the workout editor, the Drafts area). `reopenActions` is the
pure rule: a scored round's creator gets all three (Finish → the review
screen), a scoreless one Resume + Discard, a playing partner Resume only,
a workout Finish → `/app/workout/[id]?share=1`, a recording Finish →
`/activities/record?finish=1` (the recorder's offer has Finish too). It
REPLACES the feed's "Live round at …" banner and the Training workout
banner — one door at the top of every page, Drafts the second (the
device-local `RecordingResumeBanner` stays).
**Workouts (PR 5) follow the same rule:** the 6 h lazy auto-complete is
GONE (`effectiveSessionStatus` / `finalizeStaleActives` deleted; a
second live start answers 409 with the open one, however old);
`workouts/status.ts` holds `ABANDON_AFTER_MS` (7 d), `isAbandonedSession`
and `abandonFinalizeFields`, read ONLY by the daily `runWorkoutSweep`
(`workouts/sweep-server.ts`, after the round sweep) — an abandoned live
session is finished as it stands, `share_decided_at` NULL. **The share
decision is a fact (253):** `PATCH /api/workouts/[id]` stamps
`share_decided_at` on `postId` AND on `keepPrivate: true` (the editor's
Keep private sends it); a completed session with no post and no decision
is a DRAFT (`list.ts isWorkoutDraft`, only sessions ended on or after
`WORKOUT_DRAFTS_SINCE` = Oct 6 2026 — earlier ones never had a decision
recorded and are history), listed under Ready to post with Share
(`/app/workout/[id]?share=1`) and Keep private.

## Convention 38 — Every profile card opens with the cover and the picture half over its edge (Oct 9 2026, zero DDL)

**Every profile card opens with the cover and the picture half over its
edge (Oct 9 2026, zero DDL)** — `src/components/profile/
ProfileCoverHeader.tsx` on the owner's `/athlete` AND both viewer routes
(`/athlete/[id]`, `/u/[username]`): a 3:1 banner, the avatar row pulled up
by exactly half the avatar (`size` picks the per-breakpoint margin — change
the avatar size and the map together), controls on the photo through
`overlay`. Tom REJECTED a whole-card photo under a translucent panel (#1132)
and a photo ending below the avatar (#1133) — don't bring either back.
`e2e/profile-cover-card.spec.ts` is the pin.

## Convention 39 — Who sees a post is the ACCOUNT's call; per item only Post it or Only me (Posting round, Oct 9 2026, zero DDL)

> **Amended by Convention 50 (Oct 19 2026, migration 269):** "Only me" is gone. The account still decides who sees a post; the one per-item choice is now the feed SWITCH — "Post to feed" on / off. `PostChoicePicker` is deleted; `FeedToggle` is the control. Everything below about "never a per-post followers-only control" stands.

**Who sees a post is the ACCOUNT's call; per item only Post it or Only me
(Posting round, Oct 9 2026, zero DDL)** — Tom: a public account means anyone
sees what you post, a private one your approved fans; the only per-item
choice is Post it or Only me (not on the feed; an activity stays in Training,
a workout in your training history). **Never a per-post "followers only"
control.** `src/lib/posts/audience.ts` + `COPY.AUDIENCE` are the words;
`PostChoicePicker` (the two cards — the recorder's review, the workout
share) and `AccountAudienceLine` (the one-liner — the composer, Edit post,
a draft's review, an activity's later share) the only UI. Posts are written
`POST_VISIBILITY` ('public') and the feed's rule applies the account;
an edit never changes visibility; pre-Oct 9 followers-only posts keep it.
One post by its id follows the feed's rule (`posts/read-gate.ts
canReadPost`). Finish on the recorder is ONE review (`FinishSheet`): Only me
rides the create call (`onlyMe`), posting is `activities/share-client.ts
postActivity`. Read DEVLOG Oct 9 2026 (Posting PR 1–3) first.

## Convention 50 — Sports are the profile's (Media + Stats), training is Training's, and the feed is a SWITCH, never an audience (Flow changes program item 3, Oct 19 2026, #1242–#1244, migration 269 the ONLY DDL)

> **Amended by Training fixes PR 4 (Oct 21 2026, zero DDL):** for a WORKOUT, Finish is the RECORD and Post or Done is the DECISION. The finish branch no longer stamps `share_decided_at`; `PATCH { decided: true }` (Done — the switch off) and `postId` (Post) do. Until then the workout is UNPOSTED — the owner's draft: it stands in Training for the owner with a "Finish posting" tag, a visitor never sees it (the list and the single read filter `share_decided_at IS NULL` for non-owners), and the pill, the reopen prompt, the Drafts page and the start screen offer the preview step (`/app/workout/[id]?step=preview`; `?share=1` is its alias). "OFF = Done, nothing written" below is superseded: Done writes the decision. See `workouts-and-sessions.md`, Oct 21 2026.

**Sports are the profile's (Media + Stats), training is Training's, and the feed is a SWITCH, never an audience (Oct 19 2026, mig 269)** — Tom: sports on Media and Stats, activities and training on the Training tab, both postable to the feed by the user's choice each time, that choice never hiding anything from the profile — and **"Only me" is dropped**. The rules:

- **The three buckets (`src/lib/statements.ts`, THE THREE BUCKETS):** MEDIA = every non-text post that is NOT training; STATS ⊂ MEDIA = posts with data that are NOT training; TRAINING = the source rows (workouts, activities, body metrics) + every posted training item. **The training predicate** lives in the five profile RPCs (re-declared verbatim from 253 by 269, at FOUR sites — `get_profile_all_media`, `get_profile_stats_media`, the counts' `all_media_count` / `stats_media_count`): `post_category IS DISTINCT FROM 'training' AND stats_data->>'type' IS DISTINCT FROM 'activity'` (`IS DISTINCT FROM`: the category is nullable; the second clause covers the Sep 29 – Oct 1 activity shares that predate the category). `isTrainingPost` is its TS mirror. Tagged and statements are untouched. **A body-metric post and a posted activity are training** (they left Media / Stats the moment 269 ran); an activity posted as a SPORT result ("Post as a Cycling result") is a stat line and stays in Stats — the writer sets `post_category = 'training'` only for a general post (the bug 269's first backfill corrected). A free "Log Training" text post is a statement (known edge).
- **`posts.on_feed` is a SWITCH (`boolean NOT NULL DEFAULT true`, no index — not selective).** It is not an audience: the account still decides who sees the post (Convention 39), and a post with the switch off is on the profile for whoever the account lets in. **Feed-side readers filter `on_feed = true`:** the posts list when no `?userId=` is asked for (the default feed, the following lens — `feed_following` carries it, re-declared from 230 — the org lens, the contest filter), Explore, Search's post reads (an off-feed post is not a discovery result), the org activity page. **Profile-side readers NEVER filter it:** the five RPCs, the profile media route, `/api/public/profile`, Vitals, the read gate, the single-post GET, comments / likes / saves / tags / mentions / notifications, pinned posts, the calendar. `feed-toggle-readers.test.ts` walks both lists.
- **Writers:** `POST /api/posts` takes `onFeed` (default true); `PUT /api/posts` takes it behind the content gate (Edit post → the switch — never a visibility change); `publishDraftPost(admin, { postId, onFeed })` writes it in the one draft-guarded update (`PATCH { action: 'post', onFeed }`); group-post / event writers leave the default (a draft's value is decided at Post).
- **One control — `FeedToggle` (`src/components/posts/FeedToggle.tsx`, `data-feed-toggle="on|off"`, `role="switch"`):** label `COPY.AUDIENCE.FEED_TOGGLE` "Post to feed"; ON its line is `whoSeesPost(accountVisibility)`, OFF `feedOffLine(place)` ("Not on the feed — stays on your profile, in Training / in Stats"). **Remembered per KIND on the device** (`src/lib/posts/feed-memory.ts`, zero imports, `ea:post:feed:v1`, kinds `sport | activity | workout`, default ON, fail-open; a guardian acting for an athlete shares the device's habit). Hosts: the recorder's Finish sheet (`activity`; OFF saves the row with NO post — the row is the profile presence; Post / Save), the workout share step (`workout`; OFF = Done, nothing written), the golf draft review (`sport`), the composer (`workout` for a Training post, else `sport`), the body-metric modal (`workout`; its old per-post Public / Private picker is gone), Edit post (initial = `post.on_feed`, no memory, `onFeed` only when it changed). `PostChoicePicker`, `PostChoice`, `DEFAULT_CHOICE`, `onlyMeLine`, `COPY.AUDIENCE.ONLY_ME*` do not exist (`feed-toggle-ui.test.ts`).
- **Finish is the decision.** A finished workout stamps `share_decided_at` at Finish (never a draft; the Drafts list has no "Ready to post" bucket; `keepPrivate` is gone); a finished activity lands in Training with `only_me = false` (nothing at save decides the profile; `onlyMe` at save is not read). **Hiding is the owner's LATER door, on the item's page:** an activity's "Hide from my profile" / "Show on my profile" is the existing `PATCH { onlyMe }` (245's rule: refused while a feed post exists); a workout's is `PATCH { hidden }` → `workout_sessions.profile_hidden_at` (241's shape) — the list skips a hidden session for a visitor and the single read answers 404; the owner always has it. **The feed is the other door:** an activity page offers "Post to feed" (no post) / "On the feed" + "Remove from feed" / "Show on feed" (`PUT { onFeed }`; the detail GET fills `owner.postOnFeed`).
- **Nothing is lost:** the switch never deletes, hides or re-audiences anything; `/api/public/profile` reads published rows only (a draft could reach the CDN `/u/` page) and subtracts training from its count.

Proof lives in `e2e/post-audience`, `feed-toggle`, `activities-record` (the review case), `workout-drafts`, `drafts`, `profile-buckets`, `activities-ui`; `training-buckets.test.ts` and `drafts-readers.test.ts` read 269 for the RPC bodies. Devlog: "Flow changes C1 … C4" (Oct 19 2026).

## The feed's viewer side is one call (trip-count program PR 2 — Oct 27 2026, migration 281)

`GET /api/posts` (the signed-in feed, `src/app/api/posts/route.ts`) used to make eight database trips a page: the session check, the viewer's mutes and blocks (three reads inside `hiddenAuthorsFor`), the posts page, the viewer's accepted follows among the page's authors (privacy rule 3), then their saves and likes among the visible posts. Six of those only decide what the viewer may see and what they already did. They are now ONE call after the page — `feed_viewer_side(viewer, authorIds, postIds)` (281) returns `{ hidden, following, saved, liked }` as raw id arrays — and the page is three trips on a local build, two on production (where the JWT is verified locally). **What did not move:** the posts page itself stays the route's PostgREST select (its embeds are pinned by four vitests and shared by the following, org, profile and pinned lenses), and every rule stays in TypeScript — the hidden-author arm (`hiddenAuthors.has(post.profile_id) && currentUserId !== post.profile_id`), rules 1–3, the cursor trim before the filter, the quoted originals' gate and its own bounded follows read for owners not already known, the per-post `saved_posts` / `likes` arrays PostCard reads for the viewer's own membership. The following lens sends no author ids (every author on its page is followed by construction); an anonymous viewer skips the call exactly as it skipped the reads; a read error fails OPEN as the four reads did (a log; nothing hidden, nothing followed); only a database ahead of 281 answers 503 `Feed service updating` (no-store), so the deploy order shows instead of a half page. `hiddenAuthorsFor` (`src/lib/mutes.ts`) is one call for every other caller too — `hidden_authors_for`, the same three arms with the same 2,000 caps — and keeps its three reads only for PGRST202. **Proof:** `scripts/route-capture.mjs` before/after over three viewers (a plain seed viewer with saves and likes; a viewer with a mute and both block directions; anonymous) and five modes (first page, cursor page 1 and 2, `since`, the following lens) — identical; `src/lib/__tests__/feed-viewer-side.test.ts` pins the one call, the removed reads, the kept rules and 281's predicates. Devlog: "Trip-count PR 2" (Oct 27 2026).

## The General post composer: one page, a slide that posts, one attached activity, one location (Tom's General post spec, Nov 26 2026; #1639 zero DDL, #1640 migration 321)

**The page.** Create → Post is ONE page in the mechanical dialect for every post type but golf (a golf round keeps its steps): a full screen on a phone, a 480 px dialog from 640 px, 820 px in two columns from 900 px (`.ea-mech-compose`). Top to bottom: the title and close key; the post type line (Change opens the picker); Media; caption and hashtags in one panel; the Details panel (Tag people, Attach activity, Location); the footer (the eye key and the slide). A sport's stat-line post gets the same page with its stat form above the Details panel.

**Rules.**
- **Posting is the slide's, always** (`SlideToConfirm tone="post"`): released past 85 % of its travel it posts; Enter or Space on the key posts; a tap does nothing. It may be used when there is media, or a caption, or an attached activity (or a sport's stats), and no file is still uploading (`canPost`, `composer-rules.ts`). Its words are Slide to post / Uploading / Posting / Posted — it never names what is missing. The preview has no Post key.
- **A General post has no feed switch and no audience control.** It always goes to the feed and the profile (this narrows Convention 50 for the General post only; a sport's stat-line post, a workout and a golf round keep the switch). Who sees it is the account's call, as before.
- **No category chips** (they were never saved), **no visible counts** for media or hashtags, **no helper lines**: the limits are enforced as before (10 media, 50 MB a file, a 3-minute video, 500 characters, 10 hashtags) and the media limits sit behind the Media label's info key. A video over the limit keeps its line above the slide, with the door to a full-game YouTube video.
- **The first media item is the cover** (`media/cover.ts`): it carries a COVER tag; Cover on a selected thumbnail moves it first. A selected photo shows Crop / Adjust / Filter (the editor opens ON that tool); a video shows Edit. Every thumbnail draws the same upload state: a ring while its bytes leave, a red retry when they did not.
- **Hashtags**: a space, a comma or Enter ends a tag; stored with one leading `#`, never twice, never past the limit; suggestions behind the spark key.
- **Tag people** is the golf flow's dialog (`TagPeopleModal variant="mech"`); people picked later join the earlier ones; a tap on a face removes that person.
- **The preview is the real feed card** (`PostCard preview`, through a portal so the composer's palette does not reach it), one Edit key, no owner menu.
- **Save draft** (a General post only): closing with work in it asks Save draft / Discard / Keep editing (`mech/ChoiceDialog`). A saved draft is the crash-recovery record marked `kept` (`composer-draft.ts`): on this device, no expiry, with its tagged people, attached activity, location and the media's order; its bytes stay in the device stash (the composer's stash session has no clock; an open that finds no draft clears it). It is offered back as "Saved draft" until restored or deleted, and opening and closing the composer does not lose it. A sport's post and a golf round keep the two-way discard confirm (their entries do not ride the draft).

**One attached activity (321).** A post may attach ONE of its author's logged activities: a finished golf round, a finished workout (shared or not), a tracked activity, or a game's stat line; never one hidden from the profile or marked Only me (Tom, Nov 26 2026). A post is valid with that alone.
- The post stores a REFERENCE only (`posts.attached_round_id` / `attached_workout_id` / `attached_activity_id` / `attached_post_id`, at most one). Never `round_id`: that column means the post IS the round's card.
- **The stat plate is read, never stored** (`attachment.ts` the rules, `attachment-server.ts` the one reader): built from the source on every read, only when the source belongs to the post's own author and may still be attached. A round hidden or a workout deleted later has no plate; the post stays. Attaching shows this summary to everyone who can see the post.
- The headline: golf, the total score ("+6 · 18 holes" under it; to par comes from the card when it was kept hole by hole, else from the round's par for a full eighteen only); strength, the heaviest set in the unit it was logged in, its exercise as the name; an activity, the distance (km, or miles for a viewer who chose them) with time and pace; a stat line, its schema's hero stat. A golf round kept hole by hole draws one block per hole on the live round's scale (`holeTone` = `scoreName`'s tones); a quick-entry round has no strip.
- `POST /api/posts` takes `attached: { kind, id }` (checked against the author) and refuses it on a repost; the list, the single read and the create response carry `attached_plate`. `GET /api/posts/attachable` is the picker's list (private, no-store). The profile's buckets (269) do not read the new columns: a post with only an attachment is a statement.

**One location (321).** `posts.location_label` (1 to 120 characters) and `location_place_id`: picked from the app's place search or typed as written; the card shows it beside the time.

Proof lives in `e2e/general-composer.spec.ts` (the page, the slide's gesture, save draft, the size ladder on every engine), `e2e/post-attach.spec.ts`, `e2e/post-audience.spec.ts`, `e2e/helpers/composer.ts` (`slidePost`); `composer-rules.test.ts`, `post-attachment.test.ts`, `composer-draft.test.ts`.

## One way into a post from the feed, and a carousel that holds its next photo ready (Tom, Dec 18 2026, zero DDL)

Tom: a workout post with media could not be opened from the feed the way a post opens on the athlete page, and swiping through a post's photos was slow. His rule: the way into media plus stats is the SAME for sport posts, workouts and activities.

**The post window opens from the feed.** In the feed a tap on a post's photo, or on its stats block (a sport post's stat card, the workout card, an activity's card), opens the post window (`PostDetailModal`), the popup the athlete page opens, with the media and the stats together.
- `PostCard onOpen(postId, mediaIndex)` is the door; only the feed passes it. A draft and the composer's preview open nothing.
- What has a job of its own inside a stats block keeps it: a button ("Sets", "All muscles"), a link, a name, a video, anything marked `data-post-open-skip`. A click React bubbles up from a portal is not a tap on the block; selected text is not a tap.
- An activity's card is still a link to the activity: in the feed its plain tap opens the window first, and inside the window it is the door to the activity. A new-tab click goes to the activity either way.
- A video keeps its tap for play; a small expand button on it is its way in.
- The window opens AT ONCE on the post the feed already holds (`initialPost`, read at mount: the host mounts the window when it opens), on the photo that was tapped (`initialMediaIndex`), and refreshes quietly behind. A failed quiet refresh leaves what is on screen. A like or a comment made inside it is passed back (`onPostChange`), so the card behind says the same.
- The browser's Back closes the window and stays on the feed (`useBackCloses`: one history entry while open; the window's own Close takes it back off).
- Inside the window (`PostCard mediaViewer`, on every surface that opens it) a tap on the photo opens it full screen in the house viewer (`MediaLightbox`); the card stays on the photo the viewer ended on.

**A swipe is never a tap.** `src/lib/media/carousel.ts` (zero imports, pinned): a horizontal drag of 50 px or more is a swipe, and a click within 400 ms of a swipe's end belongs to the swipe.

**The neighbours are held ready.** The card mounted one picture at a time, so the next photo began its download (and, on a public account, its on-demand resize by the image optimizer) only after the swipe.
- Once a card with several items is on screen or within 200 px (`useOnScreen`), the NEXT photo is mounted unseen under the shown one with the same `sizes` hint, so the copy held is the copy the swipe shows; the PREVIOUS one too once the person has moved (`neighbourIndexes`). A card nobody touches costs one extra picture, never two. Photos only: a video's bytes are never fetched before its tap.
- The shown photo's tile is keyed by its media id: a swipe paints the new photo's blur placeholder at once, and the old photo never lingers while the new one arrives.
- The full-screen viewer holds both neighbours the same way.

**A set's photo is stored at 1600 px.** An unedited camera photo taken in a workout uploaded at its full size (only the post composer ran the post-time resize). The workout's upload queue now runs the composer's own rule (`prepareImageForUpload`, `SET_PHOTO_OUTPUT`) in the upload task, after the tile is on screen. The original is not kept. Photos stored before this are not rewritten.

Proof lives in `e2e/feed-post-open.spec.ts` and `src/lib/media/__tests__/carousel.test.ts`.

## The card's action row: states you can see, who liked, a message with a share (Tom, Dec 18 2026, zero DDL)

- **Liked and saved are shapes, not only colours.** The heart and the bookmark are OUTLINES until liked or saved, then filled (the heart red, the bookmark yellow). Since the icons round both were the filled glyph in both states: the old `fas` / `far` classes mean nothing to the sprite, so a like was only a colour change. A state is chosen by the icon (`faHeart` / `faHeartRegular`), never by a class.
- **Like is two controls.** The heart likes (`data-post-like`); the count beside it (`data-post-like-count`) opens the list of who liked, and is disabled at zero.
- **Who liked** (`GET /api/posts/[id]/likes`, `LikersModal`): whoever may read the post may read its list (`canReadPost`; anyone else gets the post's own 404). A person with a block between them and the viewer, either way, is left out. Newest first, 30 a page by keyset on the like's time (`src/lib/likes/likers.ts`). `private, no-store`. A row goes to the person's profile. The window is portalled to the body at z-[60], so it opens over the post window too.
- **Save sits beside Share, the last control of the row.** The views count is a line of its own under the controls at every width (Save used to follow it, so on a phone Save sat under the views).
- **A share can carry a message.** The share window has one message box (500 characters, `src/lib/posts/share-note.ts`). Its words ride the SAME message as the post (`messages.content` beside `shared_post_id`; the send route always took it) and are drawn above the post's card in the chat; they stay when the post can no longer be shown to that reader. Words typed and sent to nobody ask before the window closes (`useDirtyClose`). A failed send says so (it used to fail in silence).
- **Choose, then send (Tom, Dec 19 2026, zero DDL).** A tap on a name in the share window CHOOSES that conversation and sends nothing; a second tap takes it back. Everyone chosen is listed under the message box ("Sending to", each removable). ONE Send button sends the post, with the message, to all of them, one request per conversation in the order chosen (`src/lib/posts/share-targets.ts`). A conversation that fails stays chosen so Send tries it again; the ones that went are marked Sent and cannot be chosen twice in one opening. When everything chosen has gone the button is Done. (Before: the first tap on a name sent at once, one conversation at a time.)
- **A shared post opens the same everywhere.** A tap on a shared post in a chat opens the post window (`PostDetailModal`, the one the feed opens) over the whole screen: in the full chat, and since Dec 19 2026 in the dock's small chat window too, where a tap used to do nothing. The dock loads the window only when a shared post is tapped and draws it on the page body, not inside the dock's corner. The card in the chat itself stays a compact preview.
- **The card in a chat says what was scored or done (Dec 19 2026).** Above the caption (three lines now) a shared round, stat line, workout or activity shows two lines of words: the tile's summary (`src/lib/messages/shared-post-summary.ts` over `buildStatsSummary`). The words are made ON THE SERVER in the chat's read (`/api/messages/[conversationId]`, a golf post's round rides the same posts read, so the page is still four batched reads, behind the same viewable check as the card); `stats_data` and the round are never in a message's payload. A payload with no written summary says nothing. A workout's words are as saved (no per-reader lifting unit) and never the rest time.
- **Saved posts have a door on the person's own profile** (the stats row's "Saved"), besides the avatar menu and the phone menu.

Proof lives in `e2e/likes.spec.ts`, `e2e/direct-message.spec.ts` (the share message, choosing then sending, the post window from the chat and the dock), `src/lib/likes/__tests__/likers.test.ts`, `src/lib/posts/__tests__/share-note.test.ts`, `src/lib/posts/__tests__/share-targets.test.ts`, `src/lib/messages/__tests__/shared-post-summary.test.ts`.
