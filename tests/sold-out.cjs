/* Stock gating on the product page.

   A size with no stock must be unclickable until the admin restocks it,
   and a product with nothing left in any size must say so on the
   photograph and refuse to be bought.

   The shop's real stock is whatever it is, so the Supabase reply is
   intercepted and the stock numbers rewritten in flight. The page runs
   its own unmodified code against it. */
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://127.0.0.1:8173';

/* Which product to run this on.

   It used to be the literal slug 'loki'. That product was renamed, and
   from then on every check in this file was skipped behind a harness
   error -- the stock gating was unguarded for as long as it took
   somebody to notice, which was weeks. A test that names one row of
   live data decays the moment the shop is edited.

   So the product is chosen at run time: whichever active product has
   the most sizes, since this file needs at least two to tell "that
   size is gone" from "the whole piece is gone". Set TEST_SLUG to pin
   it to a particular one. */
async function pickSlug() {
  if (process.env.TEST_SLUG) return process.env.TEST_SLUG;
  const cfg = require('fs').readFileSync(
    require('path').join(__dirname, '..', 'assets', 'js', 'config.js'), 'utf8');
  const url = (cfg.match(/SUPABASE_URL\s*=\s*'([^']+)'/) || [])[1];
  const key = (cfg.match(/SUPABASE_KEY\s*=\s*'([^']+)'/) || [])[1];
  if (!url || !key) throw new Error('could not read Supabase settings from config.js');

  const sel = 'slug,status,product_variants(id,stock_quantity)';
  const res = await fetch(`${url}/rest/v1/products?status=eq.active&select=${
    encodeURIComponent(sel)}&limit=100`, { headers: { apikey: key, Authorization: 'Bearer ' + key } });
  const rows = await res.json();
  if (!Array.isArray(rows)) throw new Error('product list came back as ' + JSON.stringify(rows).slice(0, 200));

  const best = rows
    .map((p) => ({ slug: p.slug, n: (p.product_variants || []).length }))
    .filter((p) => p.n >= 2)
    .sort((a, b) => b.n - a.n)[0];
  if (!best) throw new Error('no active product with two or more sizes to test against');
  return best.slug;
}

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
  const SLUG = await pickSlug();
  console.log('testing stock gating on: ' + SLUG);
  console.log('');
  const browser = await chromium.launch();

  /* ---------- one size out of stock ---------- */
  {
    const page = await open(browser, SLUG, (v, i) => { if (i === 0) v.stock_quantity = 0; });
    const sizes = await page.$$eval('.size', (els) => els.map((e, i) => ({
      i, label: e.textContent, disabled: e.disabled,
      aria: e.getAttribute('aria-disabled'),
      line: getComputedStyle(e).textDecorationLine })));

    /* Which button the zeroed variant turns into is not ours to assume.
       The rewrite above empties the first variant in the PostgREST reply,
       but the buttons are built by sizeModel in option-value order, and
       PostgREST returns rows in no particular order at all -- editing a
       row in the admin moves it physically and reorders the reply. The
       two orders lined up by luck until a stock edit separated them, and
       the test failed on a shop whose gating was working correctly.

       So assert the property instead of the position: exactly one size
       is frozen, and that one -- whichever it turns out to be -- is the
       one that must look gone and refuse to be chosen. */
    const frozen = sizes.filter((s) => s.disabled);
    const out = frozen[0];

    frozen.length === 1
      ? ok('exactly one size is frozen (' + out.label.trim() + ')')
      : bad('expected one frozen size, found ' + frozen.length + ': ' + JSON.stringify(sizes));
    out && /line-through/.test(out.line || '')
      ? ok('and it reads as gone, not merely unchosen')
      : bad('the sold-out size looks the same as an unchosen one: ' + JSON.stringify(out));
    out && sizes.length > frozen.length && sizes.every((s) => s.disabled === (s.i === out.i))
      ? ok('the sizes that do have stock are still choosable')
      : bad('a size with stock was frozen too: ' + JSON.stringify(sizes));

    /* clicking it must do nothing at all */
    if (out) {
      const at = (idx) => page.evaluate(
        (i) => document.querySelectorAll('.size')[i].getAttribute('aria-pressed'), idx);
      await page.evaluate((i) => document.querySelectorAll('.size')[i].click(), out.i);
      await page.waitForTimeout(300);
      (await at(out.i)) === 'false'
        ? ok('clicking it selects nothing')
        : bad('the frozen size got selected');
    }

    await page.click('.pdp__add');
    await page.waitForTimeout(500);
    (await bagOf(page)).length === 0
      ? ok('and nothing reaches the bag from it')
      : bad('a sold-out size was added to the bag');
    await page.context().close();
  }

  /* ---------- every size out of stock ---------- */
  {
    const page = await open(browser, SLUG, (v) => { v.stock_quantity = 0; });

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
