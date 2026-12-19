# Website setup, sections and site admin

> Tom's design, exported 19 December 2026 ("Edge Athlete Website Design"). The two written specs are kept beside this file, word for word: `site-setup-design/setup-and-admin-spec-v2.txt` (8 Dec 2026, **the current one, build from it**) and `site-setup-design/golf-website-builder-spec-v3.txt` (3 Dec 2026, still valid for the public golf pages, the any-size rules and guests; its block builder is parked). The mockup screens are in the zip on Tom's Desktop; they are reference for layout and wording, never app code.
>
> This file says what is BUILT and how it differs from the written spec. Read `site-builder.md` (Convention 12) first: the setup writes through the same draft, the same reducer and the same module rows.

## The program, in order

| Step | What | State |
| --- | --- | --- |
| 1 | The five-step setup for golf, the phone notice | **built Dec 19 2026** (below) |
| 2 | Sections as the only layout control: the home page built from the sections that are on, in list order; the drag-and-resize editor parked | **first part built Dec 19 2026** (below); the editor is still open |
| 3 | Address: the new rule, suggestions, an old address forwards for 12 months | **changing and forwarding built Dec 19 2026** (migration 350, below); the rule itself (dropping the city) waits for Tom |
| 4 | Forms and entries; Site admin Home, Registrations, Forms; the notification settings of setup step 5 | **Site admin Home built Dec 19 2026** over the lists the app already keeps (below, zero DDL); Registrations, Forms and the form questions wait for Tom's answer on the tables |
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

## Step 2, first part: the site follows the section list (Dec 19 2026, zero DDL)

- **Order.** The setup writes one more draft action, `set_module_order` (new; `snapshot.ts`, `validate.ts`): the modules take the section list's order (a section's modules stay together), every other module follows in the order it had, the hero stays first. Only the rows' order moves: the header's labels and the custom pages' places are untouched. A site that was never arranged in the editor renders its home page from the rows (`seeds.ts seedLayout`), so its home blocks and its menu are both in list order. A site WITH a stored arrangement keeps that arrangement on Home; its menu takes the list order.
- **More.** On a sport that is on the section model (`setupReadyFor`), the md+ link row shows Home and six links and folds the rest under More (`src/lib/org-sites/nav-more.ts`, pure; `SiteNav.tsx`). One link is never folded alone. The phone menu lists every link, as before. Every other sport's row is unchanged.
- **The Player page is shared.** `/players/[handle]` exists while Stats (`standings`) OR Members is on (`require-module.ts requireAnySiteModule`); before, turning Stats off took the Player page away from a Members-only site.
- **The doors.** On a golf site "Edit site" (the setup) is the first door and "Open the editor →" the second.

**Not done in step 2, and why.** The editor is not closed. It is still the only place to write the cover's words, news posts, sponsors, documents and custom pages; closing it before the site admin of step 4 exists would leave those with no door. A site already arranged in the editor keeps its arrangement until Tom says what should happen to it. The public names of two sections still differ from the setup's ("Gallery" and "Courses" on the site, "Photos" and "Where we play" in the setup).

## Step 3, first part: changing the address (Dec 19 2026, migration 350)

- **The table.** `org_site_old_addresses` (350): one row per address a site has LEFT (`subdomain` the key, `site_id`, `retired_at`, `reserved_until`, `retired_by`). Service role only; RLS on, no policies. It is also the record of who changed the address and when (no authority-log action exists for it).
- **The rules** are pure, `src/lib/org-sites/address-change.ts` (pinned by its test): kept for 12 months (`reservedUntil`); closed to every other organization while kept, always open to the site that left it (`oldAddressBlocks`); a site keeps at most THREE old addresses at a time (`ADDRESS_HELD_MAX` — without a ceiling a site could collect addresses by changing again and again).
- **One writer and reader,** `src/lib/org-sites/address-server.ts`. `POST /api/{leagues,clubs}/[id]/site/address` (`manage_org`, the `org-site` bucket) passes the SAME availability and identity rules a new site's address passes (`server.ts slugAvailability`, `slug-policy.ts judgeSlug`), keeps the address being left, frees the row of the one being taken, then moves the site (the unique index on the address is the last word on "taken"; a failed move takes the kept row back). Both addresses' caches are purged.
- **Availability everywhere.** `slugAvailability`, the ideas (`slugOptionsGET`) and `mintSubdomain` read the old addresses: another site's kept address is "taken". An organization that has a site is asking about a change, so its own old addresses read free.
- **Forwarding.** `/org/[slug]/layout.tsx`: when no live site has the address, `getCachedForward` (same `org-site:{slug}` tag) answers the current address of the live site that left it and the layout answers a permanent redirect to that site's HOME. A layout cannot see the rest of the path, so a deep link under an old address lands on the new home page. A draft site's old address does not forward (it has no public page). An address keeps forwarding after the 12 months until somebody else takes it.
- **The door.** The setup's Address step on a site that exists: the owner sees "Change address"; the field unlocks with the ideas and the same lamp; "Use this address" changes it AT ONCE (the address is not part of the draft) and says so; "Keep my address" backs out.
- **Safe before 350 runs:** every read treats the missing table as "no old address"; the change answers 503 "not available yet".

**Not done in step 3.** The address rule is unchanged: it must still carry the organization's own identity (`slug-policy.ts`). The spec drops the city; that undoes the anti-squatting rule Tom asked for, so it waits for his answer. The spec's extra reserved words and the block list for well-known leagues and brands are not added. The redirect is a 308 (Next's permanent redirect), not a 301.

## Step 4, first part: site admin, Home (Dec 19 2026, zero DDL)

**What was already there.** The written spec asks for two new tables (`site_forms`, `form_entries`). The app already keeps all three lists, each with one writer, its own gate and its own bell: registrations (`registrations` + `memberships.status`, `registration-server.ts`, `manage_registration`), requests to join (`org_join_requests`, `join-requests-server.ts`, `manage_membership`) and messages from the site's contact and interest forms (`org_site_form_submissions`, `forms-server.ts`, `manage_site`). A second set of tables for the same facts would break "one writer per fact", so this part builds the SCREEN over the lists that exist and stores nothing new.

- **Where.** `/app/org/[side]/[id]/site/admin` (`src/components/site-admin/SiteAdminHome.tsx`). Door: "Site admin" in the console's Website section, on a sport that is on the section model.
- **The top bar:** the site's name, a Live or Offline lamp, the address with Copy, "Edit site" (the setup), "View site" when it is live.
- **The four tiles:** Waiting for you (amber when above zero), Registered (when the viewer reads registrations; otherwise "On the roster"), Members, Visitors this week (`site/stats?days=7`). A number the viewer may not read shows a dash.
- **Needs you,** newest first (`src/lib/site-admin/needs-you.ts`, pure, pinned by its test): a request to join (Decline asks first and names what happens; Approve), an unread message (Read marks it read and shows all of it and the address to answer; it stays on the list until the page is left), a registration nobody has looked at (Open → the console's Registrations, where placing needs a team). Empty: "Nothing is waiting".
- **Roles.** The screen reads each list through the route the console uses, so every gate is the existing one; a list the viewer may not read is absent. The site read is the door (`manage_site`): without it the screen says who it is for.
- **Calls.** Seven reads on open, in parallel; each act is the one existing write.

### Step 4, second part: Lists (Dec 19 2026, zero DDL)

Tom, asked whether to add the spec's two tables or extend the lists that exist: "keep going". I took that as the recommended option, the lists that exist; he has not said so in words.

- **The frame.** `SiteAdminFrame.tsx` holds the door, the top bar and the menu (Home, Lists, Console); Home and Lists sit inside it.
- **Lists,** `/app/org/[side]/[id]/site/admin/lists` (`SiteAdminLists.tsx`): one tab per list the viewer may read — Messages, Requests to join, Sign ups. Rows are stacked blocks, not a wide table, so one layout serves 390 px and a laptop.
- **Messages:** chips All / New / Read / Archived with counts; Mark read, Archive, Restore (the existing PATCH); the sender's address is a mail link; the retention line is shown. **Requests to join:** Approve, Decline (asks first). **Sign ups:** chips All / New / Being looked at / Placed / Left; "Open" goes to the console, where a player is placed on a team. No date of birth is shown.
- **Download list:** Messages are written in the browser from what the admin is looking at (`lists.ts messagesCsv`); a cell a spreadsheet would run as a formula gets a leading apostrophe, because strangers typed these words into a public form. Sign ups use the existing registrar download.
- The filters, counts and the download are pure (`src/lib/site-admin/lists.ts`, pinned by its test).

**Not done, and why.** The spec's menu items Forms, Emails, Team, People and Sections have no screen yet. The Forms screen (questions with switches, "Your own question", open or closed, "I approve each sign up") and a Volunteer form: these need Tom's answer first — new tables as written, or the existing three lists extended. `/club-name/admin` does not forward here. "Guest joined: Check" waits for guests (step 6). Emails wait for the sending domain.

### Tests

`src/lib/site-admin/__tests__/needs-you.test.ts`; `e2e/org-site-admin.spec.ts` (`@mobile`, 390 px: the console door, the bar, the tiles, Read, Decline backed out of, Approve and the member row, nothing waiting after a reload, Edit site, a member who does not run the site refused; and the Lists tab: the chips' counts, Mark read, Archive, Restore, the downloaded file's lines). `src/lib/site-admin/__tests__/lists.test.ts`.

`src/lib/org-sites/__tests__/address-change.test.ts`; `e2e/org-site-address-change.spec.ts` (the Address step at 1280 px and 390 px, the row, the forward and its status, another club refused on the ideas and on create, going back, the same address twice, a stranger refused).

`src/lib/org-sites/__tests__/nav-more.test.ts`; the order in `setup.test.ts`; `e2e/org-site-section-list.spec.ts` (`@mobile`: the setup through its API with every section on, the draft's order, then the live site at 1280 px — Home and six, More opens inside the screen and its link works — and at 375 px, the whole list in the Menu).

`src/lib/site-builder/__tests__/setup.test.ts` (the list, the count, the colours against the readability rule, the actions through the real reducer and schema, the second colour's carry-over). `e2e/org-site-start.spec.ts`: a golf club on a phone (`@mobile`: the welcome card, the notice once, Edit site, Save, the draft's modules and theme, nothing live) and a golf club with no site on a laptop (the console door, side by side, Reserved refused, the tree's count, Create my site, the draft site). They replace the two golf welcome-gallery tests.
