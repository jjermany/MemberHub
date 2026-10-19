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

- `npm test`: **184 passed, 0 failed**.
- `git diff --check` and JavaScript syntax checks passed.
- Headless Chromium checks used the repository's isolated, seeded test environment with temporary credentials and a temporary database.
- Verified Admin and member login; all six sections for both roles; subscriber search, detail dialog, and Escape dismissal; up/down sidebar navigation; member shortcuts; profile save; and Change password navigation.
- Checked both themes, desktop layout, and every section for horizontal overflow at 390px and 320px. No browser runtime errors occurred.
- Screenshots were reviewed and iterated to correct membership-card contrast, helper-text contrast, stale directional copy, and mobile subscriber truncation.
- Authentication, billing, access-management, API, and external-service logic are unchanged. UI-specific JavaScript changes only select existing panels and support vertical keyboard navigation.

## Previews

- [Admin Subscribers](artifacts/ui-overhaul/admin-subscribers.png)
- [Member Home](artifacts/ui-overhaul/member-home.png)
- [Member Account](artifacts/ui-overhaul/member-account.png)
- [Admin login](artifacts/ui-overhaul/admin-login.png)
- [Member login](artifacts/ui-overhaul/member-login.png)
- [Admin mobile](artifacts/ui-overhaul/admin-mobile.png)
- [Member mobile](artifacts/ui-overhaul/member-mobile-390.png)

## Repeat the browser checks

The optional `npm run test:ui` command uses `scripts/manual/ui-smoke.js`. Install Playwright separately, or set `PLAYWRIGHT_MODULE` to an existing Playwright/Playwright Core module. No dependency was added to the application.

1. Run `npm run test:env` and keep the isolated instance running.
2. In another PowerShell terminal, set `MEMBER_HUB_TEST_URL`, `MEMBER_HUB_TEST_ADMIN_PASSWORD`, and `MEMBER_HUB_TEST_MEMBER_PASSWORD` from its generated `MEMBER_HUB_TEST_ENV` values.
3. Run `npm run test:ui`. Screenshots are written under `artifacts/ui-overhaul/`.

The browser check only accepts loopback HTTP origins. It uses the seeded account, saves its profile to verify the form, and restores its original display name on success. Use the isolated test environment described above.

## Limits

Live PayPal checkout, Plex authorization, and SMTP delivery were not exercised against external services; their existing automated tests pass. Safari/iOS hardware was not available. Two-factor verification and later onboarding steps retain their existing behavior and shared styling, with automated regression coverage rather than a live external-service walkthrough. The changes are local and have not been deployed.
