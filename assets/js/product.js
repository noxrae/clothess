/* ------------------------------------------------------------------
   Product detail — size selection and add to bag.
   Shares the catalog and the styling bag with the rest of the site.
------------------------------------------------------------------- */
(function (w, d) {
  'use strict';

  function boot() {
    var cat = w.RUNWAY_CATALOG;
    if (!cat) return;

    var id = new URLSearchParams(location.search).get('id');
    var item = id ? cat.byId[id] : null;

    var pdp = d.querySelector('[data-pdp]');
    var missing = d.querySelector('[data-pdp-missing]');

    if (!item) {
      if (missing) missing.hidden = false;
      return;
    }
    pdp.hidden = false;

    var money = w.StylingBag ? w.StylingBag.money
      : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

    d.title = item.name;
    var crumb = d.querySelector('[data-crumb]');
    if (crumb) crumb.textContent = item.name;

    var img = d.querySelector('[data-pdp-image]');
    img.src = item.image;
    img.alt = item.name;
    img.height = item.imageH;

    d.querySelector('[data-pdp-type]').textContent = item.category;
    d.querySelector('[data-pdp-name]').textContent = item.name;
    d.querySelector('[data-pdp-price]').textContent = money.format(item.price);
    d.querySelector('[data-pdp-blurb]').textContent = item.blurb || '';
    d.querySelector('[data-pdp-optname]').textContent = item.optionName;

    /* ---- sizes ---- */
    var sizes = d.querySelector('[data-pdp-sizes]');
    var selected = null;
    var msg = d.querySelector('[data-pdp-msg]');
    var addBtn = d.querySelector('[data-pdp-add]');

    item.variants.forEach(function (v) {
      var b = d.createElement('button');
      b.type = 'button';
      b.className = 'size';
      b.textContent = v.o[0];
      b.disabled = !v.a;
      b.setAttribute('aria-pressed', 'false');
      b.addEventListener('click', function () {
        selected = v;
        Array.prototype.forEach.call(sizes.children, function (x) {
          x.setAttribute('aria-pressed', x === b ? 'true' : 'false');
        });
        if (msg) msg.textContent = '';
      });
      sizes.appendChild(b);
    });

    addBtn.addEventListener('click', function () {
      if (!selected) {
        if (msg) msg.textContent = 'Please choose a ' + item.optionName.toLowerCase() + '.';
        return;
      }
      try {
        w.StylingBag.add([{ id: selected.id, quantity: 1 }]);
        addBtn.textContent = 'Added to bag';
        addBtn.classList.add('is-added');
        setTimeout(function () {
          addBtn.textContent = 'Add to bag';
          addBtn.classList.remove('is-added');
        }, 2000);
      } catch (e) {
        if (msg) msg.textContent = e.message;
      }
    });

    /* ---- styled with: the other pieces from looks this one appears in ---- */
    var also = [];
    cat.looks.forEach(function (lk) {
      if (lk.products.indexOf(item.id) === -1) return;
      lk.products.forEach(function (pid) {
        if (pid !== item.id && also.indexOf(pid) === -1) also.push(pid);
      });
    });

    if (also.length) {
      var sec = d.querySelector('[data-also]');
      var grid = d.querySelector('[data-also-grid]');
      sec.hidden = false;
      also.slice(0, 4).forEach(function (pid, i) {
        var it = cat.byId[pid];
        var li = d.createElement('li');
        li.className = 'card';
        li.style.setProperty('--i', String(i));
        li.innerHTML =
          '<a class="card__link" href="' + it.url + '">' +
            '<span class="card__media"><img src="' + it.image + '" alt="' + it.name +
              '" loading="lazy" decoding="async" width="400" height="' + it.imageH + '"></span>' +
            '<span class="card__body">' +
              '<span class="card__type"></span>' +
              '<span class="card__name"></span>' +
              '<span class="card__price"></span>' +
            '</span>' +
          '</a>';
        li.querySelector('.card__type').textContent = it.category;
        li.querySelector('.card__name').textContent = it.name;
        li.querySelector('.card__price').textContent = money.format(it.price);
        grid.appendChild(li);
      });
    }
  }

  if (d.readyState === 'loading') d.addEventListener('DOMContentLoaded', boot);
  else boot();
})(window, document);
