/* ------------------------------------------------------------------
   Returns and exchanges: returns.html

   Clothing is bought without being tried on, so the return is part of
   the sale, not a failure of it. This page is deliberately the same
   shape as the tracking page: order number plus the email the order
   was placed with, and no account required, because most first
   purchases are made as a guest.

   Nothing here decides who may return what. returnable_order() says
   what is still returnable and until when, and request_return() checks
   the pair again before it writes. This file only draws the answer.
------------------------------------------------------------------- */
import { returns } from './db.js';
import { money } from './config.js';
import { safeSrc } from './storefront.js';
import { h } from './dom.js';

const findForm = document.querySelector('[data-ret-find]');
const findGo = document.querySelector('[data-ret-find-go]');
const msg = document.querySelector('[data-ret-msg]');
const build = document.querySelector('[data-ret-build]');
const policyLine = document.querySelector('[data-ret-policy]');
const closedBox = document.querySelector('[data-ret-closed]');

const statusForm = document.querySelector('[data-ret-status]');
const statusGo = document.querySelector('[data-ret-status-go]');
const statusMsg = document.querySelector('[data-ret-status-msg]');
const statusOut = document.querySelector('[data-ret-status-out]');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const REASONS = [
  'It does not fit',
  'Not what I expected',
  'Arrived damaged',
  'Wrong piece sent',
  'Changed my mind',
  'Something else'
];

const STATUS_WORDS = {
  requested: 'We have your request',
  approved: 'Approved — send it back to us',
  rejected: 'Not approved',
  received: 'We have the parcel',
  completed: 'Finished',
  cancelled: 'Cancelled'
};

const fmtDate = (iso) => new Date(iso).toLocaleDateString('en-IN',
  { day: '2-digit', month: 'short', year: 'numeric' });

function say(host, text, isError) {
  host.className = 'form__msg' + (isError ? ' is-error' : '');
  host.textContent = text || '';
}

/* ---------------- the policy line at the top ---------------- */
let policy = { enabled: false, window_days: 0, exchange_enabled: false, pickup_note: '' };

(async function boot() {
  policy = await returns.policy();

  if (!policy.enabled) {
    closedBox.hidden = false;
    closedBox.textContent =
      'Returns are closed at the moment. Please write to us and we will sort it out.';
    findForm.hidden = true;
    return;
  }

  const days = policy.window_days;
  policyLine.textContent =
    `You have ${days} day${days === 1 ? '' : 's'} from delivery to send a piece back` +
    (policy.exchange_enabled ? ' or swap it for another size.' : '.') +
    ' Enter your order number and the email you used — no account needed.';
})();

/* ---------------- step one: find the order ---------------- */
let order = null;

async function onFind(e) {
  e.preventDefault();
  const number = findForm.elements.order_number.value.trim();
  const email = findForm.elements.email.value.trim();

  if (!number) { say(msg, 'Please enter your order number.', true); return; }
  if (!EMAIL_RE.test(email)) { say(msg, 'Please enter the email you used for the order.', true); return; }

  findGo.disabled = true;
  findGo.textContent = 'Looking…';
  say(msg, '');
  build.hidden = true;

  try {
    const data = await returns.lookup(number, email);
    if (!data) {
      build.hidden = true;
      say(msg, 'We could not find an order with that number and email. Check both against your confirmation email.', true);
      return;
    }
    order = { number, email, data };
    renderBuilder(data);
  } catch {
    say(msg, 'We could not check that just now. Please try again in a moment.', true);
  } finally {
    findGo.disabled = false;
    findGo.textContent = 'Find my order';
  }
}

/* ---------------- step two: what are you sending back ---------------- */
function renderBuilder(d) {
  build.textContent = '';
  build.hidden = false;

  const head = h('div', 'track__head');
  head.append(h('h2', 'page-title track__num', d.order_number));
  if (d.delivered_at) head.append(h('p', 'page-sub', `Delivered ${fmtDate(d.delivered_at)}`));
  build.append(head);

  if (!d.can_request) {
    build.append(h('p', 'form__msg is-error', d.blocked_reason || 'This order cannot be returned.'));
    build.focus();
    return;
  }

  if (d.deadline) {
    build.append(h('p', 'cart__note',
      `You can ask for this until ${fmtDate(d.deadline)}.`));
  }

  const items = (d.items || []).filter((it) => Number(it.returnable) > 0);
  if (!items.length) {
    build.append(h('p', 'form__msg is-error',
      'Everything on this order has already been sent back or asked for.'));
    build.focus();
    return;
  }

  const form = h('form', 'form ret__form');
  const canExchange = policy.exchange_enabled &&
    items.some((it) => (it.sizes || []).length > 0);

  /* return or exchange */
  const kindBox = h('fieldset', 'ret__kind');
  kindBox.append(h('legend', 'section-title', 'What would you like?'));
  const kinds = [
    ['return', 'Send it back for a refund'],
    ['exchange', 'Swap it for another size']
  ];
  kinds.forEach(([value, label], i) => {
    if (value === 'exchange' && !canExchange) return;
    const l = h('label', 'ret__radio');
    const r = h('input', null, null, { type: 'radio', name: 'kind', value });
    if (i === 0) r.checked = true;
    l.append(r, h('span', null, label));
    kindBox.append(l);
  });
  form.append(kindBox);

  /* the pieces */
  const list = h('ul', 'ord__items ret__items', null, { role: 'list' });
  items.forEach((it) => {
    const li = h('li', 'ord__item ret__item');
    li.dataset.itemId = it.order_item_id;

    li.append(h('img', null, null, {
      src: safeSrc(it.image_url), alt: '', width: '72', height: '90', loading: 'lazy'
    }));

    const info = h('div', 'ret__info');
    info.append(h('div', 'ord__name', it.product_title));
    info.append(h('div', 'ord__meta', [
      it.variant_title ? `Size ${it.variant_title}` : '',
      money.format(Number(it.unit_price) || 0)
    ].filter(Boolean).join(' · ')));

    /* how many */
    const qtyRow = h('label', 'ret__qty');
    qtyRow.append(h('span', null, 'How many'));
    const qty = h('select', null, null, { name: 'qty' });
    for (let n = 0; n <= Number(it.returnable); n += 1) {
      qty.append(h('option', null, n === 0 ? 'None' : String(n), { value: String(n) }));
    }
    qtyRow.append(qty);
    info.append(qtyRow);

    /* which size instead — only meaningful for an exchange */
    const sizes = it.sizes || [];
    if (sizes.length) {
      const swapRow = h('label', 'ret__qty ret__swap');
      swapRow.append(h('span', null, 'Size instead'));
      const sel = h('select', null, null, { name: 'swap' });
      sel.append(h('option', null, 'Choose a size', { value: '' }));
      sizes.forEach((s) => {
        sel.append(h('option', null, s.title || '—', { value: s.id }));
      });
      swapRow.append(sel);
      swapRow.hidden = true;
      info.append(swapRow);
    }

    li.append(info);
    list.append(li);
  });
  form.append(list);

  /* why */
  const why = h('label', 'field ret__why');
  why.append(h('span', null, 'Why are you sending it back?'));
  const reason = h('select', null, null, { name: 'reason', required: 'required' });
  REASONS.forEach((r) => reason.append(h('option', null, r, { value: r })));
  why.append(reason);
  form.append(why);

  const note = h('label', 'field');
  note.append(h('span', null, 'Anything else we should know? (optional)'));
  note.append(h('textarea', null, null, { name: 'comment', rows: '3', maxlength: '500' }));
  form.append(note);

  const go = h('button', 'btn btn--solid', 'Send my request', { type: 'submit' });
  form.append(go);
  const out = h('p', 'form__msg', null, { role: 'status', 'aria-live': 'polite' });
  form.append(out);

  if (policy.pickup_note) form.append(h('p', 'cart__note', policy.pickup_note));

  /* swapping the size selects in and out as the choice changes */
  const syncKind = () => {
    const kind = form.elements.kind.value;
    form.querySelectorAll('.ret__swap').forEach((r) => { r.hidden = kind !== 'exchange'; });
    go.textContent = kind === 'exchange' ? 'Ask for the swap' : 'Send my request';
  };
  form.addEventListener('change', (ev) => {
    if (ev.target.name === 'kind') syncKind();
  });
  syncKind();

  form.addEventListener('submit', (ev) => onSubmit(ev, form, go, out));
  build.append(form);
  build.focus();
}

/* ---------------- step three: send it ---------------- */
let sending = false;

async function onSubmit(e, form, go, out) {
  e.preventDefault();
  if (sending) return;

  const kind = form.elements.kind.value;
  const picked = [];

  form.querySelectorAll('.ret__item').forEach((li) => {
    const qty = Number(li.querySelector('select[name=qty]').value) || 0;
    if (qty <= 0) return;
    const swap = li.querySelector('select[name=swap]');
    picked.push({
      order_item_id: li.dataset.itemId,
      quantity: qty,
      exchange_variant_id: kind === 'exchange' && swap ? (swap.value || null) : null
    });
  });

  if (!picked.length) {
    say(out, 'Choose how many of at least one piece you are sending back.', true);
    return;
  }
  if (kind === 'exchange' && picked.some((p) => !p.exchange_variant_id)) {
    say(out, 'Choose the size you would like instead for each piece.', true);
    return;
  }

  sending = true;
  go.disabled = true;
  go.textContent = 'Sending…';
  say(out, '');

  try {
    const res = await returns.request(order.number, order.email, {
      kind,
      reason: form.elements.reason.value,
      comment: form.elements.comment.value.trim(),
      items: picked
    });
    renderDone(res, kind);
  } catch (err) {
    /* Postgres raises these with a message written for the customer,
       so it is shown as it is rather than replaced with something
       vaguer. Anything unexpected falls back to a plain apology. */
    const text = String(err?.message || '').trim();
    say(out, text && text.length < 200 ? text
      : 'We could not send that just now. Please try again in a moment.', true);
  } finally {
    sending = false;
    go.disabled = false;
    go.textContent = kind === 'exchange' ? 'Ask for the swap' : 'Send my request';
  }
}

function renderDone(res, kind) {
  build.textContent = '';
  const box = h('div', 'ret__done');
  box.append(h('p', 'page-kicker', kind === 'exchange' ? 'Exchange requested' : 'Return requested'));
  box.append(h('h2', 'page-title track__num', res.rr_number));
  box.append(h('p', 'page-sub',
    'Keep this number. We will email you once it is approved, and tell you how to send the parcel back.'));
  box.append(h('p', 'cart__note',
    'Please keep the piece unworn, with its tags on, until then.'));
  build.append(box);
  build.focus();

  /* fill the status form below so one click shows them where it is */
  statusForm.elements.rr_number.value = res.rr_number;
  statusForm.elements.email.value = order.email;
}

/* ---------------- checking an existing request ---------------- */
async function onStatus(e) {
  e.preventDefault();
  const number = statusForm.elements.rr_number.value.trim();
  const email = statusForm.elements.email.value.trim();

  if (!number) { say(statusMsg, 'Please enter your return number.', true); return; }
  if (!EMAIL_RE.test(email)) { say(statusMsg, 'Please enter the email you used for the order.', true); return; }

  statusGo.disabled = true;
  statusGo.textContent = 'Looking…';
  say(statusMsg, '');
  statusOut.hidden = true;

  try {
    const r = await returns.status(number, email);
    if (!r) {
      say(statusMsg, 'We could not find a return with that number and email.', true);
      return;
    }
    statusOut.textContent = '';
    statusOut.hidden = false;

    const card = h('section', 'track__card');
    card.append(h('h3', 'ord__name', `${r.rr_number} · ${r.order_number || ''}`.trim()));
    card.append(h('p', 'page-sub', STATUS_WORDS[r.status] || r.status));
    card.append(h('p', 'ord__meta',
      `${r.kind === 'exchange' ? 'Exchange' : 'Return'} asked for on ${fmtDate(r.created_at)}`));

    const ul = h('ul', 'ord__items', null, { role: 'list' });
    (r.items || []).forEach((it) => {
      const li = h('li', 'ord__item');
      const d = h('div');
      d.append(h('div', 'ord__name', it.product_title));
      d.append(h('div', 'ord__meta', [
        it.variant_title ? `Size ${it.variant_title}` : '',
        `Qty ${it.quantity}`,
        it.exchange_variant_title ? `swapping for ${it.exchange_variant_title}` : ''
      ].filter(Boolean).join(' · ')));
      li.append(d);
      ul.append(li);
    });
    card.append(ul);

    if (r.status === 'completed' && Number(r.refund_amount) > 0) {
      card.append(h('p', 'ord__name',
        `Refunded ${money.format(Number(r.refund_amount))}`));
      card.append(h('p', 'cart__note',
        'Depending on your bank, it can take a few working days to appear.'));
    }
    statusOut.append(card);
    statusOut.focus();
  } catch {
    say(statusMsg, 'We could not check that just now. Please try again in a moment.', true);
  } finally {
    statusGo.disabled = false;
    statusGo.textContent = 'Check it';
  }
}

findForm.addEventListener('submit', onFind);
statusForm.addEventListener('submit', onStatus);

/* Deep link from the tracking page or a confirmation email:
   returns.html?order=PRS-…&email=… */
const qs = new URLSearchParams(location.search);
if (qs.get('order')) findForm.elements.order_number.value = qs.get('order');
if (qs.get('email')) {
  findForm.elements.email.value = qs.get('email');
  statusForm.elements.email.value = qs.get('email');
}
if (qs.get('order') && EMAIL_RE.test(qs.get('email') || '')) {
  findForm.dispatchEvent(new Event('submit', { cancelable: true }));
}
