# Remove Silo; Unfriend on Plex Removal Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make Member Hub Plex-only again by cutting out every Silo code path, and make Plex revocation also remove the member from the owner's Plex Friends list.

**Architecture:** The unfriend change lands first, inside `server/services/plex.js`, so it is reviewed on its own. Silo is then removed in layers from the outside in: database cleanup, server routes and services, the provider dispatcher, settings, then the browser code and docs. Each layer leaves the suite green.

**Tech Stack:** Node.js (CommonJS), Express, better-sqlite3, `node --test` via `npm test`, plain browser JS/HTML/CSS in `public/`.

**Spec:** `docs/superpowers/specs/2026-12-18-remove-silo-plex-unfriend-design.md`

## Global Constraints

- **The removal rule.** Wherever code branches on the provider, keep exactly what runs today when the provider is `plex` and delete the rest. Capability answers are fixed: account linking required (`requiresAccountLink` → true), Plex sends its own invite email (`sendsOwnInviteEmail` → true), libraries cannot be changed later (`canChangeLibrariesLater` → false). Do not change Plex behaviour while removing Silo.
- This is a hand removal, not a revert. Work that landed alongside Silo since 2026-12-03 stays: audit fixes, the member library picker, accent colour, UI work.
- No network calls to Silo anywhere, including the upgrade cleanup.
- No schema-destructive changes: existing columns (`ready_email_sent_at`, `email_delivered_by`, `email_delivery_error`, `expires_at`, `library_selection`) stay in the tables even if code stops reading them. Only data is cleaned.
- Keep the `plex-donate` client identifier and all existing Plex request shapes.
- `npm test` passes at the end of every task. Baseline before this plan: 385 passing, 0 failing.
- End state: `git grep -il silo` returns only `server/db.js`, `server/db.migration.test.js`, and the files under `docs/superpowers/` for this change.
- Commit after each task with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.

## Review Focus

1. A member whose Plex share is already gone but who is still a friend: revocation must still unfriend them and report success.
2. Unshare succeeds, unfriend request fails (network error or 5xx): revocation is still a success, access expiry is cleared as today, and the failure reaches the log, the event log, and the admin's revoke response.
3. A donor with courtesy or pre-existing access: no unshare and no unfriend call is made.
4. An install upgraded while its provider setting was `silo`: after startup the app behaves as Plex, and members with Silo markers show as having no access and can be invited.
5. A donor whose `library_selection` JSON holds only Silo picks: the member is asked to choose libraries again rather than crashing or getting an empty list.

Tests for each are named in Tasks 1, 2 and 3.

---

### Task 1: Unfriend in the Plex revoke function

**Files:**
- Modify: `server/services/plex.js` (`revokeUser`, near line 2754; constants near line 12)
- Test: `server/services/plex.test.js`

**Interfaces:**
- Produces: `revokeUser({ plexAccountId, email, emails }) -> Promise<result>` where result is one of
  - `{ skipped: true, reason }` (unchanged, Plex not configured)
  - `{ success: true, shareId: string|null, unfriended: boolean, unfriendError?: string }`
  - `{ success: false, reason: string }` (no share found **and** not a friend; other unchanged failure reasons)
- `emails` (optional string array) is matched in addition to `email` for both the share lookup and the friend lookup. Callers already pass it.

**Decisions:**
- Friend lookup: `GET https://plex.tv/api/v2/friends` with `buildSharedServerHeaders(plex, { Accept: 'application/json' })`, **not** filtered by server. Match an entry when its `id`/`uuid` equals `plexAccountId`, or its `email`/`username` equals any identity email (case-insensitive, trimmed). The entry's `id` is the friend id.
- Unfriend: `DELETE https://plex.tv/api/v2/friends/{id}`. On 404/410, retry once at the legacy `DELETE https://plex.tv/api/friends/{id}`; a 404/410 there counts as already removed (`unfriended: false`, no error).
- No matching entry in the friends list: `unfriended: false`, no error.
- 401/403 from either friend call, a non-OK status, or a thrown fetch: do not throw. Set `unfriendError` to a message naming the status or error. The share result stands.
- Order: unshare first, then unfriend. When no share matches, still run the friend lookup; if the person is unfriended return `{ success: true, shareId: null, unfriended: true }`, otherwise keep today's `{ success: false, reason: 'User not found on Plex server' }`.
- The same applies when the share DELETE returns 404/410 ("may already be removed"): continue to unfriend.

- [ ] **Step 1: Write the failing tests** in `server/services/plex.test.js`, following the file's existing fetch-stub pattern (see the `shared_servers` tests near line 77). Each stubs the share list, share DELETE, friends list and friend DELETE by URL and method.

```js
test('revokeUser removes the share, then the friend', ...)
  // result deepEqual { success: true, shareId: '55', unfriended: true }
  // calls include DELETE .../shared_servers/55 then DELETE https://plex.tv/api/v2/friends/9001, in that order

test('revokeUser unfriends when the share is already gone', ...)
  // share list has no match; friends list has the member
  // result deepEqual { success: true, shareId: null, unfriended: true }

test('revokeUser reports not found when there is no share and no friend', ...)
  // result deepEqual { success: false, reason: 'User not found on Plex server' }
  // no DELETE requests made

test('revokeUser treats a friend that is already gone as success', ...)
  // v2 DELETE 404, legacy DELETE 404
  // result deepEqual { success: true, shareId: '55', unfriended: false }

test('revokeUser falls back to the legacy friends endpoint', ...)
  // v2 DELETE 404, legacy DELETE 200 -> unfriended: true

test('revokeUser keeps the revocation when unfriending fails', ...)
  // friend DELETE 500 -> result.success === true, result.shareId === '55',
  // result.unfriended === false, match(result.unfriendError, /500/)

test('revokeUser keeps the revocation when the friends list cannot be read', ...)
  // friends GET rejects -> success true, unfriended false, unfriendError set

test('revokeUser matches a friend by any of the emails given', ...)
  // email: 'billing@example.com', emails: ['plex@example.com', 'billing@example.com']
  // friend entry email 'PLEX@example.com' -> friend DELETE issued
```

- [ ] **Step 2: Run to verify they fail**

Run: `node --test server/services/plex.test.js`
Expected: the new tests FAIL (no friend requests are made; result has no `unfriended`).

- [ ] **Step 3: Implement.** Add `async function removeFriend(plex, { plexAccountId, emails }) -> { unfriended: boolean, error?: string }` in `plex.js` (never throws), and call it from `revokeUser` per the Decisions above. Extend `revokeUser`'s share matching to consider `emails`.

- [ ] **Step 4: Run to verify they pass**

Run: `node --test server/services/plex.test.js`
Expected: PASS, including all pre-existing tests in the file.

- [ ] **Step 5: Commit** — `Plex revocation also removes the member as a friend`

---

### Task 2: Surface the unfriend outcome to callers

**Files:**
- Modify: `server/routes/webhook.js` (`revokeDonorAccess`, near line 438)
- Modify: `server/routes/admin.js` (`revokePlexAccessForDonor`, near line 704, and the route that returns its result)
- Modify: `public/admin.js` (where the manual revoke response message is shown)
- Modify: `scripts/manual/plex-revoke.js`
- Test: `server/routes/webhook.revoke.test.js`, `server/routes/admin.test.js`

**Interfaces:**
- Consumes: `revokeUser` result from Task 1.
- Produces: event `plex.access.unfriend_failed` with `{ donorId, error, context }`; admin revoke response gains `unfriendError` (string) when present.

**Decisions:**
- In `revokeDonorAccess`, a result with `unfriendError` still yields `{ completed: true }`; additionally `logger.warn` and `logEvent('plex.access.unfriend_failed', ...)`. The `plex.access.revoked` event gains `unfriended: Boolean(result.unfriended)`.
- In the admin route, pass `unfriended` and `unfriendError` through. When `unfriendError` is set, the message shown to the admin is exactly: `Plex access removed, but they are still in your Plex Friends list: <error>. Remove them in Plex under Users & Sharing.`
- `plex-revoke.js`: print whether the friend was removed, and the error if not; drop the "confirm the user is no longer in your Friends list" manual step when `unfriended` is true.

- [ ] **Step 1: Write the failing tests**

```js
// webhook.revoke.test.js
test('revokeDonorAccess still completes when only the unfriend fails', ...)
  // stub plexService.revokeUser -> { success: true, shareId: '1', unfriended: false, unfriendError: 'Plex returned 500' }
  // outcome deepEqual { completed: true }
  // an event 'plex.access.unfriend_failed' exists for the donor with error 'Plex returned 500'

test('revokeDonorAccess does not call Plex for courtesy or pre-existing access', ...)
  // two donors; revokeUser stub call count stays 0; outcome.preserved === true

// admin.test.js
test('manual revoke tells the admin when the friend could not be removed', ...)
  // stub revokeUser as above; response body.unfriendError === 'Plex returned 500'
  // match(body.message, /still in your Plex Friends list/)
```

- [ ] **Step 2: Run to verify they fail**

Run: `node --test server/routes/webhook.revoke.test.js server/routes/admin.test.js`
Expected: the three new tests FAIL.

- [ ] **Step 3: Implement** per the Decisions.

- [ ] **Step 4: Run to verify they pass** — same command. Expected: PASS.

- [ ] **Step 5: Commit** — `Report a failed Plex unfriend to the log and the admin`

---

### Task 3: Upgrade cleanup of Silo data

**Files:**
- Modify: `server/db.js` (add `removeSiloData()` and call it after `ensureInviteDeliveryColumns()` in the startup sequence near line 684)
- Test: `server/db.migration.test.js`

**Interfaces:**
- Produces: `removeSiloData()` — idempotent, synchronous, runs in one transaction at startup. Exported for the test only if the existing migration tests need it; follow how that file drives migrations today.

**Decisions.** In one transaction:
- `donors`: set `plex_account_id = NULL` where it starts with `silo:`. Leave `plex_email` and everything else.
- `invites`: for rows whose `plex_invite_id` starts with `silo-invite:` and `revoked_at IS NULL`, set `revoked_at = CURRENT_TIMESTAMP`. For all rows whose `plex_invite_id` starts with `silo-invite:`, also set `plex_invite_id`, `plex_invite_url`, `plex_invite_status` to NULL, and `plex_account_id` to NULL where it starts with `silo:`. Rows are kept for history.
- `settings`: delete every stored key belonging to the `silo` group and the `mediaServer` group, and the `siloStatus`, `siloTestedAt`, `siloMessage` health keys. Read `server/state/settings.js` for the exact key format before writing the statement.
- `donors.library_selection`: for each non-null value, parse the JSON; delete `silo` from the top level, from `grants` and from `chosenAt`; write it back only if it changed. Unparseable values are left alone.
- The existing `ensureInviteReadyEmailColumn` stays as is (schema is not rolled back); update its comment so it no longer points at a deleted file.

- [ ] **Step 1: Write the failing tests** in `server/db.migration.test.js`, using the file's existing temp-database pattern (see the test near line 104). Rewrite the existing tests there that create `silo-invite:` rows so they use plain Plex-style ids, except the new ones below.

```js
test('upgrade clears Silo markers and keeps the member', ...)
  // before: donor A plex_account_id 'silo:42', status 'active'; donor B plex_account_id '12345'
  //         invite 1 (donor A) plex_invite_id 'silo-invite:7', plex_invite_url 'https://silo/x', revoked_at NULL
  //         invite 2 (donor B) plex_invite_id '998', revoked_at NULL
  // after:  donor A plex_account_id === null, status === 'active', email unchanged
  //         donor B plex_account_id === '12345'
  //         invite 1 plex_invite_id === null, plex_invite_url === null, revoked_at !== null
  //         invite 2 unchanged

test('upgrade removes stored Silo and provider settings', ...)
  // before: provider stored as 'silo', silo baseUrl/apiKey stored, plex token stored
  // after:  no stored key for the silo or mediaServer groups; plex token unchanged

test('upgrade strips Silo picks from library selections', ...)
  // before: '{"plex":["1"],"silo":["lib_a"],"grants":{"silo":["lib_x"]},"chosenAt":{"plex":"2026-12-05T00:00:00.000Z","silo":"2026-12-05T00:00:00.000Z"}}'
  // after parsed deepEqual { plex: ['1'], grants: {}, chosenAt: { plex: '2026-12-05T00:00:00.000Z' } }
  // a donor with '{"silo":["lib_a"],"chosenAt":{"silo":"..."}}' ends as { chosenAt: {} }
  // a donor with 'not json' is unchanged

test('upgrade cleanup is safe to run twice', ...)
  // run again; every assertion above still holds and no row's updated values change
```

- [ ] **Step 2: Run to verify they fail**

Run: `node --test server/db.migration.test.js`
Expected: the four new tests FAIL.

- [ ] **Step 3: Implement `removeSiloData()`** per the Decisions.

- [ ] **Step 4: Run to verify they pass** — same command. Expected: PASS.

- [ ] **Step 5: Commit** — `Clear Silo data from existing installs on upgrade`

---

### Task 4: Remove Silo from server routes, services and jobs

**Files:**
- Delete: `server/services/silo.js`, `server/services/silo.test.js`, `server/services/silo-ready.js`, `server/services/silo-ready.test.js`, `server/services/invite-resend.js`, `server/services/invite-resend.test.js`, `server/services/media-migration.js`, `server/services/media-migration.test.js`, `server/utils/silo-welcome.js`, `server/utils/silo-welcome.test.js`
- Modify: `server/index.js`, `server/routes/admin.js`, `server/routes/customer.js`, `server/routes/webhook.js`, `server/routes/share.js`, `server/services/email.js`, `server/services/member-invites.js`, `server/services/member-libraries.js`, `server/utils/invite-delivery.js`, `server/utils/invite-email.js`, `server/db.js`
- Tests: `server/routes/admin.test.js`, `server/routes/customer.test.js`, `server/routes/webhook.test.js`, `server/routes/webhook.revoke.test.js`, `server/routes/share.test.js`, `server/services/email.test.js`, `server/services/member-libraries.test.js`, `server/utils/invite-delivery.test.js`, `server/utils/invite-email.test.js`

**Interfaces:**
- Consumes: nothing new. The dispatcher `server/services/media-server.js` still exists during this task; only its Silo use is gone by the end (Task 5 removes it).
- Produces (removed API surface, so Task 6 knows what the browser can no longer call):
  - Removed routes: `GET` and `POST /api/admin/media-server/move`; the member invite-resend route in `customer.js` (near line 2445); the admin Silo resend branch (near `admin.js:3259`).
  - Kept routes: `GET` and `POST /api/admin/media-server/libraries`, Plex only. The `provider` parameter is still accepted; any value other than `plex` returns 400 with `{ error: 'Unknown media server.' }`.
  - Member dashboard payload: `siloWelcome` and `siloInvite` are no longer sent. `mediaServer` is still sent (Plex info) until Task 5.
  - Settings test endpoint no longer accepts group `silo`.

**Decisions:**
- Apply the removal rule from Global Constraints to every reference listed by `git grep -n -i silo -- server ':!server/db.js' ':!server/db.migration.test.js'`. That command returning nothing is this task's finish line.
- `webhook.js`: delete `revokeOnInactiveProvider` and its call. Remove the Silo dead-link resend branch near line 990; the code path for Plex there is unchanged.
- `index.js`: delete the Silo ready job, its interval constant, its scheduling call and its shutdown branch.
- `email.js`: delete `buildSiloInviteEmail`, `sendSiloReadyEmail`, the Silo helper functions and style constants used only by them, the `keepServerNames` option, and the server-name relabelling at delivery time (it exists only to rename Plex to Silo). `sendInviteEmail` and the "You have been invited" email keep their Plex wording.
- `invite-email.js`: delete `isComingFromPlex` and the `comingFromPlex` option. `invite-delivery.js`: delete the `providerId === 'silo'` branch and the `providerId` parameter.
- `member-invites.js`: delete `adoptCurrentSiloLibraries` and the change-libraries-later path; `canChangeLater` in its return values becomes the literal `false` (the field stays so the browser contract is stable until Task 6).
- `member-libraries.js`: drop the `silo` key from `LEGACY_DEFAULT_KEYS` and from the header comment; delete `mapPicks` if nothing but the deleted migration tool used it.
- `db.js`: delete `listInvitesAwaitingReadyEmail`, `markInviteReadyEmailSent`, their statements and exports, and any resend-log helpers used only by the deleted invite-resend service. Leave `removeSiloData` and columns alone.
- Tests: delete tests that exercise Silo behaviour. Where a test covers provider-neutral behaviour but happens to set the provider to Silo, rewrite it against Plex rather than deleting it. Do not delete a test just because it fails; decide which of the two it is.

- [ ] **Step 1: Record the starting point**

Run: `git grep -c -i silo -- server | sort`
Expected: a per-file count to work down.

- [ ] **Step 2: Delete the ten Silo-only files** listed above and remove their `require` lines.

- [ ] **Step 3: Work through each modified file** applying the Decisions. After each route file, run its test file and fix or remove tests per the test rule.

- [ ] **Step 4: Add the one new behaviour test** in `server/routes/admin.test.js`:

```js
test('library catalog rejects a media server other than Plex', ...)
  // GET /api/admin/media-server/libraries?provider=silo -> 400, body.error === 'Unknown media server.'
```

- [ ] **Step 5: Verify**

Run: `git grep -n -i silo -- server ':!server/db.js' ':!server/db.migration.test.js'`
Expected: no output.

Run: `npm test`
Expected: 0 failing.

- [ ] **Step 6: Commit** — `Remove Silo from the server`

---

### Task 5: Remove the provider dispatcher and Silo settings

**Files:**
- Delete: `server/services/media-server.js`
- Modify: `server/state/settings.js`, `server/routes/admin.js`, `server/routes/customer.js`, `server/routes/webhook.js`, `server/routes/share.js`, `server/services/member-invites.js`, `server/services/member-libraries.js`, `server/services/email.js`, `server/utils/plex.js`, `scripts/test-environment.js`
- Tests: any that require `../services/media-server` or stub provider selection

**Interfaces:**
- Produces: every former `require('../services/media-server')` becomes `require('../services/plex')` under the same local name it has today (most files already call it `plexService`). `getProviderId`, `getProviderById`, `getProviderInfo`, `requiresAccountLink`, `sendsOwnInviteEmail`, `canChangeLibrariesLater` no longer exist anywhere.
- Settings: groups `silo` and `mediaServer` and the three `silo*` health keys are gone from `DEFAULT_SETTINGS`, `SECRET_FIELDS` and `normalizeGroup`. `MEDIA_SERVER_PROVIDERS`, `getMediaServerSettings` and `getMediaServerInfo` are deleted.
- API payloads no longer include a `mediaServer` field (share page data near `share.js:359`, member dashboard data near `customer.js:662`).

**Decisions:**
- `cancelInvite` callers call `plex.cancelInvite` directly.
- Where code used `getProviderInfo().label` or `.appUrl`, use the literals `'Plex'` and `'https://app.plex.tv/'`.
- `member-libraries.js` keeps its per-server JSON shape with `plex` as the only key, so stored picks need no rewrite. Functions that took `providerId` drop the parameter.
- `canChangeLater` is removed from `member-invites.js` return values in this task; Task 6 removes the browser's use of it. To keep the suite green between the two, leave the field out and confirm no server test asserts on it.
- Overseerr on the member dashboard is offered whenever its URL is set (the Plex branch near `customer.js:764`).
- `scripts/test-environment.js`: delete the `updateGroup('silo', ...)` block near line 97.

- [ ] **Step 1: Write the failing test** in an existing settings-facing test file (or `server/routes/admin.test.js`):

```js
test('settings no longer expose a media server choice or Silo', ...)
  // GET the admin settings payload: !('silo' in body.settings), !('mediaServer' in body.settings)
  // !('siloStatus' in body.settings.health)
  // saving group 'silo' or 'mediaServer' -> 400
```

- [ ] **Step 2: Run to verify it fails** — `node --test server/routes/admin.test.js`. Expected: FAIL.

- [ ] **Step 3: Implement** per the Decisions; delete `media-server.js` last.

- [ ] **Step 4: Verify**

Run: `git grep -n -E "media-server'|getProviderId|getProviderById|getProviderInfo|requiresAccountLink|sendsOwnInviteEmail|canChangeLibrariesLater|getMediaServer" -- server scripts`
Expected: no output.

Run: `npm test`
Expected: 0 failing.

- [ ] **Step 5: Commit** — `Call Plex directly; drop the media server switch`

---

### Task 6: Remove Silo from the browser

**Files:**
- Delete: `public/media-server.js`
- Modify: `public/admin.js`, `public/index.html`, `public/admin.css`, `public/dashboard.js`, `public/dashboard.html`, `public/share.html`, `public/library-picker.js`, `public/ui.css`, `public/service-worker.js` (only if it lists `media-server.js`)
- Tests: `server/accessibility.test.js`, `server/design-system.test.js`

**Interfaces:**
- Consumes: the API surface left by Tasks 4 and 5 (no move routes, no resend route, no `mediaServer`/`siloWelcome`/`siloInvite`/`canChangeLater` fields; library catalog routes are Plex only).

**Decisions:**
- `index.html`: delete the media-server picker form (`#integration-mediaServer`), the Move members section (`#media-server-move`), and the Silo form (`#integration-silo`). The Plex form stays where it is; drop its `data-media-provider` attribute.
- `admin.js`: delete the move-members code, the provider select handling, `renderMediaServerForms`, `MEDIA_SERVER_LABELS`, the relabelling selector near line 2566, and the `silo` catalog entry. `getActiveMediaServer(settings)` call sites read Plex's configured state directly. The helper at the top of the file that returns the media server display name is deleted and its callers use `'Plex'`. The library catalog code keeps its `provider` argument only if removing it would touch more than it saves; it is always called with `'plex'`.
- `dashboard.js` / `dashboard.html`: delete the Silo invite panel, `renderSiloInvite`, the resend handler, `renderSiloWelcome`, both `data-silo-welcome` cards, and every `MemberHubMediaServer` use. The Plex setup step is always shown (near line 2625). Remove the change-libraries-later UI that depended on `canChangeLater`.
- `share.html`: delete the `data-silo-only` note, its CSS, the `media-server.js` script tag and the `MemberHubMediaServer` call.
- `ui.css` / `admin.css`: delete the `.silo-welcome*` rules and the picker/move styles added for them.
- Bump the `?v=` cache-busting value on every script or stylesheet whose file changed, using the suffix `plex-only-20261218`.
- `accessibility.test.js`: delete the test "the setup page explains Silo only while Silo is active". `design-system.test.js`: change the assertion near line 97 to the Plex catalog and drop Silo names from the negative patterns.

- [ ] **Step 1: Write the failing test** in `server/accessibility.test.js`:

```js
test('no page loads the media server relabelling script', () => {
  for (const page of ['dashboard.html', 'share.html', 'index.html']) {
    assert.doesNotMatch(readPublic(page), /media-server\.js/);
    assert.doesNotMatch(readPublic(page), /silo/i);
  }
  assert.equal(fs.existsSync(path.join(publicDir, 'media-server.js')), false);
});
```

Use the file's existing helpers for reading and locating `public/`.

- [ ] **Step 2: Run to verify it fails** — `node --test server/accessibility.test.js`. Expected: FAIL.

- [ ] **Step 3: Implement** per the Decisions.

- [ ] **Step 4: Verify**

Run: `git grep -n -i -E "silo|MemberHubMediaServer|media-server-move|media-server-provider" -- public`
Expected: no output.

Run: `node --check public/admin.js && node --check public/dashboard.js && node --check public/library-picker.js`
Expected: no output (files parse).

Run: `npm test`
Expected: 0 failing.

- [ ] **Step 5: Smoke check in a browser**

Run: `npm run test:env:smoke`, then `npm run test:ui`
Expected: both exit 0. If either script cannot run in this environment, say so in the task report rather than marking the step done.

- [ ] **Step 6: Commit** — `Remove Silo from the admin and member pages`

---

### Task 7: Docs, screenshots and final sweep

**Files:**
- Modify: `README.md`
- Delete: `artifacts/silo/` (five PNGs), `docs/superpowers/plans/2026-12-03-silo-invite-email.md`, `docs/superpowers/specs/2026-12-03-silo-invite-email-design.md`
- Leave untouched: `docs/superpowers/plans/2026-12-03-member-library-choice.md`, `docs/superpowers/specs/2026-12-03-member-library-choice-design.md` (historical record)
- Modify: `.env.example`, `docker-compose.yml`, `UI_AUDIT.md` only if they mention Silo

**Decisions:**
- README: delete the section "Choosing a media server (Plex or Silo)" with its Silo setup, move-members, "What members see on Silo" and "Signing in to Silo" subsections (lines 143 to about 226). In the member-libraries section, remove the Silo sentences (near lines 247 to 263) and state that members choose once, when their invite is created.
- README: where Plex revocation is described, add one sentence: "Removing a member's access also removes them from your Plex Friends list. This applies to the whole Plex account, so they lose access to any other server you share with them from it."
- The two member-library-choice documents from 2026-12-03 mention Silo as history. They are the only pre-existing files allowed to keep the word, so the end-state check below excludes `docs/superpowers/`.

- [ ] **Step 1: Make the edits and deletions.**

- [ ] **Step 2: Final verification**

Run: `git grep -il silo -- . ':!docs/superpowers'`
Expected: exactly `server/db.js` and `server/db.migration.test.js`.

Run: `npm test`
Expected: 0 failing. Report the final test count next to the 385 baseline, with the number of Silo tests deleted and new tests added.

- [ ] **Step 3: Commit** — `Docs: Member Hub is Plex-only`
