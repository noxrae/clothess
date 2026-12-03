/* ------------------------------------------------------------------
   The bag follows the account.

   localStorage on its own makes the bag a property of one browser on
   one phone. Sign out and back in, or pick the shop up on a laptop, and
   it is empty. This module keeps the browser copy and the account copy
   (the `carts`/`cart_items` tables, which schema.sql has always had
   and nothing ever wrote to) in step:

     signed in   -- the two are merged, then every later change is
                    pushed up, debounced
     signed out  -- the local bag is cleared, because the account copy
                    holds it and a shared phone should not hand one
                    person's bag to the next
     guest       -- nothing changes; the browser copy is the whole story,
                    and it is merged in at the next sign-in

   Merge rule: the union of both sides, taking the larger quantity. That
   never silently drops something a shopper put in, which is the failure
   they would actually notice.
------------------------------------------------------------------- */
import { sb } from './sb.js';
import { cart } from './db.js';
import { registerItems, remember } from './catalog-cache.js';
import { productToItem } from './storefront.js';

const bag = () => window.StylingBag;
let me = null;          /* user id while signed in */
let pushing = false;    /* a restore must not look like a shopper's edit */
let timer = null;

function localEntries() {
  const b = bag();
  return b ? b.entries() : [];
}

function merge(a, b) {
  const by = new Map();
  [...(a || []), ...(b || [])].forEach((e) => {
    if (!e || !e.id) return;
    const q = Math.max(1, Math.min(20, Number(e.quantity) || 1));
    by.set(e.id, Math.max(by.get(e.id) || 0, q));
  });
  return [...by].map(([id, quantity]) => ({ id, quantity }));
}

/* A bag restored on a device that has never seen these products has
   nothing to render from. Fetch them and feed the shared catalog, or
   the cart page counts the pieces and lists none of them. */
async function hydrate(entries) {
  const have = window.RUNWAY_CATALOG;
  const missing = entries.filter((e) =>
    !(have && have.items || []).some((it) =>
      (it.variants || []).some((v) => v.id === e.id)));
  if (!missing.length) return;

  const rows = await cart.productsForVariants(missing.map((e) => e.id));
  const items = rows.map(productToItem);
  if (!items.length) return;
  registerItems(items);
  items.forEach(remember);
  bag()?.refreshCatalog?.();
}

async function pull() {
  if (!me) return;
  let server = [];
  try { server = await cart.list(me); }
  catch (e) { return; }        /* offline, or 014 has not been run yet */

  const merged = merge(localEntries(), server);

  /* `pushing` covers the whole restore, not just the write. hydrate()
     refreshes the bag's catalog, which notifies watchers; without the
     guard that notification would schedule a push of the bag as it was
     a moment ago and overwrite the account copy we are restoring. */
  pushing = true;
  try {
    await hydrate(merged).catch(() => {});
    /* Not silent: the cart page renders on boot, before this lands, and
       has to be told. Suppressing the push is `pushing`'s job. */
    bag()?.replaceAll?.(merged, false);
  } finally { pushing = false; }

  /* The merge may have added the local side to the account copy. */
  if (merged.length !== server.length ||
      merged.some((m) => !server.some((s) => s.id === m.id && s.quantity === m.quantity))) {
    push(0);
  }
}

/* Leading edge, then a tail. The first change saves at once; a burst
   that follows it is batched. A plain trailing debounce left a window
   where a piece was in the browser and not yet in the account -- and
   signing out in that window, which cancels the pending save and then
   clears the device copy, would have lost it. */
const QUIET = 700;
let lastSave = 0;

async function flush() {
  const who = me;
  if (!who) return;
  lastSave = Date.now();
  try { await cart.save(who, localEntries()); }
  catch (e) { /* a failed push is not worth breaking the page over */ }
}

function push(delay) {
  if (!me || pushing) return;
  clearTimeout(timer);
  if (delay === 0 || Date.now() - lastSave > QUIET) { flush(); return; }
  timer = setTimeout(flush, QUIET);
}

async function start() {
  const b = bag();
  if (!b || !b.watch) return;

  b.watch(() => push());

  const { data } = await sb.auth.getSession();
  me = data?.session?.user?.id || null;
  if (me) await pull();

  sb.auth.onAuthStateChange((event, session) => {
    const next = session?.user?.id || null;

    if (event === 'SIGNED_OUT' || (!next && me)) {
      /* Clear the device copy. The account keeps it, and a shared phone
         must not hand one person's bag to whoever signs in next -- it
         would otherwise be merged into their account at sign-in. */
      me = null;
      clearTimeout(timer);
      pushing = true;
      try { bag()?.replaceAll?.([], false); } finally { pushing = false; }
      return;
    }

    if (next && next !== me) { me = next; pull(); }
  });
}

/* Last chance to save: a tab closed or backgrounded mid-burst. */
window.addEventListener('pagehide', () => { if (me) push(0); });
document.addEventListener('visibilitychange', () => {
  if (me && document.visibilityState === 'hidden') push(0);
});

/* bag.js is a classic deferred script and may not have run yet. */
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', start);
} else {
  start();
}
