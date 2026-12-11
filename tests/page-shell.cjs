/* The furniture every page is supposed to have: an icon, a single
   top-level heading, and somewhere to land when an address is wrong.

   None of this is about ranking. A missing favicon is a request the
   browser makes on its own and a 404 nobody wrote; a missing h1 means
   a screen reader's heading list starts the home page at level 2; a
   missing 404 page hands a shopper the host's default, which carries
   the host's name and no way back to the shop.

   Usage:  node tests/page-shell.cjs       (BASE must be serving the repo)
*/
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://127.0.0.1:8173';
const root = path.join(__dirname, '..');

let fails = 0;
const ok = (m) => console.log('ok    ' + m);
const bad = (m) => { console.log('FAIL  ' + m); fails++; };

const pages = fs.readdirSync(root).filter((f) => f.endsWith('.html'));
const adminPages = fs.readdirSync(path.join(root, 'admin')).filter((f) => f.endsWith('.html'));

(async () => {
  /* ---- the icon exists, at the path a browser asks for ---- */
  const icoPath = path.join(root, 'favicon.ico');
  fs.existsSync(icoPath) && fs.statSync(icoPath).size > 0
    ? ok('favicon.ico exists at the repository root')
    : bad('favicon.ico is missing or empty');

  const build = fs.readFileSync(path.join(root, 'build-site.mjs'), 'utf8');
  /* Only *.html is copied from the root, so the icon needs its own
     line -- without it the file passes the check above and still 404s
     on the live site, which was the original bug. */
  build.includes("'favicon.ico'")
    ? ok('build-site.mjs copies favicon.ico into dist/')
    : bad('build-site.mjs does not copy favicon.ico -- it would 404 when deployed');

  fs.existsSync(path.join(root, 'assets/apple-touch-icon.png'))
    ? ok('apple-touch-icon.png exists')
    : bad('apple-touch-icon.png is missing');

  /* ---- the build says what it built ----
     A repository that is right is not a site that is right. Without a
     stamp the only way to tell what is live is to guess at a file that
     should exist and watch it 404, which is how a stale deploy hid a
     security fix for eleven commits. */
  build.includes("'version.json'")
    ? ok('build-site.mjs stamps dist/version.json')
    : bad('build-site.mjs writes no version stamp — what is live stays unknowable');

  /* ---- every page points at it ---- */
  const missing = [];
  pages.forEach((f) => {
    const s = fs.readFileSync(path.join(root, f), 'utf8');
    if (!/<link rel="icon" href="favicon\.ico"/.test(s)) missing.push(f);
  });
  adminPages.forEach((f) => {
    const s = fs.readFileSync(path.join(root, 'admin', f), 'utf8');
    if (!/<link rel="icon" href="\.\.\/favicon\.ico"/.test(s)) missing.push('admin/' + f);
  });
  missing.length === 0
    ? ok(`all ${pages.length + adminPages.length} pages link the icon`)
    : bad('pages with no icon link: ' + missing.join(', '));

  /* ---- the 404 page ---- */
  const notFound = path.join(root, '404.html');
  if (!fs.existsSync(notFound)) {
    bad('404.html does not exist');
  } else {
    const s = fs.readFileSync(notFound, 'utf8');
    /* A 404 that cannot be left is the same dead end as the host's
       own. It has to offer a way back into the shop. */
    /href="shop\.html"/.test(s) && /href="index\.html"/.test(s)
      ? ok('404.html links back to both the shop and the runway')
      : bad('404.html has no way back into the shop');
    /<meta name="robots" content="noindex/.test(s)
      ? ok('404.html is noindex')
      : bad('404.html is missing its noindex -- it would be listed as a page');
    /<h1/.test(s) ? ok('404.html has an h1') : bad('404.html has no h1');
  }

  /* ---- exactly one h1, after the page has rendered ---- */
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));

  for (const f of ['index.html', '404.html', 'shop.html']) {
    await page.goto(`${BASE}/${f}`, { waitUntil: 'networkidle' });
    /* Only headings that are actually on screen count: index.html
       carries a second h1 inside its empty state, which is hidden
       whenever the runway is showing. */
    const h1s = await page.$$eval('h1', (ns) => ns
      .filter((n) => n.offsetParent !== null || n.getClientRects().length)
      .map((n) => n.textContent.trim()));
    h1s.length === 1
      ? ok(`${f}: exactly one visible h1 -- "${h1s[0].slice(0, 48)}"`)
      : bad(`${f}: ${h1s.length} visible h1 elements (${JSON.stringify(h1s)})`);
  }

  /* The home page's h1 must be the runway's own title, not a leftover
     from the empty state. */
  await page.goto(`${BASE}/index.html`, { waitUntil: 'networkidle' });
  const isRunway = await page.$$eval('h1', (ns) => ns.some(
    (n) => n.classList.contains('rw__title') && n.getClientRects().length));
  isRunway
    ? ok('index.html: the visible h1 is the runway title')
    : bad('index.html: the runway title is not the h1');

  /* The icon link must resolve, not just be written down. */
  const res = await page.goto(`${BASE}/favicon.ico`);
  res && res.status() === 200
    ? ok('GET /favicon.ico -> 200')
    : bad('GET /favicon.ico -> ' + (res ? res.status() : 'no response'));

  errs.length === 0 ? ok('no page errors') : bad('page errors: ' + errs.join(' | '));

  await browser.close();
  console.log(fails ? `\n${fails} FAIL\n` : '\nall pass\n');
  process.exit(fails ? 1 : 0);
})();
