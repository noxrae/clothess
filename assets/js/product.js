/* ------------------------------------------------------------------
   Product detail, backed by Supabase (products.bySlug).
------------------------------------------------------------------- */
import { looks } from './db.js';
import { mountReviews, stars } from './reviews.js';
import { mountWishlistButton } from './wishlist.js';
import { mountSizeGuide } from './size-chart.js';
import {
  products, esc, sortedImages, safeSrc, priceHTML, buildPurchase,
  productCard, showState, showError
} from './storefront.js';

const slug = new URLSearchParams(location.search).get('slug');
const pdp = document.querySelector('[data-pdp]');
const missing = document.querySelector('[data-pdp-missing]');
const crumb = document.querySelector('[data-crumb]');
const alsoSec = document.querySelector('[data-also]');
const alsoGrid = document.querySelector('[data-also-grid]');

function notFound() {
  pdp.hidden = true;
  missing.hidden = false;
  crumb.textContent = 'Not found';
  document.title = 'Piece not found';
  showState(missing, {
    title: 'That piece could not be found',
    text: 'It may have been removed or the link may be incorrect.',
    action: { label: 'Back to the shop', href: 'shop.html' }
  });
}

function paragraphs(text) {
  return String(text || '').split(/\n{2,}/).map((s) => s.trim()).filter(Boolean)
    .map((s) => `<p>${esc(s).replace(/\n/g, '<br>')}</p>`).join('');
}

function render(p) {
  const imgs = sortedImages(p);
  const first = imgs[0];
  document.title = p.seo_title || p.title;
  const meta = document.querySelector('meta[name="description"]');
  if (meta) meta.content = p.seo_description || p.short_description || 'Product detail.';
  crumb.textContent = p.title;

  const details = [
    ['Material', p.material], ['Fit', p.fit_notes], ['Care', p.care_instructions]
  ].filter(([, v]) => v && String(v).trim());

  pdp.classList.remove('pdp--loading');
  pdp.removeAttribute('aria-busy');
  pdp.innerHTML =
    '<div class="pdp__media-col">' +
      '<div class="pdp__media">' +
        `<img data-main alt="${esc(first?.alt || p.title)}" src="${esc(safeSrc(first?.url))}" width="800" height="1000">` +
      '</div>' +
      (imgs.length > 1 ? '<div class="pdp__thumbs" role="group" aria-label="Product images"></div>' : '') +
    '</div>' +
    '<div class="pdp__info">' +
      `<p class="pdp__type">${esc(p.category?.name || '')}</p>` +
      `<h1 class="pdp__name">${esc(p.title)}</h1>` +
      '<a class="pdp__rating" href="#reviews" data-rating hidden></a>' +
      `<p class="pdp__price">${priceHTML(p.base_price, p.compare_at_price)}</p>` +
      (p.short_description ? `<p class="pdp__blurb">${esc(p.short_description)}</p>` : '') +
      '<div data-buy></div>' +
      (p.description ? `<div class="pdp__desc">${paragraphs(p.description)}</div>` : '') +
      (details.length
        ? '<dl class="pdp__meta">' + details.map(([k, v]) =>
            `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('') + '</dl>' : '') +
    '</div>';

  pdp.querySelector('[data-buy]').appendChild(buildPurchase(p));
  /* Not awaited: a slow auth/wishlist lookup must never delay the page. */
  mountWishlistButton(pdp.querySelector('[data-buy]'), p.id);
  /* Nor a size chart. A garment that does not fit is the commonest
     reason one comes back, so the measurements belong beside the size
     buttons — but not at the cost of the page appearing. */
  mountSizeGuide(pdp.querySelector('[data-buy]'), p);

  const main = pdp.querySelector('[data-main]');
  const thumbs = pdp.querySelector('.pdp__thumbs');
  if (thumbs) {
    imgs.forEach((im, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pdp__thumb';
      b.setAttribute('aria-label', `Show image ${i + 1}`);
      b.setAttribute('aria-pressed', i === 0 ? 'true' : 'false');
      b.innerHTML = `<img src="${esc(safeSrc(im.url))}" alt="" width="120" height="150" loading="lazy">`;
      b.addEventListener('click', () => {
        main.src = safeSrc(im.url);
        main.alt = im.alt || p.title;
        Array.from(thumbs.children).forEach((x) => x.setAttribute('aria-pressed', x === b ? 'true' : 'false'));
      });
      thumbs.appendChild(b);
    });
  }
}

async function completeTheLook(p) {
  try {
    const rows = await looks.list({ publishedOnly: true });
    const mates = new Map();
    const lookNames = [];
    rows.forEach((l) => {
      const lps = l.look_products || [];
      if (!lps.some((lp) => lp.product && lp.product.id === p.id)) return;
      lookNames.push(l);
      lps.forEach((lp) => {
        if (lp.product && lp.product.id !== p.id) mates.set(lp.product.id, lp.product);
      });
    });
    if (!mates.size) return;
    [...mates.values()].slice(0, 4).forEach((m, i) => {
      /* look rows carry a trimmed product; card needs only these fields */
      alsoGrid.appendChild(productCard({ ...m, category: null, variants: [] }, i));
    });
    const head = alsoSec.querySelector('.section-title');
    const l = lookNames[0];
    const link = document.createElement('a');
    link.className = 'pdp__looklink';
    link.href = 'look.html?slug=' + encodeURIComponent(l.slug);
    link.textContent = `See the full look: ${l.name}`;
    head.after(link);
    alsoSec.hidden = false;
  } catch (err) {
    console.warn('Complete the look failed:', err);
  }
}

async function showReviews(p) {
  const section = document.querySelector('[data-reviews]');
  const res = await mountReviews(section, p.id);
  const link = pdp.querySelector('[data-rating]');
  if (!res || !res.count || !link) return;
  link.append(stars(res.avg), Object.assign(document.createElement('span'), {
    textContent: `${res.avg.toFixed(1)} (${res.count})`
  }));
  link.hidden = false;
}

async function main() {
  if (!slug) { notFound(); return; }
  try {
    const p = await products.bySlug(slug);
    if (!p || p.status !== 'active') { notFound(); return; }
    render(p);
    completeTheLook(p);
    showReviews(p);
  } catch (err) {
    console.warn('Product load failed:', err);
    pdp.hidden = true;
    missing.hidden = false;
    showError(missing, () => { missing.hidden = true; pdp.hidden = false; main(); });
  }
}

main();
