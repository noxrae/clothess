/* The site has to stay usable after something goes in the bag.

   Guards the size sheet's scrim. Closing the sheet only faded it to
   opacity 0, and a transparent element still takes every tap. At
   inset:0 with the page's highest z-index, one trip through the sheet
   left an invisible sheet of glass over the whole site: the bag button,
   the nav, every card, all silently dead until a reload. */
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://127.0.0.1:8173';
let fails = 0;
const ok = m => console.log('ok    ' + m);
const bad = m => { console.log('FAIL  ' + m); fails++; };

const tap = (page, sel) => page.evaluate(async (s) => {
  const el = Array.from(document.querySelectorAll(s))
    .find(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
  if (!el) return 'missing';
  el.scrollIntoView({ block: 'center', behavior: 'instant' });
  await new Promise(r => setTimeout(r, 250));
  const r = el.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
  const top = document.elementFromPoint(x, y) || el;
  const reaches = top === el || el.contains(top) || top.contains(el);
  const mk = (t, bt) => new PointerEvent(t, { pointerId: 9, pointerType: 'touch',
    isPrimary: true, bubbles: true, cancelable: true, clientX: x, clientY: y, buttons: bt });
  top.dispatchEvent(mk('pointerdown', 1));
  await new Promise(r => setTimeout(r, 50));
  top.dispatchEvent(mk('pointerup', 0));
  top.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: x, clientY: y }));
  return reaches ? 'tapped' : 'blocked by .' + ((top.className || top.tagName) + '').trim();
}, sel);

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 },
    isMobile: true, hasTouch: true });
  const page = await ctx.newPage();

  await page.goto(BASE + '/index.html', { waitUntil: 'load' });
  await page.waitForFunction(() => document.querySelector('.rw__add'), null, { timeout: 20000 });
  await page.evaluate(() => { localStorage.removeItem('runway-styling-bag-v3');
    document.querySelector('runway-section').scrollIntoView({ block: 'center', behavior: 'instant' }); });
  await page.waitForTimeout(600);

  await tap(page, '.rw__add');  await page.waitForTimeout(700);
  await tap(page, '.rw-sheet-host .rw__pill:not(.is-unavailable)'); await page.waitForTimeout(350);
  await tap(page, '.rw-sheet-host [data-rw-confirm]'); await page.waitForTimeout(1500);

  const scrim = await page.evaluate(() => {
    const s = document.querySelector('.rw__pick-scrim');
    if (!s) return null;
    const cs = getComputedStyle(s);
    return { pe: cs.pointerEvents, vis: cs.visibility,
      onTop: (document.elementFromPoint(5, 5) || {}).className || '' }; });
  scrim && (scrim.pe === 'none' || scrim.vis === 'hidden')
    ? ok('the closed scrim is out of hit testing')
    : bad('the closed scrim still takes taps: ' + JSON.stringify(scrim));
  scrim && !/pick-scrim/.test(scrim.onTop)
    ? ok('nothing invisible is covering the page')
    : bad('the top-left corner of the page belongs to .' + (scrim && scrim.onTop));

  const r1 = await tap(page, '#open-bag');
  await page.waitForTimeout(600);
  (await page.evaluate(() => !!document.querySelector('#bag-dialog[open]')))
    ? ok('the bag button still opens the bag') : bad('the bag button is dead (' + r1 + ')');
  await page.evaluate(() => document.querySelector('#bag-dialog')?.close());
  await page.waitForTimeout(300);

  const r2 = await tap(page, 'header a[href]');
  r2.startsWith('blocked') ? bad('a header link is blocked (' + r2 + ')')
                           : ok('header links are reachable');

  console.log('\n' + (fails ? fails + ' FAIL' : '0 FAIL'));
  await browser.close();
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('HARNESS ERROR', e); process.exit(1); });
