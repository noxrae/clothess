/* ------------------------------------------------------------------
   Brand + site configuration.
   Change BRAND.name here and it updates the wordmark, every page title,
   the vendor lines in the runway panel and the footer. One place only.
------------------------------------------------------------------- */
(function (w) {
  'use strict';

  w.SITE = {
    brand: {
      name: 'Purestance',
      /* Shown under the wordmark in the footer. */
      tagline: 'Quiet luxury, cut for the way you actually dress.',
      /* Wordmark letter-spacing, tuned per brand name length. The
         wordmark is nowrap and uppercase, so a ten-letter name at the
         .42em that suited a five-letter one pushes the header nav off
         a phone screen. */
      tracking: '.24em'
    },

    nav: [
      { label: 'Home', href: 'index.html' },
      { label: 'Shop', href: 'shop.html' },
      { label: 'Lookbook', href: 'index.html#runway' },
      { label: 'Account', href: 'account.html' }
    ],

    /* Hidden on phones (spec 12.1 hides nav links 2 and 3). */
    navHideOnPhone: ['Shop', 'Lookbook'],

    footer: [
      {
        title: 'Shop',
        links: [
          { label: 'All pieces', href: 'shop.html' },
          /* `category` names the slug behind the link. category-links.js
             takes the ones with nothing in them back out: a footer that
             offers Jackets and then answers "No pieces match" reads as a
             broken shop rather than an empty shelf. They come back on
             their own as soon as the category has a piece in it. */
          { label: 'Sweatshirts', href: 'shop.html?category=sweatshirt', category: 'sweatshirt' },
          { label: 'Hoodies', href: 'shop.html?category=hoodie', category: 'hoodie' },
          { label: 'Jackets', href: 'shop.html?category=embroidery-jacket', category: 'embroidery-jacket' },
          { label: 'Jeans', href: 'shop.html?category=embroidery-jeans', category: 'embroidery-jeans' },
          { label: 'Accessories', href: 'shop.html?category=accessories', category: 'accessories' }
        ]
      },
      {
        title: 'Client care',
        links: [
          { label: 'Track your order', href: 'track.html' },
          /* `when` means the link stays hidden until something says
             otherwise. Returns are an admin switch, and a link to a
             page that says "returns are closed" is a dead end. */
          { label: 'Returns & exchanges', href: 'returns.html', when: 'returns' },
          { label: 'Sizing guide', href: 'account.html#sizing' },
          { label: 'Shipping & returns', href: 'account.html#shipping' },
          { label: 'Care instructions', href: 'account.html#care' },
          { label: 'Contact', href: 'account.html#contact' }
        ]
      },
      {
        title: 'Policies',
        links: [
          { label: 'Terms & conditions', href: 'page.html?slug=terms' },
          { label: 'Privacy policy', href: 'page.html?slug=privacy' },
          { label: 'Refund policy', href: 'page.html?slug=refund' },
          { label: 'Shipping policy', href: 'page.html?slug=shipping' }
        ]
      },
      {
        title: 'Maison',
        links: [
          { label: 'Our story', href: 'account.html#story' },
          { label: 'Materials', href: 'account.html#materials' },
          { label: 'Stockists', href: 'account.html#stockists' },
          { label: 'Journal', href: 'account.html#journal' }
        ]
      }
    ],

    /* The runway home-page module copy. */
    runway: {
      title: 'Wear the Season.',
      sub: 'Styled head to toe. Tap a pin to see the piece.',
      panelTitle: 'In this look',
      bundleTitle: 'Complete the look',
      ctaAdd: 'Add full look to bag',
      ctaDone: 'Full look in your bag',
      hint: 'Tap a dot to shop the piece',
      word: 'Look',
      /* Overridden from settings.pricing.look_bundle_percent at runtime.
         0 means no bundle offer is advertised at all. */
      bundlePercent: 0
    }
  };
})(window);
