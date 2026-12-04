# Silo invite emails — one invite, then the guide — design

Date: 2026-12-03 · Status: draft for approval

## Why

When the Silo server has email configured, Silo emails the member as soon as
Member Hub creates an invitation, and Member Hub then sends its own invite
email with the same link. Members get two invite emails for one invite. The
admin wants every member to get exactly the information they need, at the
moment they need it, with no duplicates and no dead ends: a seamless setup.

The admin also needs a dependable way to resend an invite, and members should
be able to fix a lost invite email themselves.

## How it works today

- Member Hub creates Silo invitations with `POST /api/v2/admin/invitations`
  and omits `delivery`. Per the Silo API (`/api/v2/openapi.json`), omitting it
  means "email when configured, otherwise return the link for manual
  delivery". The response carries `claim_url` and `delivery_status`
  (`sent`, `not_configured`, `failed_or_unknown`, `not_requested`).
  `server/services/silo.js` maps `delivery_status` to `deliveryStatus` but
  nothing reads it.
- Member Hub then emails its own Silo invite (`buildSiloInviteEmail` in
  `server/services/email.js`): the claim link plus the welcome, the "coming
  from Plex" intro for migrated members, app links, sign-in steps, the
  dashboard link, and the subscription ID.
- Invites are created and emailed from five places, each in its own way:
  the payment webhook (`server/routes/webhook.js`), member self-setup
  (`server/routes/customer.js`), the admin invite button and the trial
  extension (`server/routes/admin.js`), and the media-server move
  (`server/services/media-migration.js`). Only the admin button and the move
  check `sendsOwnInviteEmail()`; the others always send.
- After the member creates their Silo account, a timer (every 10 minutes,
  `server/services/silo-ready.js`) sends "You're all set on Silo": the server
  address, username, and apps. It has no welcome intro and no features.
- The admin "Resend email" button (`POST /api/admin/subscribers/:id/email`)
  re-sends the stored link. Silo invitations expire, and nothing checks that,
  so it can email a dead link.
- Silo cannot be told to stay quiet on creation without `delivery: "link"`,
  which removes the address from the invitation. Member Hub relies on that
  address to match pending invitations and to revoke by email, so that is
  ruled out. Silo's resend endpoint
  (`POST /api/v2/admin/invitations/{id}/resend`) does allow it: `delivery:
  "link"` issues a new link, keeps the address, and emails nothing.

## Goals

1. **One invite email.** Every Silo invite, from every path, reaches the member
   as exactly one invite email: Silo's when Silo sent it, otherwise Member
   Hub's full invite email.
2. **The guide arrives when it is useful.** "You're all set on Silo" becomes the
   complete guide (welcome, "coming from Plex" intro when it applies, Request
   and Watch Party highlights, sign-in details, apps, dashboard link) and
   arrives within a few minutes of the member creating their account.
3. **Admin resend that always works.** The admin resend issues a fresh Silo link
   and follows the same one-email rule.
4. **Member self-service resend.** A member with a pending Silo invite can
   resend it from their dashboard, with a limit.
5. **Everyone knows who sent what.** Admin results and the member dashboard say
   whether Silo or Member Hub emailed the invite, and to which address, or that
   the email failed.

## Non-goals

- Changing Plex invites or Plex emails. Every Plex path keeps today's
  behaviour exactly.
- Changing how Silo itself words or brands its email.
- Configuring email on the Silo server.

## Anti-goals (failure even if it technically works)

- A member who ends up with **no** invite email. When Silo's status is unknown,
  Member Hub sends its own; a possible duplicate beats silence.
- A resend that emails an expired or replaced link.
- A member resend button that can be used to spam an inbox.

## Approaches considered

- **A. Silo sends the invite; Member Hub fills gaps and sends the guide after
  the account exists (chosen).** One invite email always, and each email
  arrives when it is useful. Trade-off: when Silo sends, the first email is
  Silo's plainer, unbranded one.
- **B. Member Hub always sends; accept the duplicate on creation.** Our branded
  guide always arrives first, but every new member still gets two invite
  emails, which is the problem being fixed.
- **C. Silo sends the invite; Member Hub sends a companion email without the
  link.** Still two emails at once that the member has to connect.

The admin chose A.

## Design

### 1. One delivery decision, shared by every path

A single helper decides and records invite email delivery for Silo invites.
Every invite-creating path (payment webhook, member self-setup, admin invite,
trial extension, media-server move) and both resends call it instead of
emailing directly.

- `deliveryStatus === 'sent'`: Member Hub sends no invite email.
- `not_configured`, `failed_or_unknown`, `not_requested`, or missing: Member
  Hub sends its full Silo invite email (today's `buildSiloInviteEmail`,
  including the "coming from Plex" intro when it applies).
- An existing account that was re-enabled (`existingAccount`): no invite email,
  as today.
- The outcome is recorded on the invite: who delivered it (`silo`,
  `member_hub`, or `none`) and any email error, so the admin panel and the
  member dashboard can say who sent it. Storage shape is the builder's call.

For Plex the helper keeps each path's current behaviour unchanged.

### 2. "You're all set on Silo" becomes the full guide

- Add the welcome intro (the "coming from Plex" version for migrated members)
  and the Request and Watch Party highlights to the existing ready email,
  above the sign-in steps and apps it already has.
- Sent to every member once their Silo account exists, regardless of who sent
  the invite.
- Check for new accounts every 2 minutes instead of every 10. The job returns
  early without calling Silo when no invites are waiting, so this is cheap.

### 3. Bridging line in Silo's email (conditional)

If Silo includes an invitation's `note` in its email, set a short note on new
invitations, e.g. "After you create your account, {brand} will email you the
apps and how to sign in." This must be verified on the admin's Silo server
first, with a throwaway address and the admin's go-ahead. If Silo does not
show the note to the member, drop this part.

### 4. Admin resend

Silo API facts this relies on (from `/api/v2/openapi.json`):

- `GET /api/v2/admin/invitations/{id}` returns the invitation with `status`
  (`pending`, `accepted`, `revoked`, `expired`) and `expires_at`.
- `POST /api/v2/admin/invitations/{id}/resend` returns the same shape as
  creation: `invitation`, `claim_url` and `delivery_status`, all required.
  It replaces the link; the stored link must be overwritten with the new one.
  Errors are problem+json (`status`, `title`, `detail`); 404 and 409 carry no
  documented meaning, so the flow below does not depend on them.

The existing "Resend email" action, for a member whose latest invite is a Silo
invitation:

1. Reads the invitation's current state from Silo first (GET above).
2. `pending`: calls resend with `delivery` omitted (Silo emails when
   configured), stores the new `claim_url` and expiry on the invite, applies
   the delivery decision from section 1 to the returned `delivery_status`,
   and reports who sent it, e.g. "Silo emailed a new invite link to x@y" or
   "Member Hub emailed a new invite link to x@y".
3. `accepted`: sends nothing and reports that the member already has access.
4. `expired`, `revoked`, or not found: creates a new invitation through the
   normal invite path (same one-email rule) and says so. The admin asked for
   it explicitly, so a revoked invitation is re-issued here.
5. Silo unreachable or erroring: reports the failure and sends nothing.
   Member Hub never falls back to emailing the stored link, which may be
   expired or replaced.

Plex resends keep today's behaviour.

### 5. Member resend

- On the member dashboard's Setup tab, while the member has a pending Silo
  invite: "Check your inbox for an invitation from {Silo or brand}, sent to
  {address}." with a "Didn't get it? Resend" button.
- Whether to show the panel comes from Member Hub's stored invite (no Silo call
  on page load). The live Silo check happens when the member clicks.
- Calls a new member endpoint that does what the admin resend does for that
  member's own invite, with two differences: a `revoked` invitation is not
  re-issued (access was removed on purpose; the member is pointed to
  Support), and an `expired` one is re-issued only while the member still has
  paid, trial or courtesy access.
- If Silo is unreachable, the member sees "We couldn't reach the server; try
  again in a few minutes" and nothing is sent. Failed attempts do not count
  toward the limit.
- Limited per member: at most 3 resends in 24 hours, and at least 2 minutes
  between resends. The limit is per member, not per IP, and lives in the
  database so restarts do not reset it. When limited, the button explains when
  it will work again and offers Support.
- Logged as an event, like the admin resend.
- Silo only. Plex members do not see the button.

### 6. Messages

- Admin invite results (all paths that report to the admin) name who sent the
  invite email or say that it failed.
- The member dashboard pending-invite copy names the sender, as above.

## Constraints

- Silo invitation creation is non-retryable (existing contract in
  `silo.js`); resend is a separate call.
- Keep email bound to the invitation (never `delivery: "link"` on creation).
- `claim_url` is a one-time disclosure from Silo; the stored copy is the only
  copy, so the resend must replace it.
- Existing tests: `npm test` (317 passing). Add tests for each delivery status,
  each path calling the shared helper, both resends, the member limit, and the
  enriched ready email.

## Calls made without the admin (check these)

- Silo unreachable during a resend: report failure, send nothing, never email
  the stored link.
- Failed member resends do not count toward the 3-per-24h / 2-minute limit.
- Admin resend re-issues revoked invitations; member resend does not.
- The member dashboard decides whether to show the resend panel from stored
  data; Silo is checked only on click.
- Ready-email check every 2 minutes; member limit 3 per 24 hours, 2 minutes
  apart.

## Left to the builder

- Where the helper lives and its exact signature.
- The invite table columns for delivery outcome and expiry.
- Exact wording of messages and the bridging note, within the intent above.
- How the per-member resend limit is stored.
