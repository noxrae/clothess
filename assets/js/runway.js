/* ------------------------------------------------------------------
   <runway-section> — "Try the Look." outfit carousel
   Implements prompt.txt sections 5–14.
   Markup is generated from window.RUNWAY_CATALOG so the admin side can
   drive the same section from stored data.
------------------------------------------------------------------- */
(function (w, d) {
  'use strict';

  var SVG_NS = 'http://www.w3.org/2000/svg';
  /* Matches `money` in assets/js/config.js. This file is a classic script,
     not a module, so the formatter is rebuilt here rather than imported. */
  var money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });

  /* What a piece costs right now, with any running sale applied. The
     map is published by sale-sync.js once it has been read from the
     database; without it this is simply the usual price.

     The look bundle is applied by the database on top of these, from
     the lines it has already written at the sale price, so summing
     sale prices and then taking the bundle percentage off is the same
     arithmetic create_pending_order does -- which is the only reason
     the figure shown here is one we can keep. */
  /* sale-sync.js reads the running sale from the database, so it can
     only land after the runway has already drawn. Repaint the figures
     in place rather than rebuilding: a carousel that jumps back to the
     first look a second after the page settles is worse than a price
     that arrives a moment late. */
  function repaintSalePrices() {
    var map = w.PurestanceSale || {};
    function off(id) {
      var pct = Number(map[id]) || 0;
      return (pct > 0 && pct < 100) ? pct : 0;
    }
    function cut(base, pct) {
      return pct ? Math.round(base * (1 - pct / 100) * 100) / 100 : base;
    }

    d.querySelectorAll('[data-rw-price]').forEach(function (n) {
      var base = Number(n.getAttribute('data-rw-base')) || 0;
      n.textContent = money.format(cut(base, off(n.getAttribute('data-rw-price'))));
    });

    d.querySelectorAll('[data-rw-bundle]').forEach(function (row) {
      var ids = (row.getAttribute('data-rw-bundle') || '').split(' ').filter(Boolean);
      var bases = (row.getAttribute('data-rw-bundle-bases') || '').split(' ');
      var pct = Number(row.getAttribute('data-rw-bundle-pct')) || 0;
      var full = ids.reduce(function (sum, id, i) {
        return sum + cut(Number(bases[i]) || 0, off(id));
      }, 0);
      var deal = pct ? Math.round(full * (1 - pct / 100) * 100) / 100 : full;
      var sEl = row.querySelector('[data-rw-bundle-full]');
      if (sEl) sEl.textContent = money.format(full);
      var dEl = row.querySelector('[data-rw-bundle-deal]');
      if (dEl) dEl.textContent = money.format(deal);
    });

    /* The mobile CTA repeats the bundle figure. The tagged node is a
       span inside the button, and the button is a sibling of the bundle
       row -- so the figure is two levels up, not one. */
    d.querySelectorAll('[data-rw-bundle-cta]').forEach(function (cta) {
      var bundle = cta.parentElement && cta.parentElement.parentElement;
      var dEl = bundle && bundle.querySelector('[data-rw-bundle-deal]');
      if (dEl) cta.textContent = 'Add full look — ' + dEl.textContent;
    });
  }
  w.addEventListener('purestance:sale', repaintSalePrices);

  function salePriceOf(item) {
    var pct = Number((w.PurestanceSale || {})[item && item.id]) || 0;
    var base = Number(item && item.price) || 0;
    if (!(pct > 0) || pct >= 100) return base;
    return Math.round(base * (1 - pct / 100) * 100) / 100;
  }


  function reduced() {
    return w.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function pad2(n) { return n < 10 ? '0' + n : String(n); }

  function el(tag, cls, attrs) {
    var n = d.createElement(tag);
    if (cls) n.className = cls;
    if (attrs) for (var k in attrs) if (attrs[k] != null) n.setAttribute(k, attrs[k]);
    return n;
  }
  function svg(viewBox, w_, h_, paths, opts) {
    opts = opts || {};
    var s = d.createElementNS(SVG_NS, 'svg');
    s.setAttribute('viewBox', viewBox);
    s.setAttribute('width', w_);
    s.setAttribute('height', h_);
    s.setAttribute('aria-hidden', 'true');
    s.setAttribute('fill', opts.fill || 'none');
    if (!opts.fill) {
      s.setAttribute('stroke', 'currentColor');
      s.setAttribute('stroke-width', opts.sw || 1.3);
      s.setAttribute('stroke-linecap', 'round');
      s.setAttribute('stroke-linejoin', 'round');
    }
    paths.forEach(function (dd) {
      var p = d.createElementNS(SVG_NS, 'path');
      p.setAttribute('d', dd);
      s.appendChild(p);
    });
    return s;
  }

  var ICON = {
    prev: function () { return svg('0 0 26 14', 26, 14, ['M25 7H1M7 1L1 7l6 6']); },
    next: function () { return svg('0 0 26 14', 26, 14, ['M1 7h24M19 1l6 6-6 6']); },
    play: function () { return svg('0 0 24 24', 14, 14, ['M7 4.5v15l12.5-7.5z'], { fill: 'currentColor' }); },
    pause: function () { return svg('0 0 24 24', 14, 14, ['M6.5 4.5h3.5v15H6.5zM14 4.5h3.5v15H14z'], { fill: 'currentColor' }); },
    plus: function () { return svg('0 0 24 24', 20, 20, ['M12 4v16M4 12h16']); },
    check: function () { return svg('0 0 24 24', 20, 20, ['M4.5 12.5l5 5L19.5 7'], { sw: 1.5 }); },
    spin: function (size, sw) { return svg('0 0 24 24', size || 18, size || 18, ['M12 3a9 9 0 1 1-9 9'], { sw: sw || 1.5 }); },
    close: function () { return svg('0 0 24 24', 16, 16, ['M5 5l14 14M19 5L5 19'], { sw: 1.5 }); },
    arrow: function () { return svg('0 0 26 14', 22, 12, ['M1 7h24M19 1l6 6-6 6'], { sw: 1.4 }); }
  };

  /* ================================================================
     Class
     ================================================================ */
  class RunwaySection extends HTMLElement {

    connectedCallback() {
      if (this._booted) return;
      this._booted = true;

      this.cat = w.RUNWAY_CATALOG;
      if (!this.cat) return;
      this.copy = (w.SITE && w.SITE.runway) || {};

      this.looks = this.cat.looks;
      this.n = this.looks.length;
      /* One slot per model body, and build() makes exactly two per look:
         n originals plus n clones. They have to match. When they do not,
         wrapN(a - target) cannot reach every slot, and the slots it
         misses include 0 -- the front. With 3 looks the old formula gave
         9 slots for 6 bodies, so for a third of all positions nothing
         stood at the front at all: the stage went empty, and on the way
         there the looks bunched up with no clear hero. The ring layout
         spaces itself by 2*PI/N as well, so a mismatch left a gap in the
         circle too. */
      this.N = this.n * 2;

      /* data attributes */
      this.autoplay = this.dataset.autoplay === 'true';
      this.speed = parseInt(this.dataset.speed, 10) || 5000;
      this.blurOn = this.dataset.blur === 'true';
      this.styleD = this.dataset.style || 'ring';
      this.styleM = this.dataset.mstyle || 'classic';
      this.mHeightVh = parseFloat(this.dataset.mheightVh) || 109;
      this.msgChoose = this.dataset.msgChoose || 'Pick a size for: [items]';
      this.msgError = this.dataset.msgError || 'Couldn’t add to bag. Please try again.';

      /* spring feel — "balanced" */
      this.K = 95;
      this.C = 2 * Math.sqrt(95);
      this.lag = 0.04;

      /* state */
      this.index = 0;
      this.target = 0;
      this.start = reduced() ? 0 : 1.15;
      this.cur = -this.start;
      this.vel = 0;
      this.raf = 0;
      this.last = 0;
      this.still = false;
      this.visible = false;
      this.dragging = false;
      this.playing = false;
      this.engaged = false;
      this.panelHover = false;
      this.zoomed = false;
      this.timer = null;
      this.noClickUntil = 0;
      this.wheelAcc = 0;
      this.wheelLock = 0;
      this.openSheet = null;

      this.build();
      this.cache();
      this.init();
    }

    /* ==============================================================
       Markup
       ============================================================== */
    build() {
      var self = this;
      var cat = this.cat;

      var sticky = el('div', 'rw__sticky');
      var grid = el('div', 'rw__grid');
      var left = el('div', 'rw__left');

      /* ---- head ---- */
      var head = el('div', 'rw__head');
      var intro = el('div', 'rw__intro');
      /* An h1, not an h2. This is the home page's leading heading --
         the largest type on it -- and the page had no h1 at all while
         the runway was showing, so a screen reader's heading list and
         every indexer started the document at level 2. The only other
         h1 on the page is the empty state's, and runway-data.js hides
         this whole section before revealing that one, so exactly one
         is present in either state. */
      var h1 = el('h1', 'rw__title');
      h1.textContent = this.copy.title || 'Try the Look.';
      var sub = el('p', 'rw__sub');
      sub.textContent = this.copy.sub || 'Six looks, styled head to toe. Tap a pin to see the piece.';
      intro.appendChild(h1);
      intro.appendChild(sub);
      head.appendChild(intro);
      var live = el('span', 'rw__sr', {
        'aria-live': 'polite', 'aria-atomic': 'true', 'data-rw-live': ''
      });
      head.appendChild(live);
      left.appendChild(head);

      /* ---- stage ---- */
      var stage = el('div', 'rw__stage', {
        'data-rw-stage': '', tabindex: '0', role: 'region',
        'aria-roledescription': 'carousel',
        'aria-label': (this.copy.title || 'Try the Look.') + ' — use arrow keys or swipe to change look'
      });

      var actors = el('div', 'rw__actors', { 'data-rw-actors': '' });
      for (var i = 0; i < this.n; i++) actors.appendChild(this.buildBody(i));
      /* clones 6..11 */
      for (var c = 0; c < this.n; c++) {
        var clone = actors.children[c].cloneNode(true);
        clone.setAttribute('data-rw-clone', '');
        clone.setAttribute('data-body', String(this.n + c));
        var im = clone.querySelector('img');
        if (im) im.loading = 'lazy';
        actors.appendChild(clone);
      }
      stage.appendChild(actors);

      var heroes = el('div', 'rw__heroes', { 'data-rw-heroes': '' });
      for (var hI = 0; hI < this.n; hI++) heroes.appendChild(this.buildHero(hI));
      stage.appendChild(heroes);

      stage.appendChild(el('span', 'rw__sweep'));

      var cursor = el('span', 'rw__cursor', { 'data-rw-cursor': '' });
      var cin = el('span', 'rw__cursor-in');
      var cdrag = el('span', 'rw__cursor-label rw__cursor-drag');
      cdrag.textContent = 'Drag';
      var cview = el('span', 'rw__cursor-label rw__cursor-view');
      cview.textContent = 'View';
      cin.appendChild(cdrag); cin.appendChild(cview);
      cursor.appendChild(cin);
      stage.appendChild(cursor);

      var walk = el('span', 'rw__walk');
      walk.appendChild(el('span', 'rw__walk-line'));
      stage.appendChild(walk);

      left.appendChild(stage);

      /* ---- controls ---- */
      var controls = el('div', 'rw__controls');

      var prev = el('button', 'rw__icon', { type: 'button', 'data-rw-prev': '', 'aria-label': 'Previous look' });
      prev.appendChild(ICON.prev());
      controls.appendChild(prev);

      var ticks = el('div', 'rw__ticks');
      this.looks.forEach(function (lk, i) {
        var t = el('button', 'rw__tick', {
          type: 'button', 'data-rw-tick': String(i),
          'aria-current': i === 0 ? 'true' : 'false',
          'aria-label': 'Look ' + (i + 1) + ': ' + lk.name
        });
        t.appendChild(el('span', 'rw__tick-bar'));
        var lab = el('span', 'rw__tick-label');
        lab.appendChild(d.createTextNode(pad2(i + 1)));
        var nm = el('span', 'rw__tick-name');
        nm.textContent = '  ' + lk.name;
        lab.appendChild(nm);
        t.appendChild(lab);
        ticks.appendChild(t);
      });
      controls.appendChild(ticks);

      var auto = el('button', 'rw__icon rw__auto', {
        type: 'button', 'data-rw-auto': '', 'aria-pressed': 'false', 'aria-label': 'Autoplay'
      });
      var pl = ICON.play(); pl.classList.add('rw__ic-play');
      var pa = ICON.pause(); pa.classList.add('rw__ic-pause');
      auto.appendChild(pl); auto.appendChild(pa);
      controls.appendChild(auto);

      var next = el('button', 'rw__icon', { type: 'button', 'data-rw-next': '', 'aria-label': 'Next look' });
      next.appendChild(ICON.next());
      controls.appendChild(next);

      left.appendChild(controls);

      /* ---- popup ---- */
      var lb = el('div', 'rw__lb', {
        'data-rw-lb': '', 'data-word': (this.copy.word || 'Look'), role: 'region',
        'aria-label': 'View look', 'aria-hidden': 'true'
      });
      lb.appendChild(el('div', 'rw__lb-stage', { 'data-rw-lb-stage': '' }));
      var top = el('div', 'rw__lb-top');
      var cap = el('p', 'rw__lb-cap');
      cap.appendChild(el('span', 'rw__lb-kicker', { 'data-rw-lb-kicker': '' }));
      cap.appendChild(el('span', 'rw__lb-name', { 'data-rw-lb-name': '' }));
      top.appendChild(cap);
      var lbClose = el('button', 'rw__lb-close', {
        type: 'button', 'data-rw-zoom-close': '', 'aria-label': 'Close'
      });
      lbClose.appendChild(ICON.close());
      top.appendChild(lbClose);
      lb.appendChild(top);
      var hint = el('p', 'rw__lb-hint');
      hint.textContent = this.copy.hint || 'Tap a dot to shop the piece';
      lb.appendChild(hint);
      left.appendChild(lb);

      grid.appendChild(left);

      /* ---- panel ---- */
      var panel = el('aside', 'rw__panel has-rule');
      var inner = el('div', 'rw__panel-inner');
      var phead = el('div', 'rw__panel-head');
      var h3 = el('h3', 'rw__panel-title');
      h3.textContent = this.copy.panelTitle || 'In this look';
      phead.appendChild(h3);
      phead.appendChild(el('span', 'rw__label', { 'data-rw-pieces': '' }));
      inner.appendChild(phead);

      this.looks.forEach(function (lk, i) {
        inner.appendChild(self.buildPanel(lk, i));
      });

      panel.appendChild(inner);
      grid.appendChild(panel);

      sticky.appendChild(grid);
      this.appendChild(sticky);

      void cat;
    }

    buildBody(i) {
      var lk = this.looks[i];
      var body = el('div', 'rw__model', {
        'data-rw-model': '', 'data-index': String(i), 'data-body': String(i), 'aria-hidden': 'true'
      });
      body.appendChild(el('span', 'rw__shadow'));
      var fig = el('div', 'rw__figure');
      fig.style.setProperty('--rw-ar', '0.5625');
      var art = el('div', 'rw__art');
      art.appendChild(this.modelImg(lk, false));
      var hit = el('button', 'rw__hit', {
        type: 'button', 'data-rw-go': String(i),
        'aria-label': 'Look ' + (i + 1) + ': ' + lk.name, tabindex: '-1'
      });
      art.appendChild(hit);
      fig.appendChild(art);
      body.appendChild(fig);
      return body;
    }

    modelImg(lk, eager) {
      var img = d.createElement('img');
      img.src = lk.image;
      img.srcset = lk.image + ' 640w, ' + lk.image1080 + ' 1080w';
      img.sizes = '(min-width: 1800px) 540px, (min-width: 750px) 420px, 320px';
      img.loading = eager === false ? 'eager' : 'eager';
      img.decoding = 'async';
      img.width = 1100;
      img.height = 1956;
      img.draggable = false;
      img.alt = lk.name;
      img.setAttribute('data-model-image', '');
      return img;
    }

    buildHero(i) {
      var lk = this.looks[i];
      var hero = el('div', 'rw__hero' + (i === 0 ? ' is-on' : ''), {
        'data-rw-hero': '', 'data-index': String(i),
        'data-name': lk.name, 'data-label': 'Look ' + (i + 1) + ': ' + lk.name,
        'data-probe': lk.image, 'aria-hidden': i === 0 ? 'false' : 'true'
      });
      var morph = el('div', 'rw__morph');
      morph.appendChild(el('span', 'rw__shadow'));
      var fig = el('div', 'rw__figure');
      fig.style.setProperty('--rw-ar', '0.5625');
      var art = el('div', 'rw__art');
      art.appendChild(this.modelImg(lk, true));
      var zoom = el('button', 'rw__zoom', {
        type: 'button', 'data-rw-zoom': '',
        'aria-label': 'View look: ' + lk.name, tabindex: i === 0 ? '0' : '-1'
      });
      art.appendChild(zoom);

      var pins = el('div', 'rw__pins');
      lk.pins.forEach(function (p, j) {
        var name = w.RUNWAY_CATALOG.byId[lk.products[j]].name;
        var pin = el('button', 'rw__pin', {
          type: 'button', 'data-rw-pin': String(j + 1), 'data-tip': name,
          'aria-label': (j + 1) + ': ' + name, tabindex: '-1'
        });
        pin.style.left = p.left + '%';
        pin.style.top = p.top + '%';
        pin.style.setProperty('--pi', String(j + 1));
        var dot = el('span', 'rw__pin-dot');
        dot.textContent = String(j + 1);
        pin.appendChild(dot);
        pins.appendChild(pin);
      });
      art.appendChild(pins);

      fig.appendChild(art);
      morph.appendChild(fig);
      hero.appendChild(morph);
      return hero;
    }

    buildPanel(lk, i) {
      var self = this;
      var cat = this.cat;
      var wrap = el('div', 'rw__look-panel' + (i === 0 ? ' is-in' : ''), {
        'data-rw-panel': String(i)
      });
      if (i !== 0) wrap.hidden = true;

      var mhead = el('div', 'rw__mhead');
      var mt = el('span', 'rw__mhead-title');
      mt.textContent = lk.name;
      var mc = el('span', 'rw__label');
      mc.textContent = lk.products.length + (lk.products.length === 1 ? ' piece' : ' pieces');
      mhead.appendChild(mt); mhead.appendChild(mc);
      wrap.appendChild(mhead);

      var ul = el('ul', 'rw__items', { role: 'list' });
      lk.products.forEach(function (pid, j) {
        ul.appendChild(self.buildItem(cat.byId[pid], j + 1, lk, i));
      });
      wrap.appendChild(ul);

      /* bundle */
      var bundle = el('div', 'rw__bundle has-rule');
      bundle.appendChild(el('p', 'rw__msg', {
        'data-rw-msg': '', role: 'status', 'aria-live': 'polite'
      }));

      /* The bundle percentage is set by the admin and applied by the
         database in create_pending_order. Read it from the same place
         rather than hardcoding one here: a figure shown but not charged
         is a price promise the checkout would break. 0 = no offer. */
      var pct = Number(this.copy.bundlePercent) || 0;
      if (!(pct > 0 && pct < 100)) pct = 0;
      var full = lk.products.reduce(function (s, pid) { return s + salePriceOf(cat.byId[pid]); }, 0);
      var deal = pct ? Math.round(full * (1 - pct / 100) * 100) / 100 : full;

      var row = el('div', 'rw__bundle-row');
      /* Enough to recompute the pair if a sale lands after this draw:
         the pieces' usual prices and the bundle percentage. */
      row.setAttribute('data-rw-bundle', lk.products.join(' '));
      row.setAttribute('data-rw-bundle-bases',
        lk.products.map(function (pid) { return Number(cat.byId[pid].price) || 0; }).join(' '));
      row.setAttribute('data-rw-bundle-pct', String(pct));
      var copy = el('div', 'rw__bundle-copy');
      var bt = el('span', 'rw__bundle-title');
      bt.textContent = this.copy.bundleTitle || 'Complete the look';
      copy.appendChild(bt);
      if (pct) {
        var bn = el('span', 'rw__bundle-note');
        bn.textContent = lk.products.length === 1
          ? 'Save ' + pct + '% on this piece'
          : 'Bundle all ' + lk.products.length + ' and save ' + pct + '%';
        copy.appendChild(bn);
      } else {
        var bc = el('span', 'rw__bundle-note');
        bc.textContent = lk.products.length + (lk.products.length === 1 ? ' piece' : ' pieces');
        copy.appendChild(bc);
      }
      row.appendChild(copy);

      var price = el('div', 'rw__bundle-price');
      /* No strike-through when there is no offer: there is nothing to
         strike through, and a fake "was" price is the oldest dark pattern. */
      if (pct) {
        var s = d.createElement('s');
        s.setAttribute('data-rw-bundle-full', '');
        s.textContent = money.format(full);
        price.appendChild(s);
      }
      var strong = d.createElement('strong');
      strong.setAttribute('data-rw-bundle-deal', '');
      strong.textContent = money.format(deal);
      price.appendChild(strong);
      row.appendChild(price);
      bundle.appendChild(row);

      var cta = el('button', 'rw__cta', { type: 'button', 'data-rw-all': '' });
      var ca = el('span', 'rw__cta-add'); ca.textContent = this.copy.ctaAdd || 'Add full look to bag';
      var cm = el('span', 'rw__cta-m');
      cm.setAttribute('data-rw-bundle-cta', '');
      cm.textContent = 'Add full look — ' + money.format(deal);
      var cdn = el('span', 'rw__cta-done'); cdn.textContent = this.copy.ctaDone || 'Full look in your bag';
      var arrow = ICON.arrow(); arrow.classList.add('rw__cta-arrow');
      var sp = ICON.spin(16, 1.8); sp.classList.add('rw__ic-spin');
      cta.appendChild(ca); cta.appendChild(cm); cta.appendChild(cdn);
      cta.appendChild(arrow); cta.appendChild(sp);
      bundle.appendChild(cta);

      wrap.appendChild(bundle);

      var tpl = d.createElement('template');
      tpl.setAttribute('data-rw-pieces-text', '');
      tpl.textContent = lk.products.length + (lk.products.length === 1 ? ' piece' : ' pieces');
      wrap.appendChild(tpl);

      return wrap;
    }

    buildItem(item, n, lk, lookIdx) {
      var prefix = this.cat.idPrefix;
      var pickerId = 'Picker-' + prefix + '-look_' + lk.key + '-' + n;
      var radioName = 'Opt-' + prefix + '-look_' + lk.key + '-' + n + '-1';

      var li = el('li', 'rw__item', { 'data-rw-card': String(n), 'data-title': item.name });
      li.style.setProperty('--i', String(n));

      var tag = lk.tags && lk.tags[n - 1];
      if (tag) {
        var tg = el('span', 'rw__tag');
        var tt = el('span', 'rw__tag-text');
        tt.textContent = tag;
        tg.appendChild(tt);
        li.appendChild(tg);
      }

      var media = el('a', 'rw__media', {
        href: item.url, target: '_blank', rel: 'noopener noreferrer',
        tabindex: '-1', 'aria-hidden': 'true'
      });
      var img = d.createElement('img');
      img.src = item.image; img.alt = '';
      img.loading = 'lazy'; img.decoding = 'async';
      img.width = 400; img.height = item.imageH;
      media.appendChild(img);
      var num = el('span', 'rw__num');
      num.textContent = String(n);
      media.appendChild(num);
      li.appendChild(media);

      var info = el('div', 'rw__info');
      var type = el('span', 'rw__type');
      type.textContent = item.vendor;
      var name = el('a', 'rw__name', {
        href: item.url, target: '_blank', rel: 'noopener noreferrer'
      });
      name.textContent = item.name;
      var price = el('span', 'rw__price');
      var pv = d.createElement('span');
      /* Tagged so a sale arriving after this card was drawn can repaint
         the figure without rebuilding the runway under the shopper. */
      pv.setAttribute('data-rw-price', item.id);
      pv.setAttribute('data-rw-base', String(Number(item.price) || 0));
      pv.textContent = money.format(salePriceOf(item));
      price.appendChild(pv);
      info.appendChild(type); info.appendChild(name); info.appendChild(price);
      li.appendChild(info);

      var add = el('button', 'rw__add', {
        type: 'button', 'data-rw-add': '', 'aria-expanded': 'false',
        'aria-controls': pickerId,
        'aria-label': 'Add to bag: ' + item.name,
        'data-added-label': 'Added to bag: ' + item.name
      });
      var ip = ICON.plus(); ip.classList.add('rw__ic-plus');
      var ic = ICON.check(); ic.classList.add('rw__ic-check');
      var is = ICON.spin(18, 1.5); is.classList.add('rw__ic-spin');
      add.appendChild(ip); add.appendChild(ic); add.appendChild(is);
      li.appendChild(add);

      li.appendChild(this.buildPicker(item, pickerId, radioName));
      li.dataset.productId = item.id;
      void lookIdx;
      return li;
    }

    buildPicker(item, pickerId, radioName) {
      var picker = el('div', 'rw__picker', { 'data-rw-picker': '', id: pickerId });
      picker.hidden = true;

      /* phone sheet head */
      var phead = el('div', 'rw__picker-head');
      var pimg = d.createElement('img');
      pimg.src = item.image; pimg.alt = '';
      pimg.loading = 'lazy'; pimg.width = 160; pimg.height = item.sheetH;
      phead.appendChild(pimg);
      var pmeta = d.createElement('div');
      var ptitle = el('span', 'rw__picker-title');
      ptitle.textContent = item.name;
      var pprice = el('span', 'rw__picker-price');
      pprice.setAttribute('data-rw-price', item.id);
      pprice.setAttribute('data-rw-base', String(Number(item.price) || 0));
      pprice.textContent = money.format(salePriceOf(item));
      pmeta.appendChild(ptitle);
      pmeta.appendChild(d.createElement('br'));
      pmeta.appendChild(pprice);
      phead.appendChild(pmeta);
      var pclose = el('button', 'rw__pick-close', {
        type: 'button', 'data-rw-pick-close': '', 'aria-label': 'Close size picker'
      });
      pclose.appendChild(ICON.close());
      phead.appendChild(pclose);
      picker.appendChild(phead);

      var fs = el('fieldset', 'rw__opt');
      var lg = el('legend', 'rw__opt-name');
      lg.textContent = item.optionName;
      fs.appendChild(lg);
      var vals = el('div', 'rw__opt-values');
      item.sizes.forEach(function (sz, i) {
        var lab = el('label', 'rw__pill');
        var r = d.createElement('input');
        r.type = 'radio';
        r.name = radioName;
        r.value = sz;
        r.setAttribute('data-rw-option', '0');
        if (i === 0) r.checked = true;
        var sp = el('span', 'rw__pill-label');
        sp.textContent = sz;
        lab.appendChild(r); lab.appendChild(sp);
        vals.appendChild(lab);
      });
      fs.appendChild(vals);
      picker.appendChild(fs);

      var confirm = el('button', 'rw__confirm', { type: 'button', 'data-rw-confirm': '' });
      var clab = el('span', null, { 'data-rw-confirm-label': '', 'data-add': 'Add to bag' });
      clab.textContent = 'Add to bag';
      confirm.appendChild(clab);
      var sr = el('span', 'rw__sr');
      sr.textContent = ' — ' + item.name;
      confirm.appendChild(sr);
      picker.appendChild(confirm);

      var json = d.createElement('script');
      json.type = 'application/json';
      json.setAttribute('data-rw-variants', '');
      json.textContent = JSON.stringify(item.variants);
      picker.appendChild(json);

      return picker;
    }

    /* ==============================================================
       Cache
       ============================================================== */
    cache() {
      this.sticky = this.querySelector('.rw__sticky');
      this.stage = this.querySelector('[data-rw-stage]');
      this.actors = this.querySelector('[data-rw-actors]');
      this.heroes = Array.prototype.slice.call(this.querySelectorAll('[data-rw-hero]'));
      this.bodies = Array.prototype.slice.call(this.querySelectorAll('[data-rw-model]'));
      this.ticks = Array.prototype.slice.call(this.querySelectorAll('[data-rw-tick]'));
      this.panels = Array.prototype.slice.call(this.querySelectorAll('[data-rw-panel]'));
      this.panelEl = this.querySelector('.rw__panel');
      this.piecesLabel = this.querySelector('[data-rw-pieces]');
      this.liveEl = this.querySelector('[data-rw-live]');
      this.lb = this.querySelector('[data-rw-lb]');
      this.lbStage = this.querySelector('[data-rw-lb-stage]');
      this.lbKicker = this.querySelector('[data-rw-lb-kicker]');
      this.lbName = this.querySelector('[data-rw-lb-name]');
      this.cursorEl = this.querySelector('[data-rw-cursor]');
      this.autoBtn = this.querySelector('[data-rw-auto]');

      /* per-body state */
      this.S = this.bodies.map(function (node) {
        return {
          node: node,
          look: parseInt(node.dataset.index, 10),
          w: 0, blur: -1, x: 0, vel: 0, g: 0, from: 0, trip: 0, span: null,
          init: false
        };
      });
    }

    /* ==============================================================
       Init
       ============================================================== */
    init() {
      var self = this;
      this.classList.add('rw--js');

      /* custom cursor only on fine-pointer devices */
      if (w.matchMedia('(hover: hover) and (pointer: fine)').matches) {
        this.classList.add('rw--cursor');
        this.initCursor();
      } else if (this.cursorEl) {
        this.cursorEl.remove();
        this.cursorEl = null;
      }

      /* image decode */
      Array.prototype.forEach.call(this.querySelectorAll('[data-model-image]'), function (img) {
        self.decode(img);
      });

      this._wasMobile = this.isMobile();
      this.measure();
      this.feet();
      this.setIndex(0, true);
      this.renderAll();

      /* reveal */
      if (reduced()) {
        this.classList.add('is-revealed');
      } else {
        var revealObs = new IntersectionObserver(function (es) {
          es.forEach(function (e) {
            if (!e.isIntersecting) return;
            revealObs.disconnect();
            requestAnimationFrame(function () {
              requestAnimationFrame(function () { self.classList.add('is-revealed'); });
            });
          });
        }, { threshold: 0, rootMargin: '0px 0px -22% 0px' });
        revealObs.observe(this);
      }

      /* visibility */
      this.obs = new IntersectionObserver(function (es) {
        es.forEach(function (e) {
          self.visible = e.isIntersecting;
          if (self.visible) { self.kick(); self.restartBar(); }
        });
      }, { threshold: 0 });
      this.obs.observe(this);

      d.addEventListener('visibilitychange', function () {
        if (!d.hidden) self.kick();
      });

      /* resize */
      var rt = null;
      w.addEventListener('resize', function () {
        clearTimeout(rt);
        rt = setTimeout(function () { self.onResize(); }, 120);
      });
      if (w.ResizeObserver) {
        this.ro = new ResizeObserver(function () { self.measure(); self.renderAll(); });
        this.ro.observe(this.stage);
      }

      this.initDrag();
      this.initWheel();
      this.initKeys();
      this.initClicks();
      this.initPanelHooks();

      if (this.autoplay && !reduced()) this.play(true);
      this.kick();
    }

    decode(img) {
      function done() { img.classList.add('is-decoded'); }
      if (img.complete && img.naturalWidth) { done(); return; }
      if (img.decode) {
        img.decode().then(done).catch(function () {
          if (img.naturalWidth) done();
          else img.addEventListener('load', done, { once: true });
        });
      } else {
        img.addEventListener('load', done, { once: true });
      }
    }

    /* ==============================================================
       8.1 measure
       ============================================================== */
    isMobile() { return w.innerWidth <= 749; }
    mode() { return this.isMobile() ? this.styleM : this.styleD; }

    headerHeight() {
      var total = 0, self = this;
      var sel = '.shopify-section-group-header-group, #shopify-section-header, #shopify-section-announcement-bar';
      Array.prototype.forEach.call(d.querySelectorAll(sel), function (node) {
        if (node.contains(self)) return;
        var r = node.getBoundingClientRect();
        if (r.height > 0) total += r.height;
      });
      return total;
    }

    measure() {
      var mob = this.isMobile();
      var frameH;

      if (mob) {
        if (this._vw !== w.innerWidth || this._vh == null ||
            Math.abs(this._vh - w.innerHeight) >= 160) {
          this._vh = w.innerHeight;
          this._vw = w.innerWidth;
        }
        frameH = this._vh * clamp(this.mHeightVh, 50, 120) / 100;
      } else {
        this._vw = w.innerWidth;
        this._vh = w.innerHeight;
        frameH = Math.max(380, w.innerHeight - this.headerHeight());
      }
      this.sticky.style.setProperty('--rw-frame-h', Math.round(frameH) + 'px');

      var r = this.stage.getBoundingClientRect();
      this.W = r.width;
      this.H = r.height;

      var ring = this.mode() === 'ring';
      this.fs = ring ? 1.08 : 1;
      this.stage.style.setProperty('--rw-fs', String(this.fs));

      var modelH;
      if (ring) {
        modelH = Math.max(200, Math.round((this.H - 34 - 18) / 1.08));
      } else {
        modelH = Math.max(200, Math.round(this.H - (mob ? 24 : 36) - 18));
      }
      this.stage.style.setProperty('--rw-model-h', modelH + 'px');

      var hx, hy;
      if (ring) { hx = 0.5 * this.W; hy = 34; }
      else { hx = (mob ? 0.3 : 0.4) * this.W; hy = mob ? 22 : 36; }
      this.hx = hx; this.hy = hy;
      this.stage.style.setProperty('--rw-hx', hx + 'px');
      this.stage.style.setProperty('--rw-hy', hy + 'px');
      this.style.setProperty('--rw-ax', (this.W ? (hx / this.W * 100) : 40).toFixed(2) + '%');

      var self = this;
      this.S.forEach(function (s) { s.w = s.node.offsetWidth || (modelH * 0.5625); void self; });

      this.unit = ring
        ? Math.max(mob ? 90 : 120, this.W * 0.3)
        : Math.max(mob ? 90 : 120, this.W * (mob ? 0.32 : 0.125) * 1.6);
    }

    onResize() {
      var wasMobile = this._wasMobile;
      this.measure();
      /* 8.1 — crossing the 749/750 boundary switches mode; any open picker
         (inline on desktop, sheet on phones) is docked back into its card. */
      if (wasMobile !== this.isMobile()) {
        this._wasMobile = this.isMobile();
        this.dockAll();
      }
      this.renderAll();
      this.kick();
    }

    /* ==============================================================
       8.6 feet detection
       ============================================================== */
    feet() {
      var self = this;
      this.heroes.forEach(function (hero) {
        var url = hero.getAttribute('data-probe');
        if (!url) return;
        var probe = new Image();
        probe.crossOrigin = 'anonymous';
        probe.onload = function () {
          try {
            var cw = 48;
            var ch = Math.max(1, Math.round(probe.naturalHeight * cw / probe.naturalWidth));
            var cv = d.createElement('canvas');
            cv.width = cw; cv.height = ch;
            var ctx = cv.getContext('2d');
            ctx.drawImage(probe, 0, 0, cw, ch);
            var data = ctx.getImageData(0, 0, cw, ch).data;
            var lastRow = ch - 1;
            outer:
            for (var y = ch - 1; y >= 0; y--) {
              for (var x = 0; x < cw; x++) {
                if (data[(y * cw + x) * 4 + 3] > 40) { lastRow = y; break outer; }
              }
            }
            var foot = clamp((ch - 1 - lastRow) / ch, 0, 0.4);
            var idx = hero.dataset.index;
            hero.style.setProperty('--rw-foot', String(foot));
            self.bodies.forEach(function (b) {
              if (b.dataset.index === idx) b.style.setProperty('--rw-foot', String(foot));
            });
          } catch (e) { /* tainted canvas — keep 0 */ }
        };
        probe.src = url;
      });
    }

    /* ==============================================================
       7.3 placement
       ============================================================== */
    put(s, x, bottom, scale, opacity, blur, z) {
      var half = s.w * scale / 2;
      if (x + half < -4 || x - half > this.W + 4) opacity = 0;

      var node = s.node;
      node.style.transform = 'translate3d(' + x.toFixed(2) + 'px,' + (-bottom).toFixed(2) +
        'px,0) translateX(-50%) scale(' + scale.toFixed(4) + ')';
      node.style.opacity = opacity.toFixed(3);
      node.style.zIndex = String(z);
      node.style.visibility = opacity < 0.01 ? 'hidden' : '';
      node.style.pointerEvents = opacity < 0.5 ? 'none' : '';

      var b = Math.round((this.blurOn ? blur : 0) * 10) / 10;
      if (b !== s.blur) {
        s.blur = b;
        node.style.filter = b <= 0.05 ? '' : 'blur(' + b + 'px)';
      }
    }

    wrapN(v) {
      var N = this.N;
      return ((v % N) + N) % N;
    }

    /* ==============================================================
       7.4 / 7.5 render
       ============================================================== */
    renderAll() {
      if (!this.W) return;
      if (this.mode() === 'ring') this.renderRing();
      else this.renderClassic();
    }

    renderRing() {
      var mob = this.isMobile();
      var W = this.W, H = this.H;
      var cx = 0.5 * W;
      var R = (mob ? 0.72 : 0.62) * W;
      var P = (mob ? 1.9 : 1.65) * W;
      var floor = H - 34;
      var horizon = 0.36 * H;
      var step = (Math.PI * 2) / this.N;
      var TWO = Math.PI * 2;
      var fs = this.fs;
      var still = this.still;

      for (var a = 0; a < this.S.length; a++) {
        var s = this.S[a];
        var phi = ((a - this.cur) * step) % TWO;
        if (phi > Math.PI) phi -= TWO;
        if (phi <= -Math.PI) phi += TWO;

        var z = R * (1 - Math.cos(phi));
        var persp = P / (P + z);
        var sl = Math.abs(phi) / step;
        var scale = persp * (1 + (fs - 1) * clamp(1 - sl, 0, 1));
        var x = cx + R * Math.sin(phi) * persp;
        var feet = horizon + (floor - horizon) * persp;
        var bottom = H - feet;
        /* Sharp for the first step out, then depth beyond it.

           The figures are cut-outs now, so a blur has nothing to
           soften except the silhouette -- the inside of a black
           hoodie looks the same blurred or not. The only visible
           effect is a grey halo around the outline, and because sl
           slides from 0 to 1 as a model moves, that halo used to
           grow on the very figure being looked at and then vanish
           again. That is the grey edge that blinked.

           Depth is still carried by scale, position and opacity, all
           of which are already doing the work here. Blur now starts
           only once a figure is a full step into the background,
           where a soft edge reads as distance rather than as a fault
           in the picture. */
        var blur = sl <= 1 ? 0 : Math.min((sl - 1) * 2.2, 6.5);
        var op = clamp((Math.cos(phi) + 0.55) / 0.3, 0, 1);
        if (still && sl < 0.02) op = 0;

        this.put(s, x, bottom, scale, op, blur, Math.round(scale * 1000));
      }
    }

    renderClassic() {
      var mob = this.isMobile();
      var W = this.W;
      var ax = mob ? 0.3 : 0.4;
      var ay = mob ? 22 : 36;
      var sx = mob ? 0.32 : 0.125;
      var sy = mob ? 22 : 58;
      var sr = 0.76;
      var ex = mob ? 0.55 : 0.38;
      var dd = mob ? 4 : 5;
      var still = this.still;

      for (var a = 0; a < this.S.length; a++) {
        var s = this.S[a];
        var k = s.x;
        var e = -1;

        if (s.trip) {
          var span = s.span != null ? s.span : s.goal - s.from;
          var u = span === 0 ? 1 : Math.abs(s.x - s.from) / Math.abs(span);
          u = clamp(u, 0, 1);
          if (span > 0) {
            if (u < 0.5) { e = 2 * u * 1.4; }
            else { k = s.goal + 2 * (1 - u); }
          } else {
            if (u < 0.5) { k = s.from + 2 * u; }
            else { e = 2 * (1 - u) * 1.4; }
          }
        } else if (k < 0) {
          e = Math.min(-k, 1.4);
        }

        var x, bottom, scale, op, blur, z;
        if (e >= 0) {
          x = W * (ax - ex * e);
          bottom = ay - 22 * e;
          scale = 1 + 0.14 * e;
          op = Math.max(0, 1 - 1.05 * e);
          /* Nothing while it is still legible. It is fading out on
             opacity anyway, so a blur here only outlines it on the
             way. */
          blur = 0;
          z = 1100;
        } else {
          x = W * (ax + sx * k);
          bottom = ay + sy * k;
          scale = Math.pow(sr, k);
          op = k <= dd - 1 ? (1 - 0.13 * k) : Math.max(0, 0.61 * (4 - k));
          /* Same dead zone as the ring: the next model up is sharp,
             and depth begins behind it. */
          blur = Math.min(Math.max(0, k - 1) * 1.6, 3.2);
          z = 1000 - Math.round(10 * k);
          if (still && Math.abs(k) < 0.02) op = 0;
        }

        this.put(s, x, bottom, scale, clamp(op, 0, 1), blur, z);
      }
    }

    /* ==============================================================
       7.8 loop
       ============================================================== */
    kick() {
      if (this.raf || !this.visible || d.hidden) return;
      this.last = 0;
      var self = this;
      this.raf = requestAnimationFrame(function (t) { self.frame(t); });
    }

    frame(t) {
      this.raf = 0;
      var dt = this.last ? Math.min(0.034, (t - this.last) / 1000) : 1 / 60;
      this.last = t;

      var settled;
      if (this.mode() === 'ring') settled = this.stepRing(dt);
      else settled = this.stepClassic(dt);

      if (settled && !this.dragging) {
        this.setStill(true);
        this.renderAll();
        return;
      }
      this.setStill(false);
      this.renderAll();

      if (!this.visible || d.hidden) return;
      var self = this;
      this.raf = requestAnimationFrame(function (tt) { self.frame(tt); });
    }

    stepRing(dt) {
      if (reduced()) {
        this.cur = this.target; this.vel = 0;
        return true;
      }
      var h = dt / 3;
      for (var i = 0; i < 3; i++) {
        var acc = -this.K * (this.cur - this.target) - this.C * this.vel;
        this.vel += acc * h;
        this.cur += this.vel * h;
      }
      if (Math.abs(this.cur - this.target) <= 0.0005 && Math.abs(this.vel) <= 0.0005) {
        this.cur = this.target; this.vel = 0;
        return true;
      }
      return false;
    }

    stepClassic(dt) {
      var all = true;
      var N = this.N;

      for (var a = 0; a < this.S.length; a++) {
        var s = this.S[a];
        var goal = this.wrapN(a - this.target);

        if (!s.init) {
          s.init = true;
          s.goal = goal;
          s.g = goal + this.start;
          s.x = goal + this.start;
        }

        if (s.goal == null) s.goal = goal;
        if (Math.abs(goal - s.goal) > N / 2) {
          s.trip = 1;
          s.from = s.x;
          /* Frozen here, on purpose. How far through its trip a figure
             is was being measured against s.goal, which keeps moving
             while a finger is down -- so the fraction could fall as
             well as rise, and a figure that was half-way to the back
             would be told it was leaving at the front again. Caught in
             the act: up to four of those reversals in a single swipe.
             The distance is whatever it was when the trip began. */
          s.span = goal - s.x;
        }
        s.goal = goal;

        if (reduced()) {
          s.x = goal; s.g = goal; s.vel = 0; s.trip = 0; s.span = null;
          continue;
        }

        var tau = this.dragging ? 0.016 : (s.trip ? 0.1 : 0.03 + this.lag * Math.min(goal, 4));
        s.g += (goal - s.g) * (1 - Math.exp(-dt / tau));

        var h = dt / 3;
        for (var i = 0; i < 3; i++) {
          var acc = -this.K * (s.x - s.g) - this.C * s.vel;
          s.vel += acc * h;
          s.x += s.vel * h;
        }

        if (s.trip && Math.abs(s.x - goal) < 0.02) { s.trip = 0; s.span = null; }

        if (Math.abs(s.x - goal) > 0.0006 || Math.abs(s.vel) > 0.0006 || s.trip) all = false;
        else { s.x = goal; s.g = goal; s.vel = 0; }
      }
      return all;
    }

    setStill(v) {
      if (this.still === v) return;
      this.still = v;
      this.classList.toggle('rw--still', v);
    }

    /* ==============================================================
       8.3 setIndex
       ============================================================== */
    setIndex(i, silent) {
      var self = this;
      i = ((i % this.n) + this.n) % this.n;
      var changed = i !== this.index || silent;
      var real = i !== this.index && !silent;
      this.index = i;
      this.kick();

      /* body a11y */
      var ring = this.mode() === 'ring';
      this.S.forEach(function (s, a) {
        var k;
        if (ring) {
          k = (a - self.cur) % self.N;
          if (k > self.N / 2) k -= self.N;
          if (k <= -self.N / 2) k += self.N;
          k = Math.round(k);
        } else {
          k = Math.round(self.wrapN(a - self.target));
        }
        var reach = ring ? 2 : 3;
        var hit = s.node.querySelector('.rw__hit');
        var on = k !== 0 && Math.abs(k) <= reach;
        if (hit) { hit.tabIndex = on ? 0 : -1; hit.setAttribute('aria-hidden', on ? 'false' : 'true'); }
        if (on) s.node.removeAttribute('aria-hidden');
        else s.node.setAttribute('aria-hidden', 'true');
        s.rank = k;
      });

      if (!changed) return;

      if (real) {
        this.closeZoom();
        if (this.isMobile()) this.dockAll();
      }

      this.style.setProperty('--rw-progress', ((i + 1) / this.n).toFixed(3));

      this.heroes.forEach(function (h, j) {
        h.classList.toggle('is-on', j === i);
        h.classList.toggle('was', real && j === self._prevIndex);
        h.setAttribute('aria-hidden', j === i ? 'false' : 'true');
        var z = h.querySelector('[data-rw-zoom]');
        if (z) z.tabIndex = j === i ? 0 : -1;
      });
      this._prevIndex = i;

      if (real && !reduced()) {
        this.stage.classList.remove('is-sweep');
        void this.stage.offsetWidth;
        this.stage.classList.add('is-sweep');
      }

      if (real && this.liveEl) {
        this.liveEl.textContent = 'Look ' + (i + 1) + ': ' + this.looks[i].name;
      }

      this.ticks.forEach(function (t, j) {
        t.setAttribute('aria-current', j === i ? 'true' : 'false');
        t.classList.toggle('is-past', j < i);
      });

      this.panels.forEach(function (p, j) {
        if (j === i) p.hidden = false;
        p.classList.remove('is-in');
        if (j !== i) p.hidden = true;
      });
      var active = this.panels[i];
      if (real) { void active.offsetWidth; active.classList.add('is-in'); }
      else active.classList.add('is-in');

      if (this.piecesLabel) {
        var tpl = active.querySelector('[data-rw-pieces-text]');
        this.piecesLabel.textContent = tpl ? tpl.textContent : '';
        if (real) {
          this.piecesLabel.classList.remove('is-swap');
          void this.piecesLabel.offsetWidth;
          this.piecesLabel.classList.add('is-swap');
        }
      }

      this.hot(0);
      this.restartBar();
      this.restartTimer();
    }

    /* ==============================================================
       8.4 navigation
       ============================================================== */
    moveTo(T) {
      this.target = T;
      this.setStill(false);
      this.setIndex(((T % this.n) + this.n) % this.n);
    }
    next() { this.moveTo(Math.round(this.target) + 1); }
    prev() { this.moveTo(Math.round(this.target) - 1); }
    go(i) {
      var dd = (i - this.index) % this.n;
      if (dd < 0) dd += this.n;
      if (dd > this.n / 2) dd -= this.n;
      this.moveTo(Math.round(this.target) + dd);
    }

    /* ==============================================================
       8.5 autoplay
       ============================================================== */
    play(on) {
      this.playing = !!on;
      this.classList.toggle('rw--playing', this.playing);
      if (this.autoBtn) this.autoBtn.setAttribute('aria-pressed', this.playing ? 'true' : 'false');
      this.restartBar();
      this.restartTimer();
    }

    restartBar() {
      var self = this;
      this.ticks.forEach(function (t) { t.classList.remove('is-run'); });
      if (!this.playing) return;
      var cur = this.ticks[this.index];
      if (!cur) return;
      void cur.offsetWidth;
      cur.classList.add('is-run');
      void self;
    }

    restartTimer() {
      var self = this;
      clearTimeout(this.timer);
      if (!this.playing) return;
      this.timer = setTimeout(function () {
        var ok = self.playing && self.visible && !self.dragging && !d.hidden &&
                 !self.panelHover && !self.zoomed && !self.engaged;
        if (ok) self.next();
        else { self.restartBar(); self.restartTimer(); }
      }, this.speed);
    }

    engage() {
      this.engaged = true;
      this.play(false);
    }

    /* ==============================================================
       9.1 drag
       ============================================================== */
    initDrag() {
      var self = this;
      var pid = null, sx = 0, sy = 0, t0 = 0, drag = false, dead = false, samples = [];

      this.stage.addEventListener('pointerdown', function (e) {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        pid = e.pointerId;
        sx = e.clientX; sy = e.clientY;
        t0 = self.target;
        drag = false; dead = false;
        samples = [{ x: e.clientX, time: e.timeStamp }];
      });

      this.stage.addEventListener('pointermove', function (e) {
        if (pid !== e.pointerId || dead) return;
        if (e.pointerType === 'mouse' && drag && !(e.buttons & 1)) { end(e); return; }

        var dx = e.clientX - sx, dy = e.clientY - sy;
        samples.push({ x: e.clientX, time: e.timeStamp });
        if (samples.length > 6) samples.shift();

        if (!drag) {
          if (Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) { dead = true; return; }
          if (Math.abs(dx) > 8 && Math.abs(dx) > 1.2 * Math.abs(dy)) {
            drag = true;
            self.dragging = true;
            self.classList.add('rw--dragging');
            try { self.stage.setPointerCapture(pid); } catch (err) { /* noop */ }
          } else return;
        }
        /* On a phone a swipe always lands exactly one model on from
           where it started, however far the finger went. The stage
           used to follow the finger anyway: an 80% swipe ran it 1.56
           models along and the release then dragged it 0.56 back.
           That backwards half-step is the lurch -- and because every
           model it had already started handing to the back now has to
           be handed forwards again, it is also what piles them up.

           So past one model the finger meets resistance instead of
           empty travel: it keeps moving, by less and less, and never
           reaches a second model it is not going to be given. The
           stage ends up where the release was always going to put it,
           so there is nothing to spring back from. */
        var ask = -dx / self.unit;
        if (self.isMobile()) {
          var m = Math.abs(ask);
          if (m > 1) ask = (ask < 0 ? -1 : 1) *
            (1 + (1 - Math.exp(-(m - 1) * 1.3)) * 0.16);
        }
        self.target = t0 + ask;
        self.setStill(false);
        self.kick();
      });

      function end(e) {
        if (pid !== e.pointerId) return;
        var wasDrag = drag;
        pid = null;
        if (!wasDrag) { drag = false; dead = false; return; }

        drag = false;
        self.dragging = false;
        self.classList.remove('rw--dragging');
        self.noClickUntil = performance.now() + 60;

        var dx = e.clientX - sx;
        var first = samples[0], lastS = samples[samples.length - 1];
        var dtm = lastS.time - first.time;
        var vx = dtm > 0 ? (lastS.x - first.x) / dtm : 0;
        var sign = -1;
        var from = Math.round(t0);

        if (self.isMobile()) {
          if (Math.abs(dx) > 30 || Math.abs(vx) > 0.3) {
            self.moveTo(from + sign * (dx > 0 ? 1 : -1));
          } else self.moveTo(from);
        } else {
          var i = Math.round(self.target + sign * vx * 160 / self.unit);
          if (i === from && Math.abs(vx) > 0.3) i = from + sign * (vx > 0 ? 1 : -1);
          i = clamp(i, from - 2, from + 2);
          self.moveTo(i);
        }
      }

      this.stage.addEventListener('pointerup', end);
      this.stage.addEventListener('pointercancel', end);

      this.addEventListener('click', function (e) {
        if (performance.now() < self.noClickUntil) {
          e.stopPropagation();
          e.preventDefault();
        }
      }, true);
    }

    /* ==============================================================
       9.2 wheel + keys
       ============================================================== */
    initWheel() {
      var self = this;
      this.stage.addEventListener('wheel', function (e) {
        if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
        e.preventDefault();
        var now = performance.now();
        if (now < self.wheelLock) return;
        self.wheelAcc += e.deltaX;
        if (Math.abs(self.wheelAcc) > 45) {
          if (self.wheelAcc > 0) self.next(); else self.prev();
          self.wheelAcc = 0;
          self.wheelLock = now + 520;
        }
      }, { passive: false });
    }

    initKeys() {
      var self = this;
      this.stage.addEventListener('keydown', function (e) {
        if (e.key === 'ArrowRight') { e.preventDefault(); self.next(); }
        else if (e.key === 'ArrowLeft') { e.preventDefault(); self.prev(); }
      });
      this.addEventListener('keydown', function (e) {
        if (e.key !== 'Escape') return;
        if (self.openSheet) { self.closeSheet(true); return; }
        if (self.zoomed) self.closeZoom();
      });
      d.addEventListener('keydown', function (e) {
        if (e.key !== 'Escape') return;
        if (self.openSheet) self.closeSheet(true);
      });
    }

    /* ==============================================================
       9.3 cursor
       ============================================================== */
    initCursor() {
      var self = this;
      var x = 0, y = 0, tx = 0, ty = 0, on = false, raf = 0;

      function loop() {
        raf = 0;
        var f = reduced() ? 1 : 0.18;
        x += (tx - x) * f;
        y += (ty - y) * f;
        self.cursorEl.style.transform = 'translate3d(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px,0)';
        if (Math.hypot(tx - x, ty - y) > 0.2) raf = requestAnimationFrame(loop);
      }

      this.stage.addEventListener('pointermove', function (e) {
        if (e.pointerType !== 'mouse') return;
        var r = self.stage.getBoundingClientRect();
        tx = e.clientX - r.left;
        ty = e.clientY - r.top;
        if (!on) {
          on = true;
          x = tx; y = ty;
          self.cursorEl.classList.add('is-on');
        }
        var over = e.target;
        var isLink = !!(over.closest && over.closest('.rw__pin, .rw__hit'));
        var isView = !!(over.closest && over.closest('.rw__zoom'));
        self.cursorEl.classList.toggle('is-link', isLink && !self.dragging);
        self.cursorEl.classList.toggle('is-view', isView && !self.dragging);
        if (!raf) raf = requestAnimationFrame(loop);
      });

      this.stage.addEventListener('pointerleave', function () {
        on = false;
        self.cursorEl.classList.remove('is-on', 'is-link', 'is-view');
      });
    }

    /* ==============================================================
       9.2 click router
       ============================================================== */
    initClicks() {
      var self = this;
      function route(e) {
        var t = e.target;
        if (!t || !t.closest) return;

        if (t.closest('[data-rw-pick-close]')) { self.closeSheet(true); return; }
        if (t.closest('[data-rw-zoom-close]')) { self.closeZoom(); return; }
        if (t.closest('.rw__pick-scrim')) { self.closeSheet(true); return; }

        if (self.zoomed) {
          var inModel = t.closest('.rw__lb-model');
          var inTop = t.closest('.rw__lb-top');
          if (!inModel && !inTop && t.closest('[data-rw-lb]')) { self.closeZoom(); return; }
        }

        var pin = t.closest('[data-rw-pin]');
        if (pin) {
          self.engage();
          self.hot(parseInt(pin.getAttribute('data-rw-pin'), 10), true);
          return;
        }

        if (t.closest('[data-rw-zoom]')) { self.openZoom(); return; }
        if (t.closest('[data-rw-next]')) { self.next(); return; }
        if (t.closest('[data-rw-prev]')) { self.prev(); return; }

        var tick = t.closest('[data-rw-tick]');
        if (tick) { self.go(parseInt(tick.getAttribute('data-rw-tick'), 10)); return; }

        if (t.closest('[data-rw-auto]')) {
          if (!self.playing) self.engaged = false;
          self.play(!self.playing);
          return;
        }

        var confirm = t.closest('[data-rw-confirm]');
        if (confirm) { self.confirmAdd(confirm); return; }

        var add = t.closest('[data-rw-add]');
        if (add) { self.togglePicker(add); return; }

        if (t.closest('[data-rw-all]')) { self.addFullLook(t.closest('[data-rw-all]')); return; }

        var body = t.closest('[data-rw-go]');
        if (body) {
          var s = self.S[self.bodies.indexOf(body.closest('[data-rw-model]'))];
          var k = s ? s.rank : 0;
          if (k !== 0 && Math.abs(k) < 6) self.moveTo(Math.round(self.target) + k);
          else self.openZoom();
        }
      }

      this.addEventListener('click', route);
      this._route = route;
    }

    /* ==============================================================
       9.4 hot linking
       ============================================================== */
    hot(n, scroll) {
      var self = this;
      Array.prototype.forEach.call(this.querySelectorAll('.is-hot'), function (e) {
        e.classList.remove('is-hot');
      });
      var host = d.querySelector('.rw-sheet-host');
      if (host) Array.prototype.forEach.call(host.querySelectorAll('.is-hot'), function (e) {
        e.classList.remove('is-hot');
      });
      if (!n) return;

      var pinHost = this.zoomed ? this.lbStage : this.heroes[this.index];
      var pin = pinHost && pinHost.querySelector('[data-rw-pin="' + n + '"]');
      if (pin) pin.classList.add('is-hot');

      var panel = this.panels[this.index];
      var card = panel && panel.querySelector('[data-rw-card="' + n + '"]');
      if (!card) return;
      card.classList.add('is-hot');
      if (!scroll) return;

      var behavior = reduced() ? 'auto' : 'smooth';
      var list = panel.querySelector('.rw__items');
      var cr = card.getBoundingClientRect();

      if (list.scrollWidth > list.clientWidth + 1) {
        var lr = list.getBoundingClientRect();
        list.scrollTo({ left: list.scrollLeft + (cr.left - lr.left - 20), behavior: behavior });
      } else if (list.scrollHeight > list.clientHeight + 1) {
        list.scrollTo({ top: card.offsetTop - list.offsetTop - 12, behavior: behavior });
      } else if (cr.top < 0 || cr.bottom > w.innerHeight - 140) {
        w.scrollBy({ top: cr.top - 0.3 * w.innerHeight, behavior: behavior });
      }
      void self;
    }

    /* ==============================================================
       Panel hooks
       ============================================================== */
    initPanelHooks() {
      var self = this;

      this.panelEl.addEventListener('pointerenter', function (e) {
        if (e.pointerType !== 'mouse') return;
        self.panelHover = true;
      });
      this.panelEl.addEventListener('pointerleave', function (e) {
        if (e.pointerType !== 'mouse') return;
        self.panelHover = false;
        self.restartBar();
      });

      this.panelEl.addEventListener('pointerover', function (e) {
        if (e.pointerType !== 'mouse') return;
        var card = e.target.closest && e.target.closest('[data-rw-card]');
        if (card) self.hot(parseInt(card.getAttribute('data-rw-card'), 10));
      });
      this.panelEl.addEventListener('pointerout', function (e) {
        if (e.pointerType !== 'mouse') return;
        var card = e.target.closest && e.target.closest('[data-rw-card]');
        if (card && !card.contains(e.relatedTarget)) self.hot(0);
      });

      this.panelEl.addEventListener('click', function (e) {
        if (e.target.closest('button, a, input, select, label')) self.engage();
      });
      this.panelEl.addEventListener('change', function (e) {
        self.engage();
        self.onOption(e.target);
      });
    }

    /* ==============================================================
       10.1–10.2 picker
       ============================================================== */
    pickerOf(card) { return card.querySelector('[data-rw-picker]') || this._detached(card); }

    _detached(card) {
      var host = d.querySelector('.rw-sheet-host');
      if (!host) return null;
      var p = host.querySelector('[data-rw-picker]');
      return (p && p._card === card) ? p : null;
    }

    togglePicker(addBtn) {
      var card = addBtn.closest('[data-rw-card]');
      if (card.classList.contains('is-added') || card.classList.contains('is-loading')) return;

      var picker = this.pickerOf(card);
      if (!picker) return;

      var open = card.classList.contains('is-picking');
      if (open) { this.closePicker(card); return; }

      if (this.isMobile()) {
        if (this.openSheet && this.openSheet !== card) this.closeSheet(false);
        this.undock(card, picker);
      } else {
        picker.hidden = false;
      }

      card.classList.add('is-picking');
      addBtn.setAttribute('aria-expanded', 'true');

      var checked = picker.querySelector('input:checked') || picker.querySelector('input');
      if (checked) checked.focus({ preventScroll: true });
      this.onOption(checked, true);

      if (!this.isMobile()) this.hot(parseInt(card.getAttribute('data-rw-card'), 10), true);
    }

    closePicker(card) {
      var picker = this.pickerOf(card);
      card.classList.remove('is-picking');
      var addBtn = card.querySelector('[data-rw-add]');
      if (addBtn && !card.classList.contains('is-added')) addBtn.setAttribute('aria-expanded', 'false');
      if (!picker) return;
      if (this.openSheet === card) this.closeSheet(false);
      else picker.hidden = true;
    }

    /* ---- 12.3 phone sheet ---- */
    undock(card, picker) {
      var host = d.querySelector('.rw-sheet-host');
      if (!host) {
        host = el('div', 'rw-sheet-host');
        var scrim = el('button', 'rw__pick-scrim', {
          type: 'button', 'data-rw-pick-close': '', tabindex: '-1', 'aria-hidden': 'true'
        });
        host.appendChild(scrim);
        d.body.appendChild(host);

        var self = this;
        host.addEventListener('click', function (e) { self._route(e); });
        host.addEventListener('change', function (e) { self.engage(); self.onOption(e.target); });
      }

      /* copy theme values */
      var cs = getComputedStyle(this);
      ['--rw-panel', '--rw-text', '--rw-muted', '--rw-line', '--rw-accent', '--rw-on-accent',
       '--rw-btn-bg', '--rw-btn-fg', '--rw-btn-radius', '--rw-pill-radius', '--rw-bar-r',
       '--rw-thumb-radius', '--rw-pt-size', '--rw-price', '--rw-opt',
       '--rw-ease', '--rw-ease-sheet', '--rw-ease-spring'].forEach(function (k) {
        host.style.setProperty(k, cs.getPropertyValue(k));
      });
      host.style.fontFamily = cs.fontFamily;
      host.style.color = cs.color;

      picker._card = card;
      picker._home = card;
      host.appendChild(picker);
      picker.hidden = false;
      host.classList.add('is-open');
      this.classList.add('rw--picking');
      this.openSheet = card;
    }

    closeSheet(alsoCard) {
      var card = this.openSheet;
      this.openSheet = null;
      this.classList.remove('rw--picking');

      var host = d.querySelector('.rw-sheet-host');
      if (host) {
        host.classList.remove('is-open');
        var picker = host.querySelector('[data-rw-picker]');
        if (picker && picker._home) {
          picker.hidden = true;
          picker._home.appendChild(picker);
          picker._card = null;
        }
      }
      if (card && alsoCard) {
        card.classList.remove('is-picking');
        var b = card.querySelector('[data-rw-add]');
        if (b) { b.setAttribute('aria-expanded', 'false'); b.focus({ preventScroll: true }); }
      }
    }

    dockAll() {
      if (this.openSheet) this.closeSheet(true);
      var self = this;
      Array.prototype.forEach.call(this.querySelectorAll('[data-rw-card].is-picking'), function (c) {
        self.closePicker(c);
      });
    }

    /* ---- option change ---- */
    onOption(input, initial) {
      if (!input) return;
      var picker = input.closest('[data-rw-picker]');
      if (!picker) return;
      var card = picker._card || picker.closest('[data-rw-card]');
      if (!card) return;

      var json = picker.querySelector('[data-rw-variants]');
      var variants = [];
      try { variants = JSON.parse(json.textContent); } catch (e) { variants = []; }

      var checked = picker.querySelector('input:checked');
      var value = checked ? checked.value : null;

      var match = null;
      for (var i = 0; i < variants.length; i++) {
        if (variants[i].o[0] === value) { match = variants[i]; break; }
      }

      /* availability per pill */
      Array.prototype.forEach.call(picker.querySelectorAll('.rw__pill'), function (pill) {
        var r = pill.querySelector('input');
        var ok = variants.some(function (v) { return v.a && v.o[0] === r.value; });
        pill.classList.toggle('is-unavailable', !ok);
      });

      var confirm = picker.querySelector('[data-rw-confirm]');
      var label = picker.querySelector('[data-rw-confirm-label]');
      var ok = !!(match && match.a);
      if (confirm) confirm.disabled = !ok;
      if (label) label.textContent = ok ? label.getAttribute('data-add') : (this.dataset.msgSoldout || 'Sold out');

      if (ok) card.dataset.selected = String(match.id);
      else delete card.dataset.selected;

      /* Sizes are never guessed: only a real change marks the card touched,
         so the pre-checked default does not count for "add full look". */
      if (!initial) card.dataset.touched = '1';
    }

    /* ---- confirm / add ---- */
    confirmAdd(btn) {
      var picker = btn.closest('[data-rw-picker]');
      var card = picker._card || picker.closest('[data-rw-card]');
      if (!card || card.classList.contains('is-added')) return;
      card.dataset.touched = '1';
      /* Variant ids are UUIDs, not numbers. parseInt on one either
         returns NaN -- so this returned here and the tap did nothing at
         all, no message, sheet left open -- or, for a UUID that happens
         to start with digits, a number that matches no variant, so the
         bag threw "choose an available size" on a size that was chosen.
         Keep the id as the string it is. */
      var id = card.dataset.selected;
      if (!id) return;
      this.commit(card, [{ id: id, quantity: 1 }], [card]);
    }

    commit(card, items, cards) {
      var self = this;
      cards.forEach(function (c) { c.classList.add('is-loading'); });
      var msg = this.panels[this.index].querySelector('[data-rw-msg]');

      setTimeout(function () {
        try {
          w.StylingBag.add(items);
          cards.forEach(function (c) { self.markAdded(c); });
        } catch (err) {
          cards.forEach(function (c) { c.classList.remove('is-loading'); });
          if (msg) msg.textContent = err.message || self.msgError;
        }
        self.checkComplete();
      }, 220);
      void card;
    }

    markAdded(card) {
      card.classList.remove('is-loading', 'is-picking');
      card.classList.add('is-added');
      var btn = card.querySelector('[data-rw-add]');
      if (btn) {
        btn.setAttribute('aria-label', btn.getAttribute('data-added-label'));
        btn.removeAttribute('aria-expanded');
      }
      if (this.openSheet === card) this.closeSheet(false);
      else {
        var p = this.pickerOf(card);
        if (p) p.hidden = true;
      }
      if (!reduced() && navigator.vibrate) { try { navigator.vibrate(12); } catch (e) { /* noop */ } }
    }

    checkComplete() {
      var panel = this.panels[this.index];
      var cards = Array.prototype.slice.call(panel.querySelectorAll('[data-rw-card]'));
      var added = cards.filter(function (c) { return c.classList.contains('is-added'); });
      if (cards.length >= 2 && added.length === cards.length) {
        panel.classList.add('is-complete');
        var msg = panel.querySelector('[data-rw-msg]');
        if (msg) msg.textContent = '';
      }
    }

    /* ---- 10.4 add full look ---- */
    addFullLook(cta) {
      var self = this;
      var panel = this.panels[this.index];
      if (panel.classList.contains('is-complete') || cta.classList.contains('is-loading')) return;

      var msg = panel.querySelector('[data-rw-msg]');
      if (msg) msg.textContent = '';

      var cards = Array.prototype.slice.call(panel.querySelectorAll('[data-rw-card]'))
        .filter(function (c) { return !c.classList.contains('is-added'); });

      var ready = [], pending = [];
      cards.forEach(function (c) {
        if (c.dataset.touched === '1' && c.dataset.selected) ready.push(c);
        else pending.push(c);
      });

      if (ready.length) {
        cta.classList.add('is-loading');
        var items = ready.map(function (c) {
          return { id: c.dataset.selected, quantity: 1 };   /* UUID, not a number */
        });
        ready.forEach(function (c) { c.classList.add('is-loading'); });

        setTimeout(function () {
          try {
            w.StylingBag.add(items);
            ready.forEach(function (c) { self.markAdded(c); });
          } catch (err) {
            ready.forEach(function (c) { c.classList.remove('is-loading'); });
            if (msg) msg.textContent = err.message || self.msgError;
          }
          cta.classList.remove('is-loading');
          self.checkComplete();
        }, 260);
      }

      if (pending.length) {
        var mobile = this.isMobile();
        pending.forEach(function (c, i) {
          if (mobile && i > 0) return;
          var btn = c.querySelector('[data-rw-add]');
          if (btn && !c.classList.contains('is-picking')) self.togglePicker(btn);
        });
        pending[0].scrollIntoView({
          behavior: reduced() ? 'auto' : 'smooth', block: 'nearest', inline: 'nearest'
        });
        if (msg) {
          var names = pending.map(function (c) { return c.getAttribute('data-title'); }).join(', ');
          msg.textContent = this.msgChoose.replace('[items]', names);
        }
      }
    }

    /* ==============================================================
       11.1 popup
       ============================================================== */
    openZoom() {
      if (this.zoomed) return;
      this.engage();
      this.hot(0);

      var hero = this.heroes[this.index];
      var a = hero.querySelector('.rw__figure').getBoundingClientRect();

      this.lbStage.textContent = '';
      var wrap = el('div', 'rw__lb-model');

      var sr = this.stage.getBoundingClientRect();
      var lr = this.lbStage.getBoundingClientRect();
      var h = Math.max(160, Math.min(lr.height, lr.width / 0.5625));
      wrap.style.setProperty('--rw-model-h', Math.round(h) + 'px');
      wrap.style.setProperty('--rw-foot', hero.style.getPropertyValue('--rw-foot') || '0');

      wrap.appendChild(hero.querySelector('.rw__shadow').cloneNode(true));
      var fig = hero.querySelector('.rw__figure').cloneNode(true);
      var z = fig.querySelector('[data-rw-zoom]');
      if (z) z.remove();
      var img = fig.querySelector('img');
      if (img) {
        img.loading = 'eager';
        img.sizes = Math.round(h * 0.5625) + 'px';
        this.decode(img);
      }
      Array.prototype.forEach.call(fig.querySelectorAll('[data-rw-pin]'), function (p) { p.tabIndex = 0; });
      wrap.appendChild(fig);
      this.lbStage.appendChild(wrap);

      this.lbKicker.textContent = (this.lb.getAttribute('data-word') || 'Look') + ' ' + pad2(this.index + 1);
      this.lbName.textContent = this.looks[this.index].name;

      this.classList.add('rw--zoom');
      this.lb.setAttribute('aria-hidden', 'false');
      this.zoomed = true;

      if (!reduced()) {
        var b = fig.getBoundingClientRect();
        wrap.style.transformOrigin = '0 100%';
        wrap.style.transition = 'none';
        wrap.style.transform = 'translate3d(' + (a.left - b.left) + 'px,' +
          (a.bottom - b.bottom) + 'px,0) scale(' + (a.height / b.height) + ')';
        void wrap.offsetWidth;
        wrap.style.transition = '';
        wrap.style.transform = '';
      }
      this._lbWrap = wrap;
      void sr;

      var close = this.lb.querySelector('[data-rw-zoom-close]');
      if (close) close.focus({ preventScroll: true });
    }

    closeZoom() {
      if (!this.zoomed) return;
      var self = this;
      var wrap = this._lbWrap;
      var hero = this.heroes[this.index];

      if (wrap && !reduced() && hero) {
        var a = hero.querySelector('.rw__figure').getBoundingClientRect();
        var b = wrap.querySelector('.rw__figure').getBoundingClientRect();
        wrap.style.transformOrigin = '0 100%';
        wrap.style.transform = 'translate3d(' + (a.left - b.left) + 'px,' +
          (a.bottom - b.bottom) + 'px,0) scale(' + (a.height / b.height) + ')';
      }

      this.classList.remove('rw--zoom');
      this.lb.setAttribute('aria-hidden', 'true');
      this.zoomed = false;

      if (this.contains(d.activeElement)) this.stage.focus({ preventScroll: true });

      setTimeout(function () {
        if (!self.zoomed) { self.lbStage.textContent = ''; self._lbWrap = null; }
      }, 950);
    }
  }

  if (!w.customElements.get('runway-section')) {
    w.customElements.define('runway-section', RunwaySection);
  }
})(window, document);
