/* Check the runway's controls all still work after the revert, on both
   the phone-sized classic layout and the desktop ring layout. */
const { chromium } = require('playwright');

async function open(browser, w, h, touch) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h },
    isMobile: touch, hasTouch: touch });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  await page.goto('http://127.0.0.1:8173/index.html', { waitUntil: 'load' });
  await page.waitForFunction(() => {
    const r = document.querySelector('runway-section');
    return r && r.S && r.S.length && r.S[0].w; }, null, { timeout: 20000 });
  await page.evaluate(() => document.querySelector('runway-section')
    .scrollIntoView({ block: 'center', behavior: 'instant' }));
  await page.evaluate(() => { const r = document.querySelector('runway-section');
    r.play(false); r.measure && r.measure(); r.kick(); });
  await page.waitForTimeout(1500);
  return { ctx, page, errs };
}
const idx = p => p.evaluate(() => document.querySelector('runway-section').index);
const tgt = p => p.evaluate(() => Math.round(document.querySelector('runway-section').target));
const n   = p => p.evaluate(() => document.querySelector('runway-section').n);

async function flick(page, times, gap) {
  for (let k = 0; k < times; k++) {
    await page.evaluate(async () => {
      const st = document.querySelector('.rw__stage').getBoundingClientRect();
      const X = st.x + st.width / 2, Y = st.y + st.height / 2;
      const el = document.elementFromPoint(X, Y) || document.querySelector('.rw__stage');
      const mk = (ty, x) => new PointerEvent(ty, { pointerId: 1, pointerType: 'touch',
        isPrimary: true, bubbles: true, cancelable: true, clientX: x, clientY: Y,
        buttons: ty === 'pointerup' ? 0 : 1 });
      el.dispatchEvent(mk('pointerdown', X));
      for (const dx of [-20, -55, -95, -130]) {
        el.dispatchEvent(mk('pointermove', X + dx));
        await new Promise(r => setTimeout(r, 8));
      }
      el.dispatchEvent(mk('pointerup', X - 130));
    });
    await page.waitForTimeout(gap);
  }
}

let pass = 0, fail = 0;
function check(name, ok, detail) {
  (ok ? pass++ : fail++);
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${detail ? '  -- ' + detail : ''}`);
}

(async () => {
  const browser = await chromium.launch();

  // ---------- phone-sized, classic layout ----------
  let { ctx, page, errs } = await open(browser, 390, 844, true);
  const N = await n(page);
  check('classic layout on a phone width',
    await page.evaluate(() => document.querySelector('runway-section').mode()) === 'classic');

  let a = await tgt(page);
  await flick(page, 1, 1500);
  let b = await tgt(page);
  check('one swipe advances exactly one look', b - a === 1, `target ${a} -> ${b}`);

  a = await tgt(page);
  await flick(page, 3, 500);
  await page.waitForTimeout(2500);
  b = await tgt(page);
  check('three unhurried swipes advance three', b - a === 3, `target ${a} -> ${b}`);

  a = await tgt(page);
  await flick(page, 6, 90);
  await page.waitForTimeout(4000);
  b = await tgt(page);
  check('a fast burst advances and does not jam', b - a >= 1, `target ${a} -> ${b}`);

  const settled = await page.evaluate(() => {
    const r = document.querySelector('runway-section');
    return r.S.every(s => Math.abs(s.x - Math.round(s.x)) < 0.02);
  });
  check('stack comes to rest on whole slots after a burst', settled);

  a = await tgt(page);
  await page.evaluate(() => document.querySelector('runway-section')
    .querySelector('[data-rw-next]').click());
  await page.waitForTimeout(1200);
  b = await tgt(page);
  check('the next button works', b - a === 1, `target ${a} -> ${b}`);

  a = await tgt(page);
  await page.evaluate(() => document.querySelector('runway-section')
    .querySelector('[data-rw-prev]').click());
  await page.waitForTimeout(1200);
  b = await tgt(page);
  check('the prev button works', b - a === -1, `target ${a} -> ${b}`);

  check('no console or page errors (phone)', errs.length === 0, errs.slice(0, 2).join(' | '));
  await ctx.close();

  // ---------- desktop, ring layout ----------
  ({ ctx, page, errs } = await open(browser, 1440, 900, false));
  check('ring layout on a desktop width',
    await page.evaluate(() => document.querySelector('runway-section').mode()) === 'ring');
  a = await tgt(page);
  await page.evaluate(() => document.querySelector('.rw__stage')
    .dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })));
  await page.waitForTimeout(1200);
  b = await tgt(page);
  check('arrow key advances on desktop', b - a === 1, `target ${a} -> ${b}`);

  a = await tgt(page);
  await page.evaluate(() => document.querySelector('.rw__stage')
    .dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })));
  await page.waitForTimeout(1200);
  b = await tgt(page);
  check('arrow key goes back on desktop', b - a === -1, `target ${a} -> ${b}`);
  check('no console or page errors (desktop)', errs.length === 0, errs.slice(0, 2).join(' | '));
  await ctx.close();

  console.log(`\n${pass + fail} checks, ${fail} FAIL`);
  await browser.close();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
