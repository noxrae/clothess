/* ------------------------------------------------------------------
   Catalog — single source of truth.
   Shape matches native-catalog.json in prompt.txt section 6.3, so the
   admin side can write back into exactly this structure later.
   { source, looks:[{name,description,image,image1080,products:[ids],pins:[]}],
     items:[{id,name,type,vendor,category,blurb,price,image,imageH,sheetH,
             optionName,sizes,variants:[{id,a,o}],url}] }
------------------------------------------------------------------- */
(function (w) {
  'use strict';

  /* ----------------------------------------------------------------
     IMAGE SOURCE
     Flip USE_LOCAL to true once your own files are in assets/images/
     using the filenames listed in LOCAL below. See README.md for the
     format each one has to be in.
  ---------------------------------------------------------------- */
  var USE_LOCAL = false;
  var REMOTE = 'https://reel-ref-try-the-look.vercel.app/assets/';
  var LOCAL = 'assets/images/';
  var A = USE_LOCAL ? LOCAL : REMOTE;

  /* Variant ids must be unique safe integers — the bag stores them and
     bag.js rejects anything else. Generated from a per-product base. */
  function variants(base, sizes) {
    return sizes.map(function (s, i) {
      return { id: base + i, a: true, o: [s] };
    });
  }

  var SHOE = ['40', '41', '42', '43', '44', '45', '46'];
  var WEAR = ['XS', 'S', 'M', 'L', 'XL'];

  var items = [
    {
      id: 'alba-court',
      name: 'Alba Court Sneaker',
      type: 'Permanent collection',
      vendor: 'Purestance · Footwear',
      category: 'Footwear',
      blurb: 'A low court shoe in cream nubuck, finished with a cocoa suede ' +
             'overlay and a faint rose topline. Unlined, so it softens quickly.',
      price: 320,
      image: A + 'source-tatum-5-orbit-copy.webp',
      imageH: 400, sheetH: 160,
      optionName: 'Shoe size',
      sizes: SHOE,
      variants: variants(910100, SHOE),
      url: 'product.html?id=alba-court'
    },
    {
      id: 'marchetti-runner',
      name: 'Marchetti Runner',
      type: 'Permanent collection',
      vendor: 'Purestance · Footwear',
      category: 'Footwear',
      blurb: 'White calf leather over a textured grey panel, with a black collar ' +
             'and a single red eyelet. Built on a bone rubber midsole.',
      price: 385,
      image: A + 'source-tatum-5-orbit.webp',
      imageH: 400, sheetH: 160,
      optionName: 'Shoe size',
      sizes: SHOE,
      variants: variants(910200, SHOE),
      url: 'product.html?id=marchetti-runner'
    },
    {
      id: 'noir-leather',
      name: 'Noir Leather Sneaker',
      type: 'Permanent collection',
      vendor: 'Purestance · Footwear',
      category: 'Footwear',
      blurb: 'The quietest shoe in the line. Black full-grain leather, tonal ' +
             'stitching, bone midsole. Nothing on it that dates.',
      price: 420,
      image: A + 'source-air-jordan-12-retro-copy.webp',
      imageH: 400, sheetH: 160,
      optionName: 'Shoe size',
      sizes: SHOE,
      variants: variants(910300, SHOE),
      url: 'product.html?id=noir-leather'
    },
    {
      id: 'insignia-tee',
      name: 'Insignia Cotton Tee',
      type: 'Permanent collection',
      vendor: 'Purestance · Ready to wear',
      category: 'Jersey',
      blurb: 'Heavyweight combed cotton in black, with a ribbed contrast collar ' +
             'and a small hand-drawn insignia at the chest.',
      price: 140,
      image: A + 'source-tshirt.webp',
      imageH: 563, sheetH: 225,
      optionName: 'Size',
      sizes: WEAR,
      variants: variants(910400, WEAR),
      url: 'product.html?id=insignia-tee'
    },
    {
      id: 'dune-crew',
      name: 'Dune Loopback Crew',
      type: 'Permanent collection',
      vendor: 'Purestance · Ready to wear',
      category: 'Knitwear',
      blurb: 'Brushed-back loopback cotton in warm sand, cut generously through ' +
             'the body with a set-in sleeve and a ribbed hem.',
      price: 265,
      image: A + 'source-sweatshirt.webp',
      imageH: 581, sheetH: 232,
      optionName: 'Size',
      sizes: WEAR,
      variants: variants(910500, WEAR),
      url: 'product.html?id=dune-crew'
    },
    {
      id: 'verde-hood',
      name: 'Verde Collegiate Hood',
      type: 'Seasonal',
      vendor: 'Purestance · Ready to wear',
      category: 'Knitwear',
      blurb: 'Bottle-green heavyweight fleece with cream felt lettering applied ' +
             'by hand. Double-layer hood, no drawcord.',
      price: 295,
      image: A + 'source-sweatshirt-plus.webp',
      imageH: 610, sheetH: 244,
      optionName: 'Size',
      sizes: WEAR,
      variants: variants(910600, WEAR),
      url: 'product.html?id=verde-hood'
    },
    {
      id: 'ash-marl-hood',
      name: 'Ash Marl Hood',
      type: 'Permanent collection',
      vendor: 'Purestance · Ready to wear',
      category: 'Knitwear',
      blurb: 'Heather-grey loopback with a dry-handle print across the chest. ' +
             'The one you reach for without thinking.',
      price: 280,
      image: A + 'source-hoodie.webp',
      imageH: 555, sheetH: 222,
      optionName: 'Size',
      sizes: WEAR,
      variants: variants(910700, WEAR),
      url: 'product.html?id=ash-marl-hood'
    },
    {
      id: 'astra-hood',
      name: 'Astra Brushed Hood',
      type: 'Seasonal',
      vendor: 'Purestance · Ready to wear',
      category: 'Knitwear',
      blurb: 'Deep black brushed fleece with a tonal starburst set high on the ' +
             'chest. Reads plain at distance, detailed up close.',
      price: 310,
      image: A + 'source-hoodie-black.webp',
      imageH: 536, sheetH: 214,
      optionName: 'Size',
      sizes: WEAR,
      variants: variants(910800, WEAR),
      url: 'product.html?id=astra-hood'
    }
  ];

  /* Look # -> model file mapping is deliberately non-sequential. */
  var looks = [
    {
      key: 'bndthK', name: 'Midnight Commute',
      description: 'A charcoal knit and easy denim, for the walk home.',
      image: A + 'model-1-640.webp', image1080: A + 'original-look-1.webp',
      products: ['dune-crew', 'insignia-tee', 'alba-court'],
      tags: [null, null, null],
      pins: [
        { left: 47, top: 27 }, { left: 48, top: 58 }, { left: 45, top: 96 }
      ]
    },
    {
      key: 'XckgG6', name: 'Atelier Daylight',
      description: 'A clean white tee and a relaxed leg.',
      image: A + 'model-5-640.webp', image1080: A + 'original-look-5.webp',
      products: ['insignia-tee', 'marchetti-runner', 'ash-marl-hood'],
      tags: [null, 'New', null],
      pins: [
        { left: 50, top: 28 }, { left: 48, top: 58 }, { left: 45, top: 88 }
      ]
    },
    {
      key: 'rLfAhC', name: 'Northern Olive',
      description: 'Olive knitwear on a grounded palette.',
      image: A + 'model-4-640.webp', image1080: A + 'original-look-4.webp',
      products: ['verde-hood', 'alba-court', 'insignia-tee'],
      tags: ['New', null, null],
      pins: [
        { left: 50, top: 28 }, { left: 48, top: 58 }, { left: 45, top: 88 }
      ]
    },
    {
      key: 'FKg67q', name: 'Monochrome Hours',
      description: 'Black, white and a laid-back denim.',
      image: A + 'model-6-640.webp', image1080: A + 'original-look-6.webp',
      products: ['astra-hood', 'marchetti-runner', 'insignia-tee'],
      tags: ['New', null, null],
      pins: [
        { left: 50, top: 28 }, { left: 48, top: 58 }, { left: 45, top: 88 }
      ]
    },
    {
      key: '8KREEE', name: 'Rust & Ash',
      description: 'Warm layers with a tailored perspective.',
      image: A + 'model-3-640.webp', image1080: A + 'original-look-3.webp',
      products: ['dune-crew', 'noir-leather', 'insignia-tee'],
      tags: [null, null, null],
      pins: [
        { left: 50, top: 28 }, { left: 48, top: 58 }, { left: 45, top: 88 }
      ]
    },
    {
      key: 'N3bfm9', name: 'Quiet Weekend',
      description: 'A grey crew and your oldest denim.',
      image: A + 'model-2-640.webp', image1080: A + 'original-look-2.webp',
      products: ['ash-marl-hood', 'noir-leather', 'insignia-tee'],
      tags: [null, null, null],
      pins: [
        { left: 50, top: 28 }, { left: 48, top: 58 }, { left: 45, top: 88 }
      ]
    }
  ];

  w.RUNWAY_CATALOG = {
    source: 'shop.html',
    assetBase: A,
    useLocalImages: USE_LOCAL,
    localBase: LOCAL,
    remoteBase: REMOTE,
    sectionId: 'runway',
    idPrefix: 'purestance-runway',
    looks: looks,
    items: items,
    byId: items.reduce(function (m, it) { m[it.id] = it; return m; }, {})
  };
})(window);
