/* ------------------------------------------------------------------
   Checkout — collects details, asks the server to create the order,
   opens Razorpay, then asks the server to verify the payment.

   The browser only ever sends {variant_id, quantity} for the bag and the
   coupon CODE. Every price is recomputed in Postgres; the totals shown
   here are an estimate for the customer's benefit and are never posted.
------------------------------------------------------------------- */
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';
import { sb, currentProfile } from './sb.js';
import { settings, coupons } from './db.js';

const bag = window.StylingBag;
const money = bag && bag.money;
const $ = (s, r = document) => r.querySelector(s);

/* Same INR defaults as cart.js; overwritten by the admin's `shipping` row. */
let shippingCfg = { free_above: 2000, flat_rate: 99 };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/; // mirrors create_pending_order
const FN = `${SUPABASE_URL}/functions/v1`;

const root = $('[data-co]');
const emptyBox = $('[data-co-empty]');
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
  payBtn.textContent = label || (pending ? 'Continue to payment' : 'Pay securely');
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
function normalisePhone(raw) {
  let d = String(raw || '').replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? d : null;
}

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
    else if (name === 'postal_code' && v && !/^\d{6}$/.test(v)) text = 'Please enter a 6-digit PIN code.';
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

/* ---------------- summary ---------------- */
function shippingFor(sub) {
  return sub >= Number(shippingCfg.free_above) ? 0 : Number(shippingCfg.flat_rate);
}

function renderSummary() {
  const host = $('[data-co-items]');
  host.textContent = '';
  subtotal = 0;

  bag.entries().forEach((entry) => {
    const hit = bag.lookup(entry.id);
    const row = el('div', 'co__item');
    const info = el('div');
    if (hit) {
      const { item, variant } = hit;
      subtotal += item.price * entry.quantity;
      const img = el('img');
      img.src = item.image; img.alt = ''; img.loading = 'lazy'; img.width = 56; img.height = 72;
      row.appendChild(img);
      info.appendChild(el('b', null, item.name));
      info.appendChild(el('small', null, `${item.optionName} ${variant.o[0]} · Qty ${entry.quantity}`));
      row.appendChild(info);
      row.appendChild(el('span', null, money.format(item.price * entry.quantity)));
    } else {
      /* Still sent to the server, which is the authority on whether it exists. */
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
  $('[data-co-total]').textContent = money.format(subtotal - discount + ship);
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
  if (err.status === 503) return "Online payment isn't switched on yet. Your bag is saved; please check back soon.";
  if (err.status === 400 || err.status === 409) {
    // Messages in this class are written for shoppers ("Only 1 left of one of your pieces.").
    const sold = /left|no longer|sold out|unavailable|on sale/i.test(err.message);
    return sold ? `${err.message} Please review your bag and try again.` : err.message;
  }
  if (err.status === 502) return err.message; // already says nothing was charged
  return 'Something went wrong starting your order. Nothing has been charged. Please try again.';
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
    name: 'SANJU',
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
    /* The widget's success handler only fires once the bank has taken the
       money, so ANY failure here is a confirmation problem, not a payment
       problem. We must never suggest the payment failed or the customer will
       pay twice. This covers network drops, 5xx and signature rejections. */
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
    customer_note: form.elements.customer_note.value.trim() || null
  };

  let order;
  try {
    order = await post('create-order', body);
  } catch (err) {
    setBusy(false);
    say(createError(err), true);
    return;
  }

  pending = { ...order, email, phone: ship.phone };
  fields.disabled = true; // the order now holds these details; editing would silently diverge
  openWidget(pending);
}

/* ---------------- boot ---------------- */
async function boot() {
  if (!bag || !bag.entries().length) { emptyBox.hidden = false; return; }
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

  try {
    const cfg = await settings.get('shipping');
    if (cfg) { shippingCfg = { ...shippingCfg, ...cfg }; renderSummary(); }
  } catch { /* unreadable settings: the INR defaults stand */ }

  try {
    const p = await currentProfile();
    if (p) {
      const set = (n, v) => { if (v && !form.elements[n].value) form.elements[n].value = v; };
      set('email', p.email); set('phone', p.phone); set('full_name', p.full_name);
    }
  } catch { /* guest checkout */ }
}

boot();
