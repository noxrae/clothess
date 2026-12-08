/* The admin must survive its own deploy.

   Every admin page opens with `const profile = await mountShell();` at
   the top level of a module. That is a good shape -- nothing draws
   before the page knows who is looking -- but it has one sharp edge:
   if the module graph fails to ASSEMBLE, that await never settles.
   Not an error on screen, not an empty state. The page sits on
   "Loading…" for ever and the only sign of why is a line in a console
   nobody has open.

   A missing named export fails exactly that way, and the admin is
   served as separate files with their own cache lifetimes -- ten
   minutes on GitHub Pages. So for a window after every deploy, a
   browser can hold the NEW shell.js against the OLD chrome.js. Adding
   an export to one file and a named import of it to the other is
   enough to take the entire admin down for that window, on every
   screen at once. That is not a theory; it is what happened, and the
   first report of it was "the order page just says loading".

   This builds the hazard rather than pinning it to a commit: it takes
   the real files and strips the newest exports off them, which is what
   a copy from before they existed looks like. Then it asks the only
   question that matters -- did the page come up.

   Usage:  node tests/admin-stale-deploy.cjs
*/
const { chromium } = require('playwright');
const { signIn, stubRest } = require('./admin-stub.cjs');
const BASE = process.env.BASE || 'http://127.0.0.1:8173';

let fails = 0;
const ok = (m) => console.log('ok    ' + m);
const bad = (m) => { console.log('FAIL  ' + m); fails++; };

/* The exports that did not exist in the deploy before this one. Each
   is removed by demoting it to a plain declaration -- the code still
   runs, the name is simply no longer exported, which is precisely what
   an older copy of the file is. */
const STRIP = {
  'admin/assets/chrome.js': [/export function setNavBadge/g, 'function setNavBadge'],
  'assets/js/db.js': [/export const NEW_ORDER_STATUSES/g, 'const NEW_ORDER_STATUSES']
};

const PAGES = ['orders.html', 'campaigns.html', 'index.html', 'order-detail.html?id=o1'];

async function aged(page, which) {
  for (const [path, [pattern, to]] of Object.entries(STRIP)) {
    if (which !== 'both' && !path.includes(which)) continue;
    await page.route('**/' + path, async (route) => {
      const res = await route.fetch();
      const src = await res.text();
      const older = src.replace(pattern, to);
      if (older === src) {
        bad('the test could not age ' + path + ' — its newest export was not found, '
          + 'so this file is no longer guarding anything. Update STRIP.');
      }
      return route.fulfill({ status: 200, contentType: 'application/javascript',
                             body: older });
    });
  }
}

/* "Did it come up" means: something other than the loading text is on
   screen. Not that it worked -- a stale copy may well have less in it
   -- only that the page is alive and can say so. */
const stuck = (page) => page.evaluate(() => {
  const host = document.getElementById('list') || document.getElementById('root');
  const t = host ? host.textContent.trim() : '';
  return { onLoading: /^Loading…?$/.test(t), text: t.slice(0, 60) };
});

(async () => {
  const browser = await chromium.launch();

  for (const which of ['chrome.js', 'db.js', 'both']) {
    console.log('\na browser still holding the previous ' +
      (which === 'both' ? 'chrome.js AND db.js' : which));

    for (const path of PAGES) {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      const errs = [];
      page.on('pageerror', (e) => errs.push(e.message));
      await signIn(page);
      await stubRest(page, [['/orders', (u) => (/id=eq\./.test(u) ? null : [])]]);
      await aged(page, which);

      await page.goto(BASE + '/admin/' + path, { waitUntil: 'load' });
      await page.waitForTimeout(2200);
      const s = await stuck(page);

      const linkError = errs.find((e) => /does not provide an export/.test(e));
      if (linkError) {
        bad(path + ' — the module graph did not assemble: ' + linkError);
      } else if (s.onLoading) {
        bad(path + ' — came up stuck on "Loading…"');
      } else {
        ok(path + ' came up');
      }
      await page.close();
    }
  }

  await browser.close();
  console.log('\n' + (fails ? fails + ' FAIL' : 'all good — 0 FAIL'));
  process.exit(fails ? 1 : 0);
})();
