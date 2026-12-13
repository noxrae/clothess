/* ------------------------------------------------------------------
   Shared site chrome — header, footer, styling-bag dialog, toast.
   Injected into every page so there is one source for all of them.
   Must run before bag.js and runway.js (script order in each page).
------------------------------------------------------------------- */
(function (w, d) {
  'use strict';

  var S = w.SITE;
  if (!S) return;

  var here = (location.pathname.split('/').pop() || 'index.html').toLowerCase();

  function el(tag, cls, attrs) {
    var n = d.createElement(tag);
    if (cls) n.className = cls;
    if (attrs) for (var k in attrs) if (attrs[k] != null) n.setAttribute(k, attrs[k]);
    return n;
  }

  /* ---------------- header ---------------- */
  function header() {
    var h = el('header', 'site-header shopify-section-group-header-group');

    var brand = el('a', 'brand', { href: 'index.html', 'aria-label': S.brand.name + ' home' });

    /* The monogram, beside the wordmark rather than instead of it. The
       drawn lockup stacks the mark above the letters and is close to
       square, which in an 88px bar would leave the word too small to
       read; set side by side, each stays the size it wants to be.

       alt is empty on purpose -- the anchor already carries the name
       for a screen reader, and labelling the picture too would read
       the brand out twice. */
    var logo = el('img', 'brand-logo', {
      src: 'assets/brand/purestance-monogram.png',
      alt: '', width: '303', height: '360', decoding: 'async'
    });
    brand.appendChild(logo);

    var mark = el('span', 'brand-mark');
    mark.textContent = S.brand.name;
    /* A custom property, not an inline letter-spacing: inline styles
       beat every media query, and a long brand name has to be allowed
       to tighten on a narrow phone. */
    mark.style.setProperty('--brand-tracking', S.brand.tracking);
    brand.appendChild(mark);
    h.appendChild(brand);

    var nav = el('nav', null, { 'aria-label': 'Main navigation' });
    S.nav.forEach(function (link) {
      var a = el('a', null, { href: link.href });
      a.textContent = link.label;
      var target = link.href.split('#')[0].toLowerCase();
      if (target === here) a.setAttribute('aria-current', 'page');
      if (S.navHideOnPhone.indexOf(link.label) > -1) a.classList.add('hide-phone');
      nav.appendChild(a);
    });
    h.appendChild(nav);

    var bag = el('button', null, { id: 'open-bag', type: 'button', 'aria-label': 'Open styling bag' });
    bag.innerHTML =
      '<svg width="22" height="24" viewBox="0 0 24 26" fill="none" stroke="currentColor" ' +
      'stroke-width="1.3" aria-hidden="true"><path d="M4 8h16l1 16H3L4 8zM8 8V6a4 4 0 0 1 8 0v2"/></svg>' +
      '<span data-cart-count>0</span>';
    h.appendChild(bag);

    return h;
  }

  /* ---------------- footer ---------------- */
  function footer() {
    var f = el('footer', 'site-footer');
    var inner = el('div', 'site-footer__inner');

    var lead = el('div', 'site-footer__lead');
    var mk = el('span', 'brand-mark brand-mark--lg');
    mk.textContent = S.brand.name;
    mk.style.setProperty('--brand-tracking', S.brand.tracking);
    lead.appendChild(mk);
    var tag = el('p', 'site-footer__tagline');
    tag.textContent = S.brand.tagline;
    lead.appendChild(tag);
    inner.appendChild(lead);

    var cols = el('div', 'site-footer__cols');
    S.footer.forEach(function (col) {
      var c = el('div', 'site-footer__col');
      var t = el('h4');
      t.textContent = col.title;
      c.appendChild(t);
      var ul = el('ul');
      col.links.forEach(function (link) {
        var li = d.createElement('li');
        var a = el('a', null, { href: link.href });
        a.textContent = link.label;
        li.appendChild(a);
        /* A conditional link starts hidden. Something that knows
           whether the feature is switched on reveals it later; if
           nothing does, the shopper never sees a dead end. */
        if (link.when) {
          li.hidden = true;
          li.setAttribute('data-when', link.when);
        }
        /* A category link stays visible until something establishes
           the category is empty -- the opposite way round to `when`,
           because a failed lookup should leave the shop's own aisles
           listed rather than strip them all out. */
        if (link.category) li.setAttribute('data-category', link.category);
        ul.appendChild(li);
      });
      c.appendChild(ul);
      cols.appendChild(c);
    });
    inner.appendChild(cols);
    f.appendChild(inner);

    var base = el('div', 'site-footer__base');
    var small = d.createElement('p');
    small.textContent = '© ' + new Date().getFullYear() + ' ' + S.brand.name +
      '. All rights reserved.';
    base.appendChild(small);
    f.appendChild(base);

    return f;
  }

  /* ---------------- bag dialog + toast ---------------- */
  function bagDialog() {
    var dlg = el('dialog', null, { id: 'bag-dialog' });
    /* This used to be the demo's "outfit shortlist" with a Download
       button and a note saying no order is collected. It is a real
       shop now: the two things a shopper wants from here are to see
       the bag properly and to buy. */
    dlg.innerHTML =
      '<div class="bag-heading">' +
        '<h2>Your bag</h2>' +
        '<button id="close-bag" type="button" aria-label="Close bag">&times;</button>' +
      '</div>' +
      '<div id="bag-items"></div>' +
      '<p id="bag-total"></p>' +
      '<div class="bag-actions">' +
        '<a class="bag-cta" id="bag-checkout" href="checkout.html">Checkout</a>' +
        '<a class="bag-view" id="bag-view" href="cart.html">View bag</a>' +
      '</div>' +
      '<p class="bag-note">Delivery and any discount are shown at checkout.</p>';
    return dlg;
  }

  /* ---------------- mount ---------------- */
  function mount() {
    if (!d.querySelector('.site-header')) d.body.insertBefore(header(), d.body.firstChild);

    if (!d.querySelector('.site-footer') && !d.body.hasAttribute('data-no-footer')) {
      d.body.appendChild(footer());
    }
    if (!d.getElementById('bag-dialog')) d.body.appendChild(bagDialog());
    if (!d.getElementById('bag-status')) {
      d.body.appendChild(el('div', null, {
        id: 'bag-status', role: 'status', 'aria-live': 'polite'
      }));
    }

    /* The page title ends with the brand, unless it already says it.
       The test used to be for an em dash, which was standing in for
       "has the brand on it already" -- so a title joined with a pipe,
       the separator search results truncate least badly, came out as
       "Shop All | Purestance — Purestance". Ask the real question. */
    if (d.title.indexOf(S.brand.name) === -1) d.title = d.title + ' — ' + S.brand.name;
  }

  if (d.readyState === 'loading') d.addEventListener('DOMContentLoaded', mount);
  else mount();
})(window, document);
