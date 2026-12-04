# Silo invite emails Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every Silo invite reaches the member as exactly one invite email, the "all set" email becomes the full guide, and admins and members can resend a Silo invite that always carries a fresh link.

**Architecture:** One helper (`server/utils/invite-delivery.js`) decides, per invite, whether Member Hub emails the invite, based on Silo's `delivery_status`, and records the outcome on the invite row. Every invite-creating path calls it. One service (`server/services/invite-resend.js`) reads the invitation's state from Silo, then resends, re-issues or refuses; the admin route and a new member route both call it.

**Tech Stack:** Node.js, Express, better-sqlite3 (`server/db.js`), node:test (`npm test`), plain JS front end (`public/admin.js`, `public/dashboard.js`).

**Spec:** `docs/superpowers/specs/2026-12-03-silo-invite-email-design.md`

## Global Constraints

- Plex paths keep today's behaviour exactly: same emails, same recipients, same `email_sent_at` updates.
- Never create a Silo invitation with `delivery: "link"`.
- Silo invitation creation is never retried.
- When Silo's status is `not_configured`, `failed_or_unknown`, `not_requested` or missing, Member Hub sends its own invite email. Only `sent` suppresses it.
- A resend never emails a stored link. It always uses the `claim_url` Silo just returned.
- Member resend limit: at most 3 successful resends per member in 24 hours, at least 2 minutes apart, stored in the database; failed attempts do not count.
- Ready-email check interval: 2 minutes (`SILO_READY_CHECK_INTERVAL_MS = 1000 * 60 * 2`).
- All of `npm test` passes after every task (317 tests at the start).

## Review Focus

1. **The payment webhook re-sends our email later when `emailSentAt` is empty** (`server/routes/webhook.js`, the `!invite.emailSentAt` branch). When Silo sent the invite, the helper must set `email_sent_at`, or the next payment webhook sends a duplicate. Test in Task 3.
2. **Plex invites created from the admin button and the migration currently leave `email_sent_at` empty** because Plex emails them. The helper must keep it empty for Plex, so the webhook's existing Plex behaviour is unchanged. Test in Task 3.
3. **Webhook paths cancel the invite when our email fails.** When Silo sent the invite and we send nothing, nothing may be cancelled. Test in Task 4.
4. **A member who double-clicks Resend.** The second request must hit the 2-minute rule and send nothing. Test in Task 7.
5. **An invitation that expired while the member was logged in.** The member resend must re-issue it only while the member still has paid, trial or courtesy access, and must mark the old invite revoked locally so the dashboard stops pointing at it. Test in Task 5.

---

### Task 1: Store delivery outcome, link expiry and member resends

**Files:**
- Modify: `server/db.js` (new `ensureInviteDeliveryColumns()` next to `ensureInviteReadyEmailColumn()` at line 315 and called after it at line 662; `mapInvite` at line 1331; `createInvite` at line 1728; new functions near `markInviteEmailSent` at line 1851; exports)
- Test: `server/db.migration.test.js`

**Interfaces:**
- Produces:
  - Columns on `invites`: `email_delivered_by TEXT` (`'server'` | `'member_hub'` | `'none'` | NULL), `email_delivery_error TEXT`, `expires_at TEXT`.
  - Table `invite_resends (id INTEGER PRIMARY KEY AUTOINCREMENT, donor_id INTEGER NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (donor_id) REFERENCES donors(id) ON DELETE CASCADE)`.
  - `mapInvite` adds `emailDeliveredBy`, `emailDeliveryError`, `expiresAt` (all `null` when unset).
  - `createInvite({ ..., expiresAt = null })` stores `expires_at`.
  - `recordInviteDelivery(inviteId: number, { deliveredBy: 'server'|'member_hub'|'none', error?: string|null, markSent?: boolean }) -> Invite`. Sets both columns. When `markSent` is true it also sets `email_sent_at = CURRENT_TIMESTAMP`.
  - `updateInviteLink(inviteId: number, { inviteUrl: string, expiresAt: string|null }) -> Invite`
  - `recordInviteResend(donorId: number) -> void`
  - `listInviteResendsSince(donorId: number, sinceIso: string) -> string[]` (ISO `created_at` values, newest first)

- [ ] **Step 1: Write the failing tests** in `server/db.migration.test.js`:
  - `invites gain delivery and expiry columns`: create a donor and an invite with `expiresAt: '2026-12-10T00:00:00.000Z'`; assert `invite.expiresAt === '2026-12-10T00:00:00.000Z'`, `invite.emailDeliveredBy === null`.
  - `recordInviteDelivery records who sent the invite`: `recordInviteDelivery(id, { deliveredBy: 'server', markSent: true })`; assert `emailDeliveredBy === 'server'`, `emailSentAt` truthy, `emailDeliveryError === null`. Then `recordInviteDelivery(id2, { deliveredBy: 'none', error: 'SMTP down' })`; assert `emailDeliveryError === 'SMTP down'` and `emailSentAt === null`.
  - `updateInviteLink replaces the link and expiry`: assert both fields change.
  - `invite resends are listed per member since a time`: record 2 resends for donor A and 1 for donor B; `listInviteResendsSince(A, <1 hour ago>)` has length 2.
- [ ] **Step 2: Run** `node --test server/db.migration.test.js`. Expected: the four new tests FAIL (functions not exported).
- [ ] **Step 3: Implement** the columns (idempotent `PRAGMA table_info` check like `ensureInviteReadyEmailColumn`, without back-filling), the table (`CREATE TABLE IF NOT EXISTS` in the same ensure function) and the functions above. Export them.
- [ ] **Step 4: Run** `node --test server/db.migration.test.js`, then `npm test`. Expected: all PASS.
- [ ] **Step 5: Commit** `server/db.js server/db.migration.test.js` with message "Store invite delivery outcome, link expiry and member resends". Also add the spec and this plan in the same commit.

### Task 2: Silo invitation lookup and resend

**Files:**
- Modify: `server/services/silo.js` (new functions after `cancelInvite` at line 494; exports at line 774)
- Test: `server/services/silo.test.js` (use the existing `withMockedFetch` at line 26 and the `BASE` constant)

**Interfaces:**
- Consumes: `siloRequest`, `readJson`, `failWith`, `mapInvitationResponse`, `INVITE_ID_PREFIX`, `isSiloInviteId` (all existing in `silo.js`).
- Produces:
  - `getInvitation(inviteId: string) -> Promise<{ status: 'pending'|'accepted'|'revoked'|'expired', expiresAt: string|null, email: string } | null>`. Calls `GET /admin/invitations/{rawId}`. Returns `null` on 404 or 410, or when `inviteId` is not a Silo invite id. Throws on any other non-OK response or network error.
  - `resendInvite(inviteId: string) -> Promise<{ inviteId, inviteUrl, status, invitedAt, sharedLibraries, deliveryStatus, expiresAt }>`. Calls `POST /admin/invitations/{rawId}/resend` with body `{}` (no `delivery`, so Silo emails when configured). Maps the response with `mapInvitationResponse`. Throws on non-OK. Never retries.

- [ ] **Step 1: Write the failing tests:**
  - `getInvitation reads the invitation status`: mock `GET ${BASE}/api/v2/admin/invitations/42` → 200 `{ id: '42', status: 'pending', expires_at: '2026-12-10T00:00:00.000Z', email: 'm@example.com' }`; assert `{ status: 'pending', expiresAt: '2026-12-10T00:00:00.000Z', email: 'm@example.com' }` for `getInvitation('silo-invite:42')`.
  - `getInvitation returns null when the invitation is gone`: 404 problem+json → `null`.
  - `getInvitation throws when Silo errors`: 503 → rejects.
  - `resendInvite returns the new link and delivery status`: mock `POST .../invitations/42/resend` → 201 `{ invitation: { id: '42', status: 'pending', expires_at: '2026-12-17T00:00:00.000Z' }, claim_url: `${BASE}/invite#new`, delivery_status: 'sent' }`; assert `inviteUrl === `${BASE}/invite#new``, `deliveryStatus === 'sent'`, `expiresAt === '2026-12-17T00:00:00.000Z'`, and the request body has no `delivery` key.
- [ ] **Step 2: Run** `node --test server/services/silo.test.js`. Expected: new tests FAIL.
- [ ] **Step 3: Implement** both functions and export them from `silo.js` only. They are Silo-specific, so callers require `silo` directly; do not add them to `media-server.js`.
- [ ] **Step 4: Run** `node --test server/services/silo.test.js`, then `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** "Add Silo invitation lookup and resend".

### Task 3: The one-email delivery helper

**Files:**
- Create: `server/utils/invite-delivery.js`
- Test: `server/utils/invite-delivery.test.js`

**Interfaces:**
- Consumes: `recordInviteDelivery` (Task 1).
- Produces:
  - `deliverInviteEmail({ inviteId: number, providerId: 'plex'|'silo', created: object|null, sendOwnEmail: (() => Promise<void>)|null }) -> Promise<{ deliveredBy: 'server'|'member_hub'|'none', error: string|null }>`
  - Rules, in order:
    1. `created && created.existingAccount` → record `{ deliveredBy: 'none' }`, return `{ deliveredBy: 'none', error: null }`. Send nothing.
    2. `providerId === 'silo' && created && created.deliveryStatus === 'sent'` → record `{ deliveredBy: 'server', markSent: true }`. Send nothing.
    3. `sendOwnEmail` is null (Plex emails its own invites) → record `{ deliveredBy: 'server' }` **without** `markSent`.
    4. Otherwise `await sendOwnEmail()`; on success record `{ deliveredBy: 'member_hub', markSent: true }`; on throw record `{ deliveredBy: 'none', error: err.message }` and return that error (do not rethrow).
  - Callers keep their own logging and their own reaction to an error.

- [ ] **Step 1: Write the failing tests** (stub the db function with the `stub` pattern from `server/services/silo-ready.test.js:45`, or use a real donor and invite after `resetDatabase()`):
  - `Silo sent it: Member Hub stays quiet and marks it sent`: `created.deliveryStatus = 'sent'`, `sendOwnEmail` spy; assert spy not called, result `deliveredBy === 'server'`, invite `emailSentAt` truthy.
  - `Silo did not send it: Member Hub sends its email` for each of `'not_configured'`, `'failed_or_unknown'`, `'not_requested'`, `undefined`: spy called once, `deliveredBy === 'member_hub'`, `emailSentAt` truthy.
  - `Re-enabled Silo account: no email`: `created.existingAccount = true`; spy not called; `deliveredBy === 'none'`.
  - `Plex sends its own: email_sent_at stays empty`: `providerId: 'plex'`, `sendOwnEmail: null`; `deliveredBy === 'server'`, `emailSentAt === null`.
  - `Our email fails: error returned and recorded`: spy throws `new Error('SMTP down')`; result `{ deliveredBy: 'none', error: 'SMTP down' }`; invite `emailDeliveryError === 'SMTP down'`, `emailSentAt === null`.
- [ ] **Step 2: Run** `node --test server/utils/invite-delivery.test.js`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `deliverInviteEmail` per the rules.
- [ ] **Step 4: Run** the file, then `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** "Decide once whether Member Hub emails an invite".

### Task 4: Route every invite-creating path through the helper

**Files:**
- Modify: `server/routes/admin.js` (`createTrialExtensionInvite` at line 370; `POST /subscribers/:id/invite`, the email block at about line 2620)
- Modify: `server/services/media-migration.js` (`inviteDonor` at line 141)
- Modify: `server/routes/customer.js` (courtesy invite at about line 810; trial invite at about line 2759)
- Modify: `server/routes/webhook.js` (recreate/resend at about line 1001, unsent existing invite at about line 1094, new invite at about line 1152)
- Test: `server/routes/admin.test.js`, `server/services/media-migration.test.js`, `server/routes/customer.test.js`, `server/routes/webhook.revoke.test.js` (or the existing webhook invite test file the builder finds)

**Interfaces:**
- Consumes: `deliverInviteEmail` (Task 3), `createInvite({ expiresAt })` (Task 1).
- Produces: every path stores `expiresAt: created.expiresAt || null` on the invite record, and its existing `sendInviteEmail` / `emailInviteLink` call moves into the `sendOwnEmail` thunk unchanged (same `to`, `username`, `inviteUrl`, `comingFromPlex`). Paths that skip our email for Plex today (admin button, trial extension, migration) pass `sendOwnEmail: null` when `sendsOwnInviteEmail()` is true. Webhook and customer paths always pass a thunk, as today.
- Per-path reaction to `{ error }`: exactly what each path's existing `catch` did (log, `inviteError` message, cancel the invite in webhook/customer paths). Do nothing extra when `deliveredBy === 'server'`.
- Admin and migration result messages name the sender:
  - `deliveredBy === 'server'` on Silo: `"Silo emailed the invite to ${email}."` (use `getProviderInfo().label`)
  - `'member_hub'`: keep `"${serverLabel} invite created for ${email}."`
  - error: keep today's "but the email could not be sent: …" text.
  - Migration summary keeps its counts; add the count of invites Silo emailed if the summary already lists delivery (builder's call on wording).

- [ ] **Step 1: Write the failing tests** (stub `silo.createInvite` to return `{ inviteId: 'silo-invite:9', inviteUrl: 'https://silo.example.com/invite#t', status: 'pending', deliveryStatus, expiresAt: '2026-12-10T00:00:00.000Z' }` and spy on `emailService.sendInviteEmail`):
  - admin.test.js `Silo admin invite: Silo emailed it, Member Hub sends nothing`: `deliveryStatus: 'sent'` → spy not called, response `message` matches `/Silo emailed the invite/`, stored invite `emailDeliveredBy === 'server'`, `expiresAt` stored.
  - admin.test.js `Silo admin invite: Silo has no email, Member Hub sends it`: `'not_configured'` → spy called once.
  - media-migration.test.js `move to Silo skips our email when Silo sent it`: one member, `'sent'` → spy not called.
  - customer.test.js `courtesy Silo invite skips our email when Silo sent it`.
  - webhook test `payment creates a Silo invite Silo already emailed: no email, no cancel, and a later webhook does not email it`: `'sent'`; assert spy not called, `silo.cancelInvite` not called; then fire the same webhook again and assert the spy is still not called (Review Focus 1 and 3).
  - webhook test `Plex invite path is unchanged`: existing Plex webhook tests still pass (run them; no new assertion needed beyond the suite).
- [ ] **Step 2: Run** the four test files. Expected: new tests FAIL.
- [ ] **Step 3: Implement** the changes per the Interfaces block, one path at a time.
- [ ] **Step 4: Run** the four files, then `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** "Send one Silo invite email from every invite path".

### Task 5: Silo invite resend service

**Files:**
- Create: `server/services/invite-resend.js`
- Test: `server/services/invite-resend.test.js`

**Interfaces:**
- Consumes: `silo.getInvitation`, `silo.resendInvite` (Task 2); `deliverInviteEmail` (Task 3); `updateInviteLink`, `createInvite`, `revokeInvite`, `getLatestActiveInviteForDonor`, `logEvent` (db); `emailInviteLink` (`server/utils/invite-email.js`); `memberLibraries.inviteLibraryFields`; `mediaServer.createInvite`; `hasAccessEntitlement` (`server/utils/donor-entitlements.js`).
- Produces: `resendSiloInvite(donor: Donor, { actor: 'admin'|'member' }) -> Promise<Result>` where `Result` is
  `{ outcome: 'resent'|'reissued'|'already_has_access'|'revoked'|'not_eligible'|'no_invite'|'unreachable', deliveredBy: 'server'|'member_hub'|'none'|null, error: string|null, email: string|null }`.
- Algorithm:
  1. `invite = getLatestActiveInviteForDonor(donor.id)`. No invite, or `!silo.isSiloInviteId(invite.plexInviteId)` → `no_invite`.
  2. `state = await silo.getInvitation(invite.plexInviteId)`; a throw → `unreachable` (send nothing).
  3. `pending` → `resendInvite`; throw → `unreachable`. Then `updateInviteLink(invite.id, { inviteUrl, expiresAt })`, `deliverInviteEmail({ inviteId: invite.id, providerId: 'silo', created: resent, sendOwnEmail: () => emailInviteLink-with-the-new-link })` → `resent`.
  4. `accepted` → `already_has_access`.
  5. `revoked`: actor `member` → `revoked`; actor `admin` → re-issue (step 6).
  6. `expired`, `null` (not found), or admin+`revoked`: actor `member` and `!hasAccessEntitlement(donor)` → `not_eligible`. Otherwise `revokeInvite(invite.id)` locally, create a new invitation (`mediaServer.createInvite` with `email: invite.recipientEmail || donor.email` and `inviteLibraryFields`), `createInvite` record (`createdBy: actor === 'admin' ? 'admin' : 'subscriber'`, `note: 'Re-issued invite'`, `expiresAt`), then `deliverInviteEmail` → `reissued`. A throw from `createInvite` → `unreachable`.
  7. Log `invite.resent` with `{ donorId, inviteId, actor, outcome, deliveredBy }` for `resent` and `reissued`.
  `emailInviteLink(donor, invite)` throws nothing (it returns an error string), so the thunk must turn a returned error into a throw for `deliverInviteEmail` to record it.

- [ ] **Step 1: Write the failing tests** (stub `silo.getInvitation`, `silo.resendInvite`, `silo.createInvite` / `mediaServer.createInvite`, and `emailService.sendInviteEmail`):
  - `pending invitation gets a fresh link`: Silo returns `deliveryStatus: 'not_configured'` and `inviteUrl: '…#new'`; assert `outcome === 'resent'`, `deliveredBy === 'member_hub'`, the email spy got `inviteUrl: '…#new'`, and the stored invite's `inviteUrl` is `'…#new'`.
  - `pending invitation Silo emailed: Member Hub sends nothing`: `'sent'` → spy not called, `deliveredBy === 'server'`.
  - `accepted invitation: nothing sent`: `outcome === 'already_has_access'`, no resend call.
  - `revoked invitation: member is refused, admin re-issues`: member → `'revoked'`, no create; admin → `'reissued'`, create called once.
  - `expired invitation, member without access: not re-issued` (Review Focus 5): donor `status: 'cancelled'` → `'not_eligible'`.
  - `expired invitation, member with access: re-issued and old invite revoked locally` (Review Focus 5): `outcome === 'reissued'`; old invite `revokedAt` truthy; `getLatestActiveInviteForDonor` returns the new one.
  - `Silo unreachable: nothing sent`: `getInvitation` throws → `'unreachable'`, spy not called, stored link unchanged.
- [ ] **Step 2: Run** `node --test server/services/invite-resend.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** `resendSiloInvite`.
- [ ] **Step 4: Run** the file, then `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** "Resend Silo invites with a fresh link".

### Task 6: Admin resend uses the service

**Files:**
- Modify: `server/routes/admin.js` (`POST /subscribers/:id/email` at line 3146)
- Modify: `public/admin.js` (resend handler at line 7721 shows no message; handler at line 8128 calls the non-existent `/subscribers/:id/resend`)
- Test: `server/routes/admin.test.js`

**Interfaces:**
- Consumes: `resendSiloInvite` (Task 5).
- Produces: `POST /api/admin/subscribers/:id/email` response `{ success: boolean, outcome, message, csrfToken }`. When the active provider is Silo and the latest active invite is a Silo invite, it calls `resendSiloInvite(donor, { actor: 'admin' })`; otherwise it keeps today's behaviour and returns `message: 'Invite email resent.'`.
- Messages (status 200 unless noted), `{label}` = `getProviderInfo().label`, `{email}` = result email:
  - `resent`/`reissued` + `server`: `"{label} emailed a new invite link to {email}."`
  - `resent`/`reissued` + `member_hub`: `"Member Hub emailed a new invite link to {email}."` (use the configured brand name from `getBranding()` if it is set, else "Member Hub")
  - `reissued` adds the prefix `"The old invite had expired, so a new one was created. "`
  - delivery error: status 502, `"A new invite link was created, but the email could not be sent: {error}"`
  - `already_has_access`: status 409, `"This member already has {label} access."`
  - `unreachable`: status 502, `"Couldn't reach {label}. Nothing was sent; try again shortly."`
  - `no_invite`: status 400, `"No active invite to resend."`
- Front end: both handlers call `/api/admin/subscribers/${donorId}/email` and show `response.message` with `showDashboardToast(message, 'success')`; errors go through the existing error toast.

- [ ] **Step 1: Write the failing tests** in `admin.test.js` (Silo active, stub `silo.getInvitation` / `silo.resendInvite`):
  - `admin resend of a pending Silo invite reports who sent it`: `'sent'` → 200, message `"Silo emailed a new invite link to moved@example.com."`.
  - `admin resend when the member already has access`: 409 and the message above.
  - `admin resend when Silo is unreachable`: 502 and the message above.
  - `admin resend of a Plex invite keeps today's behaviour`: Plex active; email spy called once with the stored link; 200.
- [ ] **Step 2: Run** `node --test --test-name-pattern="admin resend" server/routes/admin.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** the route change and both front-end handlers.
- [ ] **Step 4: Run** the pattern, then `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** "Admin resend sends a fresh Silo link and says who sent it".

### Task 7: Member resend button

**Files:**
- Modify: `server/routes/customer.js` (`buildDashboardResponse` at line 590; new route next to `POST /invite` at line 2375)
- Modify: `public/dashboard.html` (new panel at the top of `#dashboard-tabpanel-plex`, after its `.section-intro`, at about line 721)
- Modify: `public/dashboard.js` (render the panel from session data; click handler)
- Test: `server/routes/customer.test.js`; `scripts/manual/ui-smoke.js` is not changed

**Interfaces:**
- Consumes: `resendSiloInvite` (Task 5), `recordInviteResend`, `listInviteResendsSince` (Task 1).
- Produces:
  - Session field `siloInvite`: `null` unless the active provider is Silo and `getLatestActiveInviteForDonor(donor.id)` is a Silo invite with `readyEmailSentAt === null`. Then `{ sentTo: string, sentBy: 'silo'|'member_hub'|null, resendAvailableAt: string|null }`. `sentBy` maps `emailDeliveredBy` `'server'`→`'silo'`, `'member_hub'`→`'member_hub'`, else `null`. `resendAvailableAt` is `null` when a resend is allowed now, otherwise the ISO time it becomes allowed (the later of last resend + 2 minutes and the oldest of the last 3 resends in 24 hours + 24 hours).
  - `POST /api/customer/invite/resend` (`requireCustomer`). Refuses with 429 `{ error, resendAvailableAt }` when limited. Otherwise calls `resendSiloInvite(req.customer.donor, { actor: 'member' })`; calls `recordInviteResend` only for `resent`/`reissued` without a delivery error. Responds 200 `{ message, siloInvite }` (fresh session field) or an error status with `{ error }`:
    - success + `server`: `"We asked Silo to send a new invitation to {email}. It should arrive within a few minutes."`
    - success + `member_hub`: `"We sent a new invitation to {email}. It should arrive within a few minutes."`
    - delivery error: 502 `"We couldn't send the email. Try again in a few minutes, or contact Support."`
    - `already_has_access`: 409 `"Your Silo account is already set up. Open Silo and sign in with your email."`
    - `revoked` / `not_eligible`: 403 `"This invitation can't be resent. Contact Support and we'll help."`
    - `unreachable`: 502 `"We couldn't reach the server. Try again in a few minutes."`
    - `no_invite`: 404 `"There's no pending invitation to resend."`
  - Panel copy: `"Check your inbox for an invitation from {Silo | brand name}, sent to {sentTo}."` (when `sentBy` is null: `"Check your inbox for your invitation, sent to {sentTo}."`), a button `"Didn't get it? Resend"`, a status line (`role="status"`). When `resendAvailableAt` is set the button is disabled and the status says `"You can resend again at {local time}. Still stuck? Contact Support."` with a link to the Support tab.

- [ ] **Step 1: Write the failing tests** in `customer.test.js` (log in a Silo member with a pending Silo invite; stub `silo.getInvitation` → pending, `silo.resendInvite` → `'sent'`):
  - `session shows the pending Silo invite`: `body.siloInvite` deep-equals `{ sentTo: 'm@example.com', sentBy: 'silo', resendAvailableAt: null }` after recording that invite as delivered by `'server'`.
  - `member resend sends a fresh invitation`: 200, message as above, `resendInvite` called once.
  - `member resend twice within 2 minutes is refused` (Review Focus 4): second call 429, `resendInvite` still called once.
  - `fourth resend within 24 hours is refused`: seed 3 resends 1 hour ago; 429.
  - `failed resend does not use up the limit`: `getInvitation` throws → 502; then a working call → 200.
  - `member resend of a revoked invitation is refused`: 403.
- [ ] **Step 2: Run** `node --test --test-name-pattern="resend|pending Silo invite" server/routes/customer.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** the session field, the route, the panel markup (reuse `surface`, `button-secondary`, `status-text` classes) and the dashboard rendering and click handler (on success, replace `state.data.siloInvite` and re-render; show `message` or `error` in the status line).
- [ ] **Step 4: Run** the pattern, then `npm test`. Then check the panel by eye: start `node scripts/test-environment.js --ttl 3600`, sign in as the seeded member with Silo active and a pending Silo invite, and confirm the panel, the disabled state after one resend, and no horizontal overflow at 390px.
- [ ] **Step 5: Commit** "Members can resend their Silo invitation".

### Task 8: "You're all set" becomes the full guide, sent within 2 minutes

**Files:**
- Modify: `server/services/email.js` (`sendSiloReadyEmail` at line 756)
- Modify: `server/services/silo-ready.js` (the `sendSiloReadyEmail` call at line 73)
- Modify: `server/index.js` (`SILO_READY_CHECK_INTERVAL_MS` at line 41)
- Test: `server/services/email.test.js` (existing test at line 654), `server/services/silo-ready.test.js`

**Interfaces:**
- Consumes: `buildSiloWelcome` (`server/utils/silo-welcome.js`), `isComingFromPlex` (`server/utils/invite-email.js`).
- Produces: `sendSiloReadyEmail({ to, name, username, comingFromPlex = false }, overrideSettings)`. The email keeps its subject `You’re all set on Silo` and its sign-in and app sections, and adds, above them, `welcome.intro` (from `buildSiloWelcome({ ..., accountCreated: true, comingFromPlex })`) and each `welcome.features` item, in the same markup `buildSiloInviteEmail` uses (`<p><strong>{title}.</strong> {text}</p>` in HTML, `- {title}: {text}` in text). `silo-ready.js` passes `comingFromPlex: isComingFromPlex(donor)`.

- [ ] **Step 1: Write the failing tests:**
  - email.test.js `ready email carries the welcome and highlights`: the sent text includes the "Request what’s missing" and "Watch Party" titles, and with `comingFromPlex: true` it includes the from-Plex intro sentence (copy it from `INTRO_FROM_PLEX` in `silo-welcome.js`).
  - silo-ready.test.js `ready email knows the member came from Plex`: a donor for whom `isComingFromPlex` is true → the stub receives `comingFromPlex: true`.
  - index.test.js (or a constant check in silo-ready.test.js if index is not testable): assert the interval is `120000`. If no test can reach the constant cleanly, skip the test and verify by reading the diff.
- [ ] **Step 2: Run** the two files. Expected: FAIL.
- [ ] **Step 3: Implement** the email change, the call-site change and the interval.
- [ ] **Step 4: Run** the files, then `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** "Make the Silo ready email the full guide and send it sooner".

### Task 9 (gated): Bridging note in Silo's email

**Stop before this task and ask the admin.** It requires creating a real invitation on their Silo server for a throwaway address they choose, and checking whether Silo's email shows the invitation's `note`.

**Files:** `server/services/silo.js` (`createInvite` body at line 461), `server/services/silo.test.js`, and each `createInvite` caller only if the note is brand-specific.

- [ ] **Step 1:** With the admin's go-ahead and address, create one invitation with `note: 'After you create your account, {brand} will email you the apps and how to sign in.'` and ask the admin whether the note appears in the email they received. Then revoke the test invitation.
- [ ] **Step 2:** If it does not appear, stop: record "Silo does not show the note" in the spec and skip the rest.
- [ ] **Step 3:** If it appears, write the test `createInvite sends the bridging note`: the POST body's `note` equals the text above with the configured brand name (use `getBranding()`), at most 4096 characters. Run it and confirm it FAILS.
- [ ] **Step 4:** Implement it in `createInvite` (never on `resendInvite`, which takes no note). Run the file and `npm test`; expected PASS.
- [ ] **Step 5:** Commit "Point members from Silo's invite email to the guide that follows".
