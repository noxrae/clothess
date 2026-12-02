/* ------------------------------------------------------------------
   Home runway data bridge.
   Reads published looks from Supabase, builds window.RUNWAY_CATALOG in
   the exact shape runway.js expects, and only THEN imports runway.js so
   the <runway-section> custom element defines itself with data in place.
------------------------------------------------------------------- */
import { looks, products, settings } from './db.js';
import { productToItem, safeSrc } from './storefront.js';
import { ensureCatalog, registerItems } from './catalog-cache.js';

const section = document.getElementById('runway');
const empty = document.querySelector('[data-home-empty]');

function showEmpty(title, text) {
  if (section) { section.hidden = true; section.style.display = 'none'; }
  if (!empty) return;
  empty.querySelector('[data-empty-title]').textContent = title;
  empty.querySelector('[data-empty-text]').textContent = text;
  empty.hidden = false;
}

async function main() {
  const rows = await looks.list({ publishedOnly: true });

  /* A look needs at least one resolvable product to be worth showing. */
  const usable = rows.filter((l) => (l.look_products || []).some((lp) => lp.product));
  if (!usable.length) {
    showEmpty('The next collection is on its way',
      'New looks are being styled. In the meantime, browse everything we have.');
    return;
  }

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

  if (!mapped.length) {
    showEmpty('The next collection is on its way',
      'New looks are being styled. In the meantime, browse everything we have.');
    return;
  }

  const cat = registerItems(items);
  Object.assign(cat, {
    source: 'index.html',
    assetBase: '',
    sectionId: 'runway',
    idPrefix: 'purestance-runway',
    looks: mapped
  });
  cat.byId = Object.assign({}, cat.byId, byId);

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

  /* The bundle percentage the database will actually apply. Pulled in
     before runway.js is imported, so the panel never renders a saving
     that create_pending_order would not honour. */
  try {
    const pricing = await settings.get('pricing');
    const pct = Number(pricing?.look_bundle_percent) || 0;
    if (window.SITE && window.SITE.runway) window.SITE.runway.bundlePercent = pct;
  } catch { /* unreadable: SITE's default of 0 stands, nothing advertised */ }

  await import('./runway.js');
}

ensureCatalog();
main().catch((err) => {
  console.warn('Runway data failed to load:', err);
  showEmpty('We could not load the collection', 'Please refresh the page in a moment.');
});
