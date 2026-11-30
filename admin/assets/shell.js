/* ------------------------------------------------------------------
   Admin shell — sidebar, auth guard, toasts, small helpers.
   Every admin page calls mountShell() first.
------------------------------------------------------------------- */
import { requireAdmin, signOut, escapeHtml } from '../../assets/js/sb.js';
import { money as moneyFmt } from '../../assets/js/config.js';

/* config.money is an Intl.NumberFormat (an object), but most admin screens
   call money(value) as a function and would throw as soon as a row existed.
   Export something that works both ways: money(v) and money.format(v). */
const money = Object.assign((v) => moneyFmt.format(Number(v) || 0), { format: (v) => moneyFmt.format(v) });

export { money, escapeHtml };

const NAV = [
  { label: 'Catalogue', items: [
    { href: 'index.html',      text: 'Dashboard' },
    { href: 'products.html',   text: 'Products' },
    { href: 'categories.html', text: 'Categories' },
    { href: 'inventory.html',  text: 'Inventory' }
  ]},
  { label: 'Storefront', items: [
    { href: 'lookbook.html', text: 'Lookbook' },
    { href: 'home.html',     text: 'Home page' },
    { href: 'pages.html',    text: 'Content pages' }
  ]},
  { label: 'Selling', items: [
    { href: 'orders.html',    text: 'Orders' },
    { href: 'customers.html', text: 'Customers' },
    { href: 'newsletter.html', text: 'Newsletter' },
    { href: 'coupons.html',   text: 'Coupons' },
    { href: 'reviews.html',   text: 'Reviews' }
  ]},
  { label: 'Configuration', items: [
    { href: 'shipping.html', text: 'Shipping' },
    { href: 'settings.html', text: 'Settings' }
  ]}
];

/**
 * Guards the page and renders the sidebar around existing <main>.
 * Resolves to the admin profile, or null if the guard redirected.
 */
export async function mountShell() {
  const profile = await requireAdmin();
  if (!profile) return null;

  const here = (location.pathname.split('/').pop() || 'index.html').toLowerCase();

  const aside = document.createElement('aside');
  aside.className = 'sidebar';
  aside.innerHTML = `
    <div class="sidebar__brand">SANJU</div>
    <div class="sidebar__sub">Administration</div>
    ${NAV.map((g) => `
      <div class="sidebar__group">
        <div class="sidebar__label">${g.label}</div>
        ${g.items.map((i) => `
          <a class="nav" href="${i.href}"${
            i.href.toLowerCase() === here ? ' aria-current="page"' : ''
          }>${i.text}</a>`).join('')}
      </div>`).join('')}
    <div class="sidebar__foot">
      <div class="sidebar__who">${escapeHtml(profile.email || '')}<br>${escapeHtml(profile.role)}</div>
      <button class="sidebar__out" type="button" id="sign-out">Sign out</button>
      <br><a class="sidebar__out" href="../index.html" target="_blank" rel="noopener">View store ↗</a>
    </div>`;

  const main = document.querySelector('main') || document.createElement('main');
  main.classList.add('main');

  const layout = document.createElement('div');
  layout.className = 'layout';
  document.body.insertBefore(layout, document.body.firstChild);
  layout.append(aside, main);

  aside.querySelector('#sign-out').addEventListener('click', async () => {
    await signOut();
    location.href = 'login.html';
  });

  return profile;
}

/* ---------------- toast ---------------- */
let toastEl = null;
let toastTimer = null;

export function toast(message, isError = false) {
  if (!toastEl) {
    toastEl = document.createElement('div');
    toastEl.className = 'toast';
    toastEl.setAttribute('role', 'status');
    toastEl.setAttribute('aria-live', 'polite');
    document.body.appendChild(toastEl);
  }
  toastEl.textContent = message;
  toastEl.classList.toggle('is-error', isError);
  void toastEl.offsetWidth;
  toastEl.classList.add('is-on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('is-on'), isError ? 6000 : 3000);
}

/**
 * Turns a thrown Supabase error into something a human can act on.
 * RLS denials are the most common and the least self-explanatory.
 */
export function reportError(err) {
  const msg = err?.message || String(err);
  if (err?.code === '42501' || /row-level security/i.test(msg)) {
    toast('Permission denied by the database. Your account may not have the admin role.', true);
  } else if (err?.code === '23505') {
    toast('That already exists — a slug or SKU must be unique.', true);
  } else if (err?.code === '23503') {
    toast('Something still references this record, so it cannot be deleted.', true);
  } else {
    toast(msg, true);
  }
  console.error(err);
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
