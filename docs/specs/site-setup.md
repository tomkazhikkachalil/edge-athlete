# Website setup, sections and site admin

> Tom's design, exported 19 December 2026 ("Edge Athlete Website Design"). The two written specs are kept beside this file, word for word: `site-setup-design/setup-and-admin-spec-v2.txt` (8 Dec 2026, **the current one, build from it**) and `site-setup-design/golf-website-builder-spec-v3.txt` (3 Dec 2026, still valid for the public golf pages, the any-size rules and guests; its block builder is parked). The mockup screens are in the zip on Tom's Desktop; they are reference for layout and wording, never app code.
>
> This file says what is BUILT and how it differs from the written spec. Read `site-builder.md` (Convention 12) first: the setup writes through the same draft, the same reducer and the same module rows.

## The program, in order

| Step | What | State |
| --- | --- | --- |
| 1 | The five-step setup for golf, the phone notice | **built Dec 19 2026** (below) |
| 2 | Sections as the only layout control: the home page built from the sections that are on, in list order; the drag-and-resize editor parked | not started |
| 3 | Address: the new rule, suggestions, an old address forwards for 12 months | not started (migration) |
| 4 | Forms and entries; Site admin Home, Registrations, Forms; the notification settings of setup step 5 | not started (migration) |
| 5 | Team and permissions (nine switches, role presets, a log) | not started (migration) |
| 6 | Guests and the People screen | not started (migration) |
| 7 | Venues as shared records; Tournament, Tee times, Hole, Album pages | not started (migration) |
| 8 | Emails | waits for the sending domain |

## Step 1 as built: the five-step setup (Dec 19 2026, zero DDL)

**Where.** `/app/org/[side]/[id]/site/setup` (`src/components/site-setup/SiteSetup.tsx`, `SetupPreview.tsx`). Doors: the console's Website section ("Create your site" when a golf organization has no site, "Edit site" when it has one) and the console's `?welcome=1` card, which for golf opens the setup in place of the twelve-design gallery. Every other sport keeps the console's address card and the gallery until its section list exists (`setup.ts SETUP_READY_SPORTS`).

**The rules are one pure file,** `src/lib/site-builder/setup.ts` (type-only imports, pinned by `__tests__/setup.test.ts`): the five steps, the golf section list, the colours, the page count, and `setupActions`, the draft actions one setup writes. The screen and the server both read it.

**One write.** `POST /api/{leagues,clubs}/[id]/site/setup` (`src/lib/orgs/routes/site-setup.ts` → `src/lib/org-sites/setup-server.ts`). It makes the site when there is none (through `siteCreatePOST`, so the address rules are today's: format, reserved, taken, the identity policy), then applies every switch and the look to the DRAFT as one write (`revisions-server.ts applyDraftActions`: the reducer over a list, one rev). Nothing goes live. Making a site is `manage_org`; running the setup on a site that exists is `manage_site`. One call per setup against the `org-site` bucket (30 an hour).

**A site that exists** opens the same screen as "Edit site": the address is locked, the switches read the module rows, the colours read the theme, and the button is Save. An organization made by the wizard already has a site (`pending-org.ts`), so the wizard's owner always meets this state.

**Steps.**
1. *Sport.* The organization's sport is lit; every sport without a list reads "Soon". Type shows the organization's own kind. One design per sport ("Golf Classic": the serif heading face).
2. *Address.* Name (stored as the theme's `wordmark` only when it differs from the organization's name), the address with a lamp (Free / Taken / Reserved / Not allowed, checked as typed through `slug-options`), the ideas as chips.
3. *Look.* Logo and cover photo (held in the browser and uploaded after the site exists: they need its id), main colour, second colour, Dark or Light.
4. *Sections.* One gold switch per section; the right side is the page tree and its count.
5. *Admin.* The person setting up, and "Add admin" by email for the owner (the existing staff invite, role admin).

**The golf section list** (the switch → the site modules it turns on and off together → its pages):

| Section | Modules | Pages | New site |
| --- | --- | --- | --- |
| Schedule | `schedule` | Schedule, Round | on |
| Stats | `standings`, `leaders`, `divisions` | Standings, Stat leaders, Player | on |
| Media | `gallery` | Photos | on |
| Announcements | `news` | News, Post | off |
| Members | `members` | Directory, Player | off |
| Venues | `courses`, `venues` | Where we play, Course | on |
| Sponsors | `sponsors` | on Home | off |
| Registration | `register` | on Home | on |
| Contact | `contact` | on Home | off |

A section is on when its FIRST module is. The setup turns off the modules golf has no section for (`teams`, `staff`, `affiliations`, `documents`); the rows stay. Every toggleable module is owned by exactly one section or is in that off list (pinned by test).

**The second colour** is a new theme token, `second` (no DDL: `theme_token_set` is jsonb). It fills the cover and the header band through `--org-cover`; buttons and links never read it. It carries over a theme save that does not name it and clears on `null`, like `appearance`. The same luminance ceiling as the accent (white text sits on it).

**The phone notice** ("Best on a bigger screen") shows once per organization per browser under 768 px (`localStorage`), then the steps stack and the preview opens from a Preview button.

### Where step 1 differs from the written spec

- **Pages are the pages that exist.** Tee times, Tournament, Album, Photo or clip, Hole, the Register form pages and Message sent are not built, so they are not listed and not counted; the Tournaments section is not in the list. A new golf site reads 9 pages, not 19. They join the list when step 7 builds them.
- **No "Form" tag yet.** Registration and Contact are today's home blocks. The tag arrives with the forms of step 4.
- **The main colours are darker than the mockup's.** The mockup's eight are too light for white button text under the site's readability rule (`ACCENT_MAX_LUMINANCE`), which the spec says to keep. Same eight names, darker values.
- **No "Player pictures: Photos or Initials".** Public pages show no player photos today (`public-data.ts` never carries an avatar), so the switch would do nothing. It arrives with player photos.
- **Type is not a choice.** An organization is a club or a league; Group and Event are shown and cannot be picked.
- **Step 5 has admins only.** "Send notifications to", "Email me when" and "I approve each sign up" need the tables of step 4 and the emails of step 8.
- **"Copy the link" on the phone notice,** not "Email me the link": no mail is sent until the sending domain exists.
- **After "Create my site" the owner lands on the console's Website section.** Site admin is step 4.
- **The preview is a sketch** of the arrangement in the chosen colours. It draws no player, score or date.
- **The address rule is today's** (it must carry the organization's own identity). Dropping the city is step 3 and is still Tom's open decision.

### Tests

`src/lib/site-builder/__tests__/setup.test.ts` (the list, the count, the colours against the readability rule, the actions through the real reducer and schema, the second colour's carry-over). `e2e/org-site-start.spec.ts`: a golf club on a phone (`@mobile`: the welcome card, the notice once, Edit site, Save, the draft's modules and theme, nothing live) and a golf club with no site on a laptop (the console door, side by side, Reserved refused, the tree's count, Create my site, the draft site). They replace the two golf welcome-gallery tests.
