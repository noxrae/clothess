/* Where a sign-in link is allowed to send you afterwards.

   auth-callback.html and admin/login.html used to hand ?next= straight
   to location.replace(). That is not merely an open redirect:
   location.replace('javascript:...') EXECUTES, in this origin, in a
   page that already holds the session token -- so a link was enough to
   read an admin's token and take the shop. account.html had the
   allow-list; those two did not.

   The check now lives in assets/js/safe-next.js and all three import
   it. This test runs the battery against the real module, in a browser,
   rather than against a copy of the regex -- and then checks the three
   pages still route through it, because the way this bug returns is a
   fourth page that reads ?next= and forgets.

   Usage:  node tests/safe-next.cjs
*/
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://127.0.0.1:8173';

let fails = 0;
const ok = (m) => console.log('ok    ' + m);
const bad = (m) => { console.log('FAIL  ' + m); fails++; };
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

/* [input, allowAdmin, expected] — expected null means "refused". */
const CASES = [
  /* the attacks */
  ['javascript:alert(document.domain)', false, null],
  ['javascript:alert(1)', true, null],
  ['JaVaScRiPt:alert(1)', false, null],
  ['java\tscript:alert(1)', false, null],
  ['java\nscript:alert(1)', false, null],
  [' javascript:alert(1)', false, null],
  ['data:text/html,<script>alert(1)</script>', false, null],
  ['vbscript:msgbox(1)', false, null],
  ['https://example.org/', false, null],
  ['http://example.org/', false, null],
  ['//example.org/', false, null],
  ['/\\example.org', false, null],
  ['\\\\example.org', false, null],
  ['http:/\\example.org', false, null],
  ['mailto:a@b.com', false, null],
  ['/etc/passwd', false, null],
  ['../../secret.html', false, null],
  ['admin/../../evil.html', true, null],
  ['admin/index.html', false, null],      // admin not allowed unless asked
  ['index.html#x', false, null],          // fragments are not accepted
  ['', false, null],
  [null, false, null],
  [undefined, false, null],

  /* the legitimate destinations the shop actually uses */
  ['account.html', false, 'account.html'],
  ['checkout.html', false, 'checkout.html'],
  ['cart.html', false, 'cart.html'],
  ['product.html?slug=loki-edition-premium-printed-hoodie', false,
   'product.html?slug=loki-edition-premium-printed-hoodie'],
  ['index.html', true, 'index.html'],
  ['orders.html', true, 'orders.html'],
  ['admin/index.html', true, 'admin/index.html']
];

async function moduleHalf(browser) {
  console.log('\nthe allow-list, run as the shipped module');
  const page = await browser.newPage();
  await page.goto(BASE + '/account.html', { waitUntil: 'domcontentloaded' });

  const results = await page.evaluate(async (cases) => {
    const { safeNext } = await import('/assets/js/safe-next.js');
    return cases.map(([raw, admin]) => {
      try { return safeNext(raw, { allowAdmin: admin }); }
      catch (e) { return 'THREW: ' + e.message; }
    });
  }, CASES.map(([r, a]) => [r === undefined ? null : r, a]));

  let refused = 0, allowed = 0;
  CASES.forEach(([raw, admin, want], i) => {
    const got = results[i];
    const label = JSON.stringify(raw) + (admin ? ' (admin)' : '');
    if (got === want) {
      want === null ? refused++ : allowed++;
    } else {
      bad(`${label} -> ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`);
    }
  });
  if (refused) ok(`${refused} hostile value(s) refused, including javascript: and off-site`);
  if (allowed) ok(`${allowed} real destination(s) still work`);
  await page.close();
}

/* The bug came back the moment a page read ?next= without the check.
   So assert the shape of every caller, not just the helper. */
function callersHalf() {
  console.log('\nevery page that reads ?next= routes through it');
  const PAGES = ['account.html', 'auth-callback.html', 'admin/login.html'];

  for (const f of PAGES) {
    const src = read(f);
    src.includes('safe-next.js')
      ? ok(`${f} imports the allow-list`)
      : bad(`${f} reads ?next= but does not import safe-next.js`);
    src.includes('safeNext(')
      ? ok(`  and calls it`)
      : bad(`  ${f} imports it but never calls it`);
  }

  /* Any OTHER file taking next out of the query string is a caller the
     next person added without the check. */
  const root = path.join(__dirname, '..');
  const suspects = [];
  const scan = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (/^(node_modules|dist|\.git|docs|demo|tests)$/.test(e.name)) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { scan(p); continue; }
      if (!/\.(html|js)$/.test(e.name)) continue;
      const rel = path.relative(root, p).replace(/\\/g, '/');
      const src = fs.readFileSync(p, 'utf8');
      if (/get\(\s*['"]next['"]\s*\)/.test(src) && !src.includes('safeNext(')) {
        suspects.push(rel);
      }
    }
  };
  scan(root);
  suspects.length === 0
    ? ok('no page reads ?next= without vetting it')
    : bad('reads ?next= unchecked: ' + suspects.join(', '));
}

(async () => {
  const browser = await chromium.launch();
  await moduleHalf(browser);
  callersHalf();
  await browser.close();
  console.log('\n' + (fails ? fails + ' FAIL' : 'all good — 0 FAIL'));
  process.exit(fails ? 1 : 0);
})();
