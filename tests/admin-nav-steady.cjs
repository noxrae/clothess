/* Does moving between admin screens hold still?

   Three things can make a navigation wobble, and this measures all
   three on the page that ARRIVES:

   1. The sidebar is drawn by script. If the browser paints before
      that script has run, the first frame has no sidebar and the
      content sits at x=0 -- then the script inserts the layout and
      everything jumps 236px sideways. That is the wobble.
   2. A cross-document view transition snapshots the new page at its
      first paint. If that snapshot has no sidebar, the transition
      animates the sidebar away and back, which is the blink.
   3. Content that reflows after the fact.

   So: record where <main> sits in the FIRST animation frame, and
   compare it with where it settles. Equal means nothing moved.
*/
const { chromium } = require('playwright');
const { signIn, stubRest } = require('./admin-stub.cjs');

const BASE = 'http://127.0.0.1:8173';
const PAGES = ['index.html', 'orders.html', 'products.html',
               'campaigns.html', 'settings.html', 'lookbook.html'];

let fails = 0, checks = 0;
const ok = (c, m) => { checks++; if (!c) { fails++; console.log('FAIL ' + m); }
                       else console.log('  ok  ' + m); };

(async () => {
  const b = await chromium.launch();
  const page = await b.newPage({ viewport: { width: 1440, height: 900 } });

  /* Read the first frame, before script has had a chance to move
     anything, and keep it on the window for the test to collect. */
  await page.addInitScript(() => {
    requestAnimationFrame(() => {
      const m = document.querySelector('main');
      const a = document.querySelector('aside.sidebar');
      window.__firstFrame = {
        mainX: m ? Math.round(m.getBoundingClientRect().x) : -1,
        hasAside: !!a,
        inLayout: !!(m && m.parentElement &&
                     m.parentElement.classList.contains('layout'))
      };
    });
  });

  await signIn(page);
  await stubRest(page, []);

  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));

  for (const p of PAGES) {
    await page.goto(`${BASE}/admin/${p}`, { waitUntil: 'load' });
    await page.waitForSelector('aside.sidebar');
    const first = await page.evaluate(() => window.__firstFrame);
    const settled = await page.evaluate(() =>
      Math.round(document.querySelector('main').getBoundingClientRect().x));

    ok(first && first.hasAside, `${p}: sidebar exists in the first frame`);
    ok(first && first.inLayout, `${p}: main is already inside .layout`);
    ok(first && first.mainX === settled,
       `${p}: main does not move (first ${first && first.mainX} -> ${settled})`);
    ok(settled > 0, `${p}: main sits beside the sidebar (x=${settled})`);
  }

  /* The pass above can be luck: chrome.js is a tiny cached file, so the
     browser often has it before it wants to paint. The cold load is
     the one that wobbles. So slow that one file right down and look
     again -- if the content is still where it belongs in the first
     frame, the paint really is being held, not merely winning a race. */
  await page.route('**/assets/chrome.js', async (route) => {
    await new Promise((r) => setTimeout(r, 300));
    return route.continue();
  });

  for (const p of ['campaigns.html', 'orders.html']) {
    await page.goto(`${BASE}/admin/${p}?slow`, { waitUntil: 'load' });
    await page.waitForSelector('aside.sidebar');
    const first = await page.evaluate(() => window.__firstFrame);
    const settled = await page.evaluate(() =>
      Math.round(document.querySelector('main').getBoundingClientRect().x));
    ok(first && first.mainX === settled,
       `${p} (slow chrome.js): main does not move ` +
       `(first ${first && first.mainX} -> ${settled})`);
  }

  ok(errs.length === 0, 'no page errors (' + errs.join(' | ') + ')');

  await b.close();
  console.log(`\nadmin-nav-steady   ${checks} checks, ${fails} FAIL`);
  process.exit(fails ? 1 : 0);
})();
