/* ------------------------------------------------------------------
   Search, in the header, on every page.

   A standard part of the shop, not part of any sale: it is here when
   there is a campaign running and here when there is not, and it looks
   the same either way.

   Three decisions worth stating.

   1. It opens as a panel under the header rather than a page of its
      own. Searching is something you do on the way somewhere, and
      losing the page you were on to do it is a poor trade. Enter still
      takes you to the full shop listing for the term, which is the
      page that can filter and sort.

   2. Results are products only. A shopper typing in a search box on a
      clothes shop wants a piece, not a policy page, and a list that
      mixes the two makes the piece harder to find.

   3. The typing is debounced and every reply is checked against the
      request that asked for it, so a slow answer to an old keystroke
      can never overwrite a fast answer to a new one. That is the
      failure that makes a search box feel broken.
------------------------------------------------------------------- */
import { products } from './db.js';
import { esc, imageOf, inStock, saleOff, salePriceOf, headlinePrice } from './storefront.js';
import { money } from './config.js';

const QUIET = 220;        /* keystrokes settle before we ask */
const MAX = 6;            /* a panel, not a results page */

let panel = null;
let input = null;
let listEl = null;
let openBtn = null;
let ticket = 0;
let lastTerm = '';
let timer = 0;

function icon() {
  return '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" ' +
    'stroke="currentColor" stroke-width="1.4" aria-hidden="true">' +
    '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.6-3.6"/></svg>';
}

/* ---- rendering --------------------------------------------------- */
function row(p) {
  const pct = saleOff(p.id);
  /* The cheapest size that can actually be bought -- the same figure
     the card and the product page quote, and the one the order will be
     written for. base_price is a different column and often a
     different number. */
  const head = headlinePrice(p).price;
  const price = pct > 0
    ? `<span class="srch__now">${esc(money.format(salePriceOf(head, pct)))}</span> ` +
      `<s>${esc(money.format(head))}</s>`
    : esc(money.format(head));
  const sold = (p.variants || []).length > 0 && !inStock(p);

  return `<a class="srch__hit" href="product.html?slug=${encodeURIComponent(p.slug)}">` +
    `<img src="${esc(imageOf(p))}" alt="" loading="lazy" decoding="async" width="48" height="60">` +
    '<span class="srch__hit-body">' +
      `<span class="srch__hit-type">${esc(p.category?.name || '')}</span>` +
      `<span class="srch__hit-name">${esc(p.title)}</span>` +
    '</span>' +
    `<span class="srch__hit-price">${price}` +
      (sold ? '<span class="srch__hit-sold">Sold out</span>' : '') +
    '</span></a>';
}

function say(html) { listEl.innerHTML = html; }

function renderResults(term, rows) {
  if (!rows.length) {
    say('<p class="srch__none">Nothing matches &ldquo;' + esc(term) + '&rdquo;.<br>' +
        '<a href="shop.html">Browse the whole collection</a></p>');
    return;
  }
  const shown = rows.slice(0, MAX);
  say(shown.map(row).join('') +
    (rows.length > shown.length
      ? `<a class="srch__all" href="shop.html?q=${encodeURIComponent(term)}">` +
        `See all ${rows.length} results <span aria-hidden="true">&rarr;</span></a>`
      : `<a class="srch__all" href="shop.html?q=${encodeURIComponent(term)}">` +
        'Open this search in the shop <span aria-hidden="true">&rarr;</span></a>'));
}

/* ---- the search itself ------------------------------------------- */
async function run(term) {
  const mine = ++ticket;
  if (!term) { say(''); return; }

  say('<p class="srch__busy">Searching&hellip;</p>');
  let rows = [];
  try {
    rows = await products.list({ status: 'active', search: term, limit: 40 });
  } catch (err) {
    if (mine !== ticket) return;
    say('<p class="srch__none">We could not search just now. ' +
        '<a href="shop.html">Browse the collection</a> instead.</p>');
    return;
  }
  /* A slow answer to an old keystroke must never land on top of a
     fast answer to a new one. */
  if (mine !== ticket) return;
  renderResults(term, rows || []);
}

function onType() {
  const term = input.value.trim();
  if (term === lastTerm) return;
  lastTerm = term;
  clearTimeout(timer);
  if (!term) { ticket++; say(''); return; }
  timer = setTimeout(() => run(term), QUIET);
}

/* ---- open / close ------------------------------------------------ */
function open() {
  if (!panel || panel.classList.contains('is-open')) return;
  panel.classList.add('is-open');
  panel.removeAttribute('inert');
  openBtn.setAttribute('aria-expanded', 'true');
  document.documentElement.classList.add('srch-open');
  input.focus();
  input.select();
}

function close() {
  if (!panel || !panel.classList.contains('is-open')) return;
  panel.classList.remove('is-open');
  /* inert rather than hidden: the panel keeps its height for the
     closing transition, and nothing inside it can be tabbed to while
     it is on its way out. */
  panel.setAttribute('inert', '');
  openBtn.setAttribute('aria-expanded', 'false');
  document.documentElement.classList.remove('srch-open');
  clearTimeout(timer);
  ticket++;
  openBtn.focus();
}

function submit() {
  const term = input.value.trim();
  if (!term) return;
  location.href = 'shop.html?q=' + encodeURIComponent(term);
}

/* ---- mount ------------------------------------------------------- */
function mount() {
  const header = document.querySelector('.site-header');
  if (!header || document.querySelector('[data-search-open]')) return;

  openBtn = document.createElement('button');
  openBtn.type = 'button';
  openBtn.className = 'hdr-search';
  openBtn.setAttribute('data-search-open', '');
  openBtn.setAttribute('aria-label', 'Search');
  openBtn.setAttribute('aria-expanded', 'false');
  openBtn.setAttribute('aria-controls', 'site-search');
  openBtn.innerHTML = icon();

  /* Beside the bag, before it: the bag is the end of the row on every
     page and should stay there. */
  const bag = header.querySelector('#open-bag');
  if (bag) header.insertBefore(openBtn, bag);
  else header.appendChild(openBtn);

  panel = document.createElement('div');
  panel.className = 'srch';
  panel.id = 'site-search';
  panel.setAttribute('inert', '');
  panel.innerHTML =
    '<div class="srch__inner">' +
      '<form class="srch__form" role="search" novalidate>' +
        '<span class="srch__icon" aria-hidden="true">' + icon() + '</span>' +
        '<input class="srch__input" type="search" name="q" autocomplete="off" ' +
          'placeholder="Search the collection" aria-label="Search the collection" ' +
          'enterkeyhint="search">' +
        '<button class="srch__close" type="button" aria-label="Close search">&times;</button>' +
      '</form>' +
      '<div class="srch__list" role="region" aria-live="polite" aria-label="Search results"></div>' +
    '</div>';

  header.insertAdjacentElement('afterend', panel);

  input = panel.querySelector('.srch__input');
  listEl = panel.querySelector('.srch__list');

  openBtn.addEventListener('click', () => {
    panel.classList.contains('is-open') ? close() : open();
  });
  panel.querySelector('.srch__close').addEventListener('click', close);
  panel.querySelector('.srch__form').addEventListener('submit', (e) => {
    e.preventDefault(); submit();
  });
  input.addEventListener('input', onType);

  /* Escape closes it from anywhere; a click outside does too, but a
     click inside the panel or on the button must not. */
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && panel.classList.contains('is-open')) close();
  });
  document.addEventListener('pointerdown', (e) => {
    if (!panel.classList.contains('is-open')) return;
    if (panel.contains(e.target) || openBtn.contains(e.target)) return;
    close();
  });

  /* Arriving on the shop with a term already in the address: show it,
     so the box agrees with the page. */
  if (location.pathname.endsWith('shop.html')) {
    const q = new URLSearchParams(location.search).get('q');
    if (q) { input.value = q; lastTerm = q; }
  }
}

/* chrome.js builds the header; it may not have run yet. */
if (document.querySelector('.site-header')) mount();
else if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', mount, { once: true });
} else {
  mount();
}
