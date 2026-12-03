/* The bag has to survive signing out and back in, and has to be there
   on a second device.

   Before this the bag lived only in localStorage, so it belonged to one
   browser on one phone. The `carts` / `cart_items` tables existed from
   the first schema but nothing ever wrote to them.

   Needs a real account. Credentials come from the environment, never
   the repo:
     CART_TEST_EMAIL=... CART_TEST_PASSWORD=... node tests/cart-follows-account.cjs
   It empties the account's stored bag before and after itself. */
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://127.0.0.1:8173';
const EMAIL = process.env.CART_TEST_EMAIL;
const PASSWORD = process.env.CART_TEST_PASSWORD;

let fails = 0;
const ok = (m) => console.log('ok    ' + m);
const bad = (m) => { console.log('FAIL  ' + m); fails++; };

if (!EMAIL || !PASSWORD) {
  console.log('SKIP  set CART_TEST_EMAIL and CART_TEST_PASSWORD to run this');
  process.exit(0);
}

const KEY = 'runway-styling-bag-v3';

const bagOf = (page) => page.evaluate((k) => {
  try { return JSON.parse(localStorage.getItem(k) || '[]'); }
  catch (e) { return []; }
}, KEY);

const signIn = (page, email, password) => page.evaluate(async ([e, p]) => {
  const { sb } = await import('./assets/js/sb.js');
  const { error } = await sb.auth.signInWithPassword({ email: e, password: p });
  return error ? error.message : 'ok';
}, [email, password]);

const signOut = (page) => page.evaluate(async () => {
  const { sb } = await import('./assets/js/sb.js');
  await sb.auth.signOut();
  return 'ok';
});

const serverBag = (page) => page.evaluate(async () => {
  const { sb } = await import('./assets/js/sb.js');
  const { cart } = await import('./assets/js/db.js');
  const { data } = await sb.auth.getSession();
  if (!data || !data.session) return null;
  try { return await cart.list(data.session.user.id); }
  catch (e) { return { err: e.message || String(e), code: e.code, details: e.details, hint: e.hint }; }
});

const emptyServer = (page) => page.evaluate(async () => {
  const { sb } = await import('./assets/js/sb.js');
  const { cart } = await import('./assets/js/db.js');
  const { data } = await sb.auth.getSession();
  if (!data || !data.session) return 'no session';
  try { await cart.clear(data.session.user.id); return 'ok'; }
  catch (e) { return { err: e.message || String(e), code: e.code, details: e.details, hint: e.hint }; }
});

async function freshPage(browser) {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => bad('page error: ' + e.message));
  return page;
}

(async () => {
  const browser = await chromium.launch();

  /* ---------- device one ---------- */
  const a = await freshPage(browser);
  await a.goto(BASE + '/shop.html', { waitUntil: 'load' });
  await a.waitForFunction(() => document.querySelector('.card__link'), null, { timeout: 20000 });

  const said = await signIn(a, EMAIL, PASSWORD);
  said === 'ok' ? ok('signed in') : bad('could not sign in: ' + said);
  if (said !== 'ok') { await browser.close(); process.exit(1); }

  await emptyServer(a);                       /* start from a known state */

  const href = await a.$eval('.card__link', (el) => el.getAttribute('href'));
  await a.goto(BASE + '/' + href, { waitUntil: 'load' });
  await a.waitForFunction(() => document.querySelector('.pdp__add'), null, { timeout: 20000 });
  await a.evaluate((k) => localStorage.removeItem(k), KEY);

  const sz = await a.$$('.size:not([disabled])');
  if (sz.length) { await sz[0].click(); await a.waitForTimeout(250); }
  await a.click('.pdp__add');
  await a.waitForTimeout(2500);               /* let the debounced push land */

  const local1 = await bagOf(a);
  local1.length === 1 ? ok('the piece is in the browser bag')
                      : bad('local bag: ' + JSON.stringify(local1));

  const remote1 = await serverBag(a);
  (remote1 || []).length === 1 && local1[0] && remote1[0].id === local1[0].id
    ? ok('and it reached the account: ' + remote1[0].id.slice(0, 8) + '...')
    : bad('the account bag holds ' + JSON.stringify(remote1));

  /* ---------- sign out ---------- */
  await signOut(a);
  await a.waitForTimeout(1500);
  const afterOut = await bagOf(a);
  afterOut.length === 0
    ? ok('signing out clears the bag from this browser')
    : bad('the bag is still on the device after signing out: ' + JSON.stringify(afterOut));

  /* ---------- sign back in ---------- */
  await a.reload({ waitUntil: 'load' });
  await a.waitForTimeout(1200);
  await signIn(a, EMAIL, PASSWORD);
  await a.waitForTimeout(3000);
  const afterIn = await bagOf(a);
  afterIn.length === 1 && afterIn[0].id === local1[0].id
    ? ok('signing back in brings it back')
    : bad('after signing back in the bag is ' + JSON.stringify(afterIn));

  /* ---------- a second device ---------- */
  const b = await freshPage(browser);
  await b.goto(BASE + '/cart.html', { waitUntil: 'load' });
  await b.waitForTimeout(1200);
  const cold = await bagOf(b);
  cold.length === 0 ? ok('a fresh browser starts empty')
                    : bad('fresh browser already holds ' + JSON.stringify(cold));

  await signIn(b, EMAIL, PASSWORD);
  await b.reload({ waitUntil: 'load' });
  await b.waitForTimeout(4000);
  const onB = await bagOf(b);
  onB.length === 1 ? ok('the bag is there on the second device too')
                   : bad('the second device shows ' + JSON.stringify(onB));

  const rows = await b.evaluate(() => document.querySelectorAll('.cart__row').length);
  rows === 1 ? ok('and the cart page can actually render it there')
             : bad('the second device lists ' + rows + ' row(s) for ' + onB.length + ' item(s)');

  /* ---------- emptying follows too ---------- */
  await b.evaluate(() => {
    const bag = window.StylingBag;
    bag.entries().forEach((e) => bag.remove(e.id));
  });
  await b.waitForTimeout(2500);
  const remote2 = await serverBag(b);
  (remote2 || []).length === 0
    ? ok('taking it out empties the account bag as well')
    : bad('the account bag still holds ' + JSON.stringify(remote2));

  await emptyServer(b);
  console.log('\n' + (fails ? fails + ' FAIL' : '0 FAIL'));
  await browser.close();
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error('HARNESS ERROR', e); process.exit(1); });
