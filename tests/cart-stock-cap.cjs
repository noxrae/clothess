/* The two ways the bag could promise what the shop cannot send.

   PS-07  The stepper counted to 20 regardless of stock, so a shopper
          could ask for eight of a size with five left and only find
          out at checkout, after typing an address, when the server
          refused the order.

   PS-08  The header counted entries the cart could not draw. Delete a
          size in the admin and the badge still said "2" over a cart
          that said the bag was empty.

   Both are tested through the real bag on the real cart page, with the
   stock numbers rewritten in flight so the test does not depend on
   whatever the shop happens to be holding today.

   Usage:  node tests/cart-stock-cap.cjs
*/
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://127.0.0.1:8173';

const src = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const BAG_KEY = (src('assets/js/bag.js').match(/var KEY = '([^']+)'/) || [])[1];
const CACHE_KEY = (src('assets/js/catalog-cache.js').match(/const KEY = '([^']+)'/) || [])[1];

let fails = 0;
const ok = (m) => console.log('ok    ' + m);
const bad = (m) => { console.log('FAIL  ' + m); fails++; };

/* Rewrite stock in every PostgREST reply, as tests/sold-out.cjs does. */
async function withStock(page, rewrite) {
  await page.route('**/rest/v1/**', async (route) => {
    const res = await route.fetch();
    let body;
    try { body = await res.json(); } catch (e) { return route.fulfill({ response: res }); }
    const walk = (node) => {
      if (Array.isArray(node)) return node.forEach(walk);
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node.variants)) node.variants.forEach(rewrite);
      if (Array.isArray(node.product_variants)) node.product_variants.forEach(rewrite);
      Object.values(node).forEach(walk);
    };
    walk(body);
    route.fulfill({ response: res, body: JSON.stringify(body),
      headers: { ...res.headers(), 'content-length': undefined } });
  });
}

async function firstVariant(browser) {
  const page = await browser.newPage();
  await page.goto(BASE + '/shop.html', { waitUntil: 'load' });
  await page.waitForSelector('.card__link', { timeout: 20000 });
  const href = await page.$eval('.card__link', (a) => a.getAttribute('href'));
  await page.goto(BASE + '/' + href, { waitUntil: 'load' });
  await page.waitForSelector('.size', { timeout: 20000 });
  const id = await page.evaluate(() => {
    const cat = window.RUNWAY_CATALOG;
    for (const it of cat.items) for (const v of it.variants) if (v.a) return v.id;
    return null;
  });
  await page.close();
  return id;
}

/* Open the cart with one line already in the bag.

   The cart has no catalog of its own -- it rebuilds each line from
   what catalog-cache remembered -- so the product page has to be
   visited first, exactly as a shopper would, or the cart draws nothing
   and the test measures an empty page. The stock rewrite is installed
   before that visit so the remembered copy carries the stock we want. */
async function openCart(browser, rewrite) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => bad('page error: ' + e.message));
  if (rewrite) await withStock(page, rewrite);

  await page.goto(BASE + '/shop.html', { waitUntil: 'load' });
  await page.waitForSelector('.card__link', { timeout: 20000 });
  const href = await page.$eval('.card__link', (a) => a.getAttribute('href'));
  await page.goto(BASE + '/' + href, { waitUntil: 'load' });
  await page.waitForSelector('.size', { timeout: 20000 });
  await page.waitForTimeout(1000);

  /* Added through the page rather than written into storage: the cart
     rebuilds its lines from what catalog-cache remembered, and only an
     actual add puts the product there. Writing the bag entry directly
     leaves the cart with nothing to draw. */
  await page.click('.size:not([disabled])');
  await page.waitForTimeout(200);
  await page.click('.pdp__add');
  await page.waitForTimeout(600);

  const vid = await page.evaluate((k) => {
    const b = JSON.parse(localStorage.getItem(k) || '[]');
    return b.length ? b[0].id : null;
  }, BAG_KEY);

  await page.goto(BASE + '/cart.html', { waitUntil: 'load' });
  await page.waitForTimeout(2600);
  return { page, vid };
}

(async () => {
  if (!BAG_KEY || !CACHE_KEY) { bad('could not read the storage keys from source'); process.exit(1); }
  const browser = await chromium.launch();

  /* ---------- PS-07: the stepper stops at the stock ---------- */
  console.log('\nthe stepper against five in stock');
  {
    const { page, vid } = await openCart(browser, (v) => { v.stock_quantity = 5; });
    if (!vid) { bad('nothing reached the bag'); process.exit(1); }
    const cap = await page.evaluate((id) => window.StylingBag.capFor(id), vid);
    cap === 5 ? ok('the bag caps the line at 5') : bad('capFor says ' + cap + ', stock is 5');

    /* Climb past it the way a shopper would. */
    for (let i = 0; i < 10; i++) {
      const plus = await page.$$('.qty__btn');
      const last = plus[plus.length - 1];
      if (!last || await last.isDisabled()) break;
      await last.click();
      await page.waitForTimeout(150);
    }
    const shown = await page.$eval('.qty__val', (e) => Number(e.textContent));
    shown === 5 ? ok('clicking + repeatedly stops at 5, not 20')
                : bad('the stepper reached ' + shown + ' with 5 in stock');

    const note = await page.$eval('.cart__cap', (e) => e.textContent).catch(() => null);
    /Only 5 left/.test(note || '') ? ok('and it says "Only 5 left"')
                                   : bad('no stock note shown, got ' + JSON.stringify(note));

    const stored = await page.evaluate((k) => JSON.parse(localStorage.getItem(k) || '[]'), BAG_KEY);
    (stored[0] || {}).quantity === 5
      ? ok('and the bag itself never held more than 5')
      : bad('the stored bag holds ' + JSON.stringify(stored));
    await page.context().close();
  }

  /* An attempt to set it directly must be refused too, not just the
     button hidden -- the button is only the polite half. */
  console.log('\nasking the bag directly for more than exists');
  {
    const { page, vid } = await openCart(browser, (v) => { v.stock_quantity = 3; });
    await page.evaluate((id) => window.StylingBag.setQuantity(id, 19), vid);
    await page.waitForTimeout(300);
    const stored = await page.evaluate((k) => JSON.parse(localStorage.getItem(k) || '[]'), BAG_KEY);
    (stored[0] || {}).quantity === 3
      ? ok('setQuantity(19) against 3 in stock stores 3')
      : bad('stored ' + JSON.stringify(stored) + ' with 3 in stock');
    await page.context().close();
  }

  /* ---------- PS-08: the badge counts only what the cart can draw ---------- */
  console.log('\na size that no longer exists');
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => bad('page error: ' + e.message));
    /* A variant id that is not in any catalog: the admin deleted it. */
    const ghost = '00000000-dead-4000-8000-000000000000';
    await page.addInitScript(([bk, ck, id]) => {
      localStorage.removeItem(ck);
      localStorage.setItem(bk, JSON.stringify([{ id, quantity: 2 }]));
    }, [BAG_KEY, CACHE_KEY, ghost]);
    await page.goto(BASE + '/cart.html', { waitUntil: 'load' });
    await page.waitForTimeout(2800);

    const badge = await page.$eval('[data-cart-count]', (e) => e.textContent.trim());
    const empty = await page.evaluate(() => /bag is empty|nothing in your bag/i.test(document.body.innerText));
    if (empty) {
      badge === '0'
        ? ok('the cart is empty and the header agrees (0)')
        : bad(`the cart is empty but the header still says "${badge}"`);
    } else {
      bad('the cart drew something for a variant that does not exist');
    }
    await ctx.close();
  }

  await browser.close();
  console.log('\n' + (fails ? fails + ' FAIL' : 'all good — 0 FAIL'));
  process.exit(fails ? 1 : 0);
})();
