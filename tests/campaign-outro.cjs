/* The closing band, and the card the reference asks for.

   Two things are being guarded here, and neither of them is a style.

   One: the band is built for the doom theme and for nothing else. A
   skin that quietly adds a section to every other theme's page is not
   a skin, and the failure would be invisible on the page it was
   designed for -- which is the only page anyone would look at.

   Two: the picture reaches it. The band takes the sale's own hero
   artwork rather than a second upload, so the same column that was
   once being written as a JSON blob feeds both. If that ever breaks
   again it breaks in two places at once, and only one of them is
   being watched by campaign-art.cjs.

   Usage:  node tests/campaign-outro.cjs
*/
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://127.0.0.1:8173';

let fails = 0;
const ok = (m) => console.log('ok    ' + m);
const bad = (m) => { console.log('FAIL  ' + m); fails++; };

const hour = 3600e3;
const iso = (ms) => new Date(Date.now() + ms).toISOString();
const HERO = 'https://art.invalid/hero.jpg';
const FOOT = 'https://art.invalid/foot.jpg';

const product = (n) => ({
  id: 'prod-' + n, slug: 'piece-' + n, title: 'Piece ' + n,
  base_price: 1000 * n, compare_at_price: null, status: 'active',
  category: { name: 'Knitwear', slug: 'knitwear' },
  images: [], variants: [{ id: 'v' + n, stock_quantity: 4, price: 1000 * n }]
});
const PRODUCTS = [1, 2].map(product);

function stub(page, theme, outro) {
  const json = (b) => ({
    status: 200, contentType: 'application/json', body: JSON.stringify(b) });
  const camp = {
    id: 'c1', slug: 'the-drop', title: 'The Last | Chapter',
    headline: 'Wear what survives', blurb: null,
    banner_url: HERO, accent_colour: '#5fdc96', discount_percent: 20,
    starts_at: iso(-hour), ends_at: iso(24 * hour), state: 'live',
    theme: theme, show_on_home: false, home_banner_url: null,
    outro_url: outro || null,
    created_at: iso(-hour), updated_at: iso(-hour)
  };
  return page.route('**/rest/v1/**', (route) => {
    const u = route.request().url();
    const sel = decodeURIComponent(new URL(u).searchParams.get('select') || '');
    if (u.includes('/rpc/home_campaign_band')) return route.fulfill(json([]));
    if (u.includes('/campaign_chapters')) return route.fulfill(json([]));
    if (u.includes('/campaign_products')) {
      if (sel.includes('campaign:campaigns')) {
        return route.fulfill(json(
          PRODUCTS.map((p) => ({ product_id: p.id, campaign: camp }))));
      }
      if (sel.includes('chapter_id')) return route.fulfill(json([]));
      return route.fulfill(json(PRODUCTS.map((p, i) => ({ position: i, product: p }))));
    }
    if (u.includes('/settings')) return route.fulfill(json(
      [{ key: 'shipping', value: { free_above: 2499, flat_rate: 99 } }]));
    if (u.includes('/campaigns')) return route.fulfill(json([camp]));
    return route.fallback();
  });
}

async function open(browser, theme, width, social, outro) {
  const page = await browser.newPage({ viewport: { width, height: 950 } });
  if (social) {
    await page.addInitScript(() => {
      const t = setInterval(() => {
        if (window.SITE) {
          clearInterval(t);
          window.SITE.social = { instagram: 'https://example.invalid/i',
            youtube: 'https://example.invalid/y' };
        }
      }, 2);
    });
  }
  const notFound = [];
  page.on('response', (r) => { if (r.status() === 404) notFound.push(r.url()); });
  await stub(page, theme, outro);
  await page.goto(BASE + '/campaign.html?sale=the-drop', { waitUntil: 'load' });
  await page.waitForSelector('.cmp__title', { timeout: 20000 });
  await page.waitForTimeout(900);
  return { page, notFound };
}

(async () => {
  const browser = await chromium.launch();

  /* ---- the foot has a picture slot of its own ---- */
  {
    /* The top of the page is a near-full-screen hero with the copy
       centred; the foot is a wide letterbox with the copy held to a
       column down the left. One file cannot be cropped well for both,
       so the admin uploads two -- and the foot must actually use the
       second one rather than quietly borrowing the first. */
    const { page } = await open(browser, 'doom', 1400, false, FOOT);
    const got = await page.evaluate(() => ({
      top: (document.querySelector('.cmp__banner') || {}).src || '',
      foot: (document.querySelector('.cmp__outro-art') || {}).src || ''
    }));
    got.top === HERO && got.foot === FOOT
      ? ok('the foot uses its own picture, not the hero')
      : bad('top=' + JSON.stringify(got.top) + ' foot=' + JSON.stringify(got.foot));
    await page.close();
  }
  {
    /* And a campaign saved before the slot existed has outro_url null.
       It must look exactly as it did -- the foot borrows the hero
       rather than going blank. */
    const { page } = await open(browser, 'doom', 1400);
    const foot = await page.evaluate(() =>
      (document.querySelector('.cmp__outro-art') || {}).src || '');
    foot === HERO
      ? ok('  and with no second picture set, still borrows the hero')
      : bad('  the fallback foot is ' + JSON.stringify(foot));
    await page.close();
  }

  /* ---- the doom page gets one, with the picture in it ---- */
  for (const width of [1400, 390]) {
    const { page, notFound } = await open(browser, 'doom', width);
    const at = ' (' + width + 'px)';

    (await page.$('.cmp__outro'))
      ? ok('doom: the page closes on a band' + at)
      : bad('doom: no closing band' + at);

    const art = await page.evaluate(() => {
      const i = document.querySelector('.cmp__outro-art');
      return i ? i.getAttribute('src') : null;
    });
    art === HERO
      ? ok('  and it carries the sale\'s own artwork' + at)
      : bad('  the band\'s <img> reads ' + JSON.stringify(art) + at);

    (await page.$('.cmp__outro.has-art'))
      ? ok('  and knows it, so the drawn ground steps aside' + at)
      : bad('  the band was not marked as having artwork' + at);

    /* The lockup is the hero's own, so a title with a bar in it is
       set the same way in both places or neither. */
    const spans = await page.$$eval('.cmp__outro-title span',
      (n) => n.map((e) => e.className));
    (spans.length === 2 && spans[0].includes('title-a') && spans[1].includes('title-b'))
      ? ok('  and the lockup splits exactly as the hero splits it' + at)
      : bad('  the band\'s lockup is ' + JSON.stringify(spans) + at);

    const links = await page.$$eval('.cmp__assure-i a', (n) => n.map((a) => a.getAttribute('href')));
    links.length === 3 && links.every((h) => h && !h.startsWith('#'))
      ? ok('  three reassurances, each pointing at a real page' + at)
      : bad('  the reassurance row is ' + JSON.stringify(links) + at);

    const cta = await page.$('.cmp__outro-cta');
    cta ? ok('  and one way through to the rest of the shop' + at)
        : bad('  the band has no button' + at);

    /* Nothing may hang off the side of a phone. */
    const over = await page.evaluate(() =>
      document.documentElement.scrollWidth - document.documentElement.clientWidth);
    over === 0
      ? ok('  nothing overflows sideways' + at)
      : bad('  ' + over + 'px of sideways overflow' + at);

    notFound.length === 0
      ? ok('  and nothing 404s' + at)
      : bad('  404: ' + notFound[0].slice(0, 90) + at);
    await page.close();
  }

  /* ---- the row quotes the shop's own shipping rule ---- */
  {
    const { page } = await open(browser, 'doom', 1400);

    /* The figure in "On orders above X" is not written into the page.
       It is the free_above the shipping settings hold, so the promise
       at the foot of the sale and the sum charged at checkout cannot
       drift apart. The stub says 2499; anything else means the band
       is quoting a number of its own invention. */
    const txt = await page.$eval('.cmp__assure', (n) => n.textContent);
    /2,?499/.test(txt)
      ? ok('the row quotes the configured free-shipping figure')
      : bad('the row reads ' + JSON.stringify(txt.replace(/\s+/g, ' ').trim()));

    /* No social accounts are configured by default, so no icons --
       a link to an account that does not exist is worse than none. */
    const icons = await page.$$('.cmp__social-i');
    icons.length === 0
      ? ok('  and draws no social icons while none are configured')
      : bad('  ' + icons.length + ' social icons appeared from nowhere');

    /* Over a real photograph the theme's own portal ring and drawn
       skyline stand down -- the picture brings its own, and two
       arches on top of each other read as a smear rather than a
       portal. */
    const drawn = await page.evaluate(() => {
      const a = document.querySelector('.cmp__art');
      if (!a) return 'no .cmp__art';
      return [getComputedStyle(a, '::before').display,
              getComputedStyle(a, '::after').display].join(',');
    });
    drawn === 'none,none'
      ? ok('  and the drawn portal and skyline step aside for the photo')
      : bad('  the drawn scene is still painted over the artwork: ' + drawn);

    await page.close();
  }

  /* ---- icons appear only once there are accounts to point at ---- */
  {
    const { page } = await open(browser, 'doom', 1400, true);
    const hrefs = await page.$$eval('.cmp__social-i',
      (n) => n.map((a) => a.getAttribute('href')));
    const sized = await page.evaluate(() => {
      const sv = document.querySelector('.cmp__social-i svg');
      return sv ? Math.round(sv.getBoundingClientRect().width) : 0;
    });
    hrefs.length === 2 && hrefs.every((h) => /^https:/.test(h))
      ? ok('two configured accounts draw two icons')
      : bad('social icons are ' + JSON.stringify(hrefs));

    /* These anchors sit inside .cmp__assure-i, whose own `a` rule is
       one class heavier than the social one. When that rule wins the
       icons are still THERE and still clickable -- they are simply
       zero pixels wide, which no count of links would ever catch. */
    sized > 10
      ? ok('  and each icon is actually drawn (' + sized + 'px wide)')
      : bad('  the icon svg is ' + sized + 'px wide');
    await page.close();
  }

  /* ---- and no other theme grows one ---- */
  {
    const { page } = await open(browser, 'minimal', 1400);
    const band = await page.$('.cmp__outro');
    const cards = await page.$$('.card');
    !band && cards.length === 2
      ? ok('minimal: no band, and the pieces are still there')
      : bad('minimal: band=' + !!band + ' cards=' + cards.length);
    await page.close();
  }

  console.log('\n' + (fails ? fails + ' FAIL' : '0 FAIL'));
  await browser.close();
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error('HARNESS ERROR', e); process.exit(1); });
