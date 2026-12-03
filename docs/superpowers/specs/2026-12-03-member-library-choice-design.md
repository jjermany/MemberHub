# Member library choice — design

Date: 2026-12-03 · Status: draft for approval

## Why

Members should get only the libraries they will actually watch, so their media
server home screens stay uncluttered. The admin keeps control over what is on
offer: some libraries can be hidden from members entirely. Today every new
member gets one global library list per server, chosen in a cramped dropdown
picker that the admin finds cheap-looking.

## Goals

1. **Admin library catalog.** Per media server, the admin sees every library on
   the server and marks each one **Available** (members may choose it) or
   **Hidden** (members never see it). This replaces the current
   "libraries shared with new subscribers" picker, with a redesigned UI.
2. **Choose during setup.** While setting up their Member Hub account, a member
   ticks the libraries they want. The media-server invite is created only after
   this step and carries exactly their picks.
3. **Change later (Silo).** A member changes their libraries from the member
   portal at any time; on Silo the change applies to their account right away.
4. **Admin per-member edit.** From a subscriber's detail panel the admin sees
   and edits that member's libraries, including granting Hidden libraries to
   specific people.
5. **Picks survive server moves.** "Move members to Silo/Plex" carries each
   member's picks to the other server by library name.

## Non-goals

- Changing a Plex member's libraries after their invite exists. Plex's API for
  updating an existing share is undocumented and untestable here; Plex members
  choose at setup only. (Decided with the user.)
- Per-library "available but unticked by default". Two states only; every
  Available library is pre-ticked. Can be added later.
- Tiered pricing or paid add-on libraries.
- Syncing back picks that someone changes directly in Silo's own admin UI
  (admins do not use Member Hub the way members do; the user accepted this).

## Anti-goals (would make it a failure even if it "works")

- A member ends up with **no** libraries, or an invite fails because a picked
  library was deleted or hidden. Picks are always sanitized before use.
- Marking a library Hidden silently strips access from members who already
  have it.
- Members see library ids or server jargon; they see library names (and type
  icons where the server reports a type).
- Existing members suddenly lose access or get re-invited because of the
  migration to the new data model.

## Constraints from the codebase

- Providers: `server/services/plex.js`, `server/services/silo.js`, dispatched by
  `server/services/media-server.js` (`getProviderId`, `getProviderById`,
  `requiresAccountLink`, `sendsOwnInviteEmail`).
- Library ids differ between Plex and Silo; an admin can switch servers.
- Plex `createInvite({ email, friendlyName, librarySectionIds, invitedId })`
  already accepts per-invite libraries and **throws** if none of the requested
  ids exist. With none requested it shares everything.
- Silo `createInvite({ email })` takes libraries only from settings today; the
  `existingAccount` path re-enables an account without touching libraries.
  Silo accounts expose `library_ids` (explicit allowlist; `null` inherits,
  empty = none) and `effective_policy.library_ids` (`null` = every library) on
  `GET /admin/users/{id}`, and accept `library_ids` on `PUT /admin/users/{id}`
  with `If-Match` (pattern: `getUserWithEtag` + `setUserEnabled`). Silo
  invitations are never retried.
- Six code paths create invites and all must use the member's picks:
  `customer.js` `ensureCourtesyPlexAccess` (~753) and `POST /trial` (~2565),
  `webhook.js` `ensureInviteForActiveDonor` (~729), `admin.js`
  `POST /subscribers/:id/invite` (~2270) and `createTrialExtensionInvite`
  (~360), `media-migration.js` `inviteDonor`.
- Library lists exist on the client only after a connection test today
  (`state.plexLibraries` / `state.siloLibraries`); nothing lists them server-side.
- Settings groups are flat key → scalar maps normalized in
  `server/state/settings.js`; donors table migrations follow
  `ensureDonorPendingEmailColumn` in `server/db.js`.
- Tests assert exact `createInvite` payloads with `deepEqual`
  (`admin.test.js`, `customer.test.js`); they will need updating.

## Approaches considered

- **A. Member Hub stores each member's picks and pushes them to the server.**
  Picks live on the donor record; invites are created from them; Silo changes
  are pushed with `PUT /admin/users/{id}`. Picks carry across server moves by
  library name. Drawback: edits made directly in Silo's admin are not seen
  until the member next saves. **Chosen** — it is the only option that
  survives moving members between servers, which the user is doing now.
- **B. The server is the only record.** No storage in Member Hub; read/write
  Silo directly. Still needs temporary storage between setup and invite, and
  has nothing to carry across a move. Rejected.

## Design

### 1. Data model

**Library catalog** (per provider), stored as a JSON string in a new settings
key on each provider group: `plex.libraryCatalog`, `silo.libraryCatalog`:

```json
[{ "id": "3", "title": "Movies", "type": "movie", "visibility": "available" }]
```

- `visibility` is `available` or `hidden`.
- Titles/types are a cache of what the server last reported, refreshed whenever
  the live list is loaded (below). Libraries no longer on the server are
  dropped from the catalog on refresh.
- **Libraries seen for the first time default to `hidden`** once a catalog
  exists, so a new server library (e.g. one the admin is still filling) is
  never offered to members until the admin opts in. *(Builder's call recorded
  here: safer default.)*
- **Initial catalog / migration:** built the first time the live list is
  loaded. A library is `available` if it is in the existing default selection
  (`plex.librarySectionIds` / `silo.libraryIds`); if that selection is empty
  ("everything"), all libraries start `available`. After migration the old
  keys are read only as migration input: the old picker inputs are removed
  from the forms, nothing writes `librarySectionIds` / `libraryIds` any more,
  and new invites never read them. Remove the keys in a later cleanup.

**Member picks**, new donors column `library_selection TEXT` (JSON), keyed by
provider:

```json
{ "plex": ["3", "5"], "silo": ["lib_a", "lib_c"], "chosenAt": "2026-12-03T…" }
```

- Absent / no entry for the active provider = "never chosen" → defaults apply.
- `chosenAt` lets the UI tell "never chosen" from "chose these".

### 2. Effective libraries (one helper)

`resolveMemberLibraries(donor, providerId)` in a new
`server/services/member-libraries.js` returns the ids to grant:

1. Start from the member's stored picks for `providerId`, or, if none, every
   `available` library (the default).
2. Keep only ids that are still in the catalog (drop deleted libraries) and
   that the member is allowed: `available`, granted to this member by the
   admin, **or already among the member's own saved picks**. A library the
   member already had stays theirs after the admin hides it (anti-goal); they
   may remove it, but cannot re-add a Hidden library themselves.
3. If the result is empty, fall back to every `available` library. If that is
   also empty (catalog all hidden / not loaded), return `undefined` so the
   provider uses its own default — never send an empty list.

Every invite path calls this and passes the result to `createInvite`.

**Catalog not loaded yet.** If the provider has no catalog (fresh install, or
nobody has opened the new picker), `resolveMemberLibraries` builds it lazily:
one live library-list call, merged with the migration rules in §1, saved, then
used. If that call fails, return `undefined` (provider default, i.e. today's
behavior) and log a warning; do not block the invite.
Admin grants of Hidden libraries are stored as part of the member's picks plus
a parallel `granted` list: `{ "silo": [...], "grantedSilo": ["lib_x"] }`
(exact shape left to the builder) so the member UI can show them and
`resolveMemberLibraries` can allow them.

### 2a. When invites are created (invite only after the member picks)

A donor row always exists before any of this: share links belong to a donor
(`share.js`), and the dashboard requires a signed-in donor. Picks are stored on
that donor from the first save; no temporary storage is needed.

The six invite paths split in two:

- **Member-triggered** (the payment webhook `ensureInviteForActiveDonor`,
  `POST /customer/trial`, `ensureCourtesyPlexAccess` after a Plex link): if the
  member has **not** chosen libraries for the active provider (`chosenAt`
  unset), do not create the invite. Leave them in a new "choose libraries"
  onboarding state. **Saving picks** (share flow or portal) then creates the
  invite if the member is entitled and has no active invite, using the same
  code those paths use today (extract it into one `inviteMemberIfReady(donor)`
  helper so the trigger points stay thin).
- **Admin-triggered** (`POST /subscribers/:id/invite`,
  `createTrialExtensionInvite`) and **moves** (`media-migration.js`): the admin
  chose to send it, so invite immediately with the member's picks or, if they
  never chose, the defaults.

The member dashboard's next-step banner (`public/ui-state.js`
`getMemberNextStep`) gets a `'libraries'` target: "Choose your libraries to get
your invite", so a member who paid but stopped before this step is led back.
*(Builder's call, following the user's "generate the invite after the
libraries are picked".)*

**Members from before this feature** have `library_selection = NULL` and keep
exactly the access they have; nothing re-invites or changes them. The
"choose first" gate applies only to members without an active invite or
existing server access. In the portal:
- Silo: the Libraries section initializes from their current Silo libraries on
  first view (`getUserLibraries`) and stores those as their picks.
- Plex: read-only. Shows their stored picks if any; otherwise
  "Your libraries were set by the server admin."

### 3. Server endpoints

- `GET /api/admin/media-server/libraries?provider=plex|silo` — loads the live
  list from that provider, merges it into the catalog (refresh rules above),
  saves, and returns the catalog with per-library member counts (how many
  members have picked it; cheap to compute from donors).
- `PUT /api/admin/media-server/libraries` `{ provider, visibility: { id: "available"|"hidden" } }`
  — saves visibility. Marking a library Hidden does **not** remove it from
  members who already picked it (anti-goal); the response says how many
  members still have it so the UI can mention it.
- `GET /api/admin/subscribers/:id/libraries` and `PUT …` `{ libraryIds }` —
  admin view/edit of one member (all catalog libraries, hidden ones included;
  saving a hidden id records it as a grant). On Silo with an existing account,
  apply immediately (§4). With no Silo account yet, store the picks and return
  `{ applied: false, message: "Saved. Applies when their invite is created." }`.
  If the matching Silo account is an admin/owner account, return 409 with
  "That Silo account is an administrator; change its libraries in Silo."
  Silo push failures return 502 with the picks still saved, and the UI says
  the save will apply on the next successful attempt (Save again to retry).
- Member endpoints (customer router, session auth):
  `GET /customer/libraries` → `{ provider, canChangeLater, libraries: [{ id, title, type, selected, grantedByAdmin }] }`
  (available + granted only), and `PUT /customer/libraries` `{ libraryIds }`.
  The share-link setup flow gets equivalent endpoints under
  `/api/share/:token/libraries` (or reuses the customer ones once the share
  flow has a session — builder's call based on how share auth works).
- Validation: at least one library; ids must be in the member's allowed set.

### 4. Provider changes

- **Silo**
  - `createInvite({ email, libraryIds })`: uses `libraryIds` when given, else
    settings. On the `existingAccount` path, also apply `libraryIds` via the
    new `setUserLibraries`.
  - `setUserLibraries(userIdOrEmail, libraryIds)`: `getUserWithEtag` →
    refuse non-managed accounts (`isManagedMember`) → `PUT /admin/users/{id}`
    with `If-Match` and `{ library_ids }`. On 412 (stale ETag) re-read once and
    retry (safe: idempotent PUT, unlike invitations).
  - `getUserLibraries(identity)`: read `library_ids`, falling back to
    `effective_policy.library_ids` (`null` = every library).
- **Plex**
  - Pass `librarySectionIds` from `resolveMemberLibraries` into `createInvite`
    (already supported). No post-invite updates.
- **media-server.js**: expose `canChangeLibrariesLater(providerId)` (true for
  Silo only) next to `sendsOwnInviteEmail`.

### 5. Member experience

**Setup step "Choose your libraries"** — inserted in both onboarding surfaces:

- `public/share.html` journey: a new panel before `activate`.
  Silo: right after email verification. Plex: after the Plex link step.
- `public/dashboard.html` onboarding steps: a step before `step-subscription`,
  same gating.
- Every Available library (plus any admin grants) is listed and pre-ticked.
  Members untick what they don't want; "Continue" saves picks. Skipping is not
  possible but pre-ticked defaults make it one click.
- Copy (Silo): "You can change this anytime from your member portal."
  Copy (Plex): "Libraries are set when your invite is created. Ask us if you
  need changes later."

Sketch:

```
 Choose your libraries
 Pick what shows up on your home screen. You can change this anytime.

 [✓] 🎬 Movies            [✓] 📺 TV Shows
 [✓] 🎬 4K Movies         [ ] 🎌 Anime
 [✓] 🎵 Music             [✓] 👶 Kids          ← "Added by your admin" tag on grants

                                   [ Continue ]
```

**Portal "Libraries" section** (member dashboard, Account or Setup tab):
same tile grid with Save. On Silo, saving applies immediately and shows
"Updated — changes appear in Silo within a minute" (or similar). On Plex the
section is read-only with the note above. If the member is already on Silo but
never chose (pre-feature members), the section initializes from their current
Silo libraries (`getUserLibraries`) on first view and stores them as picks.

### 6. Admin experience

**Library catalog (Integrations, inside each provider's form)** replaces the
dropdown picker:

```
 Libraries                                   [Refresh from Silo]
 Members choose from Available libraries. Hidden ones are never shown to them.

 ┌───────────────────────────────────────────────────────────┐
 │ 🎬 Movies        movie   24 members   ( Available | Hidden )│
 │ 📺 TV Shows      show    22 members   ( Available | Hidden )│
 │ 🔞 Late Night    movie    2 members   ( Available |[Hidden])│
 └───────────────────────────────────────────────────────────┘
```

- Loads via `GET /api/admin/media-server/libraries` when the form opens (no
  connection test required), plus a Refresh button.
- Segmented Available/Hidden control per row, saved immediately or with the
  form's Save button (builder's call; must be obvious which).
- Visual quality bar: matches the app's design tokens (blue accent, cards,
  `--color-accent-rgb` tints), works in light and dark, keyboard accessible,
  no overflow on mobile. Show the user a rendered mockup before finalizing.
- The connection test still verifies credentials and refreshes the catalog.

**Subscriber detail panel**: a "Libraries" section before "Access and setup
links" listing every catalog library with checkboxes (hidden ones marked
"Hidden — granting to this member"), Save button. Shows "Member hasn't chosen
yet — using defaults" when applicable. On Silo with an account, saving applies
immediately; otherwise it is stored and used for the next invite.

### 7. Moving members between servers

`media-migration.js` maps each member's picks from the source provider's
catalog to the target's **by case-insensitive title**; unmatched picks are
dropped; if nothing maps, or the member never chose, they get the target's
defaults. Both catalogs are built lazily if missing (§2). The mapped picks are
stored under the target provider key (with `chosenAt` copied from the source
picks, so moved members are not sent back through the setup step) and passed
to the invite. Members who already have an account on the target keep their
current access and get **no** stored picks for the target, so the portal reads
their real libraries from Silo (§2a).

### 8. Testing

- Unit: `resolveMemberLibraries` (defaults, sanitizing deleted/hidden ids,
  grants, empty fallback), catalog merge/migration rules, title mapping for
  moves.
- Silo service: `setUserLibraries` (ETag, refusal of admin accounts, 412
  retry), `createInvite` with `libraryIds`, existing-account path.
- Routes: member GET/PUT validation (at least one, allowed ids only), admin
  catalog GET/PUT, subscriber libraries PUT applying on Silo.
- Each of the six invite paths passes resolved libraries (update existing
  `deepEqual` payload assertions).
- Browser check: setup step and portal section in light/dark and mobile;
  admin catalog and subscriber panel.

## Decided with the user

- Approach A (Member Hub stores picks).
- Members choose from everything the admin marks Available; admin can mark
  libraries Hidden (unavailable).
- The invite is created only after the member picks libraries during setup.
- Post-invite library changes are Silo-only; Plex members choose at setup.
- Admins edit a member's libraries from the subscriber panel instead of a
  library choice inside the "Send invite" flow.

## Left to the builder (calls recorded)

- Member-triggered invites wait until the member has chosen libraries; saving
  picks triggers the invite (§2a). Admin invites and moves send immediately.
- Libraries a member already picked stay allowed after the admin hides them.
- Catalog builds lazily in the invite path when missing.
- New libraries default to Hidden once a catalog exists (safer).
- Exact JSON shape for grants; share-flow auth for the libraries endpoints.
- Immediate vs. form-level save for visibility toggles.
- Type icons: map Plex/Silo library types to the app's existing Lucide icons;
  fall back to a generic icon.
