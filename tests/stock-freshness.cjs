/* Stock the shopper is shown must be the stock the shop has.

   Two halves, and they fail in opposite directions.

   ---- the browser half ----

   bag.js builds an index of window.RUNWAY_CATALOG and memoises it.
   catalog-cache.js registers the REMEMBERED items first, straight out
   of localStorage, which is a snapshot of whatever was true the last
   time the shopper touched those pieces. The real product arrives from
   the network a moment later and REPLACES that item object -- so an
   index built in between is holding the old object and the old
   availability for ever.

   Both directions of that are bad, and this checks both:
     - restocked since the snapshot: the shopper is told to "choose an
       available size" for a size the admin can see sitting in stock.
     - sold out since the snapshot: the piece still looks addable.

   ---- the SQL half ----

   Stock is only ever really decided in the database, so the properties
   that matter are properties of those functions: decrement once, never
   below zero, and never twice for the same order however many times
   the Edge Function is retried. These are read out of the migrations
   rather than executed -- running them would need the service key, and
   the shape is what regresses.

   Usage:  node tests/stock-freshness.cjs
*/
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://127.0.0.1:8173';

let fails = 0;
const ok = (m) => console.log('ok    ' + m);
const bad = (m) => { console.log('FAIL  ' + m); fails++; };
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

/* Read, not copied: the key is bumped whenever the remembered shape
   changes, and a stale literal here would seed a bucket nothing reads
   and pass without testing anything. */
const CACHE_KEY = (read('assets/js/catalog-cache.js')
  .match(/const KEY = '([^']+)'/) || [])[1];

/* ------------------------------------------------------------------
   1. the database is the only thing that really decides stock
------------------------------------------------------------------- */
function sqlHalf() {
  console.log('\nthe commit functions, as the migrations define them');

  const paths = {
    'cash on delivery': ['db/009_cash_on_delivery.sql', 'confirm_cod_order'],
    'online payment': ['db/004_checkout.sql', 'confirm_order_payment']
  };

  for (const [label, [file, fn]] of Object.entries(paths)) {
    const src = read(file);
    const at = src.indexOf('function ' + fn);
    if (at < 0) { bad(`${label}: ${fn} is not in ${file} any more`); continue; }
    /* the body, to the end of that function */
    const body = src.slice(at, src.indexOf('$$;', at) + 3) || src.slice(at);

    /^[\s\S]*update product_variants[\s\S]*stock_quantity\s*=\s*stock_quantity\s*-/.test(body)
      ? ok(`${label}: takes the quantity off the variant`)
      : bad(`${label}: no decrement found in ${fn}`);

    /* the arithmetic must not be allowed to land below zero -- there is
       a check constraint behind it too, but the explicit test is what
       produces a message a shopper can be shown */
    /v_left\s*<\s*0/.test(body)
      ? ok(`${label}: refuses to go below zero and raises`)
      : bad(`${label}: nothing stops the stock going negative`);

    /* the whole point of `already`: a retried Edge Function call, a
       double-tapped button, a webhook racing the browser */
    /return query select true, true/.test(body)
      ? ok(`${label}: returns early when the order was already committed`)
      : bad(`${label}: not idempotent — a retry would decrement twice`);

    /for update/.test(body)
      ? ok(`${label}: locks the order row before reading it`)
      : bad(`${label}: no row lock, so two callers can both proceed`);

    /insert into inventory_movements/.test(body)
      ? ok(`${label}: writes an inventory movement, so the change is auditable`)
      : bad(`${label}: the stock moves with no record of why`);
  }

  /* and the floor itself */
  /stock_quantity\s+int\s+not null\s+default 0\s+check \(stock_quantity >= 0\)/
    .test(read('db/schema.sql'))
    ? ok('the column itself refuses a negative, whatever any function does')
    : bad('product_variants.stock_quantity has no >= 0 constraint');
}

/* ------------------------------------------------------------------
   2. what the shopper's browser believes
------------------------------------------------------------------- */
/* bag.js only accepts UUID-shaped ids, so the fixtures are UUIDs that
   no real row will ever have. */
const PID = '00000000-0000-4000-8000-000000000001';
const VID = '00000000-0000-4000-8000-0000000000a1';
const PID2 = '00000000-0000-4000-8000-000000000002';
const VID2 = '00000000-0000-4000-8000-0000000000a2';

const itemWith = (available) => ({
  id: PID, name: 'Test Piece', type: '', vendor: '', category: '', blurb: '',
  price: 1000, image: '', imageH: 500, sheetH: 200, optionName: 'Size',
  sizes: ['M'],
  variants: [{ id: VID, a: available, o: ['M'], uuid: VID }],
  url: 'product.html?slug=test-piece'
});

async function browserHalf(browser) {
  console.log('\nwhat the bag believes, against what has since been registered');

  for (const [label, snapshot, fresh] of [
    ['restocked since the shopper last looked', false, true],
    ['sold out since the shopper last looked', true, false]
  ]) {
    const ctx = await browser.newContext();
    /* the snapshot in localStorage, exactly as remember() leaves it */
    await ctx.addInitScript(([key, pid, item]) => {
      localStorage.setItem(key, JSON.stringify({ [pid]: item }));
    }, [CACHE_KEY, PID, itemWith(snapshot)]);

    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    /* any page that loads catalog-cache.js and bag.js will do */
    await page.goto(BASE + '/cart.html', { waitUntil: 'load' });
    await page.waitForFunction(() => window.StylingBag && window.RUNWAY_CATALOG,
      null, { timeout: 20000 });

    const r = await page.evaluate(async ([vid, freshItem]) => {
      const out = {};
      /* build the index from the snapshot, the way opening the bag does */
      out.before = (window.StylingBag.lookup(vid) || {}).variant;
      out.before = out.before ? out.before.a : null;

      /* now the real thing arrives, as a product page's fetch would */
      const cache = await import('/assets/js/catalog-cache.js');
      cache.registerItems([freshItem]);

      const hit = window.StylingBag.lookup(vid);
      out.after = hit ? hit.variant.a : null;
      out.rev = window.RUNWAY_CATALOG.rev;
      return out;
    }, [VID, itemWith(fresh)]);

    r.before === snapshot
      ? ok(`${label}: the bag starts out believing the snapshot (${snapshot})`)
      : bad(`${label}: the snapshot did not reach the bag — read ${JSON.stringify(r.before)}`);

    r.after === fresh
      ? ok(`  and once the real stock is registered it believes that instead (${fresh})`)
      : bad(`  the bag is STILL on the snapshot: read ${JSON.stringify(r.after)} `
          + `— a memoised index that never noticed the catalog changed`);

    typeof r.rev === 'number' && r.rev > 0
      ? ok('  the catalog carries a revision for the index to compare against')
      : bad('  no revision on the catalog: ' + JSON.stringify(r.rev));

    errs.length === 0 ? ok('  no page errors') : bad('  page errors: ' + errs.join(' | '));
    await ctx.close();
  }

  /* A variant the snapshot never heard of -- a size added since -- must
     also arrive, not be missing from the index for the whole visit. */
  {
    console.log('\na size that did not exist when the snapshot was taken');
    const ctx = await browser.newContext();
    await ctx.addInitScript(([key, pid, item]) => {
      localStorage.setItem(key, JSON.stringify({ [pid]: item }));
    }, [CACHE_KEY, PID, itemWith(true)]);
    const page = await ctx.newPage();
    await page.goto(BASE + '/cart.html', { waitUntil: 'load' });
    await page.waitForFunction(() => window.StylingBag && window.RUNWAY_CATALOG,
      null, { timeout: 20000 });

    const found = await page.evaluate(async ([vid, pid2, vid2]) => {
      window.StylingBag.lookup(vid);                   // build the index first
      const cache = await import('/assets/js/catalog-cache.js');
      cache.registerItems([{
        id: pid2, name: 'Another Piece', type: '', vendor: '', category: '',
        blurb: '', price: 500, image: '', imageH: 500, sheetH: 200, optionName: 'Size',
        sizes: ['L'], variants: [{ id: vid2, a: true, o: ['L'], uuid: vid2 }],
        url: 'product.html?slug=another'
      }]);
      return !!window.StylingBag.lookup(vid2);
    }, [VID, PID2, VID2]);

    found
      ? ok('it is in the index as soon as it is registered')
      : bad('a newly registered variant is invisible to the bag');
    await ctx.close();
  }
}

(async () => {
  sqlHalf();
  const browser = await chromium.launch();
  await browserHalf(browser);
  await browser.close();
  console.log('\n' + (fails ? fails + ' FAIL' : 'all good — 0 FAIL'));
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error('HARNESS ERROR', e); process.exit(1); });
