/* ------------------------------------------------------------------
   Styling bag — prompt.txt section 10.3
   localStorage shortlist, dialog, toast, export.
   Exposed as window.StylingBag for the rest of the site.
------------------------------------------------------------------- */
(function (w, d) {
  'use strict';

  var KEY = 'runway-styling-bag-v3';
  var MAX_ENTRIES = 50;
  var MAX_QTY = 20;
  /* Product links are now internal pages, so a link is accepted only when it
     resolves to this same origin. */
  function safeUrl(raw) {
    var u = new URL(raw, location.href);
    if (u.origin !== location.origin) throw new Error('A product link is not recognised.');
    return u;
  }

  /* Variant ids are Postgres UUIDs. This was referenced but never defined, so
     read() threw, was swallowed, and the bag always loaded empty. */
  function isValidId(id) {
    return typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
  }

  var money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });

  /* ---------- catalog ---------- */
  var catalog = null;
  var variantIndex = null;
  /* Which revision of RUNWAY_CATALOG variantIndex was built from. null
     means nothing has been built yet. */
  var builtRev = null;

  function validate(cat) {
    if (!cat || !Array.isArray(cat.items)) throw new Error('The product list is unavailable.');
    cat.items.forEach(function (it) {
      if (typeof it.id !== 'string' || typeof it.name !== 'string') {
        throw new Error('The product list is unavailable.');
      }
      if (!isFinite(it.price) || it.price < 0) throw new Error('The product list is unavailable.');
      if (!Array.isArray(it.variants)) throw new Error('The product list is unavailable.');
      it.variants.forEach(function (v) {
        if (!isValidId(v.id) || typeof v.a !== 'boolean' || !Array.isArray(v.o)) {
          throw new Error('The product list is unavailable.');
        }
        v.o.forEach(function (o) {
          if (typeof o !== 'string') throw new Error('The product list is unavailable.');
        });
      });
    });
    return cat;
  }

  /* The index is memoised, but against a revision rather than for ever.

     catalog-cache.js bumps RUNWAY_CATALOG.rev every time items are
     registered, and registering REPLACES the item object -- so an
     index built earlier is holding the previous object and the
     previous availability, however fresh the catalog itself now is.
     Comparing the revision we built from with the one on the page is
     what makes a product page's fetch reach the bag.

     Getting this wrong is not subtle from the shopper's side: the
     remembered copy in localStorage is registered on import, before
     any network call, so a size restocked since their last visit was
     refused with "Please choose an available size" while the admin
     could see the stock sitting there. */
  function loadCatalog() {
    if (!w.RUNWAY_CATALOG) throw new Error('The product list could not load.');
    var rev = w.RUNWAY_CATALOG.rev || 0;
    if (catalog && builtRev === rev) return catalog;

    catalog = validate(w.RUNWAY_CATALOG);
    variantIndex = {};
    catalog.items.forEach(function (it) {
      it.variants.forEach(function (v) {
        variantIndex[v.id] = { item: it, variant: v };
      });
    });
    builtRev = rev;
    return catalog;
  }

  /* ---------- storage ---------- */
  function read() {
    try {
      var raw = w.localStorage.getItem(KEY);
      if (!raw) return [];
      var parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter(function (e) {
          return e && isValidId(e.id) &&
            Number.isSafeInteger(e.quantity) && e.quantity >= 1 && e.quantity <= MAX_QTY;
        })
        .slice(0, MAX_ENTRIES);
    } catch (e) { return []; }
  }

  function write(entries) {
    try { w.localStorage.setItem(KEY, JSON.stringify(entries.slice(0, MAX_ENTRIES))); }
    catch (e) { /* quota or private mode — the in-memory list still works */ }
  }

  var entries = [];

  /* ---------- toast ---------- */
  var toastTimer = null;
  function toast(text) {
    var el = d.getElementById('bag-status');
    if (!el) return;
    el.textContent = text;
    el.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('is-on'); }, 2500);
  }

  /* ---------- counter ---------- */
  /* What the header counts.

     This used to count only the entries the current page could resolve
     against its catalog, to stop a deleted size leaving the header
     promising "2" over an empty cart. That treated the symptom: the
     dead entry was hidden from the count and left in localStorage,
     where it still went to the server at checkout and had the whole
     order refused.

     It also broke the ordinary case. The catalog is page-dependent --
     the home page carries every piece, other pages carry only what
     this browser has added before -- so a perfectly real bag counted
     0 on a page that had not loaded those pieces, and the shopper was
     shown an empty bag.

     bag-reconcile.js now asks the server what is real and REMOVES
     what is not, so there is nothing left to hide and the honest
     count is the right one: what is in the bag.

     Quantity, not line count: two of one size is two pieces. */
  function countable() { return entries; }

  function renderCount() {
    var n = countable().reduce(function (s, e) { return s + e.quantity; }, 0);
    Array.prototype.forEach.call(d.querySelectorAll('[data-cart-count]'), function (el) {
      el.textContent = String(n);
    });
  }

  /* ---------- add ---------- */
  function add(items) {
    loadCatalog();
    var list = Array.isArray(items) ? items : [items];

    list.forEach(function (req) {
      var hit = variantIndex[req.id];
      if (!hit || !hit.variant.a) throw new Error('Please choose an available size.');
    });

    list.forEach(function (req) {
      var qty = req.quantity || 1;
      var found = null;
      for (var i = 0; i < entries.length; i++) {
        if (entries[i].id === req.id) { found = entries[i]; break; }
      }
      var cap = capFor(req.id);
      if (found) {
        found.quantity = Math.min(cap, found.quantity + qty);
      } else if (entries.length < MAX_ENTRIES) {
        entries.push({ id: req.id, quantity: Math.min(cap, qty) });
      }
    });

    /* Record the product itself, not just the variant id. Other pages
       (the cart, the bag dialog) have no catalog of their own and rebuild
       a line from this. Done here so it holds for every way into the bag,
       not only the product page, which was the one that remembered. */
    var store = w.PurestanceCatalog;
    if (store && store.remember) {
      list.forEach(function (req) {
        var hit = variantIndex[req.id];
        if (hit) { try { store.remember(hit.item); } catch (e) { /* private mode */ } }
      });
    }

    write(entries);
    renderCount();
    renderDialog();
    notify();
    toast(list.length > 1 ? 'Look saved to your styling bag' : 'Piece saved to your styling bag');
  }

  /* How many of a size the bag will hold: the per-line limit, or the
     stock behind it when that is lower.

     The server is still the authority -- create_pending_order prices
     and checks stock again, and two shoppers can always want the same
     last piece. The point here is that the shopper finds out while
     they are looking at the stepper, instead of being refused at
     checkout after filling in an address.

     A catalog that has not loaded, or an older remembered item from
     before stock was carried, leaves `s` undefined; that falls back to
     MAX_QTY rather than to zero, because guessing low here would
     refuse to sell something that is actually in stock. */
  function capFor(id) {
    var hit = variantIndex && variantIndex[id];
    var stock = hit && hit.variant && Number(hit.variant.s);
    if (!isFinite(stock) || stock <= 0) return MAX_QTY;
    return Math.min(MAX_QTY, stock);
  }

  /* Set an exact quantity; 0 or less removes the entry. */
  function setQuantity(id, qty) {
    qty = Math.floor(qty);
    if (!Number.isSafeInteger(qty) || qty <= 0) { remove(id); return; }
    try { loadCatalog(); } catch (e) { /* cap falls back to MAX_QTY */ }
    qty = Math.min(capFor(id), qty);
    entries.forEach(function (e) { if (e.id === id) e.quantity = qty; });
    write(entries);
    renderCount();
    renderDialog();
    notify();
  }

  /* Pages that mirror the bag (the cart page) subscribe here. */
  var watchers = [];
  function notify() { watchers.forEach(function (fn) { try { fn(); } catch (e) { /* noop */ } }); }
  function watch(fn) { watchers.push(fn); }

  function remove(id) {
    entries = entries.filter(function (e) { return e.id !== id; });
    write(entries);
    renderCount();
    renderDialog();
    notify();
  }

  /* ---------- dialog ---------- */
  function renderDialog() {
    var host = d.getElementById('bag-items');
    var total = d.getElementById('bag-total');
    var actions = d.getElementById('bag-actions-wrap') ||
                  d.querySelector('#bag-dialog .bag-actions');
    if (!host) return;

    host.textContent = '';

    if (!entries.length) {
      var p = d.createElement('p');
      p.className = 'bag-note';
      p.textContent = 'Your bag is empty. Choose a size on any piece to add it.';
      host.appendChild(p);
      if (total) total.textContent = '';
      /* Nothing to check out, so do not offer it. */
      if (actions) actions.hidden = true;
      return;
    }
    if (actions) actions.hidden = false;

    loadCatalog();
    var sum = 0;

    entries.forEach(function (entry) {
      var hit = variantIndex[entry.id];
      if (!hit) return;
      var item = hit.item;
      var size = hit.variant.o[0];
      sum += priceOf(item, hit.variant) * entry.quantity;

      var url = safeUrl(item.url);

      var row = d.createElement('div');
      row.className = 'bag-row';

      var img = d.createElement('img');
      img.src = item.image;
      img.alt = item.name;
      img.width = 60;
      img.height = 80;
      img.loading = 'lazy';
      row.appendChild(img);

      var det = d.createElement('div');
      var h3 = d.createElement('h3');
      h3.textContent = item.name;
      det.appendChild(h3);

      var meta = d.createElement('p');
      meta.textContent = 'Size ' + size + ' · Quantity ' + entry.quantity +
        ' · ' + money.format(priceOf(item, hit.variant));
      det.appendChild(meta);

      var link = d.createElement('a');
      link.href = url.href;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = 'View piece ↗';
      det.appendChild(link);
      row.appendChild(det);

      var rm = d.createElement('button');
      rm.className = 'bag-remove';
      rm.type = 'button';
      rm.textContent = '×';
      rm.setAttribute('aria-label', 'Remove ' + item.name);
      rm.addEventListener('click', function () { remove(entry.id); });
      row.appendChild(rm);

      host.appendChild(row);
    });

    if (total) total.textContent = 'Subtotal ' + money.format(sum);
  }

  function exportBag() {
    if (!entries.length) return;
    loadCatalog();

    var parts = [
      ((w.SITE && w.SITE.brand.name) || 'ATELIER') + ' — STYLING SHORTLIST',
      'Prices as shown at the time of saving. No order has been placed.',
      ''
    ];
    entries.forEach(function (entry) {
      var hit = variantIndex[entry.id];
      if (!hit) return;
      parts.push(hit.item.name + ' · Size ' + hit.variant.o[0] +
        ' · Quantity ' + entry.quantity + '\n' + hit.item.url);
    });

    var blob = new Blob([parts.join('\n\n')], { type: 'text/plain;charset=utf-8' });
    var href = URL.createObjectURL(blob);
    var a = d.createElement('a');
    a.href = href;
    a.download = 'outfit-shortlist.txt';
    d.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(href); }, 1000);
  }

  /* ---------- wiring ---------- */
  function init() {
    entries = read();
    renderCount();

    var dialog = d.getElementById('bag-dialog');
    var open = d.getElementById('open-bag');
    var close = d.getElementById('close-bag');

    if (open && dialog) {
      open.addEventListener('click', function () {
        try { renderDialog(); } catch (e) { toast(e.message); }
        if (typeof dialog.showModal === 'function') dialog.showModal();
      });
    }
    if (close && dialog) close.addEventListener('click', function () { dialog.close(); });

    if (dialog) {
      dialog.addEventListener('click', function (ev) {
        var r = dialog.getBoundingClientRect();
        var inside = ev.clientX >= r.left && ev.clientX <= r.right &&
                     ev.clientY >= r.top && ev.clientY <= r.bottom;
        if (!inside) dialog.close();
      });
    }
  }

  /* Put back a bag that came from somewhere else -- the account copy on
     the server, restored at sign-in or on another device. `silent` skips
     the watchers so a restore is not mistaken for a shopper's edit and
     pushed straight back up. */
  function replaceAll(list, silent) {
    entries = (Array.isArray(list) ? list : [])
      .filter(function (e) {
        return e && isValidId(e.id) &&
          Number.isSafeInteger(e.quantity) && e.quantity >= 1 && e.quantity <= MAX_QTY;
      })
      .slice(0, MAX_ENTRIES);
    write(entries);
    renderCount();
    try { renderDialog(); } catch (e) { /* dialog not on this page */ }
    if (!silent) notify();
  }

  /* The price a piece is being sold at right now.

     A running sale is published on the window by sale-sync.js, which
     reads it from the database; with nothing published -- a page that
     does not load it, or a read that failed -- every price here is the
     usual one, which is the safe way round.

     What this returns is a quotation either way. The order is priced
     inside the database when it is created, so nothing shown here can
     change what is charged. But quoting the full price for a piece that
     will be charged less is a confusing way to be right. */
  function priceOf(item, variant) {
    var pct = Number((w.PurestanceSale || {})[item && item.id]) || 0;
    /* The SIZE's price, not the product's. The server prices the order
       from product_variants.price; item.price is only the cheapest
       size, kept as a fallback for a caller that has no variant to
       hand. Quoting it for a size priced differently is how a bag of
       13,399 became an order of 9,398.62. */
    var vp = Number(variant && variant.p);
    var base = vp > 0 ? vp : (Number(item && item.price) || 0);
    if (!(pct > 0) || pct >= 100) return base;
    return Math.round(base * (1 - pct / 100) * 100) / 100;
  }

  /* Throw the index away and redraw at once.

     loadCatalog() already notices newly registered items by itself,
     so this is no longer needed to SEE them. It is kept because the
     callers that use it -- the restored bag, a sale's prices landing
     -- also want the dialog and the counter repainted in the same
     breath, which rebuilding alone does not do. */
  function refreshCatalog() {
    catalog = null;
    variantIndex = null;
    builtRev = null;
    try { renderDialog(); } catch (e) { /* noop */ }
    renderCount();
    notify();
  }

  w.StylingBag = {
    init: init,
    add: add,
    remove: remove,
    replaceAll: replaceAll,
    refreshCatalog: refreshCatalog,
    priceOf: priceOf,
    toast: toast,
    entries: function () { return entries.slice(); },
    setQuantity: setQuantity,
    watch: watch,
    lookup: function (id) { loadCatalog(); return variantIndex[id] || null; },
    /* The cart draws its stepper against the same ceiling the bag
       enforces, rather than keeping a second copy of the number. */
    capFor: function (id) {
      try { loadCatalog(); } catch (e) { /* fall back to MAX_QTY */ }
      return capFor(id);
    },
    maxPerLine: MAX_QTY,
    exportBag: exportBag,
    money: money
  };

  if (d.readyState === 'loading') d.addEventListener('DOMContentLoaded', init);
  else init();
})(window, document);
