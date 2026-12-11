/* ------------------------------------------------------------------
   Shop listing, backed by Supabase.
   Category + search are server-side filters; in-stock and sort are
   applied client-side on the fetched page.
------------------------------------------------------------------- */
import { categories, products as productsDb } from './db.js';
import { productCard, inStock, showState, showError,
         loadSale, saleOff, salePriceOf, headlinePrice } from './storefront.js';

const grid = document.querySelector('[data-grid]');
const bar = document.querySelector('[data-filters]');
const sortSel = document.querySelector('[data-sort]');
const searchEl = document.querySelector('[data-search]');
const stockEl = document.querySelector('[data-instock]');
const countEl = document.querySelector('[data-count]');
const stateEl = document.querySelector('[data-state]');

/* Local on purpose: the admin has its own helper, and the storefront must not
   import admin code. */
function debounce(fn, ms) {
  let t = 0;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

const params = new URLSearchParams(location.search);
let cats = [];
let activeSlug = params.get('category') || '';
let search = params.get('q') || '';
/* Sort and the in-stock toggle live in the address too, so that a
   refresh, a shared link or the back button out of a product all come
   back to the listing the shopper had arranged -- they used to reset
   to "Featured" and lose the choice silently.

   The select is the authority on which sorts exist: a value typed into
   the address that it does not offer falls back to the default rather
   than being handed to the sorter. */
const SORTS = sortSel ? [...sortSel.options].map((o) => o.value) : [];
const wanted = params.get('sort') || '';
let sort = SORTS.includes(wanted) ? wanted : 'featured';
let onlyStock = params.get('stock') === 'in';
let rows = [];
let ticket = 0;

if (searchEl) searchEl.value = search;
if (sortSel) sortSel.value = sort;
if (stockEl) stockEl.checked = onlyStock;

function syncUrl() {
  const u = new URL(location.href);
  activeSlug ? u.searchParams.set('category', activeSlug) : u.searchParams.delete('category');
  search ? u.searchParams.set('q', search) : u.searchParams.delete('q');
  /* Only when they differ from the default, so an untouched shop keeps
     a clean address and the canonical link stays the bare page. */
  sort && sort !== 'featured' ? u.searchParams.set('sort', sort) : u.searchParams.delete('sort');
  onlyStock ? u.searchParams.set('stock', 'in') : u.searchParams.delete('stock');
  history.replaceState(null, '', u);
}

function skeleton() {
  grid.innerHTML = '';
  stateEl.innerHTML = '';
  for (let i = 0; i < 8; i++) {
    const li = document.createElement('li');
    li.className = 'card card--skeleton';
    li.innerHTML = '<span class="card__media"></span><span class="card__body"><span class="sk sk--s"></span><span class="sk"></span></span>';
    grid.appendChild(li);
  }
  grid.setAttribute('aria-busy', 'true');
  countEl.textContent = 'Loading…';
}

function renderChips() {
  bar.innerHTML = '';
  const items = [{ slug: '', name: 'All' }, ...cats];
  items.forEach((c) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip';
    b.textContent = c.name;
    b.setAttribute('aria-pressed', c.slug === activeSlug ? 'true' : 'false');
    b.addEventListener('click', () => { activeSlug = c.slug; renderChips(); syncUrl(); load(); });
    bar.appendChild(b);
  });
}

function clearFilters() {
  activeSlug = ''; search = ''; onlyStock = false;
  if (searchEl) searchEl.value = '';
  if (stockEl) stockEl.checked = false;
  renderChips(); syncUrl(); load();
}

function render() {
  grid.removeAttribute('aria-busy');
  let list = rows.filter((p) => !onlyStock || inStock(p));
  /* Sort on what the shopper is being asked to pay. Sorting a sale by
     the full price puts a discounted piece in the wrong place in
     "price, low to high", which reads as a broken sort. */
  const price = (p) => {
    const head = headlinePrice(p).price;
    const pct = saleOff(p.id);
    return pct > 0 ? salePriceOf(head, pct) : head;
  };
  if (sort === 'price-asc') list.sort((a, b) => price(a) - price(b));
  else if (sort === 'price-desc') list.sort((a, b) => price(b) - price(a));
  else if (sort === 'name') list.sort((a, b) => a.title.localeCompare(b.title));

  grid.innerHTML = '';
  stateEl.innerHTML = '';

  if (!list.length) {
    countEl.textContent = '';
    const filtered = activeSlug || search || onlyStock;
    showState(stateEl, filtered
      ? { title: search ? 'Nothing found for that' : 'No pieces match',
          text: search
            ? 'We could not find a piece to match your search. Try a simpler word, or clear your filters and browse the whole collection.'
            : 'Try a different category or clear your filters.',
          action: { label: 'Clear filters', onClick: clearFilters } }
      : { title: 'The collection is being prepared',
          text: 'New pieces will appear here very soon.',
          action: { label: 'Back to home', href: 'index.html' } });
    return;
  }
  list.forEach((p, i) => grid.appendChild(productCard(p, i)));
  countEl.textContent = list.length + (list.length === 1 ? ' piece' : ' pieces');
}

async function load() {
  const mine = ++ticket;
  skeleton();
  try {
    const cat = cats.find((c) => c.slug === activeSlug);
    const data = await productsDb.list({
      status: 'active',
      categoryId: cat ? cat.id : undefined,
      search: search || undefined
    });
    if (mine !== ticket) return;
    rows = data;
    render();
  } catch (err) {
    if (mine !== ticket) return;
    console.warn('Shop load failed:', err);
    grid.innerHTML = '';
    grid.removeAttribute('aria-busy');
    countEl.textContent = '';
    showError(stateEl, load);
  }
}

sortSel.addEventListener('change', () => { sort = sortSel.value; syncUrl(); render(); });
stockEl.addEventListener('change', () => { onlyStock = stockEl.checked; syncUrl(); render(); });
/* Skip the reload when the trimmed text is unchanged (e.g. trailing space). */
searchEl.addEventListener('input', debounce(() => {
  const next = searchEl.value.trim();
  if (next === search) return;
  search = next; syncUrl(); load();
}, 300));
/* Enter should not submit/reload anything; the live search already ran. */
searchEl.closest('form')?.addEventListener('submit', (e) => e.preventDefault());

(async function init() {
  renderChips();
  /* Both reads at once, and neither is allowed to stop the shop: no
     categories still lists everything, and no sale map just shows the
     usual prices. */
  const [catRes, saleRes] = await Promise.allSettled([
    categories.list(),
    loadSale()
  ]);
  if (catRes.status === 'fulfilled') {
    cats = catRes.value;
    if (activeSlug && !cats.some((c) => c.slug === activeSlug)) activeSlug = '';
  } else {
    console.warn('Categories failed:', catRes.reason);
  }
  if (saleRes.status !== 'fulfilled') console.warn('Sale prices unavailable:', saleRes.reason);
  renderChips();
  load();
})();
