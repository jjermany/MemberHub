const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

async function main() {
  const origin = process.env.MEMBER_HUB_TEST_URL;
  assert.ok(origin && process.env.MEMBER_HUB_TEST_ADMIN_PASSWORD);
  const url = new URL(origin);
  assert.ok(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname));
  const browser = await chromium.launch({ headless: true });
  const output = path.join(process.cwd(), 'artifacts', 'ui-overview');
  fs.mkdirSync(output, { recursive: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, colorScheme: 'light' });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    let empty = false, failed = false;
    const threads = Array.from({ length: 7 }, (_, index) => ({ request: {
      id: index + 1, subject: `Support question ${index + 1}`, donorEmail: `member${index}@example.test`,
      updatedAt: `2026-10-${String(20 + index).padStart(2, '0')}T12:00:00Z`, resolved: index === 6,
    }, messages: [] }));
    await page.route('**/api/admin/dashboard*', async route => {
      if (failed) return route.fulfill({ status: 503, json: { error: 'Overview refresh unavailable' } });
      const response = await route.fetch();
      const body = await response.json();
      const donors = Array.from({ length: 7 }, (_, index) => ({ ...body.donors[0], id: index + 100,
        name: `Review Member ${index}`, email: `review${index}@example.test`,
        hasPassword: false, emailVerified: false, paypalRefreshError: index === 6 ? 'Billing refresh failed' : '',
      }));
      await route.fulfill({ response, json: { ...body, donors: empty ? [] : donors, support: { threads: empty ? [] : threads } } });
    });
    await page.route('**/api/admin/support*', route => route.fulfill({ json: { threads } }));
    await page.goto(origin);
    await page.locator('#username').fill('admin');
    await page.locator('#password').fill(process.env.MEMBER_HUB_TEST_ADMIN_PASSWORD);
    await page.locator('#login-submit').click();
    await page.locator('#dashboard-view-overview').waitFor({ state: 'visible' });
    await page.waitForFunction(() => document.getElementById('overview-attention-count').textContent === '7');
    assert.equal(await page.locator('#overview-attention-list li').count(), 5);
    assert.match(await page.locator('#overview-attention-list li').first().innerText(), /Review Member 6/);
    assert.equal(await page.locator('#overview-support-count').innerText(), '6');
    assert.equal(await page.locator('#overview-support-list li').count(), 5);
    assert.match(await page.locator('#overview-support-list li').first().innerText(), /Support question 1/);
    await page.screenshot({ path: path.join(output, 'desktop.png'), fullPage: true, animations: 'disabled' });
    await page.locator('#overview-attention-list button').first().click();
    await page.locator('#dashboard-view-donors').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#donors-review-filter').inputValue(), 'attention');
    assert.equal(await page.locator('.donor-card.selected').getAttribute('data-donor-id'), '106');
    await page.locator('#dashboard-tab-overview').click();
    await page.locator('#overview-support-list button').nth(1).click();
    await page.locator('#dashboard-view-support').waitFor({ state: 'visible' });
    assert.match(await page.locator('.support-request-card[aria-current="true"]').innerText(), /Support question 2/);
    await page.locator('#dashboard-tab-overview').click();
    failed = true;
    await page.locator('#overview-refresh').click();
    await page.locator('#workspace-load-error').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#overview-attention-list li').count(), 5);
    failed = false;
    await page.locator('#overview-refresh').click();
    await page.locator('#workspace-load-error').waitFor({ state: 'hidden' });
    await page.locator('#theme-toggle').click();
    await page.screenshot({ path: path.join(output, 'dark.png'), fullPage: true, animations: 'disabled' });
    await page.locator('#theme-toggle').click();
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await page.screenshot({ path: path.join(output, `mobile-${width}.png`), fullPage: true, animations: 'disabled' });
    }
    empty = true;
    await page.locator('#overview-refresh').click();
    await page.locator('#overview-attention-empty').waitFor({ state: 'visible' });
    await page.locator('#overview-support-empty').waitFor({ state: 'visible' });
    await page.goto(`${origin}/#view-donors`);
    await page.locator('#dashboard-view-donors').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#admin-setup-checklist').isVisible(), false);
    assert.deepEqual(errors, []);
    console.log('Overview passed: landing page, capped/ranked queues, direct actions, retained data on error, retry, empty states, deep links, themes, and mobile widths.');
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exit(1); });
