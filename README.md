# Purestance — premium clothing storefront

A no-build static storefront. Plain HTML, CSS and vanilla JS, no frameworks.
Open `index.html` through any static server and it runs.

```
python -m http.server 8173
# http://127.0.0.1:8173/
```

## Structure

```
index.html          Home — the "Try the Look." runway outfit carousel
shop.html           Listing, filter by category, sort
product.html?id=…   Product detail, size picker, "styled with"
cart.html           Full-page styling bag with quantities
account.html        Sign-in form, sizing, shipping, care

assets/data/site.js       Brand name, nav, footer, runway copy
assets/data/catalog.js    Looks, products, variants  ← the single source of truth
assets/js/chrome.js       Shared header, footer, bag dialog, toast
assets/js/bag.js          Styling bag (localStorage), dialog, export
assets/js/runway.js       <runway-section> custom element
assets/js/shop.js         Listing
assets/js/product.js      Detail
assets/js/cart.js         Cart
assets/js/account.js      Form validation
assets/css/runway.css     The carousel section
assets/css/site.css       Bag dialog + toast
assets/css/pages.css      Wordmark, page shell, shop, product, cart, account, footer
prompt.txt                Full written spec the runway section was built from
```

## Changing the brand

Everything brand-facing lives in `assets/data/site.js`:

```js
brand: { name: 'Purestance', tagline: '…', tracking: '.42em' }
```

Change `name` and the wordmark, every page title, the footer and the shortlist
export all follow. `nav`, `footer` and `runway` in the same file hold the
navigation, the footer columns and the carousel copy.

## Typefaces

Loaded from Google Fonts in each page's `<head>`:

| Role | Face | Used for |
|---|---|---|
| Display | **Bodoni Moda** | Wordmark, page titles, product names, prices, panel headings |
| UI / body | **Jost** | Navigation, labels, body copy, buttons, form fields |

Both are declared as tokens on `:root` in `assets/css/runway.css`
(`--font-heading--family`, `--font-body--family`, `--font-ui--family`). Change
them in that one block and the whole site follows — the runway section reads
`--font-heading--family` through its own `--rw-hf` token.

## Swapping the images

**The product and model photos are still the reference demo images and carry
other companies' marks** (a swoosh on two of the trainers, a "Reign" print on
the tee, a "[YOUR LOGO/TEXT]" placeholder on the sand crew). The six runway
figures are also the demo models. All of this is placeholder photography —
replace it before this goes anywhere public.

Every image path is in `assets/data/catalog.js`. Nothing else references an
image URL.

### Model cut-outs (the six runway figures)

```js
image:     A + 'model-1-640.webp',      // 640w  — used as src
image1080: A + 'original-look-1.webp',  // 1080w — used in srcset
```

Requirements, because the figures stand directly on a white stage:

- **Transparent background** (alpha channel). WebP or PNG.
- Portrait, roughly **9:16** — the figure box is `aspect-ratio: 0.5625`.
- Full body, feet included. The script probes the image for the lowest opaque
  row and drops the figure so the soles meet the floor line, so don't crop feet.
- Supply both widths (640 and 1080) for the `srcset`.

### Product shots

```js
image:  A + 'source-tshirt.webp',
imageH: 563,   // natural height at 400px wide — keep this accurate
sheetH: 225,   // same image at 160px wide, for the phone size sheet
```

Transparent background, 400px wide. Update `imageH` and `sheetH` to the real
proportions or the thumbnails will jump as they load.

### Using local files

Drop yours in `assets/images/` and flip one flag at the top of `catalog.js`:

```js
var USE_LOCAL = true;
```

That switches every model and product path from the remote demo host to
`assets/images/`. Keep the same filenames, or edit the `image` fields to match
yours. Local files also fix the feet-detection probe, which currently falls back
to a zero offset because the remote host taints the canvas.

## Adding or editing products

One entry in `catalog.js` `items[]`:

```js
{
  id: 'slug', name: 'Display Name', category: 'Knitwear',
  vendor: 'Purestance · Ready to wear', price: 265,
  blurb: 'One or two sentences for the detail page.',
  image: A + 'file.webp', imageH: 563, sheetH: 225,
  optionName: 'Size', sizes: ['XS','S','M','L','XL'],
  variants: variants(910900, WEAR),   // helper at the top of catalog.js
  url: 'product.html?id=slug'
}
```

Variant ids must be unique safe integers — the bag stores them and
`bag.js` rejects anything else.

A look in `looks[]` names three product ids plus pin positions as percentages
of the figure box:

```js
{ key:'bndthK', name:'Midnight Commute', image:…, image1080:…,
  products: ['id-1','id-2','id-3'],
  tags: [null, 'New', null],
  pins: [{left:47,top:27},{left:48,top:58},{left:45,top:96}] }
```

Pin *n* highlights panel row *n* of the same look.

## Not built yet

- **Admin side** — dashboard, product CRUD, look builder, orders. It will read
  and write the `catalog.js` shape described above, which is why the home page
  already reads from it rather than from markup.
- **Checkout** — `cart.html` stops at a notice. No payment is collected.
- **Accounts** — `account.html` validates input only; nothing is sent or stored.

## Notes

- Bundle pricing on the runway panel is display-only (10% off the three pieces).
  The bag sums each piece at full price.
- The styling bag is `localStorage` under `runway-styling-bag-v3`, capped at 50
  entries and quantity 20, and never leaves the device.
- The carousel honours `prefers-reduced-motion`: no springs, autoplay, sweep or
  FLIP when it's set.
