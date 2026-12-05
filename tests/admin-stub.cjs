/* A stand-in admin session, for tests that must reach admin screens
   without anybody's real password.

   Nothing here grants access to anything: it puts a made-up token in
   the browser's own storage and answers Supabase's auth and profile
   reads from the test, so the page believes it is signed in. The real
   database never sees any of it, and the token is not valid anywhere.

   Use it to check that admin SCREENS behave -- layout, wiring, what
   renders. It cannot tell you whether the real policies would allow a
   real write; tests/campaign-theme.sql does that job.

   Usage:
     const { signIn, stubRest } = require('./admin-stub.cjs');
     await signIn(page);                 // before the first goto
     await stubRest(page, handlers);     // optional data
*/
const PROJECT = 'muubkbvefrcyromiyrud';
const USER_ID = '00000000-0000-4000-8000-000000000001';
const EMAIL = 'qc@example.invalid';

/* supabase-js reads its session straight out of localStorage, so the
   shape has to be the one it writes -- including an expiry far enough
   away that it does not try to refresh. */
function sessionBlob() {
  const future = Math.floor(Date.now() / 1000) + 60 * 60 * 24;
  return JSON.stringify({
    access_token: 'stub-access-token',
    token_type: 'bearer',
    expires_in: 86400,
    expires_at: future,
    refresh_token: 'stub-refresh-token',
    user: {
      id: USER_ID, aud: 'authenticated', role: 'authenticated',
      email: EMAIL, email_confirmed_at: new Date().toISOString(),
      app_metadata: { provider: 'email' }, user_metadata: {},
      created_at: new Date().toISOString()
    }
  });
}

async function signIn(page, { role = 'admin' } = {}) {
  await page.addInitScript(
    ([key, blob]) => { try { localStorage.setItem(key, blob); } catch (e) {} },
    [`sb-${PROJECT}-auth-token`, sessionBlob()]
  );

  /* Who the server says you are. The page asks this before it trusts
     the stored copy, so it has to agree with it. */
  await page.route('**/auth/v1/user**', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({
      id: USER_ID, aud: 'authenticated', role: 'authenticated', email: EMAIL,
      app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString()
    })
  }));
  await page.route('**/auth/v1/token**', (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: sessionBlob()
  }));

  await page.route('**/rest/v1/profiles**', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({
      id: USER_ID, full_name: 'QC', phone: null, role, marketing_opt_in: false
    })
  }));
}

/* Answer the rest of the REST surface. `handlers` is a list of
   [matcher, body] pairs; the first matcher that likes the URL wins,
   and anything unmatched comes back as an empty list, which is what a
   fresh shop looks like. */
function stubRest(page, handlers = []) {
  return page.route('**/rest/v1/**', (route) => {
    const url = route.request().url();
    if (/\/rest\/v1\/profiles/.test(url)) return route.fallback();
    const hit = handlers.find(([m]) =>
      typeof m === 'function' ? m(url) : url.includes(m));
    const body = hit ? (typeof hit[1] === 'function' ? hit[1](url) : hit[1]) : [];
    return route.fulfill({
      status: 200, contentType: 'application/json',
      headers: { 'content-range': '0-0/0' },
      body: JSON.stringify(body)
    });
  });
}

module.exports = { signIn, stubRest, USER_ID, EMAIL };
