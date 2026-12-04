/* The admin's three order stages.

   Every order_status value must belong to exactly one tab, or an order
   falls between them and nobody ever sees it again. That is the check
   that matters most here; the rest is that the tabs filter and remember.

   CART_TEST_EMAIL / CART_TEST_PASSWORD must be an admin account. */
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://127.0.0.1:8173';
const EMAIL = process.env.CART_TEST_EMAIL;
const PASSWORD = process.env.CART_TEST_PASSWORD;

let fails = 0;
const ok = (m) => console.log('ok    ' + m);
const bad = (m) => { console.log('FAIL  ' + m); fails++; };

if (!EMAIL || !PASSWORD) {
  console.log('SKIP  set CART_TEST_EMAIL and CART_TEST_PASSWORD (an admin) to run this');
  process.exit(0);
}

/* Every value of the order_status enum in db/schema.sql. */
const ALL_STATUSES = ['pending', 'confirmed', 'packed', 'shipped',
  'delivered', 'cancelled', 'returned'];

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => bad('page error: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') bad('console: ' + m.text()); });

  await page.goto(BASE + '/admin/login.html', { waitUntil: 'load' });
  await page.fill('input[type=email]', EMAIL);
  await page.fill('input[type=password]', PASSWORD);
  await page.click('button[type=submit]');
  await page.waitForTimeout(3500);

  await page.goto(BASE + '/admin/orders.html', { waitUntil: 'load' });
  await page.waitForFunction(() => document.querySelectorAll('.ordertab').length === 3,
    null, { timeout: 20000 });
  await page.waitForTimeout(2500);

  const tabs = await page.$$eval('.ordertab', (els) => els.map((e) => ({
    stage: e.dataset.stage, text: e.textContent.trim(),
    on: e.classList.contains('is-on'), sel: e.getAttribute('aria-selected') })));
  tabs.length === 3 ? ok('three tabs: ' + tabs.map((t) => t.text).join(' | '))
                    : bad('expected three tabs, got ' + tabs.length);

  /* the critical one: no status may be unreachable */
  const cover = await page.evaluate((all) => {
    const seen = [];
    /* STAGES lives in the page's module scope, so read it off the
       dropdown instead: selecting each tab repopulates it. */
    return { all, seen };
  }, ALL_STATUSES);

  const perTab = {};
  for (const t of tabs) {
    await page.click(`.ordertab[data-stage="${t.stage}"]`);
    await page.waitForTimeout(1200);
    perTab[t.stage] = await page.$$eval('#f-status option',
      (els) => els.map((e) => e.value).filter(Boolean));
  }
  const covered = Object.values(perTab).flat();
  const missing = ALL_STATUSES.filter((s) => !covered.includes(s));
  const twice = ALL_STATUSES.filter((s) =>
    covered.filter((c) => c === s).length > 1);

  missing.length === 0
    ? ok('every order status belongs to a tab')
    : bad('these statuses are in no tab at all: ' + missing.join(', '));
  twice.length === 0
    ? ok('and none belongs to two')
    : bad('these statuses are in more than one tab: ' + twice.join(', '));

  /* the rows shown must match the tab */
  for (const t of tabs) {
    await page.click(`.ordertab[data-stage="${t.stage}"]`);
    await page.waitForTimeout(1500);
    /* Only the progress pill, never the payment one: `pending` is a
       value in both enums, so matching on text alone misreads a
       delivered order that has not been paid for. */
    const progress = await page.$$eval('tbody tr [data-progress]',
      (els) => els.map((e) => e.getAttribute('data-progress')));
    const allowed = perTab[t.stage];
    const strays = progress.filter((s) => !allowed.includes(s));
    strays.length === 0
      ? ok(`"${t.text.replace(/\s+/g, ' ')}" shows only its own statuses` +
           (progress.length ? ` (${[...new Set(progress)].join(', ')})` : ' (empty)'))
      : bad(`${t.stage} is showing ${[...new Set(strays)].join(', ')}`);
  }

  /* the chosen tab survives a reload */
  await page.click('.ordertab[data-stage="done"]');
  await page.waitForTimeout(900);
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(2500);
  const after = await page.$eval('.ordertab.is-on', (e) => e.dataset.stage);
  after === 'done' ? ok('the tab you were on is remembered across a reload')
                   : bad('after reloading the tab was ' + after);

  /* keyboard */
  await page.focus('.ordertab.is-on');
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(900);
  const moved = await page.$eval('.ordertab.is-on', (e) => e.dataset.stage);
  moved !== 'done' ? ok('arrow keys move between tabs (-> ' + moved + ')')
                   : bad('arrow keys did not move the tab');

  console.log('\n' + (fails ? fails + ' FAIL' : '0 FAIL'));
  await browser.close();
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error('HARNESS ERROR', e); process.exit(1); });
