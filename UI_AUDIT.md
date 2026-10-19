# UI audit — October 19, 2026

## Changes

| Area | Finding | Enhancement |
| --- | --- | --- |
| Visual system | Teal, violet, cyan, and amber competed for emphasis. | Shared blue actions, slate backgrounds, consistent borders, and semantic status colors. |
| Admin login | Placeholder-dependent fields and oversized decorative effects. | Persistent field labels, a focused sign-in card, blue submit action, and simpler icon treatment. |
| Member login | Wide form, inconsistent heading, and crowded secondary links. | Compact branded card, clear heading, full-width submit button, and separate recovery/admin links. |
| Light theme | Member labels, inputs, security cards, badges, and dialogs used dark-only colors. | Theme-aware foregrounds and surfaces, including support, referral, recovery, and 2FA components. |
| Admin workspace | Inconsistent navigation, cards, filters, and setting controls. | Shared selection styling, quieter metric cards, stronger field boundaries, and consistent surfaces. |
| Mobile | Member navigation required horizontal scrolling; admin logout text wrapped. | Two-column member tab navigation and a stacked admin header with an unbroken logout label. |
| Onboarding | Decorative headline gradients and low-contrast primary CTA text. | Plain readable headings and white text on blue actions. |
| About page | Separate gradient-heavy treatment. | Consistent background, readable headline, and shared semantic colors. |

The presentation refinements live in `public/ui.css`, loaded after each page's existing styles. Existing IDs, form names, handlers, API routes, authentication, billing, and access-management logic are preserved. Existing hidden-state rules, reduced-motion support, keyboard navigation, and focus handling remain in place.

## Validation

- `npm test`: all 184 tests passed, including authentication, 2FA, billing, Plex, courtesy access, support, accessibility, and shared design-system checks.
- `git diff --check`: passed.
- Browser review used the repository's isolated test environment with temporary credentials and a temporary database.
- Checked admin and member sign-in, light/dark themes, all six admin tabs, subscriber detail dialog, invite dialog, member Home, Setup & billing, Support, and Resources.
- Created a setup link without an email recipient in the isolated instance and reviewed its onboarding page in both themes.
- Checked password-recovery expansion and 390px mobile sign-in/admin/member layouts; checked document width for horizontal overflow.
- Reviewed the member navigation adjustment and admin header after the mobile refinements.

## Limits

Live PayPal checkout, Plex authorization, and SMTP delivery were not exercised against external services. Their existing automated tests pass. Browser review used Chromium; Safari/iOS hardware was not available. Two-factor verification and later onboarding steps retain their existing behavior and received shared styling plus automated regression coverage, rather than a full live external-service walkthrough.
