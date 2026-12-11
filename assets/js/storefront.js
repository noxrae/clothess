/* ------------------------------------------------------------------
   Shared storefront helpers: Supabase product -> bag-compatible item,
   cards, and the size picker + add-to-bag widget used by the product
   page and the look page.
------------------------------------------------------------------- */
import { products } from './db.js';
import { money } from './config.js';
import { escapeHtml as esc } from './sb.js';
import { registerItems, remember } from './catalog-cache.js';

export { money, esc, products };
import { campaigns } from './db.js';

export const PLACEHOLDER = 'data:image/svg+xml;utf8,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 500"><rect width="400" height="500" fill="#efeeec"/>' +
  '<path d="M150 190h100l30 40-30 14v120H150V244l-30-14z" fill="none" stroke="#c8c8c8" stroke-width="2"/></svg>');

export function safeSrc(u) {
  if (!u) return PLACEHOLDER;
  try {
    const x = new URL(u, location.href);
    return x.protocol === 'http:' || x.protocol === 'https:' ? x.href : PLACEHOLDER;
  } catch (e) { return PLACEHOLDER; }
}

export const sortedImages = (p) => [...(p.images || [])].sort(
  (a, b) => (Number(b.is_primary) - Number(a.is_primary)) || (a.position - b.position));

export const imageOf = (p) => safeSrc(sortedImages(p)[0]?.url);

/* ---- integer variant ids -------------------------------------------
   bag.js only accepts safe integers. A uuid string is hashed to two
   FNV-1a words packed into 53 bits; the uuid is kept on the variant. */
function fnv(str, seed) {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h;
}
export function numericId(uuid) {
  return (fnv(uuid, 2166136261) >>> 11) * 4294967296 + fnv(uuid, 0x9747b28c);
}

export const isSellable = (v) => v.is_active !== false && v.stock_quantity > 0;

/* What one size costs.

   The server prices an order from product_variants.price and nothing
   else, so that is the only figure the shop is allowed to quote.
   products.base_price is the default a new variant starts from; it is
   not kept in step afterwards, and a shop that edits variant prices
   ends up with a base_price that is simply a different number. Quoting
   it meant the bag, the cart and the checkout all promised one total
   and the order was written for another. */
const priceOfVariant = (v, p) => {
  const n = Number(v && v.price);
  return n > 0 ? n : (Number(p && p.base_price) || 0);
};

/* The one price a card or the PDP heading can show for a product that
   may have several. The cheapest size somebody can actually buy, so the
   figure on the card is always a figure they can reach; sold-out sizes
   are only considered when nothing is in stock, and base_price is left
   as the last resort for a product with no variants at all. */
export function headlinePrice(p) {
  /* Read off the variants rather than through sizeModel, because the
     lighter selects behind search, the shop grid, a campaign and the
     lookbook ask for variant prices without the options that pair them
     to a size. The price is the part every one of them needs. */
  const vs = p.variants || [];
  const live = vs.filter(isSellable);
  const pick = (live.length ? live : vs)
    .map((v) => ({ price: priceOfVariant(v, p), compare: Number(v.compare_at_price) || 0 }))
    .filter((x) => x.price > 0)
    .sort((a, b) => a.price - b.price)[0];
  if (!pick) {
    return { price: Number(p.base_price) || 0, compare: Number(p.compare_at_price) || 0 };
  }
  return { price: pick.price, compare: pick.compare || Number(p.compare_at_price) || 0 };
}

/** Normalises the first option into [{value, variantId, available, stock, price, compareAt}]. */
export function sizeModel(p) {
  const opts = [...(p.options || [])].sort((a, b) => a.position - b.position);
  const variants = [...(p.variants || [])].sort((a, b) => a.position - b.position);
  const opt = opts[0];
  if (!opt) {
    return {
      optionName: 'Size',
      sizes: variants.slice(0, 1).map((v) => ({
        value: 'One size', variantId: v.id, available: isSellable(v),
        stock: v.stock_quantity, price: priceOfVariant(v, p),
        compareAt: Number(v.compare_at_price) || 0
      }))
    };
  }
  const values = [...(opt.values || [])].sort((a, b) => a.position - b.position);
  const sizes = [];
  values.forEach((val) => {
    const v = variants.find((x) => (x.option_values || []).some((o) => o.option_value_id === val.id));
    if (v) {
      sizes.push({
        value: val.value, variantId: v.id, available: isSellable(v),
        stock: v.stock_quantity, price: priceOfVariant(v, p),
        compareAt: Number(v.compare_at_price) || 0
      });
    }
  });
  return { optionName: opt.name || 'Size', sizes };
}

/** Shape bag.js and runway.js expect. */
export function productToItem(p) {
  const sm = sizeModel(p);
  const catName = p.category?.name || '';
  return {
    id: p.id,
    name: p.title,
    type: '',
    vendor: catName,
    category: catName,
    blurb: p.short_description || '',
    price: headlinePrice(p).price,
    image: imageOf(p),
    imageH: 500,
    sheetH: 200,
    optionName: sm.optionName,
    sizes: sm.sizes.map((s) => s.value),
    /* `p` is the size's own price. The bag quotes from it, so a
       product whose sizes are priced apart is quoted correctly rather
       than at whichever one the headline happened to pick.

       `s` is how many of that size are left. The bag needs it to stop
       the stepper above what the shop can actually send: without it
       the cart happily counted to 20 and the shopper only found out at
       checkout, when the server refused the order. */
    variants: sm.sizes.map((s) => ({
      id: s.variantId, a: s.available, o: [s.value], uuid: s.variantId,
      p: s.price, s: Number(s.stock) || 0
    })),
    url: 'product.html?slug=' + encodeURIComponent(p.slug)
  };
}

export const inStock = (p) => (p.variants || []).some((v) => v.stock_quantity > 0);

export function priceHTML(price, compare) {
  const base = `<span class="price__now">${esc(money.format(Number(price) || 0))}</span>`;
  return compare && Number(compare) > Number(price)
    ? `${base} <s class="price__was">${esc(money.format(Number(compare)))}</s>` : base;
}

/* ---- a sale that is running right now -------------------------------
   One read fills this map (product id -> percent off) and every grid on
   the site then draws the sale price without each page having to know
   that sales exist.

   What is drawn here is a quotation, never a promise. The price that is
   actually charged is recomputed inside the database at the moment the
   order is created, so a tab left open past the end of a sale cannot
   buy at the old price -- and an empty map, which is also what a failed
   read leaves behind, simply shows the usual prices. Failing towards
   full price is the only safe direction for this to fail in.
--------------------------------------------------------------------- */
/* Kept on the window, not in a module variable, because bag.js,
   cart.js and runway.js are classic scripts that cannot import this
   file and must quote the same prices these cards do. One map, one
   source, whichever script asks. */
export function setSaleMap(m) { window.PurestanceSale = m || {}; }
export const saleOff = (id) => Number((window.PurestanceSale || {})[id]) || 0;

/* The sale's own mark -- its name and colours -- kept beside the
   percentages and filled from the same read. A piece carries it only
   while the campaign that put it there is being served, so when the
   sale ends the mark is simply not in the next answer and the card
   draws without it. There is no "remove the badge" step to forget. */
export function setBadgeMap(m) { window.PurestanceSaleBadge = m || {}; }
export const saleBadge = (id) => (window.PurestanceSaleBadge || {})[id] || null;

/* The accent is the admin's to pick but ends up behind white text, so
   it is darkened until that is readable. Same rule as the campaign
   page; unreadable is not a choice anybody is making on purpose. */
export function readableAccent(v) {
  const raw = String(v || '').trim();
  if (!/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(raw)) return '#8a1c1c';
  let h = raw.slice(1);
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  let rgb = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  const lum = (c) => {
    const t = c.map((v2) => {
      v2 /= 255;
      return v2 <= 0.03928 ? v2 / 12.92 : Math.pow((v2 + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * t[0] + 0.7152 * t[1] + 0.0722 * t[2];
  };
  let guard = 0;
  while (lum(rgb) > 0.18 && guard++ < 40) {
    rgb = rgb.map((c) => Math.max(0, Math.round(c * 0.92)));
  }
  return '#' + rgb.map((c) => c.toString(16).padStart(2, '0')).join('');
}

/* Load the running sale -- prices and marks together. Both come from
   one memoised read, so every page that wants them pays for one
   request however many times it asks. A failure leaves the usual
   prices and no marks, which is the safe way round and is also
   exactly what "no sale is running" looks like. */
export async function loadSale() {
  const [pct, badge] = await Promise.all([
    campaigns.liveDiscounts(), campaigns.liveBadges()
  ]);
  setSaleMap(pct);
  setBadgeMap(badge);
  return pct;
}

/* The ribbon a piece wears while it is in a sale. Deliberately the
   sale's NAME rather than only a number: "25% off" says what the
   bargain is, the name says which drop it belongs to, and on a
   collection built around one it is the name people are looking for. */
/* The pipe in a sale's title is an instruction to the themed hero --
   set this half in metal, that half in the drop's colour. Everywhere
   else it is punctuation nobody typed on purpose, so it comes out as
   the space it stands for. */
export const saleName = (t) => String(t || '').replace(/\s*\|\s*/, ' ').trim();

export function saleRibbon(p) {
  const b = saleBadge(p.id);
  if (!b) return '';
  return `<a class="sale-ribbon" href="campaign.html?sale=${encodeURIComponent(b.slug)}"` +
    ` style="--sr-accent:${esc(readableAccent(b.accent))}"` +
    ` data-theme="${esc(b.theme)}">` +
    '<span class="sale-ribbon__mark" aria-hidden="true"></span>' +
    `<span class="sale-ribbon__name">${esc(saleName(b.title))}</span>` +
    (b.percent > 0 ? `<span class="sale-ribbon__off">${Math.round(b.percent)}% off</span>` : '') +
    '</a>';
}
export const salePriceOf = (base, pct) =>
  Math.round((Number(base) || 0) * (1 - pct / 100) * 100) / 100;

/* The price pair for a product, with any running sale applied. */
export function pricePairHTML(productId, price, compare) {
  const pct = saleOff(productId);
  if (pct <= 0) return priceHTML(price, compare);
  /* The price, the flag and the ribbon are one offer, so they are one
     colour. Three shades on a card reads as three different things. */
  const accent = esc(readableAccent(saleBadge(productId)?.accent));
  return `<span class="price__now is-sale" style="--sr-accent:${accent}">${
    esc(money.format(salePriceOf(price, pct)))}</span> ` +
    `<s class="price__was">${esc(money.format(Number(price) || 0))}</s>`;
}

export function priceHTMLFor(p) {
  const { price, compare } = headlinePrice(p);
  return pricePairHTML(p.id, price, compare);
}

export function productCard(p, i = 0) {
  const li = document.createElement('li');
  li.className = 'card';
  li.style.setProperty('--i', String(i));
  const sold = (p.variants || []).length > 0 && !inStock(p);
  li.innerHTML =
    `<a class="card__link" href="product.html?slug=${encodeURIComponent(p.slug)}">` +
      `<span class="card__media"><img src="${esc(imageOf(p))}" alt="${esc(p.title)}" ` +
        `loading="${i < 4 ? 'eager' : 'lazy'}" decoding="async" width="400" height="500">` +
        (sold ? '<span class="card__flag">Sold out</span>'
              : saleOff(p.id) > 0
                /* The flag and the ribbon below the card are the same
                   sale, so they wear the same colour. Two different
                   reds on one card reads as two different offers. */
                ? `<span class="card__flag card__flag--sale" style="--sr-accent:${
                    esc(readableAccent(saleBadge(p.id)?.accent))}">${
                    Math.round(saleOff(p.id))}% off</span>`
                : '') + '</span>' +
      '<span class="card__body">' +
        `<span class="card__type">${esc(p.category?.name || '')}</span>` +
        `<span class="card__name">${esc(p.title)}</span>` +
        `<span class="card__price">${priceHTMLFor(p)}</span>` +
      '</span></a>' + saleRibbon(p);
  return li;
}

/* ---- size picker + add to bag ---------------------------------------
   `product` must be a full product (products.get / bySlug). */
let uid = 0;
export function buildPurchase(product) {
  const item = productToItem(product);
  registerItems([item]);
  const sm = sizeModel(product);
  const host = document.createElement('div');
  host.className = 'buy';
  const gid = 'buy' + (++uid);

  if (!sm.sizes.length) {
    host.innerHTML = '<p class="buy__none">Currently unavailable.</p>';
    return host;
  }

  const anyAvail = sm.sizes.some((s) => s.available);
  const single = sm.sizes.length === 1 && sm.sizes[0].value === 'One size';
  let selected = null;

  host.innerHTML =
    (single ? '' :
      `<fieldset class="pdp__opt"><legend id="${gid}">${esc(sm.optionName)}</legend>` +
      `<div class="pdp__sizes" role="group" aria-labelledby="${gid}"></div></fieldset>`) +
    '<p class="buy__stock" aria-live="polite"></p>' +
    `<button class="pdp__add" type="button">${anyAvail ? 'Add to bag' : 'Sold out'}</button>` +
    '<p class="pdp__msg" role="status" aria-live="polite"></p>';

  const wrap = host.querySelector('.pdp__sizes');
  const stockEl = host.querySelector('.buy__stock');
  const addBtn = host.querySelector('.pdp__add');
  const msg = host.querySelector('.pdp__msg');
  addBtn.disabled = !anyAvail;

  /* The heading shows the cheapest size until one is chosen; after
     that it has to show the chosen one, or a product whose sizes are
     priced apart would quote one figure and charge another.

     Found by walking out from this widget rather than by asking the
     document, because the lookbook puts several of these on one page
     and each must repaint its own card's price, not the first one. */
  function headPriceEl() {
    let node = host.parentNode;
    while (node && node.querySelector) {
      const el = node.querySelector('.pdp__price');
      if (el) return el;
      node = node.parentNode;
    }
    return null;
  }

  function select(s, btn) {
    selected = s;
    host.classList.remove('is-asking');
    if (wrap) Array.from(wrap.children).forEach((x) => x.setAttribute('aria-pressed', x === btn ? 'true' : 'false'));
    stockEl.textContent = s.available && s.stock > 0 && s.stock <= 3 ? `Only ${s.stock} left` : '';
    const headEl = headPriceEl();
    if (headEl && s.price > 0) headEl.innerHTML = pricePairHTML(product.id, s.price, s.compareAt);
    msg.textContent = '';
  }

  sm.sizes.forEach((s) => {
    if (!wrap) return;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'size' + (s.available ? '' : ' size--out');
    b.textContent = s.value;
    /* Frozen until the stock comes back. disabled stops the click, and
       aria-disabled plus the label say why to anyone not looking at the
       colour. */
    b.disabled = !s.available;
    b.setAttribute('aria-pressed', 'false');
    if (!s.available) {
      b.setAttribute('aria-disabled', 'true');
      b.title = 'Sold out — ' + s.value;
      b.setAttribute('aria-label', s.value + ', sold out');
    }
    b.addEventListener('click', () => { if (!s.available) return; select(s, b); });
    wrap.appendChild(b);
  });
  if (single && sm.sizes[0].available) select(sm.sizes[0], null);

  addBtn.addEventListener('click', () => {
    if (!selected) {
      /* Answer the tap where the eye already is: say it, and point at the
         sizes. Without this the only reply was a line of small text under
         the button, and the tap read as broken. */
      msg.textContent = `Please choose a ${sm.optionName.toLowerCase()}.`;
      host.classList.remove('is-asking');
      void host.offsetWidth;            /* restart the nudge on a second tap */
      host.classList.add('is-asking');
      const first = wrap && wrap.querySelector('button:not([disabled])');
      if (first) first.focus({ preventScroll: true });
      return;
    }
    /* Belt and braces: the button is disabled and the sold-out sizes
       cannot be picked, but a sale must never rest on markup alone. */
    if (!selected.available || !(selected.stock > 0)) {
      msg.textContent = `${selected.value} is sold out.`;
      return;
    }
    const bag = window.StylingBag;
    if (!bag) { msg.textContent = 'The bag is unavailable right now.'; return; }
    try {
      bag.add([{ id: selected.variantId, quantity: 1 }]);
      remember(item);
      addBtn.textContent = 'Added to bag';
      addBtn.classList.add('is-added');
      setTimeout(() => { addBtn.textContent = 'Add to bag'; addBtn.classList.remove('is-added'); }, 2000);
    } catch (e) { msg.textContent = e.message; }
  });
  return host;
}

export function showState(host, { title, text, action }) {
  host.innerHTML = '';
  const box = document.createElement('div');
  box.className = 'state';
  const h = document.createElement('p');
  h.className = 'state__title';
  h.textContent = title;
  box.appendChild(h);
  if (text) {
    const t = document.createElement('p');
    t.className = 'state__text';
    t.textContent = text;
    box.appendChild(t);
  }
  if (action) {
    const a = document.createElement(action.href ? 'a' : 'button');
    a.className = 'btn';
    a.textContent = action.label;
    if (action.href) a.href = action.href;
    else { a.type = 'button'; a.addEventListener('click', action.onClick); }
    box.appendChild(a);
  }
  host.appendChild(box);
}

export function showError(host, retry) {
  showState(host, {
    title: 'We could not load this right now',
    text: 'Please check your connection and try again.',
    action: { label: 'Try again', onClick: retry }
  });
}
