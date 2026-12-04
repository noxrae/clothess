/* ------------------------------------------------------------------
   Signed-in account area: orders list, address book, wishlist and the
   newsletter capture. account.html owns authentication; this module owns
   everything a customer does once they are in.
   All database and customer text is inserted with textContent.
------------------------------------------------------------------- */
import { addresses, wishlist, newsletterSignup, myOrders, campaigns } from './db.js';
import { currentUser } from './sb.js';
import { money } from './config.js';
import { productCard, showState, setSaleMap } from './storefront.js';
import { h } from './dom.js';

const $ = (id) => document.getElementById(id);
const say = (node, text, ok = false) => {
  node.textContent = text;
  node.classList.toggle('is-error', Boolean(text) && !ok);
  node.classList.toggle('is-ok', Boolean(text) && ok);
};
const underline = (a) => { a.style.cssText = 'text-decoration:underline;text-underline-offset:3px'; return a; };

/* Same rules as checkout.js (which cannot be imported: it runs on load).
   Accepts +91 / 0 prefixes, returns the bare 10-digit number or null. */
export function normalisePhone(raw) {
  let d = String(raw || '').replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? d : null;
}

/* ================= tabs ================= */
const TABS = ['orders', 'addresses', 'wishlist', 'details'];
const loaded = new Set();
const loaders = {};

function activate(name, focus = false) {
  TABS.forEach((t) => {
    const tab = $('tab-' + t);
    const on = t === name;
    tab.setAttribute('aria-selected', String(on));
    tab.tabIndex = on ? 0 : -1;
    $('panel-' + t).hidden = !on;
    if (on && focus) tab.focus();
  });
  /* Lazy: a customer who only wants their orders never pays for the rest. */
  if (!loaded.has(name) && loaders[name]) { loaded.add(name); loaders[name](); }
}

function wireTabs() {
  TABS.forEach((t) => {
    $('tab-' + t).addEventListener('click', () => activate(t));
    $('tab-' + t).addEventListener('keydown', (e) => {
      const i = TABS.indexOf(t);
      const next = e.key === 'ArrowRight' ? (i + 1) % TABS.length
                 : e.key === 'ArrowLeft' ? (i + TABS.length - 1) % TABS.length : -1;
      if (next >= 0) { e.preventDefault(); activate(TABS[next], true); }
    });
  });
}

/* ================= orders ================= */
async function loadOrders() {
  const box = $('orders');
  box.replaceChildren();
  try {
    const data = await myOrders.list();
    if (!data.length) {
      const p = h('p', 'bag-note', 'No orders yet. ');
      p.append(underline(h('a', null, 'Browse the collection', { href: 'shop.html' })), '.');
      box.append(p);
      return;
    }
    data.forEach((o) => {
      const n = (o.order_items || []).length;
      const cls = o.status === 'delivered' ? ' status--delivered'
                : o.status === 'cancelled' ? ' status--cancelled' : '';
      const link = h('a', 'order-link', null, {
        href: 'order.html?id=' + encodeURIComponent(o.id),
        'aria-label': `View order ${o.order_number}`
      });
      const row = h('div', 'order-row');
      const top = h('div', 'order-row__top');
      const left = h('div');
      left.append(
        h('div', 'order-row__no', o.order_number),
        h('div', 'order-row__meta',
          `${new Date(o.created_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}` +
          ` · ${n} item${n === 1 ? '' : 's'} · ${money.format(o.grand_total || 0)}`)
      );
      top.append(left, h('span', 'status' + cls, o.status));
      row.append(top);
      link.append(row);
      box.append(link);
    });
  } catch (err) {
    console.warn('Orders failed to load:', err);
    box.replaceChildren(h('p', 'bag-note', 'We could not load your orders right now. Please try again shortly.'));
  }
}

/* ================= addresses ================= */
const ADDR_FIELDS = [
  ['full_name', 'Full name', 'name', true],
  ['phone', 'Mobile number', 'tel', true],
  ['line1', 'Address line 1', 'address-line1', true],
  ['line2', 'Address line 2 (optional)', 'address-line2', true],
  ['city', 'City', 'address-level2', false],
  ['state', 'State', 'address-level1', false],
  ['postal_code', 'PIN code', 'postal-code', false],
  ['country', 'Country', 'country-name', false]
];
const REQUIRED = ['full_name', 'phone', 'line1', 'city', 'state', 'postal_code'];

let addrCache = [];
let editing = null; // address id being edited, 'new', or null

function validateAddress(v) {
  const e = {};
  REQUIRED.forEach((k) => { if (!v[k]) e[k] = 'This field is required.'; });
  if (v.phone && !normalisePhone(v.phone)) e.phone = 'Please enter a 10-digit mobile number.';
  if (v.postal_code && !/^\d{6}$/.test(v.postal_code)) e.postal_code = 'Please enter a 6-digit PIN code.';
  return e;
}

function addressForm(existing) {
  const form = h('form', 'form acct-form-wrap', null, { novalidate: '' });
  const grid = h('div', 'acct-grid2');
  const errs = {};
  ADDR_FIELDS.forEach(([name, label, ac, wide]) => {
    const wrap = h('label', 'field' + (wide ? ' wide' : ''));
    wrap.append(h('span', null, label));
    const input = h('input', null, null, { name, autocomplete: ac, type: 'text' });
    if (name === 'postal_code') input.inputMode = 'numeric';
    if (name === 'phone') input.inputMode = 'tel';
    input.value = existing?.[name] ?? (name === 'country' ? 'India' : '');
    const err = h('small', 'field__err', null, { id: `addr-${name}-err`, 'aria-live': 'polite' });
    input.setAttribute('aria-describedby', err.id);
    errs[name] = err;
    wrap.append(input, err);
    grid.append(wrap);
  });
  const def = h('label', 'acct-check');
  const cb = h('input', null, null, { type: 'checkbox', name: 'is_default' });
  cb.checked = Boolean(existing?.is_default);
  def.append(cb, 'Use as my default address');

  const msg = h('p', 'form__msg', null, { role: 'status', 'aria-live': 'polite' });
  const save = h('button', 'btn btn--solid', existing ? 'Save changes' : 'Save address', { type: 'submit' });
  const cancel = h('button', 'btn', 'Cancel', { type: 'button' });
  cancel.addEventListener('click', () => { editing = null; renderAddresses(); });
  const actions = h('div', 'acct-actions');
  actions.append(save, cancel);
  form.append(grid, def, actions, msg);

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const v = {};
    ADDR_FIELDS.forEach(([n]) => { v[n] = form.elements[n].value.trim(); });
    const problems = validateAddress(v);
    let first = null;
    ADDR_FIELDS.forEach(([n]) => {
      const input = form.elements[n];
      errs[n].textContent = problems[n] || '';
      if (problems[n]) { input.setAttribute('aria-invalid', 'true'); first = first || input; }
      else input.removeAttribute('aria-invalid');
    });
    if (first) { first.focus(); say(msg, 'Please correct the highlighted fields.'); return; }

    v.phone = normalisePhone(v.phone);
    if (!v.country) v.country = 'India';
    save.disabled = true;
    say(msg, 'Saving…', true);
    try {
      const wantDefault = cb.checked || (!existing && addrCache.length === 0);
      let row;
      if (existing) row = await addresses.update(existing.id, v);
      else {
        const user = await currentUser();
        if (!user) throw new Error('Please sign in again.');
        row = await addresses.create(user.id, v);
      }
      if (wantDefault && !row.is_default) await addresses.setDefault(row.id);
      editing = null;
      await loadAddresses();
    } catch (err) {
      console.warn('Address save failed:', err);
      save.disabled = false;
      say(msg, 'We could not save this address. Please try again.');
    }
  });
  return form;
}

function addressCard(a) {
  const li = h('li', 'addr');
  const name = h('div', 'addr__name', a.full_name);
  if (a.is_default) name.append(h('span', 'addr__flag', 'Default'));
  const lines = h('p', 'addr__lines');
  [a.line1, a.line2, `${a.city}, ${a.state} ${a.postal_code}`, a.country, a.phone ? `Mobile ${a.phone}` : '']
    .filter(Boolean).forEach((t, i) => { if (i) lines.append(document.createElement('br')); lines.append(t); });

  const actions = h('div', 'addr__actions');
  const edit = h('button', 'linkbtn', 'Edit', { type: 'button', 'aria-label': `Edit address for ${a.full_name}` });
  edit.addEventListener('click', () => { editing = a.id; renderAddresses(); });
  actions.append(edit);

  if (!a.is_default) {
    const mk = h('button', 'linkbtn', 'Set as default', { type: 'button' });
    mk.addEventListener('click', async () => {
      mk.disabled = true;
      try { await addresses.setDefault(a.id); await loadAddresses(); }
      catch (err) { console.warn(err); mk.disabled = false; say($('addr-msg'), 'Could not change the default address.'); }
    });
    actions.append(mk);
  }

  const del = h('button', 'linkbtn linkbtn--danger', 'Delete', { type: 'button', 'aria-label': `Delete address for ${a.full_name}` });
  del.addEventListener('click', () => {
    /* Inline confirmation rather than window.confirm: it is announced to
       assistive tech and can't be suppressed by the browser. */
    const box = h('div', 'confirm', null, { role: 'alertdialog', 'aria-label': 'Confirm delete' });
    const yes = h('button', 'btn btn--solid', 'Yes, delete', { type: 'button' });
    const no = h('button', 'btn', 'Keep it', { type: 'button' });
    box.append(h('span', null, 'Delete this address?'), yes, no);
    actions.replaceChildren();
    li.append(box);
    yes.focus();
    no.addEventListener('click', () => renderAddresses());
    yes.addEventListener('click', async () => {
      yes.disabled = true;
      try { await addresses.remove(a.id); await loadAddresses(); }
      catch (err) { console.warn(err); renderAddresses(); say($('addr-msg'), 'Could not delete the address.'); }
    });
  });
  actions.append(del);

  li.append(name, lines, actions);
  return li;
}

function renderAddresses() {
  const host = $('addr-body');
  host.replaceChildren();
  if (editing) {
    const existing = editing === 'new' ? null : addrCache.find((a) => a.id === editing);
    host.append(h('h2', 'section-title', existing ? 'Edit address' : 'New address'), addressForm(existing));
    host.querySelector('input')?.focus();
    return;
  }
  const add = h('button', 'btn', 'Add an address', { type: 'button' });
  add.addEventListener('click', () => { editing = 'new'; renderAddresses(); });
  const head = h('div', 'acct-head');
  head.append(h('h2', 'section-title', 'Address book'), add);
  const msg = h('p', 'form__msg', null, { id: 'addr-msg', role: 'status', 'aria-live': 'polite' });
  host.append(head, msg);

  if (!addrCache.length) {
    host.append(h('p', 'bag-note', 'No saved addresses yet. Add one to make checkout quicker.'));
    return;
  }
  const ul = h('ul', 'addr-list', null, { role: 'list' });
  addrCache.forEach((a) => ul.append(addressCard(a)));
  host.append(ul);
}

async function loadAddresses() {
  try { addrCache = await addresses.list(); }
  catch (err) {
    console.warn('Addresses failed to load:', err);
    showState($('addr-body'), {
      title: 'We could not load your addresses', text: 'Please try again.',
      action: { label: 'Try again', onClick: loadAddresses }
    });
    return;
  }
  renderAddresses();
}

/* ================= wishlist ================= */
async function loadWishlist() {
  const host = $('wish-body');
  host.replaceChildren(h('p', 'bag-note', 'Loading…'));
  let rows;
  try {
    /* The saved pieces are the same cards as the shop grid, so they
       must quote the same prices. The sale read is shared with the rest
       of the page and never allowed to hold the list up. */
    const [list] = await Promise.all([
      wishlist.list(),
      campaigns.liveDiscounts().then(setSaleMap).catch(() => {})
    ]);
    rows = list;
  }
  catch (err) {
    console.warn('Wishlist failed to load:', err);
    showState(host, { title: 'We could not load your saved pieces', text: 'Please try again.',
      action: { label: 'Try again', onClick: loadWishlist } });
    return;
  }
  host.replaceChildren();
  if (!rows.length) {
    const p = h('p', 'bag-note', 'Nothing saved yet. Use the heart on a piece to keep it here. ');
    p.append(underline(h('a', null, 'Browse the collection', { href: 'shop.html' })), '.');
    host.append(p);
    return;
  }
  const ul = h('ul', 'grid grid--4', null, { role: 'list' });
  rows.forEach((row, i) => {
    let li;
    if (row.product && row.product.status === 'active') {
      li = productCard(row.product, i); // same card as the shop grid
      li.classList.add('wish-item');
    } else {
      /* RLS hides unpublished products, so the embed is null. Keep the row
         removable instead of silently dropping it. */
      li = h('li', 'wish-item');
      li.append(h('div', 'wish-gone', 'This piece is no longer available.'));
    }
    const btn = h('button', 'linkbtn', 'Remove from saved',
      { type: 'button', 'aria-label': `Remove ${row.product?.title || 'this piece'} from saved` });
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try { await wishlist.remove(row.product_id); await loadWishlist(); }
      catch (err) { console.warn(err); btn.disabled = false; btn.textContent = 'Could not remove. Retry'; }
    });
    li.append(btn);
    ul.append(li);
  });
  host.append(ul);
}

/* ================= entry points ================= */
let wired = false;
export function mountMe() {
  if (!wired) {
    wired = true;
    wireTabs();
    loaders.orders = loadOrders;
    loaders.addresses = loadAddresses;
    loaders.wishlist = loadWishlist;
  }
  /* A fresh sign-in must not show the previous session's data. */
  loaded.clear();
  editing = null;
  activate('orders');
}

/* ================= newsletter ================= */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export function mountNewsletter(form) {
  const msg = form.querySelector('[data-news-msg]');
  const input = form.elements.email;
  const btn = form.querySelector('button[type=submit]');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = input.value.trim();
    if (!EMAIL_RE.test(email)) {
      input.setAttribute('aria-invalid', 'true');
      say(msg, 'Please enter a valid email address.');
      input.focus();
      return;
    }
    input.removeAttribute('aria-invalid');
    btn.disabled = true;
    say(msg, 'Subscribing…', true);
    try {
      const r = await newsletterSignup.subscribe(email);
      say(msg, r === 'exists' ? 'You are already on the list. Thank you.' : 'Thank you. You are on the list.', true);
      if (r === 'subscribed') form.reset();
    } catch (err) {
      console.warn('Newsletter failed:', err);
      say(msg, 'We could not sign you up just now. Please try again later.');
    }
    btn.disabled = false;
  });
}
