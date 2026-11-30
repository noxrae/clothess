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

export const CURRENCY = 'INR';
export const LOCALE = 'en-IN';

export const money = new Intl.NumberFormat(LOCALE, {
  style: 'currency',
  currency: CURRENCY,
  maximumFractionDigits: 2
});
