const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
let chromium;
try {
  ({ chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright'));
} catch (error) {
  console.error('Browser checks require Playwright. Install it separately or set PLAYWRIGHT_MODULE to an existing module. See UI_AUDIT.md.');
  process.exit(1);
}

async function main() {
  const origin = process.env.MEMBER_HUB_TEST_URL;
  const adminPassword = process.env.MEMBER_HUB_TEST_ADMIN_PASSWORD;
  const memberPassword = process.env.MEMBER_HUB_TEST_MEMBER_PASSWORD;
  assert.ok(origin && adminPassword && memberPassword, 'Set MEMBER_HUB_TEST_URL, MEMBER_HUB_TEST_ADMIN_PASSWORD, and MEMBER_HUB_TEST_MEMBER_PASSWORD from npm run test:env.');
  const target = new URL(origin);
  assert.ok(target.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(target.hostname), 'This check only runs against a loopback test instance.');
  const browser = await chromium.launch({ headless: true });
  try {
    const out = path.join(process.cwd(), 'artifacts', 'ui-overhaul');
    fs.mkdirSync(out, { recursive: true });
    const errors = [];
    async function context(role) {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, colorScheme: 'light' });
      const page = await ctx.newPage();
      const takeScreenshot = page.screenshot.bind(page);
      page.screenshot = async options => { await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' })); return takeScreenshot({ ...options, animations: 'disabled' }); };
      page.on('pageerror', error => errors.push(`${role}: ${error.message}`));
      return page;
    }
    async function noOverflow(page, label) {
      const dimensions = await page.evaluate(() => ({ width: innerWidth, document: document.documentElement.scrollWidth }));
      assert.ok(dimensions.document <= dimensions.width + 1, `${label}: overflow ${JSON.stringify(dimensions)}`);
    }
    const admin = await context('admin');
    await admin.goto(origin);
    await admin.locator('#login-panel').waitFor({ state: 'visible' });
    await admin.screenshot({ path: path.join(out, 'admin-login.png'), fullPage: true });
    await admin.locator('#username').fill('admin');
    await admin.locator('#password').fill(adminPassword);
    await admin.locator('#login-submit').click();
    await admin.locator('#dashboard').waitFor({ state: 'visible' });
    await admin.locator('#dashboard-view-overview').waitFor({ state: 'visible' });
    await admin.locator('#dashboard-tab-donors').click();
    await admin.screenshot({ path: path.join(out, 'admin-subscribers.png'), fullPage: true });
    await noOverflow(admin, 'admin desktop');
    await admin.locator('#donors-search').fill('paid.supporter');
    await admin.getByRole('button', { name: /Manage .*Paid access/ }).waitFor();
    assert.equal(await admin.locator('#donors-list .donor-card').count(), 1);
    await admin.getByRole('button', { name: /Manage .*Paid access/ }).click();
    await admin.getByRole('region', { name: /Paid Supporter|UI Review Member/, exact: true }).waitFor();
    assert.equal(await admin.evaluate(() => document.body.style.overflow), '');
    await noOverflow(admin, 'desktop subscriber details');
    await admin.screenshot({ path: path.join(out, 'admin-subscriber-detail.png'), fullPage: true });
    await admin.setViewportSize({ width: 390, height: 844 });
    await admin.getByRole('dialog', { name: /Paid Supporter|UI Review Member/, exact: true }).waitFor();
    assert.equal(await admin.evaluate(() => document.body.style.overflow), 'hidden');
    await admin.screenshot({ path: path.join(out, 'admin-mobile-detail.png') });
    await admin.keyboard.press('Escape');
    await admin.getByRole('dialog', { name: /Paid Supporter|UI Review Member/, exact: true }).waitFor({ state: 'hidden' });
    await admin.setViewportSize({ width: 1440, height: 1000 });
    await admin.locator('#donors-search').fill('');
    await admin.locator('#donors-review-filter').selectOption('setup');
    assert.ok(await admin.locator('#donors-list .donor-card').count() > 0);
    assert.equal(await admin.locator('#donors-list').getByRole('button', { name: /Paid access/ }).count(), 0);
    await admin.locator('#donors-review-filter').selectOption('billing');
    await admin.getByText('No subscribers match this view', { exact: true }).waitFor();
    await admin.locator('#donors-list').getByRole('button', { name: 'Reset filters' }).click();
    assert.equal(await admin.locator('#donors-review-filter').inputValue(), 'all');
    await admin.locator('#subscriber-filter-options > summary').click();
    await admin.locator('#donors-sort').selectOption('attention-desc');
    assert.match(await admin.locator('#subscriber-filter-count').innerText(), /custom sort/);
    await admin.locator('#subscriber-filter-options > summary').click();
    assert.equal(await admin.locator('#donors-list .donor-card-review').count(), 3);
    await admin.locator('#donors-clear-filters').click();
    await admin.getByRole('button', { name: /Manage .*Paid access/ }).click();
    await admin.getByRole('button', { name: /Manage Trial Supporter, Trial access/ }).click();
    await admin.getByRole('region', { name: 'Trial Supporter', exact: true }).waitFor();
    assert.equal(await admin.locator('#donors-list .donor-card.selected').count(), 1);
    await admin.screenshot({ path: path.join(out, 'admin-review-workspace.png'), fullPage: true });
    await admin.keyboard.press('Escape');
    await admin.locator('#donor-detail-modal').waitFor({ state: 'hidden' });
    for (const name of ['integration', 'notifications', 'support', 'logs', 'account', 'donors']) {
      await admin.locator(`#dashboard-tab-${name}`).click();
      await admin.locator(`#dashboard-view-${name}`).waitFor({ state: 'visible' });
    }
    await admin.locator('#dashboard-tab-donors').focus();
    await admin.keyboard.press('ArrowDown');
    assert.equal(await admin.locator('#dashboard-tab-integration').getAttribute('aria-selected'), 'true');
    await admin.locator('#dashboard-tab-donors').click();
    await admin.locator('#theme-toggle').click();
    await admin.screenshot({ path: path.join(out, 'admin-dark.png'), fullPage: true });
    await admin.setViewportSize({ width: 390, height: 844 });
    await noOverflow(admin, 'admin mobile');
    await admin.screenshot({ path: path.join(out, 'admin-mobile.png'), fullPage: true });

    const member = await context('member');
    await member.goto(`${origin}/dashboard`);
    await member.locator('#login-panel').waitFor({ state: 'visible' });
    await member.screenshot({ path: path.join(out, 'member-login.png'), fullPage: true });
    await member.locator('#login-email').fill('paid.supporter@example.test');
    await member.locator('#login-password').fill(memberPassword);
    await member.locator('#login-button').click();
    await member.locator('#dashboard-panel').waitFor({ state: 'visible' });
    // The seeded paid supporter has not chosen libraries yet, so sign-in opens
    // Setup on the library picker and Home points back to it.
    await member.locator('#step-libraries-grid input.member-library-input').first().waitFor({ state: 'visible' });
    assert.equal(await member.locator('#dashboard-tab-plex').getAttribute('aria-selected'), 'true');
    await member.locator('#dashboard-tab-account').click();
    assert.equal(await member.locator('#member-next-title').textContent(), 'Choose your libraries');
    assert.equal(await member.locator('#member-next-library').isVisible(), false);
    await member.locator('#dashboard-setup-link').click();
    await member.locator('#dashboard-tabpanel-plex').waitFor({ state: 'visible' });
    await member.waitForFunction(() => Boolean(document.activeElement && document.activeElement.closest('#step-libraries-grid')));
    await member.locator('#dashboard-tab-account').click();
    await member.screenshot({ path: path.join(out, 'member-home.png'), fullPage: true });
    await noOverflow(member, 'member desktop');
    assert.equal(await member.locator('#profile-form').isVisible(), false);
    assert.equal(await member.locator('#invite-form').isVisible(), false);
    await member.locator('[data-member-navigation="invites"]').click();
    await member.locator('#invite-form').waitFor({ state: 'visible' });
    await member.locator('#dashboard-tab-settings').click();
    await member.locator('#profile-form').waitFor({ state: 'visible' });
    await member.locator('#password-form').waitFor({ state: 'visible' });
    const originalName = await member.locator('#profile-name').inputValue();
    await member.locator('#profile-name').fill('UI Review Member');
    await member.locator('#profile-save').click();
    await member.locator('#profile-status').filter({ hasText: /saved|updated/i }).waitFor();
    assert.equal(await member.locator('#profile-name').inputValue(), 'UI Review Member');
    await member.screenshot({ path: path.join(out, 'member-account.png'), fullPage: true });
    await member.locator('#dashboard-tab-account').click();
    await member.locator('#change-password-button').click();
    assert.equal(await member.locator('#dashboard-tab-settings').getAttribute('aria-selected'), 'true');
    assert.equal(await member.locator('#password-new').isVisible(), true);
    for (const name of ['plex', 'support', 'resources', 'account']) {
      await member.locator(`#dashboard-tab-${name}`).click();
      await member.locator(`#dashboard-tabpanel-${name}`).waitFor({ state: 'visible' });
    }
    await member.locator('#theme-toggle').click();
    await member.screenshot({ path: path.join(out, 'member-dark.png'), fullPage: true });
    for (const width of [390, 320]) {
      await member.setViewportSize({ width, height: 844 });
      for (const name of ['account', 'settings', 'invites', 'plex', 'support', 'resources']) {
        await member.locator(`#dashboard-tab-${name}`).click();
        await noOverflow(member, `member ${width}px ${name}`);
      }
      await member.locator('#dashboard-tab-account').click();
      await member.screenshot({ path: path.join(out, `member-mobile-${width}.png`), fullPage: true });
      await admin.setViewportSize({ width, height: 844 });
      for (const name of ['donors', 'integration', 'notifications', 'support', 'logs', 'account']) {
        await admin.locator(`#dashboard-tab-${name}`).click();
        await noOverflow(admin, `admin ${width}px ${name}`);
      }
    }
    await member.locator('#dashboard-tab-settings').click();
    await member.locator('#profile-name').fill(originalName);
    await member.locator('#profile-save').click();
    await member.locator('#profile-status').filter({ hasText: /saved|updated/i }).waitFor();
    // Exercise guidance against mocked response states, without changing the database.
    let guidanceScenario = {};
    await member.route('**/api/customer/session*', async route => {
      const response = await route.fetch();
      const body = await response.json();
      body.donor = { ...body.donor, ...guidanceScenario };
      // Treat libraries as chosen so the later setup states can be reached.
      body.libraries = { ...body.libraries, needsChoice: false };
      await route.fulfill({ response, json: body });
    });
    for (const scenario of [
      { donor: { emailVerified: false, hasPassword: false }, title: 'Verify your email address', target: 'plex' },
      { donor: { hasPassword: false }, title: 'Finish securing your account', target: 'settings' },
      { donor: { plexLinked: false }, title: 'Connect your Plex account', target: 'plex' },
      { donor: { status: 'trial', accessExpiresAt: new Date(Date.now() + 86400000).toISOString() }, title: 'Your trial is ending soon', target: 'plex' },
      { donor: { status: 'active' }, title: 'Your membership is active', target: 'library' },
      { donor: { courtesyAccess: true, status: 'cancelled' }, title: 'Your complimentary access is active', target: 'library' },
    ]) {
      guidanceScenario = scenario.donor;
      await member.reload();
      await member.locator('#dashboard-panel').waitFor({ state: 'visible' });
      await member.locator('#dashboard-tab-account').click();
      assert.equal(await member.locator('#member-next-title').textContent(), scenario.title);
      await noOverflow(member, `guidance ${scenario.title}`);
      if (scenario.target === 'library') {
        await member.locator('#member-next-library').waitFor({ state: 'visible' });
        if (scenario.donor.courtesyAccess) assert.equal(await member.locator('#member-status').getAttribute('data-status'), 'active');
      }
      else {
        await member.locator('#dashboard-setup-link').click();
        await member.locator(`#dashboard-tabpanel-${scenario.target}`).waitFor({ state: 'visible' });
      }
    }
    await member.unroute('**/api/customer/session*');
    assert.deepEqual(errors, [], 'No browser runtime errors');
    console.log('UI smoke passed: sign-in, navigation, responsive subscriber pane/dialog, review filtering and reset, member guidance states and actions, profile save, themes, and overflow at 320px and 390px.');
  } finally {
    await browser.close();
  }
}
main().catch(error => { console.error(error); process.exit(1); });
