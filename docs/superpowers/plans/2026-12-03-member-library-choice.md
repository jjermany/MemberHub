# Member Library Choice Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Members choose which media libraries they get (from what the admin marks Available), invites are created from those picks, and Silo members can change them later.

**Architecture:** A new `server/services/member-libraries.js` owns the per-provider library catalog (settings) and per-member picks (donor column) and exposes one resolver every invite path uses. Providers gain library listing and (Silo) account library updates. Member-triggered invites wait until the member has chosen; saving picks triggers the invite.

**Tech Stack:** Node/Express, better-sqlite3, node:test, vanilla JS frontend, Playwright for browser checks.

**Spec:** `docs/superpowers/specs/2026-12-03-member-library-choice-design.md`

## Global Constraints

- Catalog visibility values: `available` | `hidden`. New libraries default to `hidden` once a catalog exists; first build marks libraries in the old default selection (or all, if it was empty) `available`.
- Never send an empty library list to a provider: resolver returns `undefined` instead.
- A library the member already picked stays allowed after it is hidden; members cannot add hidden libraries themselves; admin saves of hidden ids are grants.
- Library changes after the invite exists: Silo only (`canChangeLibrariesLater('silo') === true`, Plex false).
- Silo invitation creation is never retried; `PUT /admin/users/{id}` may retry once on 412.
- Members see library names (and type icons), never ids.
- Pre-feature members (`library_selection` NULL with an invite on record or `hadPreexistingAccess`) are never re-invited or changed.
- UI uses existing tokens (`--color-accent*`, `--color-accent-rgb`), works in light/dark, keyboard accessible, no mobile overflow.

## Review Focus

1. A paid member who never picks libraries: webhook skips the invite, dashboard shows "Choose your libraries to get your invite"; saving picks creates it. (Task 4 test)
2. A picked library deleted on the server: invite still succeeds with the rest; all picks gone → defaults. (Task 2 test)
3. Admin hides a library members already have: their next save keeps it unless they untick it. (Task 2 test)
4. Catalog never loaded when the first invite fires: built lazily; if the provider call fails the invite proceeds with provider defaults. (Task 2 test)
5. Silo account is an admin/owner, or doesn't exist yet, when the admin edits a member's libraries: 409 / stored-not-applied responses. (Task 5 test)

---

### Task 1: Storage — donor picks column and catalog settings keys

**Files:**
- Modify: `server/db.js` (new `ensureDonorLibrarySelectionColumn`, `mapDonor`, `setDonorLibrarySelection`, export)
- Modify: `server/state/settings.js` (`plex.libraryCatalog: ''`, `silo.libraryCatalog: ''` defaults)
- Test: `server/services/member-libraries.test.js` (created in Task 2; this task's checks ride along there)

**Interfaces:**
- Produces: `donor.librarySelection` → parsed object or `null`; `setDonorLibrarySelection(donorId, selectionObjectOrNull) -> donor`.
- Selection shape: `{ plex?: string[], silo?: string[], grants?: { plex?: string[], silo?: string[] }, chosenAt?: { plex?: ISO, silo?: ISO } }`.

- [ ] Add column `library_selection TEXT` via the `PRAGMA table_info` / `ALTER TABLE` pattern of `ensureDonorPendingEmailColumn`; register it with the other ensure* calls.
- [ ] `mapDonor`: `librarySelection` = parsed JSON or `null` (invalid JSON → `null`).
- [ ] `setDonorLibrarySelection`: `UPDATE donors SET library_selection = ?, updated_at = CURRENT_TIMESTAMP` (stringify, `null` clears), returns mapped donor.
- [ ] Settings defaults: `libraryCatalog: ''` in `plex` and `silo` groups (stored as JSON string; unknown-key stripping already handled by normalizeGroup).

### Task 2: member-libraries service

**Files:**
- Create: `server/services/member-libraries.js`
- Create: `server/services/member-libraries.test.js`

**Interfaces:**
- Consumes: Task 1; `mediaServer.getProviderById(id)`; provider `listLibraries()` (Task 3).
- Produces:
  - `getCatalog(providerId) -> Array<{id,title,type,visibility}>` (parsed setting, `[]` if none)
  - `refreshCatalog(providerId) -> Promise<catalog>` (live list merged per Global Constraints; drops vanished; saves)
  - `ensureCatalog(providerId) -> Promise<catalog>` (returns saved catalog, else `refreshCatalog`; on error logs and returns `[]`)
  - `setVisibility(providerId, { [id]: 'available'|'hidden' }) -> catalog`
  - `countMembersByLibrary(providerId) -> { [id]: number }`
  - `hasChosen(donor, providerId) -> boolean`
  - `needsLibraryChoice(donor, providerId) -> boolean` — `!hasChosen && !donor.hadPreexistingAccess && listInvitesForDonor(donor.id).length === 0`
  - `resolveMemberLibraries(donor, providerId) -> Promise<string[]|undefined>` (spec §2, using `ensureCatalog`)
  - `getMemberLibraryOptions(donor, providerId, { includeHidden=false }) -> Promise<Array<{id,title,type,selected,grantedByAdmin,hidden}>>`
  - `saveMemberPicks(donor, providerId, ids, { byAdmin=false }) -> donor` — validates (≥1, allowed set; admin may include hidden → recorded in `grants`), sets `chosenAt[providerId]`. Throws `Error` with `statusCode` 400 on invalid.
  - `mapPicks(donor, fromId, toId) -> string[]` (case-insensitive title match between catalogs)

- [ ] Write tests: catalog first build from old selection (`plex.librarySectionIds='1,3'` → 1,3 available, 2 hidden; empty → all available); later refresh adds new library as `hidden` and drops vanished; resolver defaults to all available when never chosen; drops deleted ids; keeps a picked-then-hidden id; empty after sanitizing → available defaults; all hidden → `undefined`; lazy catalog build when setting empty and provider call fails → `undefined`; `saveMemberPicks` rejects `[]` and unknown/hidden ids for members, accepts hidden for admin and records grant; `mapPicks` maps "Movies"→"movies".
- [ ] Run `node --test server/services/member-libraries.test.js` → fails.
- [ ] Implement the service.
- [ ] Run → passes. Commit.

### Task 3: Provider support

**Files:**
- Modify: `server/services/silo.js`, `server/services/plex.js`, `server/services/media-server.js`
- Test: `server/services/silo.test.js`

**Interfaces:**
- Produces:
  - `silo.listLibraries(settings?) -> Promise<Array<{id,title,type}>>` (`GET /libraries`; reuse verifyConnection parsing)
  - `silo.createInvite({ email, libraryIds })` — `libraryIds` (array) overrides settings; existing-account path calls `setUserLibraries` when `libraryIds` given
  - `silo.setUserLibraries({ email, plexAccountId }, libraryIds) -> Promise<{success, reason?, notFound?, notManaged?}>` — resolve account (same lookup as revoke), refuse non-managed, PUT `{library_ids}` with If-Match, one retry on 412
  - `silo.getUserLibraries({ email, plexAccountId }) -> Promise<string[]|null>` (`library_ids` ?? `effective_policy.library_ids`; `null` = every library)
  - `plex.listLibraries(settings?) -> Promise<Array<{id,title,type}>>` (wrap `fetchLibrarySections`; type `undefined` if absent)
  - `mediaServer.canChangeLibrariesLater(id = active) -> boolean` (silo only)
- [ ] Tests (fetch mocked like existing silo tests): createInvite sends `library_ids` from argument; existing disabled account re-enabled and libraries PUT; setUserLibraries sends If-Match and body, retries once on 412, refuses admin; getUserLibraries falls back to effective policy.
- [ ] Implement; run `node --test server/services/silo.test.js` → pass. Commit.

### Task 4: Invite paths use picks; member-triggered invites wait

**Files:**
- Modify: `server/routes/webhook.js` (`ensureInviteForActiveDonor`; export it)
- Modify: `server/routes/customer.js` (`ensureCourtesyPlexAccess` export via module property, `POST /trial`)
- Modify: `server/routes/admin.js` (`POST /subscribers/:id/invite`, `createTrialExtensionInvite`)
- Create: `server/services/member-invites.js` — `inviteMemberIfReady(donor) -> Promise<{invited:boolean, reason?:string}>`
- Test: `server/routes/webhook.revoke.test.js` (rename not needed; add tests), `server/routes/customer.test.js`, `server/routes/admin.test.js` (update `deepEqual` payloads)

**Interfaces:**
- Consumes: `resolveMemberLibraries`, `needsLibraryChoice` (Task 2).
- Every `createInvite` call adds `librarySectionIds: libs` (Plex) — pass the same array as `libraryIds` too so Silo reads it: call shape `{ email, friendlyName, invitedId, librarySectionIds: libs, libraryIds: libs }`.
- `inviteMemberIfReady`: courtesy → `ensureCourtesyPlexAccess`; status `active` → `ensureInviteForActiveDonor`; else `{invited:false, reason:'not_entitled'}`. Lazy-require the route modules to avoid cycles.
- [ ] Tests: webhook payment for active donor with `needsLibraryChoice` → no createInvite, event `invite.auto.skipped` reason `libraries_not_chosen`; after picks saved → createInvite called with `librarySectionIds` = picks; `/customer/trial` without picks → 409 `{ needsLibraries: true }`; admin invite passes resolved defaults.
- [ ] Implement gates (member-triggered only) and pass libraries on all paths.
- [ ] `npm test` → all pass. Commit.

### Task 5: Endpoints

**Files:**
- Modify: `server/routes/admin.js`, `server/routes/customer.js`, `server/routes/share.js`
- Test: `server/routes/admin.test.js`, `server/routes/customer.test.js`

**Interfaces:**
- Admin: `GET /api/admin/media-server/libraries?provider=` → `{ provider, catalog:[{...,members}] }` (calls `refreshCatalog`; on provider error returns saved catalog + `warning`); `PUT /api/admin/media-server/libraries` `{ provider, visibility }` → `{ catalog, stillHeldBy: {id: n} }`; `GET/PUT /api/admin/subscribers/:id/libraries` → `{ provider, chosen, options }` / PUT `{ libraryIds }` → `{ options, applied, message }` (Silo apply via `setUserLibraries`; not found → `applied:false` "Saved. Applies when their invite is created."; notManaged → 409; push error → 502 with picks saved).
- Member: `GET /customer/libraries` → `{ provider, canChangeLater, needsChoice, options }`; `PUT /customer/libraries` `{ libraryIds }` → saves; if member already has server access and `canChangeLater` → `setUserLibraries`; then `inviteMemberIfReady`; returns `{ options, applied, invited, message }`. Plex with an existing invite → 409 "Libraries are set when your invite is created."
- Share: `GET/PUT /api/share/:token/libraries` same payloads, auth = share session token check used by `/:token/account`, donor required.
- Dashboard and share responses gain `libraries: { needsChoice, canChangeLater }`.
- [ ] Tests for the five Review Focus #5 responses, member validation (empty → 400, hidden id → 400), PUT triggering invite for an active member without one.
- [ ] Implement; `npm test` → pass. Commit.

### Task 6: Admin UI — catalog and subscriber libraries

**Files:**
- Modify: `public/index.html` (replace Plex `.library-selector[data-library-picker]` and Silo `fieldset.silo-library-picker` with one `[data-library-catalog]` container per provider form; Libraries section in `#donor-detail` before "Access and setup links")
- Modify: `public/admin.js` (`renderLibraryCatalog(provider)`, `loadLibraryCatalog(provider)`, visibility toggle handler, `renderDonorLibraries(donor)`; remove old picker code paths and hidden inputs `librarySectionIds`/`libraryIds`)
- Modify: `public/admin.css` (catalog rows, segmented control, member counts, donor library checklist)
- [ ] Catalog rows: type icon, title, member count, segmented Available/Hidden (saves immediately, row shows "Saved"); Refresh button; empty/error states ("Test the connection first" when unconfigured).
- [ ] Subscriber panel: checklist of all libraries (hidden marked), "Using defaults" note, Save, result message from API.
- [ ] Browser check (Playwright, light/dark, 390px wide): no page errors, toggles work against stubbed provider in test env.
- [ ] Commit.

### Task 7: Member UI — setup step and portal section

**Files:**
- Modify: `public/share.html` (journey step + panel `libraries` after `plex`; `resolveJourneyStep` returns `'libraries'` when `data.libraries.needsChoice`)
- Modify: `public/dashboard.html`, `public/dashboard.js` (onboarding step `step-libraries` before `step-subscription`; portal "Your libraries" card in the settings tab panel)
- Modify: `public/ui-state.js` (`getMemberNextStep` target `'libraries'`)
- Modify: `public/ui.css` (shared library tile grid used by both pages)
- Copy (Silo): "Pick what shows up on your home screen. You can change this anytime from your member portal." Copy (Plex): "Libraries are set when your invite is created. Ask us if you need changes later."
- [ ] Tile grid (checkbox tiles, pre-ticked, "Added by your admin" tag on grants), Continue/Save, status line.
- [ ] Browser check: share setup reaches libraries step for a Silo member; dashboard portal save; light/dark; mobile.
- [ ] Commit.

### Task 8: Moves carry picks

**Files:**
- Modify: `server/services/media-migration.js`
- Test: `server/services/media-migration.test.js`
- [ ] Test: member with Plex picks ["Movies"] moved to Silo whose catalog has "movies" → createInvite gets that Silo id and target picks stored with `chosenAt`; member already on target → no stored target picks.
- [ ] Implement with `mapPicks`, `ensureCatalog` for both providers, `saveMemberPicks(..., { byAdmin:true })`. Commit.

### Task 9: Docs, full verification, ship

- [ ] README: "Libraries" section (catalog, member choice, Silo-only later changes, invite timing).
- [ ] `npm test`, `node --check public/*.js`, browser pass across admin and member pages.
- [ ] Commit, merge, `git push origin main`, confirm image build.
