/* ------------------------------------------------------------------
   Shop listing — filter, sort, render.
   Reads the same catalog the runway module uses.
------------------------------------------------------------------- */
(function (w, d) {
  'use strict';

  function boot() {
    var cat = w.RUNWAY_CATALOG;
    if (!cat) return;

    var grid = d.querySelector('[data-grid]');
    var bar = d.querySelector('[data-filters]');
    var sortSel = d.querySelector('[data-sort]');
    var countEl = d.querySelector('[data-count]');
    if (!grid) return;

    var money = w.StylingBag ? w.StylingBag.money
      : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

    /* which look(s) each product appears in — drives the "worn in" line */
    var wornIn = {};
    cat.looks.forEach(function (lk) {
      lk.products.forEach(function (pid) {
        (wornIn[pid] = wornIn[pid] || []).push(lk.name);
      });
    });

    var categories = ['All'];
    cat.items.forEach(function (it) {
      if (categories.indexOf(it.category) === -1) categories.push(it.category);
    });

    var params = new URLSearchParams(location.search);
    var active = params.get('category');
    if (!active || categories.indexOf(active) === -1) active = 'All';
    var sort = 'featured';

    /* ---- filters ---- */
    categories.forEach(function (c) {
      var b = d.createElement('button');
      b.type = 'button';
      b.className = 'chip';
      b.textContent = c;
      b.setAttribute('aria-pressed', c === active ? 'true' : 'false');
      b.addEventListener('click', function () {
        active = c;
        Array.prototype.forEach.call(bar.children, function (x) {
          x.setAttribute('aria-pressed', x === b ? 'true' : 'false');
        });
        var u = new URL(location.href);
        if (c === 'All') u.searchParams.delete('category');
        else u.searchParams.set('category', c);
        history.replaceState(null, '', u);
        render();
      });
      bar.appendChild(b);
    });

    if (sortSel) sortSel.addEventListener('change', function () {
      sort = sortSel.value;
      render();
    });

    /* ---- render ---- */
    function render() {
      var list = cat.items.filter(function (it) {
        return active === 'All' || it.category === active;
      });

      if (sort === 'price-asc') list.sort(function (a, b) { return a.price - b.price; });
      else if (sort === 'price-desc') list.sort(function (a, b) { return b.price - a.price; });
      else if (sort === 'name') list.sort(function (a, b) { return a.name.localeCompare(b.name); });

      grid.textContent = '';
      list.forEach(function (it, i) {
        grid.appendChild(card(it, i));
      });

      if (countEl) {
        countEl.textContent = list.length + (list.length === 1 ? ' piece' : ' pieces');
      }
    }

    function card(it, i) {
      var li = d.createElement('li');
      li.className = 'card';
      li.style.setProperty('--i', String(i));

      var a = d.createElement('a');
      a.className = 'card__link';
      a.href = it.url;

      var media = d.createElement('span');
      media.className = 'card__media';
      var img = d.createElement('img');
      img.src = it.image;
      img.alt = it.name;
      img.loading = i < 4 ? 'eager' : 'lazy';
      img.decoding = 'async';
      img.width = 400;
      img.height = it.imageH;
      media.appendChild(img);
      a.appendChild(media);

      var body = d.createElement('span');
      body.className = 'card__body';

      var type = d.createElement('span');
      type.className = 'card__type';
      type.textContent = it.category;
      body.appendChild(type);

      var name = d.createElement('span');
      name.className = 'card__name';
      name.textContent = it.name;
      body.appendChild(name);

      var price = d.createElement('span');
      price.className = 'card__price';
      price.textContent = money.format(it.price);
      body.appendChild(price);

      var looks = wornIn[it.id];
      if (looks && looks.length) {
        var worn = d.createElement('span');
        worn.className = 'card__worn';
        var unique = looks.filter(function (v, idx) { return looks.indexOf(v) === idx; });
        worn.textContent = 'Worn in ' + unique.slice(0, 2).join(', ') +
          (unique.length > 2 ? ' +' + (unique.length - 2) : '');
        body.appendChild(worn);
      }

      a.appendChild(body);
      li.appendChild(a);
      return li;
    }

    render();
  }

  if (d.readyState === 'loading') d.addEventListener('DOMContentLoaded', boot);
  else boot();
})(window, document);
