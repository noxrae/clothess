/* ------------------------------------------------------------------
   Publishes the sale that is running right now, so the bag and the
   cart page quote the same prices the shop does.

   One read, product id -> percent off, already the best of every
   running sale for that piece. It is deliberately not cached: a sale
   that has ended must stop being quoted on the next page view, and a
   stale discount in storage is exactly how a shopper comes to see a
   price we will not charge.

   Nothing here can change what is charged. The order is priced inside
   the database when it is created, so if this read fails -- or if a
   page never loads this file at all -- the bag simply shows the usual
   prices and the shopper is charged the sale price anyway.
------------------------------------------------------------------- */
import { campaigns } from './db.js';
import { setBadgeMap } from './storefront.js';

(async function () {
  let map = {};
  try {
    const [pct, badge] = await Promise.all([
      campaigns.liveDiscounts(), campaigns.liveBadges()
    ]);
    map = pct;
    setBadgeMap(badge);
  } catch (err) {
    return;   /* usual prices; the safe way round */
  }
  if (!map || !Object.keys(map).length) return;

  window.PurestanceSale = map;
  /* Re-draw whatever is already on the screen: the header count, the
     bag drawer, and -- through the bag's watchers -- the cart page. */
  const bag = window.StylingBag;
  if (bag && bag.refreshCatalog) bag.refreshCatalog();
  /* For pages that draw their own prices rather than the bag's --
     checkout, chiefly -- and which may already have rendered by now. */
  window.dispatchEvent(new CustomEvent('purestance:sale', { detail: map }));
})();
