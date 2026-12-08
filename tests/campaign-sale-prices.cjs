/* A running sale has to be quoted the same everywhere.

   The database decides what is actually charged -- that is covered by
   tests/campaign-pricing.sql. What this checks is the other half: that
   every place the shopper sees a price agrees with it, and that a sale
   which is not running is quoted nowhere.

   db/015 need not be applied for this to run. The campaign_products
   read is answered here, in flight, so the pages run their own
   unmodified code against a sale we control.

   Usage:  node tests/campaign-sale-prices.cjs
           BASE=http://127.0.0.1:8173 node tests/campaign-sale-prices.cjs
*/
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://127.0.0.1:8173';

let fails = 0;
const ok = (m) => console.log('ok    ' + m);
const bad = (m) => { console.log('FAIL  ' + m); fails++; };

const hour = 3600e3;
const iso = (ms) => new Date(Date.now() + ms).toISOString();

/* The campaign states worth distinguishing. Only `running` may ever
   change a price. */
const CAMPAIGN = {
  running: { discount_percent: 25, state: 'live',
             starts_at: iso(-hour), ends_at: iso(24 * hour) },
  draft:   { discount_percent: 25, state: 'draft',
             starts_at: iso(-hour), ends_at: iso(24 * hour) },
  ended:   { discount_percent: 25, state: 'live',
             starts_at: iso(-48 * hour), ends_at: iso(-hour) },
  future:  { discount_percent: 25, state: 'live',
             starts_at: iso(24 * hour), ends_at: iso(48 * hour) }
};

/* Answer the sale read with `which` applied to `productIds`, and let
   every other request through untouched. */
async function withSale(page, productIds, which) {
  await page.route('**/rest/v1/campaign_products*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(productIds.map((id) => ({
        product_id: id, campaign: CAMPAIGN[which]
      })))
    }));
}

/* The products the shop is actually showing, with the prices drawn on
   their cards. */
async function shopCards(page) {
  return page.$$eval('.card', (els) => els.map((e) => ({
    href: e.querySelector('.card__link')?.getAttribute('href') || '',
    now: e.querySelector('.price__now')?.textContent.trim() || '',
    was: e.querySelector('.price__was')?.textContent.trim() || '',
    sale: !!e.querySelector('.price__now.is-sale'),
    flag: e.querySelector('.card__flag')?.textContent.trim() || ''
  })));
}

/* Read out of the module, not copied: the key is bumped whenever the
   remembered shape changes, and a stale literal here would wait for a
   bucket nothing ever writes. */
const CACHE_KEY = (require('fs').readFileSync(
  require('path').join(__dirname, '..', 'assets/js/catalog-cache.js'), 'utf8')
  .match(/const KEY = '([^']+)'/) || [])[1];

const num = (s) => Number(String(s).replace(/[^0-9.]/g, '')) || 0;

(async () => {
  const browser = await chromium.launch();

  /* ---------- find a product to work with, with no sale at all ------ */
  let slug = '', fullPrice = 0, productId = '';
  {
    const page = await browser.newPage();
    await withSale(page, [], 'running');          /* nothing on sale */
    await page.goto(BASE + '/shop.html', { waitUntil: 'load' });
    await page.waitForFunction(() => document.querySelector('.card__link'),
      null, { timeout: 20000 });
    const cards = await shopCards(page);
    if (!cards.length) { console.log('FAIL  the shop has no products to test with'); process.exit(1); }
    cards.some((c) => c.sale)
      ? bad('a card is marked on sale when nothing is on sale')
      : ok('with no sale running, every card shows its usual price');
    slug = (cards[0].href.split('slug=')[1] || '');
    fullPrice = num(cards[0].now);

    /* The page does not print its product id anywhere. The bag's own
       catalogue is keyed by it, though, and putting the piece in the
       bag is how it gets written -- so take the real path. */
    await page.goto(BASE + '/product.html?slug=' + slug, { waitUntil: 'load' });
    await page.waitForFunction(() => document.querySelector('.pdp__add'),
      null, { timeout: 20000 });
    const size = await page.$('.size:not([disabled])');
    if (size) await size.click();
    await page.click('.pdp__add');
    await page.waitForFunction(
      (key) => Object.keys(JSON.parse(localStorage.getItem(key) || '{}')).length,
      CACHE_KEY, { timeout: 20000 });
    productId = await page.evaluate(([key, want]) => {
      const all = JSON.parse(localStorage.getItem(key) || '{}');
      const hit = Object.values(all).find((it) => String(it.url || '').includes('slug=' + want));
      return (hit && hit.id) || Object.keys(all)[0] || '';
    }, [CACHE_KEY, slug]);
    await page.close();
  }

  if (!productId) {
    console.log('FAIL  could not determine the product id to put on sale');
    await browser.close();
    process.exit(1);
  }
  console.log('      testing with product ' + productId + ' at ' + fullPrice);
  const expected = Math.round(fullPrice * 0.75 * 100) / 100;

  /* ---------- a running sale, everywhere it is shown --------------- */
  {
    const page = await browser.newPage();
    await withSale(page, [productId], 'running');
    await page.goto(BASE + '/shop.html', { waitUntil: 'load' });
    await page.waitForFunction(() => document.querySelector('.card__link'),
      null, { timeout: 20000 });
    const card = (await shopCards(page)).find((c) => c.href.includes(slug));

    card && card.sale
      ? ok('the shop card is marked as a sale price')
      : bad('the shop card is not marked as a sale price');
    card && Math.abs(num(card.now) - expected) < 0.51
      ? ok('and quotes ' + card.now + ' for a piece that costs ' + fullPrice)
      : bad('the shop card quotes ' + (card && card.now) + ', expected about ' + expected);
    card && Math.abs(num(card.was) - fullPrice) < 0.51
      ? ok('with the usual price struck through beside it')
      : bad('the struck-through price is ' + (card && card.was) + ', expected ' + fullPrice);
    card && /%\s*off/i.test(card.flag)
      ? ok('and the card carries a "' + card.flag + '" flag')
      : bad('no discount flag on the card (' + (card && card.flag) + ')');

    /* the product page */
    await page.goto(BASE + '/product.html?slug=' + slug, { waitUntil: 'load' });
    await page.waitForFunction(() => document.querySelector('.pdp__price'),
      null, { timeout: 20000 });
    const pdp = await page.evaluate(() => ({
      now: document.querySelector('.pdp__price .price__now')?.textContent.trim() || '',
      was: document.querySelector('.pdp__price .price__was')?.textContent.trim() || '',
      line: document.querySelector('.pdp__saleline')?.textContent.trim() || ''
    }));
    Math.abs(num(pdp.now) - expected) < 0.51
      ? ok('the product page quotes the same ' + pdp.now)
      : bad('the product page quotes ' + pdp.now + ', expected about ' + expected);
    Math.abs(num(pdp.was) - fullPrice) < 0.51
      ? ok('and strikes through the usual price there too')
      : bad('the product page struck price is ' + pdp.was);
    /%\s*off/i.test(pdp.line)
      ? ok('and says so in words: "' + pdp.line + '"')
      : bad('the product page does not explain the discount');

    /* into the bag, and on to the cart page */
    await page.waitForFunction(() => document.querySelector('.pdp__add'),
      null, { timeout: 20000 });
    const anySize = await page.$('.size:not([disabled])');
    if (anySize) await anySize.click();
    await page.click('.pdp__add');
    await page.waitForTimeout(900);

    await page.goto(BASE + '/cart.html', { waitUntil: 'load' });
    await page.waitForFunction(() => document.querySelector('.cart__price'),
      null, { timeout: 20000 });
    const cartLine = num(await page.$eval('.cart__price', (e) => e.textContent));
    Math.abs(cartLine - expected) < 0.51
      ? ok('the bag quotes the sale price, not the usual one')
      : bad('the cart line is ' + cartLine + ', expected about ' + expected);
    await page.close();
  }

  /* ---------- a sale that is not running changes nothing ----------- */
  for (const which of ['draft', 'ended', 'future']) {
    const page = await browser.newPage();
    await withSale(page, [productId], which);
    await page.goto(BASE + '/shop.html', { waitUntil: 'load' });
    await page.waitForFunction(() => document.querySelector('.card__link'),
      null, { timeout: 20000 });
    const card = (await shopCards(page)).find((c) => c.href.includes(slug));
    card && !card.sale && Math.abs(num(card.now) - fullPrice) < 0.51
      ? ok('a ' + which + ' campaign discounts nothing on the shop')
      : bad('a ' + which + ' campaign changed the price to ' + (card && card.now));
    await page.close();
  }

  /* ---------- the campaign page itself ------------------------------ */
  {
    const page = await browser.newPage();
    /* No campaign row is served for a slug nobody published, which is
       what a revoked or finished sale looks like to a shopper. */
    await page.route('**/rest/v1/campaigns*', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
    await page.goto(BASE + '/campaign.html?sale=nothing-here', { waitUntil: 'load' });
    await page.waitForFunction(() => document.querySelector('.state'),
      null, { timeout: 20000 });
    const txt = await page.$eval('[data-campaign]', (e) => e.textContent);
    /finished/i.test(txt)
      ? ok('an unpublished sale page says the sale has finished and offers the shop')
      : bad('the campaign page said: ' + txt.slice(0, 120));
    /still in the collection/i.test(txt)
      ? ok('and points out the pieces are still on sale normally')
      : bad('it does not reassure the shopper the pieces are still available');
    await page.close();
  }

  console.log('\n' + (fails ? fails + ' FAIL' : '0 FAIL'));
  await browser.close();
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error('HARNESS ERROR', e); process.exit(1); });
