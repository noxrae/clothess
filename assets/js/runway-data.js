/* ------------------------------------------------------------------
   Home runway data bridge.
   Reads published looks from Supabase, builds window.RUNWAY_CATALOG in
   the exact shape runway.js expects, and only THEN imports runway.js so
   the <runway-section> custom element defines itself with data in place.

   Getting that data used to mean three network round trips one after
   another -- the looks, then every product in them, then the pricing
   rule -- before a single model appeared. On a phone that is about
   three seconds of empty page, paid again every time the shopper came
   back to the home page from anywhere else.

   Two changes: the pricing rule is fetched alongside the looks instead
   of after them, and the finished catalog is kept in localStorage for a
   few minutes. A return visit inside that window renders from the cache
   at once and refreshes quietly behind it.
------------------------------------------------------------------- */
import { looks, products, settings } from './db.js';
import { productToItem, safeSrc } from './storefront.js';
import { ensureCatalog, registerItems } from './catalog-cache.js';

const section = document.getElementById('runway');
const empty = document.querySelector('[data-home-empty]');

const CACHE_KEY = 'purestance-runway-cache-v1';
const TTL = 10 * 60 * 1000;          /* long enough to help, short enough to stay honest */

function showEmpty(title, text) {
  if (section) { section.hidden = true; section.style.display = 'none'; }
  if (!empty) return;
  empty.querySelector('[data-empty-title]').textContent = title;
  empty.querySelector('[data-empty-text]').textContent = text;
  empty.hidden = false;
}

/* ---------- cache ----------
   Only ever a copy of what the database already served this browser, so
   it carries nothing private. Validated on the way back in all the same:
   it is localStorage, and a half-written or hand-edited entry must fall
   back to the network rather than render nonsense. */
function looksValid(c) {
  return c && typeof c === 'object' &&
    Number.isFinite(c.at) && Date.now() - c.at < TTL &&
    Array.isArray(c.items) && c.items.length &&
    Array.isArray(c.looks) && c.looks.length &&
    c.items.every((it) => it && typeof it.id === 'string' && typeof it.name === 'string' &&
      Number.isFinite(it.price) && Array.isArray(it.variants)) &&
    c.looks.every((l) => l && typeof l.key === 'string' && Array.isArray(l.products) &&
      l.products.length && l.products.every((p) => typeof p === 'string'));
}

function readCache() {
  try {
    const c = JSON.parse(localStorage.getItem(CACHE_KEY));
    return looksValid(c) ? c : null;
  } catch (e) { return null; }
}

function writeCache(items, mapped, pct) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({
      at: Date.now(), items, looks: mapped, pct: Number(pct) || 0
    }));
  } catch (e) { /* private mode or quota: the page still works, just not fast */ }
}

/* ---------- install ---------- */
function install(items, mapped, pct) {
  const cat = registerItems(items);
  Object.assign(cat, {
    source: 'index.html',
    assetBase: '',
    sectionId: 'runway',
    idPrefix: 'purestance-runway',
    looks: mapped
  });
  cat.byId = Object.assign({}, cat.byId,
    Object.fromEntries(items.map((it) => [it.id, it])));

  if (window.SITE && window.SITE.runway) window.SITE.runway.bundlePercent = Number(pct) || 0;

  /* Tapping the model opens the look page instead of runway's lightbox.
     Capture phase, so it runs before runway.js's own click router. */
  section.addEventListener('click', (e) => {
    const z = e.target.closest && e.target.closest('[data-rw-zoom]');
    if (!z) return;
    const hero = z.closest('[data-rw-hero]');
    const lk = hero && mapped[parseInt(hero.getAttribute('data-index'), 10)];
    if (!lk) return;
    e.stopPropagation();
    e.preventDefault();
    location.href = 'look.html?slug=' + encodeURIComponent(lk.slug);
  }, true);
}

/* ---------- fetch ---------- */
async function fetchAll() {
  /* The pricing rule depends on nothing here, so it goes out with the
     looks rather than waiting in line behind them and their products. */
  const pricingP = settings.get('pricing').catch(() => null);
  const rows = await looks.list({ publishedOnly: true });

  /* A look needs at least one resolvable product to be worth showing. */
  const usable = rows.filter((l) => (l.look_products || []).some((lp) => lp.product));
  if (!usable.length) return null;

  /* looks.list() has no variants/options, so fetch each product once. */
  const ids = [...new Set(usable.flatMap((l) => l.look_products.filter((lp) => lp.product)
    .map((lp) => lp.product.id)))];
  const full = await Promise.all(ids.map((id) => products.get(id).catch(() => null)));
  const items = full.filter((p) => p && p.status === 'active').map(productToItem);
  const byId = Object.fromEntries(items.map((it) => [it.id, it]));

  const mapped = usable.map((l) => {
    const lps = l.look_products.filter((lp) => lp.product && byId[lp.product.id]);
    return {
      key: l.id,
      slug: l.slug,
      name: l.name,
      description: l.description || '',
      image: safeSrc(l.model_image_640),
      image1080: safeSrc(l.model_image_1080),
      products: lps.map((lp) => lp.product.id),
      tags: lps.map((lp) => lp.tag_label || null),
      pins: lps.map((lp) => ({ left: Number(lp.pin_left), top: Number(lp.pin_top) }))
    };
  }).filter((l) => l.products.length);

  if (!mapped.length) return null;

  const pricing = await pricingP;
  const pct = Number(pricing?.look_bundle_percent) || 0;
  return { items, mapped, pct };
}

/* ---------- boot ---------- */
ensureCatalog();

(async function boot() {
  const cached = readCache();

  if (cached) {
    install(cached.items, cached.looks, cached.pct);
    await import('./runway.js');
    /* Refresh for the next visit. Nothing on screen is rebuilt: swapping
       the models out from under someone mid-swipe would be worse than a
       few minutes of slightly old copy. */
    fetchAll().then((fresh) => {
      if (fresh) writeCache(fresh.items, fresh.mapped, fresh.pct);
    }).catch(() => {});
    return;
  }

  let data = null;
  try {
    data = await fetchAll();
  } catch (err) {
    console.warn('Runway data failed to load:', err);
    showEmpty('We could not load the collection', 'Please refresh the page in a moment.');
    return;
  }

  if (!data) {
    showEmpty('The next collection is on its way',
      'New looks are being styled. In the meantime, browse everything we have.');
    return;
  }

  install(data.items, data.mapped, data.pct);
  writeCache(data.items, data.mapped, data.pct);
  await import('./runway.js');
})();
