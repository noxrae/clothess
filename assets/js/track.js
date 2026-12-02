/* ------------------------------------------------------------------
   Guest order tracking: track.html

   Most first purchases are made without an account, so most people
   asking "where is my order?" have nothing to sign into. The order
   number plus the email it was placed with is the proof, and the
   database checks that pair inside track_order() — this file never
   decides who may see what.

   A wrong number, a wrong email and an order that does not exist all
   come back as null and are shown the same way, so this page cannot be
   used to find out which addresses have shopped here.
------------------------------------------------------------------- */
import { sb } from './sb.js';
import { returns } from './db.js';
import { money } from './config.js';
import { safeSrc } from './storefront.js';
import { h } from './dom.js';

const form = document.querySelector('[data-track-form]');
const msg = document.querySelector('[data-track-msg]');
const out = document.querySelector('[data-track-result]');
const goBtn = document.querySelector('[data-track-go]');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const fmtDate = (iso) => new Date(iso).toLocaleDateString('en-IN',
  { day: '2-digit', month: 'short', year: 'numeric' });
const fmtDateTime = (iso) => `${fmtDate(iso)}, ` +
  new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });

/* The journey a parcel takes, in order. Cancelled and returned are not
   steps on it — they end it — so they are reported on their own. */
const JOURNEY = ['confirmed', 'packed', 'shipped', 'delivered'];
const STEP_LABEL = {
  confirmed: 'Order confirmed',
  packed: 'Packed and ready',
  shipped: 'On its way to you',
  delivered: 'Delivered'
};
const PLAIN = {
  pending: 'Waiting for payment',
  confirmed: 'Confirmed',
  packed: 'Packed',
  shipped: 'On its way',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
  returned: 'Returned'
};

function say(text, isError) {
  msg.className = 'form__msg' + (isError ? ' is-error' : '');
  msg.textContent = text || '';
}

/* ---------------- the progress strip ---------------- */
function progress(r) {
  const done = new Set((r.timeline || []).map((t) => t.status));
  const when = {};
  (r.timeline || []).forEach((t) => { if (!when[t.status]) when[t.status] = t.happened_at; });

  const box = h('div', 'track__progress');

  if (r.status === 'cancelled' || r.status === 'returned') {
    box.append(h('p', 'track__ended',
      r.status === 'cancelled'
        ? 'This order was cancelled. If you were charged, the refund is on its way.'
        : 'This order was returned to us.'));
    return box;
  }

  const list = h('ol', 'track__steps', null, { role: 'list' });
  JOURNEY.forEach((step) => {
    const reached = done.has(step) || JOURNEY.indexOf(r.status) >= JOURNEY.indexOf(step);
    const li = h('li', 'track__step' + (reached ? ' is-done' : ''));
    li.append(h('span', 'track__dot', null, { 'aria-hidden': 'true' }));
    const t = h('div');
    t.append(h('b', null, STEP_LABEL[step]));
    if (reached && when[step]) t.append(h('small', null, fmtDateTime(when[step])));
    li.append(t);
    list.append(li);
  });
  box.append(list);
  return box;
}

/* ---------------- courier details ---------------- */
function shipmentBlock(r) {
  const ships = (r.shipments || []).filter((s) => s.carrier || s.tracking_number || s.tracking_url);
  if (!ships.length) return null;

  const sec = h('section', 'track__card');
  sec.append(h('h2', 'section-title', 'Courier'));
  ships.forEach((s) => {
    const d = h('div', 'track__ship');
    if (s.carrier) d.append(h('div', null, s.carrier));
    if (s.tracking_url) {
      /* An admin-entered URL. Only http(s) survives safeHref; anything
         else is shown as plain text instead of becoming a link. */
      const href = safeHref(s.tracking_url);
      if (href) {
        d.append(h('a', 'track__link', s.tracking_number || 'Track this parcel',
          { href, target: '_blank', rel: 'noopener noreferrer' }));
      } else if (s.tracking_number) {
        d.append(h('div', null, `Tracking number ${s.tracking_number}`));
      }
    } else if (s.tracking_number) {
      d.append(h('div', null, `Tracking number ${s.tracking_number}`));
    }
    if (s.shipped_at) d.append(h('small', null, `Dispatched ${fmtDate(s.shipped_at)}`));
    sec.append(d);
  });
  return sec;
}

function safeHref(u) {
  try {
    const url = new URL(String(u), location.href);
    return (url.protocol === 'http:' || url.protocol === 'https:') ? url.href : null;
  } catch { return null; }
}

/* ---------------- the whole result ---------------- */
function render(r) {
  out.textContent = '';
  out.hidden = false;

  const head = h('div', 'track__head');
  head.append(h('h2', 'page-title track__num', r.order_number));
  head.append(h('p', 'page-sub', `Placed ${fmtDate(r.placed_at)}`));

  const pills = h('div', 'ord__head');
  pills.append(h('span', 'status', PLAIN[r.status] || r.status));
  const unpaidCod = r.payment_method === 'cod' && r.payment_status !== 'paid';
  pills.append(h('span', 'status', unpaidCod ? 'Pay on delivery' : `Payment ${String(r.payment_status).replace(/_/g, ' ')}`));
  head.append(pills);
  out.append(head);

  out.append(progress(r));

  const ship = shipmentBlock(r);
  if (ship) out.append(ship);

  /* items */
  const items = h('section', 'track__card');
  items.append(h('h2', 'section-title', 'What you ordered'));
  const ul = h('ul', 'ord__items', null, { role: 'list' });
  (r.items || []).forEach((it) => {
    const li = h('li', 'ord__item');
    li.append(h('img', null, null, {
      src: safeSrc(it.image_url), alt: '', width: '72', height: '90', loading: 'lazy'
    }));
    const info = h('div');
    info.append(h('div', 'ord__name', it.product_title));
    info.append(h('div', 'ord__meta', [
      it.variant_title ? `Size ${it.variant_title}` : '',
      `Qty ${it.quantity}`
    ].filter(Boolean).join(' · ')));
    li.append(info);
    li.append(h('div', 'ord__name', money.format(Number(it.line_total) || 0)));
    ul.append(li);
  });
  items.append(ul);
  out.append(items);

  /* totals + address */
  const foot = h('section', 'track__card');
  const dl = h('dl', 'ord__totals');
  const row = (l, v, c) => dl.append(h('dt', c, l), h('dd', c, v));
  row('Subtotal', money.format(Number(r.subtotal) || 0));
  if (Number(r.discount_total) > 0) row('Discount', '-' + money.format(Number(r.discount_total)));
  row('Shipping', Number(r.shipping_total) > 0 ? money.format(Number(r.shipping_total)) : 'Complimentary');
  if (Number(r.cod_fee) > 0) row('Cash on delivery fee', money.format(Number(r.cod_fee)));
  row(unpaidCod ? 'To pay on delivery' : 'Total', money.format(Number(r.grand_total) || 0), 'grand');
  foot.append(h('h2', 'section-title', 'Summary'), dl);

  const a = r.shipping_address || {};
  const lines = [a.full_name, a.line1, a.line2,
    [a.city, a.state, a.postal_code || a.pincode].filter(Boolean).join(', '),
    a.country].filter(Boolean);
  if (lines.length) {
    foot.append(h('h2', 'section-title', 'Delivering to'));
    const addr = h('div', 'ord__addr');
    lines.forEach((l) => addr.append(h('div', null, l)));
    foot.append(addr);
  }
  if (unpaidCod) {
    foot.append(h('p', 'bag-note',
      `Please keep ${money.format(Number(r.grand_total) || 0)} ready for the courier.`));
  }
  out.append(foot);

  /* Once it has arrived, the next question is usually "it does not
     fit". The returns page asks for the same two things this page just
     took, so they are carried over rather than typed again. */
  if (r.status === 'delivered' && returnsOpen) {
    const go = h('div', 'track__card track__after');
    go.append(h('a', 'btn', 'Return or exchange a piece', {
      href: 'returns.html?order=' + encodeURIComponent(r.order_number) +
            '&email=' + encodeURIComponent(lastEmail)
    }));
    out.append(go);
  }

  out.focus();
}

function notFound() {
  out.hidden = true;
  out.textContent = '';
  say('We could not find an order with that number and email. Check both against your confirmation email — the email must be the one you used when ordering.', true);
}

/* Whether to offer a return at all is the admin's switch, not this
   page's. Asked for once, while the shopper is still typing. */
let returnsOpen = false;
returns.policy().then((p) => { returnsOpen = p.enabled; }).catch(() => {});

/* ---------------- submit ---------------- */
let busy = false;
/* Remembered so the returns link can carry it over. */
let lastEmail = '';

async function onSubmit(e) {
  e.preventDefault();
  if (busy) return;

  const number = form.elements.order_number.value.trim();
  const email = form.elements.email.value.trim();

  if (!number) { say('Please enter your order number.', true); form.elements.order_number.focus(); return; }
  if (!EMAIL_RE.test(email)) { say('Please enter the email address you used for the order.', true); form.elements.email.focus(); return; }

  lastEmail = email;
  busy = true;
  goBtn.disabled = true;
  goBtn.textContent = 'Looking…';
  say('');
  out.hidden = true;

  try {
    const { data, error } = await sb.rpc('track_order', {
      p_order_number: number, p_email: email
    });
    if (error) throw error;
    if (!data) { notFound(); return; }
    render(data);
  } catch {
    say('We could not check that just now. Please try again in a moment.', true);
  } finally {
    busy = false;
    goBtn.disabled = false;
    goBtn.textContent = 'Find my order';
  }
}

form.addEventListener('submit', onSubmit);

/* Deep link from a confirmation email: track.html?order=PRS-…&email=… */
const qs = new URLSearchParams(location.search);
if (qs.get('order')) form.elements.order_number.value = qs.get('order');
if (qs.get('email')) form.elements.email.value = qs.get('email');
if (qs.get('order') && EMAIL_RE.test(qs.get('email') || '')) {
  form.dispatchEvent(new Event('submit', { cancelable: true }));
}
