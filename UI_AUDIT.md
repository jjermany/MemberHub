# Member Hub UI overhaul — October 19, 2026

The initial color and consistency pass has been expanded into a redesign of the Admin workspace and member experience.

## Admin workspace

- Desktop sidebar with inline SVG icons, an active-section indicator, and a member-portal shortcut. On smaller screens, navigation becomes a compact six-section grid.
- A quieter workspace header and system-health strip, followed by subscriber metrics, a unified filter toolbar, and a clearer subscriber list.
- A primary invitation action, consistent settings forms, and the existing subscriber-management dialogs.
- Mobile subscriber rows stack names, full email addresses, access status, and modified dates instead of squeezing them into desktop columns.
- Up/down arrow navigation joins the existing left/right, Home, and End keyboard controls. Tabs have an explicit tablist parent.

## Member experience

- Branded portal header and six sections: Home, Setup & billing (or the existing courtesy-specific label), Invites, Account, Support, and Resources.
- Home focuses on membership status, setup, library access, referral options, and getting help. Profile and security forms no longer dominate the landing page.
- Profile and password/2FA controls live in Account. Referral and restoration controls live in Invites. Existing control IDs and submit handlers are preserved.
- Home shortcuts use the existing tab controller. Change password opens Account and focuses the original password form.
- Dedicated introductions and clearer hierarchy for setup, support, and resources.
- Light/dark membership-card colors, semantic status badges, and responsive layouts down to 320px.
- Both login screens use a split desktop layout with a compact branded form on mobile. Onboarding and About retain the shared design system.

## Verification

- `npm test`: **188 passed, 0 failed** (including four state-guidance regression tests).
- `git diff --check` and JavaScript syntax checks passed.
- Headless Chromium checks used the repository's isolated, seeded test environment with temporary credentials and a temporary database.
- Verified Admin and member login; all six sections for both roles; subscriber search, detail dialog, and Escape dismissal; up/down sidebar navigation; member shortcuts; profile save; and Change password navigation.
- Checked both themes, desktop layout, and every section for horizontal overflow at 390px and 320px. No browser runtime errors occurred.
- Screenshots were reviewed and iterated to correct membership-card contrast, helper-text contrast, stale directional copy, and mobile subscriber truncation.
- Authentication, billing, access-management, API, and external-service logic are unchanged. Client behavior also includes state guidance, panel navigation, read retries, in-memory reply drafts, and local search/filter controls.

## Previews

- [Admin Subscribers](artifacts/ui-overhaul/admin-subscribers.png)
- [Admin subscriber review workspace](artifacts/ui-overhaul/admin-review-workspace.png)
- [Member Home](artifacts/ui-overhaul/member-home.png)
- [Member Account](artifacts/ui-overhaul/member-account.png)
- [Admin login](artifacts/ui-overhaul/admin-login.png)
- [Member login](artifacts/ui-overhaul/member-login.png)
- [Admin mobile](artifacts/ui-overhaul/admin-mobile.png)
- [Member mobile](artifacts/ui-overhaul/member-mobile-390.png)

## Follow-up: actionable guidance and subscriber review

- Member Home now highlights one next step using known email/password, Plex-link, access, and trial-expiration states. Complete memberships offer a Plex shortcut. Three setup indicators show account readiness, Plex linking, and recorded access.
- Complimentary memberships show an active access badge even when an unrelated billing subscription was canceled.
- Verification takes priority over password setup when both are incomplete, because unverified accounts cannot use the password form yet. Courtesy access remains independent of canceled billing, and paid upgrades ignore an old trial expiration date.
- The member response does not reliably expose Plex invitation acceptance. The UI does not infer acceptance from a referral link or claim that library access has been checked.
- At widths of 1280px and above, selecting a subscriber keeps their detail pane beside the list. Smaller widths retain the original modal. Resizing updates dialog semantics, focus handling, and scroll locking without losing the selection.
- Admin review labels, review filters, and a “Needs review first” sort highlight known billing-refresh failures, needed Plex invites, incomplete setup, expiring trials, and access issues. The attention metric counts accounts rather than multiple issues on the same account.
- Empty states distinguish an empty community from filters with no matches; Reset filters restores the full list. Selection is cleared if the selected record leaves the current result page.
- Browser smoke coverage now includes desktop/mobile detail modes, resize transitions, review filters/reset, and mocked member response states. These state scenarios do not change the database.

The underlying access grants, payment processing, permissions, and API responses are unchanged.

## Usability and accessibility review

The review found and fixed these issues:

- A failed Admin refresh discarded displayed data and could still show a success notice. Refresh errors now retain loaded data, display a clear warning, and offer a read-only retry.
- A failed member session load had no recovery control. It now shows a compact error card with Try again, and non-success HTTP responses are handled as errors.
- Support refresh and conversation switching erased unsent replies. Drafts now stay in memory per conversation, survive failed sends and refreshes, clear after a successful send, and are discarded on logout or page closure.
- Confirmation/notice dialogs did not contain Tab focus. They now use the existing focus trap and restore focus when dismissed. Desktop subscriber cards also expose the correct popup semantics and let keyboard users enter the detail pane.
- Some support status labels failed the selected 4.5:1 contrast check in light mode. Warning and secondary text colors were strengthened. Onboarding error/success colors now take precedence over a page-specific accent rule.
- Smooth scrolling now honors reduced-motion preferences. Mobile text controls use at least 16px text, and narrow navigation wraps badges within its buttons.
- Activity icons overlapped titles, and member error cards stretched to full page height. Both layouts were corrected.

Support Inbox now includes conversation search, result/open counts, a clearer selected conversation, and explicit refresh status. Activity Log includes text/category filters, result counts, reset controls, and Show more for loaded events beyond the first 20.

### Additional browser verification

`npm run test:ui:usability` uses the same temporary test-instance credentials and optional Playwright setup as `test:ui`. Its screenshots are under `artifacts/ui-usability/`.

- Simulated failed dashboard/support refreshes and confirmed records and drafts remain visible.
- Simulated slow and failed profile saves, including disabled submit, busy state, re-enablement, and preserved input.
- Tested per-thread drafts, mocked failed/successful support replies, dialog focus containment/restoration, search, empty results, activity categories, Show more, and narrow layouts.
- Checked selected support/member text contrast in both themes, reduced-motion styles, forced-colors layout, and 320px/390px widths with long names and unbroken content.
- Created a setup link without an email recipient in the isolated instance; checked new-member password mismatch and mocked save failure. Recovery request failure/retry was also mocked. No real support messages or recovery/verification emails were sent.
- Existing smoke coverage includes expiring trials, expired-access classification, and courtesy access independent of billing.

This is a targeted browser audit, not a full WCAG certification or a screen-reader/hardware test. Live payment, Plex authorization, and email delivery remain outside the browser walkthrough.

### Usability previews

- [Support Inbox](artifacts/ui-usability/admin-support.png)
- [Support Inbox in dark mode](artifacts/ui-usability/admin-support-dark.png)
- [Activity Log](artifacts/ui-usability/admin-activity.png)
- [Member load recovery](artifacts/ui-usability/member-load-retry.png)
- [New-member validation](artifacts/ui-usability/member-onboarding.png)

## Repeat the browser checks

The optional `npm run test:ui` command uses `scripts/manual/ui-smoke.js`. Install Playwright separately, or set `PLAYWRIGHT_MODULE` to an existing Playwright/Playwright Core module. No dependency was added to the application.

1. Run `npm run test:env` and keep the isolated instance running.
2. In another PowerShell terminal, set `MEMBER_HUB_TEST_URL`, `MEMBER_HUB_TEST_ADMIN_PASSWORD`, and `MEMBER_HUB_TEST_MEMBER_PASSWORD` from its generated `MEMBER_HUB_TEST_ENV` values.
3. Run `npm run test:ui`. Screenshots are written under `artifacts/ui-overhaul/`.

The browser check only accepts loopback HTTP origins. It uses the seeded account, saves its profile to verify the form, and restores its original display name on success. Use the isolated test environment described above.

## Large subscriber lists

- Added navigation above the list, with First/Previous/Next/Last and direct page entry. Existing bottom controls stay synchronized.
- Choose 15, 30, or 50 rows; changing size retains the page containing the previous first result. Search and filters continue to reset to page one.
- Desktop lists scroll within a bounded region. Mobile pages use normal document scrolling and move focus to the new results when changing pages.
- Verified using 137 synthetic subscribers, including partial last pages, search/no results, selection cleanup, and responsive widths. Run `node scripts/manual/ui-subscribers.js` with the same optional Playwright and isolated test environment variables described above. Screenshots are in `artifacts/ui-subscribers/`.
- Pagination remains in the browser; this change does not reduce the number of records fetched from the server.

## Limits

Live PayPal checkout, Plex authorization, and SMTP delivery were not exercised against external services; their existing automated tests pass. Safari/iOS hardware was not available. Two-factor verification and later onboarding steps retain their existing behavior and shared styling, with automated regression coverage rather than a live external-service walkthrough. The changes are local and have not been deployed.

## Layout focus pass — October 31, 2026

The admin landing page gave similar visual weight to service health, statistics, filters, pagination, and subscriber actions. Compact metrics now form one summary strip. Search and review focus stay visible; secondary filters/sorting and advanced pagination use native keyboard-accessible disclosures. Active filter counts and custom sorting remain visible on the collapsed summary. Existing previous/next controls remain available below the list.

Member home cards and shortcuts use less vertical space. Resumed onboarding has a stronger current-step border and exposes that step through `aria-current`. The invite setup flow has a narrower reading width, smaller heading, and horizontal labeled progress on mobile to bring the form closer to the top.

Validation: UI smoke, usability checks, and 137-subscriber pagination checks passed in an isolated local instance, including 320px/390px layouts, both themes, error states, selected text contrast, and keyboard behavior. External payment, Plex, and email services were not exercised. Changes are local, not deployed.

The dedicated admin Overview is now implemented (see below). For returning members, a future option is moving subscription identifiers and password management entirely into Account so Home can center on access and watching.


## Dedicated admin Overview — October 31, 2026

Overview is the default landing page; existing `#view-donors` links still open Subscribers directly. The metric strip and system health now live on Overview. Subscribers retains its search, filters, actions, and detail workspace.

- Needs attention shows up to five accounts ranked using the existing billing/access/setup review rules. Each row opens that subscriber; View all needing review opens the filtered directory.
- Open support shows up to five unresolved threads, oldest update first. Each row opens the matching conversation. Both queues display total counts and explicit empty states.
- Refresh overview reloads dashboard data without triggering the directory's Plex sync action. Refresh errors retain the displayed queues and show the existing retry banner.
- Leaving Subscribers closes its detail pane, preventing a later viewport resize from reopening it over another section.

Validation: `ui-overview.js`, `ui-smoke.js`, and `ui-usability.js` passed against the isolated test instance. Overview coverage includes queue limits/ranking, resolved-thread exclusion, correct drill-through, retained data/retry, empty states, direct links, and 320px/390px layouts in addition to desktop and dark-theme previews. Synthetic records were supplied through browser request mocks. Screenshots are under `artifacts/ui-overview/`. Run `node scripts/manual/ui-overview.js` using the same environment variables as the other browser checks.

## Desktop height correction — October 31, 2026

Overview queue actions now sit in their headers. Desktop headers and short-screen spacing are more compact without shrinking body text. The subscriber workspace measures the actual space below its toolbar and gives the list and detail pane a shared height, with pagination outside the scrolling records. Expanded controls, short viewports, and narrower/zoomed layouts fall back to normal page scrolling when there is insufficient room. ResizeObserver updates the height after toolbar, error-banner, or viewport changes. Desktop entry transforms and automatic subscriber-selection page scrolling were removed so selection does not shift the workspace.

Validation: the Overview browser checks now cover 1366×768, 1440×900, and 1920×1080, asserting visible queue actions/pagination, matching pane heights, and unchanged page scroll on selection. Expanded filter/page controls, a 600px-high viewport, and a 960×540 reflow were exercised. Existing UI smoke and 137-subscriber pagination checks also passed. Screenshots are under `artifacts/ui-overview/overview-1366.png` and `artifacts/ui-overview/subscribers-1366.png` (plus larger sizes). Changes remain local.

## Admin desktop layout pass — December 3, 2026

Desktop rules live in `public/admin-desktop.css`, loaded after `ui.css` and scoped to the admin shell. Layout changes apply only where the sidebar is shown (above 900px); phones keep the existing layout.

- **Workspace bar:** one sticky bar holds the workspace name, the theme toggle, and Log out. Signed in, the toggle moves into the header, so it no longer floats on its own or misaligns at wide widths. Content uses the full width beside the sidebar.
- **Overview:** while setup is incomplete, System health sits above the metrics and starts open on wide screens. Once all checks pass, it returns to a compact strip at the bottom. Needs attention rows show a chevron.
- **Subscribers:** with nothing selected, the list is a full-width table (subscriber, review, source, access, last modified). Selecting a row brings back the split view with the detail pane. Search, review focus, filters, and reset share one toolbar row. Page size moved to the list footer. The "configure your media server" note is a warning callout with an Open Integrations button.
- **Subscriber details:** unavailable actions list their reason under the action group, linked with `aria-describedby`, because disabled buttons don't reliably show tooltips.
- **Integrations:** a sticky section index shows each section's status and marks the section in view. Summary cards jump to their section. Save is the primary button and Test is secondary. Page panels no longer nest three cards deep.
- **Notifications:** the alert email and the event checklist sit side by side, and the delay inputs are sized for a 3-digit number. The announcement editor is grouped into Banner and Button & behavior, with a sticky live preview beside it. Save comes before Send.
- **Admin account:** Username sits beside Current password, and the two new-password fields sit together. 2FA shows only the buttons that apply.

Validation: `npm test` (315 passed) and `ui-usability.js` passed. `ui-smoke.js` passes its admin steps, then times out on the member portal's `#member-next-library`. The same failure occurs without these changes. Screens were checked at 390, 1024, 1280, 1440, and 1920px, in light and dark, with no page errors or horizontal overflow.
