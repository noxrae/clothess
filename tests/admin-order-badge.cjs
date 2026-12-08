/* The count of waiting orders, on the sidebar's Orders link.

   The point of it is that an admin on any screen can see that an order
   is waiting without going to look. So the checks are about the things
   that would quietly make it lie:

   - it must count the SAME statuses the New orders tab shows. If the
     badge counted a wider set, it would send somebody to a page that
     looks empty with a number still sitting beside it, and they would
     learn to ignore the number. One exported list now feeds both, and
     this watches the query that actually goes out.

   - zero must take it away. A badge that only ever appears is a badge
     that is wrong from the moment the last order is packed.

   - a failed count must leave no mark at all, and must not break the
     page it is decorating. It is furniture; the screen underneath it
     is the work.

   Usage:  node tests/admin-order-badge.cjs
*/
const { chromium } = require('playwright');
const { signIn, stubRest } = require('./admin-stub.cjs');
const BASE = process.env.BASE || 'http://127.0.0.1:8173';

let fails = 0;
const ok = (m) => console.log('ok    ' + m);
const bad = (m) => { console.log('FAIL  ' + m); fails++; };

/* Supabase sends the row count in content-range, and a browser can only
   read that header across origins because the server also names it in
   access-control-expose-headers. A stub that sets the first and not the
   second reports every count as zero -- so set both, as the real one
   does, or this file tests nothing. */
function stubOrderCount(page, count, { fail = false } = {}) {
  const seen = [];
  return page.route('**/rest/v1/orders*', (route) => {
    seen.push(decodeURIComponent(route.request().url()));
    if (fail) return route.fulfill({ status: 500, contentType: 'application/json',
      body: JSON.stringify({ message: 'nope' }) });
    return route.fulfill({
      status: 200, contentType: 'application/json',
      headers: { 'content-range': `0-0/${count}`,
                 'access-control-expose-headers': 'content-range' },
      body: '[]'
    });
  }).then(() => seen);
}

const badgeOf = (page) => page.evaluate(() => {
  const e = document.querySelector('.nav__count[data-count-for="orders.html"]');
  if (!e) return null;
  return { hidden: e.hidden, text: e.textContent,
           label: e.getAttribute('aria-label'),
           link: e.closest('a').getAttribute('href') };
});

/* campaigns.html is deliberately not the Orders screen: the badge has
   to arrive on a page that has nothing to do with orders. */
async function open(browser, count, opts) {
  const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  await signIn(page);
  await stubRest(page, [['/campaigns', []]]);
  const seen = await stubOrderCount(page, count, opts);
  await page.goto(BASE + '/admin/campaigns.html', { waitUntil: 'load' });
  await page.waitForSelector('.sidebar', { timeout: 20000 });
  await page.waitForTimeout(1500);
  return { page, errs, seen };
}

(async () => {
  const browser = await chromium.launch();

  /* ---------- two orders waiting ---------- */
  {
    console.log('\ntwo orders waiting, seen from a screen that is not Orders');
    const { page, errs, seen } = await open(browser, 2);
    const b = await badgeOf(page);

    b && !b.hidden && b.text === '2'
      ? ok('the Orders link carries a 2')
      : bad('the badge reads ' + JSON.stringify(b));

    b && b.label === '2 new orders'
      ? ok('and says what the 2 counts, so it is not read out as a bare digit')
      : bad('aria-label reads ' + JSON.stringify(b && b.label));

    const q = seen.find((u) => /status=in/.test(u)) || '';
    /pending/.test(q) && /confirmed/.test(q)
      ? ok('it counts pending and confirmed — the New orders tab\'s own set')
      : bad('the query asked for something else: ' + (q.split('?')[1] || q));
    !/packed|shipped|delivered|cancelled|returned/.test(q)
      ? ok('and nothing that tab would not show')
      : bad('it counted a status the New orders tab does not list: ' + q);

    errs.length === 0 ? ok('no page errors') : bad('page errors: ' + errs.join(' | '));
    await page.close();
  }

  /* ---------- nothing waiting ---------- */
  {
    console.log('\nnothing waiting');
    const { page } = await open(browser, 0);
    const b = await badgeOf(page);
    b && b.hidden && b.text === ''
      ? ok('the badge is gone, not sitting there showing a 0')
      : bad('the badge reads ' + JSON.stringify(b));
    await page.close();
  }

  /* ---------- more than the badge can hold ---------- */
  {
    console.log('\nmore orders than will fit');
    const { page } = await open(browser, 400);
    const b = await badgeOf(page);
    b && b.text === '99+'
      ? ok('it reads 99+ rather than widening the sidebar')
      : bad('the badge reads ' + JSON.stringify(b && b.text));
    b && b.label === '400 new orders'
      ? ok('and the real number is still announced')
      : bad('aria-label reads ' + JSON.stringify(b && b.label));
    await page.close();
  }

  /* ---------- the count fails ---------- */
  {
    console.log('\nthe count cannot be read');
    const { page, errs } = await open(browser, 0, { fail: true });
    const b = await badgeOf(page);
    b && b.hidden
      ? ok('no badge — better than a number nobody can trust')
      : bad('something was drawn anyway: ' + JSON.stringify(b));
    errs.length === 0
      ? ok('and the failure never reaches the page')
      : bad('page errors: ' + errs.join(' | '));
    (await page.$('#f-titleart'))
      ? ok('the screen underneath carried on loading')
      : bad('the page did not finish loading');
    await page.close();
  }

  await browser.close();
  console.log('\n' + (fails ? fails + ' FAIL' : 'all good — 0 FAIL'));
  process.exit(fails ? 1 : 0);
})();
