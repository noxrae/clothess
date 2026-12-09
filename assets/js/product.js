/* ------------------------------------------------------------------
   Product detail, backed by Supabase (products.bySlug).
------------------------------------------------------------------- */
import { looks } from './db.js';
import { mountReviews, stars } from './reviews.js';
import { mountWishlistButton } from './wishlist.js';
import { mountSizeGuide } from './size-chart.js';
import {
  products, esc, sortedImages, safeSrc, priceHTMLFor, buildPurchase,
  productCard, showState, showError, inStock, loadSale, saleOff, saleRibbon,
  headlinePrice, salePriceOf
} from './storefront.js';
import { setSeo, setProductJsonLd } from './seo.js';
import { SITE_NAME } from './config.js';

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
  /* An seo_title the shop typed is used whole -- it is the field that
     exists so they can overrule this. A plain product name gets the
     brand after it, because "Loki Hoodie" alone tells a search result
     nothing about whose it is. */
  const description = p.seo_description || p.short_description || '';
  setSeo({
    title: p.seo_title || `${p.title} | ${SITE_NAME}`,
    description: description || 'Product detail.',
    image: safeSrc(first?.url) || undefined,
    path: `/product.html?slug=${encodeURIComponent(p.slug || slug)}`
  });

  /* The price Google is shown has to be the price the shop charges:
     the variant's, with any running sale applied, never base_price. */
  const pct = saleOff(p.id);
  const head = headlinePrice(p).price;
  setProductJsonLd({
    name: p.title,
    description,
    images: imgs.map((i) => safeSrc(i.url)).filter(Boolean),
    sku: (p.variants || [])[0]?.sku || undefined,
    price: pct > 0 ? salePriceOf(head, pct) : head,
    inStock: inStock(p),
    category: p.category?.name || undefined
  });

  crumb.textContent = p.title;

  const details = [
    ['Material', p.material], ['Fit', p.fit_notes], ['Care', p.care_instructions]
  ].filter(([, v]) => v && String(v).trim());

  pdp.classList.remove('pdp--loading');
  pdp.removeAttribute('aria-busy');
  /* Out of stock in every size. Say so on the photograph, where the eye
     lands, not only on a button further down -- and buildPurchase()
     refuses the sale regardless of what anyone clicks. */
  const soldOut = (p.variants || []).length > 0 && !inStock(p);

  pdp.innerHTML =
    '<div class="pdp__media-col">' +
      `<div class="pdp__media${soldOut ? ' is-soldout' : ''}">` +
        `<img data-main alt="${esc(first?.alt || p.title)}" src="${esc(safeSrc(first?.url))}" width="800" height="1000">` +
        (soldOut ? '<p class="pdp__soldout" data-soldout>Sold out</p>' : '') +
      '</div>' +
      (imgs.length > 1 ? '<div class="pdp__thumbs" role="group" aria-label="Product images"></div>' : '') +
    '</div>' +
    '<div class="pdp__info">' +
      `<p class="pdp__type">${esc(p.category?.name || '')}</p>` +
      `<h1 class="pdp__name">${esc(p.title)}</h1>` +
      '<a class="pdp__rating" href="#reviews" data-rating hidden></a>' +
      `<p class="pdp__price">${priceHTMLFor(p)}</p>` +
      saleRibbon(p) +
      (saleOff(p.id) > 0
        ? `<p class="pdp__saleline">${Math.round(saleOff(p.id))}% off — the sale price is applied at checkout.</p>`
        : '') +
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
    const buttons = [];
    let at = 0;

    /* One function changes the picture, so the thumbnails, the arrow
       keys and a swipe can never disagree about which image is up. */
    const show = (i) => {
      at = (i + imgs.length) % imgs.length;      // wraps, so back follows front
      const im = imgs[at];
      main.src = safeSrc(im.url);
      main.alt = im.alt || p.title;
      buttons.forEach((b, n) => b.setAttribute('aria-pressed', n === at ? 'true' : 'false'));
      /* Keep the active thumbnail in view: on a phone the strip
         scrolls, and an arrow key could otherwise select something
         off the edge of the screen. */
      try { buttons[at].scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch { /* old browser */ }
    };

    imgs.forEach((im, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pdp__thumb';
      b.setAttribute('aria-label', `Show image ${i + 1} of ${imgs.length}`);
      b.setAttribute('aria-pressed', i === 0 ? 'true' : 'false');
      b.innerHTML = `<img src="${esc(safeSrc(im.url))}" alt="" width="120" height="150" loading="lazy">`;
      b.addEventListener('click', () => show(i));
      buttons.push(b);
      thumbs.appendChild(b);
    });

    /* Arrow keys. Someone comparing the front with the back should not
       have to aim at a small thumbnail for every look. */
    const col = pdp.querySelector('.pdp__media-col');
    col.tabIndex = 0;
    col.setAttribute('role', 'group');
    col.setAttribute('aria-label', `Product images — ${imgs.length} photos, use the arrow keys`);
    col.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      e.preventDefault();
      show(at + (e.key === 'ArrowRight' ? 1 : -1));
    });

    /* Swipe. On a phone the photo is what is under your thumb; the
       thumbnails are an afterthought. Listeners are passive so the
       page never stops scrolling while we make up our mind. */
    let x0 = null, y0 = 0;
    main.addEventListener('touchstart', (e) => {
      const t = e.changedTouches[0];
      x0 = t.clientX; y0 = t.clientY;
    }, { passive: true });
    main.addEventListener('touchend', (e) => {
      if (x0 === null) return;
      const t = e.changedTouches[0];
      const dx = t.clientX - x0;
      const dy = t.clientY - y0;
      x0 = null;
      /* Deliberate and horizontal: a mostly-vertical drag is the
         shopper scrolling the page, not changing the picture. */
      if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.5) {
        show(at + (dx < 0 ? 1 : -1));
      }
    }, { passive: true });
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
    /* Both at once. A sale that cannot be read is not a reason to
       withhold the product -- it just shows its usual price, which is
       the price the database would charge anyway. */
    const [p] = await Promise.all([
      products.bySlug(slug),
      loadSale().catch(() => ({}))
    ]);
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
