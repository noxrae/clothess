/* ------------------------------------------------------------------
   Reveals the parts of the site that only exist when returns are
   switched on in Admin → Settings.

   The switch has to reach the whole shop, not just the returns page
   itself. A footer link to a page that says "returns are closed" is a
   dead end, and a shop that is not ready to take parcels back should
   not look like one that is.

   So every conditional link is rendered hidden by chrome.js and
   revealed here, once, if the shop says returns are open.

   The answer is cached for the browsing session. It is one small
   public fact, the same for every visitor, and it would otherwise cost
   a request on every page view for something that changes perhaps
   twice a year. A cache that is wrong for the rest of a session shows
   or hides one footer link — the server decides everything that
   matters, and refuses a request made while returns are off whatever
   this file believes.
------------------------------------------------------------------- */
import { returns } from './db.js';

const KEY = 'purestance-returns-open';

/* chrome.js builds the footer on DOMContentLoaded, and a module script
   runs before that. On the cached path there is no network wait to
   hide behind, so the links may not exist yet. */
function reveal() {
  const show = () => document.querySelectorAll('[data-when="returns"]')
    .forEach((n) => { n.hidden = false; });
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', show, { once: true });
  } else {
    show();
  }
}

function cached() {
  try {
    const v = sessionStorage.getItem(KEY);
    return v === null ? null : v === '1';
  } catch { return null; }
}

function remember(open) {
  try { sessionStorage.setItem(KEY, open ? '1' : '0'); } catch { /* private window */ }
}

(async function boot() {
  const known = cached();
  if (known === true) { reveal(); return; }
  if (known === false) return;

  let open = false;
  try {
    /* returns.policy() never throws — a shop whose database has not
       had the returns migration run yet simply reads as closed. */
    open = (await returns.policy()).enabled;
  } catch { open = false; }

  remember(open);
  if (open) reveal();
})();
