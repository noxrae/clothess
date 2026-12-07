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

   One markup, two skins. The class names below are the same whichever
   theme is running; assets/css/campaign-<theme>.css decides what they
   look like. A sale with a new look is a row in the database and a
   stylesheet, not a rewrite of this file.
------------------------------------------------------------------- */
import { campaigns, campaignRunning, settings } from './db.js';
import { esc, productCard, showState, showError, loadSale } from './storefront.js';

const host = document.querySelector('[data-campaign]');
const slug = new URLSearchParams(location.search).get('sale');

/* The theme this sale wore last time, remembered so a repeat visit
   paints in the right colours rather than flashing the light page and
   then going dark. Written here; read by the inline script in the head
   of campaign.html, which runs long before this module does. */
const THEME_KEY = 'purestance-cmp-theme:';

/* A theme we have no stylesheet for would arrive unstyled, which is
   worse than arriving plain. The database constrains this column too;
   this is the second lock, for when the two disagree. */
const KNOWN_THEMES = ['minimal', 'doom'];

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

function safeTheme(v) {
  return KNOWN_THEMES.indexOf(String(v || '')) > -1 ? String(v) : 'minimal';
}

/* The title, as a lockup.

   A themed hero wants two weights of word -- a quiet one and a loud
   one -- the way a film title does. Rather than add a column for it,
   the admin writes a pipe: "Avengers | Doomsday". The first part is
   set in metal, the second in the sale's own colour. No pipe and
   nothing changes, which is what every sale made before this did.

   Split on the FIRST pipe only, so a title containing two of them
   keeps the rest as part of the second line rather than silently
   losing it. */
function titleHTML(raw) {
  const i = String(raw).indexOf('|');
  if (i < 0) return `<span class="cmp__title-a">${esc(raw)}</span>`;
  const a = raw.slice(0, i).trim();
  const b = raw.slice(i + 1).trim();
  if (!a || !b) return `<span class="cmp__title-a">${esc(raw.replace('|', ' ').trim())}</span>`;
  return `<span class="cmp__title-a">${esc(a)}</span>` +
         `<span class="cmp__title-b">${esc(b)}</span>`;
}

/* A picture's address, however it was stored.

   uploadImage answers { url, path }, and the campaign screen used to
   put the whole object in the column. Rows written while that was true
   hold a JSON blob rather than an address, and they are in the
   database now -- fixing the admin does not go back and fix them.

   So read either shape. A plain string is used as it is; an object or
   a JSON string gives up its url. Anything that is not an http(s)
   address is dropped rather than put in an <img src>, because a data:
   or javascript: URL from a row nobody is watching has no business
   being fetched. */
function imgUrl(v) {
  let raw = v;
  if (raw && typeof raw === 'object') raw = raw.url;
  if (typeof raw === 'string' && raw.charAt(0) === '{') {
    try { raw = (JSON.parse(raw) || {}).url; } catch (e) { /* not JSON */ }
  }
  if (!raw) return '';
  try {
    const u = new URL(String(raw), location.href);
    return (u.protocol === 'https:' || u.protocol === 'http:') ? u.href : '';
  } catch (e) { return ''; }
}

function rule(text) {
  const p = document.createElement('p');
  p.className = 'cmp__rule';
  p.textContent = text;
  return p;
}

function notHere(title, text) {
  /* Drop the skin before saying it: a "this sale has finished" page is
     the shop talking, not the sale. */
  document.documentElement.classList.remove('theme-doom');
  host.removeAttribute('aria-busy');
  host.replaceChildren();
  showState(host, {
    title,
    text,
    action: { label: 'Browse the collection', href: 'shop.html' }
  });
}

function fail() {
  document.documentElement.classList.remove('theme-doom');
  host.removeAttribute('aria-busy');
  host.replaceChildren();
  /* showError takes what to do about it, not the error itself. */
  showError(host, () => { location.reload(); });
}

/* ---- countdown ------------------------------------------------------
   Each unit is its own cell. The minimal theme lets the cells run
   together as a line of text; a themed page makes them tiles. Same
   markup either way, so the clock never needs to know which it is in. */
function startCountdown(node, endsAt, onOver) {
  const end = Date.parse(endsAt);
  if (!isFinite(end)) { node.hidden = true; return null; }

  function cell(n, label) {
    return '<i class="cmp__cd-cell">' +
      `<b class="cmp__cd-n">${String(n).padStart(2, '0')}</b>` +
      `<span class="cmp__cd-l">${label}</span></i>`;
  }
  let t = 0;
  function paint() {
    const left = end - Date.now();
    if (left <= 0) { clearInterval(t); onOver(); return; }
    const d = Math.floor(left / 864e5);
    node.innerHTML =
      (d > 0 ? cell(d, d === 1 ? 'day' : 'days') : '') +
      cell(Math.floor(left / 36e5) % 24, 'hrs') +
      cell(Math.floor(left / 6e4) % 60, 'min') +
      cell(Math.floor(left / 1000) % 60, 'sec');
  }
  paint();
  t = setInterval(paint, 1000);
  /* A tab left open for days should not keep a dead timer alive. */
  window.addEventListener('pagehide', () => clearInterval(t), { once: true });
  return t;
}

/* ---- the pieces ---------------------------------------------------- */
function buildGrid(items, startIndex) {
  const grid = document.createElement('ul');
  grid.className = 'grid';
  grid.setAttribute('role', 'list');
  items.forEach((p, i) => grid.appendChild(productCard(p, startIndex + i)));
  return grid;
}

function buildChapters(chapters, byChapter) {
  const wrap = document.createElement('section');
  wrap.className = 'cmp__chapters';

  let chImg = '';
  chapters.forEach((ch) => {
    const n = (byChapter[ch.id] || []).length;
    /* A chapter with nothing filed under it is a heading over an empty
       space -- the admin is mid-edit, not making a statement. Say
       nothing rather than show a gap. */
    if (!n) return;

    const a = document.createElement('a');
    a.className = 'cmp__chapter';
    a.href = '#chapter-' + ch.id;
    a.innerHTML =
      ((chImg = imgUrl(ch.image_url))
        ? `<span class="cmp__chapter-img"><img src="${esc(chImg)}" alt="" ` +
          'loading="lazy" decoding="async" width="300" height="330"></span>'
        : '<span class="cmp__chapter-img is-empty"></span>') +
      '<span class="cmp__chapter-body">' +
        `<span class="cmp__chapter-title">${esc(ch.title)}</span>` +
        (ch.tagline ? `<span class="cmp__chapter-tag">${esc(ch.tagline)}</span>` : '') +
        `<span class="cmp__chapter-n">${n} ${n === 1 ? 'piece' : 'pieces'}</span>` +
        '<span class="cmp__chapter-cta">Shop now <span aria-hidden="true">&rarr;</span></span>' +
      '</span>';
    wrap.appendChild(a);
  });

  return wrap.children.length ? wrap : null;
}

/* ---- the closing band -------------------------------------------
   The page used to stop at a line of small print. The reference ends
   instead on a second, quieter version of the hero: the same world,
   an invitation, one way through to the rest of the shop, and a row
   of plain reassurances under it.

   It reuses the sale's own artwork rather than asking for a second
   upload -- one picture, two framings -- so an existing sale gets it
   with nothing new to fill in, and there is no migration behind it.

   Only the doom theme builds one. Every other theme ends exactly
   where it ended before, which is the point: this is a skin, and a
   skin that adds structure to pages that did not ask for it is not a
   skin any more. */
const ASSURE_ICON = {
  /* Drawn as strokes rather than shipped as files: three marks are
     not worth three requests, and a stroke takes the theme's colour
     from currentColor instead of being baked the wrong green. */
  ship: '<path d="M1 5h11v8H1z"/><path d="M12 8h3.2l2.3 2.6V13H12z"/>' +
        '<circle cx="5" cy="14.6" r="1.6"/><circle cx="14" cy="14.6" r="1.6"/>',
  size: '<path d="M1.6 6.4h16.8v5.2H1.6z"/><path d="M5 6.4v2.1M8.4 6.4v3.1' +
        'M11.8 6.4v2.1M15.2 6.4v3.1"/>',
  ask:  '<path d="M16.5 11.4A2.2 2.2 0 0 1 14.3 13.6H6.6L3 16.4V4.6' +
        'A2.2 2.2 0 0 1 5.2 2.4h9.1a2.2 2.2 0 0 1 2.2 2.2z"/>',
  lock: '<path d="M10 1.4 3.2 4v5.1c0 3.4 2.8 6.3 6.8 7.5 4-1.2 6.8-4.1 ' +
        '6.8-7.5V4z"/><path d="m7.1 9.2 2 2 3.8-3.8"/>',
  help: '<path d="M3.4 11.2V9.4a6.6 6.6 0 0 1 13.2 0v1.8"/>' +
        '<path d="M3.4 10.2h1.9v4H4.1a.7.7 0 0 1-.7-.7z"/>' +
        '<path d="M16.6 10.2h-1.9v4h1.2a.7.7 0 0 0 .7-.7z"/>' +
        '<path d="M14.7 14.2v.6a1.8 1.8 0 0 1-1.8 1.8h-1.7"/>'
};

/* The icon row at the right of the reference footer is a set of
   social accounts. This shop has none configured -- SITE.social is
   where they go, as { instagram: 'https://...' } -- and a link to an
   account that does not exist is worse than no link, so the row
   renders nothing until there is something to render. */
const SOCIAL_ICON = {
  instagram: '<rect x="2.6" y="2.6" width="14.8" height="14.8" rx="4.4"/>' +
             '<circle cx="10" cy="10" r="3.6"/><circle cx="14.4" cy="5.6" r=".9"/>',
  youtube:   '<rect x="1.6" y="4.4" width="16.8" height="11.2" rx="3.4"/>' +
             '<path d="m8.4 7.6 4.8 2.4-4.8 2.4z"/>',
  x:         '<path d="m3.4 3.4 13.2 13.2M16.6 3.4 3.4 16.6"/>',
  facebook:  '<path d="M11.8 17.4V10h2.4l.4-2.8h-2.8V5.6c0-.8.3-1.3 1.4-1.3' +
             'h1.5V1.8A19 19 0 0 0 12.5 1.7c-2.2 0-3.6 1.3-3.6 3.7v1.8H6.4V10' +
             'h2.5v7.4z"/>'
};

function socialRow() {
  const links = (window.SITE && window.SITE.social) || {};
  const items = Object.keys(SOCIAL_ICON)
    .filter((k) => links[k])
    .map((k) =>
      `<a class="cmp__social-i" href="${esc(links[k])}" target="_blank" ` +
      `rel="noopener noreferrer" aria-label="${esc(k)}">` +
      '<svg viewBox="0 0 20 20" width="17" height="17" aria-hidden="true" ' +
        'fill="none" stroke="currentColor" stroke-width="1.3" ' +
        'stroke-linecap="round" ' +
        `stroke-linejoin="round">${SOCIAL_ICON[k]}</svg></a>`);
  return items.length
    ? `<li class="cmp__assure-i cmp__assure-i--social">${items.join('')}</li>`
    : '';
}

function assure(icon, label, text, href) {
  return `<li class="cmp__assure-i"><a href="${esc(href)}">` +
    '<svg class="cmp__assure-ic" viewBox="0 0 20 18" aria-hidden="true" ' +
      'fill="none" stroke="currentColor" stroke-width="1.2" ' +
      `stroke-linecap="round" stroke-linejoin="round">${ASSURE_ICON[icon]}</svg>` +
    '<span class="cmp__assure-x">' +
      `<span class="cmp__assure-t">${esc(label)}</span>` +
      `<span class="cmp__assure-s">${esc(text)}</span>` +
    '</span></a></li>';
}

/* Free shipping above what, exactly. The reference footer prints a
   figure; this reads the one the shop actually charges by, published
   by the shipping settings, so the promise on the sale page and the
   sum at checkout can never disagree. Until it arrives the row simply
   does not claim a number. */
let freeAbove = null;
const inr = new Intl.NumberFormat('en-IN', {
  style: 'currency', currency: 'INR', maximumFractionDigits: 0 });

function buildOutro(c, art) {
  const s = document.createElement('section');
  s.className = 'cmp__outro' + (art ? ' has-art' : '');
  s.innerHTML =
    (art
      ? `<img class="cmp__outro-art" src="${esc(art)}" alt="" ` +
        'loading="lazy" decoding="async" width="1800" height="600">'
      : '') +
    '<span class="cmp__outro-fog" aria-hidden="true"></span>' +
    '<span class="cmp__embers" aria-hidden="true">' +
      '<i></i><i></i><i></i><i></i><i></i>' +
    '</span>' +
    '<div class="cmp__outro-in">' +
      '<p class="cmp__outro-eyebrow">Join the</p>' +
      `<p class="cmp__outro-title">${titleHTML(c.title)}</p>` +
      (c.headline ? `<p class="cmp__outro-sub">${esc(c.headline)}</p>` : '') +
      '<a class="cmp__cta cmp__outro-cta" href="shop.html">' +
        'Shop the collection <span aria-hidden="true">&rarr;</span></a>' +
    '</div>' +
    /* The row the reference draws: what it costs to send, that paying
       is safe, and that somebody will answer. Each still goes to a
       page this shop already has, so every line can be checked by
       clicking it. */
    '<ul class="cmp__assure">' +
      assure('ship', 'Free shipping',
             freeAbove > 0 ? 'On orders above ' + inr.format(freeAbove)
                           : 'See shipping & returns',
             'account.html#shipping') +
      assure('lock', 'Secure payments', 'Encrypted, and never stored by us',
             'page.html?slug=terms') +
      assure('help', 'Support', 'We are here to help',
             'account.html#contact') +
      socialRow() +
    '</ul>';
  return s;
}

async function main() {
  if (!slug) { notHere('No sale chosen', 'This address is missing the name of the sale.'); return; }

  let c = null;
  try {
    c = await campaigns.bySlug(slug);
  } catch (err) {
    fail();
    return;
  }

  /* Not running, or not there at all — the same answer either way, and
     deliberately so: an unpublished sale should not be distinguishable
     from one that never existed. */
  if (!c || !campaignRunning(c)) {
    try { localStorage.removeItem(THEME_KEY + slug); } catch (e) { /* private mode */ }
    notHere('This sale has finished',
      'The pieces from it are still in the collection, at their usual prices.');
    return;
  }

  const theme = safeTheme(c.theme);
  document.documentElement.classList.toggle('theme-doom', theme === 'doom');
  try { localStorage.setItem(THEME_KEY + slug, theme); } catch (e) { /* private mode */ }

  /* Three reads at once, none of them able to stop the page: a sale
     with no chapters is the ordinary case, and nothing filed is the
     same as nothing grouped. */
  const [itemsRes, chaptersRes, filedRes] = await Promise.allSettled([
    campaigns.productsOf(c.id),
    campaigns.chaptersOf(c.id),
    campaigns.productChapters(c.id)
  ]);
  const items = itemsRes.status === 'fulfilled' ? itemsRes.value : [];
  const chapters = chaptersRes.status === 'fulfilled' ? chaptersRes.value : [];
  const filed = filedRes.status === 'fulfilled' ? filedRes.value : {};

  /* The cards draw their own sale prices from this map. It is the same
     read the shop uses and it is a maximum across every running sale,
     so a piece in two sales is quoted the better of the two here --
     exactly what the database will charge for it. */
  try {
    await loadSale();
  } catch (err) { /* no map, usual prices -- the safe way round */ }

  const pct = Math.max(0, Math.min(90, Number(c.discount_percent) || 0));
  const accent = safeColour(c.accent_colour);

  document.title = c.title.replace(/\s*\|\s*/, ' ').trim() + ' — Sale';
  const meta = document.querySelector('meta[name="description"]');
  if (meta && c.headline) meta.setAttribute('content', c.headline);

  host.removeAttribute('aria-busy');
  host.replaceChildren();
  host.style.setProperty('--cmp-accent', accent);

  /* ---- the hero ---- */
  const head = document.createElement('header');
  const bannerSrc = imgUrl(c.banner_url);
  head.className = 'cmp__head' + (bannerSrc ? ' has-banner' : '');
  head.innerHTML =
    (bannerSrc
      ? `<img class="cmp__banner" src="${esc(bannerSrc)}" alt="" width="1800" height="600">`
      : '') +
    /* The themed skins draw their own atmosphere into these, so a flat
       photograph -- or no photograph at all -- still arrives lit. The
       minimal theme draws nothing into any of them, so they cost it
       no space and catch no clicks. */
    '<span class="cmp__art" aria-hidden="true"></span>' +
    '<span class="cmp__arch" aria-hidden="true"></span>' +
    '<span class="cmp__runes" aria-hidden="true">' +
      '<i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i>' +
      '<i></i><i></i><i></i><i></i>' +
    '</span>' +
    '<span class="cmp__debris" aria-hidden="true">' +
      '<i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i>' +
    '</span>' +
    '<span class="cmp__standards" aria-hidden="true"><i></i><i></i></span>' +
    /* Seven, not fourteen. Each ember is a separate layer travelling
       the height of the screen for ever, and the browser composites
       every one of them on every frame whether or not anybody is
       looking. Measured on a throttled machine, fourteen here and ten
       below held the page at thirty frames; halving both took it to
       sixty. At three pixels across, nobody can count them. */
    '<span class="cmp__embers" aria-hidden="true">' +
      '<i></i><i></i><i></i><i></i><i></i><i></i><i></i>' +
    '</span>' +
    '<span class="cmp__fog" aria-hidden="true"></span>' +
    '<div class="cmp__headtext">' +
      (pct > 0 ? `<p class="cmp__badge">${Math.round(pct)}% off</p>` : '') +
      `<h1 class="cmp__title">${titleHTML(c.title)}</h1>` +
      (c.headline ? `<p class="cmp__headline">${esc(c.headline)}</p>` : '') +
      (c.blurb ? `<p class="cmp__blurb">${esc(c.blurb)}</p>` : '') +
      '<p class="cmp__cd" data-cd hidden></p>' +
      (items.length
        ? '<a class="cmp__cta" href="#pieces">Explore the drop ' +
          '<span aria-hidden="true">&rarr;</span></a>'
        : '') +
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

  /* ---- group the pieces, if the admin filed any ---- */
  const byChapter = {};
  const loose = [];
  items.forEach((p) => {
    const ch = filed[p.id];
    if (ch) (byChapter[ch] = byChapter[ch] || []).push(p);
    else loose.push(p);
  });

  const chapterCards = chapters.length ? buildChapters(chapters, byChapter) : null;
  if (chapterCards) {
    host.appendChild(rule('Inside the drop'));
    host.appendChild(chapterCards);
  }

  const anchor = document.createElement('span');
  anchor.id = 'pieces';
  host.appendChild(anchor);

  let drawn = 0;
  if (chapterCards) {
    chapters.forEach((ch) => {
      const list = byChapter[ch.id] || [];
      if (!list.length) return;
      const r = rule(ch.title);
      r.id = 'chapter-' + ch.id;
      host.appendChild(r);
      host.appendChild(buildGrid(list, drawn));
      drawn += list.length;
    });
  }
  if (loose.length) {
    host.appendChild(rule(drawn ? 'Everything else in this sale'
                                : 'Every piece in this sale'));
    host.appendChild(buildGrid(loose, drawn));
    drawn += loose.length;
  }

  if (theme === 'doom') {
    /* Asked for before the band is built, awaited only long enough to
       print a number. If the settings are unreadable the band still
       goes up -- it just sends people to the shipping page instead of
       quoting a figure it cannot stand behind. */
    try {
      const sc = await settings.get('shipping');
      const n = Number(sc && sc.free_above);
      if (Number.isFinite(n) && n > 0) freeAbove = n;
    } catch (e) { /* no figure, no claim */ }

    /* The closing band has a picture of its own. It is a wide
       letterbox with the copy held to a column down the left, where
       the header is a near-full-screen hero with the copy centred --
       one file cannot be cropped well for both. When the admin has
       not uploaded a second picture the header's is borrowed, which
       is what every page did before the slot existed, so nothing that
       is live today changes until somebody chooses to change it. */
    host.appendChild(buildOutro(c, imgUrl(c.outro_url) || bannerSrc));
  }

  const note = document.createElement('p');
  note.className = 'cmp__note';
  note.textContent = pct > 0
    ? 'The sale price is applied when you check out. These pieces are in the collection as well, at their usual prices, and stay there when the sale ends.'
    : 'These pieces are in the collection as well.';
  host.appendChild(note);

  stillWhenUnseen(host);
}

/* Nothing that cannot be seen is allowed to cost anything.

   The hero and the closing band are the two decorated parts of this
   page: embers rising, debris drifting, a ring turning, a halo
   breathing. Every one of those is a layer the browser composites on
   every frame -- and it goes on doing it while the piece is four
   screens above you and you are reading prices.

   Between them is the shop itself, which is most of the page and the
   part people actually scroll. So each decorated section is marked
   `is-still` whenever it is off screen, and the stylesheet pauses
   what is inside it. Paused, not removed: it picks up where it left
   off, so coming back to the top looks like coming back to the top
   rather than like a reset.

   The class marks the UNSEEN state deliberately. If this never runs
   -- no observer, a thrown error, anything -- every section stays
   unmarked and therefore animated, which is exactly the behaviour
   the page had before. The optimisation can fail; the page cannot. */
function stillWhenUnseen(host) {
  if (typeof IntersectionObserver !== 'function') return;
  const parts = host.querySelectorAll('.cmp__head, .cmp__outro');
  if (!parts.length) return;
  const obs = new IntersectionObserver((entries) => {
    for (const e of entries) {
      e.target.classList.toggle('is-still', !e.isIntersecting);
    }
  }, { rootMargin: '120px' });
  /* 120px of slack, so a section starts moving again just before its
     first pixel arrives rather than visibly waking up once it is
     already in view. */
  parts.forEach((n) => obs.observe(n));
}

main().catch(() => fail());
