/* ------------------------------------------------------------------
   Catalog registry + bag cache (no imports, no network).

   bag.js and runway.js both read window.RUNWAY_CATALOG, and the bag only
   knows integer variant ids. This module owns that object:
     - registerItems()  merges Supabase-backed items into it
     - remember()       stores items the shopper added to the bag, so the
                        cart page / bag dialog can rebuild them later
   It must load before bag.js (script order in each page).
------------------------------------------------------------------- */
const KEY = 'purestance-catalog-cache-v1';
const MAX = 40;

export function ensureCatalog() {
  if (!window.RUNWAY_CATALOG) {
    window.RUNWAY_CATALOG = {
      source: 'shop.html', assetBase: '', sectionId: 'runway',
      idPrefix: 'purestance-runway', looks: [], items: [], byId: {}
    };
  }
  return window.RUNWAY_CATALOG;
}

export function registerItems(items) {
  const c = ensureCatalog();
  (items || []).forEach((it) => {
    if (!it || !it.id) return;
    if (c.byId[it.id]) {
      const i = c.items.findIndex((x) => x.id === it.id);
      if (i > -1) c.items[i] = it;
    } else {
      c.items.push(it);
    }
    c.byId[it.id] = it;
  });
  return c;
}

function valid(it) {
  return it && typeof it.id === 'string' && typeof it.name === 'string' &&
    Number.isFinite(it.price) && it.price >= 0 && Array.isArray(it.variants) &&
    it.variants.every((v) => typeof v.id === 'string' && typeof v.a === 'boolean' &&
      Array.isArray(v.o) && v.o.every((o) => typeof o === 'string'));
}

function read() {
  try {
    const r = JSON.parse(localStorage.getItem(KEY));
    return r && typeof r === 'object' && !Array.isArray(r) ? r : {};
  } catch (e) { return {}; }
}

export function remember(item) {
  try {
    const all = read();
    delete all[item.id];
    all[item.id] = item;
    const ids = Object.keys(all);
    ids.slice(0, Math.max(0, ids.length - MAX)).forEach((k) => delete all[k]);
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch (e) { /* private mode: the bag still works for this page view */ }
}

/* Runs on import so the cart page has items before bag.js renders. */
ensureCatalog();
registerItems(Object.values(read()).filter(valid));

/* bag.js is a classic script and cannot import, so hand it the one thing
   it needs. Anything that reaches the bag is remembered here, whichever
   page put it there. Before this only the product page called remember(),
   so a piece added from the runway sat in the bag with nothing on the
   cart page able to look it up: the header counted it and the cart
   showed an empty list. */
window.PurestanceCatalog = { remember, registerItems, ensureCatalog };
