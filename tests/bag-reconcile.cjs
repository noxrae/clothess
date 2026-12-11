/* The bag agrees with itself, and heals when a piece stops being sold.

   Three faults were reported together, and they were one fault:

     - the header said "2" over a dialog showing one piece;
     - clearing the visible piece left the header saying "1";
     - and checkout answered "One of the pieces in your bag is no
       longer available" while every variant in the shop was active
       and in stock.

   All three came from deriving the bag's truth from a page-local
   catalog. A dead entry was hidden from the count but left in
   localStorage, so it still went to the server at checkout; and a
   real entry the page's catalog had not loaded was hidden too, so a
   full bag could read 0.

   The rule being tested: what the header counts, what the dialog
   draws, and what checkout would post are the same set -- and an id
   the shop does not know about is REMOVED, not hidden.

   These run against the real database, so a variant id that exists is
   read from it rather than assumed.

   Usage:  node tests/bag-reconcile.cjs
*/
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://127.0.0.1:8173';

const BAG_KEY = 'runway-styling-bag-v3';
const CACHE_KEY = 'purestance-catalog-cache-v3';
/* Well-formed, and belongs to nothing. */
const GHOST = '00000000-1111-2222-3333-444444444444';

let fails = 0;
const ok = (m) => console.log('ok    ' + m);
const bad = (m) => { console.log('FAIL  ' + m); fails++; };

const cfg = fs.readFileSync(path.join(__dirname, '..', 'assets/js/config.js'), 'utf8');
const SB_URL = (cfg.match(/export const SUPABASE_URL = '([^']+)'/) || [])[1];
const SB_KEY = (cfg.match(/export const SUPABASE_KEY = '([^']+)'/) || [])[1];

async function liveVariant() {
  const res = await fetch(
    `${SB_URL}/rest/v1/product_variants?select=id,stock_quantity,is_active` +
    `&is_active=is.true&stock_quantity=gt.1&limit=1`,
    { headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` } });
  const rows = await res.json();
  return Array.isArray(rows) && rows[0] ? rows[0].id : null;
}

(async () => {
  const REAL = await liveVariant();
  if (!REAL) {
    bad('no active, in-stock variant in the database to test with');
    process.exit(1);
  }
  ok(`using a live variant from the database: ${REAL}`);

  const browser = await chromium.launch();

  async function look(page, entries) {
    const ctx = await browser.newContext();
    const p = await ctx.newPage();
    const errs = [];
    p.on('pageerror', (e) => errs.push(String(e)));
    await p.addInitScript(([bk, ck, v]) => {
      localStorage.removeItem(ck);              /* a browser that has never
                                                   drawn these pieces */
      localStorage.setItem(bk, JSON.stringify(v));
    }, [BAG_KEY, CACHE_KEY, entries]);
    await p.goto(`${BASE}/${page}`, { waitUntil: 'networkidle' });
    await p.waitForTimeout(3000);
    const r = await p.evaluate(() => {
      const open = document.getElementById('open-bag');
      if (open) open.click();
      return {
        badge: document.querySelector('[data-cart-count]').textContent.trim(),
        rows: document.querySelectorAll('#bag-items .bag-row').length,
        stored: (window.StylingBag.entries() || []).map((e) => e.id)
      };
    });
    await ctx.close();
    return { ...r, errs };
  }

  for (const page of ['shop.html', 'cart.html', 'index.html']) {
    console.log(`\n--- ${page} ---`);

    /* 1. A dead entry beside a real one. */
    {
      const r = await look(page, [{ id: REAL, quantity: 1 }, { id: GHOST, quantity: 1 }]);
      r.badge === '1' && r.rows === 1
        ? ok('a dead piece is not counted and not drawn')
        : bad(`header "${r.badge}" over ${r.rows} row(s) — they must agree`);
      /* The point of the fix: gone from storage, so checkout cannot
         post it and have the whole order refused. */
      !r.stored.includes(GHOST)
        ? ok('the dead piece is removed from the bag, not just hidden')
        : bad('the dead piece is still in localStorage and would be sent to checkout');
      r.stored.includes(REAL)
        ? ok('the real piece survived')
        : bad('the real piece was thrown away');
      r.errs.length === 0 ? ok('no page errors') : bad('page errors: ' + r.errs[0]);
    }

    /* 2. A real bag on a browser whose catalog has never seen it. This
          is the one that showed an empty bag to a shopper who had just
          filled it. */
    {
      const r = await look(page, [{ id: REAL, quantity: 2 }]);
      r.badge === '2'
        ? ok('a real bag counts 2 even with a cold catalog')
        : bad(`a real bag of 2 reads "${r.badge}" — a full bag must never read 0`);
      r.rows === 1
        ? ok('and the piece is drawn, having been fetched')
        : bad(`the bag drew ${r.rows} rows for one piece`);
    }

    /* 3. Nothing but a dead entry: the bag really is empty. */
    {
      const r = await look(page, [{ id: GHOST, quantity: 2 }]);
      r.badge === '0' && r.stored.length === 0
        ? ok('a bag of only dead pieces empties itself and reads 0')
        : bad(`header "${r.badge}" with ${r.stored.length} stored`);
    }
  }

  /* 4. Offline must not look like "everything is dead". A bag thrown
        away because the network blinked is unrecoverable. */
  console.log('\n--- the shop cannot be reached ---');
  {
    const ctx = await browser.newContext();
    const p = await ctx.newPage();
    await p.route('**/rest/v1/**', (route) => route.abort());
    await p.addInitScript(([bk, ck, v]) => {
      localStorage.removeItem(ck);
      localStorage.setItem(bk, JSON.stringify(v));
    }, [BAG_KEY, CACHE_KEY, [{ id: REAL, quantity: 1 }, { id: GHOST, quantity: 1 }]]);
    await p.goto(`${BASE}/shop.html`, { waitUntil: 'domcontentloaded' });
    await p.waitForTimeout(3000);
    const r = await p.evaluate(() => ({
      stored: (window.StylingBag.entries() || []).length,
      badge: document.querySelector('[data-cart-count]').textContent.trim()
    }));
    r.stored === 2
      ? ok('a failed lookup removes nothing')
      : bad(`a failed lookup left ${r.stored} of 2 entries — it must change nothing`);
    /* Offline there is no catalog and no reconcile, so the header has
       nothing to resolve against. It must still report the bag it has.
       Counting only what resolves would read 0 here, which is the
       "my bag went empty" fault in its purest form. */
    r.badge === '2'
      ? ok('and the header still reports the bag it has')
      : bad(`offline, a bag of 2 reads "${r.badge}" — a full bag must never read 0`);
    await ctx.close();
  }

  await browser.close();
  console.log(fails ? `\n${fails} FAIL\n` : '\nall pass\n');
  process.exit(fails ? 1 : 0);
})();
