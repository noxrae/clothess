/* The sale page has to move smoothly under somebody's thumb.

   It did not. Measured on a throttled machine it ran at three frames
   a second while scrolling and four while sitting still, which is the
   "lags, stucks and moves" this test exists to stop coming back.

   Two causes, both of them animations that cannot be composited:

     1. The lockup. .cmp__title-a slid a gradient INSIDE the letters
        (background-position, which is never composited) and
        .cmp__title-b animated a 22-46px drop-shadow OF the letters.
        Both mean re-painting type set at up to 154px every frame,
        for ever. Together they cost more than everything else on the
        page put together.

     2. Volume. Twenty-four embers, each its own compositing layer
        crossing the whole screen, all of them still running while
        four screens away.

   So this test does not measure milliseconds -- a timing threshold on
   a shared machine is a test that fails for reasons of its own. It
   pins the SHAPE of the fix instead:

     - nothing animates background-position or filter;
     - the halo that replaced the glow is outside the title, because
       inside it drags the glyphs into a repaint;
     - decoration pauses when its section is off screen;
     - the ember count stays bounded.

   Usage:  node tests/campaign-smooth.cjs
*/
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://127.0.0.1:8173';
const HERO = 'https://art.invalid/hero.jpg';
const hour = 3600e3;
const iso = (ms) => new Date(Date.now() + ms).toISOString();

let fails = 0;
const ok = (m) => console.log('  ok   ' + m);
const bad = (m) => { fails++; console.log('  FAIL ' + m); };

const PRODUCTS = Array.from({ length: 12 }, (_, i) => ({
  id: 'prod-' + (i + 1), slug: 'piece-' + (i + 1), title: 'Piece ' + (i + 1),
  price: 4999, category: 'tops', images: [HERO], stock: 7,
  sold_out: false, created_at: iso(-hour)
}));

function stub(page) {
  const json = (b) => ({ status: 200, contentType: 'application/json',
    body: JSON.stringify(b) });
  const camp = {
    id: 'c1', slug: 'the-drop', title: "Doom's | Day Sales",
    headline: 'Wear what survives', blurb: null,
    banner_url: HERO, accent_colour: '#5fdc96', discount_percent: 20,
    starts_at: iso(-hour), ends_at: iso(24 * hour), state: 'live',
    theme: 'doom', show_on_home: false, home_banner_url: null,
    outro_url: HERO, created_at: iso(-hour), updated_at: iso(-hour)
  };
  return page.route('**/rest/v1/**', (route) => {
    const u = route.request().url();
    const sel = decodeURIComponent(new URL(u).searchParams.get('select') || '');
    if (u.includes('/rpc/home_campaign_band')) return route.fulfill(json([]));
    if (u.includes('/campaign_chapters')) return route.fulfill(json([]));
    if (u.includes('/campaign_products')) {
      if (sel.includes('campaign:campaigns')) return route.fulfill(json(
        PRODUCTS.map((p) => ({ product_id: p.id, campaign: camp }))));
      if (sel.includes('chapter_id')) return route.fulfill(json([]));
      return route.fulfill(json(
        PRODUCTS.map((p, i) => ({ position: i, product: p }))));
    }
    if (u.includes('/settings')) return route.fulfill(json(
      [{ key: 'shipping', value: { free_above: 2499 } }]));
    if (u.includes('/campaigns')) return route.fulfill(json([camp]));
    return route.fallback();
  });
}

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.route('https://art.invalid/**', (r) => r.fulfill({
    status: 200, contentType: 'image/png',
    body: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64') }));
  await stub(page);
  await page.goto(BASE + '/campaign.html?sale=the-drop', { waitUntil: 'load' });
  await page.waitForSelector('.cmp__title', { timeout: 20000 });
  await page.waitForTimeout(900);

  /* ---- 1. nothing on this page animates a paint-only property ---- */
  const costly = await page.evaluate(() => {
    /* Read the keyframes the page actually loaded and look at which
       properties they set. background-position and filter can never
       run on the compositor: whatever wears them repaints every
       frame. */
    const names = new Set();
    for (const sheet of document.styleSheets) {
      let rules;
      try { rules = sheet.cssRules; } catch (e) { continue; }
      if (!rules) continue;
      for (const r of rules) {
        if (r.type !== CSSRule.KEYFRAMES_RULE) continue;
        for (const k of r.cssRules) {
          const t = k.style.cssText;
          if (/background-position|(^|[^-])filter\s*:/.test(t)) names.add(r.name);
        }
      }
    }
    /* Only the ones something on the page is actually wearing, AND
       only where they repeat for ever.

       A one-shot is a different animal: a card revealing itself over
       900ms costs that paint once and is then done. What makes a page
       permanently slow is the loop that never ends, because it goes
       on repainting whether or not anyone is looking. */
    const used = new Set();
    for (const el of document.querySelectorAll('*')) {
      for (const p of ['', '::before', '::after']) {
        const st = getComputedStyle(el, p || undefined);
        const n = st.animationName;
        if (!n || n === 'none') continue;
        const counts = String(st.animationIterationCount).split(',');
        n.split(',').forEach((x, i) => {
          const c = (counts[i] || counts[0] || '').trim();
          if (c === 'infinite') used.add(x.trim());
        });
      }
    }
    return [...names].filter((n) => used.has(n));
  });
  costly.length === 0
    ? ok('no endless animation repaints every frame')
    : bad('these loop for ever on a paint-only property: ' + costly.join(', '));

  /* ---- 2. the halo is outside the title ---- */
  const halo = await page.evaluate(() => {
    const t = document.querySelector('.cmp__title');
    const head = document.querySelector('.cmp__head');
    if (!t || !head) return { err: 'no title or head' };
    const a = getComputedStyle(head, '::after');
    return {
      animated: a.animationName && a.animationName !== 'none',
      /* and nothing animating INSIDE the lockup, which is the thing
         that made the first attempt at this fix no faster at all */
      insideTitle: [...t.querySelectorAll('*')].concat([t]).some((n) =>
        ['', '::before', '::after'].some((p) => {
          const s = getComputedStyle(n, p || undefined).animationName;
          return s && s !== 'none';
        }))
    };
  });
  halo.animated
    ? ok('the lockup still breathes, from a halo behind it')
    : bad('the halo on .cmp__head::after is not animating');
  halo.insideTitle === false
    ? ok('  and nothing animates inside .cmp__title, so the glyphs never repaint')
    : bad('  something inside .cmp__title is animating again');

  /* ---- 3. decoration stops when it cannot be seen ---- */
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight / 2));
  await page.waitForTimeout(700);
  const paused = await page.evaluate(() => {
    const head = document.querySelector('.cmp__head');
    if (!head) return { err: 'no head' };
    const em = head.querySelector('.cmp__embers i');
    return {
      marked: head.classList.contains('is-still'),
      state: em ? getComputedStyle(em).animationPlayState : 'no ember'
    };
  });
  paused.marked
    ? ok('scrolled away, the hero is marked still')
    : bad('the hero was not marked still when off screen');
  paused.state === 'paused'
    ? ok('  and its embers are paused, not merely invisible')
    : bad('  hero embers are ' + paused.state + ' while off screen');

  /* back to the top: it has to wake up again */
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(700);
  const woke = await page.evaluate(() => {
    const head = document.querySelector('.cmp__head');
    const em = head && head.querySelector('.cmp__embers i');
    return em ? getComputedStyle(em).animationPlayState : 'no ember';
  });
  woke === 'running'
    ? ok('  and it starts again on the way back up')
    : bad('  the hero stayed paused after scrolling back: ' + woke);

  /* ---- 4. the number of permanently moving layers stays bounded ---- */
  const n = await page.evaluate(() => ({
    hero: document.querySelectorAll('.cmp__head .cmp__embers i').length,
    outro: document.querySelectorAll('.cmp__outro .cmp__embers i').length
  }));
  n.hero <= 8 && n.outro <= 6
    ? ok('embers stay few (' + n.hero + ' in the hero, ' + n.outro + ' at the foot)')
    : bad('too many embers: ' + n.hero + ' + ' + n.outro);

  await browser.close();
  console.log(fails ? '\n' + fails + ' FAIL' : '\n0 FAIL');
  process.exit(fails ? 1 : 0);
})();
