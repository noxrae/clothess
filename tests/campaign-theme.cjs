/* Themes, chapters, and the detachable home band.

   What matters here is the OFF state. A sale that is not running, a
   band that is switched off, a read that fails: each of them has to
   leave the page exactly as it would have been, with no element
   created, no space reserved and no skin left on.

   Every Supabase reply is answered in flight, so this needs no data in
   the database and touches nothing in it.

   Usage:  node tests/campaign-theme.cjs
           BASE=http://127.0.0.1:8173 node tests/campaign-theme.cjs
*/
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://127.0.0.1:8173';

let fails = 0;
const ok = (m) => console.log('ok    ' + m);
const bad = (m) => { console.log('FAIL  ' + m); fails++; };

const hour = 3600e3;
const iso = (ms) => new Date(Date.now() + ms).toISOString();

/* A product, in the shape the storefront's card expects. */
const product = (n, chapterName) => ({
  id: 'prod-' + n,
  slug: 'piece-' + n,
  title: 'Piece ' + n + (chapterName ? ' (' + chapterName + ')' : ''),
  base_price: 1000 * n,
  compare_at_price: null,
  status: 'active',
  category: { name: 'Knitwear', slug: 'knitwear' },
  images: [{ url: 'https://example.invalid/x.jpg', position: 0, is_primary: true }],
  variants: [{ id: 'var-' + n, stock_quantity: 5, price: 1000 * n }]
});

/* Answer every campaign read the page makes. `spec` decides what the
   sale is; anything it leaves out is simply absent, which is the
   ordinary case for most sales. */
function stub(page, spec) {
  const json = (body) => ({
    status: 200, contentType: 'application/json', body: JSON.stringify(body)
  });

  return page.route('**/rest/v1/**', async (route) => {
    const url = route.request().url();
    const select = decodeURIComponent(new URL(url).searchParams.get('select') || '');

    if (url.includes('/rpc/home_campaign_band')) {
      return route.fulfill(json(spec.band ? [spec.band] : []));
    }
    if (url.includes('/campaign_chapters')) {
      return route.fulfill(json(spec.chapters || []));
    }
    if (url.includes('/campaign_products')) {
      /* Three different reads share this table; the select says which. */
      if (select.includes('campaign:campaigns')) {
        return route.fulfill(json((spec.products || []).map((p) => ({
          product_id: p.id,
          campaign: spec.campaign || null
        }))));
      }
      if (select.includes('chapter_id')) {
        return route.fulfill(json((spec.products || []).map((p) => ({
          product_id: p.id, chapter_id: (spec.filed || {})[p.id] || null
        }))));
      }
      return route.fulfill(json((spec.products || []).map((p, i) => ({
        position: i, product: p
      }))));
    }
    if (url.includes('/campaigns')) {
      return route.fulfill(json(spec.campaign ? [spec.campaign] : []));
    }
    return route.fulfill(json([]));
  });
}

const campaign = (over) => Object.assign({
  id: 'camp-1', slug: 'the-drop', title: 'The Last Chapter',
  headline: 'Wear what survives', blurb: null,
  banner_url: null, accent_colour: '#5fdc96',
  discount_percent: 25,
  starts_at: iso(-hour), ends_at: iso(48 * hour),
  state: 'live', theme: 'doom', show_on_home: false, home_banner_url: null,
  created_at: iso(-hour), updated_at: iso(-hour)
}, over || {});

const CAMPAIGN_URL = '/campaign.html?sale=the-drop';

(async () => {
  const browser = await chromium.launch();
  const fresh = async () => {
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 950 } });
    return ctx.newPage();
  };

  /* ================= the theme is worn only when asked ============= */
  {
    const page = await fresh();
    await stub(page, { campaign: campaign(), products: [product(1), product(2)] });
    await page.goto(BASE + CAMPAIGN_URL, { waitUntil: 'load' });
    await page.waitForFunction(() => document.querySelector('.cmp__title'),
      null, { timeout: 20000 });

    (await page.evaluate(() => document.documentElement.classList.contains('theme-doom')))
      ? ok('a doom campaign puts the theme on the page')
      : bad('the doom theme was not applied');

    /* The skin has to be real, not merely a class name. */
    const bg = await page.evaluate(() =>
      getComputedStyle(document.body).backgroundColor);
    /rgb\(4, 7, 5\)/.test(bg)
      ? ok('and the page is actually dark (' + bg + ')')
      : bad('the body background is ' + bg + ', expected the dark ground');

    const cards = await page.$$eval('.card', (e) => e.length);
    cards === 2 ? ok('both pieces are on the page')
                : bad(cards + ' cards, expected 2');
    await page.context().close();
  }

  {
    const page = await fresh();
    await stub(page, { campaign: campaign({ theme: 'minimal' }), products: [product(1)] });
    await page.goto(BASE + CAMPAIGN_URL, { waitUntil: 'load' });
    await page.waitForFunction(() => document.querySelector('.cmp__title'),
      null, { timeout: 20000 });
    (await page.evaluate(() => document.documentElement.classList.contains('theme-doom')))
      ? bad('a minimal campaign is wearing the doom theme')
      : ok('a minimal campaign keeps the shop\'s own look');
    await page.context().close();
  }

  /* An unknown theme must not leave the page unstyled. */
  {
    const page = await fresh();
    await stub(page, { campaign: campaign({ theme: 'neon' }), products: [product(1)] });
    await page.goto(BASE + CAMPAIGN_URL, { waitUntil: 'load' });
    await page.waitForFunction(() => document.querySelector('.cmp__title'),
      null, { timeout: 20000 });
    (await page.evaluate(() => document.documentElement.classList.contains('theme-doom')))
      ? bad('an unknown theme turned into the doom theme')
      : ok('a theme we have no stylesheet for falls back to minimal');
    await page.context().close();
  }

  /* ================= a finished sale drops the skin ================ */
  {
    const page = await fresh();
    /* Visit it live first, so the theme is remembered and pre-applied
       on the next visit -- the case where dropping it actually has to
       happen. */
    await stub(page, { campaign: campaign(), products: [product(1)] });
    await page.goto(BASE + CAMPAIGN_URL, { waitUntil: 'load' });
    await page.waitForFunction(() => document.querySelector('.cmp__title'),
      null, { timeout: 20000 });

    await page.unroute('**/rest/v1/**');
    await stub(page, { campaign: null });
    await page.goto(BASE + CAMPAIGN_URL, { waitUntil: 'load' });
    await page.waitForFunction(() => document.querySelector('.state'),
      null, { timeout: 20000 });

    (await page.evaluate(() => document.documentElement.classList.contains('theme-doom')))
      ? bad('a finished sale is still wearing its theme')
      : ok('a finished sale drops the theme and speaks as the shop');

    /* And having been dropped, it must not come back on the next one. */
    await page.reload({ waitUntil: 'load' });
    await page.waitForTimeout(1500);
    (await page.evaluate(() => document.documentElement.classList.contains('theme-doom')))
      ? bad('the remembered theme survived the sale ending')
      : ok('and the remembered theme was forgotten with it');
    await page.context().close();
  }

  /* ================= chapters ====================================== */
  {
    const page = await fresh();
    const ps = [product(1, 'A'), product(2, 'A'), product(3)];
    await stub(page, {
      campaign: campaign(),
      products: ps,
      chapters: [
        { id: 'ch-1', position: 0, title: 'The Vanguard', tagline: 'Bold.', image_url: null },
        { id: 'ch-2', position: 1, title: 'The Empty One', tagline: null, image_url: null }
      ],
      filed: { 'prod-1': 'ch-1', 'prod-2': 'ch-1' }
    });
    await page.goto(BASE + CAMPAIGN_URL, { waitUntil: 'load' });
    await page.waitForFunction(() => document.querySelector('.cmp__chapter'),
      null, { timeout: 20000 });

    const chapters = await page.$$eval('.cmp__chapter', (els) => els.map((e) => ({
      title: e.querySelector('.cmp__chapter-title')?.textContent || '',
      n: e.querySelector('.cmp__chapter-n')?.textContent || ''
    })));
    chapters.length === 1
      ? ok('a chapter with nothing filed under it is not drawn')
      : bad(chapters.length + ' chapter cards, expected 1');
    chapters[0] && /2 pieces/.test(chapters[0].n)
      ? ok('and the one that has pieces counts them (' + chapters[0].n + ')')
      : bad('the chapter count reads ' + (chapters[0] && chapters[0].n));

    const headings = await page.$$eval('.cmp__rule', (e) => e.map((x) => x.textContent));
    headings.some((h) => /Everything else/i.test(h))
      ? ok('an unfiled piece still gets a home on the page')
      : bad('no section for the unfiled piece: ' + JSON.stringify(headings));
    (await page.$$eval('.card', (e) => e.length)) === 3
      ? ok('and every piece in the sale is drawn exactly once')
      : bad('the pieces were not all drawn once');
    await page.context().close();
  }

  /* With no chapters at all, the page must not grow a chapter section. */
  {
    const page = await fresh();
    await stub(page, { campaign: campaign(), products: [product(1)], chapters: [] });
    await page.goto(BASE + CAMPAIGN_URL, { waitUntil: 'load' });
    await page.waitForFunction(() => document.querySelector('.card'),
      null, { timeout: 20000 });
    (await page.$('.cmp__chapters'))
      ? bad('a sale with no chapters grew a chapter section')
      : ok('a sale with no chapters has no chapter section at all');
    await page.context().close();
  }

  /* ================= the home band ================================= */
  const band = (over) => Object.assign({
    slug: 'the-drop', title: 'The Last Chapter', headline: 'Wear what survives',
    theme: 'doom', accent_colour: '#5fdc96', home_banner_url: null,
    ends_at: iso(48 * hour)
  }, over || {});

  {
    const page = await fresh();
    await stub(page, { band: band() });
    await page.goto(BASE + '/index.html', { waitUntil: 'load' });
    await page.waitForFunction(() => document.querySelector('.hband'),
      null, { timeout: 20000 });
    ok('a running campaign that asked for it shows a band on the home page');

    (await page.$('.hband--doom'))
      ? ok('and the band wears the campaign\'s theme')
      : bad('the band is not wearing the doom theme');

    const place = await page.evaluate(() => {
      const b = document.querySelector('.hband');
      return b.previousElementSibling?.tagName.toLowerCase() || '';
    });
    place === 'runway-section'
      ? ok('placed directly under the runway')
      : bad('the band landed after a <' + place + '>');

    const href = await page.getAttribute('.hband__cta', 'href');
    href === 'campaign.html?sale=the-drop'
      ? ok('and its button goes to the sale')
      : bad('the band links to ' + href);

    const cells = await page.$$eval('.hband__cell', (e) => e.length);
    cells === 4 ? ok('the countdown is running (4 cells)')
                : bad(cells + ' countdown cells, expected 4');
    await page.context().close();
  }

  /* The off states. Each must leave NOTHING -- not a hidden element. */
  for (const [label, spec] of [
    ['switched off by the admin', { band: null }],
    ['already finished', { band: band({ ends_at: iso(-hour) }) }]
  ]) {
    const page = await fresh();
    await stub(page, spec);
    await page.goto(BASE + '/index.html', { waitUntil: 'load' });
    await page.waitForTimeout(3500);
    const n = await page.$$eval('.hband', (e) => e.length);
    n === 0
      ? ok('a band ' + label + ' leaves no element behind')
      : bad('a band ' + label + ' left ' + n + ' element(s) in the page');
    await page.context().close();
  }

  /* A read that fails is the same as no band at all. */
  {
    const page = await fresh();
    await page.route('**/rest/v1/**', (route) => route.abort());
    await page.goto(BASE + '/index.html', { waitUntil: 'load' });
    await page.waitForTimeout(3500);
    (await page.$$eval('.hband', (e) => e.length)) === 0
      ? ok('a failed read leaves the home page exactly as it was')
      : bad('a failed read still put something on the home page');
    await page.context().close();
  }

  console.log('\n' + (fails ? fails + ' FAIL' : '0 FAIL'));
  await browser.close();
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error('HARNESS ERROR', e); process.exit(1); });
