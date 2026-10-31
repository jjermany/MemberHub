const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

async function main() {
  const origin = process.env.MEMBER_HUB_TEST_URL;
  const password = process.env.MEMBER_HUB_TEST_ADMIN_PASSWORD;
  assert.ok(origin && password, 'Set the test URL and admin password from npm run test:env.');
  const target = new URL(origin);
  assert.ok(target.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(target.hostname));
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    // Read-only synthetic data: all subscriber actions remain untouched.
    await page.route('**/api/admin/dashboard*', async route => {
      const response = await route.fetch();
      const body = await response.json();
      const donors = Array.from({ length: 137 }, (_, i) => ({
        ...body.donors[0], id: 10000 + i,
        name: `Subscriber ${String(i + 1).padStart(3, '0')}`,
        email: `subscriber.${i + 1}@example.test`,
      }));
      await route.fulfill({ response, json: { ...body, donors } });
    });
    await page.goto(origin);
    await page.locator('#username').fill('admin');
    await page.locator('#password').fill(password);
    await page.locator('#login-submit').click();
    await page.locator('#dashboard').waitFor({ state: 'visible' });
    await page.locator('#dashboard-view-overview').waitFor({ state: 'visible' });
    await page.locator('#dashboard-tab-donors').click();
    await page.locator('#subscriber-filter-options > summary').click();
    await page.locator('#donors-sort').selectOption('name-asc');
    await page.locator('#subscriber-filter-options > summary').click();
    await page.locator('.subscriber-page-options > summary').click();
    const cards = page.locator('#donors-list .donor-card');
    assert.equal(await cards.count(), 15);
    assert.equal(await page.locator('#subscriber-page-number').innerText(), 'Page 1 of 10');
    await page.locator('[data-subscriber-page="last"]').click();
    assert.equal(await cards.count(), 2);
    assert.match(await page.locator('#subscriber-page-summary').innerText(), /136–137 of 137/);
    assert.equal(await page.locator('#subscriber-page-next').isDisabled(), true);
    await page.locator('#subscriber-page-input').fill('4');
    await page.locator('#subscriber-page-input').press('Enter');
    assert.match(await cards.first().innerText(), /Subscriber 046/);
    await page.locator('#subscriber-page-size').selectOption('30');
    assert.equal(await cards.count(), 30);
    assert.equal(await page.locator('#subscriber-page-input').inputValue(), '2');
    assert.match(await cards.first().innerText(), /Subscriber 031/);
    await page.locator('#subscriber-page-next').click();
    assert.equal(await page.locator('#subscriber-page-input').inputValue(), '3');
    await page.locator('#subscriber-page-previous').click();
    await cards.first().click();
    await page.locator('#donor-detail-modal').waitFor({ state: 'visible' });
    await page.locator('[data-subscriber-page="last"]').click();
    await page.locator('#donor-detail-modal').waitFor({ state: 'hidden' });
    await page.locator('#donors-search').fill('subscriber.137@');
    assert.equal(await cards.count(), 1);
    assert.equal(await page.locator('#subscriber-page-input').inputValue(), '1');
    await page.locator('#donors-search').fill('no-subscriber-matches');
    assert.equal(await cards.count(), 0);
    assert.equal(await page.locator('#subscriber-page-input').isDisabled(), true);
    assert.equal(await page.locator('[data-subscriber-page="first"]').isDisabled(), true);
    await page.locator('#donors-clear-filters').click();
    await page.locator('#subscriber-page-size').selectOption('50');
    assert.equal(await cards.count(), 50);
    await page.locator('#donors-list').evaluate(el => { el.scrollTop = el.scrollHeight; });
    assert.ok(await page.locator('#donors-list').evaluate(el => el.scrollTop > 0));
    await page.locator('[data-subscriber-page="next"]').first().click();
    assert.equal(await page.locator('#donors-list').evaluate(el => el.scrollTop), 0);
    const out = path.join(process.cwd(), 'artifacts', 'ui-subscribers');
    fs.mkdirSync(out, { recursive: true });
    await page.screenshot({ path: path.join(out, 'desktop.png'), fullPage: true });
    for (const width of [769, 1280, 1366]) {
      await page.setViewportSize({ width, height: 1000 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `No overflow at ${width}px`);
    }
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `No overflow at ${width}px`);
      assert.equal(await page.locator('#donors-list').evaluate(el => getComputedStyle(el).overflowY), 'visible');
      await page.locator('[data-subscriber-page="last"]').click();
      await page.locator('[data-subscriber-page="first"]').click();
      assert.equal(await page.locator('#donors-list').evaluate(el => el === document.activeElement), true);
      await page.screenshot({ path: path.join(out, `mobile-${width}.png`), fullPage: true });
    }
    assert.deepEqual(errors, []);
    console.log('Subscriber checks passed with 137 synthetic subscribers: pagination, page sizes, jump, search, selection, desktop scrolling, and mobile layout.');
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exit(1); });

