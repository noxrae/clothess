# Purestance — build framework

Written for: whoever builds and operates this store.

Everything below is scoped to **zero running cost** on free tiers, deployed by
you, with Razorpay as the payment gateway.

---

## 1. The stack

| Layer | Choice | Cost |
|---|---|---|
| Storefront + admin | Static HTML/CSS/vanilla JS (no build step) | Free |
| Hosting | Vercel / Netlify / Cloudflare Pages | Free |
| Database | **Supabase (Postgres)** | Free |
| Auth | Supabase Auth (email + OTP) | Free |
| File storage | Supabase Storage (product + model images) | Free, 1 GB |
| Server logic | Supabase Edge Functions (Deno) | Free, 500k calls/mo |
| Payments | Razorpay | Per-transaction only |
| Email | Resend free tier (order confirmations) | Free, 3k/mo |

**Why no React/Next.** The runway carousel is ~1,200 lines of hand-tuned
vanilla JS driving a 3D ring with per-frame spring physics. Rewriting it in
React risks the one thing that makes the site feel premium, and buys nothing —
the site is already fast and deploys anywhere static for free.

### Why the server layer is not optional

Razorpay **cannot** be done from the browser alone. Three things must happen
server-side or the store can be robbed:

1. `orders.create` — signed with `key_secret`, which must never reach a browser.
2. **Signature verification** — `HMAC_SHA256(razorpay_order_id|razorpay_payment_id, key_secret)`
   compared to `razorpay_signature`. Without this, anyone can fake a success callback.
3. **Price calculation** — the amount charged is computed from the database,
   never from what the browser posts.

Supabase Edge Functions cover all three for free, so no separate server.

---

## 2. Database recommendation

**Supabase**, and the reasoning matters for later:

- **It is plain Postgres.** The upgrade path is "point at a bigger Postgres."
  You can move to Neon, AWS RDS, or self-host with a `pg_dump`. Nothing is
  proprietary. This is the single most important property for a business that
  will grow.
- **Relational is correct here.** Orders → items → variants → inventory with
  foreign keys and transactions. A document store makes "decrement stock and
  create the order atomically" genuinely hard.
- **Auth + Storage + Functions are included.** The alternatives give you a
  database and nothing else, so you would bolt on three more services.
- **Row Level Security** enforces "customers see only their own orders" in the
  database, not in app code that can be bypassed.

### Free tier, and what will run out first

500 MB database, 1 GB file storage (50 MB max per file), 5 GB egress,
50,000 monthly active users, 2 active projects, 500k Edge Function calls.

- 500 MB of Postgres is **tens of thousands of orders** — text and numbers are tiny.
- **1 GB of image storage is the real ceiling.** At ~200 KB per optimised WebP
  that is roughly 5,000 images. Mitigation: store images on **Cloudflare R2**
  (10 GB free, no egress charges) and keep only the URLs in Postgres. The schema
  already stores URLs, so this is a config change, not a migration.
- **Free projects pause after ~1 week of no database activity**, and there are
  no automatic backups. For a live store, neither is acceptable long-term — a
  real order arriving at a paused project is a lost sale.

### The honest caveat

Free tiers are for building and launching. Once you are taking real money,
budget for Supabase Pro (~$25/mo) for no-pause and daily backups. Everything
built here moves to Pro by flipping a billing switch — no code changes.

### Alternatives considered

| Option | Verdict |
|---|---|
| **Neon** | More generous free Postgres, no pausing, branching. But no auth, storage or functions — you would add 3 services. Best *pure database* alternative; the schema runs unchanged. |
| **MongoDB Atlas** | M0 never pauses. But document model fights order/inventory integrity, and migrating off it later is a rewrite. |
| **Cloudflare D1** | SQLite, pairs free with Pages/Workers. Weaker concurrent writes; fine now, a constraint at scale. |
| **Firebase** | Fast to start, but vendor lock-in is near-total and relational reporting is painful. |
| **PlanetScale** | Dropped its free tier. Not an option at zero cost. |

**Decision: Supabase now, with images on R2 when storage gets tight.**

---

## 3. Data model

See [`db/schema.sql`](../db/schema.sql) — 30 tables, ready to run.

The design rule for your "more products in future" requirement:

> **A new product type is a row in `categories`, never a code change.**

Sweatshirt, Hoodie, Embroidery Jacket, Denim Jacket, Embroidery Jeans and
Accessories are seeded rows. Adding "Cargo Pants" is one insert from the admin
UI. `categories.parent_id` gives sub-categories whenever you want them.

Likewise **options are generic**. Accessories may have "One Size", jeans have
waist sizes, jackets have colours. `product_options` / `product_option_values` /
`variant_option_values` model any combination without new columns.

Two deliberate choices worth knowing:

- **`order_items` snapshots** the title, SKU, price and image. Renaming a
  product next year does not rewrite last year's invoices.
- **Stock only moves via `inventory_movements`.** Every change is explainable,
  and the current quantity is always reconcilable against the audit trail.

---

## 4. The runway, admin-controlled

This is your specific requirement: the sliding models on the home page must be
managed from the admin, and clicking a model must open that look's products.

**Tables:** `looks` + `look_products`.

**Admin flow — Lookbook → New look:**
1. Name and description.
2. Upload the model cut-out. Two sizes (640w, 1080w) go to Supabase Storage;
   the page validates it is a transparent PNG/WebP at roughly 9:16.
3. Attach products — search, pick, order them 1/2/3…
4. **Place the pins.** The model renders at full size and you *drag* each
   numbered pin onto the garment. The drop position is stored as
   `pin_left` / `pin_top` percentages, so it stays correct at every screen size.
5. Reorder looks, publish/unpublish.

**Storefront:** the carousel renders published looks ordered by `position`.
Clicking a model opens `/look/<slug>` — the look page — which shows the model
large with its pins, and lists every product in it individually below, each with
its own price, sizes and add-to-bag. That is the "click the model → see the
products individually" behaviour, and it is 100% driven by what the admin entered.

The current `catalog.js` already uses this exact shape, so the carousel code
needs no rewrite — only its data source changes from a file to Supabase.

---

## 5. Storefront pages

| Route | Purpose |
|---|---|
| `/` | Home — runway carousel, featured, categories, editorial, newsletter |
| `/shop` | All products — filter (category, size, colour, price, in-stock), sort, paginate |
| `/category/<slug>` | One category |
| `/product/<slug>` | Gallery, variants, size chart, stock, description, reviews, "complete the look" |
| `/look/<slug>` | **Look detail — model + its products individually** |
| `/lookbook` | All looks |
| `/search?q=` | Search with suggestions |
| `/cart` | Quantities, coupon, shipping estimate |
| `/checkout` | Contact → address → shipping → Razorpay → confirm |
| `/order/<number>` | Confirmation + status |
| `/account` | Profile, orders, addresses, wishlist, returns |
| `/login` `/register` | Supabase Auth, incl. guest checkout |
| `/pages/<slug>` | Policy pages (below) |

### Policy pages Razorpay checks

Razorpay's docs list **Terms & Conditions, Privacy Policy, Cancellation &
Refunds, Shipping Policy, Contact Us and Pricing details** as the pages to have
ready when you submit website details. Reporting in 2026 says these are no
longer demanded at sign-up, but your site still passes an automated check before
**live API keys** are issued — so they must exist and be linked in the footer.
They are seeded in `pages` and editable from the admin.

---

## 6. Admin pages

| Route | Purpose |
|---|---|
| `/admin` | Dashboard — revenue, orders today, low stock, recent activity |
| `/admin/products` | List, search, filter, bulk status |
| `/admin/products/new` `…/:id` | Details, images (multi-upload + reorder), **variant matrix**, pricing, stock, SEO |
| `/admin/categories` | CRUD, reorder, images — *where new product types are added* |
| `/admin/lookbook` | Looks list, reorder, publish |
| `/admin/lookbook/:id` | Model upload + **drag-to-place pins** + product assignment |
| `/admin/home` | Home section builder — reorder, toggle, edit copy/images |
| `/admin/orders` | List, filter by status, search |
| `/admin/orders/:id` | Items, customer, payment, **status timeline**, tracking, refund, invoice |
| `/admin/customers` | List, detail, order history |
| `/admin/inventory` | Stock levels, low-stock alerts, bulk adjust, movement log |
| `/admin/coupons` | CRUD, usage stats |
| `/admin/shipping` | Zones, rates, free-shipping threshold |
| `/admin/reviews` | Moderate |
| `/admin/pages` | Edit policy/content pages |
| `/admin/settings` | Store info, GSTIN, Razorpay keys/mode, email |

Access is `profiles.role in ('admin','staff')`, enforced by RLS — not by hiding
links in the UI.

---

## 7. Payment flow

```
Browser                    Edge Function              Razorpay
   │  POST /create-order          │                       │
   │  { cart_id, address }        │                       │
   ├─────────────────────────────►│                       │
   │              reads cart + prices FROM DB             │
   │              validates stock                         │
   │              creates `orders` row (pending)          │
   │                              ├──  orders.create  ───►│
   │                              │◄──  razorpay_order_id ┤
   │◄──  order_id, amount, key_id ┤                       │
   │                                                      │
   │  Razorpay Checkout opens ───────────────────────────►│
   │◄──  payment_id + signature ──────────────────────────┤
   │                              │                       │
   │  POST /verify-payment        │                       │
   ├─────────────────────────────►│                       │
   │              HMAC check; if valid:                   │
   │              payment_status = paid                   │
   │              decrement stock (inventory_movements)   │
   │              clear cart, send email                  │
   │◄──  order_number ────────────┤                       │
```

Plus `POST /razorpay-webhook` for `payment.authorized`, `payment.captured`,
`payment.failed`, `refund.created` and `refund.processed` — deduplicated
through `webhook_events.event_id`, so the order completes even if the customer
closes the tab mid-redirect.

`payment.authorized` is subscribed as well as `payment.captured` because they
are the same job seen at different moments. With the dashboard's automatic
capture switched off the gateway stops at *authorized*, no `payment.captured`
ever arrives, and the money is released back to the customer after about five
days. The webhook captures it instead, so the outcome does not depend on a
dashboard setting this code cannot see. **Add this event in the Razorpay
dashboard** — the function handles it, but Razorpay only sends what you
subscribe to.

**Rules enforced server-side:** amount always recomputed from the DB; stock
decremented only on *verified* payment; one order per `razorpay_order_id`;
and an order is marked paid only once Razorpay's own record of the payment
says `captured` for at least the amount owed — a valid signature proves the
callback is genuine, not that the money was taken.

---

## 8. Build order

1. **Foundation** — Supabase project, run `schema.sql`, storage buckets, JS client, auth
2. **Admin core** — login, products CRUD + variants, categories, image upload
3. **Admin lookbook** — model upload, pin placement, publish
4. **Storefront wiring** — carousel, shop, product, look pages read from Supabase
5. **Cart + checkout** — server-side totals, addresses, shipping
6. **Payments** — the three Edge Functions, test mode
7. **Orders admin** — status timeline, tracking, refunds, invoices
8. **The rest** — coupons, reviews, wishlist, search, policy pages, emails
9. **Hardening** — RLS audit, stock race conditions, error states, accessibility, SEO

Steps 1–4 are the backbone. Nothing after step 5 can be tested without your
Razorpay test keys.

---

## 9. What I need from you

| Needed | For | Blocking |
|---|---|---|
| Supabase project URL + anon key | Everything | **Yes, step 1** |
| Razorpay **test** key id + secret | Checkout | Step 6 |
| Model cut-outs (transparent, 9:16, 640w + 1080w) | Runway | Step 4 — placeholders until then |
| Product photos | Catalog | Step 2 — placeholders until then |
| Store details (legal name, GSTIN, address, support email/phone) | Invoices + policy pages | Step 8 |

Razorpay test keys work without KYC, so checkout can be built and tested
end-to-end before your account is activated.
