# Media: capture, upload, video

> Moved verbatim from CLAUDE.md "Key Conventions" on Oct 13 2026. Convention numbers are kept because code comments and docs cite them. Read the devlog entries each convention names (`docs/devlog.md`) before changing the code it describes.

## Convention 8 — Media capture attaches first (Capture v2, Sep 2026)

**Media capture attaches first (Capture v2, Sep 2026)** — in the composer a
camera capture becomes a tile immediately; the editor is the tile's pencil,
never a gate. Nothing heavy (decode, thumbnails, container parse, re-mux)
may run between the camera's hand-back and the tile. Video metadata is
scrubbed **server-side** in `/api/upload/post-media`; the client JPEG strip
keeps the Orientation tag. See `src/lib/media/capture-attach.ts` and DEVLOG
Sep 3 2026 round 11 before touching the capture path.
**Uploads go DIRECT to storage (Oct 4 2026):** `uploadPostMedia` is
intent → a signed PUT from the device to Supabase Storage → complete
(`src/lib/media/upload-rules.ts`); a Vercel function refuses a body over
4.5 MB on every plan, so NO route may ever take a media file as its body.
`MAX_UPLOAD_BYTES` is the one cap and tracks the Supabase project limit.
**The profile photos too (Nov 2 2026, SCALE_AUDIT hole #9):** the render and
the kept original each go `stageUpload` (intent → PUT) and ONE JSON
`POST /api/profile/photo` finalizes both to the slot's managed paths
(`avatars/…`, `covers/<id>/…`, `profile-sources/…` — the cleanup rules in
`photo-paths.ts` keep applying) and writes the row through `storeProfilePhoto`;
the old FormData routes' POSTs stay one release as a fallback and then go.

## Convention 43 — A video is a poster first, media never looks broken, and the iPhone's clip is converted by a worker (Video posters + never-broken media program, Oct 13 2026, #1167–#1176, migs 261 · 262 — `docs/MEDIA.md` is the reference)

**A video is a poster first, media never looks broken, and the iPhone's clip
is converted by a worker (Video posters + never-broken media program, Oct 13
2026, #1167–#1176, migs 261 · 262 — `docs/MEDIA.md` is the reference)** —
Tom: videos showed as "a black rectangle with a play button"; "media should
never appear broken at any stage"; an iPhone's HEVC clip must play on
Android and desktop. His decisions: the transcode runs SERVER-SIDE on a
Vercel function (ffmpeg), the blur placeholder is a STORED ThumbHash. The
invariants: **ONE video renderer** `src/components/media/VideoFrame.tsx`
(the poster first — nothing fetched before a tap; a local `blob:` previews
itself; no poster = the branded placeholder, never a `<video>` the browser
may not decode; `playable` mounts the element on the tap; states `pending |
failed | processing`; the codec rule through `playback.ts canPlayCodec` —
a processing clip THIS device decodes plays now, a ready clip it cannot is
"This video can't play on this device"; `data-video-frame` the hook; the
raw `<video>` allowlist is `video-frame.test.ts`). **ONE upload queue**
`src/lib/media/upload-queue.ts` (a pure reducer with a generation per item;
two chains — uploads strictly one at a time, device work (resize, poster,
blur) on its own; `network | offline` failures retry on reconnect,
`refused | too-large` stay tap-only; the ArrayBuffer stash; `settle()`
waits for the device chain too, so a blur enqueued from `onStored` is in
the post) — the composer uploads FROM ATTACH (`settle()` at Post; a failed
Post loses nothing), Edit post, the workouts (`useSetMediaUploads` is an
adapter; `SetMedia {url, type, thumbnailUrl?, blurHash?}` — the sweep
collector reads `thumbnailUrl` or every workout poster is deleted), the
activity page and the recorder ride it. **The poster rule** `poster-plan.ts
posterTimeFor` (1 s; a short clip's midpoint); the editor's Cover tool takes
a FRAME or a library PHOTO (`VideoRecipe.poster {kind:'photo'}`, a session
File — never in a recipe that persists; the photo wins over the frame).
**The blur** `blur.ts` (ThumbHash, `blur_hash` 8..64; `BlurBox` paints the
average colour then the picture; computed on the device after the tile,
never on the attach path; `isBlurHash` at every writer). **The worker**
(261: `codec`, `processing_at`, `blur_hash`, `transcode_source_url` on
`post_media` + `activity_media`; `media_jobs` posture A with ONE open job
per target — a PARTIAL unique index, so the enqueue reads the open set
first, never `on_conflict`; `media_jobs_claim` FOR UPDATE SKIP LOCKED):
`media-jobs.ts` the pure rules (the planner — one job per row, the heaviest
kind; the ffmpeg rungs with `format=yuv420p`; the 2 / 10 min ladder then
failed; the time guard + SIGKILL deadline), `process-server.ts` the runner
with injectable deps (reuse by `source_path`; ONE row update guarded on the
job's `media_url`; parks write nothing; the third failure clears
`processing_at` — the original plays where it was and is NEVER deleted:
`transcode_source_url` is in `URL_SOURCE_COLUMNS` and the deletion scan;
never `source_url` — the deferred-original PATCH owns that). The doors:
`POST /api/cron/media-jobs` (answers 202 at once, works through
`waitUntil`; pg_cron `media-jobs` every minute on production — 262, the
`urgent-emails` detector, staging schedules nothing), `GET|POST
/api/admin/media-jobs` (dry run by default), the dashboard **Media jobs**
panel (the backfill's door). `ffmpeg-static@5.3.0` is external and traced
into the two routes ONLY. **`processing` end to end:** `complete` answers
the codec the server READ; the post stores `codec` + `processing_at` ONLY
for hevc while the worker is on (`MEDIA_JOBS=0` is the kill switch); every
media writer enqueues (the post insert, the activity media insert, the
three mirrors — best-effort); every reader emits `codec` + `processing`,
never the timestamp; the card polls a FRESH post for ≤ 3 min
(`useProcessingRefresh`). Daily hygiene clears a day-old `processing_at`
with no open job. e2e: `video-poster`, `composer-upload`,
`activity-photos`, `workout-capture`, `media-processing` (`@mobile`),
`admin-media-jobs` (desktop, `E2E_ADMIN_EMAIL`; the fixture
`e2e/fixtures/clip-h264.mp4` is made by ffmpeg-static). Read DEVLOG Oct 13
2026 PR 1–9 first.

**Amended Nov 5 2026 (the Videos program, Phase 2 — resumable clips, the cancel, the one cap, the quality targets).** A clip longer than one chunk (6 MB, Supabase's fixed chunk) travels RESUMABLE — tus against `/storage/v1/upload/resumable/sign` with the intent's signed token as `x-signature`, the same host as the PUT (zero CSP change): `src/lib/media/tus.ts` (zero imports: the transport rule, the metadata header, the chunk walk, the offset, the resume entry), `tus-upload.ts` (one PATCH per chunk by XHR for progress; a 409 re-syncs by HEAD), `resume-store.ts` (the upload URL + the minted key + its token under `ea-upload-resume:<session>:<localId>` for 23 h — a retry or a reload continues from the last acknowledged chunk, no second intent; fail-open). A file of one chunk or less keeps the PUT. **The cancel:** the queue holds one AbortController per upload in flight; forget, replace and destroy abort it (a tile's X). **The one cap:** `MAX_UPLOAD_BYTES` (upload-rules.ts) is the only spelling — the client, every route, the contest media door and the composer's line read it; `upload-rules.test` pins it equal to the bucket's `file_size_limit` (250's result row) and sweeps `src/` for any other literal. **The quality targets** (`TRANSCODE_TARGETS` in media-jobs.ts — H.264 High 4.0, yuv420p, ≤ 30 fps, AAC 128k stereo, ≤ 180 s; the full rung veryfast/crf 23/≤ 720p, the cheap rung ultrafast/crf 23/≤ 540p) are what `ffmpegArgsFor` is built from and the ceiling a bigger cap would convert to — raising the cap is targets → budget → bucket → constant, in that order (`docs/MEDIA.md` "Quality targets and the cap"). Pinned by `tus.test`, `resume-store.test`, the `upload-queue.test` cancel block, `media-jobs.test` quality block; `e2e/upload-resumable.spec.ts` (the protocol from the page; the real client path through the diag page's "Resumable upload check").

## No media wait without an end, and a caught failure is reported (Nov 28 2026, zero DDL)

- **Deadlines.** `loadedmetadata`, `durationchange` and `seeked` are not promised on a phone. Every wait on one ends: `MEDIA_EVENT_DEADLINE_MS` (12 s) in `poster.ts` and `probe.ts`, 8 s per event in the editor's thumbnail strip. A caller's own race (`POSTER_GRAB_DEADLINE_MS`, `POSTER_RETRY_DEADLINE_MS`) is shorter and decides first.
- **Release.** A `<video>` made for a grab is released whatever happens (`releaseVideo`).
- **First frame.** A local blob preview in `VideoFrame` loads with `#t=0.001`.
- **Say it.** A video edit the device could not render is "Edit not applied", never silent.
- **Report it.** `reportMediaFailure` (`media/report-failure.ts`): step, failure kind, file type and size; never the name or the bytes; offline is skipped. The upload queue's `onFailure` and the golf card's attach call it.
- **Golf card.** A video uploads without the editor; a photo opens it (`golf-live-round.md`).

## Photo → editor speed (Oct 15 2026, zero DDL)

Tom: *"improve the speed from when a photo is taken to when it's uploaded for edit, same rule for when the user selects a photo, there seems to be a delay."* The trace (every awaited step from the pick or the shutter to the editor's stage) and what changed:

- **The editor's code loads before the pick.** `warmEditorChunk()` (`src/components/media-editor/index.tsx`, the one export; it was a private copy in `ExerciseCard`) runs when the composer opens and when a profile-photo uploader mounts (its door, onboarding's photo step), so a pick no longer waits for the chunk behind "Opening editor…".
- **The stage never paints a frame empty.** `useEditorSession` mints the object URLs in a LAYOUT effect: the same commit, before the first paint. It stays effect-owned (the StrictMode rule in the file). The free-crop stage's `<img>` decodes with `decoding="async"`.
- **The upload queue steps aside.** `UploadQueue.holdDevice()` holds the DEVICE chain (the post-time resize, a blur grab) while the composer's editor is open — a task not yet started waits, one running finishes; holds nest; `destroy()` frees any waiter. An edit replaces the resized bytes anyway.
- **The profile original is prepared while the person edits.** The ≤2048 px kept original (`prepareProfileSource`) starts 1.5 s after the pick and Done awaits the work under way; it used to start only after Done. Cancel drops a start not yet made.
- **The measure:** `e2e/photo-open-timing.spec.ts` (@mobile) — a 4032 × 3024 JPEG, a fresh context, Chromium at 4× CPU on a phone connection (150 ms RTT, ~1.6 Mbps), a 1.5 s picker moment, the clock from the file arriving to the stage showing the picture. It records the numbers as annotations and fails only past 15 s.
- **What is left is the decode itself:** the same flow with a 400 px image is ~350 ms; a 12 MP photo adds ~600 ms at 4× CPU, the browser decoding the full-resolution original for the crop stage. A ≤2048 preview proxy would cut it, but crop coordinates live in the source's pixel space and iOS 15 has no decode-time downscale — a decision, not done here.
- **A HEIC shows on the stage everywhere** (PR 3, Oct 15 2026). Chromium cannot paint a HEIC `<img>`, so on Android Chrome the crop stage stayed black until Done (the WebAssembly decoder ran only at export). `useEditorSession` now converts a HEIF candidate to a JPEG for the session ONLY when the native decode fails, swapping the asset's file under the same id; the stage says "Preparing photo…" (`data-editor-preparing`) meanwhile. Safari, which decodes HEIC itself, pays one probe decode and nothing else. `heic-photo.spec` waits for the stage to show the picture — it timed out at 60 s on android before the fix.
- **A selfie saves the way it was seen** (Tom, Oct 15 2026). The in-app camera's front-camera preview was mirrored by CSS but the still was not; the still is now drawn mirrored too (the iPhone camera's default). A clip is recorded as the stream gives it. The camera asks for 1080p (the old "up to 4K" comment was wrong).

## The photo editor's tools (Nov 6 2026, zero DDL)

Tom: *"The first few selections make sense and towards the end it gets complicated … simplify the last few options … don't lose functionality."* The editor is `src/components/media-editor/` (`MediaEditorModal` the shell; `docs/devlog.md` Aug 25 2026 "Photo engine" entries are the engine's record). The rules this pass set:

- **Six image tools, simple → advanced, all on screen at 375 px:** Crop · Adjust · Filters · Text · Retouch · Masks — `IMAGE_TOOLS` in the modal, each an icon over a label, equal widths, nothing scrolls (the seven text pills used to hide the last tools behind a sideways scroll). The accessible name of a tab is its label. One tool (`config.tools: ['crop']`) still means no tab row. `src/lib/__tests__/editor-tools.test.ts` pins the list and its order.
- **Perspective is not a tab; it lives in Crop's geometry row** (`GeometryRow.tsx`): one slider with a chooser Straighten · Vertical · Horizontal, the way iOS Photos keeps its keystone dials in the crop tool. Straighten shows the crop stage (the box refits as the picture tilts — unchanged); Vertical / Horizontal show the ENGINE preview, because the warp applies to the framed picture (the Aug 25 "warp after crop" call stands, with its honest black edges and the "crop afterwards" caption) and a **Reset** chip when the warp is non-neutral (`reset.perspective`). The recipe field, the history labels ("Perspective") and the export are untouched. `'perspective'` in a surface's `tools` list is what offers the two axes; every surface today offers them. Leaving Crop, or switching photos, returns the row to Straighten.
- **What stayed where it was:** Adjust (Light · Color · Detail · Mix · Curves, the wand, Reset per group), Filters and My presets, the export sheet, undo / redo / history, the look tools, the hold-to-compare eye, and the video tools (Clips · Crop · Cover — icons now, same names).
- **e2e:** `media-editor` (desktop) drives Crop → Vertical → the luma drop on the preview canvas → Reset → Straighten brings the crop stage back; `profile-photos` (@mobile) proves the six tools and both axes are offered to a profile photo; `crop-freeform` pins the `Straighten angle` slider the row keeps.
- **The three advanced panels in plain words (PR B, Nov 6 2026):** one layout rule for Masks, Retouch and Text — the item chips scroll in their own strip with **Remove OUTSIDE it** (always on screen), the add buttons on their own row (a "Up to N" line at the cap), then the selected item's controls under a one-line hint. A mask is a **Circle** (recipe `radial`), a **Gradient** (`linear`), **Paint** (`brush`) or the **Subject** (`data`, the cost-gated AI runner); Feather reads **Soft edge**, Invert reads **Outside**, the stage outlines are "Circle mask 1" / "Gradient mask 1" / "Paint mask 1"; the effect sliders (Exposure · Saturation · Warmth · Blur) sit under an "Effect" label. Retouch: "Tap a spot on the photo to hide it. Drag the dashed circle to choose what covers it." Text: "+ Text" focuses the field with its words selected; the field can be emptied while typing (a local draft — the overlay never holds an empty string, the schema's floor); "Pill" reads **Backdrop**; the custom-emoji box is labelled. History keys and the recipe are unchanged everywhere. `src/lib/__tests__/editor-panels.test.ts` pins the rule.
