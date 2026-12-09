/* ------------------------------------------------------------------
   Search and sharing tags for the pages whose subject comes from the
   database.

   Every page ships with a static head -- a canonical link, an Open
   Graph block and a title -- because that is what a crawler sees
   before it decides whether to run any JavaScript, and it is ALL that
   the scrapers behind WhatsApp, Instagram and Slack will ever see:
   they do not execute scripts at all. A product page cannot have its
   own share card without a file per product, which this shop
   deliberately does not build, so a shared product link shows the
   brand card. That is a known limit, not an oversight.

   What this module does is the other half: it corrects the tags once
   the row has arrived, for Google, which does render JavaScript and
   will read the updated head on its second pass.
------------------------------------------------------------------- */
import { SITE_ORIGIN, SITE_NAME, SITE_IMAGE } from './config.js';

/* A page reached with a tracking parameter, or with a slug in a
   different case, is still one page. The canonical link is what says
   so, and it has to be absolute. */
function canonicalFor(path) {
  try {
    return new URL(path || (location.pathname + location.search), SITE_ORIGIN).href;
  } catch {
    return SITE_ORIGIN;
  }
}

function setMeta(selector, attr, name, content) {
  if (!content) return;
  let el = document.head.querySelector(selector);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, name);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

/**
 * Point the head at what this page actually turned out to be.
 *
 * `title` is used whole: where it comes from an seo_title the shop
 * typed, appending a brand to it would fight the person who wrote it.
 * Callers add the brand themselves when they are falling back to a
 * plain name.
 */
export function setSeo({ title, description, image, path } = {}) {
  if (title) document.title = title;

  if (description) {
    setMeta('meta[name="description"]', 'name', 'description', description);
  }

  const url = canonicalFor(path);
  let link = document.head.querySelector('link[rel="canonical"]');
  if (!link) {
    link = document.createElement('link');
    link.rel = 'canonical';
    document.head.appendChild(link);
  }
  link.href = url;

  setMeta('meta[property="og:title"]', 'property', 'og:title', title);
  setMeta('meta[property="og:description"]', 'property', 'og:description', description);
  setMeta('meta[property="og:url"]', 'property', 'og:url', url);
  setMeta('meta[property="og:image"]', 'property', 'og:image', image || SITE_IMAGE);
  setMeta('meta[property="og:site_name"]', 'property', 'og:site_name', SITE_NAME);
}

/**
 * The structured description of a product, which is what puts a price
 * and an "In stock" line into the Google result rather than just a
 * blue link.
 *
 * The price has to be the price the shop will actually charge. It is
 * taken from the variant, like every other figure, because quoting
 * products.base_price here would publish a number the order is not
 * written for -- to Google, and in a place a shopper reads before they
 * ever reach the site.
 */
export function setProductJsonLd({ name, description, images, sku, price, inStock, category }) {
  if (!name || !(Number(price) > 0)) return;

  const data = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name,
    url: canonicalFor(),
    brand: { '@type': 'Brand', name: SITE_NAME }
  };
  if (description) data.description = description;
  if (category) data.category = category;
  if (sku) data.sku = sku;
  if (images && images.length) data.image = images;

  data.offers = {
    '@type': 'Offer',
    url: canonicalFor(),
    priceCurrency: 'INR',
    price: String(Number(price)),
    availability: inStock
      ? 'https://schema.org/InStock'
      : 'https://schema.org/OutOfStock',
    seller: { '@type': 'Organization', name: SITE_NAME }
  };

  /* Replaced rather than appended: this runs again when a sale lands
     or the row is re-read, and two Product blocks on one page is a
     structured-data error rather than twice the information. */
  let tag = document.head.querySelector('script[type="application/ld+json"][data-seo="product"]');
  if (!tag) {
    tag = document.createElement('script');
    tag.type = 'application/ld+json';
    tag.dataset.seo = 'product';
    document.head.appendChild(tag);
  }
  /* JSON.stringify, never string building: a product name with a
     quote in it would otherwise produce a block Google silently
     discards. */
  tag.textContent = JSON.stringify(data);
}
