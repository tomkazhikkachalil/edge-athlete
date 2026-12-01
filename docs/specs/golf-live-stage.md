# The live stage: the page of a casual golf round in progress (Dec 1 2026; zero DDL)

Tom's spec (Dec 1 2026, `live-round-stage-spec.md`): the page a person lands on when they open a round in progress is built like a broadcast. The hole being played fills the top (the stage), the scores and the cheers float over it, a hole strip sits under it, then three tabs (Feed, Scorecard, Course); someone who is scoring has Continue scoring pinned at the foot. #1668 (rules, cheer history), #1670 (the stage), #1671 (names in the Feed, the watching count, a large screen's menu and keys).

The scoring card, the map view and a finished round's own pages did not change (`golf-live-round.md`).

## Which rounds

- **A casual round** (no event behind it): `stageRound` in `src/app/(app)/live/[groupPostId]/page.tsx` renders `LiveStage` where the card stack was.
- **A round that belongs to an event keeps the page it had**, untouched: the group switcher, the group score card, Submit / Confirm my card, the recorder (Tom, Dec 1). Every string `live-map-surface.test.ts` pins is still in `page.tsx`.
- The page stays the host: the data and its live updates (`useSharedRound`), the map panel, `ScoreEntryModal`, `SharedRoundFullCard`. The stage draws, and holds only what is its own (who is followed, which tab, the options, the lightbox).

## The rules (pure, pinned by `live-stage.test.ts`)

- **One player is followed** (`live-stage.ts`): the round's owner at first, whoever is looking; a tap on the scoreboard follows another. The stage, the strip and the Scorecard tab show that player.
- **A player's current hole** is the first hole of the round they have no score on (a skipped hole counts). A full card has none: the stage stays on the round's last hole and nothing pulses.
- **The stage draws what the map data holds** (`hole-stage-svg.ts`, `StageHole`): the line of play, the green's outline when there is one, a tee mark and a flag on the green's centre, turned so the tee is at the bottom, inside insets that keep it clear of the overlays. The data (`golf_courses.hole_geometry`, OpenStreetMap) has no fairway, rough, bunker, water or tee-box shape, no pin and no shot or ball, so none is drawn (Tom, Dec 1). No data for the hole, an indoor round, or a club whose nines are not picked yet: the gradient and the hole number. **Wherever a line is drawn, "© OpenStreetMap contributors" shows** (the data's licence).
- **The Feed** (`live-feed.ts`) is built from what the page already holds: each hole score's `created_at` (the time it was FIRST saved; an edit keeps its place and shows the new score), the round's media rows, the round's `created_at` ("Round started", always last), and the cheer history. Cheers in a row from one sender with one emoji are one row with a count.
- **The watching count** (`watchers.ts`, `useRoundWatchers`): Realtime presence on `round-watch:{id}`, one key per BROWSER (a random id in localStorage, never the account id), so two tabs are one watcher and a signed-out visitor to a public round counts. A page hidden 30 s leaves. No count while the channel is not connected. It is what browsers report: a courtesy, never a gate.

## Where each function lives (the spec's A3)

| Function | Place |
| --- | --- |
| Back, the LIVE badge | The stage's top row (`data-live-back`, `RoundBadge`) |
| Map | The Map key: the existing map view, with its own top bar; "Scorecard" there is still one tap back to scoring |
| Course name, date, round type, holes, par; the tee list; the official scorecard, the lookup, the website | The Course tab (`CourseInfoCard variant="mech"` for the keys) |
| Player names and scores | The scoreboard, and the Scorecard tab |
| View full scorecard | The Scorecard tab; and, for what has no tab (every player side by side, the round's media and videos, fixing a score), the line "All players and media" under it, for everyone |
| Finish, Manage, Delete | The three dot key (`RoundOptions`): the owner's, each with the round card's own confirmation and words |
| Cheers | The rail |
| Continue scoring | The foot. The scoring card still opens by itself once for someone who is scoring |

Not in the spec's table, kept: a playing partner's row "Full scorecard" behind the options key; "Updates paused" (a pill in the top row); the match-play and Stableford line (the Scorecard tab's header); "Your card is complete" and "This round is final / View the post" (the head of the Feed and of the Scorecard tab).

## Modes

- **Owner**: options (Finish once a hole is scored, Manage, Delete) and Continue scoring.
- **Playing partner**: scores their OWN card (Continue scoring); the options key holds the full scorecard only. A partner's write to another player's card is refused by the server, as before.
- **Spectator, declined, signed-out**: neither. A signed-out tap on a cheer goes to log in, with the way back.
- **The round finishes while it is watched**: FINAL, no pulse, no foot, no options; the rail stays and takes no cheer.

## Cheers (the Play program's rules, with one reversal)

- Unchanged: the six reactions in their order; every tap is one cheer (a person may send the same one again); a player may cheer their own round; 60 a minute; sending needs an account; a round that is not live takes none.
- **Reversed (Tom, Dec 1): a casual round's Feed says who cheered.** `GET /api/live/cheers?history=1` adds the newest 100 cheers, each with `by: {id, name}` where `cheerIsNamed` allows: a casual golf round, a cheer sent since `CHEER_NAMES_SINCE`. The name is the app's masked one (`publicDisplayName`: "First L." for a supervised, private or stub account). A cheer sent while cheers were anonymous is never named and reads "N people cheered". A stat event's round stays anonymous. The default read and its cache are unchanged; the history carries no viewer field, so "You" and the lit key are worked out on the page.

## How things arrive on an open page

| What | How | When |
| --- | --- | --- |
| A score, the round's status, a new player | Realtime, one coalesced refetch | 1.5 to 3 s (a poll every 60 s behind it) |
| A photo or video | The same poll | Within a minute |
| A cheer | The cheers poll (a public round's copy is shared for 10 s) | 10 to 20 s; one's own at once |
| Who is watching | Presence | A second or two; a closed browser leaves when its connection is seen gone |

## Look and layout

- **The stage is a picture**: dark in both themes, as the satellite map is, with its own glass and white text. The strip, the tabs and the foot follow the theme (the standing decision on a spec's "dark theme only").
- **Everything laid over the picture is sized in px, never rem**, so enlarged text cannot push one overlay onto another.
- The stage's height is the spec's 396 px on a tall phone and `clamp(260px, 47dvh, 396px)` below; on a short screen the rail is two columns of three and the scoreboard shows two rows.
- Targets are 44 px (the spec's 40 and 36 are the shapes inside them).
- From 900 px, and on a phone held sideways: the stage and its strip on the left 60 %, the tabs on the right; the options are a small menu under their key; the arrows move the followed player and 1 to 6 send the cheers. The app's top bar is hidden under 900 px while the stage is in front.
- Tokens (light and dark): `--mech-stage-top`, `--mech-stage-bottom`, `--mech-map-mint`, `--mech-strip-cell`, `--mech-sheet`. Classes `.live-stage-*`.

## Not as the spec words it

- The stage's fairway, rough, bunkers, water, pin, ball and shot line (no data).
- On a large screen the strip sits under the stage, not laid over its foot.
- ×N and the lit key look back 100 cheers; the counts on the keys are exact.
- "Round started" is the time the round was created (no start time is stored).

**Pinned by:** `live-stage.test.ts`, `golf-live-stage-surface.test.ts`, `cheers-feed-shape.test.ts`, `cheers.test.ts`; e2e `live-stage.spec.ts` (the owner on a large screen and a phone; a partner, a spectator, a signed-out visitor, a cheer and its name, the watching count, a score arriving, the round finishing while watched), `live-stage-fit.spec.ts` (the size ladder on each tab, on a mapped course), `play-cheers.spec.ts`; the helper `e2e/helpers/live-stage.ts`.
