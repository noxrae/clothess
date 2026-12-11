/* ------------------------------------------------------------------
   Catalog registry + bag cache (no imports, no network).

   bag.js and runway.js both read window.RUNWAY_CATALOG, and the bag only
   knows integer variant ids. This module owns that object:
     - registerItems()  merges Supabase-backed items into it
     - remember()       stores items the shopper added to the bag, so the
                        cart page / bag dialog can rebuild them later
   It must load before bag.js (script order in each page).
------------------------------------------------------------------- */
/* v2 drops every item remembered by v1. Those were priced from
   products.base_price and their variants carry no price at all, so a
   returning shopper's remembered bag would go on quoting the old,
   wrong figure until the catalog happened to be re-read. A new key
   throws them away once; they are re-remembered correctly.

   v3 does the same for stock. A v2 item's variants carry no `s`, so
   the cart could not tell five left from twenty and went on letting
   the stepper climb past the stock for a returning shopper until the
   catalog was re-read. The fallback for a missing `s` is deliberately
   the old ceiling rather than zero -- it must never refuse to sell
   something that is in stock -- which is precisely why the stale
   entries have to be discarded rather than tolerated. */
const KEY = 'purestance-catalog-cache-v3';
const MAX = 40;

export function ensureCatalog() {
  if (!window.RUNWAY_CATALOG) {
    window.RUNWAY_CATALOG = {
      source: 'shop.html', assetBase: '', sectionId: 'runway',
      idPrefix: 'purestance-runway', looks: [], items: [], byId: {},
      /* Bumped by every registerItems(). bag.js builds an index of this
         object and has to know when what it indexed stopped being true.
         See the note on registerItems below. */
      rev: 0
    };
  }
  return window.RUNWAY_CATALOG;
}

/* Merge items into the live catalog.

   The revision counter at the end is the important line. bag.js reads
   this object once, builds a variant index out of it and memoises
   that index -- so anything registered afterwards was invisible to the
   bag until somebody happened to throw the index away.

   That is not a rare case, it is the ordinary one. This module
   registers the REMEMBERED items on import, from localStorage, which
   is a snapshot of what was true whenever the shopper last touched
   those pieces. The product page then fetches the real thing and
   registers it a moment later. Without a revision the bag keeps the
   snapshot: a size the admin has since restocked still refuses to go
   in the bag ("Please choose an available size"), and a size that has
   since sold out still looks addable.

   Replacing the item object rather than patching it is also why the
   index cannot be left alone -- it holds references to the OLD item
   and its variants, so even a correct RUNWAY_CATALOG does not reach
   it. */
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
  c.rev = (c.rev || 0) + 1;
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
