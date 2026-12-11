/* ------------------------------------------------------------------
   Takes the empty aisles out of the footer.

   The footer lists the shop's categories from assets/data/site.js,
   which is a static file and cannot know what is actually in stock.
   With one category filled and four empty, four of the five links led
   to a shop page answering "No pieces match" -- which reads as a
   broken shop rather than an empty shelf, and was being offered to
   search engines as well.

   The decision is made the other way round from returns-link.js: those
   links start hidden and are revealed, because a link to a closed
   feature is a dead end. These start visible and are removed, because
   if this lookup fails the honest fallback is the shop's own list of
   aisles, not a footer with no categories at all.

   The answer is cached for the browsing session. It is one small
   public fact and it changes when the shop adds a product, not between
   page views; getting it wrong for the rest of a session shows or
   hides a footer link, and the shop page itself tells the truth
   either way.
------------------------------------------------------------------- */
import { sb } from './sb.js';

const KEY = 'purestance-stocked-categories';

function cached() {
  try {
    const raw = sessionStorage.getItem(KEY);
    return raw === null ? null : JSON.parse(raw);
  } catch { return null; }
}

function remember(slugs) {
  try { sessionStorage.setItem(KEY, JSON.stringify(slugs)); } catch { /* private window */ }
}

/* chrome.js builds the footer on DOMContentLoaded and a module script
   runs before that, so on the cached path the links may not exist yet. */
function applyWhenReady(slugs) {
  const apply = () => {
    document.querySelectorAll('[data-category]').forEach((li) => {
      if (!slugs.includes(li.getAttribute('data-category'))) li.hidden = true;
    });
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', apply, { once: true });
  } else {
    apply();
  }
}

(async function boot() {
  const known = cached();
  if (Array.isArray(known)) { applyWhenReady(known); return; }

  let slugs;
  try {
    /* Only the slug of each active product's category -- no images, no
       variants. An inactive or draft product must not keep an aisle
       open, so the status filter is the point of the query. */
    const { data, error } = await sb
      .from('products')
      .select('category:categories(slug)')
      .eq('status', 'active');
    if (error) throw error;
    slugs = [...new Set((data || [])
      .map((r) => r.category && r.category.slug)
      .filter(Boolean))];
  } catch {
    /* Unreadable: leave every link alone and do not cache a guess. */
    return;
  }

  remember(slugs);
  applyWhenReady(slugs);
})();
