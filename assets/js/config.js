/* ------------------------------------------------------------------
   Supabase connection.

   The publishable key is designed to sit in browser code and is safe
   to commit — row level security is what protects the data, not this
   key. The service_role / secret key must NEVER appear in this repo;
   it belongs only in Edge Function environment variables.
------------------------------------------------------------------- */
export const SUPABASE_URL = 'https://muubkbvefrcyromiyrud.supabase.co';
export const SUPABASE_KEY = 'sb_publishable_wVXrS8tJQEbjqqx5AeUsdQ_plBAnQbN';

/* Storage buckets created by db/schema.sql */
export const BUCKETS = {
  products: 'products',
  looks: 'looks',
  content: 'content'
};

/* ------------------------------------------------------------------
   The site's own address.

   Canonical links and the sitemap have to be absolute, and they have
   to agree with each other, so there is one place that says where the
   shop lives. Changing host means changing this line and nothing else.

   SITE_IMAGE is what a link to the shop looks like when somebody pastes
   it into WhatsApp or Instagram. It points at a real product photograph
   for now; replace it with a 1200x630 picture made for the purpose when
   there is one -- see docs/IMAGE-BRIEFS.md.
------------------------------------------------------------------- */
export const SITE_ORIGIN = 'https://purestance.fit';
export const SITE_NAME = 'Purestance';
export const SITE_IMAGE = SUPABASE_URL +
  '/storage/v1/object/public/products/f444fde3-1363-437a-ad35-26258aab3f0f' +
  '/93bbe5e1-a24b-44b9-9986-86088defd589.jpeg';

export const CURRENCY = 'INR';
export const LOCALE = 'en-IN';

export const money = new Intl.NumberFormat(LOCALE, {
  style: 'currency',
  currency: CURRENCY,
  maximumFractionDigits: 2
});
