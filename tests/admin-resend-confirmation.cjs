/* Sending an order's confirmation again, from the order screen.

   Order email is sent best-effort by design: a mail fault must never
   fail an order that has been paid for or promised to a courier. The
   price of that is that a failure is a line in an Edge Function log
   nobody reads, and the first anybody hears of it is a customer asking
   where their receipt is. That is exactly how this came to be built.

   So these checks are about the two jobs the button has, and they are
   different jobs:

   1. Rescue -- it must actually send the same email, naming the order
      and nothing else, so the customer gets their receipt.

   2. Explain -- when it fails, the person standing there pressing it
      must be told what is wrong in words they can act on. A failure
      that says "could not send" has moved the log into the browser and
      helped nobody. Brevo's 401 and its 400 mean two completely
      different jobs for the admin -- a key to replace, or a sender to
      verify -- and the message has to tell them apart.

   Usage:  node tests/admin-resend-confirmation.cjs
*/
const { chromium } = require('playwright');
const { signIn, stubRest } = require('./admin-stub.cjs');
const BASE = process.env.BASE || 'http://127.0.0.1:8173';

let fails = 0;
const ok = (m) => console.log('ok    ' + m);
const bad = (m) => { console.log('FAIL  ' + m); fails++; };

const now = new Date().toISOString();
const ORDER = {
  id: 'ord-1', order_number: 'SNJ-2026-00099', email: 'buyer@example.com',
  phone: '9000000000', status: 'pending', payment_status: 'pending',
  payment_method: 'cod', created_at: now, placed_at: now,
  subtotal: 4999, discount_total: 0, shipping_total: 0, tax_total: 0,
  cod_fee: 0, grand_total: 4999, currency: 'INR',
  shipping_address: { full_name: 'A Buyer', line1: '1 Road', city: 'Chennai',
                      state: 'TN', postal_code: '600001', country: 'IN' },
  billing_address: null, customer_note: null,
  order_items: [{ id: 'i1', product_title: 'Hoodie', variant_title: 'M',
                  quantity: 1, unit_price: 4999, line_total: 4999, sku: 'H-M' }],
  order_events: [], shipments: [], payments: [], refunds: []
};

/* The card's second <p> is the one the button writes its outcome into. */
const outcome = (page) => page.evaluate(() => {
  const c = [...document.querySelectorAll('.card')]
    .find((x) => /Confirmation email/.test(x.textContent));
  return c ? c.querySelectorAll('p')[1].textContent : '(card missing)';
});

async function press(browser, { status, body }) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  await signIn(page);
  await stubRest(page, [
    ['/orders', (u) => (/id=eq\./.test(u) ? ORDER : [ORDER])],
    ['/settings', []], ['/refunds', []]
  ]);

  const sent = [];
  await page.route('**/functions/v1/send-email', (route) => {
    const r = route.request();
    sent.push({ auth: r.headers()['authorization'] || '', body: r.postDataJSON() });
    return route.fulfill({ status, contentType: 'application/json',
                           body: JSON.stringify(body) });
  });

  await page.goto(BASE + '/admin/order-detail.html?id=ord-1', { waitUntil: 'load' });
  await page.waitForSelector('text=Confirmation email', { timeout: 20000 });
  await page.getByRole('button', { name: /Send the confirmation again/ }).click();
  await page.waitForTimeout(900);
  const text = await outcome(page);
  await page.close();
  return { text, sent, errs };
}

(async () => {
  const browser = await chromium.launch();

  /* ---------- it works ---------- */
  {
    console.log('\nthe mailer accepts it');
    const { text, sent, errs } = await press(browser,
      { status: 200, body: { sent: true, messageId: 'abc' } });

    sent.length === 1
      ? ok('one call went out, not two')
      : bad(sent.length + ' calls went to the mailer');

    const b = sent[0] && sent[0].body;
    b && b.type === 'order_confirmation' && b.order_id === 'ord-1'
      ? ok('it names the order and the template, and nothing else')
      : bad('the request body was ' + JSON.stringify(b));
    b && !b.to && !b.data
      ? ok('it does not assemble the address or the totals itself')
      : bad('it sent fields send-email should be reading from the row');

    /* send-email allows the service key or an admin/staff user token
       and refuses everything else, so sending the publishable key here
       would be refused every time. What matters is that the header
       carries the SESSION's token. */
    const auth = (sent[0] && sent[0].auth) || '';
    /^Bearer\s+\S+/.test(auth) && !/sb_publishable/.test(auth)
      ? ok('it goes out as the signed-in admin, not as the public key')
      : bad('authorization header was ' + JSON.stringify(auth));

    /buyer@example\.com/.test(text) && /spam/i.test(text)
      ? ok('and says where it went, and where to look if it does not arrive')
      : bad('it reported: ' + text);

    errs.length === 0 ? ok('no page errors') : bad('page errors: ' + errs.join(' | '));
  }

  /* ---------- the two Brevo refusals, which mean different work ---------- */
  {
    console.log('\nBrevo rejects the API key (401)');
    const { text } = await press(browser, { status: 502,
      body: { error: 'The email provider rejected the message.', status: 401 } });
    /key/i.test(text) && /BREVO_API_KEY/.test(text)
      ? ok('it names the key as the thing to replace')
      : bad('it reported: ' + text);
    !/sender|verif.*Senders/i.test(text)
      ? ok('and does not send the admin off to check the sender instead')
      : bad('it confused the two: ' + text);
    /v3 API key/.test(text)
      ? ok('and warns that SMTP login details are refused the same way')
      : bad('nothing distinguishes an API key from SMTP details: ' + text);
  }

  /* One 401 covers several completely different jobs, and setting a
     perfectly good key over and over is what happens when the admin
     cannot tell them apart. send-email relays Brevo's own sentence. */
  {
    console.log('\nBrevo says WHY it rejected the key');
    for (const [said, label] of [
      ['Key not found', 'a wrong or mistyped key'],
      ['API Key is not enabled', 'a key that exists but is switched off']
    ]) {
      const { text } = await press(browser, { status: 502, body: {
        error: 'The email provider rejected the message.', status: 401,
        provider_code: 'unauthorized', provider_message: said } });
      text.includes('"' + said + '"')
        ? ok(`${label}: Brevo's own words are quoted back — "${said}"`)
        : bad('the provider message did not reach the admin: ' + text);
    }
  }

  /* The third kind of 401, and the one that cost the most time: the
     key is correct and Brevo is refusing the CALLER. Telling the admin
     to replace a working key here is worse than saying nothing. */
  {
    console.log('\nBrevo refuses the caller\'s IP, not the key');
    const { text } = await press(browser, { status: 502, body: {
      error: 'The email provider rejected the message.', status: 401,
      provider_code: 'unauthorized',
      provider_message: 'We have detected you are using an unrecognised IP address '
        + '2406:da1a:c77:d40a::1. If you performed this action make sure to add the new IP '
        + 'address in this link: https://app.brevo.com/security/authorised_ips' } });

    /key is fine/i.test(text)
      ? ok('it says the key is fine, instead of sending the admin to replace it')
      : bad('it reported: ' + text);
    !/v3 API key|SMTP login/.test(text)
      ? ok('and drops the key advice entirely, which does not apply here')
      : bad('it still tells them to check the key: ' + text);
    /authorised_ips/.test(text)
      ? ok('it names the setting to change')
      : bad('it does not say where to go: ' + text);
    /different machine|changes/i.test(text)
      ? ok('and warns that listing the one address will not hold')
      : bad('nothing warns that whitelisting is temporary: ' + text);
  }

  /* The admin's browser can be newer than the deployed function. A
     missing relay must shorten the message, not break it. */
  {
    console.log('\nthe function has not been redeployed with the relay yet');
    const { text } = await press(browser, { status: 502,
      body: { error: 'The email provider rejected the message.', status: 401 } });
    /Brevo rejected the API key\./.test(text) && !/undefined|null/.test(text)
      ? ok('it still reads as a sentence, with no gap where the quote would be')
      : bad('it reported: ' + text);
  }
  {
    console.log('\nBrevo refuses the sender (400)');
    const { text } = await press(browser, { status: 502,
      body: { error: 'The email provider rejected the message.', status: 400 } });
    /MAIL_FROM/.test(text) && /verif/i.test(text)
      ? ok('it names the sender address as the thing to verify')
      : bad('it reported: ' + text);
    !/BREVO_API_KEY/.test(text)
      ? ok('and does not blame the key')
      : bad('it confused the two: ' + text);
  }

  /* ---------- the mailer was never set up ---------- */
  {
    console.log('\nthe secrets are not set at all');
    const { text } = await press(browser, { status: 500,
      body: { error: 'Email is not configured. Set BREVO_API_KEY and MAIL_FROM.' } });
    /BREVO_API_KEY/.test(text) && /MAIL_FROM/.test(text)
      ? ok('it names both secrets')
      : bad('it reported: ' + text);
  }

  /* ---------- an unknown refusal still has to be useful ---------- */
  {
    console.log('\nsomething else went wrong');
    const { text, errs } = await press(browser, { status: 502,
      body: { error: 'The email provider rejected the message.', status: 503 } });
    /503/.test(text) && /log/i.test(text)
      ? ok('it passes the provider\'s own code through and says where the detail is')
      : bad('it reported: ' + text);
    errs.length === 0
      ? ok('and a refusal never becomes a page error')
      : bad('page errors: ' + errs.join(' | '));
  }

  await browser.close();
  console.log('\n' + (fails ? fails + ' FAIL' : 'all good — 0 FAIL'));
  process.exit(fails ? 1 : 0);
})();
