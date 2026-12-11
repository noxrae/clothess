/* ------------------------------------------------------------------
   Checkout — collects details, asks the server to create the order,
   opens Razorpay, then asks the server to verify the payment.

   The browser only ever sends {variant_id, quantity} for the bag and the
   coupon CODE. Every price is recomputed in Postgres; the totals shown
   here are an estimate for the customer's benefit and are never posted.
------------------------------------------------------------------- */
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';
import { sb, currentProfile, currentUser } from './sb.js';
import { settings, coupons, payments, variants } from './db.js';
import { normalisePhone, validPin, capField } from './field-rules.js';
import { reconcile } from './bag-reconcile.js';

const bag = window.StylingBag;
const money = bag && bag.money;
const $ = (s, r = document) => r.querySelector(s);

/* Same INR defaults as cart.js; overwritten by the admin's `shipping` row. */
let shippingCfg = { free_above: 2000, flat_rate: 99 };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/; // mirrors create_pending_order
const FN = `${SUPABASE_URL}/functions/v1`;

const root = $('[data-co]');
const emptyBox = $('[data-co-empty]');
const signInBox = $('[data-co-signin]');
const form = $('[data-co-form]');
const fields = $('[data-co-fields]');
const payBtn = $('[data-pay]');
const msg = $('[data-co-msg]');
const afterBox = $('[data-co-after]');

let busy = false;
let verifying = false;
let pending = null;        // the created order, kept so a retry never makes a second one
let coupon = null;         // { code, discount } once validated
let subtotal = 0;
let cod = { enabled: false, fee: 0, min: 0, max: 0 };
let payMethod = 'online';
/* Bag lines the local catalog cache could not describe, priced from the
   database instead. Keyed by variant id. */
let fetched = {};

/* A running sale, published by sale-sync.js once it has read it. The
   totals here are a quotation either way -- every price is recomputed
   in Postgres when the order is created -- but a summary that quotes
   more than we are about to charge reads as a mistake. If the sale is
   never published, these are simply the usual prices. */
/* The size's own price, which is what the server will charge; the
   product's cheapest size only as a fallback. See bag.js priceOf. */
function priceOfHit(hit) {
  const vp = Number(hit && hit.variant && hit.variant.p);
  return vp > 0 ? vp : Number(hit && hit.item && hit.item.price) || 0;
}

function sale(productId, price) {
  const pct = Number((window.PurestanceSale || {})[productId]) || 0;
  const base = Number(price) || 0;
  if (!(pct > 0) || pct >= 100) return base;
  return Math.round(base * (1 - pct / 100) * 100) / 100;
}
let unpriced = 0;

/* ---------------- small helpers ---------------- */
function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

function say(text, isError = false, node = null) {
  msg.className = 'form__msg co__msg' + (isError ? ' is-error' : '');
  msg.textContent = text;
  if (node) msg.appendChild(node);
}

function setBusy(on, label) {
  busy = on;
  payBtn.disabled = on;
  payBtn.textContent = label || (payMethod === 'cod'
    ? 'Place order · pay on delivery'
    : (pending ? 'Continue to payment' : 'Pay securely'));
}

const same = () => $('[data-same]');

/* ---------------- address blocks ---------------- */
const ADDR = [
  ['line1', 'Address line 1', 'address-line1', true, true],
  ['line2', 'Address line 2 (optional)', 'address-line2', true, false],
  ['city', 'City', 'address-level2', false, true],
  ['state', 'State', 'address-level1', false, true],
  ['postal_code', 'PIN code', 'postal-code', false, true],
  ['country', 'Country', 'country-name', false, true]
];

function buildAddress(host, kind) {
  ADDR.forEach(([name, label, ac, wide, req]) => {
    const wrap = el('label', 'field' + (wide ? ' co__wide' : ''));
    wrap.appendChild(el('span', null, label));
    const input = el('input');
    input.name = `${kind}_${name}`;
    input.autocomplete = (kind === 'bill' ? 'billing ' : 'shipping ') + ac;
    input.required = req;
    if (name === 'postal_code') input.inputMode = 'numeric';
    capField(input, name);
    if (name === 'country') input.value = 'India';
    wrap.appendChild(input);
    host.appendChild(wrap);
  });
}

/* Inline, accessible error text under a field; created on first use. */
function flag(input, text) {
  const label = input.closest('label');
  let err = label.querySelector('.field__err');
  if (!err) {
    err = el('small', 'field__err');
    err.id = `${input.name}-err`;
    err.setAttribute('role', 'status');
    err.setAttribute('aria-live', 'polite');
    label.appendChild(err);
    input.setAttribute('aria-describedby', err.id);
  }
  err.textContent = text || '';
  if (text) input.setAttribute('aria-invalid', 'true');
  else input.removeAttribute('aria-invalid');
}

/* ---------------- validation ---------------- */
function validate() {
  let first = null;
  const check = (input, text) => {
    flag(input, text);
    if (text && !first) first = input;
  };
  const f = (n) => form.elements[n];
  const val = (n) => f(n).value.trim();

  check(f('full_name'), val('full_name').length < 2 ? 'Please enter your full name.' : '');
  check(f('email'), EMAIL_RE.test(val('email')) ? '' : 'Please enter a valid email address.');
  check(f('phone'), normalisePhone(val('phone')) ? '' : 'Please enter a 10-digit mobile number.');

  const kinds = same().checked ? ['ship'] : ['ship', 'bill'];
  kinds.forEach((k) => ADDR.forEach(([name, , , , req]) => {
    const input = f(`${k}_${name}`);
    const v = input.value.trim();
    let text = '';
    if (req && !v) text = 'This field is required.';
    else if (name === 'postal_code' && v && !validPin(v)) text = 'Please enter a valid 6-digit PIN code.';
    check(input, text);
  }));

  if (first) {
    first.focus();
    say('Please correct the highlighted fields.', true);
    return false;
  }
  return true;
}

function readAddress(kind) {
  const a = {};
  ADDR.forEach(([name]) => { a[name] = form.elements[`${kind}_${name}`].value.trim(); });
  a.full_name = form.elements.full_name.value.trim();
  a.phone = normalisePhone(form.elements.phone.value);
  return a;
}

/* ---------------- cash on delivery ----------------
   The limits are checked against the value of the GOODS after discount,
   which is the same figure create_pending_order uses. The server is
   still the authority: this only decides what to offer, so a customer
   is never shown a choice that will be refused a moment later. */
function codAvailable() {
  if (!cod.enabled) return { ok: false, reason: '' };
  /* The limits are about the order's value. With a line we cannot price,
     we do not know it, so the decision is left to the server, which
     always does. */
  if (unpriced) return { ok: true, reason: '' };
  const goods = subtotal - (coupon ? Math.min(coupon.discount, subtotal) : 0);
  if (cod.min > 0 && goods < cod.min) {
    return { ok: false, reason: `Available on orders over ${money.format(cod.min)}.` };
  }
  if (cod.max > 0 && goods > cod.max) {
    return { ok: false, reason: `Not available above ${money.format(cod.max)}. Please pay online.` };
  }
  return { ok: true, reason: '' };
}

/* One radio. Built by hand rather than written as HTML so the labels can
   carry the live fee and limit figures. */
function payOption(value, title, note, disabled) {
  const wrap = el('label', 'co__payopt' + (disabled ? ' is-off' : ''));
  const input = el('input');
  input.type = 'radio';
  input.name = 'payment_method';
  input.value = value;
  input.checked = payMethod === value;
  input.disabled = !!disabled;
  input.addEventListener('change', () => {
    if (!input.checked) return;
    payMethod = value;
    renderSummary();
  });
  const text = el('span', 'co__payopt__text');
  text.appendChild(el('b', null, title));
  if (note) text.appendChild(el('small', null, note));
  wrap.appendChild(input);
  wrap.appendChild(text);
  return wrap;
}

function renderPayChoice() {
  const box = $('[data-pay-choice]');
  const host = $('[data-pay-options]');
  if (!box || !host) return;

  /* Nothing to choose between until the admin turns COD on. */
  if (!cod.enabled) { box.hidden = true; payMethod = 'online'; return; }

  const avail = codAvailable();
  if (!avail.ok && payMethod === 'cod') payMethod = 'online';

  const codNote = avail.ok
    ? (cod.fee > 0
        ? `Pay the courier when it arrives. A handling fee of ${money.format(cod.fee)} is added.`
        : 'Pay the courier in cash when your order arrives.')
    : avail.reason;

  box.hidden = false;
  host.replaceChildren(
    payOption('online', 'Pay now', 'Card, UPI, net banking or wallet, in a secure window.', false),
    payOption('cod', 'Cash on delivery', codNote, !avail.ok)
  );
}

/* ---------------- summary ---------------- */
function shippingFor(sub) {
  return sub >= Number(shippingCfg.free_above) ? 0 : Number(shippingCfg.flat_rate);
}

function renderSummary() {
  const host = $('[data-co-items]');
  host.textContent = '';
  subtotal = 0;

  unpriced = 0;

  bag.entries().forEach((entry) => {
    const hit = bag.lookup(entry.id);
    const alt = fetched[entry.id];
    const row = el('div', 'co__item');
    const info = el('div');

    /* Prefer the cache (it knows the option's name, e.g. "Size"), then
       the copy fetched from the database, and only then give up. */
    const line = hit
      ? { price: sale(hit.item.id, priceOfHit(hit)), name: hit.item.name,
          image: hit.item.image,
          label: `${hit.item.optionName} ${hit.variant.o[0]}` }
      : alt
        ? { price: sale(alt.productId, alt.price), name: alt.name, image: alt.image,
            label: alt.size ? `Size ${alt.size}` : '' }
        : null;

    if (line) {
      subtotal += line.price * entry.quantity;
      if (line.image) {
        const img = el('img');
        img.src = line.image; img.alt = ''; img.loading = 'lazy'; img.width = 56; img.height = 72;
        row.appendChild(img);
      } else {
        row.appendChild(el('span'));
      }
      info.appendChild(el('b', null, line.name));
      info.appendChild(el('small', null,
        [line.label, `Qty ${entry.quantity}`].filter(Boolean).join(' · ')));
      row.appendChild(info);
      row.appendChild(el('span', null, money.format(line.price * entry.quantity)));
    } else {
      /* Still sent to the server, which is the authority on whether it
         exists — but the figures below can no longer be an estimate of
         the whole bag, and must not pretend to be. */
      unpriced += 1;
      row.appendChild(el('span'));
      info.appendChild(el('b', null, 'Piece from your bag'));
      info.appendChild(el('small', null, `Qty ${entry.quantity}`));
      row.appendChild(info);
      row.appendChild(el('span', null, '—'));
    }
    host.appendChild(row);
  });

  const discount = coupon ? Math.min(coupon.discount, subtotal) : 0;
  const ship = shippingFor(subtotal);
  $('[data-co-subtotal]').textContent = money.format(subtotal);
  $('[data-co-shipping]').textContent = ship === 0 ? 'Complimentary' : money.format(ship);
  const showDisc = discount > 0;
  ['[data-co-discount-label]', '[data-co-discount]'].forEach((s) => { $(s).hidden = !showDisc; });
  $('[data-co-discount]').textContent = showDisc ? '− ' + money.format(discount) : '';

  const codFee = payMethod === 'cod' ? cod.fee : 0;
  const showFee = codFee > 0;
  ['[data-co-codfee-label]', '[data-co-codfee]'].forEach((sel) => { $(sel).hidden = !showFee; });
  $('[data-co-codfee]').textContent = showFee ? money.format(codFee) : '';

  $('[data-co-total]').textContent = unpriced
    ? '—'
    : money.format(subtotal - discount + ship + codFee);

  const noteEl = $('[data-co-estimate-note]');
  if (noteEl) {
    noteEl.hidden = !unpriced;
    noteEl.textContent = unpriced
      ? 'One or more pieces could not be priced in your browser. Your exact total is calculated and shown securely before you pay.'
      : '';
  }

  /* A COD customer is not about to be sent to a payment window, so the
     button must not promise one. */
  if (!busy) {
    payBtn.textContent = payMethod === 'cod'
      ? 'Place order · pay on delivery'
      : (pending ? 'Continue to payment' : 'Pay securely');
  }
}

/* ---------------- coupon ---------------- */
const couponInput = () => $('[data-coupon]');
const couponMsg = () => $('[data-coupon-msg]');

async function applyCoupon() {
  const code = couponInput().value.trim();
  if (!code) { coupon = null; couponMsg().textContent = ''; renderSummary(); return; }
  couponMsg().textContent = 'Checking code…';
  try {
    const r = await coupons.validate(code, subtotal);
    if (r && r.valid) {
      coupon = { code, discount: Number(r.discount) || 0 };
      couponMsg().textContent = r.coupon_type === 'free_shipping'
        ? `Code ${code.toUpperCase()} accepted. Shipping is confirmed when you pay.`
        : `Code ${code.toUpperCase()} accepted. Estimated saving ${money.format(coupon.discount)}.`;
    } else {
      coupon = null;
      couponMsg().textContent = (r && r.reason) || 'That code could not be applied.';
    }
  } catch {
    coupon = null;
    couponMsg().textContent = 'We could not check that code just now. Please try again.';
  }
  renderPayChoice();
  renderSummary();
}

/* ---------------- network ---------------- */
async function authToken() {
  try {
    const { data } = await sb.auth.getSession();
    return (data && data.session && data.session.access_token) || SUPABASE_KEY;
  } catch { return SUPABASE_KEY; }
}

async function post(path, body) {
  const token = await authToken();
  let res;
  try {
    res = await fetch(`${FN}/${path}`, {
      method: 'POST',
      headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
  } catch {
    const e = new Error('network'); e.network = true; throw e;
  }
  let data = null;
  try { data = await res.json(); } catch { /* non-JSON error page */ }
  if (!res.ok) {
    const e = new Error((data && data.error) || 'failed');
    e.status = res.status; e.data = data;
    throw e;
  }
  return data;
}

function createError(err) {
  if (err.network) return 'We could not reach the server. Please check your connection and try again.';
  if (err.status === 503) {
    return cod.enabled
      ? "Paying online isn't switched on yet. Choose Cash on delivery to place your order now."
      : "Online payment isn't switched on yet. Your bag is saved; please check back soon.";
  }
  if (err.status === 401) {
    return 'Your sign-in has expired. Please sign in again — your bag is saved.';
  }
  if (err.status === 400 || err.status === 409) {
    // Messages in this class are written for shoppers ("Only 1 left of one of your pieces.").
    const sold = /left|no longer|sold out|unavailable|on sale/i.test(err.message);
    return sold ? `${err.message} Please review your bag and try again.` : err.message;
  }
  if (err.status === 502) return err.message; // already says nothing was charged

  if (err.status === 404) {
    return 'Checkout is temporarily unavailable. Nothing has been charged and your bag is '
         + 'saved — please try again in a few minutes, or contact us and we will place the '
         + 'order for you.';
  }
  if (err.status === 429) {
    return 'That was a lot of attempts in a row, so we have paused briefly. Wait a minute and '
         + 'try once more — nothing has been charged and your bag is saved.';
  }

  /* 500 and anything unrecognised. This is our fault, not the shopper's,
     and the old wording ("Something went wrong... please try again") sent
     people round the same loop re-checking details that were never the
     problem. Say whose fault it is, say what is safe, and give a way out
     that does not depend on the thing that just broke. */
  return 'We could not place your order — the problem is on our side, not with your details '
       + 'or your payment. Nothing has been charged and your bag is saved. Please try again in '
       + 'a moment; if it happens again, contact us and we will place the order for you.';
}

/* ---------------- Razorpay ---------------- */
let rzpScript = null;
/* Loaded only when the customer actually pays: it is a third-party script and
   there is no reason to ship it to people who are only browsing. */
function loadRazorpay() {
  if (window.Razorpay) return Promise.resolve();
  if (!rzpScript) {
    rzpScript = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://checkout.razorpay.com/v1/checkout.js';
      s.onload = () => (window.Razorpay ? resolve() : reject(new Error('missing')));
      s.onerror = () => { rzpScript = null; s.remove(); reject(new Error('load')); };
      document.head.appendChild(s);
    });
  }
  return rzpScript;
}

async function openWidget(order) {
  setBusy(true, 'Opening secure payment…');
  say('');
  try { await loadRazorpay(); } catch {
    setBusy(false);
    say("We couldn't load the secure payment window. Please check your connection and press the button to try again. Nothing has been charged.", true);
    return;
  }

  const rzp = new window.Razorpay({
    key: order.key_id,
    amount: order.amount,
    currency: order.currency,
    order_id: order.razorpay_order_id,
    name: 'Purestance',
    description: `Order ${order.order_number}`,
    prefill: { name: form.elements.full_name.value.trim(), email: order.email, contact: order.phone },
    theme: { color: '#151413' },
    handler: (resp) => verify(order, resp),
    modal: {
      /* The order row exists and is pending. Keep it, and let the button reopen
         the widget so the customer neither re-enters anything nor creates a
         duplicate order. */
      ondismiss: () => {
        if (verifying) return;
        setBusy(false);
        const change = el('button', 'btn', 'Change my details');
        change.type = 'button';
        change.addEventListener('click', () => {
          pending = null; fields.disabled = false; setBusy(false); say('');
        });
        say(`The payment window was closed, so nothing has been charged. Your order ${order.order_number} is saved. Press “Continue to payment” when you are ready.`, false, change);
      }
    }
  });
  rzp.open(); // button stays disabled (busy) while the widget is up
}

/* ---------------- verify (the dangerous part) ---------------- */
async function verify(order, resp) {
  verifying = true;
  setBusy(true, 'Confirming payment…');
  say('Payment received. Confirming your order. Please do not close this page or pay again.');
  const body = {
    order_id: order.order_id,
    razorpay_order_id: resp.razorpay_order_id,
    razorpay_payment_id: resp.razorpay_payment_id,
    razorpay_signature: resp.razorpay_signature
  };
  try {
    await post('verify-payment', body);
  } catch (err) {
    /* The default reading is that the money HAS been taken and only the
       confirmation is in doubt: network drops, 5xx, a gateway we could
       not re-read. Suggesting failure there makes the customer pay
       twice, so it must not be the guess.

       The exception is the gateway telling us plainly that the payment
       failed, which the server marks `not_paid`. That used to be
       impossible to distinguish -- the old reasoning was that the
       widget's success handler only fires once the bank has the money,
       and that turns out not to be true of an authorised-but-uncaptured
       payment. Telling that shopper "your payment went through" would
       be a plain lie. */
    if (err.data && err.data.not_paid) {
      verifying = false;
      /* The server has just marked this order failed, so it must not be
         reopened -- `pending` is what the button would otherwise reuse,
         and paying into a cancelled order confirms nothing. Dropping it
         sends the next press back through create-order for a fresh one,
         and re-prices the bag on the way, which is right if the delay
         changed what is in stock. */
      pending = null;
      fields.disabled = false;
      setBusy(false);
      say(`${err.message} Please check your details and press “Pay securely” to try again.`, true);
      return;
    }
    postPaymentFailure(order, body, err);
    return;
  }
  finish(order);
}

function emptyBag() {
  // Money has moved; leaving the bag full invites a second purchase.
  bag.entries().forEach((e) => bag.remove(e.id));
}

function finish(order) {
  emptyBag();
  const u = new URL('order-confirmation.html', location.href);
  u.searchParams.set('order', order.order_id);
  u.searchParams.set('email', order.email);
  location.href = u.href;
}

function postPaymentFailure(order, body, err) {
  emptyBag();
  root.hidden = true;
  afterBox.hidden = false;
  afterBox.textContent = '';

  const refund = err.status === 409 && err.data && err.data.refund_required;
  afterBox.appendChild(el('h2', null, refund ? 'A piece sold out as you paid' : 'Your payment went through'));
  if (refund) {
    afterBox.appendChild(el('p', null, err.message));
  } else {
    afterBox.appendChild(el('p', null,
      'Your payment was taken successfully. We are still confirming your order, which can take a few minutes.'));
    afterBox.appendChild(el('p', null,
      'Please do not pay again. If you do not receive an email shortly, contact us with your order number.'));
  }
  const num = el('p');
  num.appendChild(document.createTextNode('Order number: '));
  num.appendChild(el('strong', null, order.order_number));
  afterBox.appendChild(num);

  if (!refund) {
    const retry = el('button', 'btn btn--solid', 'Check my order again');
    retry.type = 'button';
    const note = el('p', 'form__msg');
    note.setAttribute('role', 'status');
    retry.addEventListener('click', async () => {
      retry.disabled = true; note.textContent = 'Checking…';
      try { await post('verify-payment', body); finish(order); }
      catch {
        retry.disabled = false;
        note.textContent = 'Still confirming. Your payment is safe; please try again in a minute.';
      }
    });
    afterBox.appendChild(retry);
    afterBox.appendChild(note);
  }
  const more = el('a', 'btn', 'Continue shopping');
  more.href = 'shop.html';
  afterBox.appendChild(more);
  afterBox.focus();
}

/* ---------------- submit ---------------- */
async function onSubmit(e) {
  e.preventDefault();
  if (busy) return; // a double-click must not create two orders

  if (pending) { openWidget(pending); return; }
  if (!validate()) return;

  const typed = couponInput().value.trim();
  if (typed && !(coupon && coupon.code === typed)) {
    say('Please apply your coupon code, or clear the field, before paying.', true);
    couponInput().focus();
    return;
  }

  setBusy(true, 'Preparing your order…');
  say('');

  const ship = readAddress('ship');
  const email = form.elements.email.value.trim();
  const body = {
    items: bag.entries().map((x) => ({ variant_id: x.id, quantity: x.quantity })),
    email,
    phone: ship.phone,
    shipping_address: ship,
    billing_address: same().checked ? ship : readAddress('bill'),
    coupon_code: coupon ? coupon.code : null,
    customer_note: form.elements.customer_note.value.trim() || null,
    payment_method: payMethod
  };

  let order;
  try {
    order = await post('create-order', body);
  } catch (err) {
    setBusy(false);
    /* "Contact us" is only honest advice if it is one tap away. A shopper
       who has just been told to get in touch should not have to go hunting
       through the footer for how. */
    const ours = !err.network && (!err.status || err.status >= 500 || err.status === 404
                                  || err.status === 429);
    let help = null;
    if (ours) {
      help = document.createElement('a');
      help.href = 'account.html#contact';
      help.className = 'co__help';
      help.textContent = 'Contact us';
    }
    /* "One of the pieces in your bag is no longer available" was a dead
       end. The offending line was one the cart could not draw and so
       did not show, which left the shopper staring at a bag that looked
       fine and an order that would not go through, with nothing to act
       on. Ask the shop what is still real, take out what is not, and
       say so -- then the next press works. */
    if (err.status === 400 && /no longer|unavailable|on sale/i.test(err.message)) {
      const { checked, removed } = await reconcile();
      if (checked && removed) {
        renderSummary();
        say(removed === 1
          ? 'A piece in your bag is no longer sold, so we have taken it out. '
            + 'Your total has been updated — press “Continue to payment” to carry on.'
          : `${removed} pieces in your bag are no longer sold, so we have taken them out. `
            + 'Your total has been updated — press “Continue to payment” to carry on.',
        true);
        return;
      }
    }
    say(createError(err), true, help);
    return;
  }

  /* A cash order is already placed and confirmed by the server. There is
     no gateway, no widget and nothing to verify — go straight to the
     confirmation page. */
  if (order.payment_method === 'cod' || order.placed) {
    finish({ ...order, email });
    return;
  }

  pending = { ...order, email, phone: ship.phone };
  fields.disabled = true; // the order now holds these details; editing would silently diverge
  openWidget(pending);
}

/* ---------------- boot ---------------- */
async function boot() {
  if (!bag || !bag.entries().length) { emptyBox.hidden = false; return; }

  /* Checkout requires an account. This is the friendly half of the rule:
     the enforcing half is the server, which attaches the order to the
     signed-in user and is the only thing that can create one at all. */
  let user = null;
  try { user = await currentUser(); } catch { user = null; }
  if (!user) {
    signInBox.hidden = false;
    document.title = 'Sign in to check out';
    return;
  }

  root.hidden = false;

  buildAddress($('[data-addr="ship"]'), 'ship');
  buildAddress($('[data-addr="bill"]'), 'bill');
  same().addEventListener('change', () => { $('[data-bill]').hidden = same().checked; });

  couponInput().addEventListener('input', () => {
    if (coupon && coupon.code !== couponInput().value.trim()) {
      coupon = null; couponMsg().textContent = ''; renderSummary();
    }
  });
  $('[data-coupon-apply]').addEventListener('click', applyCoupon);
  couponInput().addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); applyCoupon(); }
  });
  form.addEventListener('submit', onSubmit);

  renderSummary();

  /* sale-sync.js may land after this first draw; re-price when it does. */
  window.addEventListener('purestance:sale', renderSummary);

  /* Anything the cache could not describe is looked up once, here. A
     failure is not fatal: the line simply stays unpriced and the note
     under the total explains why. */
  const missing = bag.entries().filter((e) => !bag.lookup(e.id)).map((e) => e.id);
  if (missing.length) {
    try {
      fetched = await variants.byIds(missing);
      renderSummary();
    } catch { /* leave them unpriced */ }
  }

  try {
    const cfg = await settings.get('shipping');
    if (cfg) { shippingCfg = { ...shippingCfg, ...cfg }; renderSummary(); }
  } catch { /* unreadable settings: the INR defaults stand */ }

  /* payments.codTerms() never throws; it reports "no COD" if it cannot
     read the setting, so a fault here can only remove a choice, never
     offer one the server would refuse. */
  cod = await payments.codTerms();
  renderPayChoice();
  renderSummary();

  try {
    const p = await currentProfile();
    if (p) {
      const set = (n, v) => { if (v && !form.elements[n].value) form.elements[n].value = v; };
      set('email', p.email); set('phone', p.phone); set('full_name', p.full_name);
    }
  } catch { /* guest checkout */ }
}

boot();
