/* ------------------------------------------------------------------
   Public content page: page.html?slug=terms
   Renders a row of the `pages` table that admin/pages.html edits.
------------------------------------------------------------------- */
import { pages } from './db.js';
import { showState, showError } from './storefront.js';

const slug = (new URLSearchParams(location.search).get('slug') || '').trim().toLowerCase();
const head = document.querySelector('[data-head]');
const titleEl = document.querySelector('[data-title]');
const bodyEl = document.querySelector('[data-body]');
const stateEl = document.querySelector('[data-state]');

/* ---- sanitiser ----------------------------------------------------
   pages.body_html is HTML typed by an admin (the editor labels it
   "Body (HTML)" and saves the textarea verbatim). Admin-only authorship
   is a trust boundary we do not rely on alone: a compromised or phished
   staff account would otherwise get stored XSS on every visitor. So the
   HTML is parsed inertly (DOMParser never runs scripts or loads images)
   and REBUILT from an allowlist of tags/attributes; anything else is
   unwrapped to its text, and script/style content is dropped entirely. */
const ALLOWED = new Set([
  'h2', 'h3', 'h4', 'p', 'ul', 'ol', 'li', 'strong', 'b', 'em', 'i', 'u',
  'br', 'hr', 'a', 'blockquote', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'span'
]);
const DROP_WHOLE = new Set(['script', 'style', 'iframe', 'object', 'embed', 'noscript', 'template', 'svg', 'math']);

function safeHref(raw) {
  const v = String(raw || '').trim();
  if (!v) return null;
  /* Allowlist schemes (strips javascript:, data:, vbscript:); relative URLs
     and fragments are fine. Control chars are removed first because browsers
     ignore them inside a scheme ("java\tscript:"). */
  const compact = v.replace(/[\u0000- ]/g, '');
  if (/^(https?:|mailto:|tel:)/i.test(compact)) return v;
  if (/^[a-z][a-z0-9+.-]*:/i.test(compact)) return null;
  return v;
}

function clean(node, out) {
  node.childNodes.forEach((n) => {
    if (n.nodeType === Node.TEXT_NODE) { out.appendChild(document.createTextNode(n.nodeValue)); return; }
    if (n.nodeType !== Node.ELEMENT_NODE) return;
    const tag = n.tagName.toLowerCase();
    if (DROP_WHOLE.has(tag)) return;
    if (!ALLOWED.has(tag)) { clean(n, out); return; } // unwrap, keep text
    const el = document.createElement(tag);
    if (tag === 'a') {
      const href = safeHref(n.getAttribute('href'));
      if (href) {
        el.setAttribute('href', href);
        if (/^https?:/i.test(href)) { el.target = '_blank'; el.rel = 'noopener noreferrer'; }
      }
    }
    if (tag === 'td' || tag === 'th') {
      ['colspan', 'rowspan'].forEach((a) => {
        const v = parseInt(n.getAttribute(a), 10);
        if (v > 1 && v < 20) el.setAttribute(a, v);
      });
    }
    clean(n, el);
    out.appendChild(el);
  });
  return out;
}

function renderBody(html) {
  const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
  const frag = clean(doc.body, document.createDocumentFragment());
  /* Wide tables must scroll inside themselves, never widen the page at 390px. */
  frag.querySelectorAll('table').forEach((t) => {
    const w = document.createElement('div');
    w.className = 'prose__scroll';
    t.replaceWith(w);
    w.appendChild(t);
  });
  bodyEl.replaceChildren(frag);
}

function notFound() {
  head.hidden = true;
  bodyEl.hidden = true;
  document.title = 'Page not found | Purestance';
  showState(stateEl, {
    title: 'We could not find that page',
    text: 'It may have moved, or it is not available just yet.',
    action: { label: 'Back to home', href: 'index.html' }
  });
}

async function load() {
  stateEl.replaceChildren();
  /* Slugs are lowercase words and hyphens; anything else cannot be a row. */
  if (!/^[a-z0-9-]{1,60}$/.test(slug)) { notFound(); return; }
  try {
    /* RLS already hides unpublished rows from the public; is_published is
       re-checked so an admin previewing a draft does not see it as live. */
    const p = await pages.bySlug(slug);
    if (!p || !p.is_published) { notFound(); return; }
    head.hidden = false;
    bodyEl.hidden = false;
    titleEl.textContent = p.title;
    document.title = `${p.seo_title || p.title} | Purestance`;
    const meta = document.querySelector('meta[name="description"]');
    if (meta && p.seo_description) meta.content = p.seo_description;
    renderBody(p.body_html);
    if (!bodyEl.textContent.trim()) {
      showState(stateEl, { title: 'This page is being written', text: 'Please check back soon.' });
    }
  } catch (err) {
    console.warn('Page load failed:', err);
    head.hidden = true;
    showError(stateEl, load);
  }
}

load();
