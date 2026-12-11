/* ------------------------------------------------------------------
   Look detail: model cut-out with numbered pins, and every pinned
   product as its own purchasable card.
------------------------------------------------------------------- */
import { looks } from './db.js';
import {
  products, esc, safeSrc, imageOf, priceHTMLFor, buildPurchase, showState, showError
} from './storefront.js';
import { SITE_NAME } from './config.js';

/* chrome.js adds the brand to any title that lacks it, but it runs on
   load and this page only learns the look's name after the fetch comes
   back -- so by the time the title is set, nothing is left to add it.
   Hence the brand goes on here, as product.js already does. */
const titled = (name) => `${name} | ${SITE_NAME}`;

const slug = new URLSearchParams(location.search).get('slug');
const host = document.querySelector('[data-look]');
const crumb = document.querySelector('[data-crumb]');

function notFound() {
  crumb.textContent = 'Not found';
  document.title = titled('Look not found');
  host.removeAttribute('aria-busy');
  showState(host, {
    title: 'That look could not be found',
    text: 'It may have been unpublished or the link may be incorrect.',
    action: { label: 'Browse the shop', href: 'shop.html' }
  });
}

function hot(n, on) {
  host.querySelectorAll(`[data-pin="${n}"]`).forEach((p) => p.classList.toggle('is-hot', on));
  host.querySelectorAll(`[data-prod="${n}"]`).forEach((p) => p.classList.toggle('is-hot', on));
}

function render(look, entries) {
  document.title = titled(look.name);
  crumb.textContent = look.name;
  const meta = document.querySelector('meta[name="description"]');
  if (meta && look.description) meta.content = look.description;
  host.removeAttribute('aria-busy');

  const pins = entries.map(({ lp, product }, i) =>
    `<button type="button" class="lk-pin" data-pin="${i + 1}" ` +
    `style="left:${Number(lp.pin_left)}%;top:${Number(lp.pin_top)}%" ` +
    `data-tip="${esc(product.title)}" aria-label="${i + 1}: ${esc(product.title)}">` +
    `<span class="lk-pin__dot">${i + 1}</span></button>`).join('');

  host.innerHTML =
    '<div class="look">' +
      '<div class="look__model-col">' +
        '<div class="look__model">' +
          `<img src="${esc(safeSrc(look.model_image_1080 || look.model_image_640))}" ` +
            `srcset="${esc(safeSrc(look.model_image_640))} 640w, ${esc(safeSrc(look.model_image_1080))} 1080w" ` +
            `sizes="(min-width: 900px) 40vw, 90vw" alt="${esc(look.name)}" width="1080" height="1920">` +
          `<div class="lk-pins">${pins}</div>` +
        '</div>' +
      '</div>' +
      '<div class="look__side">' +
        '<p class="page-kicker">The look</p>' +
        `<h1 class="page-title look__title">${esc(look.name)}</h1>` +
        (look.description ? `<p class="page-sub">${esc(look.description)}</p>` : '') +
        `<p class="look__count">${entries.length} ${entries.length === 1 ? 'piece' : 'pieces'} in this look</p>` +
        '<ol class="look__list" data-list></ol>' +
      '</div>' +
    '</div>';

  const list = host.querySelector('[data-list]');
  entries.forEach(({ lp, product }, i) => {
    const n = i + 1;
    const li = document.createElement('li');
    li.className = 'lk-card';
    li.id = 'piece-' + n;
    li.dataset.prod = String(n);
    li.innerHTML =
      `<a class="lk-card__media" href="product.html?slug=${encodeURIComponent(product.slug)}">` +
        `<img src="${esc(imageOf(product))}" alt="${esc(product.title)}" width="400" height="500" loading="lazy">` +
        `<span class="lk-card__num">${n}</span></a>` +
      '<div class="lk-card__body">' +
        '<p class="pdp__type">' + esc(product.category?.name || '') +
          (lp.tag_label ? ` <span class="lk-card__tag">${esc(lp.tag_label)}</span>` : '') + '</p>' +
        `<h2 class="lk-card__name"><a href="product.html?slug=${encodeURIComponent(product.slug)}">${esc(product.title)}</a></h2>` +
        `<p class="pdp__price">${priceHTMLFor(product)}</p>` +
        (product.short_description ? `<p class="lk-card__blurb">${esc(product.short_description)}</p>` : '') +
        '<div data-buy></div>' +
        `<a class="lk-card__more" href="product.html?slug=${encodeURIComponent(product.slug)}">View details</a>` +
      '</div>';
    li.querySelector('[data-buy]').appendChild(buildPurchase(product));
    li.addEventListener('mouseenter', () => hot(n, true));
    li.addEventListener('mouseleave', () => hot(n, false));
    li.addEventListener('focusin', () => hot(n, true));
    li.addEventListener('focusout', () => hot(n, false));
    list.appendChild(li);
  });

  host.querySelectorAll('.lk-pin').forEach((pin) => {
    const n = pin.dataset.pin;
    pin.addEventListener('click', () => {
      const card = document.getElementById('piece-' + n);
      if (!card) return;
      const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
      card.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' });
      card.classList.add('is-flash');
      setTimeout(() => card.classList.remove('is-flash'), 1800);
    });
    pin.addEventListener('mouseenter', () => hot(n, true));
    pin.addEventListener('mouseleave', () => hot(n, false));
  });
}

async function main() {
  if (!slug) { notFound(); return; }
  try {
    const look = await looks.bySlug(slug);
    if (!look || !look.is_published) { notFound(); return; }

    const lps = (look.look_products || []).filter((lp) => lp.product);
    const full = await Promise.all(lps.map((lp) => products.get(lp.product.id).catch(() => null)));
    const entries = lps.map((lp, i) => ({ lp, product: full[i] }))
      .filter((e) => e.product && e.product.status === 'active');

    if (!entries.length) {
      document.title = titled(look.name);
      crumb.textContent = look.name;
      host.removeAttribute('aria-busy');
      showState(host, {
        title: look.name,
        text: 'The pieces in this look are not available right now.',
        action: { label: 'Browse the shop', href: 'shop.html' }
      });
      return;
    }
    render(look, entries);
  } catch (err) {
    console.warn('Look load failed:', err);
    host.removeAttribute('aria-busy');
    showError(host, () => { host.setAttribute('aria-busy', 'true'); main(); });
  }
}

main();
