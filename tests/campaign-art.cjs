/* The pictures a sale is made of.

   A sale page has three places an admin puts artwork in: the hero, the
   collection cards, and the home band. All three went through the same
   upload helper, and that helper answers { url, path } -- so the
   campaign screen was storing the whole object. It reached the
   database as JSON, reached the page as <img src="{...}">, and showed
   as nothing at all, with a 404 on every home page view.

   What made it invisible is that the page has a perfectly good look
   without a picture: the theme draws its own scene, so a hero whose
   photograph never arrived looks like a hero that was never given one.
   Nobody sees a broken image; they see the old design and assume
   nothing was built.

   These checks are therefore about the OUTCOME, not the plumbing: with
   a picture in the column, is there an <img> on the page with a real
   address in it. And they check it for the shape the rows were saved
   in before the fix as well as the right one, because those rows are
   in the database now and nothing retroactively mends them.

   Usage:  node tests/campaign-art.cjs
*/
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://127.0.0.1:8173';

let fails = 0;
const ok = (m) => console.log('ok    ' + m);
const bad = (m) => { console.log('FAIL  ' + m); fails++; };

const hour = 3600e3;
const iso = (ms) => new Date(Date.now() + ms).toISOString();
const HERO = 'https://art.invalid/hero.jpg';
const CARD = 'https://art.invalid/card.jpg';
const BAND = 'https://art.invalid/band.jpg';

/* The two shapes the column can be holding: the address, and the whole
   answer from the upload helper, stringified by the database. */
const asIs = (u) => u;
const wrapped = (u) => JSON.stringify({ url: u, path: 'campaigns/x.jpg' });

const product = (n) => ({
  id: 'prod-' + n, slug: 'piece-' + n, title: 'Piece ' + n,
  base_price: 1000 * n, compare_at_price: null, status: 'active',
  category: { name: 'Knitwear', slug: 'knitwear' },
  images: [], variants: [{ id: 'v' + n, stock_quantity: 4, price: 1000 * n }]
});
const PRODUCTS = [1, 2].map(product);

function stub(page, shape) {
  const json = (b) => ({
    status: 200, contentType: 'application/json', body: JSON.stringify(b) });
  const camp = {
    id: 'c1', slug: 'the-drop', title: 'The Last | Chapter',
    headline: 'Wear what survives', blurb: null,
    banner_url: shape(HERO), accent_colour: '#5fdc96', discount_percent: 20,
    starts_at: iso(-hour), ends_at: iso(24 * hour), state: 'live',
    theme: 'doom', show_on_home: true, home_banner_url: shape(BAND),
    created_at: iso(-hour), updated_at: iso(-hour)
  };
  return page.route('**/rest/v1/**', (route) => {
    const u = route.request().url();
    const sel = decodeURIComponent(new URL(u).searchParams.get('select') || '');
    if (u.includes('/rpc/home_campaign_band')) return route.fulfill(json([{
      slug: camp.slug, title: camp.title, headline: camp.headline,
      theme: 'doom', accent_colour: camp.accent_colour,
      home_banner_url: shape(BAND), ends_at: camp.ends_at }]));
    if (u.includes('/campaign_chapters')) return route.fulfill(json([{
      id: 'ch1', position: 0, title: 'The Fall', tagline: 'What is left',
      image_url: shape(CARD) }]));
    if (u.includes('/campaign_products')) {
      if (sel.includes('campaign:campaigns')) {
        return route.fulfill(json(
          PRODUCTS.map((p) => ({ product_id: p.id, campaign: camp }))));
      }
      if (sel.includes('chapter_id')) {
        return route.fulfill(json(
          PRODUCTS.map((p) => ({ product_id: p.id, chapter_id: 'ch1' }))));
      }
      return route.fulfill(json(
        PRODUCTS.map((p, i) => ({ position: i, product: p }))));
    }
    if (u.includes('/campaigns')) return route.fulfill(json([camp]));
    return route.fallback();
  });
}

const srcOf = (page, sel) => page.evaluate((s) => {
  const el = document.querySelector(s);
  return el ? el.getAttribute('src') || '' : null;
}, sel);

(async () => {
  const browser = await chromium.launch();

  for (const [label, shape] of [['stored as an address', asIs],
                                ['stored as the upload helper\'s answer', wrapped]]) {
    /* ---- the sale page: hero and collection card ---- */
    const page = await browser.newPage({ viewport: { width: 1400, height: 950 } });
    const notFound = [];
    page.on('response', (r) => { if (r.status() === 404) notFound.push(r.url()); });
    await stub(page, shape);
    await page.goto(BASE + '/campaign.html?sale=the-drop', { waitUntil: 'load' });
    await page.waitForSelector('.cmp__title', { timeout: 20000 });
    await page.waitForTimeout(900);

    const hero = await srcOf(page, '.cmp__banner');
    hero === HERO
      ? ok(label + ': the hero picture is on the page')
      : bad(label + ': the hero <img> reads ' + JSON.stringify(hero));

    (await page.$('.cmp__head.has-banner'))
      ? ok('  and the hero knows it has one, so the drawn scene steps back')
      : bad('  the hero was not marked as having artwork');

    const card = await srcOf(page, '.cmp__chapter-img img');
    card === CARD
      ? ok('  the collection card carries its picture')
      : bad('  the card <img> reads ' + JSON.stringify(card));

    notFound.length === 0
      ? ok('  and nothing 404s')
      : bad('  ' + notFound.length + ' request(s) 404: ' + notFound[0].slice(0, 90));
    await page.close();

    /* ---- the home band ---- */
    const home = await browser.newPage({ viewport: { width: 1400, height: 950 } });
    const bad404 = [];
    home.on('response', (r) => { if (r.status() === 404) bad404.push(r.url()); });
    await stub(home, shape);
    await home.goto(BASE + '/index.html', { waitUntil: 'load' });
    await home.waitForSelector('.hband', { timeout: 20000 });
    await home.waitForTimeout(900);

    const band = await srcOf(home, '.hband__art');
    band === BAND
      ? ok('  the home band carries its picture')
      : bad('  the band <img> reads ' + JSON.stringify(band));
    (await home.$('.hband.has-art'))
      ? ok('  and the band knows it, so its drawn scene steps back too')
      : bad('  the band was not marked as having artwork');
    bad404.length === 0
      ? ok('  and the home page 404s nothing')
      : bad('  home page 404: ' + bad404[0].slice(0, 110));
    await home.close();
  }

  /* ---- and a column holding nothing is still fine ---- */
  {
    const page = await browser.newPage({ viewport: { width: 1400, height: 950 } });
    await stub(page, () => null);
    await page.goto(BASE + '/campaign.html?sale=the-drop', { waitUntil: 'load' });
    await page.waitForSelector('.cmp__title', { timeout: 20000 });
    await page.waitForTimeout(600);
    const img = await page.$('.cmp__banner');
    const marked = await page.$('.cmp__head.has-banner');
    !img && !marked
      ? ok('no artwork uploaded: no empty <img>, and the drawn scene takes over')
      : bad('a sale with no artwork still made an <img> or claimed to have one');
    await page.close();
  }

  console.log('\n' + (fails ? fails + ' FAIL' : '0 FAIL'));
  await browser.close();
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error('HARNESS ERROR', e); process.exit(1); });
