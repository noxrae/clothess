/* ------------------------------------------------------------------
   A campaign page — a festival or special sale.

   The page exists only while the sale is running. That is not decided
   here: RLS serves a campaign row to the browser only when the admin
   has set it live AND the clock is inside its window, so a draft or a
   finished sale simply comes back as nothing and this page says so.
   The same is true of the price — it is recomputed in the database at
   the moment of sale, and what this page shows is a quotation, not a
   promise it can keep on its own.

   The products shown here are also in the normal shop the whole time.
   Nothing on this page moves or hides them.
------------------------------------------------------------------- */
import { campaigns, campaignRunning } from './db.js';
import { esc, productCard, showState, showError, setSaleMap } from './storefront.js';

const host = document.querySelector('[data-campaign]');
const slug = new URLSearchParams(location.search).get('sale');

/* Only ever used on strings we put into a style attribute. A colour
   from the database is still data, and `#fff;background:url(...)` in an
   inline style is how that becomes someone else's problem.

   Being a real colour is not enough, though. The accent carries white
   text on the badge and is the ink of the sale price, so a pale pick --
   a festival yellow, say -- would leave both unreadable. Rather than
   refuse the admin their colour, we keep its hue and darken it until it
   is dark enough to read against, which is the part they are not
   choosing and should not have to think about. */
function safeColour(v) {
  var raw = String(v || '').trim();
  if (!/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(raw)) return '#8a1c1c';

  var h = raw.slice(1);
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  var rgb = [0, 2, 4].map(function (i) { return parseInt(h.slice(i, i + 2), 16); });

  /* Relative luminance, the sRGB way. */
  function lum(c) {
    var s = c.map(function (v) {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * s[0] + 0.7152 * s[1] + 0.0722 * s[2];
  }
  /* 0.18 is the point where white text on it clears 4.5:1, and where
     the colour itself clears 4.5:1 on our near-white page. */
  var guard = 0;
  while (lum(rgb) > 0.18 && guard++ < 40) {
    rgb = rgb.map(function (c) { return Math.max(0, Math.round(c * 0.92)); });
  }
  return '#' + rgb.map(function (c) {
    return c.toString(16).padStart(2, '0');
  }).join('');
}

function notHere(title, text) {
  host.removeAttribute('aria-busy');
  host.replaceChildren();
  showState(host, {
    title,
    text,
    action: { label: 'Browse the collection', href: 'shop.html' }
  });
}

/* ---- countdown ---- */
function startCountdown(node, endsAt, onOver) {
  const end = Date.parse(endsAt);
  if (!isFinite(end)) { node.hidden = true; return; }

  function paint() {
    const left = end - Date.now();
    if (left <= 0) { onOver(); return; }
    const d = Math.floor(left / 864e5);
    const h = Math.floor(left / 36e5) % 24;
    const m = Math.floor(left / 6e4) % 60;
    const s = Math.floor(left / 1000) % 60;
    const part = (n, label) => `<span class="cmp__cd-n">${String(n).padStart(2, '0')}</span>` +
      `<span class="cmp__cd-l">${label}</span>`;
    node.innerHTML =
      (d > 0 ? part(d, d === 1 ? 'day' : 'days') : '') +
      part(h, 'hrs') + part(m, 'min') + part(s, 'sec');
  }
  paint();
  const t = setInterval(paint, 1000);
  /* A tab left open for days should not keep a dead timer alive. */
  window.addEventListener('pagehide', () => clearInterval(t), { once: true });
  return t;
}

async function main() {
  if (!slug) { notHere('No sale chosen', 'This address is missing the name of the sale.'); return; }

  let c = null;
  try {
    c = await campaigns.bySlug(slug);
  } catch (err) {
    /* showError takes what to do about it, not the error itself. */
    host.removeAttribute('aria-busy');
    showError(host, () => { location.reload(); });
    return;
  }

  /* Not running, or not there at all — the same answer either way, and
     deliberately so: an unpublished sale should not be distinguishable
     from one that never existed. */
  if (!c || !campaignRunning(c)) {
    notHere('This sale has finished',
      'The pieces from it are still in the collection, at their usual prices.');
    return;
  }

  let items = [];
  try {
    items = await campaigns.productsOf(c.id);
  } catch (err) { items = []; }

  /* The cards draw their own sale prices from this map. It is the same
     read the shop uses and it is a maximum across every running sale,
     so a piece in two sales is quoted the better of the two here --
     exactly what the database will charge for it. */
  try {
    setSaleMap(await campaigns.liveDiscounts());
  } catch (err) { /* no map, usual prices -- the safe way round */ }

  const pct = Math.max(0, Math.min(90, Number(c.discount_percent) || 0));
  const accent = safeColour(c.accent_colour);

  document.title = c.title + ' — Sale';
  const meta = document.querySelector('meta[name="description"]');
  if (meta && c.headline) meta.setAttribute('content', c.headline);

  host.removeAttribute('aria-busy');
  host.replaceChildren();
  host.style.setProperty('--cmp-accent', accent);

  const head = document.createElement('header');
  head.className = 'cmp__head' + (c.banner_url ? ' has-banner' : '');
  head.innerHTML =
    (c.banner_url
      ? `<img class="cmp__banner" src="${esc(c.banner_url)}" alt="" width="1800" height="600">`
      : '') +
    '<div class="cmp__headtext">' +
      (pct > 0 ? `<p class="cmp__badge">${Math.round(pct)}% off</p>` : '') +
      `<h1 class="cmp__title">${esc(c.title)}</h1>` +
      (c.headline ? `<p class="cmp__headline">${esc(c.headline)}</p>` : '') +
      (c.blurb ? `<p class="cmp__blurb">${esc(c.blurb)}</p>` : '') +
      '<p class="cmp__cd" data-cd hidden></p>' +
    '</div>';
  host.appendChild(head);

  if (c.ends_at) {
    const cd = head.querySelector('[data-cd]');
    cd.hidden = false;
    startCountdown(cd, c.ends_at, () => {
      /* The sale just ended while someone was looking at it. Say so
         rather than leave a page quoting prices that will not be
         charged -- the database would refuse them anyway. */
      notHere('This sale has just finished',
        'The pieces from it are still in the collection, at their usual prices.');
    });
  }

  if (!items.length) {
    const p = document.createElement('p');
    p.className = 'cmp__none';
    p.textContent = 'Nothing is in this sale yet.';
    host.appendChild(p);
    return;
  }

  const grid = document.createElement('ul');
  grid.className = 'grid';
  grid.setAttribute('role', 'list');
  items.forEach((p, i) => grid.appendChild(productCard(p, i)));
  host.appendChild(grid);

  const note = document.createElement('p');
  note.className = 'cmp__note';
  note.textContent = pct > 0
    ? 'The sale price is applied when you check out. These pieces are in the collection as well.'
    : 'These pieces are in the collection as well.';
  host.appendChild(note);
}

main().catch(() => {
  host.removeAttribute('aria-busy');
  showError(host, () => { location.reload(); });
});
