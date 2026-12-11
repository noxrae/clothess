/* The shop must quote the price it is about to charge.

   An order confirmation came back at 9,398.62 for a bag the checkout
   had just shown as 13,399. Neither figure was a sale -- the campaign
   was at 0% off. They were two different columns.

   The server prices an order from `product_variants.price`, inside
   create_pending_order, and that is the only authority there is. The
   browser was pricing from `products.base_price`, which is the default
   a variant STARTS from and is never updated afterwards. A shop that
   edits a variant's price leaves base_price behind, and from then on
   every figure on the card, in the bag, the cart and the checkout is a
   number the shop has no intention of charging.

   It stayed hidden because the product that prompted the sale had
   base_price and variant price both 4999. The one beside it did not:
   base_price 2100, sizes at 1100.

   So these checks follow a single price from the product row all the
   way to the cart total, with the two columns deliberately set apart,
   and fail if base_price is ever what comes out.

   The later half is the other thing that confirmation showed: shipping
   reading "Complimentary". That is correct -- but only because the
   admin's rule says so, and the defaults compiled into cart.js happen
   to be the same two numbers as the row in the database. Identical
   numbers prove nothing, so the admin's rule is stubbed to figures the
   defaults could never produce.

   Usage:  node tests/variant-pricing.cjs
*/
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://127.0.0.1:8173';

let fails = 0;
const ok = (m) => console.log('ok    ' + m);
const bad = (m) => { console.log('FAIL  ' + m); fails++; };
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

/* The cache key is bumped whenever the remembered shape changes, so it
   is read rather than copied -- a stale literal here would quietly
   stop testing anything. */
const CACHE_KEY = (read('assets/js/catalog-cache.js')
  .match(/const KEY = '([^']+)'/) || [])[1];
const BAG_KEY = (read('assets/js/bag.js').match(/var KEY = '([^']+)'/) || [])[1];

/* UUID-shaped, because bag.js refuses anything else. */
const PID = '00000000-0000-4000-8000-000000000011';
const V_M = '00000000-0000-4000-8000-0000000000b1';
const V_L = '00000000-0000-4000-8000-0000000000b2';

/* base_price is 2100 and no size costs that. Anything quoting 2100 is
   quoting the wrong column; 1100 and 1099.81 are the real prices, and
   the odd paise make an accidental match impossible. */
const PRODUCT = {
  id: PID, title: 'Priced Apart', slug: 'priced-apart',
  base_price: 2100, compare_at_price: null,
  short_description: '', category: { name: 'Hoodies' },
  product_images: [],
  options: [{ id: 'o1', name: 'Size', position: 0, values: [
    { id: 'ov-m', value: 'M', position: 0 }, { id: 'ov-l', value: 'L', position: 1 }
  ] }],
  variants: [
    { id: V_M, price: 1100, compare_at_price: null, stock_quantity: 5,
      is_active: true, position: 0, option_values: [{ option_value_id: 'ov-m' }] },
    { id: V_L, price: 1099.81, compare_at_price: null, stock_quantity: 5,
      is_active: true, position: 1, option_values: [{ option_value_id: 'ov-l' }] }
  ]
};

/* ------------------------------------------------------------------
   1. the database's own authority, so the expectation is not invented
------------------------------------------------------------------- */
function serverHalf() {
  console.log('\nwhat the database charges');
  const src = read('db/009_cash_on_delivery.sql');
  const at = src.indexOf('function create_pending_order');
  const body = at < 0 ? src : src.slice(at, src.indexOf('$$;', at) + 3);

  /v_variant\.price/.test(body)
    ? ok('create_pending_order prices the line from the variant')
    : bad('create_pending_order no longer reads v_variant.price');
  !/base_price/.test(body)
    ? ok('and never consults products.base_price')
    : bad('create_pending_order reads base_price - the authority has moved');
}

/* ------------------------------------------------------------------
   2. the browser, from the product row to the bag's index
------------------------------------------------------------------- */
async function modelHalf(browser) {
  console.log('\nthe product row, as the storefront reads it');
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  await page.goto(BASE + '/cart.html', { waitUntil: 'load' });

  const r = await page.evaluate(async (p) => {
    const sf = await import('/assets/js/storefront.js');
    const sm = sf.sizeModel(p);
    const it = sf.productToItem(p);
    return {
      sizes: sm.sizes.map((s) => ({ value: s.value, price: s.price })),
      head: sf.headlinePrice(p),
      item: { price: it.price, variants: it.variants.map((v) => ({ o: v.o[0], p: v.p })) },
      html: sf.priceHTMLFor(p)
    };
  }, PRODUCT);
  await page.close();

  JSON.stringify(r.sizes) === JSON.stringify([
    { value: 'M', price: 1100 }, { value: 'L', price: 1099.81 }])
    ? ok('each size carries its own price, not the product’s')
    : bad('sizeModel gave ' + JSON.stringify(r.sizes));

  r.head.price === 1099.81
    ? ok('the headline is the cheapest size somebody can actually buy')
    : bad('headlinePrice gave ' + JSON.stringify(r.head));

  r.item.price !== 2100
    ? ok('the bag’s copy of the product is not priced at base_price')
    : bad('productToItem still carries base_price as the price');

  JSON.stringify(r.item.variants) === JSON.stringify([
    { o: 'M', p: 1100 }, { o: 'L', p: 1099.81 }])
    ? ok('and every variant in it carries the price its size is sold at')
    : bad('the variants carry ' + JSON.stringify(r.item.variants));

  !/2,100/.test(r.html) && /1,099\.81/.test(r.html)
    ? ok('the card and the PDP heading quote a price the shop will honour')
    : bad('priceHTMLFor rendered ' + r.html);

  errs.length === 0 ? ok('no page errors') : bad('page errors: ' + errs.join(' | '));
}

/* ------------------------------------------------------------------
   3. the cart page: the figure a shopper actually reads
------------------------------------------------------------------- */
/* What catalog-cache.remember() leaves behind, with the sizes priced
   apart exactly as productToItem now builds them. */
const REMEMBERED = {
  id: PID, name: 'Priced Apart', type: '', vendor: 'Hoodies', category: 'Hoodies',
  blurb: '', price: 1099.81, image: '', imageH: 500, sheetH: 200,
  optionName: 'Size', sizes: ['M', 'L'],
  variants: [
    { id: V_M, a: true, o: ['M'], uuid: V_M, p: 1100 },
    { id: V_L, a: true, o: ['L'], uuid: V_L, p: 1099.81 }
  ],
  url: 'product.html?slug=priced-apart'
};

async function cartPage(browser, { entries, shipping }) {
  const ctx = await browser.newContext();
  await ctx.addInitScript(([ck, bk, pid, item, ents]) => {
    localStorage.setItem(ck, JSON.stringify({ [pid]: item }));
    localStorage.setItem(bk, JSON.stringify(ents));
  }, [CACHE_KEY, BAG_KEY, PID, REMEMBERED, entries]);

  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));

  /* bag-reconcile.js asks the shop which of the bag's variants still
     exist, and removes the ones it does not recognise. This bag is a
     fixture -- V_M and V_L are invented so the two sizes can be priced
     apart -- so the shop would rightly answer that neither is real and
     empty the bag before this test could read it.

     Only reconcile's own lookup is refused, matched on the `product_id`
     projection it alone asks for; every other variant read on the page
     goes through untouched. A refused lookup is the one case
     bag-reconcile treats as "unknown, change nothing", which leaves the
     fixture intact. Reconciliation itself is covered by
     tests/bag-reconcile.cjs, against real rows. */
  await page.route('**/rest/v1/product_variants*', (route) => (
    route.request().url().includes('select=product_id')
      ? route.abort()
      : route.continue()));

  /* The admin's rule, as cart.html reads it out of `settings`. */
  await page.route('**/rest/v1/settings*', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    headers: { 'access-control-allow-origin': '*' },
    body: JSON.stringify(shipping ? { value: shipping } : null)
  }));

  await page.goto(BASE + '/cart.html', { waitUntil: 'load' });
  await page.waitForFunction(() => {
    const e = document.querySelector('[data-cart-subtotal]');
    return e && e.textContent.trim();
  }, null, { timeout: 20000 });
  /* the settings read lands after the first draw and re-prices */
  await page.waitForTimeout(800);

  const out = await page.evaluate(() => ({
    sub: document.querySelector('[data-cart-subtotal]').textContent.trim(),
    ship: document.querySelector('[data-cart-shipping]').textContent.trim(),
    total: document.querySelector('[data-cart-total]').textContent.trim(),
    rows: [...document.querySelectorAll('.cart__row')].map((r) => r.textContent)
  }));
  await ctx.close();
  return { ...out, errs };
}

async function cartHalf(browser) {
  console.log('\nthe cart, with one of each size in the bag');
  /* 1100 + 1099.81 = 2199.81. base_price would have said 4200. */
  const r = await cartPage(browser, {
    entries: [{ id: V_M, quantity: 1 }, { id: V_L, quantity: 1 }],
    shipping: { free_above: 2000, flat_rate: 99 }
  });

  /2,199\.81/.test(r.sub)
    ? ok('the subtotal adds the two sizes at their own prices')
    : bad('the subtotal read ' + r.sub);
  !/4,200/.test(r.sub)
    ? ok('and is not twice base_price')
    : bad('the cart is still pricing from base_price: ' + r.sub);
  r.rows.some((t) => /1,100/.test(t)) && r.rows.some((t) => /1,099\.81/.test(t))
    ? ok('and each line shows the price of the size on that line')
    : bad('the lines read ' + JSON.stringify(r.rows));

  r.errs.length === 0 ? ok('no page errors') : bad('page errors: ' + r.errs.join(' | '));
}

/* ------------------------------------------------------------------
   4. shipping belongs to the admin, not to a constant in cart.js
------------------------------------------------------------------- */
async function shippingHalf(browser) {
  console.log('\nshipping follows the admin’s rule');

  /* Deliberately unreachable by the compiled-in defaults (2000 / 99),
     so a pass cannot be a coincidence. */
  const charged = await cartPage(browser, {
    entries: [{ id: V_M, quantity: 1 }],
    shipping: { free_above: 50000, flat_rate: 250 }
  });
  /250/.test(charged.ship) && !/Complimentary/i.test(charged.ship)
    ? ok('a free-delivery threshold the order misses charges the admin’s rate')
    : bad('shipping read ' + charged.ship);
  /1,350/.test(charged.total)
    ? ok('and the total is the subtotal plus that rate')
    : bad('the total read ' + charged.total);

  const free = await cartPage(browser, {
    entries: [{ id: V_M, quantity: 1 }],
    shipping: { free_above: 1, flat_rate: 250 }
  });
  /Complimentary/i.test(free.ship)
    ? ok('and a threshold the order clears says Complimentary')
    : bad('shipping read ' + free.ship);

  /* With no row at all the shop must still quote something, and the
     defaults in cart.js are what it quotes. */
  const none = await cartPage(browser, {
    entries: [{ id: V_M, quantity: 1 }], shipping: null
  });
  none.ship.trim()
    ? ok('an unreadable setting falls back rather than leaving a blank')
    : bad('shipping was left empty when the setting could not be read');
}

/* ------------------------------------------------------------------
   5. the one place that promised a threshold in words
------------------------------------------------------------------- */
function proseHalf() {
  console.log('\nshipping promised in prose');
  const src = read('account.html');
  /data-ship-rule/.test(src)
    ? ok('account.html names the rule from the admin’s setting')
    : bad('account.html still has a shipping threshold written into the page');
}

(async () => {
  if (!CACHE_KEY || !BAG_KEY) { bad('could not read the storage keys'); process.exit(1); }
  serverHalf();
  proseHalf();
  const browser = await chromium.launch();
  await modelHalf(browser);
  await cartHalf(browser);
  await shippingHalf(browser);
  await browser.close();
  console.log('\n' + (fails ? fails + ' FAIL' : 'all good — 0 FAIL'));
  process.exit(fails ? 1 : 0);
})();
