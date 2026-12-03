/* The runway's Add to bag, end to end, the way a thumb does it:
   tap Add to bag -> the size sheet opens -> tap a size -> tap Confirm
   -> the piece is in the bag.

   Guards the bug where confirmAdd() ran parseInt() over a variant UUID.
   On a UUID beginning with a letter that gives NaN, so the handler
   returned and the tap did nothing whatever -- no item, no error, the
   sheet just sat there. Also covers "Add full look", which built its
   item list the same way. */
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://127.0.0.1:8173';

let fails = 0;
const ok = m => console.log('ok    ' + m);
const bad = m => { console.log('FAIL  ' + m); fails++; };

async function tap(page, sel, idx) {
  return page.evaluate(async ([s, i]) => {
    const list = Array.from(document.querySelectorAll(s)).filter(e => {
      const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
    const el = list[i || 0];
    if (!el) return 'missing';
    el.scrollIntoView({ block: 'center', behavior: 'instant' });
    await new Promise(r => setTimeout(r, 250));
    const r = el.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
    const top = document.elementFromPoint(x, y) || el;
    const mk = (t, bt) => new PointerEvent(t, { pointerId: 9, pointerType: 'touch',
      isPrimary: true, bubbles: true, cancelable: true, clientX: x, clientY: y, buttons: bt });
    top.dispatchEvent(mk('pointerdown', 1));
    await new Promise(r => setTimeout(r, 50));
    top.dispatchEvent(mk('pointerup', 0));
    top.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: x, clientY: y }));
    return (top === el || el.contains(top)) ? 'tapped' : 'blocked by ' + ((top.className || top.tagName) + '');
  }, [sel, idx]);
}

const bag = page => page.evaluate(() => {
  try { return JSON.parse(localStorage.getItem('runway-styling-bag-v3') || '[]'); }
  catch (e) { return []; } });

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 },
    isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push(String(e)));

  await page.goto(BASE + '/index.html', { waitUntil: 'load' });
  await page.waitForFunction(() => document.querySelector('.rw__add'), null, { timeout: 20000 });
  await page.evaluate(() => { localStorage.removeItem('runway-styling-bag-v3');
    document.querySelector('runway-section').scrollIntoView({ block: 'center', behavior: 'instant' }); });
  await page.waitForTimeout(600);

  /* ---- single piece ---- */
  await tap(page, '.rw__add', 0);
  await page.waitForTimeout(700);

  const sheet = await page.evaluate(() => {
    const p = document.querySelector('.rw-sheet-host [data-rw-picker]');
    const r = p && p.getBoundingClientRect();
    return { open: !!document.querySelector('.rw-sheet-host.is-open'),
      onScreen: !!(r && r.height > 10 && r.top < innerHeight && r.bottom > 0),
      pills: document.querySelectorAll('.rw-sheet-host .rw__pill').length }; });
  sheet.open && sheet.onScreen && sheet.pills
    ? ok('Add to bag opens a size sheet with ' + sheet.pills + ' sizes')
    : bad('the size sheet did not open properly: ' + JSON.stringify(sheet));

  await tap(page, '.rw-sheet-host .rw__pill:not(.is-unavailable)', 0);
  await page.waitForTimeout(400);

  const chosen = await page.evaluate(() => {
    const c = document.querySelector('.rw-sheet-host input:checked');
    const card = document.querySelector('[data-rw-card][data-rw-selected], [data-rw-card]');
    return { size: c && c.value,
      selected: document.querySelector('.rw-sheet-host [data-rw-picker]')._card?.dataset.selected,
      confirmOff: (document.querySelector('.rw-sheet-host [data-rw-confirm]') || {}).disabled }; });
  chosen.size ? ok('a size can be chosen (' + chosen.size + ')') : bad('no size got selected');
  chosen.confirmOff === false ? ok('Confirm enables') : bad('Confirm stayed disabled');

  /* The id the page is about to hand the bag must be a UUID string.
     This is the assertion the old code failed. */
  /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(chosen.selected || '')
    ? ok('the chosen variant id is a UUID (' + chosen.selected.slice(0, 8) + '...)')
    : bad('the chosen variant id is not a UUID: ' + JSON.stringify(chosen.selected));

  await tap(page, '.rw-sheet-host [data-rw-confirm]', 0);
  await page.waitForTimeout(1200);

  const one = await bag(page);
  one.length === 1 && /^[0-9a-f-]{36}$/i.test(one[0].id)
    ? ok('Confirm puts the piece in the bag')
    : bad('Confirm added nothing — bag is ' + JSON.stringify(one));

  const count = await page.evaluate(() => (document.querySelector('[data-cart-count]') || {}).textContent);
  count === '1' ? ok('the header count reads 1') : bad('the header count reads ' + count);

  /* The cart page has no catalog of its own; it rebuilds each line from
     what the bag remembered. Only the product page used to remember, so a
     piece added from the runway was counted in the header and then shown
     nowhere. */
  await page.goto(BASE + '/cart.html', { waitUntil: 'load' });
  await page.waitForTimeout(1500);
  const cart = await page.evaluate(() => ({
    rows: document.querySelectorAll('.cart__row').length,
    empty: !!document.querySelector('.cart__empty'),
    name: (document.querySelector('.cart__name') || {}).textContent,
    held: JSON.parse(localStorage.getItem('runway-styling-bag-v3') || '[]').length }));
  cart.rows === 1 && !cart.empty
    ? ok('the cart page shows it: ' + cart.name)
    : bad('the cart page shows ' + cart.rows + ' row(s) for ' + cart.held + ' item(s) in the bag');

  await page.goto(BASE + '/index.html', { waitUntil: 'load' });
  await page.waitForFunction(() => document.querySelector('.rw__cta'), null, { timeout: 20000 });

  /* ---- full look ---- */
  await page.evaluate(() => localStorage.removeItem('runway-styling-bag-v3'));
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => document.querySelector('.rw__cta'), null, { timeout: 20000 });
  await page.evaluate(() => document.querySelector('runway-section')
    .scrollIntoView({ block: 'center', behavior: 'instant' }));
  await page.waitForTimeout(600);

  /* choose a size on every card in this look, then add the look */
  for (let i = 0; i < 4; i++) {
    const r = await tap(page, '.rw__add', 0);
    if (r === 'missing') break;
    await page.waitForTimeout(600);
    if (!(await page.$('.rw-sheet-host.is-open'))) break;
    await tap(page, '.rw-sheet-host .rw__pill:not(.is-unavailable)', 0);
    await page.waitForTimeout(300);
    await tap(page, '.rw-sheet-host [data-rw-confirm]', 0);
    await page.waitForTimeout(900);
  }
  const look = await bag(page);
  look.length >= 1 && look.every(e => /^[0-9a-f-]{36}$/i.test(e.id))
    ? ok('a whole look goes in, ' + look.length + ' piece(s), every id a UUID')
    : bad('adding the look left the bag as ' + JSON.stringify(look));

  errs.length ? bad('page errors: ' + errs.join(' | ')) : ok('no page errors');

  console.log('\n' + (fails ? fails + ' FAIL' : '0 FAIL'));
  await browser.close();
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('HARNESS ERROR', e); process.exit(1); });
