/* Stock gating on the product page.

   A size with no stock must be unclickable until the admin restocks it,
   and a product with nothing left in any size must say so on the
   photograph and refuse to be bought.

   The shop's real stock is whatever it is, so the Supabase reply is
   intercepted and the stock numbers rewritten in flight. The page runs
   its own unmodified code against it. */
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://127.0.0.1:8173';

let fails = 0;
const ok = (m) => console.log('ok    ' + m);
const bad = (m) => { console.log('FAIL  ' + m); fails++; };

/* Rewrite product_variants stock in any PostgREST reply. */
async function withStock(page, rewrite) {
  await page.route('**/rest/v1/**', async (route) => {
    const res = await route.fetch();
    let body;
    try { body = await res.json(); } catch (e) { return route.fulfill({ response: res }); }
    const walk = (node) => {
      if (Array.isArray(node)) return node.forEach(walk);
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node.variants)) node.variants.forEach((v, i) => rewrite(v, i));
      if (Array.isArray(node.product_variants)) node.product_variants.forEach((v, i) => rewrite(v, i));
      Object.values(node).forEach(walk);
    };
    walk(body);
    route.fulfill({ response: res, body: JSON.stringify(body),
      headers: { ...res.headers(), 'content-length': undefined } });
  });
}

async function open(browser, slug, rewrite) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 },
    isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => bad('page error: ' + e.message));
  await withStock(page, rewrite);
  await page.goto(BASE + '/product.html?slug=' + slug, { waitUntil: 'load' });
  await page.waitForFunction(() => document.querySelector('.pdp__add, .buy__none'),
    null, { timeout: 20000 });
  await page.evaluate(() => localStorage.removeItem('runway-styling-bag-v3'));
  return page;
}

const bagOf = (page) => page.evaluate(() => {
  try { return JSON.parse(localStorage.getItem('runway-styling-bag-v3') || '[]'); }
  catch (e) { return []; } });

(async () => {
  const browser = await chromium.launch();

  /* ---------- one size out of stock ---------- */
  {
    const page = await open(browser, 'loki', (v, i) => { if (i === 0) v.stock_quantity = 0; });
    const sizes = await page.$$eval('.size', (els) => els.map((e) => ({
      label: e.textContent, disabled: e.disabled,
      aria: e.getAttribute('aria-disabled'),
      line: getComputedStyle(e).textDecorationLine })));
    const out = sizes[0];
    out && out.disabled ? ok('the sold-out size is frozen (' + out.label + ')')
                        : bad('the sold-out size is still clickable: ' + JSON.stringify(out));
    out && /line-through/.test(out.line || '')
      ? ok('and it reads as gone, not merely unchosen')
      : bad('the sold-out size looks the same as an unchosen one: ' + JSON.stringify(out));
    sizes.slice(1).every((s) => !s.disabled)
      ? ok('the sizes that do have stock are still choosable')
      : bad('a size with stock was frozen too: ' + JSON.stringify(sizes));

    /* clicking it must do nothing at all */
    await page.$eval('.size', (e) => e.click());
    await page.waitForTimeout(300);
    const picked = await page.$eval('.size', (e) => e.getAttribute('aria-pressed'));
    picked === 'false' ? ok('clicking it selects nothing') : bad('the frozen size got selected');

    await page.click('.pdp__add');
    await page.waitForTimeout(500);
    (await bagOf(page)).length === 0
      ? ok('and nothing reaches the bag from it')
      : bad('a sold-out size was added to the bag');
    await page.context().close();
  }

  /* ---------- every size out of stock ---------- */
  {
    const page = await open(browser, 'loki', (v) => { v.stock_quantity = 0; });

    const banner = await page.evaluate(() => {
      const b = document.querySelector('[data-soldout]');
      if (!b) return null;
      const r = b.getBoundingClientRect();
      return { text: b.textContent.trim(), w: Math.round(r.width), h: Math.round(r.height),
        onImage: !!b.closest('.pdp__media') }; });
    banner && banner.w > 50 && banner.h > 10 && banner.onImage
      ? ok('the photograph carries a sold-out banner ("' + banner.text + '")')
      : bad('no sold-out banner on the image: ' + JSON.stringify(banner));

    const btn = await page.evaluate(() => {
      const b = document.querySelector('.pdp__add');
      return b ? { text: b.textContent.trim(), disabled: b.disabled } : null; });
    btn && btn.disabled ? ok('the buy button is disabled and says "' + btn.text + '"')
                        : bad('the buy button is still live: ' + JSON.stringify(btn));

    const anyEnabled = await page.$$eval('.size', (els) => els.some((e) => !e.disabled));
    anyEnabled ? bad('a size is still choosable on a sold-out product')
               : ok('every size is frozen');

    /* force the click past the disabled attribute, the way a tampered
       page or a stale tab would */
    await page.evaluate(() => {
      const b = document.querySelector('.pdp__add');
      b.disabled = false;
      b.click(); });
    await page.waitForTimeout(600);
    (await bagOf(page)).length === 0
      ? ok('even a forced click adds nothing')
      : bad('a sold-out product was added to the bag');
    await page.context().close();
  }

  /* ---------- the shop grid agrees ---------- */
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 },
      isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    await withStock(page, (v) => { v.stock_quantity = 0; });
    await page.goto(BASE + '/shop.html', { waitUntil: 'load' });
    await page.waitForFunction(() => document.querySelector('.card__link'), null, { timeout: 20000 });
    const flags = await page.$$eval('.card', (els) => ({
      cards: els.length,
      flagged: els.filter((e) => e.querySelector('.card__flag')).length }));
    flags.cards > 0 && flags.flagged === flags.cards
      ? ok('every card in the shop grid is flagged sold out (' + flags.flagged + '/' + flags.cards + ')')
      : bad('shop grid flags ' + flags.flagged + ' of ' + flags.cards);
    await ctx.close();
  }

  console.log('\n' + (fails ? fails + ' FAIL' : '0 FAIL'));
  await browser.close();
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error('HARNESS ERROR', e); process.exit(1); });
