/* ------------------------------------------------------------------
   Order confirmation — a read-only receipt.

   get_order_receipt() is open to anon and takes the email as proof of
   ownership. It returns null for "no such order" and "wrong email" alike;
   this page must not distinguish them either, or it becomes a way to
   probe which order ids and emails exist.
------------------------------------------------------------------- */
import { sb, currentUser } from './sb.js';
import { money } from './config.js';

const $ = (s) => document.querySelector(s);
const title = $('[data-r-title]');
const sub = $('[data-r-sub]');
const body = $('[data-r-body]');

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

function notFound() {
  title.textContent = 'Order not found';
  sub.textContent = "We couldn't find that order. Please check the link in your confirmation email.";
  body.textContent = '';
  const a = el('a', 'btn', 'Continue shopping');
  a.href = 'shop.html';
  body.appendChild(a);
}

function meta(label, value) {
  const f = el('div'); // grouped so each label/value pair is one grid cell
  f.appendChild(el('dt', null, label));
  f.appendChild(el('dd', null, value));
  return f;
}

function cap(s) {
  const t = String(s || '').replace(/_/g, ' ');
  return t.charAt(0).toUpperCase() + t.slice(1);
}

function row(label, value, cls) {
  const f = document.createDocumentFragment();
  f.appendChild(el('dt', null, label));
  const dd = el('dd', cls, value);
  f.appendChild(dd);
  return f;
}

async function render(r, signedIn, emailUsed) {
  title.textContent = 'Thank you';
  /* A cash order is CONFIRMED even though payment_status is still
     'pending' — the money simply has not been handed over yet. Telling
     that customer "we are waiting for payment" would read as a failure
     and have them pay a second time. */
  const isCod = r.payment_method === 'cod';
  sub.textContent = r.payment_status === 'paid'
    ? `Order ${r.order_number} is confirmed.`
    : isCod
      ? `Order ${r.order_number} is confirmed. You will pay the courier when it arrives.`
      : `Order ${r.order_number} has been received. We are waiting for payment to be confirmed.`;
  body.textContent = '';

  const fmt = (n) => money.format(Number(n) || 0);
  const wrap = el('div', 'rcpt');

  /* ---- left: facts + items ---- */
  const left = el('div');
  const dl = el('dl', 'rcpt__meta');
  dl.appendChild(meta('Order number', r.order_number));
  dl.appendChild(meta('Date', r.placed_at
    ? new Date(r.placed_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })
    : '—'));
  dl.appendChild(meta('Status', cap(r.payment_status === 'paid' ? r.status : r.payment_status || r.status)));
  left.appendChild(dl);

  left.appendChild(el('h2', 'section-title', 'Your pieces'));
  const list = el('div', 'co__items');
  (r.items || []).forEach((it) => {
    const line = el('div', 'co__item');
    if (it.image_url) {
      const img = el('img');
      img.src = it.image_url; img.alt = ''; img.loading = 'lazy'; img.width = 56; img.height = 72;
      line.appendChild(img);
    } else {
      line.appendChild(el('span'));
    }
    const info = el('div');
    info.appendChild(el('b', null, it.product_title));
    const bits = [];
    if (it.variant_title) bits.push(`Size ${it.variant_title}`);
    bits.push(`Qty ${it.quantity}`);
    info.appendChild(el('small', null, bits.join(' · ')));
    line.appendChild(info);
    line.appendChild(el('span', null, fmt(it.line_total)));
    list.appendChild(line);
  });
  left.appendChild(list);

  const a = r.shipping_address || {};
  left.appendChild(el('h2', 'section-title', 'Shipping to'));
  const addr = el('address', 'rcpt__addr');
  const lines = [a.full_name, a.line1, a.line2, [a.city, a.state, a.postal_code].filter(Boolean).join(', '), a.country]
    .filter(Boolean);
  lines.forEach((l, i) => {
    if (i) addr.appendChild(document.createElement('br'));
    addr.appendChild(document.createTextNode(l));
  });
  left.appendChild(addr);

  left.appendChild(el('p', 'rcpt__mail', 'A confirmation email is on its way to you.'));

  const actions = el('div', 'rcpt__actions');
  const shop = el('a', 'btn btn--solid', 'Continue shopping');
  shop.href = 'shop.html';
  actions.appendChild(shop);
  if (signedIn) {
    const acct = el('a', 'btn', 'View your account');
    acct.href = 'account.html';
    actions.appendChild(acct);
  }
  left.appendChild(actions);
  wrap.appendChild(left);

  /* ---- right: totals ---- */
  const aside = el('aside', 'cart__summary');
  aside.appendChild(el('h2', 'section-title', 'Summary'));
  const totals = el('dl', 'cart__totals');
  totals.appendChild(row('Subtotal', fmt(r.subtotal)));
  if (Number(r.discount_total) > 0) totals.appendChild(row('Discount', '− ' + fmt(r.discount_total)));
  totals.appendChild(row('Shipping', Number(r.shipping_total) === 0 ? 'Complimentary' : fmt(r.shipping_total)));
  if (Number(r.cod_fee) > 0) totals.appendChild(row('Cash on delivery fee', fmt(r.cod_fee)));
  aside.appendChild(totals);
  const total = el('p', 'cart__total');
  total.appendChild(el('span', null, isCod && r.payment_status !== 'paid' ? 'To pay on delivery' : 'Total'));
  total.appendChild(el('strong', null, fmt(r.grand_total)));
  aside.appendChild(total);

  if (isCod && r.payment_status !== 'paid') {
    aside.appendChild(el('p', 'cart__note',
      `Please keep ${fmt(r.grand_total)} ready for the courier. Exact change helps.`));
  }

  /* A guest has no account to come back to, so give them the one link
     that answers "where is it?" later, with both fields filled in. */
  if (emailUsed) {
    const note = el('p', 'cart__note');
    const link = el('a', null, 'Track this order');
    const tu = new URL('track.html', location.href);
    tu.searchParams.set('order', r.order_number);
    tu.searchParams.set('email', emailUsed);
    link.href = tu.href;
    note.appendChild(link);
    note.appendChild(document.createTextNode(' at any time. Keep your order number safe.'));
    aside.appendChild(note);
  }
  wrap.appendChild(aside);

  body.appendChild(wrap);
}

async function boot() {
  const q = new URLSearchParams(location.search);
  const id = (q.get('order') || '').trim();
  const email = (q.get('email') || '').trim();
  if (!/^[0-9a-f-]{36}$/i.test(id) || !email) { notFound(); return; }

  let receipt = null;
  try {
    const { data, error } = await sb.rpc('get_order_receipt', { p_order_id: id, p_email: email });
    if (error) throw error;
    receipt = data;
  } catch {
    // A transient failure is not "not found"; say so, and do not touch the order.
    title.textContent = 'We hit a snag';
    sub.textContent = 'We could not load your receipt just now. Please refresh in a moment.';
    return;
  }
  if (!receipt) { notFound(); return; }

  let signedIn = false;
  try { signedIn = !!(await currentUser()); } catch { /* guest */ }
  await render(receipt, signedIn, email);
}

boot();
