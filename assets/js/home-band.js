/* ------------------------------------------------------------------
   The home page's campaign band.

   One question, asked once: is there a running campaign that asked to
   be on the home page? The database answers with a row or with
   nothing, and nothing is the ordinary case.

   Detachment is the whole design. When the admin switches the band
   off, or the sale ends, or this read fails, no element is created at
   all -- not an empty one, not a hidden one. index.html is then
   byte-for-byte the page it is today: nothing is reserved, nothing
   shifts, nothing is left behind to go stale. That is why this file
   creates its own section rather than filling in a placeholder the
   home page keeps for it: a placeholder is a thing that can be left
   behind.
------------------------------------------------------------------- */
import { campaigns } from './db.js';

const KNOWN_THEMES = ['minimal', 'doom'];

/* Same rule as the campaign page: keep the admin's hue, but darken it
   until white text on it is readable. Unreadable is not a choice they
   are making on purpose. */
function safeColour(v) {
  const raw = String(v || '').trim();
  if (!/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(raw)) return '#8a1c1c';
  let h = raw.slice(1);
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  let rgb = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  const lum = (c) => {
    const s = c.map((v) => {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * s[0] + 0.7152 * s[1] + 0.0722 * s[2];
  };
  let guard = 0;
  while (lum(rgb) > 0.18 && guard++ < 40) {
    rgb = rgb.map((c) => Math.max(0, Math.round(c * 0.92)));
  }
  return '#' + rgb.map((c) => c.toString(16).padStart(2, '0')).join('');
}

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/* Only ever used as an <img src>. A data: or javascript: URL from a
   compromised row has no business being fetched by the home page. */
function safeImg(u) {
  /* uploadImage answers { url, path }, and the campaign screen used to
     store the whole object. Rows written then hold a JSON blob rather
     than an address, and they are in the database now -- fixing the
     admin does not go back and mend them. Read either shape. */
  let raw = u;
  if (raw && typeof raw === 'object') raw = raw.url;
  if (typeof raw === 'string' && raw.charAt(0) === '{') {
    try { raw = (JSON.parse(raw) || {}).url; } catch (e) { /* not JSON */ }
  }
  if (!raw) return '';
  try {
    const url = new URL(String(raw), location.href);
    return (url.protocol === 'https:' || url.protocol === 'http:') ? url.href : '';
  } catch (e) { return ''; }
}

/* The same lockup rule the campaign page uses: the admin writes
   "Avengers | Doomsday" and gets two weights of word, the first in
   metal and the second in the drop's own colour. Split on the FIRST
   pipe only, so a title with two of them keeps the rest rather than
   quietly losing it. A title with no pipe is one line, exactly as it
   has always been. */
function titleHTML(raw) {
  const i = String(raw).indexOf('|');
  if (i < 0) return `<span class="hband__title-a">${esc(raw)}</span>`;
  const a = raw.slice(0, i).trim();
  const b = raw.slice(i + 1).trim();
  if (!a || !b) {
    return `<span class="hband__title-a">${esc(raw.replace('|', ' ').trim())}</span>`;
  }
  return `<span class="hband__title-a">${esc(a)}</span>` +
         `<span class="hband__title-b">${esc(b)}</span>`;
}

function countdown(node, endsAt, onOver) {
  const end = Date.parse(endsAt);
  if (!isFinite(end)) { node.remove(); return; }
  const p = (n) => String(n).padStart(2, '0');
  const cell = (n, l) =>
    `<i class="hband__cell"><b>${p(n)}</b><span>${l}</span></i>`;
  let t = 0;
  function paint() {
    const left = end - Date.now();
    if (left <= 0) { clearInterval(t); onOver(); return; }
    node.innerHTML =
      cell(Math.floor(left / 864e5), 'days') +
      cell(Math.floor(left / 36e5) % 24, 'hrs') +
      cell(Math.floor(left / 6e4) % 60, 'min') +
      cell(Math.floor(left / 1e3) % 60, 'sec');
  }
  paint();
  t = setInterval(paint, 1000);
  window.addEventListener('pagehide', () => clearInterval(t), { once: true });
}

(async function () {
  /* The band belongs under the runway. No runway, no band -- this is
     the home page's section and it does not go wandering onto other
     pages that happen to load this file. */
  const runway = document.querySelector('runway-section');
  if (!runway) return;

  let band = null;
  try {
    band = await campaigns.homeBand();
  } catch (err) {
    /* A sale nobody can read is a sale nobody is told about. The home
       page is unchanged, which is exactly the off state. */
    return;
  }
  if (!band || !band.slug) return;

  const theme = KNOWN_THEMES.indexOf(String(band.theme)) > -1 ? band.theme : 'minimal';
  const art = safeImg(band.home_banner_url);
  const href = 'campaign.html?sale=' + encodeURIComponent(band.slug);

  const sec = document.createElement('section');
  sec.className = 'hband hband--' + theme + (art ? ' has-art' : '');
  sec.style.setProperty('--cmp-accent', safeColour(band.accent_colour));
  sec.innerHTML =
    (art ? `<img class="hband__art" src="${esc(art)}" alt="" ` +
           'loading="lazy" decoding="async" width="1800" height="700">' : '') +
    '<span class="hband__scene" aria-hidden="true"></span>' +
    '<span class="hband__embers" aria-hidden="true">' +
      '<i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i>' +
    '</span>' +
    '<span class="hband__fog" aria-hidden="true"></span>' +
    '<div class="hband__in">' +
      '<p class="hband__eyebrow">Limited edition</p>' +
      `<h2 class="hband__title">${titleHTML(band.title)}</h2>` +
      (band.headline ? `<p class="hband__sub">${esc(band.headline)}</p>` : '') +
      '<div class="hband__foot">' +
        (band.ends_at ? '<p class="hband__cd" data-cd></p>' : '') +
        `<a class="hband__cta" href="${esc(href)}">Enter the drop ` +
        '<span aria-hidden="true">&rarr;</span></a>' +
      '</div>' +
    '</div>';

  runway.insertAdjacentElement('afterend', sec);

  if (band.ends_at) {
    countdown(sec.querySelector('[data-cd]'), band.ends_at, () => {
      /* The sale ended while the page was open. Take the band away
         rather than leave a dead clock advertising it -- the campaign
         page would turn the visitor away anyway. */
      sec.remove();
    });
  }
})();
