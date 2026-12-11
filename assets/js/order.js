/* ------------------------------------------------------------------
   Customer order detail: order.html?id=<order uuid>

   Access control is row level security, not this file. The orders policy
   returns only the signed-in owner's rows, so "not yours" and "does not
   exist" both arrive as null and get the same calm not-found state. There
   is deliberately no client-side ownership check: it would only add a way
   to tell the two cases apart.
------------------------------------------------------------------- */
import { myOrders } from './db.js';
import { currentUser } from './sb.js';
import { money } from './config.js';
import { accountHrefBackHere } from './safe-next.js';
import { safeSrc, showState, showError } from './storefront.js';
import { h } from './dom.js';

const host = document.querySelector('[data-order]');
const id = new URLSearchParams(location.search).get('id');
/* A malformed id would make Postgres throw 22P02; treat it as not found. */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const fmtDate = (iso) => new Date(iso).toLocaleDateString('en-IN',
  { day: '2-digit', month: 'short', year: 'numeric' });
const fmtDateTime = (iso) => `${fmtDate(iso)}, ` +
  new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });

function notFound() {
  document.title = 'Order not found';
  showState(host, {
    title: 'We could not find that order',
    text: 'The link may be incorrect, or the order belongs to a different account.',
    action: { label: 'Back to your account', href: 'account.html' }
  });
}

function signInPrompt() {
  document.title = 'Sign in to view your order';
  showState(host, {
    title: 'Sign in to view this order',
    text: 'Orders are private to the account that placed them.',
    action: { label: 'Sign in', href: accountHrefBackHere() }
  });
}

/* The timeline comes from get_order_timeline() (db/006), not from a
   direct order_events read. That table also holds `note` — where staff
   write internal remarks — and `created_by`. The function returns only
   the status and when it happened, so there is no route by which a
   staff note can reach this page. Events are unavailable to guests, so
   keep the derived fallback. */
function timelineOf(o, events) {
  const ev = [...(events || [])].sort((a, b) => new Date(b.happened_at) - new Date(a.happened_at));
  if (ev.length) return ev.map((e) => ({ status: e.status, at: e.happened_at }));
  const rows = [];
  if (o.status !== 'pending') rows.push({ status: o.status, at: o.updated_at });
  rows.push({ status: 'order placed', at: o.placed_at || o.created_at });
  return rows;
}

function addressBlock(a) {
  const box = h('address', 'ord__addr');
  if (!a || typeof a !== 'object') { box.textContent = 'No address recorded.'; return box; }
  /* Checkout snapshots use postal_code; tolerate pincode in older rows. */
  const pin = a.postal_code || a.pincode || '';
  const lines = [a.full_name, a.line1, a.line2, [a.city, a.state, pin].filter(Boolean).join(', '),
                 a.country, a.phone ? `Mobile ${a.phone}` : ''].filter(Boolean);
  lines.forEach((t, i) => { if (i) box.append(document.createElement('br')); box.append(String(t)); });
  return box;
}

function render(o) {
  document.title = `Order ${o.order_number}`;
  const cls = o.status === 'delivered' ? ' status--delivered'
            : o.status === 'cancelled' ? ' status--cancelled' : '';

  const head = h('header', 'page-head');
  head.append(
    h('p', 'page-kicker', 'Order'),
    h('h1', 'page-title', o.order_number),
    h('p', 'page-sub', `Placed ${fmtDate(o.placed_at || o.created_at)}`)
  );
  const meta = h('div', 'ord__head');
  meta.append(h('span', 'status' + cls, o.status));
  /* "Payment pending" on a cash order reads as a problem. It is not:
     the money is handed over at the door. */
  const isCod = o.payment_method === 'cod';
  if (o.payment_status) {
    meta.append(h('span', 'status',
      isCod && o.payment_status !== 'paid'
        ? 'Pay on delivery'
        : `Payment ${String(o.payment_status).replace(/_/g, ' ')}`));
  }
  head.append(meta);

  const items = h('ul', 'ord__items', null, { role: 'list' });
  (o.order_items || []).forEach((it) => {
    const li = h('li', 'ord__item');
    const img = h('img', null, null, { src: safeSrc(it.image_url), alt: '', width: '72', height: '90', loading: 'lazy' });
    const info = h('div');
    info.append(h('div', 'ord__name', it.product_title));
    const bits = [it.variant_title ? `Size ${it.variant_title}` : '', `Qty ${it.quantity}`,
                  `${money.format(Number(it.unit_price) || 0)} each`].filter(Boolean);
    info.append(h('div', 'ord__meta', bits.join(' · ')));
    li.append(img, info, h('div', 'ord__name', money.format(Number(it.line_total) || 0)));
    items.append(li);
  });
  const main = h('div');
  main.append(h('h2', 'section-title', 'Items'));
  main.append(items.children.length ? items : h('p', 'bag-note', 'No items to show for this order.'));

  const side = h('div', 'ord__side');

  const totals = h('section');
  totals.append(h('h2', 'section-title', 'Summary'));
  const dl = h('dl', 'ord__totals');
  const row = (label, value, c) => dl.append(h('dt', c, label), h('dd', c, value));
  row('Subtotal', money.format(Number(o.subtotal) || 0));
  if (Number(o.discount_total) > 0) {
    row(o.coupon_code ? `Discount (${o.coupon_code})` : 'Discount', '-' + money.format(Number(o.discount_total)));
  }
  row('Shipping', Number(o.shipping_total) > 0 ? money.format(Number(o.shipping_total)) : 'Complimentary');
  if (Number(o.cod_fee) > 0) row('Cash on delivery fee', money.format(Number(o.cod_fee)));
  if (Number(o.tax_total) > 0) row('Tax', money.format(Number(o.tax_total)));
  row(isCod && o.payment_status !== 'paid' ? 'To pay on delivery' : 'Total',
      money.format(Number(o.grand_total) || 0), 'grand');
  totals.append(dl);
  if (isCod && o.payment_status !== 'paid') {
    totals.append(h('p', 'bag-note',
      `Please keep ${money.format(Number(o.grand_total) || 0)} ready for the courier.`));
  }

  const ship = h('section');
  ship.append(h('h2', 'section-title', 'Shipping to'), addressBlock(o.shipping_address));

  const prog = h('section');
  prog.append(h('h2', 'section-title', 'Progress'));
  const tl = h('ol', 'timeline');
  timelineOf(o, o.timeline).forEach((e) => {
    const li = h('li');
    li.append(h('div', 'timeline__s', String(e.status).replace(/_/g, ' ')));
    if (e.at) li.append(h('div', 'timeline__d', fmtDateTime(e.at)));
    tl.append(li);
  });
  prog.append(tl);

  side.append(totals, ship, prog);
  const grid = h('div', 'ord');
  grid.append(main, side);
  host.replaceChildren(head, grid);
}

async function main() {
  if (!id || !UUID_RE.test(id)) { notFound(); return; }
  try {
    const user = await currentUser();
    if (!user) { signInPrompt(); return; }
    const o = await myOrders.get(id);
    if (!o) { notFound(); return; }
    render(o);
  } catch (err) {
    console.warn('Order load failed:', err);
    showError(host, main);
  }
}

main();
