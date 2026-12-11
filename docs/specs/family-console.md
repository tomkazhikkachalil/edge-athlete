# Family console redesign (Convention 62)

**Source.** Tom's design export of December 3, 2026, kept verbatim in `docs/family-console/` (`SPEC.txt`, `BUILD-GUIDE.txt`, 24 images, the mockup files). Six phases; this file records what is BUILT and the rules it follows. Phases 1 to 5 are built; phase 6 is not.

## The rules

1. **One flag.** `FEATURE_FAMILY_CONSOLE_V2` (`NEXT_PUBLIC_FEATURE_FAMILY_CONSOLE_V2=1`, and it only reads together with `FEATURE_GUARDIAN_PROFILES`). Off in production, CI and `.env.local`. Off means today's console exactly. It is a surface switch and never gates a safety behaviour (the flag doctrine in `src/lib/features.ts`).
2. **Same URLs.** The redesign replaces screens at the routes that already exist (`/app/guardian`, `/app/guardian/athlete/[id]`, `/app/guardian/add-athlete`, `/consent/[id]`, `/credentials/[id]`, `/app/transfer/[id]`), so the tab-bar, chat-dock and sign-in destination rules keep holding. The one new route is `/app/guardian/review`; with the flag off it redirects to `/app/guardian/approvals`.
3. **One implementation of every action.** The new screens send the requests the old ones send (`src/components/family/queue-actions.ts` is the list). No route handler changed in Phase 1 and it has no migration; Phase 2 adds migration 323 and its own routes.
4. **Shared screens get inert additions only.** `FamilyMenuCard` and `NeedsBadge` render nothing unless the flag is on AND the account is a guardian (`managedProfiles.length > 0 || user_type === 'parent'`, the header's existing test). They sit in `AppHeader` (avatar, dropdown, the menu button, the drawer), `TabBar` (the Profile tab) and at the top of the guardian's own `/athlete` page below `lg`.
5. **The app's tokens, not the mockup's.** Colours, type and radii come from `globals.css` (`ea-surface`, `bg-brand-soft`, `bg-warning`, `bg-success`, `bg-danger`, …) in light, dark and Ink. The mockup's hex values and stand-in fonts are not copied (SPEC 2.8, README).
6. **"Needs you" is one number.** `src/lib/family/needs-count.ts`: an item waiting on the athlete is never counted; a consent gap and a login gap for one athlete count once. The badge, the menu card and the home read one module-level store (`useFamilyNeeds`), fetched only for a guardian with the flag on, refreshed on focus at most every 5 minutes.

## Phase 1: what is where

| Screen (SPEC) | Code | Notes |
| --- | --- | --- |
| 0 Menu card, badge | `family/FamilyMenuCard.tsx`, `family/NeedsBadge.tsx` | On a phone the card is in the ☰ drawer and on the guardian's own profile; the number is on ☰ and the Profile tab (Tom, Dec 3). |
| 1 Family home, desktop three columns | `family/FamilyHome.tsx`, `family/NeedsYouList.tsx` | All 13 queue kinds, inline. Post: Reject (confirm), Send back (`SendBackSheet`, quick notes), Approve. Parked athletes, the view-only seat and the error states are kept. |
| 2 Athlete page, four tabs | `app/guardian/athlete/[profileId]/page.tsx` + `family/athlete-page-bits.tsx` | The page keeps its sections; with the flag on a `show(tab)` test and `Fold` rows arrange them under Controls / People / Schedule / Account. Flag off, `Fold` passes its children through. |
| 3 Review | `family/ReviewDeck.tsx`, `app/guardian/review/page.tsx` | Posts and held comments, oldest first (`review-order.ts`). A swipe is a shortcut for the buttons. The tab bar is hidden there. |
| 4 Hand over the keys | `family/HandoverDial.tsx` in `app/transfer/[profileId]` | An extra view of the same countdown (`handover-dial.ts`); the ceremony is unchanged. |
| 11 Add an athlete | `family/SetupSteps.tsx` on the three existing pages | Step bar, straight on from athlete to consent, "Skip, I'll manage it for now" on login. `?setup=1` marks a setup visit; a later visit to consent or login shows no step bar. Three steps: the fourth (Controls) is Phase 2. |

## Phase 2: Controls (migration 323)

A guardian chooses, per athlete, how involved they are in five rows, each at **Together / Heads up / Their own**. Rules: `src/lib/family/controls.ts` (pure, tested). One reader and one writer: `src/lib/family/controls-server.ts`.

**The rule that keeps today's app.** `athlete_controls` has a row only once a guardian has saved Controls. No row = every row Together (Comments follows `profiles.comment_moderation`), and Together is what the app did before 323. Controls can only be saved with the redesign on (the save routes answer 404 with it off). The gates that FOLLOW a saved level are not flag-gated: a flag never gates a safety behaviour. A failed read answers the defaults, so an outage can only tighten.

| Row | Together | Heads up | Their own | Where it is decided |
| --- | --- | --- | --- | --- |
| Posts | held for approval | publishes; guardians get `post_heads_up` | publishes | `supervisedPostDecision` ← `POST /api/posts`, the media-replace route |
| Comments | held (`comment_moderation = held`) | publishes; `comment_heads_up` | publishes (`instant`) | `resolveCommentStatus` (unchanged) + `sendsHeadsUp` in `/api/comments` |
| Chats with kids | a new contact is held for the guardian's OK | no hold; listed for the guardian | no hold; not listed unless held, denied or blocked | `decideFirstContact({ holdNewContacts })`, the contacts route |
| Chats with adults | a new adult is held for the guardian's OK | no hold; listed | **not offered** (Tom, Dec 3) | the same |
| Notifications | everything guardians get today | FYI types stop (`FYI_GUARDIAN_TYPES`) | the same, and the athlete's digest is not copied | `notifyGuardians`, `digest-server.ts` |

Fixed at every level:
- Consent must be approved before a post publishes without review; until then it is held, whatever the level.
- Golf rounds and equipment photos keep skipping approval (unchanged).
- Safety alerts, approvals, requests, consent and handover notices always reach guardians.
- **A guardian never sees what is said in a chat.** Controls only decide whether a new contact needs an OK and whether the contact appears in the list (who, since when, how often).
- A guardian's denial of a contact holds at every level. A chat the athlete starts is never held (unchanged). "Who can message = Nobody" still stops all chats.
- Group chats stay strict at every level: a managed athlete joins one only through someone they know (`src/lib/messages/group-gates.ts`).
- Comments has ONE fact: the column decides held or not; the saved level only says whether an instant comment is a heads-up or silent, so the old setting and the row cannot disagree.

**Kid or adult (Tom, Dec 3).** A kid is an ATHLETE account whose birth date says under 16 (`KID_UNDER_AGE`). Everything else, including an account with no birth date, is an adult: when unsure, the stricter row applies. So a 16 or 17 year old teammate falls under Chats with adults. The birth date of an account not set up by a parent is self-declared.

**Quick set.** Close (all Together; private; messages Nobody), Growing (Posts, Comments, Kids chats, Notifications Heads up; Adults Together; private; Mutual fans), Ready (those four Their own; Adults Heads up; public; Fans only). Anything else reads Custom. Suggested: under 13 Close, 13 to 15 Growing, 16+ Ready. A preset also sets who sees the profile and who can message, through `applySafetyPatch`; Ready without approved consent applies everything except public and says so. New athletes still start on Close.

**Ask.** A managed athlete sees the five rows read-only at the top of Settings → Privacy (`AthleteControls`), with Ask on any row that can go one step freer. One open ask per row (`control_asks`), every guardian is told (`control_ask`), and the Needs you card answers Allow / Not yet (`POST /api/guardian/control-asks/[id]`); Allow moves that row to the level asked for. The first guardian to answer wins; the athlete is told (`control_ask_result`).

**Every change is recorded** in `safety_settings_audit` (`control_posts` … `control_notifications`), shown in the household safety feed. Two guardians: either can change Controls, the last change wins. "Both must agree" is Phase 5.

| Screen (SPEC) | Code |
| --- | --- |
| 8 Controls (guardian) | `family/ControlsPanel.tsx` at the top of the athlete page's Controls tab; the old Comments fold is replaced by the Comments row; "Everyone else" is the existing Who sees / Who can message folds |
| 9 Controls (athlete) | `family/AthleteControls.tsx` in Settings → Privacy; the guardian previews the wording with "[Athlete] sees this" |
| 11 step 4 | `app/guardian/setup-controls/[profileId]`: the three preset cards; Login's Done and Skip lead to it in a setup visit |
| 13 Ask card | `control_ask` in `guardian-queue.ts`, `NeedsYouList.tsx`, `queue-actions.ts` |

Not built in Phase 2: Who can tag (no tag setting exists), Club verified adults, Who can watch live, Live location, Quiet hours (Phase 6); co-chat, which replaces "held for your OK" on Chats with adults (Phase 4).

## Phase 3: Co-posting (migration 324)

A guardian no longer posts AS the athlete. They post WITH them: one post at a time, the athlete can OK it first, and the post carries both names. Rules: `src/lib/family/copost.ts` (pure, tested). The one writer of the athlete's answer: `src/lib/family/copost-server.ts`.

**"Post as" with the redesign on.** It is one client switch (`activeProfile`, `src/lib/auth.tsx`), so it is removed in one place: the switch never turns on, a remembered one is cleared, the yellow bar has nothing to show and the header's "Your athletes" switchers are not drawn. The SERVER gate (`resolveActingProfile`) is unchanged: the console's own pages, uploads, videos and sport events use it. So with the redesign on, a guardian's comment, live activity recording and new event are the guardian's own. With it off, "Post as" is exactly as before.

**Post with [Athlete]** (Tom, Dec 3: posts and sport posts, through the normal composer). The plate button opens `CreatePostModal` inside `<ActingScope athlete>` (`auth.tsx`): the composer, its upload queue and the sport sections read `activeProfile` as they always have, for that subtree only, and nothing is remembered when it closes. The button needs approved consent (the server refuses otherwise). `family/CoPostPanel.tsx` adds the author plate and athlete picker (locked once anything is entered: the media is already going to that athlete's storage), "Seen by" (the athlete's account decides, never the post), the switch, and "How it shows".

**"[Athlete] OKs it first"** (Tom, Dec 3). A switch, on by default when the athlete has a login; with no login it is not shown and the post goes straight up, as it always has (`okSwitch`). On, `POST /api/posts` saves the post as **`pending_athlete_ok`** (`waitsForAthlete`: a guardian's post, asked, and the athlete can sign in; the server checks the login itself). While it waits:
- nobody but the athlete is served it (every other reader shows `published` only; the single-post gate serves a non-published post to its owner alone);
- no `post_tags` rows are written, on create or on an edit (the tag trigger notifies on insert); `posts.tags` holds the list;
- no sport is declared and no stat line is counted (`fromStatLinePost` skips both held statuses);
- the athlete gets `copost_request`; the guardian's Needs you shows a quiet, uncounted "Waiting on Maya's OK" row with Cancel (the ordinary delete, behind a confirm that names what is lost).

**The answer** is the athlete's own session only (`mayAnswerCoPost`): `PATCH /api/posts` `athlete_ok` / `athlete_decline`. A guardian gets 403 and `approve` answers 400: a guardian can cancel a co-post, never OK it for the athlete. `answerCoPost` moves the row with a compare-and-set on the status (two taps, or a cancel racing an OK, change one row once). OK: `published`, dated now, then the tag rows, the sport and the stat line, as a published post does at create. Decline: `rejected`. The guardian gets `copost_result` either way. An OK'd co-post does not also pass through the guardian's approval queue, and the Controls heads-up does not fire for it. The hold itself is only reachable with the redesign on (without it the athlete has no screen to answer on); the answer is never flag-gated.

**Both names** (Tom, Dec 3: only on posts a guardian made). The post already records its human author (`created_by_user_id`, 090). The posts route adds `created_by.family_role` (`familyAuthorRoles`: one query per page, only when the page has such posts). With the redesign on the card reads "with Jordan · Guardian" for a guardian, "with Jordan" for a former guardian who kept a view-only seat after the handover, and keeps "Posted by" for anyone else (an event host's result). Off: "Posted by", as before. Comments keep "via Jordan".

**The athlete's side** (screen 12). The waiting post is a card in their own feed and profile: "Jordan wants to post with you", **Not this one** / **OK, post it** (`PostCard`). Their own held posts name the guardian when there is exactly one ("Waiting for Jordan's OK", "Sent back by Jordan"), else "a guardian". Their profile shows "Managed with Jordan", the door to their Controls, and a link per waiting co-post that opens it (`family/ManagedWithStrip.tsx`; names from `GET /api/profile/controls`, requests from `GET /api/profile/copost-requests`, which is not flag-gated: a waiting post must always be answerable). The profile is a grid, so the link is how the request is reached there; the bell notice opens the same card.

Not in Phase 3, on purpose: a golf round made with the athlete posts straight away (it goes through `group-posts`, which has no held state); "Upload for the family" posts straight to each athlete; the pair avatar on the feed card (the byline carries the second name); the chat "Show Jordan" restyle (Phase 4); quiet hours (Phase 6).

At the handover nothing is rewritten: a co-post still waiting stays the athlete's to answer, and the guardian's name stays on posts they made.

## Phase 4: Co-chat (migration 326)

Tom's decisions, Dec 3 and 4 2026. With "Chats with adults" at a SAVED Together, an adult and a managed athlete only talk in a chat a guardian sits in.

**The promise, restated.** A guardian reads only the chats they have joined. Chats between kids are never shown to a guardian, at any level. (Before Phase 4 a guardian read no chat at all; `contact-roster.ts` and `risk-signals.ts` still never read a message.)

**When a one-to-one must be a co-chat** (`oneToOneNeedsCoChat`, `src/lib/family/cochat.ts`): the redesign is on, exactly one of the two is supervised, that athlete has a saved Controls row with `chats_adults = together`, the other person is not a kid (an athlete account under 16), and is not the athlete's guardian. A follow is NO exception (Tom reversed the follow rule on Dec 4: the presets' messaging setting only lets followers in, so the exception left co-chat nothing to cover). It does not matter who writes first. It overrides an approved contact. Two managed athletes are always kid to kid.

**Storage.** `conversations.cochat_for` (the athlete), `paused_at`, `closed_at`; `conversation_participants.seat_for` on a guardian's row. A co-chat is type `group`, so the "find the direct thread" lookups never mistake it for a private chat. One writer: `src/lib/family/cochat-server.ts`. The chat tables take no browser write (325).

**States.**
- *Waiting, new thread:* the one who did NOT start it has `held_at` on their row and does not see the thread; the starter can keep writing; it delivers when a guardian joins.
- *Paused* (`paused_at`): an existing thread that became a co-chat, or the last guardian left. Everyone reads, nobody sends (`code: cochat_paused`).
- *Open:* at least one participant with `seat_for` = the athlete.
- *Closed* (`closed_at`): the handover. Read-only for good (`code: cochat_closed`).

**The seat.** `POST /api/guardian/athletes/[profileId]/cochats/[conversationId]` `{ decision: 'join' | 'decline' }`, guardians only, not flag-gated (a waiting chat must always be answerable). Join: the guardian becomes a participant with `seat_for`, holds and the pause clear, the adult is recorded as an approved contact and told. Either guardian can join, both can; whoever joins reads the chat from its first message. Decline: both leave and the contact is denied (what Deny does); a retry asks again. Nobody is added to a co-chat, it is not renamed, and an admin cannot remove a guardian's seat. A guardian leaves like anyone; the last one leaving pauses the chat and asks the guardians again. Removing a co-guardian removes their seats.

**Groups.** Any group with the athlete and an adult who is not their guardian in it: the athlete's own row is held until one of THEIR guardians is in the group (a guardian already a member counts). A follow is no exception here. The guardian who joins sees the whole group; the group shows "Parents are in this chat" to its members. Checked on create, on add, and when a seated guardian leaves. Decline: the athlete leaves the group.

**Saving Together.** When Controls are saved and `chats_adults` becomes a saved Together, the athlete's existing chats follow (`sweepForTogether`): one-to-one chats with an adult become paused co-chats, groups with an adult are held. The send route applies the same rule to any chat the sweep missed.

**The queue.** `cochat_request` (one card per waiting chat, Join the chat / Decline, counted with requests). The legacy console does not draw it. Notices `cochat_request` (guardians) and `cochat_result` (the adult); after that a co-chat alerts like any chat, with the normal mute.

**The thread.** Header: the adult's name, "With Maya and you". Banner: who is in the room, or that it waits. "Message the group". "Guardian" after a seated parent's name on a bubble. An ordinary chat renders exactly as before.

**Handover.** `executeTransfer` finalize: guardians leave every seat, co-chats close, leftover holds clear. The athlete keeps the old chats as history and starts private ones freely.

**Known edges.**
- The messaging setting (`messaging_permission`) is still checked BEFORE co-chat: it decides who may write at all, co-chat decides how. Close (`nobody`) refuses every adult; Growing (`mutual_fans`) lets a mutual follower in, as a co-chat.
- The "Coach" bubble label is not built (there is no coach account type; it needs a staff-and-roster read).
- The contacts roster does not yet mark "you are in this chat".
- A 16 or 17 year old teammate counts as an adult.

## Phase 5: Co-managers (migration 327)

Tom's decisions, Dec 4 2026: two guardians plus up to four helpers; a helper can be given Schedule, Approvals and Chats, never Controls; "both guardians must agree to loosen" is a switch, off by default; each manager picks All / Safety and requests / Weekly summary only.

**A helper is a `viewer` access row with abilities.** `profile_access.can_schedule`, `can_approvals`, `can_chats`, `label`, `alerts`. Rules: `src/lib/family/managers.ts` (pure). One writer: `managers-server.ts`. A guardian has every ability whatever the columns say. `managerCan` answers false for a `viewer` row once the athlete is no longer supervised: after the handover a former guardian holds a `viewer` row too, and it must carry nothing.

**What each ability opens** (everything else keeps `requireProfileRole`, untouched):
- *Approvals:* approve / decline / send back a held post or comment, open a held post, read and answer fan requests.
- *Schedule:* answer a calendar invite for the athlete.
- *Chats:* join or decline a co-chat (the seat is `seat_for`, as a guardian's).
- **Guardians only, on purpose:** Controls and everything else under `manage_privacy`, answering an Ask (Allow changes Controls), consent, login, people, handover, delete, photo consent, a club's roster invite, safety signals.

The gate for these is `mayAct` / `requireProfileRoleOrAbility` (`src/lib/family/manager-gate.ts`): today's role rule first, then the helper's ability.

**Caps.** Two guardians (unchanged, DB trigger). Helpers: four with the redesign on, two with it off (route layer, as before). Abilities can only be granted with the redesign on; the gates that FOLLOW a granted ability are not flag-gated.

**The queue.** `GET /api/guardian/queue` reads the caller's guardian AND viewer rows and cuts the result with `seesQueueKind`: a guardian sees every kind; a helper only `approve_post`, `release_comment`, `follow_request` (Approvals), `calendar_invite` (Schedule), `cochat_request` (Chats); a viewer with no ability sees nothing.

**Notices.** `notifyGuardians` selects recipients with `managerGetsNotice`: a guardian at All gets what they got before; at Safety and requests, not the FYI kinds; at Weekly summary only, just the always-kinds (safety alert, moderation notice, transfer, consent, a new manager, control agreements). A helper gets only the requests their abilities answer, none at Weekly summary only, never a safety alert.

**How guardians decide.** `athlete_family_settings.loosen_needs_both` (no row = off). With it on and two guardians, a Controls save that moves any row toward Their own saves NOTHING and creates a `control_agreements` row (one open per athlete; a newer one replaces it); the other guardian gets a `control_agreement` item, Agree / Not yet; Agree applies the stored change in the asker's name. Tightening never waits. The asker cannot answer their own request. Allowing an Ask with the switch on answers 409 `needs_agreement` (it goes through Controls). Removing a guardian withdraws an open request. Approvals and requests: first to act; the second answer finds nothing waiting.

**Recent.** `family_activity` (profile, actor, kind, detail; never message or post content), written by `recordFamilyActivity` at each decision: approvals, fan requests, Asks, chat joins, invite answers, control changes, agreements, managers added / removed / changed. Read on the Managers screen with `activityLine`.

**Screens.** Athlete page, Account tab: Managers (people with four lamps, a helper's ability chips, the pending agreement, How you decide, Your alerts, Recent) above "Guardians and family", whose invite gains a role word and ability chips for a helper. A helper's Family home: the "Helper" chip, their role and abilities on each plate, their own alert choice, and the Needs you items they can answer.

**Routes.** `GET/PATCH /api/guardian/athletes/[id]/managers` (read; own alerts; the switch, guardians only). `PATCH /api/guardian/athletes/[id]/guardians` (a helper's abilities and role word, guardians only). `POST /api/guardian/control-agreements/[id]`.

**Known edges.**
- Schedule covers calendar invites only (club registration and carpools are not built as helper actions; a roster invite stays the guardian's).
- A helper cannot open the guardian's athlete page: they act from Needs you and the review screen.
- If both guardians choose Weekly summary only, nobody is belled for a held post; Needs you still shows it.
- The weekly summary itself is email, which is parked (email deferred until public).
- "Recent" starts at 327: earlier actions are not back-filled.

## Phase 6a: Lock now, club-verified adults, quiet hours (migration 328)

Tom's decisions, Dec 4 2026: Phase 6 is three parts (6a safety, 6b schedule and live, 6c extras); quiet hours hold INCOMING messages only, the athlete can still write. Mine, stated to him: a guardian's own message is never held; a lock is stricter than every Control.

Rules: `src/lib/family/safety.ts` (pure). One writer: `safety-server.ts`. Route: `GET / PATCH / POST /api/guardian/athletes/[id]/safety` (read: any seat; write: a guardian, `manage_privacy`; redesign builds only). Screen: `SafetyPanel` on the athlete page's Controls tab (the dial above Controls, the two settings below).

**Lock now.** A row in `athlete_locks` = locked. Locking keeps `profiles.visibility` and `messaging_permission` in the row's `snapshot`, then sets `private` and `nobody`. While the row exists:
- `canViewProfile` answers no to everyone but the athlete and their managers (it reads the lock only in a redesign build);
- `supervisedPostDecision` holds every new post for a guardian;
- the athlete's sends are refused (the existing `nobody` kill-switch) and nobody new can write to them;
- `POST /api/group-posts` and `POST /api/videos` answer 403 `account_locked` (no round, no shared post, no broadcast starts);
- a Controls save answers 409 `account_locked` (the lock holds what it will put back);
- the other guardians get a `safety_alert`; the athlete's own Controls screen says the account is locked.
Hold the dial two seconds to lock; a tap unlocks and puts the snapshot back. Either guardian locks. **Unlock follows "both must agree"** (327): with the switch on and two guardians it becomes a `control_agreements` row with `change: { unlock: true }`, answered by the other guardian from Needs you. A second lock keeps the first lock's snapshot.

**Club-verified adults.** `isClubVerified`: the adult holds a live staff seat (`kind = staff` or role owner / manager / admin / staff, `status = active`, not expired) at an org where the athlete has a roster row (`active` or `placed`). Derived on read, never stored. `athlete_family_settings.club_verified` is `ask` (default) or `pre_approved`. Pre-approved changes ONE thing: when a club-verified adult's chat with the athlete would wait for a guardian (`openCoChat`), every guardian is seated at once and the chat opens. A guardian is still in the chat. It applies only where co-chat applies (Chats with adults at Together). In a co-chat the thread read marks the adult `club_verified` and the bubble says "Coach". A staff member who joined in the last 30 days makes a `club_coach` Needs you card (guardians only): Pre-approve / Ask each time saves the setting for every club-verified adult and records `coach_noted`, so that coach is not asked about again.

**Quiet hours.** `athlete_family_settings.quiet_start / quiet_end / quiet_tz` (the guardian's device zone at save; a window may cross midnight). A message sent to a managed athlete inside the window, in their one-to-one chat or their co-chat, is stored with `messages.quiet_for` = the athlete and `deliver_after` = the window's end. Until then the athlete does not have it: the messages read policy (so realtime too), `get_conversation_list`, `get_unread_message_count` and the thread read all skip it; no bell is written for them. Everyone else in the chat sees it at once. A guardian's message is never held; the athlete's own sending is never held. Turning quiet hours off delivers what waits. The athlete's Controls screen says "Quiet hours start at 9 pm".

**Known edges.**
- A lock closes the profile and everything read through `canViewProfile`; posts ALREADY in a fan's feed are not pulled from that feed while locked.
- Helpers are not told about a lock (a `safety_alert` goes to guardians only) and cannot lock.
- One open agreement per athlete (327): an unlock request replaces a waiting Controls request and the other way round.
- Quiet hours do not hold messages in ordinary group chats, and "school hours" as a second window is not built.
- A held message appears at its sent time in the thread; nothing rings at delivery, the unread count simply appears.
- Setting pre-approved or turning quiet hours off does not wait for the other guardian, even with "both must agree" on.
- No `NEXT_PUBLIC` flag gates the gates: they read the rows. Only the screens and the writers need the redesign build.

## Phase 6b: live events, who's taking them, emergency info for coaches (migration 329)

Tom said go on 6b, Dec 4 2026 (SPEC 2.7 F3, F6, F8). Rules: `src/lib/family/live.ts` and `rides.ts` (pure). Writers: `safety-server.ts` (the three settings, the round stamp) and `rides-server.ts` (`event_takers`). The settings ride the same route as 6a: `PATCH /api/guardian/athletes/[id]/safety` with `{ liveWatch }`, `{ liveLocation }` or `{ emergencyInfo }`.

**Who can watch live** (`athlete_family_settings.live_watch`: nobody | managers | fans; NULL = everyone, today's behaviour). It applies to a round the managed athlete STARTS, from the next one. `POST /api/group-posts` asks `liveStampFor`: for a restricted setting the round is created `participants_only` with `family_live_watch` and `family_live_restore` (what to go back to). Because the round really is participants-only, every reader that already honours visibility hides it with no change: RLS, realtime, the header count, `me_pulse`, the live list, media. The one app gate that lets more people in is the live page's data route, `GET /api/group-posts/[id]/scorecard`, through `familyRoundView`: Managers = any seat on the athlete; Fans only = a manager or an accepted fan; Nobody = only the players. A round the athlete made private is left as they made it. The trigger `family_live_restore` puts the visibility back when the round is completed or cancelled (four writers end a round; the trigger is the one place) and keeps it fixed while the round is live, so the athlete cannot open it up by editing it.

**Live location** (`live_location`: hidden | after; NULL = shown). Golf records no player GPS: "location" is the course. The stamp `family_live_location` rides the round. For a viewer who is not a player and not a manager, `stripScorecardLocation` removes the course, its coordinates, the weather and the title ("Golf round") from the scorecard payload, the live list's `course_name`, and `GET /api/group-posts/[id]`. Hidden: always. After the round: while it is live.

**"[Athlete] is live".** A guardian's Needs you item (`athlete_live`, from `readLiveRounds`): Watch opens `/live/<id>` when a manager may open it; at Nobody the card says only the players can see it.

**Who's taking them.** `event_takers` (one row per event and athlete: `taker_id`, or `asked_id`). A guardian or a helper with Schedule: `GET / POST /api/guardian/athletes/[id]/rides` (`take` | `ask` | `clear`). The event must be on the athlete's calendar (`loadEventForViewer`), which includes club and team events with no invite row. The line under each event on the Schedule tab: "[Name] is taking Maya" / "Who's taking Maya?" with I will, Ask [name], Not me. An event starting within 24 hours with nobody taking them makes a `ride_needed` item (helpers with Schedule see it); once someone is asked, the card is theirs alone. The one asked is belled (`carpool_update`). This sits beside carpool (139), which stays what it was: seats offered between families.

**Emergency info for coaches** (`athlete_family_settings.emergency_info`: never | during_events; default never). `GET / POST /api/calendar/events/[id]/emergency`. The caller must be staff who may schedule for the event's own org / team scope (`canScheduleForScope`), the event must be inside its window (one hour before the start to one hour after the end; no end = two hours long), and the athlete must be managed, set to During events, registered at that org, and on the event. GET lists names only. POST `{ profileId }` returns the emergency contact and medical notes from the newest registration and records `emergency_viewed` (who, which event) in the family's Recent. Everyone else, any other time: 404. This is the ONE door to medical notes wider than the registrar's (`manage_registration`, 162). The event modal shows the section to the coach in a redesign build.

**Known edges.**
- A setting applies to rounds started after it is saved; a round already live keeps its stamp.
- A restricted round does not appear in fans' Live lists; managers reach it from the card, fans from a link.
- Rounds someone ELSE starts with the athlete in them, sport events and live video broadcasts do not follow "who can watch live".
- Hidden hides the course on the live page and the round read; the post that goes to the feed after the round still names the course in its title.
- A fan let in by "Fans only" gets the page's data but not realtime score pushes (RLS still says participants only); the page refreshes on its own reads.
- A raw database read of a PUBLIC round's row still has the course in it (location-only settings do not change visibility).
- "Who's taking them" skips all-day events. The 24 hour card costs several reads per managed athlete (the org / team merge): redesign builds only.
- Emergency info needs a club registration with answers; an athlete with none is never listed.

## Phase 6c: weekly recap, review hints, recruiting share card, record export (migration 330)

Tom said go on 6c, Dec 4 2026 (SPEC 2.7 F4, F7, F9, F10). His decisions: hints read the caption only, with no AI; the export is a spreadsheet file (CSV) only. Rules: `src/lib/family/share-card.ts`, `hints.ts`, `record.ts` (pure). Server: `extras-server.ts`. Only the share card needs the database.

**Weekly recap.** `GET /api/guardian/athletes/[id]/recap` (any manager). The last seven days of a managed athlete, from what is already recorded: activities (activities not marked "only me", completed workouts, completed golf rounds), new bests (one per exercise whose week beats the history, by `prs.ts`; plus one when an 18-hole round is lower than every earlier one), published posts, and a photo from the newest of those posts. A week with nothing makes no card. The card sits on the family home under This week; "Open" goes to the athlete's profile. Read only: nothing is published. There is no Share button (told to Tom: sharing a child's week outward is a decision for later).

**Review hints.** `captionHints` matches the caption (or a held comment) against the athlete's own first and last name and school, and against the shape of a street address, a phone number and an email. Amber chip "Spotted: [thing]" with Show, which marks the words. Text only: no photo is read, nothing is sent anywhere, no AI. A hint never blocks and changes no decision. `pending-posts` now also returns the author's `school`.

**Recruiting share card** (`athlete_share_cards`, 330). Guardians only: `GET / POST { days: 7 | 30 | 90 } / DELETE /api/guardian/athletes/[id]/share-card`. One link at a time: a new one ends the old one. The link is shown once, when made; only the sha256 of its token is stored. The page is `/athlete/card/[token]` (open while the launch gate is up), fed by `GET /api/share-card/[token]`: no account, rate limited by IP, never cached, `noindex`. The card: name, photo, sport, school, class year, height, and the headline numbers a visitor to the athlete's public Stats would see (golf: the last ten completed rounds). No id, no handle, no way to message, follow or open the profile. Unknown, expired, turned off, locked (Lock now) or no longer managed: one 404, and the page says "This link has ended". It is separate from Recruiting status, which stays what it was. Making and ending a link are lines in Recent.

**Export record.** Managers screen, beside Recent, guardians only: `POST /api/guardian/athletes/[id]/record` returns a CSV (When, Area, Who, What), newest first: `consent_records` plus every `family_activity` row (approvals, control and manager changes, safety, schedule, emergency info views, share card links). Cells are escaped by `csvEscape` (a cell can never run as a formula). At most 5,000 rows, and the file says so past that. The export itself is a line in Recent. No PDF.

**Known edges.**
- The recap counts published posts only, and a new best needs earlier history to beat: a first lift or a first round is a baseline.
- The card names the athlete in full: that is the point of it, and the guardian is told before making the link. It shows only public-Stats numbers, so a private athlete's card can have few or none (golf rounds always count).
- A link survives Lock now (closed while locked, open again after) and ends for good at the handover.
- Hints cannot see a jersey, a street sign or a house number in a photo; the SPEC's photo hints are not built.
- Approvals made before Phase 5 (327) are not in the record: nothing wrote them down then.

## The bullet-proof round (Dec 8 2026)

Tom, Dec 7: make everything bullet proof, test what has no test, then the child's side. His decisions, Dec 8: the child is told plainly what a guardian does; a lock stops everything public; only a managed kid counts as a kid in chats. The plan is five PRs, safety first.

**PR 1a, migration 331: a browser cannot write the columns a route decides.** `group_posts` taught this in 329; `profiles` and `posts` had the same hole and it was wider. The rule, the columns and the reason are in the migration's header and `database/MIGRATIONS.md`. What it means for code: a route that must change `posts.status`, a managed athlete's safety settings, anyone's `supervision_state` or moderation state writes with the service role, after its own checks. A write with a user's session keeps the old value, silently. Proof: `e2e/guarded-columns.spec.ts` (direct table calls as the athlete, as the guardian, as an adult); the file's shape is pinned by `src/lib/__tests__/guarded-columns-331.test.ts`, which also reads `SUPERVISED_LOCKED_FIELDS` from `PUT /api/profile` so the two lists cannot drift.

**PR 1b: the rest of the safety list.** No migration.

- **Safety follows the data, not the switch.** `readLock`, `readFamilySafety`, `quietHoldFor`, `readRoundStamps`, the co-chat gates and `canViewProfile`'s lock check no longer look at `FEATURE_FAMILY_CONSOLE_V2`. With no rows the answer is what a switch-off build always gave; with rows they hold in every build. The switch only decides which SCREENS and settings routes exist. `e2e/family-safety-holds.spec.ts` runs in any build and writes the rows straight to the tables.
- **A lock cannot be undone sideways.** `applySafetyPatch` (the athlete PATCH, apply-to-all, the age preset, a Controls preset) and `applyControls` answer `locked`; allowing an Ask and agreeing to a waiting request (other than the unlock itself) answer 409 `account_locked`. Locking withdraws every waiting request, not only an earlier unlock.
- **A lock stops everything public** (Tom, Dec 8). A locked athlete's comment, new follow and calendar invite answer 403 `account_locked` (`ACCOUNT_LOCKED` in `safety.ts`); accepting a fan for a locked athlete is refused for the athlete and for a guardian. Posts stay held, as before. Unfollow, decline and every read still work.
- **The dial.** The press that locks ends with a click on a button that now reads "tap to unlock"; that click, and each repeat while Enter is held, is ignored (`lockedByThisPress`, cleared just after the release). A failed load shows a line and Retry (`data-family-safety-error`).
- **Only a managed kid is a kid** (Tom, Dec 8). `isKidAccount` takes `supervision_state`: a self-made account is an adult whatever birth date it typed, so "Chats with kids" never applies to it.
- **Emergency info.** The window opens only for an event made at least thirty minutes ago (`EMERGENCY_SETTLE_MS`). Counted from when it was made, not last changed: a coach who corrects the field mid-game must not lose the info. Known edge: moving an old event to now still opens it; every view is in Recent.
- **After the handover.** The safety route answers 404 (read) and 409 (write) for an athlete who is not managed, whoever asks; Recent answers 404; the seats that remain lose their abilities and label.
- **A managed athlete with no seat row.** `getProfileRole` answers null when `profile_access` has no self row; the posts and comments routes then read `supervision_state` so a missing row never means "free to publish".
- **Rate buckets**: `family-settings`, `family-lock`, `family-rides`, `family-share-card`, `family-record-export` (3 a day), `emergency-info`.

**PR 2a: correctness in the parent portal.** No migration.

- **A choice sticks.** The athlete page and the family home load by `user?.id`, never by the `user` object (sign-in can hand over two objects for one person, and each restarted the load). The athlete page counts the guardian's own changes (`edits`): a load that started before a change does not replace what is on screen. A failed save puts back only the fields it touched.
- **A fixed order.** `refreshManagedProfiles`, `GET /api/guardian/athletes` and the queue's roster are ordered `granted_at, profile_id`.
- **Needs you.** A forced refresh is never answered by a request older than one second: it waits and asks again, and every forced caller in between shares that one request. One key per card (`needKey`: kind, id, athlete), since siblings can share an id; several cards can be busy at once. Safety alerts sort first (SPEC 2.8).
- **Helpers.** `useAuth().isFamilyHelper` (read in the same request as the managed profiles) turns Needs you on for a helper who is not a `parent` account. `pending-posts` and `pending-comments` serve a helper with Approvals (`reviewableAthleteIds`).
- **Passwords.** One rule, `src/lib/auth/password-rule.ts` (`passwordProblem`, `PASSWORD_RULE`): eight characters and every class production's Auth asks for, shown under the field and checked on activate (BEFORE the single-use link is redeemed), athlete-claim, change-password, reset-password and Settings. A managed athlete's own change goes through `loginCandidates` and `storedPassword`, the spelling the sign-in route looks for.
- **Child login.** The handle lookup escapes `_` and `%`: an exact, case-insensitive match.
- **A section that failed says so.** `LoadFailed` (one line, Retry) for the managers panel, the share card, the athlete's own Controls and the Safety panel. Only the network, a 5xx or a 429 counts; 403 and 404 are answers and stay hidden. Rides and the weekly recap stay silent: the schedule and the home stand without them.
- **The managers panel** ignores a second tap in the same frame, never shows a change that was not sent, and words a request to unlock as one.

Still to build from the plan's PR 2: "both must agree" for turning the switch off, removing the other guardian, pre-approving coaches and turning quiet hours off; the helper cap in one statement; invite abilities only from rows a guardian set.

**Still open after 331:** a managed athlete can edit the caption or media of an already-approved post with a direct call (the approval is of a status, not of a version).

### PR 2b: "both must agree" has no way around it

With the switch on and a second guardian (`actionNeedsAgreement`), four more actions are a request to the other guardian, and nothing changes until they agree: turning the switch itself off, removing ANOTHER guardian, pre-approving club coaches, turning quiet hours off. Leaving yourself, removing a helper, setting or changing quiet hours, and "ask each time" never wait. The request is the same `control_agreements` row (`change`: `switchOff`, `removeGuardian` + `removeName`, `clubVerified`, `quietOff`); the route answers `{ ok: true, waiting: true, agreementId }`. On agree, `applyAgreed` runs the one writer for that kind, as the asker. Every sentence about a request is `agreementWords(change, requester, athlete, viewerIsTarget)` in `managers.ts`; the guardian being removed reads "wants to remove you". A seat's removal has one writer, `removeManagerSeat` (the route and an agreed request). One open request per athlete, as before: a newer one replaces it. While the account is locked only an unlock can be agreed to.

### PR 3a: the child's side (migration 332)

Tom (Dec 8 2026): tell them, plainly.

- **A notice for each guardian action.** `recordFamilyActivity` (the one writer of Recent) also tells the managed athlete: the words are `athleteNotice(kind, actor, detail)` in `src/lib/family/athlete-notice.ts` (zero imports, pinned). Told: locked, unlocked, quiet hours set / off, Controls changed (each row's new level, "Your own" never "Their own"), a guardian joined or declined a chat, who is taking them or no longer is, a share card link made or turned off, live and emergency settings, a manager added or removed. Never told: what the adults decide between themselves (requests to agree, "both must agree", abilities, exports, Ask-a-ride, coach pre-approval), and anything that already has its own notice (posts, comments, fans, asks, invites). Never in a notice: a note, a reason, message or post content. Type `family_notice` (migration 332, System tab). Not sent for the athlete's own action or to an account that is not managed.
- **A banner.** `ManagedBanner` on the feed, the athlete's profile and Messages, from `GET /api/profile/managed-state` (`private, no-store`; not behind the switch, because a lock and quiet hours hold in every build): "Locked by [Name]" with what is paused, or "Quiet hours until 7 am (Toronto time)". A lock wins. Re-read when the tab comes back. `ManagedWithStrip` also mounts on the feed (screen 12).
- **Signing in.** The form says "Password or PIN" and tells a username holder their guardian can reset it. A refused username sign-in is one sentence for every case (wrong PIN, no login yet, handed over, no such username).
- **No adult screens.** A managed athlete is never sent to `/onboarding`, never sees the get-started card, the made-up email, the Delete door (the route answers 403 before the password check) or "Start a club / league".
- Tests: `athlete-notice.test.ts`, `e2e/family-child.spec.ts` (two, as the child on a phone, any build), the safety test in `family-console-v2` reads the notices.
- **Honest words where the child acts.** The composer's slide reads "Sent to [Name] for an OK" when the post is held. A `rejected` post says whose "no" it was: a guardian's co-post the athlete turned down stays "You said not this one" after a reload (`data-post-rejected="by-athlete"`); the athlete's own post names the guardian and offers Delete.
- **Who is taking them.** `GET /api/profile/rides?eventIds=` gives a managed athlete the taker's first name for their own events (never who was only asked); `MyRideLine` shows "[Name] is taking you" on the event.
- **The shield in plain sight.** "Show this to my guardian" is a header button in every thread for a managed athlete (it was only a menu row).
- **The handover page** lists what changes before it happens: sign in with the email, Controls / quiet hours / approvals end, chats a guardian sits in become read-only, privacy settings stay.
- **Live rounds.** The notice states the setting in words ("Who can watch your live rounds: your fans only").
- Known edges, not built: the shield is not in the desktop chat dock (the full thread has it); the child's own round screen does not show the guardians' live limit (the notice and the stamp on the round carry it); a held comment's and a locked message's wording are the server's sentence shown as an error, not a designed state; the "Asked" pill's closing rules were not revisited.

## Where the family console meets public sites (notes for the website builder upgrade, Dec 8 2026)

Tom: the website builder is being upgraded; this phase writes down how the two connect and builds the family-side function. **Nothing on a public page was changed.**

**What already connects (found Dec 8 by reading the code, to be re-checked when the builder is upgraded):**
1. Names are masked on public pages (`src/lib/orgs/public-names.ts`).
2. Supervised athletes are left out of public member lists, standings, leaders and player pages.
3. Photo consent decides whether a managed athlete's picture may appear.
4. Registration for a managed athlete is done by the guardian.
5. Emergency info is shown to an event's coach only inside the event's window (Phase 6b).
6. Org announcements reach the guardians of managed members.
7. The recruiting share card is its own signed-out page (Phase 6c), `noindex`.

**What was missing, and what exists now on the family side:**
- *No guardian switch for public pages.* Now: Safety panel, "On public team pages: Initials only / Not shown" (`athlete_family_settings.public_listing`, migration 333). Hiding is immediate; showing again is a loosening and waits for the other guardian when "both must agree" is on. It is recorded in Recent (Safety) and the athlete is told.
- *A lock does not reach public pages.* Now: the function below answers `hidden` for a locked account (Tom: a lock stops everything public).
- *The console shows nowhere where the athlete appears publicly.* Still open; it needs the builder's own index of pages.

**The one function the builder calls:** `publicListingFor(admin, profileIds)` in `src/lib/family/public-listing-server.ts` (pure rule in `public-listing.ts`). For each id it answers `shown-masked` (today's behaviour) or `hidden` (leave the athlete off: rosters, standings, leaders, player pages, photo captions). Two reads for any number of ids, never throws, an unknown id is `shown-masked`. The upgrade wires it into the public data readers (`src/lib/org-sites/`); a unit test fails the day a public page starts reading it, so that this section is updated in the same change. Public pages are ISR: when the setting or a lock changes, the builder also needs to revalidate the org's pages the athlete is on (not built).
## The closing phase: live limits are per game, for every sport (Dec 8 2026, migration 333)

Tom: "It can't be just golf. It's game specific." The two settings (who can watch live, the place) are one rule for every sport; no wording names a sport (`live.test.ts` pins that).

- **A game the athlete starts** (any `group_posts` type since 333): the database stamps it as before (participants-only with a stamp, put back when it ends).
- **A shared game** (an event, a game or round someone else runs): the game stays as it is for everyone. While it is live, the athlete is left out of it for a viewer the setting does not allow: their row in the field and groups (`fetchSportEventView`), their stat line (`readRoundStats`), their card on a shared scorecard (`group-posts/[id]/scorecard`), their name in Live Now (`golf/live-now`). The athlete, their managers, everyone playing in the same game and the people running it always see them. Once the game is over they are in the result like everyone.
- **One reader**: `liveLimitsFor(admin, athleteIds, viewerId, players)` in `safety-server.ts`; the pure rule is `mayWatchLive`. An athlete with nothing set costs one read and is untouched. It holds in every build.
- **Live video**: a managed athlete's own live video follows the same watch setting (`listLiveVideos`).
- **The place after the game**: a card embedded in the feed or on a single post keeps a hidden place from someone who did not play (`scorecardForViewer`; "hidden" holds after the game, "after" only while live). The title becomes "Game" (or "[Sport] game" when the caller knows the sport).
- **An allowed fan or manager** can now open the athlete's own live game from the round page and sees it in Live Now (before: 404 and absent).
- `GET /api/profile/managed-state` carries `live: { watch, location }` when a limit is set.
- Not touched, on purpose: the event cards in Live Now (counts only, no names), a league game's link list (the card behind it applies the rule).
- Left open: the line on the athlete's own live screen that says what applies (the data is served, the line is not drawn yet); a finished game's stat totals on a public profile.
## The closing phase (Dec 8 2026, migration 333)

Tom's choices: quiet hours cover group chats; at "Heads up" a guardian is told when a new adult first messages the athlete; the athlete picks which chats carry on at the handover; live limits are per game for every sport.

### Chats

- **Quiet hours in a group.** A one-to-one chat and a co-chat keep the message row's own `quiet_for` / `deliver_after`. An ordinary group holds per member: the send route writes one `message_holds` row for each managed member whose quiet hours it is now (`quietHoldFor`, a guardian's message is never held). The held member does not see the message, it does not count as unread, and no bell rings, until `deliver_after`. Everyone else sees it at once. Turning quiet hours off and the handover delete the athlete's holds.
- **A hold is honoured by every build.** The thread read, the read policy, the unread count and the conversation list all skip a held message with no switch check.
- **"Heads up" for adults.** Nothing is held. The first time a new adult's message is allowed at this level, the guardians get one `chat_heads_up` ("[Adult] messaged [Athlete] for the first time", opens People). Once per athlete and adult, ever: the notice is the memory (its metadata names the pair); `approved_contacts` still means "someone approved". It is not a Needs-you card.
- **The handover.** On the confirm step the athlete sees the chats a guardian sits in (`GET /api/transfers/[id]/chats`, the athlete only, titles only) and ticks the ones to keep; the choice is saved with their confirm as `profile_transfers.keep_chats`, and only ids that are their open co-chats are kept. At the handover the guardian leaves every chat; a kept chat loses `cochat_for` and carries on as an ordinary chat; the rest are closed (read-only).

## Leftovers (Dec 9 2026, no migration)

- **Helper cap.** `helperCapFor(redesignOn)` is the one number (four, or two as before). Two claims can pass the room check at once, so after a seat is written `helperSeatHolds` reads the seats in the order granted: a seat past the cap is taken back, the link is re-opened, the answer is 409.
- **An invite dies with its sender's seat.** A claim is refused (410) when the guardian who sent the link is no longer a guardian of that athlete (`inviteSenderStillGuardian`). An invite with no sender on record is as before.
- **Share card.** A parked account (`deletion_requested_at`) answers nothing, like a locked one.
- **`getProfileRole`.** A failed lookup for one's own profile no longer answers `owner` for a managed athlete: their own row decides, and if that read fails too the answer is `supervised`.
- **Failed loads are said.** "Who's taking them" (`RidesLoadFailed` above the schedule) and the weekly recap show the shared `LoadFailed` with Retry.
- **One busy state.** The Controls panel and the page's own switches write the same three settings; each waits while the other saves (`held`, `onBusyChange`).
- **Asks.** An open Ask about a row is `withdrawn` when a guardian changes that row directly (`applyControls`); the athlete's view re-reads when they come back to the tab.
- **The shield in the desktop chat dock.** `useShowGuardian` gives `MiniChatWindow` the same confirm and the same door (`POST /api/messages/[id]/escalate`).
- **A locked comment is not an error.** `CommentSection` says "Comments are paused" in a calm card for the `account_locked` answer. A held comment already had its own chip. Not done: a locked athlete's refused MESSAGE still shows the route's own sentence (the lock closes messaging through `messaging_permission`, so the route has no `account_locked` answer to style).
- **The athlete's own live game** says what applies (`MyLiveLine` on `/live/[id]`, from `managed-state`; `myLiveLine` is the wording). Nothing for anyone else, nothing when no limit is set.

### Leftovers that needed the database (migration 334, Dec 9 2026)

- **A managed athlete's published post is not a browser's to rewrite.** `guard_post_content` (on `posts`) keeps the caption, tags, hashtags and location; `guard_post_media` (on `post_media`) skips an insert, update or delete. Same caller test as 331: only a browser session is held, silently; every app route that writes these already uses the service role.
- **The athlete's own edit follows the Posts level** (`PUT /api/posts`, `editGoesBackForReview`): a change to the words, hashtags or tagged people of a published post goes through `supervisedPostDecision` like a new post. Held = `pending_approval` and the guardians' card again (`metadata.edited`); Heads up = a `post_heads_up` "edited a post". A guardian's edit, the feed switch and an unchanged save do not.
- **Emergency info after a moved start.** `events.starts_at_changed_at` is stamped by the trigger `events_start_moved` (nobody sets it by hand); `emergencyWindowOpen` stays closed for thirty minutes after it.

### Weight suggestions in the gym (migration 338, Dec 10 2026)

- **One switch on the Controls screen, under the five rows** ("Gym · Weight suggestions"), off by default, a full guardian only. It is NOT a sixth level row: Close / Growing / Ready do not change it, "both must agree" does not apply to it, and a locked account refuses it like any Controls change. The value lives with the athlete's training settings (`training_settings.guardian_allows`; one writer, `setGuardianAllows` in `training-settings-server.ts`), and the rule it feeds is in `docs/specs/workouts-and-sessions.md` ("Who gets suggestions"). Each change is a `weight_suggestions` row in the safety feed and a `controls_changed` entry in the shared record; the athlete's notice says "Weight suggestions: allowed" or "off".

### The age on the profile (migration 339, Dec 10 2026)

- **A second switch of its own, under the first** ("Profile · Show age"), off by default, a full guardian only. Off: a visitor to the athlete's profile sees no age. On: a visitor who may see the profile sees the age as a number; the birth date is never sent to a visitor either way (the rule is in `docs/specs/workouts-and-sessions.md`, "the age"). Like the weight suggestions switch it is not a level row: the quick sets leave it alone, "both must agree" does not apply, a locked account refuses it, and it cannot be sent together with levels, a preset or the other switch. The value is `guardian_profile_switches.show_age` (a table of its own, service role only: a row in `athlete_controls` would read as "Controls saved"); one writer, `setGuardianShowsAge` in `src/lib/profiles/age-server.ts`. A failed read hides the age. Each change is a `show_age` row in the safety feed and a `controls_changed` entry in the shared record; the athlete's notice says "Your age: shown on your profile, as a number" or "hidden from visitors".

## Phase 7: the check before go-live (Dec 4 2026)

**Live on production since Dec 5 2026** (`NEXT_PUBLIC_FEATURE_FAMILY_CONSOLE_V2=1` for Production, every guardian). Rollback: remove the variable and redeploy. A managed athlete's stored password always passes production's policy (`storedPassword`, `loginCandidates` in `src/lib/supervised-credentials.ts`).

Everything from Phases 1 to 6 on one branch (`release/family-console`), checked together. What the check changed:

**The round stamp belongs to the database.** `group_posts` is writable from the browser by its creator, so a route cannot be what stamps a round or keeps the stamp. 329 now carries two triggers: `family_live_stamp` (BEFORE INSERT: a managed athlete's live golf round is stamped from `athlete_family_settings`, whoever inserts it) and `family_live_restore` (BEFORE UPDATE, every update: a browser can never change the three `family_live_*` columns; visibility is fixed while the round carries `family_live_restore`; it goes back when the round ends). "A browser" is a request whose JWT role is `authenticated` or `anon`. The app no longer stamps (`liveStampFor` and `roundStamp` are gone); `live.ts` keeps the readers' rules.

**A course kept back closes the row too.** With Live location at Hidden or After the round, the round is `participants_only` while live even when Everyone may watch (`family_live_watch` NULL with `family_live_restore = 'public'` means everyone, through the round's own gate, without the course). A public row is readable through a dozen doors (`/api/golf/scorecards`, the round list, feed embeds, PostgREST itself); only `GET /api/group-posts/[id]/scorecard` strips the course. Side effect: such a round is not in the Live lists while it is live.

**A guardian's ordinary membership is a seat that can end.** `afterLeave` re-judges a group when ANY member leaves or is removed, not only a seated guardian: if the athlete's guardian was an ordinary member (which counts as the seat) and is gone, the athlete's row is held again.

**The join door opens only a waiting chat.** `joinCoChat` / `declineCoChat` answer 404 unless the conversation is this athlete's co-chat, or the athlete's row is held, or a guardian is already seated for them. A guardian (or a helper with Chats) can no longer add themselves to any group the athlete is in, a kids-only group above all.

**Emergency info is for the athletes on that event.** The athlete must be a guest of the event or on the roster of the very team / division / club it is for (not "can see the event", which any club member can). The window counts at most twelve hours of an event, whatever end it carries.

**The handover ends the family's settings** (`src/lib/family/handover-server.ts`, called by `executeTransfer`, not behind the switch): a lock lifts with its snapshot put back, waiting messages are delivered, the settings row, Controls, pending asks and agreements, share links and rides are cleared. Before this a lock in force at the handover would have stayed with nobody able to lift it.

**The red safety card** has Review, Lock now (a link to the Controls tab's two-second hold; never one tap from a list) and Got it.

**Still different from the SPEC, on purpose (Tom's decisions):** the adult-chat rule holds at Together only, not Heads up (SPEC 2.4 says both); no photo hints; CSV only; no recap Share.

## Where Phase 1 differs from the SPEC, on purpose

- **Adult message request** is today's first-contact request (Approve / Deny); "Join" is Phase 4.
- **Tags** have no rule setting today: People shows "Tagged in" with remove.
- **Schedule tab** has the next two weeks with Decline and a link to Explore. Roster invites and photo consent stay in Needs you. "Who's taking them" and emergency info are Phase 6.
- **Lock now, share card, recap, quiet hours, hints, export** are Phase 6.

## Open before later phases

- SPEC 2.5 and 2.6 open decisions (the guardian cap, who counts as an adult, whether a non-guardian may hold Controls).
- Co-chat (Phase 4) seats a guardian in a thread; today's rule in code and docs is that a guardian never sees message content (`contact-roster.ts`, `risk-signals.ts`). That rule has to be restated before Phase 4.
- An accepted follow still approves a contact without the guardian (`first-contact.ts`), and a managed athlete can follow a public account on their own. Decide before Phase 4.
- (Closed Dec 3, PR #1686: adding people to a group thread now follows the direct-message rules.)

## The roster and the birth date (Tom, Dec 11 2026; #1760, no migration)

A view-only seat gets the child's age, never the birth date. `GET /api/guardian/athletes` shapes every row through `withRosterBirthFields` (`src/lib/family/roster-age.ts`) by the seat on THAT row:

- every row: `age` (whole years, `ageInYears`) and `dobKnown`;
- a full guardian's row only: `dob`.

The screens read the number (Family home, the old console, the athlete page and its hero); the registration wizard reads `dobKnown`. On a row without the date the athlete page takes the server's `deviations` list instead of comparing with the household policy in the browser. A seat's age ignores the "show age" switch (339): that switch is for visitors, and the Controls route already sent any seat the number. Pinned by `roster-age.test.ts` and the co-managers test in `e2e/family-console-v2.spec.ts`.

## Tests

`e2e/family-refusals.spec.ts` (`@smoke`): 31 family doors, each tried by someone signed out, a stranger, the athlete and a helper with no abilities; a refusal is 401, 403 or 404, and the athlete's rows are byte-for-byte the same afterwards. The athlete may read their own `safety`, `controls` and `recap` (settings about them); a helper may set their own alerts. The CI smoke build has the switch on, as Production does.

`src/lib/family/__tests__/family-rules.test.ts` (count, ring, dial, deck). `controls.test.ts` (levels, presets, kid or adult, Ask, what each level does). `copost.test.ts` (the switch, who answers, the wording, and the server path pinned: no tag rows while waiting, one writer). `e2e/family-console-v2.spec.ts` (`@mobile`; skips unless the flag is on in the build). The existing guardian specs run with the flag off and are unchanged.
