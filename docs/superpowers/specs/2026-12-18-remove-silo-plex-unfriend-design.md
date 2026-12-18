# Remove Silo; unfriend on Plex removal

## Intent

Member Hub is Plex-only from here on. The Silo server has been deleted from
the host and will not come back, so every Silo code path is dead weight and a
second thing to maintain. Separately, removing a member's Plex access today
leaves them in the owner's Plex Friends list with nothing shared; removal
should take them off the Friends list too.

## Goals

- No Silo code, settings, emails, jobs, UI, tests, docs or screenshots remain.
- Existing installs upgrade cleanly, including one that was set to Silo or has
  members carrying Silo invite or account markers.
- Every path that removes a member's Plex access also removes them as a Plex
  friend.

## Non-goals

- No calls to the Silo server during cleanup. It no longer exists.
- No new provider abstraction, and no attempt to keep one "for later".
- No change to how Plex invites are created.

## Anti-goals

- Losing the unrelated work that landed alongside Silo since 2026-12-03
  (audit fixes, the member library picker, accent colour, UI work). This is a
  hand removal, not a revert.
- A failed unfriend making a successful revocation look failed, or the
  reverse: a failed unfriend being hidden.

## Approaches

1. **Revert the Silo commits.** Rejected: about 60 commits interleaved with
   unrelated work; reverting would drop or conflict with that work.
2. **Keep the provider-switching layer with Plex as its only provider.**
   Smaller diff, but leaves a switch with one position and Silo-shaped
   function names for future readers to puzzle over.
3. **Cut Silo out by hand and call Plex directly again (chosen).** Larger
   diff, but the result reads as if Silo was never there, which is the point
   of leaving that path.

## Design

### Silo removal

- Delete the Silo service, the Silo-ready email job and its scheduling, the
  Silo welcome and invite emails, invite resend (Silo-only), the Plex/Silo
  move-members tool, and the client-side media-server helper, with their
  tests.
- Delete the provider dispatcher. Routes and services call the Plex service
  directly. Provider-capability questions collapse to their Plex answers:
  account linking is required, Plex sends its own invite email, libraries
  cannot be changed after the invite.
- Admin: remove the media-server picker and Silo settings; Integrations shows
  Plex only. Remove Silo result wording from invite and trial-extension
  responses.
- Member pages: remove the Silo welcome, Silo copy, and resend-invite control.
- Keep the member library picker for the choice made at Plex invite time.
  Remove only the "change libraries later" path, which was Silo-only.
- Settings: drop the Silo group, the provider setting, and Silo status fields.
  Stored values for them are deleted on upgrade.
- Remove Silo from the README, the Silo spec and plan documents, and the Silo
  screenshots. Delete the saved note about the Silo migration.

### Upgrade cleanup

A one-time database migration, safe to run repeatedly:

- Clears Silo invite markers and Silo account ids from members, along with
  the Silo "ready email" tracking state.
- Leaves the member, their subscription and their payment history untouched.
  Such a member simply shows as having no Plex access and can be invited
  normally.
- Removes stored Silo and provider settings.

### Unfriend on removal

- The Plex revoke function, after deleting the server share, removes the
  friend relationship on plex.tv for that account.
- It applies wherever revocation already happens: access expiry, subscription
  cancellation or lapse, admin removal, and the manual revoke script.
- If the share is already gone but the person is still a friend, the unfriend
  still runs.
- "Not a friend" or "not found" from Plex counts as success.
- If unsharing succeeds and unfriending fails, the revocation is reported as
  successful with the unfriend failure attached: logged, and shown to the
  admin where the revoke result is shown.
- Known limit, accepted: unfriending is account-wide, so someone shared on a
  second server from the same Plex account loses that as well.

## Left to the builder

- The exact plex.tv unfriend endpoint and which id it takes, confirmed against
  the ids the share listing already returns.
- The order of removal across files, and which tests are deleted versus
  rewritten for Plex-only behaviour.
- Verification: the full test suite passes, and no reference to Silo remains
  outside the upgrade cleanup and its test.
