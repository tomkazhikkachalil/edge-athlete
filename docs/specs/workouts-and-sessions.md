# Workouts and sessions: capture, the resume pill, the workout screen

> Moved verbatim from CLAUDE.md "Key Conventions" on Oct 13 2026. Convention numbers are kept because code comments and docs cite them. Read the devlog entries each convention names (`docs/devlog.md`) before changing the code it describes.

## Convention 37 — A workout clip is a tile the instant the camera hands it back; the set carries it until it is stored (Workout capture round, Oct 8 2026, zero DDL)

**A workout clip is a tile the instant the camera hands it back; the
set carries it until it is stored (Workout capture round, Oct 8 2026,
zero DDL)** — Tom: a capture during a Training workout "kicked me out of the
workout and the capture did not complete" (iOS throws the page away while
the native camera is up — the Sep 3 2026 rounds; nothing in the app
navigates). Capture v2's rule now holds on the set row: `planPickAttach`
decides (a camera capture and a library VIDEO attach at once; a library
photo and a HEIC open the editor first), NOTHING heavy runs between the
hand-back and the tile, and the editor is the tile's pencil. A clip that
is not yet uploaded lives IN the set's media as `{ url: 'pending:<localId>' }`
(`src/lib/workouts/set-media-pending.ts`, zero imports — the draft
persists it for free and it moves with its set), its bytes in IndexedDB
`ea-workout-media` (`media-stash.ts` — an **ArrayBuffer, never a Blob**:
WebKit refused Blob records on Sep 3; fail-open; the draft's 7 days) **with
the clip's PLACE** (`place: { exerciseClientId, exerciseName, setNumber }` —
the stash is the durable record of "a clip was attached HERE"; when the stripped snapshot
landed before a reload and the server copy won without the entry, the
resume puts it back with `reattachPendingMedia`), the upload in the
screen's ONE queue (`useSetMediaUploads`: one at a time — never
`Promise.all` — finds the entry by URL when it lands, resumes from the
stash on mount, a failed clip is a Retry tile and a toast, never a
dropped clip). **Every entries PUT body goes through
`stripPendingMedia`**; Finish / Save / Done `settle()` the queue first and
stop on a failed clip by name. The tile's `data-set-media-state` is
`pending | failed | stored`. e2e: `e2e/workout-capture.spec.ts`
(`@mobile`) holds the complete route, reloads, and watches the upload
land by itself. **The review step (PR 2, Oct 9):** the share screen's
clips are an ordered LIST — the selection is clip URLs in CAROUSEL order
(`src/lib/workouts/share-media.ts`, zero imports: `toggleShare` /
`moveShare` / `replaceShareUrl` / `pruneShareOrder` / `shareList`), never
indices; Edit opens the SAME editor the set rows use and Done writes the
new URL INTO THE SET (`replaceMediaAt` → `mutate` → the entries PUT; the
post shows the edited clip because the set holds it — no second copy);
Remove asks through `ConfirmModal` naming the set. `data-share-clip` /
`data-share-position` are the hooks; `e2e/workout-review.spec.ts`. **The
page (PR 3):** the signed-out bounce is `/?next=/app/workout/<id>` (never
a bare `/`), the load is ONE per (user id, workout) and a failed re-read
never replaces a loaded editor, and the one-second tick lives in
`LiveClock` — never in the screen's state. **The entries PUT's stale-write
guard is LIVE-only** (`entries-stale.ts`): a completed session's
`last_activity_at` is its END time (a manual log can put it in the
future), so review-mode edits are never guarded and never move it. **The
replace is ONE transaction serialized per session (mig 256,
`replace_workout_entries`, FOR UPDATE on the session row; the route
falls back to the three-call path on 42883 pre-256)** — two PUTs in
flight (the debounced save + a reload's keepalive flush) used to both
pass the guard and both reinsert, every exercise twice;
`e2e/workout-entries-race.spec.ts` is the pin. Read DEVLOG Oct 8–9 2026
(Workout capture PR 1–4) first.

## Convention 41 — A session is a place you can always get back to (Resume pill program, Oct 12 2026, #1155–#1157, mig 259 the ONLY DDL)

**A session is a place you can always get back to (Resume pill program,
Oct 12 2026, #1155–#1157, mig 259 the ONLY DDL)** — Tom's spec: resume an
in-progress workout, activity or round from anywhere. His decisions: the
7-day sweep KEEPS the Oct 6 rule (finish as played when anything was
recorded, discard only the empty — the spec's "deleted" is not adopted);
the recording engine lives at the app ROOT; recordings stay DEVICE-ONLY
(no server mirror, no reminder for them); the reopen prompt stays beside
the pill. **The pill** (`src/components/sessions/ResumePill.tsx`,
root-mounted; rules pure in `src/lib/sessions/pill.ts`): while a workout
or a round is in progress (or a recording on THIS phone), one pill on
every signed-in page the tab bar knows — never on a session's own screen
(`sessions/paths.ts isSessionScreen`, the ONE list `reopenSkipsPath`
shares) — the kind, a clock DERIVED from `DraftItem.clockStartAt` (a
round's `created_at`, a workout's `started_at`, a recording's start plus
its pauses; never counted), one metric ("Thru 2/9", "5 sets", the live
distance); `sessions/progress-store.ts` is how the session's screen
publishes the live number; every door that starts or ends a session calls
`refreshDrafts()`. `z-[35]`; `.ea-resume-pill` sits over `--ea-tabbar-h`
(which already carries the inset — the custom property's fallback is the
inset itself). **The engine** (`RecordingProvider` in the `(app)` layout,
`RecordingEngineHost` a `next/dynamic` headless chunk mounted only when a
recording exists or starts, `engine-store.ts` → `useRecording()`): the
GPS watch, the wake lock, the device store (EVERY fix written; the open
batch rewritten, closed at 10), the photo uploads — leaving the recorder
changes nothing; the page is a VIEW. `recording.ts restoreRecording`:
away ≤ `GAP_ENDS_RECORDING_MS` (12 h) → still recording, the time away a
GAP (a note on the screen, a dashed bridge on the map — `route-gaps.ts`);
longer → paused where last known. 7-day retention is ONE number everywhere
(`session-retention.test.ts`). **The reminder** (`sessions/abandon-
reminder*.ts`, `session_reminder` — mig 259): the daily cron, the day
BEFORE the sweeps, bells the round's creator / the workout's owner once
(deduped on the bell's metadata) saying which will happen. Read DEVLOG
Oct 12 2026 PR 1–3 first.

## Convention 42 — A workout has a clock you control, groups done for rounds, a rest timer and a stopwatch, and nothing saved before it changes (Workout screen program, Oct 12 2026, #1159–#1163, mig 260 the ONLY DDL — runs on BOTH databases BEFORE PR 1 deploys: the insert paths name its columns)

**A workout has a clock you control, groups done for rounds, a rest timer
and a stopwatch, and nothing saved before it changes (Workout screen
program, Oct 12 2026, #1159–#1163, mig 260 the ONLY DDL — runs on BOTH
databases BEFORE PR 1 deploys: the insert paths name its columns)** — Tom's
spec and decisions: routines KEEP groups; "Hide timer" is remembered per
person on the device; Training weekly minutes stay total time minus pauses
(rest inside; an untimed workout counts as a session with no minutes).
`docs/WORKOUTS.md` is the reference. The invariants: **every save is a
whole-snapshot replace** (256) so the STABLE id is the editor's
`client_id` (NOT NULL default, UNIQUE per session; the RPC CARRIES the
client's; absent is minted, present must be a uuid and unique — a duplicate
is a 500 that wedges the autosave); **groups are HEALED, never refused**
(`entries.ts healGroups`, mirrored by `groups.ts` — a 400 is for type
errors only, the debounced sync re-sends forever); a member's sets ARE its
rounds; **pauses are SERVER facts stamped with the CLIENT's clock**
(`timing.ts`; the stale guard reads `last_activity_at`); the finish ends
never before an open pause and is NULL when untimed — and `sessionSeconds`
checks `timed === false` FIRST; **rest lives on the SET** (`rest_seconds`,
never data, no session Σ column — derived); the stopwatch writes the set's
`durationSeconds`; the timers persist under their own device key; the
screen owns its bottom edge (`/app/workout/` hides the tab bar);
`buildWorkoutStatsData` adds its new keys ONLY when present and omits
`duration_seconds` when untimed (an old post's shape is pinned
byte-identical). Specs read the clock by `[data-live-clock]`. Read DEVLOG
Oct 12 2026 PR 1–5 first. **Two fixes from Tom's phone (Oct 13 2026, zero
DDL):** the bottom bar PUBLISHES its measured height (`--ea-workout-bar-h`,
the `TabBar` recipe) and the editor's `.ea-bar-clearance` follows it with a
transition — the stopwatch panel is always mounted and animates
`max-height`, so it takes its own space and never covers the Add buttons;
and **a group's rounds are a horizontal stack**: `RoundsTrack` is the ONE
carousel (the live card AND the post's `GroupDetailCard`; `snap-x`, the
index controlled by the host, programmatic moves set `scrollLeft` — never
`scrollIntoView` — smooth unless reduced motion, behind a `programmatic`
ref; NO `touch-action` on the track — the effective value is the
intersection down the chain, `pan-x` would stop the page scrolling from a
touch on a round; out-of-view slides `inert`), the rules pure in
`rounds-view.ts` (a round is complete when every member MARKED it; the
auto-advance fires on the false → true edge of the round IN VIEW only),
`groups.ts copyRound` copies values never media / completion / rest, the
view (`swipe` default | `list`) and the one-time hint are device
preferences in `timer-prefs.ts`. A spec that logs rounds by row index asks
for LIST view in `addInitScript` (`workout-groups.spec`).

### Oct 21 2026 — A posted workout is edited from its post; the post follows (Training fixes PR 5, zero DDL)

- The owner's post menu offers **Edit workout** on a `workout_session` post (`PostOwnerMenu` `edit-workout` → `/app/workout/<id>`, review mode). **The post's `stats_data` follows the session:** an entries PUT or a title PATCH on a completed session with a post rebuilds it on the server (`post-stats.ts workoutPostStatsFromSession`, pure, the confirmed records kept; `post-stats-server.ts refreshWorkoutPostStats`, owner-checked, best-effort). Never taken from the client after posting. Pinned by `workout-post-stats.test.ts`, `e2e/workout-posted-edit.spec.ts`.

### Oct 21 2026 — Never lose a finished workout; the steps are the URL; Back and Forward move one step (Training fixes PR 4, zero DDL)

Tom's items 6–8 for workouts. **Finish is the record, Post or Done is the decision:** `PATCH { finish }` sets `status = 'completed'` and nothing else about sharing; `PATCH { decided: true }` (Done) or `{ postId }` (Post) stamps `share_decided_at`; `DELETE` removes the row. **Unposted** = completed, no post, undecided: the owner's draft — it stands in the owner's Training with the amber **Finish posting** tag (`WorkoutCard`, `data-workout-finish-posting`), a visitor never sees it (`GET /api/workouts` non-owner filter `share_decided_at IS NOT NULL`; `GET /api/workouts/[id]` 404), and it is surfaced until Post, Done or Delete: `buildDraftsList` lists it as `state: 'draft'` with `href: /app/workout/<id>?step=preview` and no clock (`workoutStepHref`); the Drafts row offers Finish posting / Delete (confirm); `pickReopenCandidate` and `pickPillSession(inProgress, drafts)` fall back to it ("A finished workout is waiting to be posted." / the pill's metric "Finish posting", no elapsed); the start screen's banner (`data-workout-start-unposted`) offers Finish posting before "Start another". **The steps are the URL** (`src/lib/workouts/finish-draft.ts stepFromSearch`): `?step=summary` (the questionnaire — effort, the records to confirm, Save as routine, **Edit workout**), `?step=preview` (**Preview and post**: the feed's own `PostCard` `inReview` over the would-be post, the feed switch, the caption, the clips, **Post** / **Done**, **Edit** one step back, **Delete** with the confirm "Delete this workout? This can't be undone."), nothing = the editor; `?share=1` is the preview's alias. The page's `StepParamReader` reports it three-way and the editor mounts once it is known and is never un-mounted later; every step change is `router.push` of the same route — Back and Forward move one step; after Finish the editor derives `effectiveMode` (a finished live session is in review at once); `useStartWorkout` REPLACES the start screen with the editor; Post, Done and Delete leave by `replace`; a DECIDED workout (posted or Done) has no steps — an old `?step=` history entry opens the editor, never a second Post. **The device remembers** the step, the caption, the confirmed record keys and the clips' order (`ea:workout-finish:v1:<id>`, 7 days, fail-open; written on every change, read on mount — a fresh landing with no step goes to the remembered step else the preview; cleared by Post, Done, Delete). A completed session recomputes both record lists on mount. Pinned by `workout-finish-steps.test.ts`, `e2e/workout-drafts.spec.ts`, `reopen-prompt`, `workout-review`, `workout-start`.
### Oct 21 2026 — A custom rest target, saved as a preset (Training fixes PR 3)

> **Superseded by "Oct 22 2026 — The rest timer" below:** the built-in five and the modal sheet are gone; the wheels, the saved list and its rules stand.

- The rest target sheet shows the built-in five (`REST_TARGET_PRESETS_S`) and the athlete's saved presets together, ascending, then Off and **Custom…** — two wheels (golf's `NumberWheel` with `step` / `format`: Minutes 0–10, Seconds by five), **Use** sets the target, **Save as preset** keeps it on the device (`timer-prefs.ts REST_PRESETS_KEY`, a JSON list; the rules pure in `rest.ts`: 5 s–1 h whole seconds, at most six saved, newest first, never a built-in; a saved chip carries a remove). The target itself stays `REST_TARGET_KEY`. Pinned by `workout-rest.test.ts`, `wheel.test.ts`, `e2e/workout-rest-stopwatch.spec.ts`.

### Oct 16 2026 — Strength training is the Workout: records for every exercise, effort (activities details A10)

- **Strength is not an activity type** (Tom approved, Oct 16): the recorder's picker carries a **Strength training** tile in its Indoor group that opens the Workout (`useStartWorkout` — its routines sheet when there are routines). A second set-and-rep logger would record one session twice. Hidden while a guardian acts for an athlete (workouts are the athlete's own).
- **Records for every exercise** (`src/lib/workouts/prs.ts`, pure): heaviest weight, best estimated 1-rep max (Epley, sets of 1–12 reps), most reps in an unweighted set, best session volume — **derived from the sets, never stored**. An exercise is one lift by the one identity rule (amended Nov 11 2026, below). A session's records are its bests that beat EVERY earlier completed session's (`GET /api/workouts/prs?exclude=<id>`, owner-only, `private, no-store`); a first-ever lift is a baseline, never a record. The summary shows them ("New PRs"), a shared post carries them. (The five-lift body-metric confirm was retired Nov 11 2026 — "One system of bests", below.)
- **Effort 1–10** on the summary (`EffortChips`, the activities' one control) → `workout_sessions.effort` (265) through the PATCH, saved as tapped.
- **Units:** a workout reads in the unit most of its weighted sets were logged in (`workoutUnit`; lbs on a tie — the app's spelling); Training's **Personal records** card (own profile) reads in the unit most of the athlete's sets use.

### Oct 16 2026 — Training load (activities details A11)

- **Load = minutes × effort** (session-RPE), per session (`loadOf` in `src/lib/training/session-math.ts`): the effort is 265's `activities.effort` / `workout_sessions.effort`, carried into `TrainingSession.effort` by both feeds (`fromActivity`, `workoutToSession`). **A session nobody rated adds no load — never imputed**; every week carries `rated` beside `workouts`.
- **Shown:** Training's hero reads "Load 1,240 · 6 of 8 rated" under the week's stats (or, with none rated, how to make one count); the Weekly activity overlay switches between Sessions and Load and each week's row adds its load.

### Oct 17 2026 — Names you can edit and read; the screen stays on (Training fixes PR 1)

- **Rename keeps the name.** The exercise rename field opens holding the current name with the cursor at its end (`placeCaretAtEnd`, `src/lib/workouts/name-field.ts`) — never a select-all that re-runs per keystroke (it made each letter replace the last). The workout title field is labelled "Workout title".
- **A long name ends in "…"; a tap shows it whole** (`ExerciseName.tsx`): it is a button only while cut (`isTruncated`); a second tap or a tap anywhere else closes it; a name that fits does not react. Used on the workout card, the finish summary, the routine editor (and, from PR 2, the posted workout); never inside another button (the stopwatch's set picker keeps its plain line).
- **The screen stays on through every session** — one hook, `useWakeLock` in `src/lib/device/wake-lock.ts` (the controller in `wake-lock-controller.ts` is node-tested): the recorder's engine (activities, sport sessions, the round timer) and the live workout (`mode === 'live' && phase === 'editing'`, paused included). Asked again each time the page returns (an old lock released first, a stale "released" ignored); Finish, discard or leaving lets the screen sleep. Only the automatic timeout is stopped; no lock in the browser = the session runs as before.

### Oct 17 2026 — A posted workout's images (Training fixes PR 2)

> **Superseded by "Oct 22 2026 — One bubble per exercise; a clip belongs to the exercise" below:** the row-per-set layout, the per-set stack and the Oct 21 uniform set bubbles are gone; the viewer, the portal and "never a new window" stand.

- **One renderer** for a finished workout's details: `WorkoutDetailItems.tsx`, used by the feed post (`WorkoutPostCard`) and the Training history card (`WorkoutCard`) — they cannot disagree.
- **A single exercise is one bordered card** (the circuit card's style), a row per set — `Set N · line` on the left, that set's images on the right: one alone, several as a stack with "+N" (`SetImageStack`, `stackBadge`). A superset / circuit keeps its swipeable card (`GroupDetailCard`) with each round's images UNDER the round, inside the card; the expanded list reads round by round.
- **A tap opens the app's viewer, never a new window** (Tom: the old link opened a bare image page; in the installed app it could not be closed). One `MediaLightbox` per workout, portalled to the body (above the post detail modal; Escape closes only it), walking every image in reading order (`workoutCollageItems`, `src/lib/workouts/collage.ts`): singles set by set, groups round by round; captions "Bench Press · Set 3" / "Circuit · Round 1 · Squat".
- Capture is unchanged: an image belongs to its set (Convention 37).
- **Oct 21 2026 (Training fixes PR 1):** every set is a BUBBLE; in an exercise with any media every bubble is the thumb's height (64 px — one thumb size everywhere) with that set's stack at its right and an empty slot on a set without media, so the sets stack with one gap whether or not a set has a photo; a round's member lines follow the same rule. The fill inside an expanded post is the page background (`bg-canvas`); the header, the violet cards and bubbles and the Hide details bar stay purple. An untimed workout shows NO time: two tiles on the post and on the finish summary (`data-summary-duration` is on the grid).

### Oct 19 2026 — Finish is the decision; "Keep private" is gone; Hide from my profile (Convention 50, mig 269)

> **Superseded in part by Training fixes PR 4 (Oct 21 2026):** Finish is the RECORD, Post or Done is the DECISION — see the Oct 21 section. The Hide pair, the Drafts page's lack of a "Ready to post" bucket for a DECIDED workout, and `e2e/feed-toggle` stand.

A finished workout is never a draft: the `finish` branch of `PATCH /api/workouts/[id]` stamps `share_decided_at` (253's "Ready to post" bucket and `keepPrivate` are gone; the Drafts list and `DraftRow` no longer know a finished workout). The share step's two cards are the one switch, "Post to feed" (kind `workout`, remembered on the device): ON posts; OFF is **Done** — records the PRs, then `/athlete?tab=training`, nothing written. The owner's later Hide is the page menu's "Hide from my profile" / "Show on my profile" → `PATCH { hidden: boolean }` → `workout_sessions.profile_hidden_at` (241's shape): `GET /api/workouts` skips a hidden session for a visitor, `GET /api/workouts/[id]` answers 404 to one; the owner always has it. `e2e/workout-drafts` and `feed-toggle` pin it.

### Oct 20 2026 — The Workout's set-up step: `/app/workout/start` (Program E2, zero DDL)

Tom (the flow changes, item 5): the Workout gets the set-up step too — nothing starts until Start. **A route, not a sheet:** `/app/workout/start` (`src/components/workouts/WorkoutStartScreen.tsx`) is where every door lands — Training's Start Workout, Create → Workout, the recorder's Strength training (`useStartWorkout.open()` is `router.push('/app/workout/start')`; `StartWorkoutSheet` is deleted). The screen: a title (placeholder = the routine's name), the routine as radios (Empty workout + Your routines — the hook's `/api/workout-routines` read), **"Time this workout"** (default from `TIMED_DEFAULT_KEY`, remembered on Start — the "Hide timer" precedent), the records line, an in-progress banner from `useDrafts().inProgress` with Resume, and a fixed `data-workout-start` CTA always in the viewport. **Nothing is written before Start** — no draft, no row; the Start tap is the one `POST /api/workouts { mode: 'live', routineId?, title?, timed? }` (the live branch validates `timed` BEFORE any state check and writes 260's column on the insert, so `started_at = now` is truly the start); 409 → the same toast + the open session; success → `refreshDrafts()` + `/app/workout/<id>`. The `eventId` branch is untouched. Pinned by `workout-start.test.ts`, `e2e/workout-start.spec.ts` (@mobile: the start screen with no row, a reload leaves nothing, untimed + titled → the row; the in-progress banner; the API's `timed` 400 / true), `activities-doors` (`throughPicker` taps the start screen's Start), `header-create` (Start a workout → the route), `workout-prs` (Strength training → the route → Start).

### Oct 22 2026 — One bubble per exercise; a clip belongs to the exercise (Training: three changes, #1278 + PR 2)

> Supersedes the Oct 17 "a row per set, that set's images on the right" and the Oct 21 "uniform set bubbles" bullets above. Capture (Convention 37) is unchanged.

Tom's three changes, refined Oct 22 2026:

- **Training → Start offers Workout or Activity.** The header's one **Start** (and the empty state's "Start your first session") opens `StartSessionSheet` (`LargerWindow`, `data-larger-window="start-session"`): **Workout** → `/app/workout/start` (nothing written before its Start, the Oct 20 rule); **Activity** → `/activities/record`. The rows are `StartSessionRows`. The Create sheet drew the same rows until Nov 23 2026; it is a tile grid now with its own titles ("Gym workout" / "Live activity"), and the two doors share the hooks and the destinations (`workout-start.test` pins it). The separate "Record Activity" pill is gone; its hook `data-training-record-activity` sits on the sheet's Activity row (`activities-doors.spec`). Activities were already in Training — Recent sessions, the week, the streak and the bars count both kinds (`mergeSessions`, `session-math.ts`), and an activity shared "as training" is a `post_category='training'` post in the Training Activity grid; the diary footer now says "and activities".
- **One outer bubble per exercise, one inner bubble for all its sets.** `WorkoutDetailItems` draws a single exercise as ONE light violet card (`data-post-exercise-card`) holding its name and everything for it, with ONE deeper bubble inside (`data-post-sets-bubble={sets}`) holding every set as a LINE (`data-post-set-row={n}`: "Set N · line") — never a bubble or a border per set. A superset / circuit is one outer card with ONE inner bubble per round (`GroupDetailCard`, `data-post-round-bubble={k}`: each member's "name · line"), the rounds still a `RoundsTrack` swipe. Both bubbles follow the host's tone (the history card is neutral; the group card used to hardcode violet).
- **A clip belongs to the exercise, not a set.** The exercise's clips — every set's, set by set (`exerciseMedia`, `src/lib/workouts/collage.ts`; a round's across its members, `roundMedia`) — are ONE strip at the inner bubble's right (`ExerciseMediaStrip`, `data-post-exercise-media={count}`): 64 px tiles, one on a phone with "+N", up to three from `sm:` with "+N" on the last (`moreBadge`), never taller than one tile. **A bubble grows only with more sets, never for media** (`min-h-16` keeps a one-set bubble the tile's height). The viewer walks the workout as before (set by set = exercise order; groups round by round) and its captions name the exercise — "Bench Press", "Circuit · Round 1 · Squat" — never a set. The review step's rows read "Bench Press · clip 2" (`clipOrdinals`) and the remove confirm "deleted from Bench Press". **Storage is unchanged** (`workout_sets.media`, mig 046; the stash place keeps `{ exerciseClientId, exerciseName, setNumber }`; `replaceMediaAt` / `removeMediaAt` still work by position), so every existing post regroups at read time — zero DDL. The live editor's per-set tiles (capture, retry, edit) stay.
- Pins: `workout-collage.test` (helpers, captions, the layout's source), `workout-set-posters.test`, `e2e/workout-post-media.spec` (one bubble, 3 lines, a 4-clip strip, phone 1 tile "+3" / desktop 3 tiles "+1", Bench's bubble = Deadlift's, Curl's = 64 px, the circuit per round, the viewer), `workout-capture`, `workout-review`, `workout-rounds-swipe`.

### Oct 22 2026 — The rest timer: phases and colours, the total beside the clock, the picker panel; rest is personal (Rest timer round, #1283 + #1284)

> Supersedes the Oct 21 "A custom rest target, saved as a preset" bullet above (the built-in five and the modal sheet are gone) and Convention 42's "turns the number brand at the target".

Tom's three items, refined Oct 22 2026, and his two decisions: **Off** = rests are still timed and counted, with no target and no colour changes; **total rest is personal** — shown during the workout and in the athlete's own metrics, never on what others see.

- **The clock has no rest of its own.** `LiveClock` used to draw "Rest m:ss" = the seconds since the LAST COMPLETED SET (`lastCompletedMs`) — a counter unrelated to the bar's Rest timer that appeared whenever any set was marked complete (the stopwatch's Save to set included) and read as "a rest counter next to the clock, seemingly at random". Deleted. The bar's Rest timer is the one rest.
- **The rest's colour is its phase** (`rest.ts` `restPhase`, `data-workout-rest-phase`): **running** (purple, `bg-brand`) from the moment the rest starts — never red at the start; **warning** (yellow, `bg-amber-400`) when the target is `REST_WARN_S` = 5 s away; **reached** (red) at the target; **overdue** (red, `animate-pulse`) from `REST_OVERDUE_S` = 5 s after; the tap that ends the rest resets everything (`idle`, the bordered button, "Rest m:ss · next set"). With the target Off the rest is `running` throughout. The once-per-rest buzz + toast at the target stays.
- **A held rest is banked, never dropped** (`RestTimer.bankedS`): a rest ended by hand and followed by another rest before a set was completed joins the next completed set's `restSeconds` (`restForCompletedSet` = own + banked) and the total; `parseTimers` reads a device written before the bank as 0.
- **The total rest beside the clock** (`data-workout-rest-total`, the editor; `restTotalS` = Σ `set.restSeconds` + banked + held): appears when a rest ends and climbs with each later rest; a running rest is not in it until it ends; shown timed, untimed and timer-hidden alike (rest is timed in every case).
- **Rest never reaches a public surface:** the post's extras line keeps only the groups (`WorkoutPostCard`), the tiles' stats line (`stats-summary.ts`) has no rest, a visitor's Training diary card has no " · rest"; the owner's diary card and the Finish summary (`data-summary-rest`) keep it; `stats_data.rest_seconds` / `avg_rest_seconds` / `active_seconds` are still written (the athlete's own metrics).
- **The rest picker is a panel, not a sheet** (#1284): the Target chip (and the Rest long-press) opens an inline panel like the stopwatch's — always mounted, `transition-[max-height,opacity]`, `inert` when closed, `data-workout-rest-target-open` / `-panel`; opening it closes the stopwatch panel and vice versa, and the bar's measured height drives `.ea-bar-clearance` as before. It opens on the two wheels (Minutes 0–10, Seconds by five; `data-workout-rest-custom-value`), then **Use for this workout** (`-custom-use`) · **Save as preset** (`-custom-save`, saves AND uses), then **Your presets** — the saved chips only, ascending (`data-workout-rest-preset={s}`, `-saved="true"`, a remove `-preset-remove`; "Save a time above to keep it here" when none) — and **Off** (`data-workout-rest-preset="off"`). **There are no built-in presets** (`REST_TARGET_PRESETS_S` is gone; `addRestPreset` keeps every valid time, 5 s–1 h, at most six, newest first). The target stays `REST_TARGET_KEY`, the list `REST_PRESETS_KEY`.
- Pinned by `workout-rest.test.ts` (the phases at every boundary, the bank, the total, the old-device parse, the panel's source, the public-surface rule), `e2e/workout-rest-stopwatch.spec.ts` (a 7 s target through the four phases, the tap → idle, the total appearing and climbing, Off purple throughout, one Rest in the clock's row; the panel: wheels → Use / Save → a chip that survives a reload → remove → Off; the clearance with the panel open; the mutual close).

### Oct 23 2026 — The stopwatch: the 3-2-1 lead-in, count-down mode with the bell, the rest interplay, longest-hold records (Stopwatch additions, #1287 + #1288)

Tom's seven, kept on top of everything the stopwatch did (Start/Stop/Reset, the target set and its picker, Save to set, surviving a reload, never touching the workout clock):

- **A 3-2-1 lead-in** (`STOPWATCH_LEAD_IN_MS`, on unless switched off — `STOPWATCH_LEAD_IN_KEY`, the panel's `3·2·1 on/off` switch, `data-workout-stopwatch-leadin`): the Start tap puts `runningSince` at the lead-in's END, so the lead-in never counts; the panel and the bar's button show 3, 2, 1 (`data-workout-stopwatch-leadin-left`); a stop during it cancels it.
- **Count up or down** (`Stopwatch.mode`, `data-workout-stopwatch-mode`; the count-down's target `targetMs`, 5 s–10 min, set with the rest picker's wheels — `data-workout-stopwatch-target-time` opens `data-workout-stopwatch-target-wheels`; both remembered on the device, `STOPWATCH_MODE_KEY` / `STOPWATCH_TARGET_KEY`, and carried on the session's timers while a time runs). The clock shows the time left (`stopwatchDisplayS`); at zero the stopwatch **stops itself at exactly the target** (`stopwatchSettle`, once per run) with the round timer's bell (`armBell()` in the Start tap — sound needs a gesture — then `ringBell('end')`), a buzz and a notice; **Save to set records the time actually held** (the target when it ran out, less when stopped early). The tick is a quarter second while the stopwatch runs.
- **The bar's button carries the live time** while the panel is closed (`data-workout-stopwatch-button-time`; it always did — pinned) and **the screen stays awake** for the whole live workout (the editor's `useWakeLock(effectiveMode === 'live' && phase === 'editing')`, the one mode the bar mounts in — pinned).
- **The rest interplay:** starting the stopwatch ends a running rest the way a tap does (held for the next completed set); after Save to set a rest starts when a rest target is set — never when Off.
- **Longest-hold records** (#1288): `PrKind 'duration'` ("Longest hold") on the A10 system — `bestsOf` reads `durationSeconds` for an exercise whose catalog entry is `inputMode 'duration'` outside the cardio category (plank, stretching, yoga, foam rolling — the holds; never a machine, never a distance exercise); `foldBests` / `newPRs` / `formatPr` ("2:10") take the kind; `GET /api/workouts/prs` returns `duration`; the Training tab's `ExerciseRecords` gains the **Longest** column and lists a hold-only exercise. The live editor fetches the athlete's bests once when a live session mounts (`historyBests`) and the bar compares each Save to set with the exercise's previous longest (`isLongerThanBest`): a **New PR** pill in the stopwatch panel (`data-workout-stopwatch-pr`) and a notice; the first-ever hold reads "Longest so far" (a baseline, not a record). The Finish summary's "New PRs" block and the post's ribbon list it as they do lifts.
- **The target set is never "none" while the workout has a set** (Oct 23 2026, Tom: a lift-only workout read "Every set is filled" and the stopwatch was dead until a plank appeared): `stopwatchTarget` takes the first set WITHOUT DATA (the exercise touched last → a duration exercise → anywhere), then the first NOT-COMPLETED set in the same order, then the last set of the exercise touched last, else the last set of the last exercise; null only with no sets ("Add an exercise first"). A filled set takes the time as its own duration, its reps and weight kept; the chooser lists every set with what it holds.
- Pinned by `workout-rest.test.ts` (the lead-in, the settle, the display, the store round-trip, the bar's source), `workout-prs.test.ts` (the duration kind), `e2e/workout-rest-stopwatch.spec.ts` (the lead-in on the panel and the bar, a 3 s hold, no auto-rest with Off; a 0:05 count-down by the wheels stopping itself, Save = 5 s, the auto-rest with a target; stopped early = the time held), `e2e/workout-prs.spec.ts` (a plank 1:30 last week, 2:10 today → the pill, the Finish block, the Longest column). The bell and the buzz are proven only on a phone.

## Fewer, truer personal bests (Training redesign PR 1, Nov 11 2026)

Tom: "sometimes there are too many personal bests, we need to group and store information, slightly differently." The first of eight PRs (the plan: four views inside Training — Overview · History · Exercises · Body & tests — one system of bests, a pinned showcase). This one is rules only, zero DDL.

- **One identity** (`src/lib/workouts/exercise-identity.ts`, zero-import; bound to the catalog by `workout-config.ts exerciseRefOf`): a key the catalog knows wins; otherwise the name is slugged (lowercase, every run of anything but a letter or digit is one underscore, 80 characters) and a slug the catalog knows — a key, a label's slug or an alias in `EXERCISE_ALIASES` — IS that catalog exercise; otherwise the slug is the identity. A key the catalog does not know is treated as absent. `prs.ts exerciseIdOf`, `dashboard.ts progressionKey` and `summary.ts perExerciseBest` call it; no reader spells the identity itself (pinned). A typed name the catalog knows is a hold too (`isHoldExercise`).
- **A record beats the old one by a real margin** (`prs.ts beats`): a weight or an estimated max by more than 0.5 lb, a rep count or a hold by a whole rep or second, a session's volume by more than 0.25 %. 100 kg after 220 lbs is not a record; 102.5 kg is.
- **Earlier means earlier in time:** `GET /api/workouts/prs?exclude=<id>` folds only sessions that STARTED before the excluded one. A back-dated workout is never measured against the weeks after it.
- **All five kinds stay bests; three are shown** (Tom's decision): `rankPRs` puts every exercise's strongest kind first (heaviest → est. 1-rep max → most reps → longest hold → best volume, in the workout's own exercise order), then the rest; `capPRs` shows `PR_SHOWN` (3) and a "+N" that opens the rest — on the finish summary (`data-workout-prs` = the total, `data-workout-prs-more`) and on the post's ribbon (`data-post-prs-more`). `stats_data.prs` is still `[{label, display}]`, written already ranked (`prLines`); a post saved before keeps its stored order.
- **A lift is announced once:** a confirmed five-lift best rides the post only when it beat an earlier value AND the sets hold no record for the same lift. A first-ever entry for a mapped lift is still offered to save (the baseline) but is not a record: no chip, no "New personal record" headline, no burst. The five-lift confirm itself goes when the systems merge (PR 6).
- **Not changed here:** uncompleted sets still count (a "ticked sets only" rule would silently drop sets an athlete logged without ticking; the plan had it and it was left out on purpose); the stopwatch's live "New PR" still answers against this session's earlier holds.
- Pinned by `exercise-identity.test.ts` (the golden: every catalog key is its own identity; labels, aliases, custom slugs, unknown keys, no reader spells it), `workout-prs.test.ts` (one lift across spellings, the margins, the ranking, the cap, a post's lines), `workout-dashboard.test.ts`, `workout-summary.test.ts`, `e2e/workout-prs.spec.ts` (five records, three shown, "+2 more" opens them).
- **The exercise reference is stored as an index filter** (PR 2, migration 306): `workout_exercises.exercise_ref`, written by the server on every save (`exerciseRefOf`), indexed `(profile_id, exercise_ref)`. Readers still compute identity from `exercise_key` and `name`; nothing reads a best out of a column. `training_pins` holds what an athlete pins (position 1–6, kind, ref, record kind), never a value. Proof: `scripts/check-exercise-refs.mjs`.

## Training is four views (Training redesign PR 3, Nov 11 2026)

- **Overview · History · Exercises · Body & tests**, behind one switcher under the heading (`TrainingViewSwitcher`, a tablist; `src/lib/training/views.ts` is the rule). The header (Start, Log Past Workout, the gear) is on every view.
- **The view lives in the URL:** `?tab=training` is the Overview, `?tab=training&view=history|exercises|body` the others; read in `TrainingTab`'s initializer, mirrored with `replaceState` (never a navigation). `?tab=activities` opens History; `?tab=vitals` the Overview. The same on `/athlete`, `/athlete/[id]` and `/u/[username]`; the owner redirects carry the query string.
- **A section sits under exactly one view.** What happened lately is the Overview; every workout and activity is History; anything about one exercise is Exercises; height, weight and tests are Body & tests. The Recent sessions card opens History.
- Pinned by `training-views.test.ts`, `e2e/training.spec.ts`, `e2e/training-mobile.spec.ts`.

## History is one list (Training redesign PR 4, Nov 11 2026)

- **One row per session, in one place.** `GET /api/profile/[profileId]/training/history` returns every completed workout and every activity, newest first, 20 a page, by a keyset cursor over both tables (`history-server.ts`; the merge and the order are `src/lib/training/history.ts`, pure). `?kind=all|workouts|activities`; the first Activities page carries the activities' twelve weeks and count.
- **The gate:** `resolveActivityAccess`, then the Training privacy `workouts` aspect (`hidden: true`, nothing else). A non-owner receives completed workouts that are shown (`profile_hidden_at IS NULL`) and decided (`share_decided_at` set), and activities that are not "Only me". Every answer is `private, no-store`.
- **The week counts a year.** `?sessions=1` returns 52 weeks of workouts as training sessions beside the activities; the Overview's week, streak and load are folded from that, never from the workouts list's cap.
- **The training posts keep their place** (Convention 50: Media and Stats never hold a training post): the tile grid sits under History as "Training posts".
- `?tab=activities` opens History filtered to Activities.
- Pinned by `training-history.test.ts`, `e2e/training-history.spec.ts`, `e2e/activities-profile.spec.ts`.

## One row and one page per exercise (Training redesign PR 5, Nov 11 2026)

- **The list:** every exercise the athlete has trained, by body area (`CatalogExercise.bodyArea`, `BODY_AREAS`; unknown names are "Other"), most recently trained first, one headline best per row (`exercise-list.ts headlineOf`: weight → reps → hold).
- **The page:** bests (every kind present), a chart by session, sessions newest first with their sets and records (`exerciseTimeline`: a record beat every EARLIER session by `prs.ts beats`; the first session is the baseline). Address `?tab=training&view=exercises&exercise=<ref>` (`views.ts parseExerciseParam`: letters, digits, underscores, ≤ 80).
- **Who sees it:** `GET /api/profile/[profileId]/training/bests` — `resolveActivityAccess`, then the `records` privacy aspect. A non-owner's bests are folded ONLY from sessions that viewer could open; with the `workouts` aspect private, the sessions, their dates and counts are withheld and the bests stand. `private, no-store`.
- **The read:** `bests-server.ts readExerciseSessions` — narrow (no clips), 1000 rows a page; one exercise filters on `exercise_ref` OR NULL and recomputes identity. `GET /api/workouts/prs` uses it.
- Training's open is two reads: `/api/vitals` and the History route's `?sessions=1`. Nothing counts from the workouts list any more.
- Pinned by `exercise-list.test.ts`, `training-views.test.ts`, `e2e/training-exercises.spec.ts`, `e2e/workout-prs.spec.ts`, `e2e/training.spec.ts`.

## One system of bests (Training redesign PR 6, Nov 11 2026)

- **A lift's best comes from one fold:** its logged sets AND its tested maxes (`bests-server.ts readBestsSources`; `exercise-list.ts sessionBests`). Bests are derived from the sets **and the tested maxes**, never stored.
- **A tested max** (`tested-max.ts`): an `athlete_vitals` row, category `strength`, source `manual` or `tested_max`, value above zero; its exercise is its key when the catalog knows it, else its label's identity. One dated entry at the start of its day — a weight for one rep, or reps. It raises the bar, is never a record, has no volume, and is not counted in "N sessions". `edge_vitals` rows are never read.
- **No second store:** nothing at Finish, Post or Done writes a best anywhere. `stats_data.prs` is the exercises' records, ranked.
- **Adding and removing:** `POST /api/vitals` with `source: 'tested_max'` (a strength row, an identity for a key, lbs | kg | reps, 0 < value ≤ 5000, a date not in the future — else 400); `DELETE /api/vitals?id=` removes the athlete's OWN entered strength row and nothing else (404 otherwise). The athlete only — not a guardian, not a visitor. The remove confirm names the number, the date and the exercise; an unsaved value closes through `useDirtyClose`.
- **Body & tests is tests and body:** no strength rows there, in the hero's latest best, or in the metric modal.
- Pinned by `tested-max.test.ts`, `exercise-list.test.ts`, `workout-prs.test.ts`, `e2e/training.spec.ts`, `e2e/training-exercises.spec.ts`.

## The pinned showcase (Training redesign PR 7, Nov 11 2026)

- **Up to six pins per athlete, in their order** (`training_pins`, migration 306; `pins.ts MAX_PINS`): `{ kind: 'exercise', ref, recordKind }` or `{ kind: 'test', ref }`. A pin stores no value.
- **The value is the viewer's:** `resolvePins` folds an exercise pin through `readBestsSources` (a non-owner's from sessions they may open) and reads a test pin from the athlete's non-strength, non-body rows. A pin with no number for this viewer is not in the answer; it still counts toward the athlete's six.
- **Who pins:** the athlete only, where the best is (`PinToggle` on an exercise's bests and a test's window). A seventh is refused, never swapped in.
- **Where they show:** the top of Training's Overview (`PinnedBests`), for every viewer the `records` privacy aspect admits; a card opens the exercise's page or the test's window. Nothing pinned renders nothing.
- **Routes:** `GET /api/profile/[profileId]/training/pins` (`private, no-store`; `mine` for the athlete alone); `PUT /api/training/pins { pins }` — the whole list for the session's own profile, 400 and nothing written unless it parses (`parsePins`).
- Pinned by `training-pins.test.ts`, `e2e/training-pins.spec.ts`.

## The timeline: Year → Month → Week → Session ("one wave", phase 2, PR 1 — Nov 15 2026)

Tom: Training stays its own tab, deepened in place — **Year → Month → Week → Session**. One rule with the sport profiles: a level has its own address, Back walks up, a number is a door.

- **Addresses:** `?tab=training&view=history` is the whole History; `&year=2026`, `&month=2026-11`, `&week=2026-11-09` (the week's Monday) are its levels — one parameter, the deepest (`parseHistoryScope`, `historyScopeSearch`). A step down or up is a **history entry** (`pushState`); the tab re-reads its address on `popstate`. The trail above the heading is the same way up, by name.
- **One narrow read:** `GET /api/profile/[profileId]/training/timeline` → every session the viewer may see as one row (`id, kind, startedAt, seconds, distanceM, title`, an activity's `type`, a rated session's `effort`). No sets, clips or routes. History's own gate and row rules (`resolveActivityAccess`, the `workouts` privacy aspect; never a hidden or undecided workout, nor an Only-me activity, to a non-owner). `private, no-store`.
- **Grouping is the viewer's calendar** (`src/lib/training/timeline.ts`, pure): weeks start Monday (`workouts/week.ts`). **Inside a month a week counts only that month's days** ("Nov 30", "Dec 1 – 6"), so weeks add up to the month and months to the year; opening either half opens the whole week.
- **What a level shows:** sessions, time, active days, distance (when there is any), load with "n of m rated" (when any is rated); then its rows. History's top keeps the list and the posted items under a "By year" block; a year, month or week shows only itself.
- A week's activity row opens the activity's page (`/activities/[id]` — an activity's session level is its own route).
- **A workout's own page (PR 2):** `&session=<workout id>` — the level under a week, inside the tab (`SessionPage`): the workout's card, open — exercises, sets, clips, the linked recording. Read-only for everyone its gate admits; the owner's Edit, Share, Save-as-routine and Delete are the card's own. Its trail is its week's way up, known once it loads; a workout the viewer may not open says "This workout is not available".
- **`GET /api/workouts/[id]` reads through the one gate** (`resolveActivityAccess`: blocks either way, a departed athlete, a guardian as the owner) instead of its own visibility + follow check, which never asked about a block. Order kept: a draft, a hidden or an unfinished workout is 404 first; then the gate's 403; then the `workouts` privacy aspect. Every GET answer is `private, no-store`.
- **Every number on the Overview is a door (PR 3):** this week's ring and numbers (and the load line) are one door to the week; the streak badge opens the 12-week window, whose rows with a session open that week; the latest personal best opens its test's window in Body & tests; each row of Recent sessions opens its session (a workout's page in the tab, an activity's own page), and "See all history" opens History — the card is no longer one button.
- **The exercise page reaches down and across (PR 4):** a session row opens the workout's own page — for a visitor too (the owner's row used to open the editor; Edit is on the session's page). A best is a door to **the session it was set in** (`bestSessionOf`: the first session to reach the number; never a tested max). On a session's page each exercise row has "History ›" to that exercise's page — a history entry, so Back returns to the session. **The clips stay on the session's page:** the bests reader never reads media (the Nov 11 narrow read, pinned in `exercise-list.test.ts`), so the exercise page shows no clips of its own — they are one tap away.
- **The two older Training reads use the one gate too (PR 5):** `GET /api/workouts?profileId=` and `GET /api/vitals?profileId=` ask `resolveActivityAccess` instead of their own visibility + follow check (which never asked about a block), and every GET answer is `private, no-store` (set once, on the way out). The route audit (`api-route-authz.test.ts`) knows `resolveActivityAccess` as a profile gate.
- Pinned by `training-timeline.test.ts`, `exercise-list.test.ts`, `e2e/training-timeline.spec.ts`, `e2e/training-exercises.spec.ts`.

### Dec 8 2026 — The gym workout redesign, Task A: the look (Tom's build spec, zero DDL)

Tom's redesign spec (`gym-workout-redesign-spec.md`, five tasks A–E; Task A is the look only). The gym workout's screens and its post card wear the mechanical dialect in the redesign's own dark colours: the root of each screen carries `ea-mech ea-gym` (`ui-conventions.md`, "The gym workout's scope"). Behaviour is unchanged unless a line below says so. Not redesigned yet: the exercise picker, the workout menu, the Discard confirm, the reopen prompt, the resume pill, Training's history.

- **A1, the start screen** (`WorkoutStartScreen.tsx`). A round Back key; "Title" over a 52 px well; "Start from" with the Empty workout tile (the selected style and a lamp); "Saved routines" as a two-column grid of tiles (the name only until Task B). "Time this workout" is a panel: the stopwatch, the label, an (i) and the gold switch (`GoldSwitch`, `data-workout-start-timed` on the switch itself); the clock sentence and "What will be recorded" are behind the (i). **Start is a slide** (`SlideToConfirm tone="gym"`, "Slide to start", the play icon on the key; `data-workout-start` is on the key): a tap on the key starts nothing, the slide to the end or Enter / Space on the key does. `disabled={!hydrated}`, `busy={starting}`; the one POST is unchanged. E2E drives it with `slideConfirm` / `slideDrag` (`e2e/helpers/workouts.ts`). Pinned by `workout-start.test.ts`, `e2e/workout-start.spec.ts`.
- **A2, the live workout** (`WorkoutEditorScreen.tsx`, `ExerciseCard.tsx`, `LiveClock.tsx`, `WorkoutControls.tsx`). The scope is on the editor's own wrapper; the exercise picker and the Discard confirm are outside it (not redesigned). The log-a-past-workout and review modes share the editor and take the look with it.
  - **Top block:** the title as a 44 px panel input and a round menu key; under them ONE row at every width: a 60 px **clock well** (`data-workout-timer`: the clock in mono 700 at 26 px, the workout's total rest under it as a small label, still `data-workout-rest-total`; Pause inside the well on the right) and **Finish** (60 px, the flag). The layout fix: the rest total is inside the well, so Finish no longer drops to a second row at 375 px.
  - **Exercise card:** a 16 px-radius panel; the name at 17 px 600; a mono count of ticked sets ("2 / 3", `data-exercise-done-count`, beside the name, never inside `data-exercise-name`); the notes key; the menu key. **Set row:** the number in mono; 44 px wells with the unit in the bottom-right corner ("reps"; the weight's unit is that corner label AND the lbs ↔ kg key, the full height of the well; one "min:sec" well for a hold); a round camera key; the **tick lamp** (a key with a muted check; done = solid green, a dark check, a glow; `data-set-done`); a small muted delete. Under a ticked set that recorded a rest: a right-aligned "Rest 1:32" (`data-set-rest`; the live screen only, never a post). "+ Set" (accessible name "Add set"; it still copies the last set), a dashed "+ Exercise" (accessible name "Add Exercise"), then Superset and Circuit as two keys.
  - **Bottom bar** (`.ea-gym-bar`): the **Rest key** (a 56 px pill, `.ea-gym-rest`) fills from the left toward the target (`restFillPct`; full with the target Off and from the target on). The phase colours are the phase attribute's in `globals.css` (purple running, amber from 5 s before, red at the target; the flash from 5 s past it is the one `animate-pulse`), dark text on amber and red. The **target chip** is a 64 x 56 well: the time in mono, a tiny "target" drawn from `data-chip-label` (the chip's text stays the time alone); "Off" when there is no target. The **Stopwatch key** is a 56 px pill, accent while it runs.
  - **A large screen (from 1024 px):** two columns (`data-workout-editor-layout="side"`). Left: the title row, the cards, the add buttons. Right, 300 px and sticky: ONE panel with the clock well, the Rest key and the target chip, the Stopwatch key and Finish, in place of the pinned bar (`WorkoutControls layout="side"`, `data-workout-controls-layout`); the rest target and stopwatch panels open inside it, and `--ea-workout-bar-h` is 0. There is one `WorkoutControls` in the tree at every width (`useIsDesktop` picks the layout), so no hook is duplicated and the keys keep their state across a resize.
  - Pinned by `workout-rest.test.ts`, `e2e/workout-rest-stopwatch.spec.ts` (the phase colours by computed colour, the fill, the desktop panel beside the content), `workout-screen-on`, `workout-timer`, `workout-groups`, `workout-rounds-swipe`.
- **A3, the rest target, and A4, the stopwatch** (`WorkoutControls.tsx`). Both panels are **sheets**: on a phone, while one is open, the bar takes the sheet's look (`.ea-gym-sheet`: 22 px top corners, a top line) and the page behind is dimmed (`data-workout-sheet-dim`; a tap on it closes the sheet and sets nothing; the Close key is the keyboard and screen-reader way). On a large screen they open inside the right-hand panel, with no dim. They are still always mounted, inert while closed, and animate `max-height`; the sheet's body scrolls on a short screen. Every `data-workout-rest-*` and `data-workout-stopwatch-*` hook and value is kept.
  - **Rest target:** the heading with the info icon (the phases, and that the target is kept on this phone) and a round Close key; two **drums** (`.ea-gym-drum` dresses the golf `NumberWheel`, which is not changed: the wheel in a well, the selected band, the label over it, round − and + keys under it); "Presets" as mono keys (the current target carries the selected style), each with its small remove key; a dashed **"+ Save"** (was "Save as preset": the drums' time becomes a preset and the target); **Off** and the primary **"Set target"** (was "Use for this workout": the target is kept on the device for later workouts too, so the old label promised less than it did).
  - **Stopwatch:** a heading and a Close key (new: the Stopwatch key in the bar still toggles the panel); the **dial** (208 px: 60 ticks, 12 heavier; an arc with a marker at its end, the seconds of the minute counting up, the share of the target counting down; the time at 46 px mono, the lead-in's 3 · 2 · 1 in the accent; "Count up" / "Count down" under it); Reset, a 72 px Start / Stop key, and a round **3·2·1** key (a gold ring and gold text when on, and the word "on" / "off", never the colour alone); the mode as a segmented control (`.ea-gym-seg`); "from m:ss" opens the drums in the dial's place; the set chooser and "Save to set".
  - Pinned by `e2e/workout-rest-stopwatch.spec.ts` (the labels, the dim closes the sheet, the wheels, presets, one panel at a time).
- **A5, the finish summary** (`FinishFlow.tsx` `FinishSummary`). A green lamp and "Workout complete", then the title at 26 px (the "Nice work" line is gone; new records are one gold line). Three readouts, each a 92 px well: Duration, Sets (the label carries the exercise count), Volume; an untimed workout still shows two and never "Not timed". Active / Rest / Avg rest are ONE panel row marked with a lock and "Only you" (personal; never on a post). "Top set" in the small gold label. Volume by exercise, Rounds and New PRs keep their content and hooks. Effort is the workout's own **`EffortBars`** (`ui/EffortBars.tsx`, rules in `src/lib/workouts/effort.ts`): ten bars that rise from 1 to 10, lit up to the chosen value (1–4 green, 5–7 amber, 8–10 red), the value and its name at the right of the heading ("7 · Hard": 1–2 Very easy, 3–4 Easy, 5–6 Moderate, 7–8 Hard, 9 Very hard, 10 Max). It is the same answer on the same hooks as the shared `EffortChips` (a radiogroup, `data-effort`, `data-finish-effort`; the chosen bar again clears it), which the activities keep unchanged. Save as routine behaves as before, in a panel. Pinned at the bottom: a square pencil key named "Edit workout" and the primary Continue.
- **A6, preview and post** (`FinishFlow.tsx` `PreviewStep`). The header: a Back key (the summary), the title, the info icon (where it stands, who will see it: the account's audience line), then Edit and Delete as round icon keys (Delete in the red text colour; `data-finish-edit`, `data-finish-delete`). The caption is a 56 px well beside a small panel with the workout's **gold switch** (`GoldSwitch`; the accessible name is "Post to feed", the words under it "To feed" / "Only you"; the same `data-feed-toggle` and per-kind memory as the shared `FeedToggle`, which is not restyled). Off: the caption and the card dim to 45 % and are inert, and the pinned slide reads **"Slide to save"**; on, **"Slide to post"** (`SlideToConfirm` tone "gym", `data-share-done` "post" / "done" on its key; a pointer's click on the key does nothing, the drag or Enter / Space confirms). The clips list keeps its rules.
- **The feed card** (`WorkoutPostCard.tsx`; the feed, the preview and the calendar's preview draw this one card). The workout's panel: the name at 22 px with "Top set" under it; the PR ribbon in gold; ONE well with Volume, Sets (with the exercise count) and Duration (two readouts when untimed; personal bests take Duration's slot in Task C); the groups' line. **"Sets"** (was "Details"; `data-post-sets-toggle`, `aria-expanded`) is closed by default; open, it fetches the session once and lists ONE line per exercise or group (`data-post-set-line`): the name and a compact summary from `exerciseSummaryLine` ("3 × 5 · 105" when every set is the same, "3 sets · top 3 × 115" when they differ, "2 × 0:45" for holds; kg is written, lbs is not; rest never). A line opens that exercise's per-set card under it (`WorkoutDetailItems` with `lines`: the same card, clips, rounds and in-app viewer as before). Training's history card passes no `lines` and is unchanged.
  - Pinned by `workout-redesign-a5.test.ts`, `workout-collage.test.ts`, `feed-toggle-ui.test.ts`, `e2e/workout-drafts.spec.ts` (a tap on the slide posts nothing, the drag posts; off saves), `e2e/workout-post-media.spec.ts` and `e2e/workout-rounds-swipe.spec.ts` (the lines).

### Dec 9 2026 — The gym workout redesign, Task B: routines with weights and the routine preview (migration 335)

The first task of the redesign that changes behaviour. It reverses two of 079's rules on purpose: a routine now keeps set VALUES, and a workout remembers the routine it was started from. A start is still copy-on-start (the workout's rows are its own).

- **What a routine stores** (`src/lib/workouts/routines.ts`). `weights_mode` on the routine (`weights` | `empty`; every routine made before 335 reads `empty`) and `sets` on each routine exercise: one `{ reps, weight, weightUnit, durationSeconds }` per planned set, exactly `target_sets` long, or `[]` for a routine with no planned sets (the pre-335 shape, which an old routine keeps byte for byte). "With weights" keeps each set's reps and its weight or hold time; "Empty" keeps reps only, and the SERVER blanks the weight of an empty routine whatever is sent (`validateRoutinePayload` → `stripRoutineWeights`). Distance, rest, media and the tick are never part of a routine. One row builder (`routineExerciseRow`) serves POST, PATCH and PATCH's retry.
- **B1, saving** (`FinishFlow.tsx`, `data-finish-routine`). The name in a well behind the bookmark; a radio pair "With weights" (the default) / "Empty", each a 64 px tile with a sample set; **"Save as new"** (POST) and, only when the workout was started from a routine that still exists, a gold **"Update routine"** (PATCH that routine with this workout's sets and the chosen mode; its name is kept). A 404 on update drops the button and says to save as new. Training's history card saves with weights (one answer, no choice).
- **The link.** `POST /api/workouts { mode: 'live', routineId, startWith? }` stores `workout_sessions.routine_id` (the owner's own routine only — an event's routine never links, and an event's plan carries no weights: a guest never starts on the organizer's). `routine_id` is NULL on every workout made before 335 (Tom: start fresh, nothing guessed) and after the routine is deleted.
- **B2, the start screen.** A saved routine is a 108 px tile and a LINK (`/app/workout/routine/[id]`): the exercise count, a "Weights" (gold) or "Empty" (muted) tag, the name at 16 px 600, "Last Dec 5" or "Not done yet" (`GET /api/workout-routines` adds `lastDoneAt` and `sessionCount` from one read of the linked sessions). "Empty workout" is what the start screen's own slide starts. The clock choice is remembered as it is flipped, because a routine's preview starts with it too.
- **B3, the routine preview** (`RoutinePreviewScreen.tsx`, rules in `routine-preview.ts`, ONE read: `GET /api/workout-routines/[id]/preview` → the routine, its last six finished workouts newest first, the count; another account's routine is a 404). The header: Back (`backOr` to the start screen), the name, "Weights · 8 sessions", the edit key (the existing `RoutineEditorModal`, which keeps the routine's mode and sets). The volume well: the selected session's volume and day, the change against the one before ("▲ 495 vs previous" in green, "▼ 120 vs previous" muted, "Same as previous", "First session"), and up to six bars, oldest first, that select a session (the latest by default). The exercise list: Start (what the wells will hold for the chosen "Start with"), Last (the last session's top value; green with an arrow when it beat the saved one), a "NEW" tag on an exercise the last session added; a row opens in place, one at a time, with the last sets as chips and the six-session line ("Top lbs" / "Top kg", "Top reps" for bodyweight, "Best sec" for holds). Two columns from 1024 px.
- **"Start with"** (pinned, above "Slide to start"). A routine saved with weights: Saved (default), Last, Empty. Saved empty: Empty (default), Last. `saved` = the planned sets as stored; `empty` = reps only; `last` = each exercise's sets from the routine's previous workout (`lastFill`; an exercise that workout skipped keeps its saved sets). **It fills one workout and never changes the routine.** The slide's start replaces the preview in history.
- **B4, "Update routine"** (the gold-ringed bar; shown only when the last session differs from the routine — `routineDiff`). It says what differs ("2 weights up · 1 new exercise"), and the button writes `applyLastToRoutine`: a "With weights" routine takes the last session's sets (a group member keeps its rounds) and both kinds gain the new exercises at the end (reps only for an "Empty" routine). Then: a green lamp, "Routine updated", and **Undo**, which writes back the routine the screen kept. It is the one write on the screen before Start.
  - Pinned by `workout-routines.test.ts` (the 335 block), `workout-routine-preview.test.ts`, `workout-start.test.ts`, `e2e/workout-routine-weights.spec.ts` and `e2e/workout-routine-preview.spec.ts`.
