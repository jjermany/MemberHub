const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

async function main() {
  const origin = process.env.MEMBER_HUB_TEST_URL;
  assert.ok(origin && process.env.MEMBER_HUB_TEST_ADMIN_PASSWORD && process.env.MEMBER_HUB_TEST_MEMBER_PASSWORD, 'Use the isolated test:env credentials.');
  const url = new URL(origin);
  assert.ok(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname));
  const browser = await chromium.launch({ headless: true });
  const output = path.join(process.cwd(), 'artifacts', 'ui-usability');
  fs.mkdirSync(output, { recursive: true });
  const errors = [];
  try {
    const admin = await browser.newPage({ viewport: { width: 1440, height: 1000 }, colorScheme: 'light' });
    admin.on('pageerror', error => errors.push(error.message));
    const shot = async (page, name) => {
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
      await page.screenshot({ path: path.join(output, name), fullPage: true, animations: 'disabled' });
    };
    const fits = async (page, label) => {
      const value = await page.evaluate(() => [innerWidth, document.documentElement.scrollWidth]);
      assert.ok(value[1] <= value[0] + 1, `${label}: ${value}`);
    };
    const contrast = async (page, selectors) => {
      const failures = await page.evaluate(selectors => {
        const rgba = color => {
          const parts = color.match(/[\d.]+/g).map(Number);
          return [...parts.slice(0, 3), parts.length > 3 ? parts[3] : 1];
        };
        const background = element => {
          if (!element) return [255, 255, 255];
          const color = rgba(getComputedStyle(element).backgroundColor);
          const parent = background(element.parentElement);
          return color.slice(0, 3).map((value, index) => value * color[3] + parent[index] * (1 - color[3]));
        };
        const luminance = color => color.reduce((sum, channel, index) => {
          const value = channel / 255;
          return sum + (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4) * [0.2126, 0.7152, 0.0722][index];
        }, 0);
        return selectors.flatMap(selector => [...document.querySelectorAll(selector)].filter(element => element.getClientRects().length).flatMap(element => {
          const text = rgba(getComputedStyle(element).color);
          const behind = background(element);
          const foreground = text.slice(0, 3).map((channel, index) => channel * text[3] + behind[index] * (1 - text[3]));
          const a = luminance(foreground), b = luminance(behind);
          const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
          return ratio >= 4.5 ? [] : [{ selector, ratio: ratio.toFixed(2) }];
        }));
      }, selectors);
      assert.deepEqual(failures, [], 'Checked text must meet 4.5:1 contrast against solid/composited surfaces');
    };
    await admin.goto(origin);
    await admin.locator('#username').fill('admin');
    await admin.locator('#password').fill(process.env.MEMBER_HUB_TEST_ADMIN_PASSWORD);
    await admin.locator('#login-submit').click();
    await admin.locator('#dashboard').waitFor({ state: 'visible' });
    await admin.locator('#dashboard-view-overview').waitFor({ state: 'visible' });
    await admin.locator('#dashboard-tab-donors').click();
    const before = await admin.locator('#donors-list .donor-card').count();
    await admin.route('**/api/admin/dashboard*', route => route.fulfill({ status: 503, json: { error: 'Temporary test outage' } }));
    await admin.locator('#refresh-button').click();
    await admin.locator('#workspace-load-error').waitFor({ state: 'visible' });
    assert.equal(await admin.locator('#donors-list .donor-card').count(), before);
    assert.equal(await admin.locator('.notice-close').count(), 0, 'No false success notice');
    await shot(admin, 'admin-refresh-error.png');
    await admin.unroute('**/api/admin/dashboard*');
    await admin.locator('#workspace-retry').click();
    await admin.locator('#workspace-load-error').waitFor({ state: 'hidden' });

    const timestamp = '2026-10-19T12:00:00Z';
    const threads = [1, 2].map(id => ({ request: {
      id, subject: id === 1 ? 'Help connecting to my library' : 'Account question',
      donorDisplayName: id === 1 ? 'A long member name for checking the conversation header' : 'Second Member',
      donorEmail: `member${id}@example.test`, createdAt: timestamp, updatedAt: timestamp, resolved: false,
    }, messages: [{ authorRole: 'donor', authorName: 'Member', body: `Please help. ${'UnbrokenContent'.repeat(22)}`, createdAt: timestamp }] }));
    let failSupport = false;
    let failReply = true;
    const supportRoute = /\/api\/admin\/support(?:\/|\?|$)/;
    await admin.route(supportRoute, route => {
      if (route.request().method() !== 'GET') return route.fulfill(failReply
        ? { status: 503, json: { error: 'Test reply failure; draft retained.' } }
        : { json: { thread: { ...threads[0], messages: [...threads[0].messages, { authorRole: 'admin', authorName: 'Admin', body: 'Mock reply for UI verification only.', createdAt: timestamp }] } } });
      return route.fulfill({ status: failSupport ? 503 : 200, json: failSupport ? { error: 'Test support refresh failure.' } : { threads } });
    });
    await admin.locator('#dashboard-tab-support').click();
    await admin.locator('.support-request-card').first().waitFor();
    await admin.locator('#support-reply-admin').fill('Draft for the first member');
    await admin.locator('#support-refresh').click();
    await admin.locator('#support-panel[aria-busy="false"]').waitFor();
    assert.equal(await admin.locator('#support-reply-admin').inputValue(), 'Draft for the first member');
    await admin.locator('.support-request-card').nth(1).click();
    await admin.locator('#support-reply-admin').fill('A different reply draft');
    await admin.locator('.support-request-card').first().click();
    assert.equal(await admin.locator('#support-reply-admin').inputValue(), 'Draft for the first member');
    failSupport = true;
    await admin.locator('#support-refresh').click();
    await admin.locator('#support-error').waitFor({ state: 'visible' });
    assert.equal(await admin.locator('.support-request-card').count(), 2);
    assert.equal(await admin.locator('#support-reply-admin').inputValue(), 'Draft for the first member');
    await admin.locator('#support-reply-admin-form button[type="submit"]').click();
    await admin.locator('#support-reply-admin-status').filter({ hasText: 'Test reply failure' }).waitFor();
    assert.equal(await admin.locator('#support-reply-admin').inputValue(), 'Draft for the first member');
    await admin.locator('#support-delete-thread').click();
    await admin.locator('[role="alertdialog"]').waitFor();
    await admin.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await admin.locator('.confirm-cancel').focus();
    await admin.keyboard.press('Shift+Tab');
    assert.equal(await admin.locator('.confirm-ok').evaluate(element => element === document.activeElement), true);
    await admin.keyboard.press('Tab');
    assert.equal(await admin.locator('.confirm-cancel').evaluate(element => element === document.activeElement), true);
    await admin.keyboard.press('Escape');
    await admin.locator('[role="alertdialog"]').waitFor({ state: 'hidden' });
    await admin.waitForFunction(() => document.activeElement === document.getElementById('support-delete-thread'), null, { timeout: 5000 });
    await admin.locator('#support-search').fill('no such conversation');
    await admin.getByText('No matching conversations', { exact: true }).waitFor();
    await admin.locator('#support-search').fill('');
    await admin.locator('.support-request-card').first().click();
    assert.equal(await admin.locator('#support-reply-admin').inputValue(), 'Draft for the first member');
    failSupport = false;
    await admin.locator('#support-refresh').click();
    await admin.locator('#support-error').waitFor({ state: 'hidden' });
    failReply = false;
    await admin.locator('#support-reply-admin-form button[type="submit"]').click();
    await admin.locator('#support-reply-admin-status').filter({ hasText: 'Reply sent!' }).waitFor();
    assert.equal(await admin.locator('#support-reply-admin').inputValue(), '');
    const supportText = ['.support-request-meta', '#support-summary', '#support-request-meta', '.support-message-meta', '.support-status-open'];
    await contrast(admin, supportText);
    await shot(admin, 'admin-support.png');
    await admin.locator('#theme-toggle').click();
    await contrast(admin, supportText);
    await shot(admin, 'admin-support-dark.png');
    await admin.locator('#theme-toggle').click();
    for (const width of [390, 320]) {
      await admin.setViewportSize({ width, height: 844 });
      await fits(admin, `support ${width}`);
      await shot(admin, `admin-support-${width}.png`);
    }
    await admin.setViewportSize({ width: 1440, height: 1000 });
    await admin.unroute(supportRoute);
    const events = Array.from({ length: 25 }, (_, index) => ({
      eventType: index % 2 ? 'subscription.activated' : 'payment.failed', createdAt: timestamp,
      payload: JSON.stringify({ email: 'sample@example.test', reason: index === 0 ? 'needle-marker' : 'Example event', detail: 'LongPayload'.repeat(32) }),
    }));
    await admin.route('**/api/admin/dashboard*', async route => {
      const response = await route.fetch();
      const body = await response.json();
      await route.fulfill({ response, json: { ...body, events } });
    });
    await admin.locator('#dashboard-tab-donors').click();
    await admin.locator('#refresh-button').click();
    await admin.locator('.notice-close').waitFor();
    await admin.locator('.notice-close').focus();
    await admin.keyboard.press('Tab');
    assert.equal(await admin.locator('.notice-close').evaluate(element => element === document.activeElement), true);
    await admin.keyboard.press('Escape');
    await admin.locator('#dashboard-tab-logs').click();
    assert.equal(await admin.locator('#events-list > li').count(), 20);
    await admin.locator('#activity-show-more').click();
    assert.equal(await admin.locator('#events-list > li').count(), 25);
    assert.equal(await admin.locator('#events-list > li').nth(20).evaluate(element => element === document.activeElement), true);
    await admin.locator('#activity-search').fill('needle-marker');
    assert.equal(await admin.locator('#events-list > li').count(), 1);
    await admin.locator('.event-payload-details summary').click();
    await shot(admin, 'admin-activity.png');
    await admin.locator('#activity-tone').selectOption('success');
    await admin.getByText('No matching activity', { exact: true }).waitFor();
    await admin.locator('#activity-reset').click();
    for (const width of [390, 320]) {
      await admin.setViewportSize({ width, height: 844 });
      await fits(admin, `activity ${width}`);
    }

    const member = await browser.newPage({ viewport: { width: 390, height: 844 }, colorScheme: 'light', reducedMotion: 'reduce' });
    member.on('pageerror', error => errors.push(error.message));
    await member.route('**/api/customer/session*', route => route.fulfill({ status: 503, json: { error: 'Temporary member dashboard outage.' } }));
    await member.goto(`${origin}/dashboard`);
    await member.locator('#dashboard-retry').waitFor();
    await shot(member, 'member-load-retry.png');
    await member.unroute('**/api/customer/session*');
    await member.locator('#dashboard-retry').click();
    await member.locator('#login-panel').waitFor({ state: 'visible' });
    await member.locator('#forgot-password-link').click();
    await member.locator('#forgot-password-email').fill('paid.supporter@example.test');
    // Never send a real recovery email during browser QA.
    const recoveryRoute = '**/api/customer/password/reset/request';
    await member.route(recoveryRoute, route => route.fulfill({ status: 503, json: { error: 'Test reset failure.' } }));
    await member.locator('#forgot-password-submit').click();
    await member.locator('#forgot-password-status').filter({ hasText: 'Test reset failure.' }).waitFor();
    assert.equal(await member.locator('#forgot-password-email').inputValue(), 'paid.supporter@example.test');
    await member.unroute(recoveryRoute);
    await member.route(recoveryRoute, route => route.fulfill({ json: { message: 'Test recovery request accepted.' } }));
    await member.locator('#forgot-password-submit').click();
    await member.locator('#forgot-password-status').filter({ hasText: 'Test recovery request accepted.' }).waitFor();
    await member.locator('#forgot-password-cancel').click();
    await member.locator('#login-email').fill('paid.supporter@example.test');
    await member.locator('#login-password').fill(process.env.MEMBER_HUB_TEST_MEMBER_PASSWORD);
    await member.locator('#login-button').click();
    await member.locator('#dashboard-panel').waitFor({ state: 'visible' });
    await member.locator('#dashboard-tab-settings').click();
    assert.ok(await member.evaluate(() => parseFloat(getComputedStyle(document.getElementById('app')).animationDuration) < 0.001));
    await member.locator('#dashboard-tab-account').click();
    const memberText = ['#member-next-title', '#member-next-copy', '#member-name', '#member-email', '.section-intro p', '.member-setup-progress li'];
    await contrast(member, memberText);
    await member.locator('#theme-toggle').click();
    await contrast(member, memberText);
    await member.locator('#dashboard-tab-settings').click();
    const original = await member.locator('#profile-name').inputValue();
    let release;
    const saveGate = new Promise(resolve => { release = resolve; });
    await member.route('**/api/customer/profile*', async route => {
      await saveGate;
      await route.fulfill({ status: 503, json: { error: 'Profile save failed for this test.' } });
    });
    await member.locator('#profile-name').fill('Unsaved member name');
    await member.locator('#profile-save').click();
    await member.locator('#profile-form[aria-busy="true"]').waitFor();
    assert.equal(await member.locator('#profile-save').isDisabled(), true);
    release();
    await member.locator('#profile-status').filter({ hasText: 'Profile save failed' }).waitFor();
    assert.equal(await member.locator('#profile-name').inputValue(), 'Unsaved member name');
    assert.equal(await member.locator('#profile-save').isEnabled(), true);
    await member.unroute('**/api/customer/profile*');
    await member.locator('#profile-name').fill(original);
    await member.locator('#dashboard-tab-account').click();
    await member.locator('#dashboard-tab-account').focus();
    await member.keyboard.press('ArrowRight');
    assert.equal(await member.locator('#dashboard-tab-plex').getAttribute('aria-selected'), 'true');
    await member.emulateMedia({ forcedColors: 'active' });
    await fits(member, 'forced colors');
    await member.emulateMedia({ forcedColors: 'none' });
    await member.setViewportSize({ width: 320, height: 844 });
    await fits(member, 'member 320px');
    assert.ok(await member.locator('#profile-email').evaluate(element => parseFloat(getComputedStyle(element).fontSize) >= 16));
    await admin.unroute('**/api/admin/dashboard*');
    await admin.locator('#dashboard-tab-donors').click();
    await admin.locator('#prospect-share-open').click();
    await admin.locator('#prospect-share-form button[type="submit"]').click();
    await admin.locator('#prospect-share-url').waitFor({ state: 'visible' });
    const setupUrl = await admin.locator('#prospect-share-url').getAttribute('href');
    const setup = await browser.newPage({ viewport: { width: 390, height: 844 }, colorScheme: 'light' });
    setup.on('pageerror', error => errors.push(error.message));
    await setup.goto(setupUrl);
    await setup.locator('#account-email').waitFor({ state: 'visible' });
    await setup.locator('#account-email').fill('ui-onboarding@example.test');
    await setup.locator('#account-name').fill('A new member with a long display name');
    await setup.locator('#account-password').fill('UI-test-password-1234');
    await setup.locator('#account-confirm').fill('different-password-1234');
    await setup.locator('#account-submit').click();
    await setup.locator('#account-status').filter({ hasText: 'Passwords do not match' }).waitFor();
    await setup.route(/\/api\/share\/[^/]+\/account/, route => route.fulfill({ status: 503, json: { error: 'Test onboarding save failure.' } }));
    await setup.locator('#account-confirm').fill('UI-test-password-1234');
    await setup.locator('#account-submit').click();
    await setup.locator('#account-status').filter({ hasText: 'Test onboarding save failure.' }).waitFor();
    assert.equal(await setup.locator('#account-email').inputValue(), 'ui-onboarding@example.test');
    assert.equal(await setup.locator('#account-submit').isEnabled(), true);
    await contrast(setup, ['#account-status']);
    await shot(setup, 'member-onboarding.png');
    await setup.setViewportSize({ width: 320, height: 844 });
    await fits(setup, 'onboarding 320px');
    assert.deepEqual(errors, [], 'No runtime errors');
    console.log('Usability checks passed: retained data/drafts, retries, slow/failed save, support/activity search, dialog focus, selected text contrast, reduced motion, forced colors, onboarding, recovery, and narrow layouts. All message/recovery writes were mocked.');
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exit(1); });
