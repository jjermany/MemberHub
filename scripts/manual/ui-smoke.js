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
    await admin.screenshot({ path: path.join(out, 'admin-subscribers.png'), fullPage: true });
    await noOverflow(admin, 'admin desktop');
    await admin.locator('#donors-search').fill('paid.supporter');
    await admin.getByRole('button', { name: /Manage .*Paid access/ }).waitFor();
    assert.equal(await admin.locator('#donors-list .donor-card').count(), 1);
    await admin.getByRole('button', { name: /Manage .*Paid access/ }).click();
    await admin.getByRole('dialog', { name: /Paid Supporter|UI Review Member/, exact: true }).waitFor();
    await admin.screenshot({ path: path.join(out, 'admin-subscriber-detail.png') });
    await admin.keyboard.press('Escape');
    await admin.getByRole('dialog', { name: /Paid Supporter|UI Review Member/, exact: true }).waitFor({ state: 'hidden' });
    await admin.locator('#donors-search').fill('');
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
    assert.deepEqual(errors, [], 'No browser runtime errors');
    console.log('UI smoke passed: sign-in, sidebar and tab navigation, keyboard navigation, subscriber filtering/dialog, member profile save, shortcuts, password navigation, themes, and responsive overflow at 320px and 390px.');
  } finally {
    await browser.close();
  }
}
main().catch(error => { console.error(error); process.exit(1); });
