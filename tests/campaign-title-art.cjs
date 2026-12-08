/* The sale's name as a picture.

   A sale page normally sets its name in type. A sale named after
   something that already has a logo can carry a picture of that name
   instead, in campaigns.title_url.

   The word that matters is INSTEAD. The failure this guards against is
   the easy one to ship: rendering the picture and leaving the typeset
   lockup underneath it, so the page says the same words twice in two
   different designs. It looks fine in the one screenshot the author
   takes -- the picture is opaque and covers the type -- and wrong on
   every transparent logo and every slow connection after that.

   The other three are about what happens when the picture is not a
   picture: a null column (which is nearly every sale, and must keep
   the lettering), the {url, path} blob that this project's upload
   helper used to store in these columns, and an address that is not
   an http one, which must be dropped rather than handed to an <img>.

   And one about paint: the doom theme builds its lockup out of a
   gradient clipped to the text. Clipping is harmless on an <img> only
   because the heading stops doing it -- if that override is ever lost
   the logo gets dragged through a metal ramp.

   Usage:  node tests/campaign-title-art.cjs
*/
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://127.0.0.1:8173';

let fails = 0;
const ok = (m) => console.log('ok    ' + m);
const bad = (m) => { console.log('FAIL  ' + m); fails++; };

const hour = 3600e3;
const iso = (ms) => new Date(Date.now() + ms).toISOString();
const HERO = 'https://art.invalid/hero.jpg';
const LOGO = 'https://art.invalid/the-last-chapter-logo.png';

const product = (n) => ({
  id: 'prod-' + n, slug: 'piece-' + n, title: 'Piece ' + n,
  base_price: 1000 * n, compare_at_price: null, status: 'active',
  category: { name: 'Knitwear', slug: 'knitwear' },
  images: [], variants: [{ id: 'v' + n, stock_quantity: 4, price: 1000 * n }]
});
const PRODUCTS = [1, 2].map(product);

function stub(page, titleUrl) {
  const json = (b) => ({
    status: 200, contentType: 'application/json', body: JSON.stringify(b) });
  const camp = {
    id: 'c1', slug: 'the-drop', title: 'The Last | Chapter',
    headline: 'Wear what survives', blurb: null,
    banner_url: HERO, accent_colour: '#5fdc96', discount_percent: 20,
    starts_at: iso(-hour), ends_at: iso(24 * hour), state: 'live',
    theme: 'doom', show_on_home: false, home_banner_url: null,
    outro_url: null, title_url: titleUrl,
    created_at: iso(-hour), updated_at: iso(-hour)
  };
  return page.route('**/rest/v1/**', (route) => {
    const u = route.request().url();
    const sel = decodeURIComponent(new URL(u).searchParams.get('select') || '');
    if (u.includes('/campaign_chapters')) return route.fulfill(json([]));
    if (u.includes('/campaign_products')) {
      if (sel.includes('campaign:campaigns')) {
        return route.fulfill(json(
          PRODUCTS.map((p) => ({ product_id: p.id, campaign: camp }))));
      }
      if (sel.includes('chapter_id')) return route.fulfill(json([]));
      return route.fulfill(json(
        PRODUCTS.map((p, i) => ({ position: i, product: p }))));
    }
    if (u.includes('/campaigns')) return route.fulfill(json([camp]));
    return route.fallback();
  });
}

/* What the hero's heading actually ended up being. */
const heroTitle = (page) => page.evaluate(() => {
  const h = document.querySelector('h1.cmp__title');
  const img = h && h.querySelector('img.cmp__titleart');
  return {
    exists: !!h,
    isArt: !!(h && h.classList.contains('cmp__title--art')),
    img: img ? { src: img.getAttribute('src'), alt: img.getAttribute('alt') } : null,
    /* the typeset lockup's two halves */
    spans: h ? h.querySelectorAll('.cmp__title-a, .cmp__title-b').length : 0,
    text: h ? h.textContent.trim() : null,
    clip: h ? getComputedStyle(h).webkitBackgroundClip || getComputedStyle(h).backgroundClip : null,
    imgCount: h ? h.querySelectorAll('img').length : 0
  };
});

async function load(browser, titleUrl) {
  const page = await browser.newPage({ viewport: { width: 1400, height: 950 } });
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  await stub(page, titleUrl);
  await page.goto(BASE + '/campaign.html?sale=the-drop', { waitUntil: 'load' });
  await page.waitForSelector('.cmp__title', { timeout: 20000 });
  await page.waitForTimeout(600);
  return { page, errs };
}

(async () => {
  const browser = await chromium.launch();

  /* ---------- nothing uploaded: the ordinary sale ---------- */
  {
    console.log('\nno picture — the name stays in the theme\'s lettering');
    const { page, errs } = await load(browser, null);
    const t = await heroTitle(page);

    t.spans === 2
      ? ok('the two halves of the typeset lockup are drawn')
      : bad('expected the typeset lockup, found ' + t.spans + ' halves');
    t.imgCount === 0
      ? ok('and there is no <img> in the heading at all')
      : bad('an <img> appeared in the heading with nothing to put in it');
    /* An empty column must not produce <img src=""> -- that re-requests
       the page itself, which is a second full load nobody asked for. */
    !t.isArt
      ? ok('the heading is not marked as artwork')
      : bad('the heading claims to be artwork');
    errs.length === 0
      ? ok('no page errors')
      : bad('page errors: ' + errs.join(' | '));
    await page.close();
  }

  /* ---------- a picture, stored as a plain address ---------- */
  {
    console.log('\na picture — it REPLACES the lettering rather than joining it');
    const { page, errs } = await load(browser, LOGO);
    const t = await heroTitle(page);

    t.img && t.img.src === LOGO
      ? ok('the picture is on the page, at its own address')
      : bad('the <img> reads ' + JSON.stringify(t.img));

    /* the whole point of the slot */
    t.spans === 0
      ? ok('and the typeset lockup is GONE, not hidden behind it')
      : bad('the typeset name is still being drawn as well (' + t.spans + ' halves)');
    t.text === ''
      ? ok('the heading holds no text of its own')
      : bad('the heading still has text in it: ' + JSON.stringify(t.text));

    /* the name has to survive for anyone who cannot see the picture */
    t.img && t.img.alt === 'The Last Chapter'
      ? ok('the typed name is the alt text, with the pipe spent as a space')
      : bad('alt reads ' + JSON.stringify(t.img && t.img.alt));

    t.isArt
      ? ok('the heading is marked as artwork, so the theme can stand down')
      : bad('the heading is not marked as artwork');

    /* the doom lockup clips a gradient to the text; on a picture that
       must be switched off or the logo is painted through metal */
    t.clip && /border-box/.test(t.clip)
      ? ok('the text-clipped paint is off, so the picture is shown as it is')
      : bad('background-clip is still ' + JSON.stringify(t.clip));

    errs.length === 0
      ? ok('no page errors')
      : bad('page errors: ' + errs.join(' | '));
    await page.close();
  }

  /* ---------- the shape the upload helper used to store ---------- */
  {
    console.log('\na picture stored as the upload helper\'s whole answer');
    const { page } = await load(browser,
      JSON.stringify({ url: LOGO, path: 'campaigns/logo.png' }));
    const t = await heroTitle(page);
    t.img && t.img.src === LOGO
      ? ok('the address is read out of the blob, as the other slots do')
      : bad('the <img> reads ' + JSON.stringify(t.img));
    await page.close();
  }

  /* ---------- an address that has no business in an <img> ---------- */
  {
    console.log('\nan address that is not http(s)');
    for (const nasty of ['javascript:alert(1)', 'data:text/html,<script>x</script>']) {
      const { page } = await load(browser, nasty);
      const t = await heroTitle(page);
      t.imgCount === 0 && t.spans === 2
        ? ok('dropped, and the name falls back to lettering — ' + nasty.slice(0, 22))
        : bad('it reached the page — ' + JSON.stringify(t.img));
      await page.close();
    }
  }

  await browser.close();
  console.log('\n' + (fails ? fails + ' FAIL' : 'all good — 0 FAIL'));
  process.exit(fails ? 1 : 0);
})();
