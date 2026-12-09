/* What a search engine and a chat app are told about this shop.

   The shop is rendered in the browser. A crawler that will not run
   JavaScript sees a handful of near-empty pages and no products at
   all, so the parts that have to be in the static HTML are not a
   nicety here -- they are the only thing some readers will ever get.
   Three different audiences, three different needs:

     - Google renders JavaScript, on a second pass, so it can be told
       the real title and the structured price after the row arrives.
     - WhatsApp, Instagram and Slack do NOT run scripts at all. What
       is in the file when it is served is the whole share card.
     - Every crawler reads robots.txt and the sitemap first, and the
       sitemap is the only reliable route to a product page on a site
       whose links are drawn by script.

   The checks that matter most are the two that are not about ranking:
   an order page or a password reset must never be indexable, and the
   price published to Google must be the price the shop will charge.
   The second one has already gone wrong once in this codebase, in the
   other direction -- see tests/variant-pricing.cjs. Publishing
   base_price here would put a figure nobody will honour in front of a
   shopper before they ever reach the site.

   Usage:  node tests/seo.cjs
*/
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://127.0.0.1:8173';

let fails = 0;
const ok = (m) => console.log('ok    ' + m);
const bad = (m) => { console.log('FAIL  ' + m); fails++; };
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

const ORIGIN = (read('assets/js/config.js')
  .match(/export const SITE_ORIGIN = '([^']+)'/) || [])[1];
const BRAND = (read('assets/js/config.js')
  .match(/export const SITE_NAME = '([^']+)'/) || [])[1];

/* Pages that must never reach a search result. The first four are a
   privacy question rather than a ranking one. */
const PRIVATE = ['order.html', 'order-confirmation.html', 'account.html',
  'track.html', 'cart.html', 'checkout.html', 'returns.html',
  'reset-password.html', 'auth-callback.html'];
const PUBLIC = ['index.html', 'shop.html', 'product.html', 'campaign.html',
  'look.html', 'page.html'];

/* ------------------------------------------------------------------
   1. the static head, which is all a share card will ever see
------------------------------------------------------------------- */
function staticHalf() {
  console.log('\nthe head as it is served, before any script runs');

  for (const f of PRIVATE) {
    const src = read(f);
    /<meta name="robots" content="noindex/.test(src)
      ? ok(`${f} is noindex`)
      : bad(`${f} can be indexed — an order or a bag does not belong in search`);
    !/property="og:/.test(src)
      ? ok(`  and carries no share card, which it has no use for`)
      : bad(`  ${f} has Open Graph tags it should not need`);
  }

  for (const f of PUBLIC) {
    const src = read(f);
    const canon = (src.match(/<link rel="canonical" href="([^"]+)"/) || [])[1];
    canon && canon.startsWith(ORIGIN)
      ? ok(`${f} has an absolute canonical on the real domain`)
      : bad(`${f} canonical is ${JSON.stringify(canon)}`);
    !/<meta name="robots" content="noindex/.test(src)
      ? ok(`  and is not accidentally noindexed`)
      : bad(`  ${f} is noindex — it will never rank`);

    for (const tag of ['og:title', 'og:description', 'og:image', 'og:url', 'og:type']) {
      if (!src.includes(`property="${tag}"`)) bad(`  ${f} is missing ${tag}`);
    }
    /name="twitter:card"/.test(src)
      ? ok(`  and a large share card`)
      : bad(`  ${f} has no twitter:card`);

    const title = (src.match(/<title>([^<]*)<\/title>/) || [])[1] || '';
    title.includes(BRAND)
      ? ok(`  title names the brand: "${title}"`)
      : bad(`  ${f} title does not mention ${BRAND}: "${title}"`);
  }
}

/* ------------------------------------------------------------------
   2. robots.txt and the sitemap
------------------------------------------------------------------- */
function crawlHalf() {
  console.log('\nrobots.txt');
  const robots = read('robots.txt');
  /^User-agent: \*/m.test(robots) && /^Allow: \//m.test(robots)
    ? ok('the storefront is open to crawlers')
    : bad('robots.txt does not allow the shop to be crawled');
  /^Disallow: \/admin\//m.test(robots)
    ? ok('the admin is not crawled')
    : bad('robots.txt lets the admin be crawled');
  /^Disallow: \/checkout\.html/m.test(robots) && /^Disallow: \/order\.html/m.test(robots)
    ? ok('and neither is the checkout or an order')
    : bad('robots.txt lets transactional pages be crawled');
  robots.includes(`Sitemap: ${ORIGIN}/sitemap.xml`)
    ? ok('and it names the sitemap, on the real domain')
    : bad('robots.txt does not point at the sitemap');

  console.log('\nthe sitemap the build produces');
  const dist = path.join(__dirname, '..', 'dist', 'sitemap.xml');
  if (!fs.existsSync(dist)) {
    bad('dist/sitemap.xml is missing — run `node build-site.mjs` first');
    return;
  }
  const xml = fs.readFileSync(dist, 'utf8');
  const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);

  locs.length > 0
    ? ok(`${locs.length} urls`)
    : bad('the sitemap is empty');
  locs.every((l) => l.startsWith(ORIGIN))
    ? ok('every one absolute, on the real domain')
    : bad('some urls are relative or on the wrong host');
  locs.some((l) => l.includes('/product.html?slug='))
    ? ok('products are in it — which is the only reliable way a crawler finds them here')
    : bad('no product urls: a script-drawn shop with no sitemap is invisible');
  locs.includes(`${ORIGIN}/`)
    ? ok('and so is the front page')
    : bad('the front page is not in the sitemap');

  /* A raw & in a slug makes the whole document unparseable, and Google
     rejects a malformed sitemap entirely rather than partially. */
  !/&(?!amp;|lt;|gt;|quot;|apos;|#)/.test(xml)
    ? ok('no unescaped ampersands, so the document parses')
    : bad('a raw & in the sitemap — Google will reject the whole file');

  PRIVATE.forEach((f) => {
    if (locs.some((l) => l.includes('/' + f))) bad(`${f} is listed in the sitemap`);
  });
}

/* ------------------------------------------------------------------
   3. what Google is told once the row has arrived
------------------------------------------------------------------- */
async function renderedHalf(browser) {
  console.log('\nthe product page, once it has loaded');
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));

  /* Whichever active product the shop actually has, so this does not
     rot the next time one is renamed. */
  await page.goto(BASE + '/shop.html', { waitUntil: 'load' });
  await page.waitForSelector('.card__link', { timeout: 20000 });
  const first = await page.$eval('.card__link', (a) => ({
    href: a.getAttribute('href'),
    price: (a.querySelector('.price__now') || {}).textContent || ''
  }));

  await page.goto(BASE + '/' + first.href, { waitUntil: 'load' });
  await page.waitForSelector('.pdp__name', { timeout: 20000 });
  await page.waitForFunction(
    () => document.head.querySelector('script[data-seo="product"]'),
    null, { timeout: 20000 });

  const r = await page.evaluate(() => {
    const m = (s) => (document.head.querySelector(s) || {}).content;
    return {
      title: document.title,
      canonical: (document.head.querySelector('link[rel="canonical"]') || {}).href,
      ogTitle: m('meta[property="og:title"]'),
      ogImage: m('meta[property="og:image"]'),
      h1: (document.querySelector('.pdp__name') || {}).textContent,
      shown: (document.querySelector('.pdp__price .price__now')
              || document.querySelector('.pdp__price') || {}).textContent || '',
      ld: JSON.parse(document.head
        .querySelector('script[data-seo="product"]').textContent),
      ldCount: document.head
        .querySelectorAll('script[data-seo="product"]').length
    };
  });
  await page.close();

  r.ld['@type'] === 'Product' && r.ld.name === r.h1
    ? ok(`structured data describes the product on the page ("${r.ld.name}")`)
    : bad(`JSON-LD names ${JSON.stringify(r.ld.name)}, the page says ${JSON.stringify(r.h1)}`);

  r.ldCount === 1
    ? ok('exactly one Product block, not one per redraw')
    : bad(`${r.ldCount} Product blocks on the page`);

  /* The point of the whole exercise: the figure published to Google
     must be the figure on the page, which is the variant's price. */
  const published = Number(r.ld.offers && r.ld.offers.price);
  const onPage = Number(String(r.shown).replace(/[^0-9.]/g, ''));
  published === onPage
    ? ok(`the published price matches the page exactly (${published})`)
    : bad(`Google is told ${published} and the shopper is shown ${onPage}`);

  r.ld.offers && /schema\.org\/(In|Out)OfStock|schema\.org\/InStock/.test(r.ld.offers.availability)
    ? ok(`availability is stated (${String(r.ld.offers.availability).split('/').pop()})`)
    : bad('no availability in the offer');

  r.ld.offers && r.ld.offers.priceCurrency === 'INR'
    ? ok('priced in rupees')
    : bad('offer currency is ' + (r.ld.offers || {}).priceCurrency);

  r.canonical && r.canonical.startsWith(ORIGIN) && r.canonical.includes('slug=')
    ? ok('the canonical points at this product, not the bare page')
    : bad('canonical is ' + r.canonical);

  r.title.includes(BRAND)
    ? ok(`the title carries the brand: "${r.title}"`)
    : bad('the title does not mention the brand: ' + r.title);

  /* chrome.js appends the brand to any title that does not already
     carry it; a title joined with a pipe used to slip past that test
     and come out doubled. */
  r.title.split(BRAND).length - 1 === 1
    ? ok('and carries it exactly once')
    : bad('the brand appears twice in the title: ' + r.title);

  r.ogTitle === r.title
    ? ok('the share card agrees with the title')
    : bad(`og:title "${r.ogTitle}" differs from the title "${r.title}"`);

  r.ogImage && /^https:\/\//.test(r.ogImage)
    ? ok('and names an absolute image')
    : bad('og:image is ' + r.ogImage);

  errs.length === 0 ? ok('no page errors') : bad('page errors: ' + errs.join(' | '));
}

(async () => {
  if (!ORIGIN || !BRAND) { bad('SITE_ORIGIN / SITE_NAME missing from config.js'); process.exit(1); }
  staticHalf();
  crawlHalf();
  const browser = await chromium.launch();
  await renderedHalf(browser);
  await browser.close();
  console.log('\n' + (fails ? fails + ' FAIL' : 'all good — 0 FAIL'));
  process.exit(fails ? 1 : 0);
})();
