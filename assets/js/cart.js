/* ------------------------------------------------------------------
   Cart page — a full-page view of the styling bag with quantities.
   Mirrors StylingBag, so the header count and the dialog stay in sync.
------------------------------------------------------------------- */
(function (w, d) {
  'use strict';

  /* Defaults mirror the `shipping` row seeded in db/002. The storefront
     publishes the live values on window once settings have loaded, so the
     cart agrees with what checkout will actually charge. */
  var FREE_SHIPPING_OVER = 2000;
  var SHIPPING = 99;

  function boot() {
    var bag = w.StylingBag;
    if (!bag) return;

    var list = d.querySelector('[data-cart-list]');
    var summary = d.querySelector('[data-cart-summary]');
    var note = d.querySelector('[data-cart-note]');
    if (!list) return;

    var money = bag.money;

    function render() {
      /* Only the entries this page can actually draw. A size the admin
         has since deleted still sits in storage, and counting it left
         the cart with no rows at all but a live Summary offering
         checkout for the shipping alone -- ₹99 of nothing.

         If the catalog cannot be read, lookup throws; that means "we
         cannot tell yet", not "the bag is empty", so every entry is
         kept. Telling a shopper their bag is empty because a request
         was slow would be the worse mistake. */
      var entries;
      try {
        entries = bag.entries().filter(function (e) { return Boolean(bag.lookup(e.id)); });
      } catch (e) {
        entries = bag.entries();
      }
      list.textContent = '';

      if (!entries.length) {
        var empty = d.createElement('div');
        empty.className = 'cart__empty';
        empty.innerHTML =
          '<p>Your bag is empty.</p>' +
          '<p class="bag-note">Choose a size on any piece, or add a complete look from the runway.</p>' +
          '<a class="btn" href="shop.html">Browse the collection</a>';
        list.appendChild(empty);
        if (summary) summary.hidden = true;
        return;
      }
      if (summary) summary.hidden = false;

      var subtotal = 0;

      entries.forEach(function (entry) {
        var hit = bag.lookup(entry.id);
        if (!hit) return;
        var item = hit.item;
        var size = hit.variant.o[0];
        var line = bag.priceOf(item, hit.variant) * entry.quantity;
        subtotal += line;

        var row = d.createElement('div');
        row.className = 'cart__row';

        var a = d.createElement('a');
        a.className = 'cart__media';
        a.href = item.url;
        var img = d.createElement('img');
        img.src = item.image;
        img.alt = item.name;
        img.loading = 'lazy';
        img.width = 400;
        img.height = item.imageH;
        a.appendChild(img);
        row.appendChild(a);

        var info = d.createElement('div');
        info.className = 'cart__info';

        var type = d.createElement('span');
        type.className = 'cart__type';
        type.textContent = item.category;
        info.appendChild(type);

        var nameLink = d.createElement('a');
        nameLink.className = 'cart__name';
        nameLink.href = item.url;
        nameLink.textContent = item.name;
        info.appendChild(nameLink);

        var sz = d.createElement('span');
        sz.className = 'cart__size';
        sz.textContent = item.optionName + ' ' + size;
        info.appendChild(sz);

        /* quantity stepper */
        var qty = d.createElement('div');
        qty.className = 'qty';

        var minus = d.createElement('button');
        minus.type = 'button';
        minus.className = 'qty__btn';
        minus.textContent = '−';
        minus.setAttribute('aria-label', 'Decrease quantity of ' + item.name);
        minus.addEventListener('click', function () {
          bag.setQuantity(entry.id, entry.quantity - 1);
        });

        var val = d.createElement('span');
        val.className = 'qty__val';
        val.textContent = String(entry.quantity);

        var plus = d.createElement('button');
        plus.type = 'button';
        plus.className = 'qty__btn';
        plus.textContent = '+';
        plus.setAttribute('aria-label', 'Increase quantity of ' + item.name);
        plus.addEventListener('click', function () {
          bag.setQuantity(entry.id, entry.quantity + 1);
        });

        qty.appendChild(minus);
        qty.appendChild(val);
        qty.appendChild(plus);
        info.appendChild(qty);

        /* Stop the stepper where the stock stops, and say so. Letting it
           climb to 20 over five in stock only moved the disappointment
           to checkout, after the shopper had typed an address. The limit
           of 20 a line is a shop rule rather than a shortage, so that
           one is stated differently. */
        var cap = bag.capFor(entry.id);
        if (entry.quantity >= cap) {
          plus.disabled = true;
          var note = d.createElement('span');
          note.className = 'cart__cap';
          note.textContent = cap < bag.maxPerLine
            ? 'Only ' + cap + ' left'
            : 'Up to ' + bag.maxPerLine + ' per piece';
          info.appendChild(note);
        }

        row.appendChild(info);

        var right = d.createElement('div');
        right.className = 'cart__right';
        var price = d.createElement('span');
        price.className = 'cart__price';
        price.textContent = money.format(line);
        right.appendChild(price);

        var rm = d.createElement('button');
        rm.type = 'button';
        rm.className = 'cart__remove';
        rm.textContent = 'Remove';
        rm.setAttribute('aria-label', 'Remove ' + item.name);
        rm.addEventListener('click', function () { bag.remove(entry.id); });
        right.appendChild(rm);

        row.appendChild(right);
        list.appendChild(row);
      });

      var cfg = w.PURESTANCE_SHIPPING || {};
      var freeAbove = Number(cfg.free_above) >= 0 ? Number(cfg.free_above) : FREE_SHIPPING_OVER;
      var flatRate = Number(cfg.flat_rate) >= 0 ? Number(cfg.flat_rate) : SHIPPING;
      var shipping = subtotal >= freeAbove ? 0 : flatRate;
      d.querySelector('[data-cart-subtotal]').textContent = money.format(subtotal);
      d.querySelector('[data-cart-shipping]').textContent =
        shipping === 0 ? 'Complimentary' : money.format(shipping);
      d.querySelector('[data-cart-total]').textContent = money.format(subtotal + shipping);
    }

    var checkout = d.querySelector('[data-checkout]');
    if (checkout) checkout.addEventListener('click', function () {
      w.location.href = 'checkout.html';
    });

    var exportBtn = d.querySelector('[data-export]');
    if (exportBtn) exportBtn.addEventListener('click', function () { bag.exportBag(); });

    bag.watch(render);

    /* Let the settings module re-price once the live shipping rule loads. */
    w.PurestanceCart = { render: render };

    render();
  }

  if (d.readyState === 'loading') d.addEventListener('DOMContentLoaded', boot);
  else boot();
})(window, document);
