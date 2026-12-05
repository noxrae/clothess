/* The mark a piece wears while it is in a sale.

   The point of this one is the removal. The mark is built from the
   running campaign and from nothing else, so there is no "take the
   badge off" step that could be forgotten or run late. These checks
   are what prove that: the same page, the same product, with the sale
   running and then not.

   The campaign reads are answered in flight; the products are the real
   ones, so the ids match whatever is actually in the shop.

   Usage:  node tests/sale-ribbon.cjs
*/
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const BASE = process.env.BASE || 'http://127.0.0.1:8173';

let fails = 0;
const ok = (m) => console.log('ok    ' + m);
const bad = (m) => { console.log('FAIL  ' + m); fails++; };

const hour = 3600e3;
const iso = (ms) => new Date(Date.now() + ms).toISOString();

/* The shop's own project, read from the config the site uses. */
const cfg = fs.readFileSync(path.join(__dirname, '..', 'assets', 'js', 'config.js'), 'utf8');
const SUPABASE_URL = (cfg.match(/SUPABASE_URL\s*=\s*'([^']+)'/) || [])[1];
const SUPABASE_KEY = (cfg.match(/SUPABASE_KEY\s*=\s*'([^']+)'/) || [])[1];

const campaign = (over) => Object.assign({
  slug: 'qc-drop', title: 'The Last Chapter', theme: 'doom',
  accent_colour: '#5fdc96', discount_percent: 25,
  state: 'live', starts_at: iso(-hour), ends_at: iso(48 * hour)
}, over || {});

(async () => {
  if (!SUPABASE_URL || !SUPABASE_KEY) {
    console.log('SKIP  could not read the project config'); process.exit(0);
  }

  const browser = await chromium.launch();

  /* Which products the shop actually has, so the stub can name real
     ones. Read once, with the same publishable key the browser uses. */
  const api = await browser.newContext();
  const res = await api.request.get(
    SUPABASE_URL + '/rest/v1/products?select=id,title&status=eq.active&limit=3',
    { headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + SUPABASE_KEY } });
  const list = res.ok() ? await res.json() : [];
  await api.close();

  if (!list.length) {
    console.log('SKIP  the shop has no active products to badge');
    await browser.close();
    process.exit(0);
  }
  const target = list[0];
  console.log('      badging "' + target.title + '"');

  async function stub(page, c) {
    await page.route('**/rest/v1/campaign_products*', (route) => {
      const sel = decodeURIComponent(
        new URL(route.request().url()).searchParams.get('select') || '');
      const body = (c && sel.includes('campaign:campaigns'))
        ? [{ product_id: target.id, campaign: c }]
        : [];
      return route.fulfill({
        status: 200, contentType: 'application/json', body: JSON.stringify(body)
      });
    });
  }

  const ribbonOn = (page) => page.evaluate((id) => {
    const cards = [...document.querySelectorAll('.card')];
    const withRibbon = cards.filter((c) => c.querySelector('.sale-ribbon'));
    return {
      cards: cards.length,
      ribbons: withRibbon.length,
      name: withRibbon[0]?.querySelector('.sale-ribbon__name')?.textContent || '',
      off: withRibbon[0]?.querySelector('.sale-ribbon__off')?.textContent || '',
      href: withRibbon[0]?.querySelector('.sale-ribbon')?.getAttribute('href') || ''
    };
  }, target.id);

  /* ================= running: exactly one piece is marked ========== */
  {
    const page = await browser.newPage({ viewport: { width: 1400, height: 950 } });
    await stub(page, campaign());
    await page.goto(BASE + '/shop.html', { waitUntil: 'load' });
    await page.waitForFunction(() => document.querySelector('.sale-ribbon'),
      null, { timeout: 20000 });
    const r = await ribbonOn(page);

    r.ribbons === 1
      ? ok('exactly the one piece in the sale is marked (' + r.ribbons + ' of ' + r.cards + ')')
      : bad(r.ribbons + ' of ' + r.cards + ' cards are marked, expected 1');
    r.name.trim() === 'The Last Chapter'
      ? ok('and the mark carries the sale\'s name, not just a number')
      : bad('the mark reads "' + r.name + '"');
    /25%\s*off/i.test(r.off)
      ? ok('with the saving beside it (' + r.off.trim() + ')')
      : bad('the mark shows no discount: "' + r.off + '"');
    r.href === 'campaign.html?sale=qc-drop'
      ? ok('and it leads to the sale page')
      : bad('the mark links to ' + r.href);

    /* The product page too -- that is where the decision is made. */
    await page.goto(BASE + '/product.html?slug=' +
      encodeURIComponent((await (await browser.newContext()).request
        .get(SUPABASE_URL + '/rest/v1/products?select=slug&id=eq.' + target.id,
          { headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + SUPABASE_KEY } })
        .then((x) => x.json()))[0].slug), { waitUntil: 'load' });
    await page.waitForFunction(() => document.querySelector('.pdp__price'),
      null, { timeout: 20000 });
    await page.waitForTimeout(800);
    (await page.$('.pdp__price + .sale-ribbon, .sale-ribbon'))
      ? ok('the product page carries the mark as well')
      : bad('the product page has no mark');
    await page.close();
  }

  /* ================= the sale ends: the mark goes by itself ======== */
  for (const [label, c] of [
    ['ended by the clock', campaign({ ends_at: iso(-hour), starts_at: iso(-48 * hour) })],
    ['stopped by the admin', campaign({ state: 'ended' })],
    ['never published', campaign({ state: 'draft' })],
    ['revoked entirely', null]
  ]) {
    const page = await browser.newPage({ viewport: { width: 1400, height: 950 } });
    await stub(page, c);
    await page.goto(BASE + '/shop.html', { waitUntil: 'load' });
    await page.waitForFunction(() => document.querySelector('.card__link'),
      null, { timeout: 20000 });
    await page.waitForTimeout(1200);
    const r = await ribbonOn(page);
    r.ribbons === 0 && r.cards > 0
      ? ok('a sale ' + label + ' leaves no mark on any piece')
      : bad('a sale ' + label + ' left ' + r.ribbons + ' mark(s)');
    await page.close();
  }

  /* ================= and the piece is otherwise untouched ========== */
  {
    const page = await browser.newPage({ viewport: { width: 1400, height: 950 } });
    await stub(page, null);
    await page.goto(BASE + '/shop.html', { waitUntil: 'load' });
    await page.waitForFunction(() => document.querySelector('.card__link'),
      null, { timeout: 20000 });
    const plain = await page.$$eval('.card', (els) => els.map((e) =>
      e.querySelector('.card__name')?.textContent || ''));
    await page.close();

    const page2 = await browser.newPage({ viewport: { width: 1400, height: 950 } });
    await stub(page2, campaign());
    await page2.goto(BASE + '/shop.html', { waitUntil: 'load' });
    await page2.waitForFunction(() => document.querySelector('.sale-ribbon'),
      null, { timeout: 20000 });
    const marked = await page2.$$eval('.card', (els) => els.map((e) =>
      e.querySelector('.card__name')?.textContent || ''));
    await page2.close();

    JSON.stringify(plain) === JSON.stringify(marked)
      ? ok('the sale adds a mark and changes nothing else in the grid')
      : bad('the grid itself changed when the sale ran');
  }

  console.log('\n' + (fails ? fails + ' FAIL' : '0 FAIL'));
  await browser.close();
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error('HARNESS ERROR', e); process.exit(1); });
