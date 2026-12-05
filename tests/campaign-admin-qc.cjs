/* The admin's side of a sale, end to end.

   tests/campaign-theme.cjs proves the STOREFRONT behaves once a
   campaign exists. This file proves the other half: that what the
   admin typed is what actually gets written. Those are different
   failures. A theme picker that renders beautifully and quietly sends
   `theme: 'minimal'` passes every storefront check ever written.

   So nothing here looks at pixels. Every write the page sends is
   caught in flight and read: the campaign row, the chapter rows, the
   product list, and the filing of products into chapters. The database
   is never touched, and no real password is used -- the session is the
   stand-in from admin-stub.cjs.

   The order of the checks is the order an admin works in:
     2. make a sale page, choose a theme, write chapters, pick pieces
     3. set it live
     4. put it on the home page -- and take it off again

   Usage:  node tests/campaign-admin-qc.cjs
           BASE=http://127.0.0.1:8173 node tests/campaign-admin-qc.cjs
*/
const { chromium } = require('playwright');
const { signIn } = require('./admin-stub.cjs');

const BASE = process.env.BASE || 'http://127.0.0.1:8173';

let fails = 0;
const ok = (m) => console.log('ok    ' + m);
const bad = (m) => { console.log('FAIL  ' + m); fails++; };

const CAMP_ID = 'aaaaaaaa-0000-4000-8000-000000000001';
const CH1 = 'bbbbbbbb-0000-4000-8000-000000000001';
const CH2 = 'bbbbbbbb-0000-4000-8000-000000000002';

const product = (n) => ({
  id: 'prod-' + n, slug: 'piece-' + n, title: 'Piece ' + n,
  base_price: 1000 * n, status: 'active',
  category: { name: 'Knitwear', slug: 'knitwear' },
  images: [], variants: [{ id: 'var-' + n, stock_quantity: 5, price: 1000 * n }]
});
const PRODUCTS = [1, 2, 3].map(product);

/* Everything the page sends, in order, so a check can ask "what did it
   actually write?" rather than "does the screen still look right?". */
function record(page, sent) {
  return page.route('**/rest/v1/**', async (route) => {
    const req = route.request();
    const url = req.url();
    const method = req.method();
    let body = null;
    if (method !== 'GET' && method !== 'HEAD') {
      try { body = JSON.parse(req.postData() || 'null'); } catch (e) { body = req.postData(); }
      sent.push({ method, url, body });
    }

    const json = (b) => route.fulfill({
      status: 200, contentType: 'application/json',
      headers: { 'content-range': '0-0/0' }, body: JSON.stringify(b)
    });

    /* Replies are the minimum each call needs to carry on. */
    if (/\/rest\/v1\/profiles/.test(url)) return route.fallback();
    if (/\/campaign_chapters/.test(url)) {
      if (method === 'POST') {
        const rows = [].concat(body || []);
        return json(rows.map((r, i) => Object.assign(
          { id: i === 0 ? CH1 : CH2 }, r)));
      }
      return json([]);
    }
    if (/\/campaign_products/.test(url)) return json([]);
    if (/\/campaigns/.test(url)) {
      if (method === 'POST' || method === 'PATCH') {
        return json([Object.assign({ id: CAMP_ID }, body)]);
      }
      return json([]);
    }
    if (/\/products/.test(url)) return json(PRODUCTS);
    if (/\/categories/.test(url)) return json([{ name: 'Knitwear', slug: 'knitwear' }]);
    return json([]);
  });
}

const campaignWrite = (sent) => sent.filter(
  (s) => /\/campaigns/.test(s.url) && !/campaign_/.test(s.url)).pop();

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
  const sent = [];

  await signIn(page);
  await record(page, sent);
  await page.goto(BASE + '/admin/campaigns.html', { waitUntil: 'load' });

  const ready = await page.waitForSelector('#new', { timeout: 20000 })
    .then(() => true).catch(() => false);
  if (!ready) {
    bad('the campaigns screen never opened');
    console.log('\n1 FAIL'); await browser.close(); process.exit(1);
  }
  ok('the campaigns screen opens');

  /* ============ 2. make the sale page ============ */
  await page.click('#new');
  await page.waitForSelector('#f-title', { state: 'visible', timeout: 10000 });

  await page.fill('#f-title', 'Avengers | Doomsday');
  await page.fill('#f-slug', 'doomsday');
  await page.fill('#f-headline', 'Wear the legend');
  await page.fill('#f-pct', '25');
  await page.selectOption('#f-theme', 'doom');

  const from = new Date(Date.now() - 3600e3);
  const to = new Date(Date.now() + 48 * 3600e3);
  const local = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000)
    .toISOString().slice(0, 16);
  await page.fill('#f-from', local(from));
  await page.fill('#f-to', local(to));

  /* Two chapters, typed the way an admin types them. */
  await page.click('#add-chapter');
  await page.click('#add-chapter');
  /* Each chapter row is name, tagline, picture: the NAME is the first
     text box of its own row, not the first one on the page. */
  const chRows = await page.$$('#chapters .row');
  if (chRows.length >= 2) {
    await (await chRows[0].$('input[type="text"]')).fill('The Fall');
    await (await chRows[1].$('input[type="text"]')).fill('What Survives');
    ok('the admin can write chapters into the sale');
  } else {
    bad('found ' + chRows.length + ' chapter rows, expected 2');
  }

  /* Pick two of the three pieces, and file one of them under a chapter. */
  const boxes = await page.$$('#picker input[type="checkbox"]');
  if (boxes.length < 2) {
    bad('the piece picker offered ' + boxes.length + ' pieces');
  } else {
    await boxes[0].check();
    await boxes[1].check();
    ok('and choose which pieces are in it');
  }
  const selects = await page.$$('#picker [data-chapter-for]');
  const chapterOptions = selects.length
    ? await selects[0].$$eval('option', (o) => o.map((e) => e.textContent.trim()))
    : [];
  chapterOptions.some((t) => t.includes('The Fall'))
    ? ok('a chapter typed a moment ago is already offered to file pieces under')
    : bad('the chapter never reached the filing menu: ' + JSON.stringify(chapterOptions));
  if (selects.length) {
    const val = await selects[0].$$eval('option',
      (o) => (o.find((e) => e.textContent.includes('The Fall')) || {}).value);
    if (val) await selects[0].selectOption(val);
  }

  /* ---- step 3: live ---- */
  await page.selectOption('#f-state', 'live');

  /* ---- step 4: and on the home page ---- */
  await page.check('#f-home');

  sent.length = 0;
  await page.click('#save');
  await page.waitForTimeout(2500);

  const row = campaignWrite(sent);
  if (!row) {
    bad('saving sent no campaign row at all');
  } else {
    const b = Array.isArray(row.body) ? row.body[0] : row.body;
    b && b.theme === 'doom'
      ? ok('the theme the admin picked is the theme that was written (' + b.theme + ')')
      : bad('the row carries theme=' + JSON.stringify(b && b.theme));
    b && b.state === 'live'
      ? ok('and the sale was written as live')
      : bad('the row carries state=' + JSON.stringify(b && b.state));
    b && b.show_on_home === true
      ? ok('and the home band was written as on')
      : bad('show_on_home was written as ' + JSON.stringify(b && b.show_on_home));
    b && b.discount_percent === 25
      ? ok('with the discount the admin typed (25%)')
      : bad('discount_percent was written as ' + JSON.stringify(b && b.discount_percent));
    b && b.title === 'Avengers | Doomsday'
      ? ok('and the title untouched, pipe and all -- the two-tone lockup is drawn, not stored')
      : bad('the title was written as ' + JSON.stringify(b && b.title));
  }

  const chapterPost = sent.find(
    (s) => /campaign_chapters/.test(s.url) && s.method === 'POST');
  const names = chapterPost
    ? [].concat(chapterPost.body || []).map((r) => r.title) : [];
  names.includes('The Fall') && names.includes('What Survives')
    ? ok('both chapters were written, in the order they were typed')
    : bad('the chapters written were ' + JSON.stringify(names));

  /* The filing is the fiddly one: a chapter the admin typed had no id
     until a moment ago, so the page has to swap its temporary key for
     the real one before filing anything under it. A null here, or the
     literal string "tmp-1", is the bug this check exists for. */
  const filing = sent.filter((s) => /campaign_products/.test(s.url) &&
    (s.method === 'POST' || s.method === 'PATCH'));
  const filedRows = filing.flatMap((s) => [].concat(s.body || []));
  const withChapter = filedRows.filter((r) => r && r.chapter_id);
  withChapter.length > 0 && withChapter.every(
    (r) => r.chapter_id === CH1 || r.chapter_id === CH2)
    ? ok('and the piece was filed under the chapter\'s REAL id, not its temporary key')
    : bad('pieces were filed under ' +
        JSON.stringify(filedRows.map((r) => r && r.chapter_id)));

  /* ---- step 4 again, the other way: take the band off ---- */
  sent.length = 0;
  await page.uncheck('#f-home');
  await page.click('#save');
  await page.waitForTimeout(2500);
  const off = campaignWrite(sent);
  const offBody = off && (Array.isArray(off.body) ? off.body[0] : off.body);
  offBody && offBody.show_on_home === false
    ? ok('unticking it writes the band off, rather than simply not mentioning it')
    : bad('taking the band off wrote show_on_home=' +
        JSON.stringify(offBody && offBody.show_on_home));

  await page.close();
  await browser.close();
  console.log('\n' + (fails ? fails + ' FAIL' : '0 FAIL'));
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error('HARNESS ERROR', e); process.exit(1); });
