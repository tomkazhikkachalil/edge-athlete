# Training tab redesign: build spec

Dec 14, 2026 · @Tom

## Goal

Rebuild the Training tab on the athlete page as four views (Overview, Progress, Calendar, Routines) that show progress as pictures first and detail on tap. They replace the five current views (Overview, History, Exercises, Muscles, Body & tests). Workout recording does not change.

The design is the source of truth for layout and words: [Training tab redesign canvas](https://claude.ai/artifact/J3ka6XqGhoc4tztd43TcdQ). It holds 16 screens. Each screen section below names its artboard.

Why: the recorder now captures routines, set types, reps left, rest, effort, muscles and clips, and the current tab shows almost none of it. The current tab also reads as wordy and busy.

Four principles decide any case this spec does not cover:

1. Picture before words. A number, bar, chart or body figure comes first. Sentences are the exception.
2. Three levels. Glance (Overview), trend (Progress), detail (Workout page). Nothing skips a level.
3. One drill path. Body area, then muscle, then lift, then workout.
4. Owner data never leaks. What a visitor may not see is left out on the server, not hidden in the page.

## Scope and ground rules

**In scope:** the Training tab on `/athlete` (owner) and `/athlete/[id]` (visitor), the routine list and builder inside it, goals, the records grid, the body view, and the visitor, empty, dark and large screen versions.

**Out of scope:** the live workout recorder, the post card and feed, golf and every other sport adapter, a trend view for activities (yoga, HIIT, runs), and a guardian setting for weight suggestions.

Ground rules for the build:

1. **Audit first.** Task 0 produces a written plan and no code. Wait for approval before Task A.
2. **Reuse before rebuild.** The Muscles view (PR #1733), the exercise page, the history list, the routine preview and the body metrics window already compute most of these numbers. Move and restyle them. Do not write a second calculation for a number that exists.
3. **Stored workout data does not change.** New storage is allowed only for goals, the routine favourite flag, progress photos and one display preference. List every migration in the Task 0 plan.
4. **Privacy is enforced on the server.** A visitor's response must not contain owner only fields. Hiding them in the page is not enough.
5. **Use the workout look.** Take colours, borders and type from the workout scope added in the gym workout redesign (Task A, `globals.css`). Add no colour outside it. Both themes.
6. **Sizes.** Phone 375 px and large screen 1280 px. Touch targets at least 44 px. Text contrast at least 4.5 to 1.
7. **Copy.** Use the words in the design exactly. No owner wording ("your", "log a") on a visitor screen.
8. **When the spec cannot be built as written, stop.** List the item under "Differs from the spec" in the pull request and propose the alternative. Do not improvise silently.
9. **One task, one pull request,** merged in the order in the Tasks section.

## Navigation

The owner sees four tabs in this order: Overview, Progress, Calendar, Routines. A visitor sees the first three. The tab row is one line at 375 px with 13 px labels.

| Old view | New home |
| --- | --- |
| Overview | Overview |
| History | Calendar, and the Workout page for one session |
| Exercises | Progress (one lift at a time) and Records |
| Muscles | Progress, with "Muscles" selected |
| Body & tests | Progress (tests tiles, Body view) |

Links to an old view must land on its new home. Keep the current way the tab stores its view in the address. Propose the exact parameters in Task 0.

The drill path is the same from every entry point:

1. A body area (the donut on Overview, or the body map on Progress).
2. A muscle in that area, with its hard sets.
3. A lift that trains it, with the athlete's best.
4. That lift's chart on Progress.
5. A point on the chart, which opens that Workout page.

Other moves:

- **Start workout** is one gold button on Overview. It opens the existing Workout or Activity chooser.
- **Log Past Workout** moves to Calendar, as a "+" on the selected day. It opens the existing back dated editor with that date filled in.
- **The settings gear** stays, at the top right of the profile card. The window it opens is titled "Training settings", not "Update body metrics".

## Screens

Each screen lists what it shows from top to bottom, then how it behaves. Numbers and rules are in the Data section.

### 1. Overview ([artboard](https://claude.ai/artifact/J3ka6XqGhoc4tztd43TcdQ#artboard-Main))

- **Profile card:** avatar or initials, name, height, weight, age, the week streak as a large number, and seven day tiles (Monday to Sunday). A tile is filled when that day has a workout or activity.
- **Start workout** button.
- **Tabs.**
- **Training focus donut** (owner only): share of hard sets by body area for the current month, six areas. Tapping an area chip selects it and the centre shows its share and name. "Body map" opens Progress with Muscles selected.
- **Strongest lifts:** the four lifts with the heaviest best set, as bars scaled to the heaviest. A green "+N" pill shows on a lift that rose in the last 3 months. A row opens that lift on Progress.
- **Workouts per week:** the last 8 weeks as bars with the count above each. The current week is the darker bar.
- **Latest clips:** the three most recent set clips. A clip opens its Workout page. Hide the row when there are none.

### 2. Progress ([artboard](https://claude.ai/artifact/J3ka6XqGhoc4tztd43TcdQ#artboard-Progress))

- **Picker row:** Muscles first, then the athlete's lifts ordered by number of sessions, then Body. It scrolls sideways with no visible scrollbar.
- **Lift card:** lift name, the heaviest set in range as a large number, a pill with the change since the first session in range, and a line chart of the heaviest set per session. The best point is gold. Tapping a point opens that Workout page.
- **Range:** 1M, 3M, 1Y, All. Default 3M. The range applies to the lift card and the Muscles view.
- **Goals card:** up to three active goals with progress bars, and "+ Add goal".
- **Then and now:** the first and the latest session in range that have a clip, side by side. Hide when fewer than two exist.
- **Fitness tests:** one tile per test with its latest value, and "All records".
- **Body:** latest weight, height, date, a Weigh in button, and the progress photo row (owner only).

### 3. Muscle map ([artboard](https://claude.ai/artifact/J3ka6XqGhoc4tztd43TcdQ#artboard-Muscles))

Owner only. This is the existing Muscles view moved under Progress and redrawn.

- **Body figures:** front and back. Six areas shaded on a four step scale relative to the most trained area. An untrained part shows the pale wash.
- **Selecting:** tapping a part of the body or an area chip selects that area. Its parts get a gold outline.
- **Detail card:** total hard sets for the area, the change against the previous period of the same length, each muscle in the area as a bar, then "Lifts that train it" with the athlete's best on each. A lift row opens that lift on Progress.
- **Least trained:** the four muscles with the fewest hard sets, and "Build a routine for these", which opens New routine with exercises for those muscles in the quick add row.

### 4. Calendar ([artboard](https://claude.ai/artifact/J3ka6XqGhoc4tztd43TcdQ#artboard-Timeline))

- **Month grid,** Monday first, with previous and next month keys.
- **Dots under a date:** purple for a workout, gold for an activity, dark for a fitness test, green for a weigh in. At most three dots.
- **Selected day:** today by default, or the latest day with an entry. Its entries show below the grid. A workout shows as a card with a clip thumbnail, name, minutes, sets and volume, and opens the Workout page.
- **Earlier this month:** the other entries, newest first, one row each, with a gold "Best" pill where a best was set.

### 5. Workout page ([artboard](https://claude.ai/artifact/J3ka6XqGhoc4tztd43TcdQ#artboard-Workout))

- **Header:** back, name, date and time, Edit (owner).
- **Media first:** the workout's clip. Leave the frame out when there is no media.
- **Three readouts:** minutes, sets, volume.
- **Gold chips** for each best set in this workout.
- **Effort** (owner only): the rating as a large number with ten bars.
- **Muscles worked:** hard sets per muscle for this workout, as bars.
- **Exercises:** one row each with its top set. A row opens to show every set: a key (the set number, or W for warm up, D for drop set, F for to failure), reps and weight, and a marker when the set has a clip. The owner also sees reps left and the rest taken before the set.
- **Do it again** (owner): starts a workout with the same exercises, using "Start with: Last".
- Share to Feed, save and delete stay available to the owner behind Edit.

### 6. Routines ([artboard](https://claude.ai/artifact/J3ka6XqGhoc4tztd43TcdQ#artboard-Routines))

Owner only. It lists only routines the athlete created. There are no app supplied templates.

- **+ New routine,** then search, then sort chips: All, Favourites, Recent, A to Z.
- **The list has no limit.** Load 20 at a time as the athlete scrolls. Favourites are grouped first.
- **Row:** colour tile, name, exercise and set counts, last done date.
- **Quick preview:** tapping a row opens it in place and shows the full workout, one line per exercise with sets, reps and the saved weight. A routine saved without weights shows "no weight".
- **Favourite switch** in the preview. Use the same switch control as the favourite sports action.
- **Start** opens the existing start screen with this routine chosen. **Edit** opens the builder.
- **Saved workouts:** sessions the athlete bookmarked, each with "Do again".

### 7. New routine and Edit routine ([artboard](https://claude.ai/artifact/J3ka6XqGhoc4tztd43TcdQ#artboard-RoutineNew))

- **Name** (required).
- **Start from:** Blank, Past workout, My routine. The last two copy exercises and sets from the athlete's own history or routines.
- **Exercises:** reorder by drag, remove, and steppers for sets (1 to 10) and reps (1 to 50).
- **Add an exercise:** search uses the existing exercise picker, custom exercises included. The quick add row offers the athlete's most used exercises that are not in the routine yet.
- **Remember my weights** switch. It maps to the existing "save with weights or empty" choice.
- **Save routine.** Edit uses the same screen, titled "Edit routine", with a Delete action that asks first.

### 8. Records ([artboard](https://claude.ai/artifact/J3ka6XqGhoc4tztd43TcdQ#artboard-Records))

A three column grid of every personal best: the clip of that set when one exists, the value, the name and the date. Filters: All, Lifts, Tests, This month. A lift card opens that lift on Progress. A test card opens the test's history.

### 9. Body ([artboard](https://claude.ai/artifact/J3ka6XqGhoc4tztd43TcdQ#artboard-Body))

- **Weight:** latest value and a line across all weigh ins. With one weigh in, show the single point and the line "Your line starts with the next weigh in".
- **Weigh in** opens the existing entry for height, weight and date.
- **Tiles:** height, weight, age.
- **Progress photos** (owner only, never shown to anyone else) with "+ Photo".
- **Show weight on lift charts** switch. When on, lift charts on Progress draw weight as a dashed second line.

### 10. New goal ([artboard](https://claude.ai/artifact/J3ka6XqGhoc4tztd43TcdQ#artboard-GoalNew))

Goal types: a lift, a fitness test, body weight, workouts a week. The athlete picks the item, sets a target with plus and minus keys, and may set a date. The bar under the target previews current value against target. One active goal per item.

### 11. Other versions

- **New athlete** ([artboard](https://claude.ai/artifact/J3ka6XqGhoc4tztd43TcdQ#artboard-Empty)): Overview with no data.
- **Visitor** ([artboard](https://claude.ai/artifact/J3ka6XqGhoc4tztd43TcdQ#artboard-Visitor)) and **Visitor, hidden** ([artboard](https://claude.ai/artifact/J3ka6XqGhoc4tztd43TcdQ#artboard-VisitorPrivate)).
- **Large screen** ([artboard](https://claude.ai/artifact/J3ka6XqGhoc4tztd43TcdQ#artboard-Desktop)).
- **Dark** ([Overview](https://claude.ai/artifact/J3ka6XqGhoc4tztd43TcdQ#artboard-MainDark), [Muscle map](https://claude.ai/artifact/J3ka6XqGhoc4tztd43TcdQ#artboard-MusclesDark)).

## Data

Every number below already exists in the app unless the last table says it is new. Where a rule here differs from the current calculation, keep the current one and list the difference in Task 0.

| Number | Rule |
| --- | --- |
| Week streak | Consecutive weeks (Monday to Sunday, athlete's time zone) with at least one workout or activity. Use the current streak calculation. |
| Day tiles | Filled when the day has a workout or activity. |
| Hard sets | The count the Muscles view uses today: a set that is not a warm up and has something in it. A primary muscle gets 1 per set, a secondary muscle 0.5. |
| Body areas | The six regions the Muscles view uses today. "Hips and legs" is labelled "Legs". |
| Area share (donut) | An area's hard sets divided by all hard sets in the current month, rounded to a whole percent. |
| Area change | Hard sets in the range against the previous period of the same length, as "Up N%", "Down N%" or "Same". |
| Body map shade | Four steps relative to the most trained area in range. Zero hard sets is the pale wash. |
| Heaviest set | The greatest weight among sets that are not warm ups. On a tie, the latest. |
| Lift change pill | Heaviest set in the latest session in range minus the heaviest set in the first session in range. |
| Strongest lifts | The four weighted lifts with the greatest heaviest set, all time. |
| Workouts per week | Workouts plus activities per week, last 8 weeks. |
| Volume | The current total volume rule. Warm ups do not count. |
| Personal bests | The current rules: heaviest for weighted lifts, most reps for bodyweight lifts, longest for holds, best value for tests. |
| Goal progress | (current minus start) divided by (target minus start), held between 0 and 100%. Start is the value on the day the goal was created. For a time to beat, lower is better. |

Units: show the athlete's unit (lbs or kg) beside every weight. Do not show a bare number.

New storage, all owner only:

| New | Holds |
| --- | --- |
| Goals | Type, item, start value, target, optional date, state (active, reached, removed). |
| Routine favourite | One true or false per routine. |
| Progress photos | Photo, date. Stored privately, never public. |
| Weight on charts | One true or false per athlete. |

Weigh ins use the existing body metrics history. Do not add a second weight table.

## Privacy

A visitor sees a read only copy of what the athlete has not hidden, and never sees the items marked "Never" below. The four existing privacy switches in Training settings keep their current meaning.

| Item | Owner | Visitor |
| --- | --- | --- |
| Profile card, streak, day tiles | Yes | Yes, unless workouts are hidden |
| Start workout, Edit, Do it again | Yes | Never |
| Strongest lifts, lift charts, Records | Yes | Yes, unless personal bests are hidden |
| Workouts per week, Calendar, Workout page | Yes | Yes, unless workouts are hidden |
| Sets, reps, weight, clips on a Workout page | Yes | Yes |
| Fitness tests | Yes | Yes, unless personal bests are hidden |
| Height and weight | Yes | Yes, unless body measurements are hidden |
| Rest times, effort, load, reps left | Yes | Never |
| Training focus donut, Muscle map | Yes | Never |
| Routines tab and saved workouts | Yes | Never |
| Goals | Yes | Never |
| Weigh in history, progress photos | Yes | Never |

Rules:

- **Server side.** Every "Never" and every hidden item is removed from the response for a visitor. Add a test that loads each view as a visitor and checks the response body.
- **Hidden is not zero.** When workouts are hidden, a visitor sees "Maya keeps workouts private" in place of the week bars and Calendar. Do not show 0 days, 0 lbs or "hasn't recorded a session yet".
- **All of Training hidden.** The visitor sees one card: "Maya keeps training private" and "Nothing from this tab is shared." Use the athlete's first name.
- **Hidden sections disappear.** A hidden section leaves no empty card and no owner prompt behind.
- **Supervised profiles.** No weight suggestions, as today. Progress photos are off for a supervised child profile.

Risk to flag in Task 0: progress photos are body images. Confirm where they are stored, that the bucket is private, and that no feed, search or export can reach them.

## States, theme and layout

**States every view must handle:**

- **New athlete:** as drawn. The donut is a dashed ring with "Fills in after your first workout", the lifts are pale bars, and one card offers a first routine.
- **Partly filled:** hide a row that has nothing to show (clips, then and now, goals, tests). Do not show an empty frame for it.
- **One weigh in:** as drawn on the Body screen.
- **Loading:** grey shapes the same size as the content. No spinner in the middle of the tab.
- **Failed to load:** one line in the card that failed, with "Try again". The rest of the tab stays usable.

**Theme:**

- Light and dark both ship. The view follows the app's theme setting.
- Gold buttons keep dark text in both themes.
- In dark, the body map scale flips so that more work reads brighter.

**Layout:**

- **375 px:** as drawn. One column. No sideways scroll except the lift picker row.
- **1280 px:** Overview and Progress share three columns as drawn on the Large screen artboard. Calendar, Routines, the Workout page and the builder use one centred column, 720 px at most.
- **Tablet (Dec 16 2026):** upright (768 to 1023 px) is the phone's one column, as drawn. Sideways and small laptops (**1024 to 1279 px**) get **two columns**: the first is 320 px (the profile card, Start workout, the tabs two a line, and on Overview the Training focus with its ring above its keys, all laid out as on a phone); the second is the open view in one column. The Overview's lift view stays unmounted under 1280 (`useWideScreen`), so the step is CSS only and reads nothing more. The muscle map's two-across step is 1280's. `e2e/tablet-screens.spec.ts` (`@tablet`, projects `tablet-portrait` and `tablet-landscape`) pins both, and 1024 px exactly.
- The lift page no longer opens as a sheet over the tab. It is the Progress view. Training settings stays a window.

## Tasks

Nine pull requests, merged in this order. Each one leaves the tab working.

| Task | What | New storage |
| --- | --- | --- |
| 0 | Audit and plan. No code. | None |
| A | Shell: four tabs, old links landing on new homes, profile card, Start workout, gear renamed. Overview without the donut. | None |
| B | Progress lift view and Records. | None |
| C | Muscle map under Progress, and the donut on Overview. | None |
| D | Calendar and the Workout page. Log Past Workout moves to Calendar. | None |
| E | Routines list with search, sort, favourites and quick preview. New and Edit routine. | Routine favourite |
| F | Body view and Goals. | Goals, progress photos, weight on charts |
| G | Visitor versions, hidden states, new athlete state, large screen, dark pass. | None |
| H | Remove the old views and their dead code. Update `docs/specs/workouts-and-sessions.md` and `ui-conventions.md`. | None |

**Task 0 must deliver, in writing, before any code:**

1. For each number in the Data section, the function or query that computes it today, and any place this spec's rule differs.
2. The components to move, restyle or delete, by file.
3. How the tab stores its view in the address today, and the proposed parameters and redirects.
4. Where each privacy switch is enforced today (page or server), and the change needed to meet "server side".
5. Every migration, with its table, columns and access rules.
6. The name of the favourite sports switch component, and whether it can be reused as is.
7. Anything in this spec that cannot be built as written, with an alternative.

Seeded test data needs additions for this work: at least one warm up, one drop set, reps left on some sets, rest times, three routines (one saved without weights), two weigh ins, and set clips. Add them in Task A.

## Acceptance checks

A task is done when its own lines below pass on staging, at 375 px and 1280 px, in light and dark.

- [ ] The owner sees Overview, Progress, Calendar, Routines in that order. A visitor sees the first three.
- [ ] A link to each old view lands on its new home.
- [ ] Every number on the new tab equals the number the old tab showed for the same athlete and period.
- [ ] From the donut or the body map, an athlete reaches a single Workout page in three taps: area, lift, chart point.
- [ ] Tapping a body part and tapping its chip select the same area.
- [ ] The Routines list holds 50 routines, scrolls, searches, sorts, and keeps favourites first.
- [ ] A routine preview shows every exercise with sets, reps and weight, and "no weight" when none was saved.
- [ ] The favourite switch persists after a reload.
- [ ] A routine can be created blank, from a past workout, and from another routine, then edited and deleted.
- [ ] A goal can be added, shows progress, and reads "Reached" when met.
- [ ] A second weigh in turns the single point into a line.
- [ ] As a visitor, no response for the tab contains rest, effort, load, reps left, muscle data, routines, goals, weigh in history or photos.
- [ ] With workouts hidden, a visitor sees the private line and no zeros.
- [ ] With all of Training hidden, a visitor sees "\[first name\] keeps training private".
- [ ] No visitor screen contains "your", "Log", "Add" or "Start".
- [ ] A supervised profile has no weight suggestions and no progress photos.
- [ ] No text is cut off and nothing scrolls sideways at 375 px except the lift picker.
- [ ] Every weight shows its unit, for a lbs athlete and a kg athlete.
- [ ] The new athlete state shows no zeros, no broken charts and no error.

Tests: unit tests for each new calculation (area share, area change, goal progress), and browser tests on staging for the drill path, the routine flow, and each visitor state. Each pull request reports what was not run and why.

## Decisions made, open to overrule

Each line is a call this spec made where the design or the earlier discussion left a choice. Build to the stated decision unless it is changed here.

| Topic | Decision in this spec |
| --- | --- |
| Chart measure | The lift chart shows heaviest set only. Estimated one rep max and volume are not in this release. |
| Muscle data for visitors | Never shown in the Training tab, even though a shared post shows its own muscle map. |
| Set types for visitors | A visitor sees warm up, drop set and to failure keys. Reps left and rest stay owner only. |
| Log Past Workout | Moves from the header to a "+" on the Calendar day. |
| Settings gear | Stays on the profile card. Window renamed "Training settings". |
| `/u/[username]` | Shows the visitor version, as today, even to the owner. |
| Activities | Appear on Calendar and in workouts per week. No trend view in this release. |
| Progress photos | Owner only, off for supervised profiles. |
| Large screen | Three columns for Overview and Progress only. Other views use one centred column. |

One fact still needed: the Training settings window has four privacy switches, and only three are confirmed (all of Training, body measurements, personal bests and metrics). Task 0 confirms the fourth and maps it into the Privacy table.

## As built

The rules each task added, as the code holds them. Where a line differs from the text above, the devlog entry of that task says why.

### Task B: Progress and Records (Dec 15 2026)

Rules live in `src/lib/training/progress.ts` (pure, no imports), pinned by `src/lib/__tests__/training-progress.test.ts`.

- **Picker row.** Muscles (the athlete alone), then every lift, then Body. Lifts are ordered by number of sessions, then the most recently trained, then the name. It scrolls sideways with no visible bar. The plain `view=progress` shows the most trained lift.
- **Range.** 1M, 3M, 1Y, All = the last 30, 90, 365 days, or everything. 3M is the default and is not written in the address; the others are `&range=1m|1y|all`.
- **The large number** is the heaviest set in the range, with its unit beside it. A lift with no weight shows its most reps, then its longest hold.
- **The change pill** is the latest session in range minus the first session in range, with its unit ("+35 lbs", "−5 lbs"). No pill with fewer than two sessions or no change.
- **The line** has one point per logged session (the heaviest set of each). The gold point is the first session to reach the range's best. A point is a 44 px button that opens that workout's page. A tested max is not a point.
- **Then and now** shows the first and the latest session in range that hold a clip of this lift, each with its date and weight. Hidden with fewer than two such sessions.
- **Records** (`&show=records`, `&filter=lifts|tests|month`) lists one card per lift (its headline best, the day it was first reached) and one per fitness test (its best value). "This month" is the reader's calendar month. A lift's card shows a clip only when the workout that set the best holds a clip of that lift. A lift's card opens the lift; a test's card opens the test's window.
- **Privacy.** Bests private: "{First name} keeps personal bests private" and no lift is drawn. Workouts private: the bests stand; no chart, range, sessions, clips, or dates on records (`bestAt` and `bestSession` are null in the response).
- **Unsaved input.** A tested-max form sits on the page; leaving the lift, the part or the tab with something typed asks "Discard changes?" first.

### Task C: the muscle map and Training focus (Dec 15 2026)

Rules live in `src/lib/workouts/muscle-history.ts`, pinned by `src/lib/__tests__/workout-muscle-history.test.ts`.

- **Who.** The athlete alone, on the map and on the donut. The read (`GET /api/workouts/muscles`) takes no profile id.
- **Range.** 1M, 3M, 1Y, All = the last 30, 90, 365 days ending today, or everything read (two years). The change compares with the same number of days before. "All" says no change.
- **Hard set.** As before: not a warm-up, with something in it; 1 for a main muscle, 0.5 for an assist.
- **Areas.** Chest, Shoulders, Arms, Core, Back, Legs (`&area=chest|shoulders|arms|core|back|legs`). Tapping a part of the body or an area key selects the area; its parts wear a gold outline. With none named, the most trained area is shown.
- **Shade.** Per muscle, four steps against the most trained muscle; a muscle that only assisted is an outline.
- **Change words.** "Up N%", "Down N%", "Same" (under 3% either way), "New" (from nothing), nothing when both periods are empty.
- **Lifts that train it.** Up to five lifts that gave the area hard sets in the range, most first, each with the athlete's headline best; a row opens the lift on Progress.
- **Least trained.** The four muscles with the fewest hard sets (never one of the three most trained), each with its number.
- **Training focus (Overview).** Each area's share of the hard sets of the last 30 days, as whole percents that add up to exactly 100 (largest remainder). Hidden when nothing was trained. "Body map" opens the muscle map on the selected area.

### Task D: the Calendar and the Workout page (Dec 15 2026)

Rules live in `src/lib/training/calendar.ts` and `src/lib/workouts/visitor-projection.ts` (both pure), pinned by `src/lib/__tests__/training-calendar.test.ts`. The month is read by `GET /api/profile/[profileId]/training/calendar` (`src/lib/training/calendar-server.ts`).

- **The month.** Monday first, in the reader's time zone. This month writes nothing in the address; another is `&month=YYYY-MM`. The key to the next month is off on the current month. A month is read whole (at most 400 entries; the reader's window is at most 33 days).
- **Dots.** One per kind on a day, at most three, in this order: Workout, Activity, Fitness test, Weigh-in. The key under the grid names only the kinds the month holds.
- **The selected day.** Today in the current month; in another month, its latest day with an entry (the first when it has none). A day picked by hand is `&day=YYYY-MM-DD`. Under it: "Earlier this month" in the current month, "Also this month" in another, newest first.
- **Rows.** A workout: its title and "time · sets · volume", a gold "Best" when one was set, and for the athlete "Finish posting" while it waits for its answer (a guardian reads "Not posted"). An activity: its type, time and distance, and the provider's name where its terms require a credit ("Polar"); it opens the activity's page. A test and a weigh-in: the value with its unit.
- **"+".** The athlete alone, on today and on past days: Log Past Workout with that date filled in (`/app/workout/new?date=`). A day to come has none.
- **Old addresses.** `&week=` lands on the month of the day it names; `&year=` on that year's December (the current month for this year). Both are rewritten in place.
- **Who sees what on the Calendar.** A visitor: workouts that are finished, decided and not hidden, activities they may see, and fitness tests unless bests are private. Never a weigh-in. With workouts private the answer says so (`hidden: 'workouts'`) and the page shows "{First name} keeps workouts private".
- **The Workout page** (`&session=<id>`, a history entry: Back returns to the day it was opened from). The first set clip in workout order, then time / sets / volume (a warm-up counts toward neither), the bests set in it (a best counts on a set that was ticked), then for the athlete's side the effort and the muscles worked, then the exercises: a row per exercise that opens to its sets, the set's type in words. The athlete's side also reads the reps left and the rest on each set, and the notes.
- **The athlete's keys.** Edit, and a menu (Edit workout, Share to Feed or Finish posting, Save as routine, Delete workout). "Do it again" starts a new workout from that one's exercises (`POST /api/workouts` with `fromSessionId`: the reader's own finished workout, else 404). A full guardian reads what the athlete reads and gets no key; an undecided workout says "Not posted" to them.
- **What a visitor is never sent** (removed on the server by `projectWorkoutForVisitor`, in `/api/workouts`, `/api/workouts/[id]`, `training/history` and the calendar read): from a workout `notes`, `routine_id`, `effort`, the pause and activity clocks, `profile_hidden_at`; from an exercise `notes` and its muscles; from a set `rest_seconds`, `rir`, `missed_reps`, `target_reps`, `suggested_weight`, `suggestion_reason`, `set_type_manual`. An activity's effort goes to the athlete's side only. A visitor keeps reps, weight, unit, set type, the best flag and clips.

### Task E: Routines (Dec 15 2026)

Rules live in `src/lib/workouts/routine-list.ts` (pure), pinned by `src/lib/__tests__/routine-list.test.ts`. The screens are `src/components/training/RoutinesView.tsx` and `RoutineBuilder.tsx`. Migration 342 adds `workout_routines.is_favourite`.

- **Whose.** The athlete's own and theirs alone: the tab is not drawn for a visitor or a guardian, and `GET /api/workout-routines` reads only the caller's rows (it takes no profile id). The answer is `private, no-store`.
- **The list.** Read twenty at a time (`?limit=&offset=&q=&sort=`; without `limit` the route answers every routine, as Settings → Routines and the start screen still ask). The next twenty arrive as the end of the list comes into view; a key under the list does the same by hand. An account holds at most 200 routines (it was 30).
- **Search and sort.** Search is by name, case ignored. Four keys: All (newest made first), Favourites (only those), Recent (last done first, never done after), A to Z. A favourite is first under every key.
- **A row.** A colour tile (one of the six area colours, derived from the routine's id, nothing stored), the name, "N exercises · N sets" and "Last <day>" or "Not done yet". It opens in place, one at a time: one line an exercise, "3 × 8" when every planned set has the same reps (else "3 sets"), then the heaviest saved weight in its own unit, or "no weight".
- **The favourite.** The sport picker's switch (`PinSwitch`). One writer: `PATCH /api/workout-routines/[id]` with `{ isFavourite: true | false }`, the owner only. It is stored, so it follows the account to every device.
- **Start and Edit.** Start opens the routine's start screen (`/app/workout/routine/<id>`). Edit opens the builder.
- **The builder** is a step in the address (`&routine=new`, `&routine=<id>`; a history entry, Back returns to the list; an id that is not the athlete's shows the list). Name; Start from Blank, Past workout (the last 20 finished) or My routine: the last two copy exercises and sets and replace what the builder holds. Each exercise has steppers for sets (1 to 10) and, when it is counted in reps, reps (1 to 50, applied to every planned set); a picked exercise starts at 3 sets of 8 with no weight. Reorder by dragging the handle, or with the up and down arrow keys on it. "Quick add" offers the athlete's six most used exercises that are not in the routine yet. "Remember my weights" shows only when the exercises hold weights (never for a blank routine); off saves sets and reps only. Unsaved input closes through `useDirtyClose`. Edit is the same screen titled "Edit routine", without Start from, with "Delete routine", which asks first and says that workouts started from it stay.
- **"Build a routine for these"** (the muscle map) opens a new routine with one catalog exercise a muscle already in it: the most specific exercise that trains the muscle as a main muscle, else one that assists it, never the same exercise twice (`exercisesForMuscles`). They are an offer, not the athlete's input: leaving without a change asks nothing.
- **Not in this release.** "Saved workouts" (plan decision 13). Per-set weight entry in the builder (decision 14).

### Task F: Goals and Body (Dec 15 2026)

Rules live in `src/lib/training/goals.ts`, `body.ts` and `photos.ts` (pure), pinned by `src/lib/__tests__/training-goals.test.ts`. The screens are `GoalsCard.tsx`, `BodyView.tsx` and `ProgressPhotos.tsx` in `src/components/training/`. Migrations 343 (`training_goals`), 344 (`progress_photos`) and 345 (`training_settings.weight_on_charts`).

- **Goals: whose.** The athlete's side only. The card is on Progress, above the fitness tests. The athlete adds and removes; a full guardian reads and has no key; a visitor has no card and `GET /api/training/goals` answers them 404. A write is always the session's own account.
- **A goal** is for a lift (its heaviest set, or most reps or longest hold for a lift without weight), a fitness test, body weight, or workouts a week. The server sets the unit, the direction and the start (the athlete's value that day; 0 for workouts a week, counted from the reader's Monday). A lift, a count and a "more is better" test go up; a time goes down; body weight goes either way.
- **Progress** is (now − start) ÷ (target − start), held between 0 and 100%. Under the bar: "N to go" with the unit, then "Reached". A goal is marked reached the first time it is read at its target, and stays reached.
- **How many.** Three active goals at a time, one an item; the "Add goal" key is off at three with a line saying why. The card shows the active goals, newest first, then the last three reached. Removing asks first and keeps the row (`state = removed`); workouts, bests and weigh-ins are not touched.
- **New goal** is a step inside the card: four keys for what it is for, the item, the target on plus and minus keys (5 lbs, 2.5 kg, 1 rep, 5 s, 0.05 s, 1 workout), an optional date (today or later), a bar of now against the target, "Save goal". The first target offered is one step past today.
- **Body: the weight card** (the athlete's side). The latest weigh-in, the change from the first ("Down 5 lbs", "Up", "Same"), and a line across every weigh-in in the unit of the latest. One weigh-in is a single point and "Your line starts with the next weigh in". The weigh-ins are the existing body measurements; nothing new is stored. "Weigh in" (the athlete only) opens the Training settings window, where height, weight and date are entered.
- **The tiles.** Height, weight, age: all three for the athlete's side, with "All measurements" opening the history; for a visitor only the ones the server sent, and one plain line when there is none. A visitor is never drawn the weigh-in history.
- **Show weight on lift charts** (the athlete only, stored). On: each lift's chart draws the body weight that held on each session's day as a dashed line on its own scale, with a key under the chart. Drawn when at least two sessions have a weigh-in on or before them.
- **Progress photos** (the athlete only; never a guardian, a visitor or a moderator). "+ Photo" with the day it is from (today or earlier); the file goes straight to storage, then the server keeps it under `progress/<profile id>/`. A photo opens in place; Delete asks first and deletes the row and the file. At most 200. Each picture is read from `GET /api/training/photos/[id]/file`, which answers only the session that owns it (404 otherwise, `private, no-store`); no response carries a storage address. A supervised profile has no card: the list says `supervised: true` and an upload is refused (403).
- **A fitness test** is added from the tests card ("Add a test", the athlete's own key). The old Body & tests block left the tab.
- **Not in this release.** A separate weigh-in sheet (plan: split from the settings window). Removing the weigh-in rows from what a visitor is sent (Task G; the page does not draw them).

### Task G: visitors, the states, the large screen (Dec 16 2026)

Rules live in `src/lib/training-privacy.ts` (pure), pinned by `src/lib/__tests__/training-privacy.test.ts`. Browser tests: `e2e/training-visitor-payload.spec.ts` and `e2e/training-states.spec.ts`. No migration.

- **What a visitor is never sent** (added to Task D's list). No body measurement row: the weigh-in history is the athlete's alone whatever the switches say (`filterTrainingRows`); a reader who is not the athlete gets the current height and weight as their own fields, under the body switch. From `GET /api/profile?id=`: never the privacy settings themselves, and with the body measurements private (or all of Training) height and weight leave as null (`profileForTrainingReader`). A full guardian reads the body fields as the athlete does.
- **The test of it.** `training-visitor-payload.spec.ts` opens every view as a visitor and reads every response about the athlete: no rest, effort value, reps left, planner or timer field, muscles, routine, goal, body row, photo address or privacy setting. Then each switch: workouts private shows "{First name} keeps workouts private" and no zero; bests private shows no lift and no fitness test; body private sends no height or weight; all private is one card. No visitor screen holds the app's own "your", "Log", "Add" or "Start" (the athlete's own names are theirs).
- **Hidden sections disappear.** On the Calendar a reader who is not the athlete sees "Training posts" only when there are some.
- **A new athlete** (nothing recorded, the athlete's own tab): the streak is a dash; Training focus is a dashed ring with "Fills in after your first workout"; Strongest lifts is four pale bars; one card offers a first routine ("Build a routine" opens the builder, empty). No zero, no chart of nothing. A visitor to that athlete reads "{First name} has no training to show yet."
- **The large screen** (1280 px and up, Tom Dec 15 2026: three columns on Overview, Progress stays its own tab). The first column holds the profile card, Start workout, the tabs two a line, and on Overview the Training focus. On Overview the rest is two columns: the lift view (the picker row, the lift, the goals, the fitness tests; a key in it opens Progress) and the lists (strongest lifts, workouts per week, latest clips). On every other tab the rest is the open view; Calendar, Routines, the Workout page and the builder stay one centred column, 720 px at most. Under 1280 px the tab is one column and the Overview does not mount the lift view (`useWideScreen`).
- **Differs from the plan.** The Overview's middle column is the whole lift view of Progress, not a lift card of its own.

### Task H: the old screens removed (Dec 16 2026)

No behaviour change, no migration. Removed, each with no importer left: `TrainingHero`, `TrainingViewSwitcher`, `TrainingHistory`, `TrainingTimeline`, `ActivityHistoryRow`, `ActivityWeekTotals`, `SessionPage`, `TrainingExercises`, `ExerciseDetailOverlay`, `ProgressRing`, `StreakBadge`, `StatBubbleCard`, `MetricBubbleCard` (all `src/components/training/`), the Training `WorkoutCard` and `WorkoutRoutinesModal` (`src/components/workouts/`), and `src/lib/training/derive.ts` with its test.

- **Pins.** A unit test that read a removed file now reads the screen that took its place (`WorkoutPage`, `LiftCard`, `TrainingProfileCard`, the Progress and Calendar screens); two assertions about the removed History list's own code were retired.
- **Kept.** Pinned bests (`PinnedBests`, `PinToggle`, `useTrainingPins`, `training_pins`): plan decision 10 was never answered, and the Overview still draws them. `WeeklyActivityOverlay` (the weeks card opens it). `RoutineManager` (Settings → Routines). The pure folds in `src/lib/training/history.ts` and `timeline.ts` and their tests (plan: the rules stay), though no screen calls several of them now.

### Task F2: the workout and body tables are server only (Dec 16 2026)

Migration 346, approved by Tom Dec 16 2026. Rule: `workout_sessions`, `workout_exercises`, `workout_sets` and `athlete_vitals` are read and written by the service role only, behind the app's routes; the two browser roles hold no privilege on them. "Privacy is enforced on the server" is now true of the database as well as of the app's answers.

- **Why.** The row rules on those tables check only that the profile is public. Anyone holding the public key could read a public athlete's rows directly: unposted and hidden workouts, rest, effort, reps left, every dated weigh-in, whatever the four switches said.
- **A new reader of these tables is a server file on the service-role client.** Never a component, a hook, a page, or the signed-in server client (`getServerClient`). Pinned by `src/lib/__tests__/workout-tables-server-only.test.ts`.
- **The test of it.** `e2e/training-direct-read.spec.ts` asks the database directly as nobody, as a signed-in visitor and as the athlete: each read and each write is refused (42501), and the app's own routes still answer.
- **Kept.** The 16 row rules stay in place, unreached, so the reversal is one GRANT.

### Past workouts stay in sight (Dec 17 2026)

The month grid replaced the History list in Task D and showed one month, with nothing to say that others held workouts. No migration.

- **"Before <month>".** The Calendar's last card lists every workout and activity that started before the shown month, newest first, under each month's name, twenty at a time (`EarlierWorkouts.tsx`, over `training/history?kind=all&before=<the month's first midnight>`). Nothing earlier, no card; workouts private, no card. The gate, the privacy switch and the visitor's rows are the History route's own.
- **One row.** A workout's time, sets, volume and "Best" come from one function (`calendar-entry.ts`), for the month's read and for this card; `CalendarRow.tsx` draws both.
- **The Overview's key.** Under the eight weekly bars, "All N sessions" opens the Calendar (a history entry: Back returns). N is all-time, workouts and activities, for this reader.
- **Training posts.** One reader (`posts-server.ts`): the first twenty arrive with the tab, the rest through `GET /api/profile/[profileId]/training/posts?cursor=`. The count under the heading is every post this reader may see.
- Pinned by `training-past-workouts.test.ts` and `e2e/training-past-workouts.spec.ts`.
