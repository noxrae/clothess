/* ------------------------------------------------------------------
   Product reviews: list approved ones, let a signed-in customer submit.
   All text comes from the database or a customer, so everything is set
   with textContent / createTextNode, never interpolated into HTML.
------------------------------------------------------------------- */
import { reviews } from './db.js';
import { currentUser } from './sb.js';

function h(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function stars(n) {
  const r = Math.max(0, Math.min(5, Math.round(Number(n) || 0)));
  const s = h('span', 'stars');
  s.setAttribute('role', 'img');
  s.setAttribute('aria-label', `${r} out of 5 stars`);
  s.append('★'.repeat(r));
  const off = h('span', 'stars__off', '★'.repeat(5 - r));
  off.setAttribute('aria-hidden', 'true');
  s.append(off);
  return s;
}

/* Profiles are private under RLS, so other customers' names usually come
   back null. Show a first name when we have one, otherwise a neutral label. */
function reviewer(r) {
  const first = String(r.author?.full_name || '').trim().split(/\s+/)[0];
  return first || 'Purestance customer';
}

const fmtDate = (d) => {
  const t = new Date(d);
  return isNaN(t) ? '' : t.toLocaleDateString('en-IN', { year: 'numeric', month: 'long', day: 'numeric' });
};

function renderList(listHost, rows) {
  if (!rows.length) {
    listHost.replaceChildren(h('p', 'reviews__empty',
      'No reviews yet. Be the first to share how this piece wears.'));
    return;
  }
  const ul = h('ul', 'reviews__list');
  ul.setAttribute('role', 'list');
  rows.forEach((r) => {
    const li = h('li', 'review');
    li.append(stars(r.rating));
    if (r.title) li.append(h('p', 'review__title', r.title));
    if (r.body) li.append(h('p', 'review__body', r.body));
    li.append(h('p', 'review__who', `${reviewer(r)} · ${fmtDate(r.created_at)}`));
    ul.append(li);
  });
  listHost.replaceChildren(ul);
}

function field(label, control) {
  const wrap = h('label', 'field');
  wrap.append(h('span', null, label), control);
  return wrap;
}

function buildForm(productId, user, onSent) {
  const form = h('form', 'form rform');
  form.noValidate = true;

  const rating = h('select');
  rating.name = 'rating';
  rating.required = true;
  rating.append(new Option('Choose a rating', ''));
  [5, 4, 3, 2, 1].forEach((n) => rating.append(new Option(`${n} star${n > 1 ? 's' : ''}`, String(n))));

  const title = h('input');
  title.type = 'text'; title.name = 'title'; title.maxLength = 120; title.autocomplete = 'off';
  const body = h('textarea');
  body.name = 'body'; body.maxLength = 2000; body.required = true;

  const msg = h('p', 'form__msg');
  msg.setAttribute('role', 'status');
  const btn = h('button', 'btn btn--solid', 'Submit review');
  btn.type = 'submit';

  form.append(field('Rating', rating), field('Title (optional)', title),
    field('Your review', body), btn, msg);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    msg.textContent = '';
    if (!rating.value) { msg.textContent = 'Please choose a rating.'; return; }
    if (!body.value.trim()) { msg.textContent = 'Please write a few words about the piece.'; return; }
    btn.disabled = true;
    try {
      await reviews.submit({
        productId, userId: user.id, rating: Number(rating.value),
        title: title.value.trim(), body: body.value.trim()
      });
      onSent();
    } catch (err) {
      console.warn('Review submit failed:', err);
      msg.textContent = 'We could not send your review just now. Please try again.';
      btn.disabled = false;
    }
  });
  return form;
}

async function renderForm(formHost, productId) {
  let user = null;
  try { user = await currentUser(); } catch { /* treat as signed out */ }

  if (!user) {
    const p = h('p', 'bag-note');
    const a = h('a', null, 'Sign in');
    a.href = 'account.html';
    a.style.textDecoration = 'underline';
    p.append(a, ' to write a review.');
    formHost.replaceChildren(h('h3', 'section-title', 'Write a review'), p);
    return;
  }
  /* A database trigger forces status='pending', so say so honestly instead of
     implying the review is live. */
  const thanks = () => formHost.replaceChildren(
    h('h3', 'section-title', 'Thank you'),
    h('p', 'bag-note', 'Your review has been received. It will appear here once our team has approved it.'));
  formHost.replaceChildren(
    h('h3', 'section-title', 'Write a review'),
    h('p', 'bag-note', 'Reviews are checked before they are published.'),
    buildForm(productId, user, thanks));
}

/* Returns { avg, count } so the product page can show the summary by the title. */
export async function mountReviews(section, productId) {
  const sum = section.querySelector('[data-reviews-sum]');
  const listHost = section.querySelector('[data-reviews-list]');
  const formHost = section.querySelector('[data-reviews-form]');
  section.hidden = false;

  let rows = [];
  try {
    rows = await reviews.approvedForProduct(productId);
  } catch (err) {
    console.warn('Reviews load failed:', err);
    listHost.replaceChildren(h('p', 'reviews__empty', 'Reviews are unavailable right now.'));
    return null;
  }
  renderList(listHost, rows);
  /* Keep the form independent of the list: a signed-out visitor still sees reviews. */
  renderForm(formHost, productId).catch((e) => console.warn('Review form failed:', e));

  if (!rows.length) return { avg: 0, count: 0 };
  const avg = rows.reduce((s, r) => s + r.rating, 0) / rows.length;
  sum.textContent = `${avg.toFixed(1)} out of 5 · ${rows.length} review${rows.length === 1 ? '' : 's'}`;
  sum.hidden = false;
  return { avg, count: rows.length };
}

export { stars };
