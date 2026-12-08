/* ------------------------------------------------------------------
   The admin sidebar, drawn before anything else can get in the way.

   This file imports NOTHING. That is its entire reason for existing.

   shell.js imports sb.js, which imports the Supabase client from a
   CDN. A module graph does not evaluate until every module in it has
   been fetched, so until that CDN request came back -- about a third
   of a second on a good connection -- no admin page could draw its
   own navigation. Every click therefore showed a bare white page with
   the content in it and no chrome, and then the chrome arrived. That
   is the blink.

   So the chrome moved here, where it depends on nothing but the DOM,
   and every admin page loads it directly in <head>. It is drawn from
   a synchronous look at storage, in the same frame the content paints.

   Nothing here is a security boundary. It decides whether to paint
   furniture, not whether anyone may read or write anything;
   requireAdmin() in shell.js still does the real check, still runs on
   every page, and still turns the page away. The worst a wrong guess
   here can do is show a sidebar for a moment to somebody who is about
   to be redirected to the login screen.
------------------------------------------------------------------- */

export const NAV = [
  { label: 'Overview', items: [
    { href: 'index.html',      text: 'Dashboard' },
    { href: 'analytics.html',  text: 'Analytics' }
  ]},
  { label: 'Products', items: [
    { href: 'products.html',   text: 'Products' },
    { href: 'categories.html', text: 'Categories' },
    { href: 'inventory.html',  text: 'Stock levels' }
  ]},
  { label: 'Website', items: [
    { href: 'lookbook.html',  text: 'Lookbook' },
    { href: 'home.html',      text: 'Home page' },
    { href: 'campaigns.html', text: 'Sale pages' },
    { href: 'pages.html',     text: 'Policy pages' }
  ]},
  { label: 'Sales', items: [
    { href: 'orders.html',     text: 'Orders' },
    { href: 'returns.html',    text: 'Returns' },
    { href: 'customers.html',  text: 'Customers' },
    { href: 'reviews.html',    text: 'Reviews' },
    { href: 'coupons.html',    text: 'Coupons' },
    { href: 'newsletter.html', text: 'Newsletter' }
  ]},
  { label: 'Store setup', items: [
    { href: 'shipping.html', text: 'Shipping' },
    { href: 'settings.html', text: 'Settings' }
  ]}
];

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/* Is somebody signed in? Answered without a single await.

   supabase-js keeps its session in localStorage under a key shaped
   `sb-<project>-auth-token`. getSession() reads that same storage, but
   it is async, and a task is long enough for the page to paint once
   without a sidebar. We are not reading the token or trusting it --
   only asking whether to paint. */
function looksSignedIn() {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && /^sb-.*-auth-token$/.test(k) && localStorage.getItem(k)) return true;
    }
  } catch (e) { /* private mode: wait for the real answer */ }
  return false;
}

let aside = null;

/** The sidebar currently on the page, if one has been drawn. */
export const drawnAside = () => aside;

export function drawShell(who) {
  if (aside) return aside;

  const here = (location.pathname.split('/').pop() || 'index.html').toLowerCase();

  aside = document.createElement('aside');
  aside.className = 'sidebar';
  aside.innerHTML = `
    <div class="sidebar__brand">Purestance</div>
    <div class="sidebar__sub">Administration</div>
    ${NAV.map((g) => `
      <div class="sidebar__group">
        <div class="sidebar__label">${g.label}</div>
        ${g.items.map((i) => `
          <a class="nav" href="${i.href}"${
            i.href.toLowerCase() === here ? ' aria-current="page"' : ''
          }>${i.text}<span class="nav__count" data-count-for="${
            esc(i.href)}" hidden></span></a>`).join('')}
      </div>`).join('')}
    <div class="sidebar__foot">
      <div class="sidebar__who" data-who>${esc((who && who.email) || '')}${
        who && who.role ? '<br>' + esc(who.role) : ''}</div>
      <button class="sidebar__out" type="button" id="sign-out">Sign out</button>
      <br><a class="sidebar__out" href="../index.html" target="_blank" rel="noopener">View store ↗</a>
    </div>`;

  const main = document.querySelector('main') || document.createElement('main');
  main.classList.add('main');

  const layout = document.createElement('div');
  layout.className = 'layout';
  document.body.insertBefore(layout, document.body.firstChild);
  layout.append(aside, main);

  /* Signing out needs the Supabase client, which is exactly what this
     file refuses to wait for. So remember the intent and let shell.js
     carry it out the moment it is ready -- a button that looks live
     and does nothing is worse than one that takes a beat. */
  aside.querySelector('#sign-out').addEventListener('click', (e) => {
    const btn = e.currentTarget;
    if (btn.dataset.armed === '1') return;
    btn.dataset.armed = '1';
    btn.textContent = 'Signing out…';
    aside.dispatchEvent(new CustomEvent('admin:signout', { bubbles: true }));
  });

  return aside;
}

/* ------------------------------------------------------------------
   The count that sits on a nav link.

   Every link is drawn with an empty, hidden slot for one, so whatever
   fills it later is only writing text into an element that is already
   on the page -- no re-render, nothing that can land while somebody is
   mid-click, and no layout shift beyond the badge itself appearing.

   This file still imports nothing. It knows how to SHOW a number; it
   does not know how to find one out. shell.js, which has the database
   client, does the counting and calls this.

   count: a number shows that number (over 99 becomes 99+), 0 or null
   hides the badge again -- which matters, because the last order
   getting packed has to take the badge away as surely as a new one
   brought it.
------------------------------------------------------------------- */
export function setNavBadge(href, count) {
  if (!aside) return;
  const el = aside.querySelector(`.nav__count[data-count-for="${CSS.escape(href)}"]`);
  if (!el) return;

  const n = Number(count);
  if (!Number.isFinite(n) || n <= 0) {
    el.hidden = true;
    el.textContent = '';
    el.removeAttribute('aria-label');
    return;
  }

  el.textContent = n > 99 ? '99+' : String(n);
  /* The number alone is read out as a bare digit after the link's
     name -- "Orders 2" -- which could be a quantity of anything. */
  el.setAttribute('aria-label', `${n} new ${n === 1 ? 'order' : 'orders'}`);
  el.hidden = false;
}

/* Draw at once, if there is any sign of a session. Runs on import,
   which for every admin page is while the Supabase client is still in
   flight. */
function boot() {
  if (looksSignedIn()) drawShell(null);
}
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
  boot();
}
