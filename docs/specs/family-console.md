# Family console redesign (Convention 62)

**Source.** Tom's design export of December 3, 2026, kept verbatim in `docs/family-console/` (`SPEC.txt`, `BUILD-GUIDE.txt`, 24 images, the mockup files). Six phases; this file records what is BUILT and the rules it follows. Phase 1 is built; phases 2 to 6 are not.

## The rules

1. **One flag.** `FEATURE_FAMILY_CONSOLE_V2` (`NEXT_PUBLIC_FEATURE_FAMILY_CONSOLE_V2=1`, and it only reads together with `FEATURE_GUARDIAN_PROFILES`). Off in production, CI and `.env.local`. Off means today's console exactly. It is a surface switch and never gates a safety behaviour (the flag doctrine in `src/lib/features.ts`).
2. **Same URLs.** The redesign replaces screens at the routes that already exist (`/app/guardian`, `/app/guardian/athlete/[id]`, `/app/guardian/add-athlete`, `/consent/[id]`, `/credentials/[id]`, `/app/transfer/[id]`), so the tab-bar, chat-dock and sign-in destination rules keep holding. The one new route is `/app/guardian/review`; with the flag off it redirects to `/app/guardian/approvals`.
3. **One implementation of every action.** The new screens send the requests the old ones send (`src/components/family/queue-actions.ts` is the list). No route handler changed in Phase 1 and there is no migration.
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

## Where Phase 1 differs from the SPEC, on purpose

- **Post as stays.** "Post with [Athlete]" and removing "Post as" are Phase 3; the plate button is today's Post as and the yellow bar is unchanged.
- **No Quick set yet.** Close / Growing / Ready, "All controls" and Ask are Phase 2. The Controls tab shows the four settings that exist (who sees, who can message, comments, recruiting); a plate shows SETUP or Private / Public.
- **Adult message request** is today's first-contact request (Approve / Deny); "Join" is Phase 4.
- **Tags** have no rule setting today: People shows "Tagged in" with remove.
- **Schedule tab** has the next two weeks with Decline and a link to Explore. Roster invites and photo consent stay in Needs you. "Who's taking them" and emergency info are Phase 6.
- **Lock now, share card, recap, quiet hours, hints, export** are Phase 6.

## Open before later phases

- SPEC 2.5 and 2.6 open decisions (the guardian cap, who counts as an adult, whether a non-guardian may hold Controls).
- Co-chat (Phase 4) seats a guardian in a thread; today's rule in code and docs is that a guardian never sees message content (`contact-roster.ts`, `risk-signals.ts`). That rule has to be restated before Phase 4.
- `POST /api/messages/[conversationId]/participants` adds people to a group thread with no block, who-can-message or supervised check, and the first-message hold covers direct threads only. Found Dec 3, not fixed in Phase 1.

## Tests

`src/lib/family/__tests__/family-rules.test.ts` (count, ring, dial, deck). `e2e/family-console-v2.spec.ts` (`@mobile`; skips unless the flag is on in the build). The existing guardian specs run with the flag off and are unchanged.
