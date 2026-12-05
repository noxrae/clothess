/* The header search.

   Two things are being checked here, and the second one matters as
   much as the first.

   One: it finds things. A word from a real product's title brings that
   product back; a word nothing is called brings back a plain "nothing
   found" rather than an error or an empty box; Enter hands the term to
   the shop page.

   Two: it did not cost the rest of the site anything. A fourth control
   in the header is 44px of tap target, and on a 390px phone that was
   enough to push the bag off the edge and give every page a sideways
   scroll. So every page is measured at every phone width, with the
   panel shut and open, and the header's own children have to be inside
   the screen. That check is the reason this file exists.

   The products are the shop's real ones, so the terms are taken from
   whatever is actually in the catalogue rather than hardcoded.

   Usage:  node tests/search.cjs
           BASE=http://127.0.0.1:8173 node tests/search.cjs
*/
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const BASE = process.env.BASE || 'http://127.0.0.1:8173';

let fails = 0;
const ok = (m) => console.log('ok    ' + m);
const bad = (m) => { console.log('FAIL  ' + m); fails++; };

const cfg = fs.readFileSync(
  path.join(__dirname, '..', 'assets', 'js', 'config.js'), 'utf8');
const SUPABASE_URL = (cfg.match(/SUPABASE_URL\s*=\s*'([^']+)'/) || [])[1];
const SUPABASE_KEY = (cfg.match(/SUPABASE_KEY\s*=\s*'([^']+)'/) || [])[1];

/* Pages that carry the header. If the header overflows, it overflows
   on all of them, but a per-page check says which one broke. */
const PAGES = ['index.html', 'shop.html', 'cart.html', 'account.html',
               'checkout.html', 'product.html', 'look.html'];
/* 320 is the narrowest phone still in use; 430 is the widest; 749 is
   the last pixel before the phone rules stop applying. */
const WIDTHS = [320, 360, 390, 430, 749];

(async () => {
  const browser = await chromium.launch();

  /* ============ it finds things ============ */
  if (!SUPABASE_URL || !SUPABASE_KEY) {
    console.log('SKIP  no project config; only the layout checks ran');
  } else {
    const api = await browser.newContext();
    const res = await api.request.get(
      SUPABASE_URL + '/rest/v1/products?select=title&status=eq.active&limit=20',
      { headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + SUPABASE_KEY } });
    const list = res.ok() ? await res.json() : [];
    await api.close();

    if (!list.length) {
      console.log('SKIP  the shop has no active products to search for');
    } else {
      /* A word out of a real title, long enough not to match everything. */
      const word = (list[0].title.split(/\s+/).find((w) => w.length >= 4)
        || list[0].title).toLowerCase();
      const expected = list.filter(
        (p) => p.title.toLowerCase().includes(word)).length;

      const page = await browser.newPage({ viewport: { width: 1400, height: 950 } });
      await page.goto(BASE + '/index.html', { waitUntil: 'load' });
      await page.waitForSelector('.hdr-search', { timeout: 20000 });

      const panel = await page.$('.srch');
      const shutHeight = panel
        ? await panel.evaluate((e) => e.getBoundingClientRect().height) : -1;
      shutHeight === 0
        ? ok('shut, the panel reserves no height at all')
        : bad('the shut panel is ' + shutHeight + 'px tall');

      await page.click('.hdr-search');
      await page.waitForTimeout(250);
      (await page.evaluate(() => document.activeElement.classList.contains('srch__input')))
        ? ok('opening it puts the cursor in the box')
        : bad('the box did not take focus');

      await page.fill('.srch__input', word);
      await page.waitForTimeout(900);
      const hits = await page.$$eval('.srch__hit', (e) => e.length);
      hits > 0 && hits <= expected + 1
        ? ok('"' + word + '" finds ' + hits + ' piece(s)')
        : bad('"' + word + '" found ' + hits + ', expected about ' + expected);

      await page.fill('.srch__input', 'zzqqxx');
      await page.waitForTimeout(900);
      const none = await page.$('.srch__none');
      const stillHits = await page.$$eval('.srch__hit', (e) => e.length);
      none && stillHits === 0
        ? ok('a word nothing is called says so, plainly')
        : bad('a term with no matches left ' + stillHits + ' hit(s)');

      await page.fill('.srch__input', word);
      await page.waitForTimeout(700);
      await page.keyboard.press('Enter');
      await page.waitForURL('**/shop.html?q=*', { timeout: 10000 }).catch(() => {});
      page.url().includes('shop.html?q=')
        ? ok('Enter hands the term to the shop page')
        : bad('Enter went to ' + page.url());

      await page.goto(BASE + '/index.html', { waitUntil: 'load' });
      await page.waitForSelector('.hdr-search', { timeout: 20000 });
      await page.click('.hdr-search');
      await page.waitForTimeout(250);
      await page.keyboard.press('Escape');
      /* The fold and the visibility flip are both .42s; wait past them
         rather than catching the panel mid-close. */
      await page.waitForTimeout(900);
      const closed = await page.$eval('.srch',
        (e) => e.getBoundingClientRect().height === 0 &&
               getComputedStyle(e).visibility === 'hidden');
      closed
        ? ok('Escape shuts it, and shut means invisible to clicks too')
        : bad('Escape left the panel open or merely transparent');
      await page.close();
    }
  }

  /* ============ and it cost the rest of the site nothing ============ */
  const spills = [];
  for (const width of WIDTHS) {
    for (const file of PAGES) {
      const page = await browser.newPage({ viewport: { width, height: 844 } });
      await page.goto(BASE + '/' + file, { waitUntil: 'load' });
      await page.waitForSelector('.site-header', { timeout: 20000 });
      await page.waitForTimeout(700);

      const shut = await page.evaluate(() => {
        const w = document.documentElement.clientWidth;
        const out = [...document.querySelectorAll('.site-header *')]
          .filter((e) => e.getBoundingClientRect().right > w + 1)
          .map((e) => e.tagName + (e.id ? '#' + e.id : '.' + e.className));
        return { w, scroll: document.documentElement.scrollWidth, out };
      });
      if (shut.out.length || shut.scroll > shut.w + 1) {
        spills.push(width + 'px ' + file + ' -> ' +
          (shut.out[0] || 'page scrolls to ' + shut.scroll));
      }

      /* And with the panel open, which is when it is widest. */
      if (await page.$('.hdr-search')) {
        await page.click('.hdr-search');
        await page.waitForTimeout(350);
        const open = await page.evaluate(() => {
          const w = document.documentElement.clientWidth;
          return { w, scroll: document.documentElement.scrollWidth };
        });
        if (open.scroll > open.w + 1) {
          spills.push(width + 'px ' + file + ' (open) -> scrolls to ' + open.scroll);
        }
      }
      await page.close();
    }
  }
  spills.length === 0
    ? ok('no page scrolls sideways at any phone width, panel shut or open' +
         ' (' + WIDTHS.length * PAGES.length + ' screens)')
    : bad(spills.length + ' screen(s) overflow: ' + spills.slice(0, 5).join('; '));

  console.log('\n' + (fails ? fails + ' FAIL' : '0 FAIL'));
  await browser.close();
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error('HARNESS ERROR', e); process.exit(1); });
