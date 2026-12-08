/* ------------------------------------------------------------------
   Admin shell — sidebar, auth guard, toasts, small helpers.
   Every admin page calls mountShell() first.
------------------------------------------------------------------- */
import { sb, requireAdmin, signOut, escapeHtml } from '../../assets/js/sb.js';
import { money as moneyFmt } from '../../assets/js/config.js';
/* chrome.js imports nothing, so it has already drawn the sidebar by
   the time this module -- which waits on the Supabase CDN -- runs. */
/* Namespace imports, deliberately, not named ones.

   A missing NAMED export is a hard link error: the module graph fails
   to assemble, nothing in it runs, and every admin page -- all of
   which open with `await mountShell()` at the top level -- sits on its
   loading text for ever with no message. A namespace import cannot
   fail that way. A name that is not there is simply undefined, and the
   call below is written to survive that.

   This is not hypothetical. These files are separate HTTP requests
   with their own cache lifetimes (ten minutes on GitHub Pages), so
   for a window after every deploy a browser can hold the NEW shell.js
   against the OLD chrome.js. Pairing a new export with a new named
   import of it took the whole admin down for exactly that window. The
   badge is furniture; it must never be able to do that again. */
import * as chrome from './chrome.js';
import * as db from '../../assets/js/db.js';

/* config.money is an Intl.NumberFormat (an object), but most admin screens
   call money(value) as a function and would throw as soon as a row existed.
   Export something that works both ways: money(v) and money.format(v). */
const money = Object.assign((v) => moneyFmt.format(Number(v) || 0), { format: (v) => moneyFmt.format(v) });

export { money, escapeHtml };

export async function mountShell() {
  /* The admin check is two network round trips, and the sidebar used to
     wait for both of them. On every single page that meant about two
     seconds with no navigation on screen -- it looked as though the
     chrome had fallen off and come back.

     Now the sidebar is drawn before anything is awaited at all, from a
     synchronous look at storage. It is only nav links (a constant in
     this public file) and the reader's own email, so nothing is
     disclosed by drawing it early. With no stored session nothing is
     drawn, so a signed-out visitor is redirected without a flash of
     admin furniture. */
  let aside = chrome.drawnAside();

  const profile = await requireAdmin();
  if (!profile) {
    /* Redirecting, or the guard has replaced the body. Either way the
       optimistic chrome must not linger. */
    if (aside) {
      const layout = aside.closest('.layout');
      if (layout && layout.parentNode) layout.remove();
    }
    return null;
  }

  if (!aside) aside = chrome.drawShell(profile);
  else {
    const who = aside.querySelector('[data-who]');
    if (who) who.innerHTML = escapeHtml(profile.email || '') + '<br>' + escapeHtml(profile.role);
  }

  /* chrome.js drew the sign-out button before it could do anything
     about it. Take it over now, and honour a press that happened
     while we were still loading. */
  const out = aside.querySelector('#sign-out');
  const doSignOut = async () => { await signOut(); location.href = 'login.html'; };
  aside.addEventListener('admin:signout', doSignOut);
  if (out && out.dataset.armed === '1') doSignOut();

  document.documentElement.classList.add('shell-ready');

  countNewOrders();

  return profile;
}

/* ------------------------------------------------------------------
   The count on the Orders link.

   What it counts is the orders that are still waiting for somebody --
   the same set the New orders tab shows -- not the ones that have
   arrived since the admin last looked. That distinction is the whole
   design. A since-you-last-looked badge is cleared by opening the
   page, so glancing at Orders and then being interrupted loses the
   signal entirely; this one is cleared by packing the order, which is
   the thing that actually needs to happen. Two waiting orders show a
   2 until both are dealt with, from whichever admin screen you are on.

   It is deliberately not awaited by mountShell. A count is furniture;
   if it is slow or it fails, the page it decorates has already drawn,
   and a sidebar with no badge on it is exactly what every admin page
   looked like yesterday. A failure is swallowed for the same reason --
   there is nothing useful to tell anybody, and a toast saying the
   badge could not load would be worse than no badge.

   It runs again when the tab is brought back to the front, which is
   what makes it feel live: leave the admin open, an order comes in,
   come back to the tab, the number is there. It does not poll. A
   query every few seconds, on every open admin tab, all day, to move
   a number that the admin will see the moment they look anyway, is
   not worth what it costs.
------------------------------------------------------------------- */
async function countNewOrders() {
  try {
    /* Every one of these can be missing against a half-stale copy of
       its file. None of them may throw, and none of them may guess:
       a badge drawn from a status list we had to invent would be a
       confident wrong number, which is worse than no badge. */
    const statuses = db.NEW_ORDER_STATUSES;
    if (!statuses || !db.orders || !chrome.setNavBadge) return;
    const counts = await db.orders.stageCounts({ waiting: statuses });
    chrome.setNavBadge('orders.html', counts.waiting);
  } catch (err) { /* furniture: never let it reach the page */ }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && chrome.drawnAside()) countNewOrders();
});

/* ---------------- toast ---------------- */
let toastEl = null;
let toastTimer = null;

export function toast(message, isError = false, detail = '') {
  if (!toastEl) {
    toastEl = document.createElement('div');
    toastEl.className = 'toast';
    toastEl.setAttribute('role', 'status');
    toastEl.setAttribute('aria-live', 'polite');
    document.body.appendChild(toastEl);
  }
  const kids = [document.createTextNode(message)];
  if (detail) {
    const d = document.createElement('div');
    d.className = 'toast__detail';
    d.textContent = detail;   // technical detail, kept small so a problem stays diagnosable
    kids.push(d);
  }
  toastEl.replaceChildren(...kids);
  toastEl.classList.toggle('is-error', isError);
  void toastEl.offsetWidth;
  toastEl.classList.add('is-on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('is-on'), isError ? 9000 : 3000);
}

/**
 * Turns a thrown error into a sentence the owner can act on. The original
 * technical message is shown underneath in smaller type so a developer can
 * still diagnose it.
 */
export function humanError(err) {
  const raw = err?.message || String(err);
  const blob = `${raw} ${err?.details || ''} ${err?.hint || ''}`;
  const code = err?.code;

  if (code === '42501' || /row-level security|permission denied/i.test(blob)) {
    return 'Your account is not allowed to do that. Make sure you are signed in with the owner (admin) account, then try again.';
  }
  if (code === 'PGRST301' || /jwt (expired|invalid)|not authenticated/i.test(blob)) {
    return 'Your sign-in has expired. Reload the page and sign in again, then repeat that step.';
  }
  if (code === '23505' || /duplicate key|already exists/i.test(blob)) {
    if (/sku/i.test(blob)) return 'That stock code (SKU) is already used by another size. Choose a different one.';
    if (/coupons?_code/i.test(blob)) return 'A coupon with that code already exists. Choose a different code.';
    if (/slug/i.test(blob)) return 'That web address is already used by something else. Change the web address slightly, for example by adding a word.';
    if (/product_options_|product_option_values_/i.test(blob)) return 'That size or option already exists on this product.';
    return 'Something with the same name or code already exists. Change it and try again.';
  }
  if (code === '23503' || /foreign key/i.test(blob)) {
    return 'This cannot be removed because something else still depends on it, such as an existing order. Hide it instead of deleting it.';
  }
  if (code === '23514' || /check constraint/i.test(blob)) {
    return 'One of the numbers is not allowed, for example a negative price or stock. Check the figures and try again.';
  }
  if (code === '23502' || /null value in column/i.test(blob)) {
    return 'A required field was left empty. Fill in every field marked with * and try again.';
  }
  if (/failed to fetch|networkerror|load failed|network request failed/i.test(blob)) {
    return 'Could not reach the server. Check your internet connection and try again.';
  }
  if (/payload too large|entity too large|exceeded the maximum/i.test(blob)) {
    return 'That file is too large. Use a smaller image (under 50 MB) and try again.';
  }
  if (/mime type|not supported|invalid.*image/i.test(blob)) {
    return 'That file type is not accepted. Use a JPG, PNG or WebP image.';
  }
  return 'Something went wrong and it was not saved. Try again; if it keeps happening, send the line below to whoever built your site.';
}

export function reportError(err) {
  const raw = err?.message || String(err);
  const human = humanError(err);
  toast(human, true, `${err?.code ? err.code + ': ' : ''}${raw}`);
  console.error(err);
}

/* ---------------- plain-English building blocks ---------------- */

/**
 * Standard empty state: what this is, why it is empty, and the single next
 * action. `action` is an element (a button or link) or null.
 */
export function emptyState(title, why, action = null) {
  return [
    el('h3', {}, title),
    el('p', { style: action ? '' : 'margin:0' }, why),
    action
  ].filter(Boolean);
}

/** A collapsible "How this works" box. Open by default unless `open` is false. */
export function helpBox(title, bodyNodes, { open = true } = {}) {
  const d = el('details', { class: 'help', ...(open ? { open: true } : {}) },
    el('summary', {}, title),
    el('div', { class: 'help__body' }, ...[].concat(bodyNodes)));
  return d;
}

/* ---------------- small helpers ---------------- */
export function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k === 'html') n.innerHTML = v;
    else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? '' : v);
  }
  kids.flat().forEach((k) => k != null && n.append(k));
  return n;
}

export function confirmAction(message) {
  return window.confirm(message);
}

export function qs(name) {
  return new URLSearchParams(location.search).get(name);
}

export function fmtDate(value) {
  if (!value) return '—';
  return new Date(value).toLocaleDateString('en-IN', {
    day: '2-digit', month: 'short', year: 'numeric'
  });
}

export function fmtDateTime(value) {
  if (!value) return '—';
  return new Date(value).toLocaleString('en-IN', {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
  });
}

/** Primary image URL from a product row that embedded product_images. */
export function primaryImage(product) {
  const imgs = product?.images || [];
  if (!imgs.length) return null;
  const sorted = [...imgs].sort((a, b) =>
    (b.is_primary ? 1 : 0) - (a.is_primary ? 1 : 0) || (a.position ?? 0) - (b.position ?? 0));
  return sorted[0]?.url || null;
}

/** Debounce for search inputs. */
export function debounce(fn, ms = 300) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

/* ---------------- CSV export ---------------- */

/**
 * One CSV cell. A value starting with = + - or @ (or a tab/CR, which some
 * spreadsheets also treat as a formula lead-in) is prefixed with ' so Excel
 * shows it as text instead of executing a formula a customer typed into
 * their name or email. Then standard RFC 4180 quoting.
 */
export function csvCell(value) {
  let s = value == null ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

/** Builds the CSV in the browser and triggers a download; no server call. */
export function downloadCsv(filename, header, rows) {
  const text = [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n');
  // BOM so Excel reads UTF-8 (names with accents, rupee sign) correctly.
  const url = URL.createObjectURL(new Blob(['﻿', text], { type: 'text/csv;charset=utf-8' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
