/* ------------------------------------------------------------------
   Check the bag against the shop, and drop what no longer exists.

   The bag stores variant ids and nothing else. Everything a page needs
   to DRAW a line -- name, picture, price, size -- comes from a catalog
   the page happens to be carrying: the runway's on the home page, the
   remembered-items cache everywhere else. That cache is written only
   when something is added to the bag, so it is incomplete by design
   and different on every page.

   Deriving truth from it produced three faults at once:

     - the header counted only entries the current page could resolve,
       so a real bag read "0" on any page whose catalog had not loaded
       the piece -- the shopper's bag looked empty;
     - a variant the admin had since deleted could still resolve from
       the stale cache on one render and not on the next, so the header
       said "2" over a dialog showing one piece;
     - and the dead entry was only ever HIDDEN, never removed, so it
       sat in localStorage forever and was posted at checkout, where
       the server refused the whole order with "One of the pieces in
       your bag is no longer available." There was no way out of that
       from the interface. Emptying the bag by hand was the only cure,
       and nothing on screen said so.

   So the question "is this piece still real?" is asked of the server,
   which is the only thing that knows, on every page and for guests as
   well as signed-in shoppers. Until now it was asked only inside
   cart-sync's pull(), which returns immediately when nobody is signed
   in -- so a guest's bag was never checked at all.

   Two rules keep this safe:

     - Only an id the server ANSWERED about and did not return is
       treated as dead. A failed request removes nothing. Guessing
       "dead" from a network error would throw away a real bag.
     - What comes back is fed into the shared catalog, so the pieces
       the shopper does still have render on every page rather than
       only on the one where they were added.
------------------------------------------------------------------- */
import { cart } from './db.js';
import { registerItems, remember } from './catalog-cache.js';
import { productToItem } from './storefront.js';

const bag = () => window.StylingBag;

/**
 * @returns {Promise<{checked: boolean, removed: number}>}
 *   checked:false means the shop could not be reached and nothing was
 *   touched -- callers must not read `removed` as "all is well".
 */
export async function reconcile() {
  const b = bag();
  if (!b || !b.entries) return { checked: false, removed: 0 };

  const entries = b.entries();
  if (!entries.length) return { checked: true, removed: 0 };

  let rows;
  try {
    rows = await cart.productsForVariants(entries.map((e) => e.id));
  } catch {
    return { checked: false, removed: 0 };   /* offline: change nothing */
  }

  /* Feed the catalog first. Even when nothing is dead this is what
     lets the cart and the bag dialog draw a piece that was added on
     another device, or in a session whose cache has since been
     cleared. */
  const items = (rows || []).map(productToItem);
  if (items.length) {
    registerItems(items);
    items.forEach((it) => { try { remember(it); } catch { /* private mode */ } });
    if (b.refreshCatalog) b.refreshCatalog();
  }

  /* The ids the shop accounted for. Built from the rows that came
     back, not from the ids that were asked about, so a variant the
     database no longer holds is absent here. */
  const live = new Set();
  items.forEach((it) => (it.variants || []).forEach((v) => live.add(v.id)));

  const kept = entries.filter((e) => live.has(e.id));
  const removed = entries.length - kept.length;
  if (!removed) return { checked: true, removed: 0 };

  /* Not silent. The watchers are the point: the cart page redraws, and
     cart-sync pushes the shortened bag up so the account copy stops
     carrying a piece that is no longer sold. (cart_items cascades when
     a variant is deleted, so the server is usually already clean -- but
     a variant hidden by policy rather than deleted is not, and that is
     the case worth getting right.) */
  b.replaceAll(kept, false);

  if (b.toast) {
    b.toast(removed === 1
      ? 'A piece in your bag is no longer sold, so we have taken it out.'
      : `${removed} pieces in your bag are no longer sold, so we have taken them out.`);
  }
  return { checked: true, removed };
}

/* Run once on load. bag.js is a classic deferred script, so on a fast
   cache it may not have defined window.StylingBag yet. */
function boot() { reconcile().catch(() => {}); }
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
  boot();
}
