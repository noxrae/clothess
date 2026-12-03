/* The stage must never be empty. Walk the runway through many positions
   and assert that at every settled stop there is a model at the front
   and something actually visible. This is the regression guard for the
   slot-count bug: 6 bodies in 9 slots left the front unoccupied for a
   third of all positions, and the stage went blank. */
const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 },
    isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await page.goto('http://127.0.0.1:8173/index.html', { waitUntil: 'load' });
  await page.waitForFunction(() => { const r = document.querySelector('runway-section');
    return r && r.S && r.S.length && r.S[0].w; }, null, { timeout: 20000 });
  await page.evaluate(() => document.querySelector('runway-section')
    .scrollIntoView({ block: 'center', behavior: 'instant' }));
  await page.evaluate(() => { const r = document.querySelector('runway-section');
    r.play(false); r.measure && r.measure(); r.kick(); });
  await page.waitForTimeout(1500);

  const info = await page.evaluate(() => {
    const r = document.querySelector('runway-section');
    return { n: r.n, N: r.N, bodies: r.S.length };
  });
  console.log(`looks=${info.n} slots=${info.N} bodies=${info.bodies}`);
  let fail = 0;
  if (info.N !== info.bodies) { console.log('FAIL  slots must equal bodies'); fail++; }
  else console.log('ok    slots equal bodies');

  // Walk well past one full cycle of the slot ring, both directions.
  const stops = info.N * 2 + 3;
  let blanks = [], noFront = [];
  for (let i = 0; i < stops; i++) {
    await page.evaluate(() => document.querySelector('runway-section').next());
    await page.waitForTimeout(700);
    const st = await page.evaluate(() => {
      const r = document.querySelector('runway-section');
      let front = 0, vis = 0, maxOp = 0;
      r.S.forEach((s, a) => {
        const g = r.wrapN(a - Math.round(r.target));
        if (Math.round(g) === 0) front++;
        const op = parseFloat(s.node.style.opacity || '1');
        if (op > 0.15) vis++;
        if (op > maxOp) maxOp = op;
      });
      return { target: Math.round(r.target), front, vis, maxOp: +maxOp.toFixed(2) };
    });
    if (st.front !== 1) noFront.push(`t=${st.target}:${st.front}`);
    if (st.vis === 0 || st.maxOp < 0.5) blanks.push(`t=${st.target} vis=${st.vis} maxOp=${st.maxOp}`);
  }
  if (noFront.length) { console.log(`FAIL  not exactly one model at the front: ${noFront.slice(0,6).join(', ')}`); fail++; }
  else console.log(`ok    exactly one model at the front at all ${stops} stops`);
  if (blanks.length) { console.log(`FAIL  stage went blank: ${blanks.slice(0,6).join(', ')}`); fail++; }
  else console.log(`ok    a model is clearly visible at all ${stops} stops`);

  console.log(`\n${3} checks, ${fail} FAIL`);
  await browser.close();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
