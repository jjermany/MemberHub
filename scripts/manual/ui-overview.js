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
    for (const [width, height] of [[1366, 768], [1440, 900], [1920, 1080]]) {
      await page.setViewportSize({ width, height });
      await page.locator('#dashboard-tab-overview').click();
      await page.evaluate(() => scrollTo(0, 0));
      for (const action of ['attention', 'support']) {
        const box = await page.locator(`[data-overview-action="${action}"]`).boundingBox();
        assert.ok(box.y >= 0 && box.y + box.height <= height, `Overview action fits ${width}x${height}`);
      }
      await page.screenshot({ path: path.join(output, `overview-${width}.png`), fullPage: true, animations: 'disabled' });
      await page.locator('#dashboard-tab-donors').click();
      await page.waitForFunction(() => document.querySelector('.donors-layout').classList.contains('fits-viewport'));
      await page.evaluate(() => scrollTo(0, 0));
      const before = await page.evaluate(() => scrollY);
      await page.locator('.donor-card').first().click();
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.equal(await page.evaluate(() => scrollY), before, 'Selecting a subscriber must not scroll the page');
      const bounds = await page.evaluate(() => {
        const box = selector => { const r = document.querySelector(selector).getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; };
        return { list: box('.subscriber-list-shell'), detail: box('.donor-detail'), pagination: box('#subscriber-pagination') };
      });
      assert.ok(bounds.pagination.bottom <= height, `Pagination visible at ${width}x${height}`);
      assert.ok(Math.abs(bounds.detail.bottom - bounds.list.bottom) <= 2, 'List and details share height');
      await page.screenshot({ path: path.join(output, `subscribers-${width}.png`), fullPage: false, animations: 'disabled' });
      await page.locator('#subscriber-filter-options > summary').click();
      await page.locator('.subscriber-page-options > summary').click();
      await page.locator('#donors-status-filter').selectOption('all');
      await page.locator('#subscriber-page-size').selectOption('30');
      await page.locator('#subscriber-filter-options > summary').click();
      await page.locator('.subscriber-page-options > summary').click();
    }
    // A short/zoomed viewport falls back to normal page scrolling.
    await page.setViewportSize({ width: 1366, height: 600 });
    await page.waitForFunction(() => !document.querySelector('.donors-layout').classList.contains('fits-viewport'));
    await page.setViewportSize({ width: 960, height: 540 });
    await page.keyboard.press('Escape');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.locator('#dashboard-tab-overview').click();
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
