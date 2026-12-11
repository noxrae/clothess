/* ------------------------------------------------------------------
   Data access layer.
   Every query in the app lives here, so the storefront and the admin
   never write Supabase calls inline and the shapes stay consistent.
------------------------------------------------------------------- */
import { sb } from './sb.js';

const unwrap = ({ data, error }) => { if (error) throw error; return data; };

/* ==================================================================
   CATEGORIES
   ================================================================== */
export const categories = {
  async list({ includeInactive = false } = {}) {
    let q = sb.from('categories').select('*').order('position');
    if (!includeInactive) q = q.eq('is_active', true);
    return unwrap(await q);
  },

  async get(id) {
    return unwrap(await sb.from('categories').select('*').eq('id', id).single());
  },

  async bySlug(slug) {
    return unwrap(await sb.from('categories').select('*').eq('slug', slug).maybeSingle());
  },

  async create(row) {
    return unwrap(await sb.from('categories').insert(row).select().single());
  },

  async update(id, patch) {
    return unwrap(await sb.from('categories').update(patch).eq('id', id).select().single());
  },

  async remove(id) {
    return unwrap(await sb.from('categories').delete().eq('id', id).select());
  },

  /** Persists a new display order from an array of ids. */
  async reorder(ids) {
    await Promise.all(ids.map((id, i) =>
      sb.from('categories').update({ position: i + 1 }).eq('id', id)
    ));
  }
};

/* ==================================================================
   PRODUCTS
   ================================================================== */
const PRODUCT_FULL = `
  *,
  category:categories(id, name, slug),
  images:product_images(id, url, alt, position, is_primary, width, height),
  options:product_options(
    id, name, position,
    values:product_option_values(id, value, hex, position)
  ),
  variants:product_variants(
    id, sku, barcode, price, compare_at_price, stock_quantity,
    low_stock_threshold, is_active, position,
    option_values:variant_option_values(option_value_id)
  )
`;

export const products = {
  async list({ status, categoryId, search, limit = 100, offset = 0 } = {}) {
    let q = sb.from('products')
      .select(`*, category:categories(name, slug),
               images:product_images(url, position, is_primary),
               variants:product_variants(id, stock_quantity, price)`)
      .order('position')
      .range(offset, offset + limit - 1);

    if (status) q = q.eq('status', status);
    if (categoryId) q = q.eq('category_id', categoryId);
    if (search) {
      /* Same precedent as orders.list: strip PostgREST filter syntax so the
         search box cannot alter the .or() expression it is embedded in. */
      const safe = String(search).replace(/[,()%*\\]/g, '').trim();
      /* A term made only of the characters we strip -- "%%%", "***" --
         leaves nothing to search for. Skipping the filter would apply
         no filter at all, which answered a search for "%%%" with the
         entire shop. Nothing matched it, so nothing is the answer. */
      if (!safe) return [];
      q = q.or(`title.ilike.%${safe}%,description.ilike.%${safe}%`);
    }

    return unwrap(await q);
  },

  async get(id) {
    return unwrap(await sb.from('products').select(PRODUCT_FULL).eq('id', id).single());
  },

  async bySlug(slug) {
    return unwrap(await sb.from('products').select(PRODUCT_FULL).eq('slug', slug).maybeSingle());
  },

  async create(row) {
    return unwrap(await sb.from('products').insert(row).select().single());
  },

  async update(id, patch) {
    return unwrap(await sb.from('products').update(patch).eq('id', id).select().single());
  },

  async remove(id) {
    return unwrap(await sb.from('products').delete().eq('id', id).select());
  },

  /* ---- images ---- */
  async addImage(productId, { url, alt = '', position = 0, isPrimary = false, width, height }) {
    return unwrap(await sb.from('product_images').insert({
      product_id: productId, url, alt, position,
      is_primary: isPrimary, width, height
    }).select().single());
  },

  async removeImage(imageId) {
    return unwrap(await sb.from('product_images').delete().eq('id', imageId).select());
  },

  async reorderImages(ids) {
    await Promise.all(ids.map((id, i) =>
      sb.from('product_images').update({ position: i, is_primary: i === 0 }).eq('id', id)
    ));
  },

  /* ---- options ---- */
  async addOption(productId, name, position = 0) {
    return unwrap(await sb.from('product_options')
      .insert({ product_id: productId, name, position }).select().single());
  },

  async updateOption(optionId, patch) {
    return unwrap(await sb.from('product_options')
      .update(patch).eq('id', optionId).select().single());
  },

  async removeOption(optionId) {
    return unwrap(await sb.from('product_options').delete().eq('id', optionId).select());
  },

  async addOptionValue(optionId, value, position = 0, hex = null) {
    return unwrap(await sb.from('product_option_values')
      .insert({ option_id: optionId, value, position, hex }).select().single());
  },

  async removeOptionValue(valueId) {
    return unwrap(await sb.from('product_option_values').delete().eq('id', valueId).select());
  },

  /* ---- variants ---- */
  async addVariant(productId, row, optionValueIds = []) {
    const variant = unwrap(await sb.from('product_variants')
      .insert({ product_id: productId, ...row }).select().single());

    if (optionValueIds.length) {
      unwrap(await sb.from('variant_option_values').insert(
        optionValueIds.map((id) => ({ variant_id: variant.id, option_value_id: id }))
      ).select());
    }
    return variant;
  },

  async updateVariant(id, patch) {
    return unwrap(await sb.from('product_variants').update(patch).eq('id', id).select().single());
  },

  async removeVariant(id) {
    return unwrap(await sb.from('product_variants').delete().eq('id', id).select());
  }
};

/* ==================================================================
   LOOKBOOK — the home-page runway
   ================================================================== */
export const looks = {
  async list({ publishedOnly = false } = {}) {
    let q = sb.from('looks')
      .select(`*, look_products(
                 id, position, pin_left, pin_top, tag_label,
                 product:products(
                   id, slug, title, base_price,
                   images:product_images(url, position, is_primary)
                 ))`)
      .order('position');
    if (publishedOnly) q = q.eq('is_published', true);

    const rows = unwrap(await q);
    rows.forEach((l) => l.look_products?.sort((a, b) => a.position - b.position));
    return rows;
  },

  async get(id) {
    const row = unwrap(await sb.from('looks')
      .select(`*, look_products(
                 id, position, pin_left, pin_top, tag_label, product_id,
                 product:products(
                   id, slug, title, base_price,
                   images:product_images(url, position, is_primary)
                 ))`)
      .eq('id', id).single());
    row.look_products?.sort((a, b) => a.position - b.position);
    return row;
  },

  async bySlug(slug) {
    const row = unwrap(await sb.from('looks')
      .select(`*, look_products(
                 id, position, pin_left, pin_top, tag_label,
                 product:products(
                   id, slug, title, base_price, short_description,
                   images:product_images(url, position, is_primary),
                   variants:product_variants(id, price, stock_quantity, is_active)
                 ))`)
      .eq('slug', slug).maybeSingle());
    row?.look_products?.sort((a, b) => a.position - b.position);
    return row;
  },

  async create(row) {
    return unwrap(await sb.from('looks').insert(row).select().single());
  },

  async update(id, patch) {
    return unwrap(await sb.from('looks').update(patch).eq('id', id).select().single());
  },

  async remove(id) {
    return unwrap(await sb.from('looks').delete().eq('id', id).select());
  },

  async reorder(ids) {
    await Promise.all(ids.map((id, i) =>
      sb.from('looks').update({ position: i + 1 }).eq('id', id)
    ));
  },

  /* ---- pinned products ---- */
  async addProduct(lookId, productId, { position = 0, pinLeft = 50, pinTop = 50, tagLabel = null } = {}) {
    return unwrap(await sb.from('look_products').insert({
      look_id: lookId, product_id: productId, position,
      pin_left: pinLeft, pin_top: pinTop, tag_label: tagLabel
    }).select().single());
  },

  /** Called when a pin is dragged. Values are % of the figure box. */
  async movePin(lookProductId, pinLeft, pinTop) {
    return unwrap(await sb.from('look_products')
      .update({ pin_left: pinLeft, pin_top: pinTop })
      .eq('id', lookProductId).select().single());
  },

  async updateProduct(lookProductId, patch) {
    return unwrap(await sb.from('look_products')
      .update(patch).eq('id', lookProductId).select().single());
  },

  async removeProduct(lookProductId) {
    return unwrap(await sb.from('look_products').delete().eq('id', lookProductId).select());
  },

  async reorderProducts(ids) {
    await Promise.all(ids.map((id, i) =>
      sb.from('look_products').update({ position: i + 1 }).eq('id', id)
    ));
  }
};

/* ==================================================================
   HOME SECTIONS
   ================================================================== */
export const homeSections = {
  async list({ activeOnly = false } = {}) {
    let q = sb.from('home_sections').select('*').order('position');
    if (activeOnly) q = q.eq('is_active', true);
    return unwrap(await q);
  },
  async update(id, patch) {
    return unwrap(await sb.from('home_sections').update(patch).eq('id', id).select().single());
  },
  async create(row) {
    return unwrap(await sb.from('home_sections').insert(row).select().single());
  },
  async remove(id) {
    return unwrap(await sb.from('home_sections').delete().eq('id', id).select());
  },
  async reorder(ids) {
    await Promise.all(ids.map((id, i) =>
      sb.from('home_sections').update({ position: i + 1 }).eq('id', id)
    ));
  }
};

/* ==================================================================
   ORDERS
   ================================================================== */

/* The statuses that mean "this order is waiting for somebody".

   Two things read it and they must never disagree: the New orders tab
   on the orders screen, and the count on the Orders link in the
   sidebar. If the badge counted a set the tab did not show, it would
   send the admin to a page that looks empty and leaves the number
   sitting there -- so there is one list, here, and both import it. */
/* Frozen, because it is now shared: a caller that sorted or pushed
   to it in place would quietly change what the other one counts. */
export const NEW_ORDER_STATUSES = Object.freeze(['pending', 'confirmed']);

export const orders = {
  /* `status` takes one value or a list. The admin's order tabs ask for a
     stage -- new, in progress, completed -- and each stage is several
     database statuses. */
  async list({ status, paymentStatus, search, limit = 50, offset = 0 } = {}) {
    let q = sb.from('orders')
      .select('*, order_items(id, product_title, quantity)',
              { count: 'exact' })
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);
    if (Array.isArray(status)) { if (status.length) q = q.in('status', status); }
    else if (status) q = q.eq('status', status);
    if (paymentStatus) q = q.eq('payment_status', paymentStatus);
    if (search) {
      /* Strip the characters PostgREST treats as syntax in an .or() filter,
         so a search box cannot alter the query it is embedded in. */
      const safe = String(search).replace(/[,()%*\\]/g, '').trim();
      /* As in products.list: a term that is entirely stripped must
         match nothing, not everything. */
      if (!safe) { const empty = []; empty.totalCount = 0; return empty; }
      q = q.or(`order_number.ilike.%${safe}%,email.ilike.%${safe}%`);
    }
    const { data, error, count } = await q;
    if (error) throw error;
    data.totalCount = count ?? data.length;
    return data;
  },

  /* How many orders sit in each stage, for the tab badges. One count
     query per stage, head-only, so no rows travel. */
  async stageCounts(stages) {
    const names = Object.keys(stages);
    const got = await Promise.all(names.map((k) =>
      sb.from('orders').select('id', { count: 'exact', head: true })
        .in('status', stages[k])));
    const out = {};
    names.forEach((k, i) => { out[k] = got[i].error ? null : (got[i].count || 0); });
    return out;
  },

  async get(id) {
    return unwrap(await sb.from('orders')
      .select(`*, order_items(*), order_events(*), shipments(*),
               payments(*), refunds(*)`)
      .eq('id', id).single());
  },

  async byNumber(orderNumber) {
    return unwrap(await sb.from('orders')
      .select('*, order_items(*), shipments(*)')
      .eq('order_number', orderNumber).maybeSingle());
  },

  /* One transaction in Postgres: the order row and its timeline entry
     move together, so an order can never change status without a record
     of who changed it and why. */
  async setStatus(id, status, note = null) {
    return unwrap(await sb.rpc('set_order_status', {
      p_order_id: id, p_status: status, p_note: note
    }));
  },

  /* Records the cash a courier handed over for a COD order. The RPC
     checks is_admin() inside the definer, so a customer calling it on
     their own order is refused by Postgres, not by this file. */
  async markCodCollected(id) {
    return unwrap(await sb.rpc('mark_cod_collected', { p_order_id: id }));
  },

  async addShipment(orderId, { carrier, trackingNumber, trackingUrl }) {
    return unwrap(await sb.from('shipments').insert({
      order_id: orderId, carrier,
      tracking_number: trackingNumber, tracking_url: trackingUrl,
      shipped_at: new Date().toISOString()
    }).select().single());
  },

  /** Dashboard counters. */
  async stats() {
    const [all, paid] = await Promise.all([
      sb.from('orders').select('id, status, grand_total, created_at, payment_status'),
      sb.from('orders').select('grand_total').eq('payment_status', 'paid')
    ]);
    if (all.error) throw all.error;
    const rows = all.data || [];
    const revenue = (paid.data || []).reduce((s, o) => s + Number(o.grand_total || 0), 0);
    const today = new Date().toDateString();
    return {
      total: rows.length,
      today: rows.filter((o) => new Date(o.created_at).toDateString() === today).length,
      pending: rows.filter((o) => o.status === 'pending').length,
      revenue
    };
  }
};

/* ==================================================================
   INVENTORY
   ================================================================== */
export const inventory = {
  /** Routed through the SQL function so stock and the audit trail agree. */
  async move(variantId, delta, reason, { referenceId = null, note = null } = {}) {
    return unwrap(await sb.rpc('apply_inventory_movement', {
      p_variant_id: variantId, p_delta: delta,
      p_reason: reason, p_reference_id: referenceId, p_note: note
    }));
  },

  /* Every variant with its SKU, size, stock and product, in one query.
     The inventory screen previously made one call per product. */
  async listVariants({ search, lowOnly = false } = {}) {
    let q = sb.from('variant_rows').select('*').order('product_title');
    if (search) q = q.ilike('product_title', `%${search}%`);
    const rows = unwrap(await q);
    return lowOnly
      ? rows.filter((v) => v.stock_quantity <= v.low_stock_threshold)
      : rows;
  },

  async lowStock() {
    const rows = unwrap(await sb.from('product_variants')
      .select('id, sku, stock_quantity, low_stock_threshold, product:products(id, title)')
      .eq('is_active', true)
      .order('stock_quantity'));
    return rows.filter((v) => v.stock_quantity <= v.low_stock_threshold);
  },

  async movements(variantId, limit = 50) {
    return unwrap(await sb.from('inventory_movements')
      .select('*').eq('variant_id', variantId)
      .order('created_at', { ascending: false }).limit(limit));
  }
};

/* ==================================================================
   COUPONS / PAGES / SETTINGS
   ================================================================== */
/* Whether to offer Cash on Delivery, and on what terms. `settings` is
   admin-only, so the storefront reads these four public facts through a
   function rather than the table. A failure here must never stop a
   customer checking out: it falls back to "no COD offered". */
/* Prices a bag line the browser's catalog cache can no longer describe.
   The cache holds a limited number of recently seen products, so a bag
   that has sat for a while can outlive it. Without this the checkout
   showed those lines at no price and quoted a total that was only the
   delivery charge. */
export const variants = {
  async byIds(ids) {
    const list = [...new Set((ids || []).filter(Boolean))];
    if (!list.length) return {};
    const rows = unwrap(await sb.from('product_variants')
      .select(`id, price,
               products(id, title, product_images(url, is_primary, position)),
               variant_option_values(product_option_values(value))`)
      .in('id', list));
    const out = {};
    (rows || []).forEach((r) => {
      const imgs = [...((r.products && r.products.product_images) || [])].sort(
        (a, b) => (b.is_primary ? 1 : 0) - (a.is_primary ? 1 : 0) ||
                  ((a.position ?? 0) - (b.position ?? 0)));
      const vov = (r.variant_option_values || [])[0];
      out[r.id] = {
        /* Carried so a running sale can be applied to this line too --
           the cache's copy knows its product, this one has to be told. */
        productId: (r.products && r.products.id) || '',
        price: Number(r.price) || 0,
        name: (r.products && r.products.title) || 'Piece from your bag',
        size: (vov && vov.product_option_values && vov.product_option_values.value) || '',
        image: (imgs[0] && imgs[0].url) || ''
      };
    });
    return out;
  }
};

/* ------------------------------------------------------------------
   The bag, kept against the account.

   schema.sql has carried `carts` and `cart_items` from the start, but
   nothing ever wrote to them -- the styling bag lived only in
   localStorage, which makes it a property of one browser on one phone.
   These rows are the copy that follows the shopper. RLS ties every row
   to auth.uid() through the owning cart, so one account can never read
   or write another's. Needs db/014_account_cart.sql for the one-cart-
   per-user index.
------------------------------------------------------------------- */
export const cart = {
  /* The caller's own cart row, created on first use. The unique index
     from 014 means a race between two tabs resolves to one row rather
     than two half-bags. */
  async mine(userId) {
    /* Not .maybeSingle(): accounts that pre-date the unique index in
       014 can already own more than one cart row, and asking for
       exactly one throws PGRST116 on them. Take the most recent and
       let 014 merge the rest. */
    const rows = unwrap(await sb.from('carts')
      .select('id').eq('user_id', userId)
      .order('updated_at', { ascending: false }).limit(1)) || [];
    if (rows.length) return rows[0].id;

    const { data, error } = await sb.from('carts')
      .insert({ user_id: userId }).select('id').single();
    if (!error) return data.id;
    if (error.code !== '23505') throw error;      /* not a duplicate: real failure */

    const again = unwrap(await sb.from('carts')
      .select('id').eq('user_id', userId)
      .order('updated_at', { ascending: false }).limit(1)) || [];
    if (!again.length) throw error;
    return again[0].id;
  },

  async list(userId) {
    const id = await this.mine(userId);
    const rows = unwrap(await sb.from('cart_items')
      .select('variant_id, quantity')
      .eq('cart_id', id)
      .order('added_at', { ascending: true })) || [];
    return rows.map((r) => ({ id: r.variant_id, quantity: r.quantity }));
  },

  /* Make the stored bag match `entries` exactly. */
  async save(userId, entries) {
    const id = await this.mine(userId);
    const keep = (entries || [])
      .filter((e) => e && e.id && e.quantity > 0)
      .map((e) => ({
        cart_id: id,
        variant_id: e.id,
        quantity: Math.max(1, Math.min(20, e.quantity | 0))
      }));

    if (keep.length) {
      const { error } = await sb.from('cart_items')
        .upsert(keep, { onConflict: 'cart_id,variant_id' });
      if (error) throw error;
    }

    /* Drop whatever is no longer in the bag. PostgREST needs the id
       list inline, so pass only ids we just wrote -- they are UUIDs
       from our own catalog, never free text. */
    let gone = sb.from('cart_items').delete().eq('cart_id', id);
    if (keep.length) {
      gone = gone.not('variant_id', 'in',
        '(' + keep.map((k) => k.variant_id).join(',') + ')');
    }
    const { error: delErr } = await gone;
    if (delErr) throw delErr;
  },

  async clear(userId) {
    const id = await this.mine(userId);
    const { error } = await sb.from('cart_items').delete().eq('cart_id', id);
    if (error) throw error;
  },

  /* The products behind a set of variant ids, in the shape the
     storefront's productToItem() expects. A bag restored on a device
     that has never seen these products has nothing cached locally, so
     the cart page would otherwise count the pieces and list none. */
  async productsForVariants(ids) {
    const list = [...new Set((ids || []).filter(Boolean))];
    if (!list.length) return [];
    const rows = unwrap(await sb.from('product_variants')
      .select('product_id').in('id', list)) || [];
    const pids = [...new Set(rows.map((r) => r.product_id).filter(Boolean))];
    if (!pids.length) return [];
    return unwrap(await sb.from('products').select(PRODUCT_FULL).in('id', pids)) || [];
  }
};

export const payments = {
  async codTerms() {
    try {
      const t = await sb.rpc('cod_terms');
      const v = t && t.data;
      if (!v) return { enabled: false, fee: 0, min: 0, max: 0 };
      return {
        enabled: !!v.enabled,
        fee: Number(v.fee) || 0,
        min: Number(v.min) || 0,
        max: Number(v.max) || 0
      };
    } catch {
      return { enabled: false, fee: 0, min: 0, max: 0 };
    }
  }
};

export const coupons = {
  async list() {
    return unwrap(await sb.from('coupons').select('*').order('created_at', { ascending: false }));
  },
  async create(row) { return unwrap(await sb.from('coupons').insert(row).select().single()); },
  async update(id, patch) {
    return unwrap(await sb.from('coupons').update(patch).eq('id', id).select().single());
  },
  async remove(id) { return unwrap(await sb.from('coupons').delete().eq('id', id).select()); },

  /** Never exposes the coupon table — the function returns only the discount. */
  async validate(code, subtotal) {
    const rows = unwrap(await sb.rpc('validate_coupon', { p_code: code, p_subtotal: subtotal }));
    return Array.isArray(rows) ? rows[0] : rows;
  }
};

export const pages = {
  async list() { return unwrap(await sb.from('pages').select('*').order('title')); },
  async bySlug(slug) {
    return unwrap(await sb.from('pages').select('*').eq('slug', slug).maybeSingle());
  },
  async update(id, patch) {
    return unwrap(await sb.from('pages').update(patch).eq('id', id).select().single());
  }
};

export const settings = {
  async all() {
    const rows = unwrap(await sb.from('settings').select('*'));
    return Object.fromEntries(rows.map((r) => [r.key, r.value]));
  },
  async get(key) {
    const row = unwrap(await sb.from('settings').select('value').eq('key', key).maybeSingle());
    return row?.value ?? null;
  },
  async set(key, value) {
    return unwrap(await sb.from('settings')
      .upsert({ key, value }, { onConflict: 'key' }).select().single());
  }
};

/* ==================================================================
   CAMPAIGNS — festival and special-sale pages

   A campaign references products that stay in the normal shop the
   whole time. Nothing here ever edits a product or its stock, so
   ending a campaign moves nothing. Needs db/015_campaigns.sql.

   RLS lets the public read a campaign only while it is running, so the
   storefront reads here are the same calls the admin makes; the
   database decides what comes back.
   ================================================================== */
const CAMPAIGN_COLS =
  'id, slug, title, headline, blurb, banner_url, accent_colour, ' +
  'discount_percent, starts_at, ends_at, state, theme, show_on_home, ' +
  'home_banner_url, outro_url, title_url, created_at, updated_at';

/* Both must hold, exactly as campaign_running() in the database says:
   the admin set it live AND the clock is inside the window. Repeated
   here only so the admin can show the state without a round trip --
   the database remains the authority, and the price is computed there. */
export function campaignRunning(c, now = Date.now()) {
  if (!c || c.state !== 'live') return false;
  const from = c.starts_at ? Date.parse(c.starts_at) : null;
  const to = c.ends_at ? Date.parse(c.ends_at) : null;
  if (from !== null && !(from <= now)) return false;
  if (to !== null && !(to > now)) return false;
  return true;
}

const NO_CAMPAIGNS = 'purestance-no-campaigns';
let discountsOnce = null;

export const campaigns = {
  async list() {
    return unwrap(await sb.from('campaigns').select(CAMPAIGN_COLS)
      .order('created_at', { ascending: false })) || [];
  },

  async get(id) {
    return unwrap(await sb.from('campaigns').select(CAMPAIGN_COLS)
      .eq('id', id).maybeSingle());
  },

  /* The storefront's read. Returns null for a campaign that is not
     running, because RLS simply does not serve one. */
  async bySlug(slug) {
    return unwrap(await sb.from('campaigns').select(CAMPAIGN_COLS)
      .eq('slug', slug).maybeSingle());
  },

  async create(row) {
    return unwrap(await sb.from('campaigns').insert(row).select(CAMPAIGN_COLS).single());
  },

  async update(id, patch) {
    return unwrap(await sb.from('campaigns').update(patch).eq('id', id)
      .select(CAMPAIGN_COLS).single());
  },

  async remove(id) {
    return unwrap(await sb.from('campaigns').delete().eq('id', id).select());
  },

  /* ---- the products a campaign gathers ---- */
  async productsOf(campaignId) {
    const rows = unwrap(await sb.from('campaign_products')
      .select(`position, product:products(
                 id, slug, title, base_price, compare_at_price, status,
                 category:categories(name, slug),
                 images:product_images(url, position, is_primary),
                 variants:product_variants(id, stock_quantity, price))`)
      .eq('campaign_id', campaignId)
      .order('position', { ascending: true })) || [];
    return rows.map((r) => r.product).filter(Boolean);
  },

  async setProducts(campaignId, productIds) {
    const ids = [...new Set((productIds || []).filter(Boolean))];
    if (ids.length) {
      const { error } = await sb.from('campaign_products').upsert(
        ids.map((id, i) => ({ campaign_id: campaignId, product_id: id, position: i })),
        { onConflict: 'campaign_id,product_id' });
      if (error) throw error;
    }
    let gone = sb.from('campaign_products').delete().eq('campaign_id', campaignId);
    if (ids.length) gone = gone.not('product_id', 'in', '(' + ids.join(',') + ')');
    const { error } = await gone;
    if (error) throw error;
  },

  /* Which products are on sale right now, by how much, and under whose
     name. One read, used by the shop grid and the product page to show
     a struck-through price and the sale's own mark. An empty answer
     means no sale is running, which is also what a failed read looks
     like -- the shop then simply shows its normal prices, which is the
     safe way round.

     The sale's mark is derived from this same read and from nothing
     else, which is what makes it take itself off: when the campaign
     stops being served, there is no row to carry a badge, and the next
     page view has none. Nothing has to remember to remove it. */
  async liveDiscounts() {
    /* Several places want this on the same page load -- the shop grid,
       the bag, checkout. Share the one request rather than making the
       same read three times; deliberately per page load, so a sale that
       ends is not quoted from a cache on the next view. */
    /* Until db/015 has been applied the table is not there at all, and
       asking for it on every page view is a 404 in the console of a
       live shop. Note the one refusal for the rest of the tab's life
       and stop asking; a fresh tab tries again, so it heals itself the
       moment the migration is run. */
    try {
      if (sessionStorage.getItem(NO_CAMPAIGNS) === '1') return { pct: {}, badge: {} };
    } catch (e) { /* private mode: just ask again */ }

    const all = await this._live();
    return all.pct;
  },

  /* The sale's mark for each product: its name, where its page is, and
     the colours it wears. Same read as liveDiscounts(), so asking for
     both costs one request. */
  async liveBadges() {
    const all = await this._live();
    return all.badge;
  },

  async _live() {
    if (!discountsOnce) {
      discountsOnce = this._readDiscounts().catch((err) => {
        discountsOnce = null;   /* an ordinary failure must not be cached */
        if (err && (err.code === 'PGRST205' || err.code === '42P01')) {
          try { sessionStorage.setItem(NO_CAMPAIGNS, '1'); } catch (e) { /* private mode */ }
        }
        throw err;
      });
    }
    return discountsOnce;
  },

  /* ---- chapters: how a sale is presented, never what is in it ----
     A sale with no chapters is the ordinary case and must cost nothing
     to read, so this is only ever called by the campaign page itself
     and by the editor. */
  async chaptersOf(campaignId) {
    return unwrap(await sb.from('campaign_chapters')
      .select('id, position, title, tagline, image_url')
      .eq('campaign_id', campaignId)
      .order('position', { ascending: true })) || [];
  },

  async saveChapters(campaignId, rows) {
    const keep = (rows || []).filter((r) => r.title && r.title.trim());

    /* Anything the admin removed goes first, so a product filed under
       it is unfiled (the foreign key is ON DELETE SET NULL) rather
       than dropped out of the sale. */
    const ids = keep.map((r) => r.id).filter(Boolean);
    let gone = sb.from('campaign_chapters').delete().eq('campaign_id', campaignId);
    if (ids.length) gone = gone.not('id', 'in', '(' + ids.join(',') + ')');
    const { error: delErr } = await gone;
    if (delErr) throw delErr;

    if (!keep.length) return [];
    const payload = keep.map((r, i) => ({
      ...(r.id ? { id: r.id } : {}),
      campaign_id: campaignId,
      position: i,
      title: r.title.trim(),
      tagline: r.tagline || null,
      image_url: r.image_url || null
    }));
    return unwrap(await sb.from('campaign_chapters').upsert(payload)
      .select('id, position, title, tagline, image_url')) || [];
  },

  /* Which chapter each product is filed under. Returned as a map so
     the page can group without a second read. */
  async productChapters(campaignId) {
    const rows = unwrap(await sb.from('campaign_products')
      .select('product_id, chapter_id').eq('campaign_id', campaignId)) || [];
    const out = {};
    rows.forEach((r) => { out[r.product_id] = r.chapter_id || ''; });
    return out;
  },

  async fileProducts(campaignId, byProduct) {
    const rows = Object.keys(byProduct || {}).map((pid) => ({
      campaign_id: campaignId, product_id: pid,
      chapter_id: byProduct[pid] || null
    }));
    if (!rows.length) return;
    const { error } = await sb.from('campaign_products')
      .upsert(rows, { onConflict: 'campaign_id,product_id' });
    if (error) throw error;
  },

  /* ---- the home band ----
     One row or none. The home page asks this and nothing else; it does
     not need to know what a campaign is, and when the answer is empty
     it draws nothing rather than drawing an empty thing. */
  async homeBand() {
    const { data, error } = await sb.rpc('home_campaign_band');
    if (error) throw error;
    return (data && data[0]) || null;
  },

  async _readDiscounts() {
    const rows = unwrap(await sb.from('campaign_products')
      .select('product_id, campaign:campaigns(slug, title, theme, accent_colour, ' +
              'discount_percent, state, starts_at, ends_at)')) || [];
    const pct = {};
    const badge = {};
    rows.forEach((r) => {
      const c = r.campaign;
      if (!campaignRunning(c)) return;
      const off = Number(c.discount_percent) || 0;
      /* A piece in two running sales is quoted the better of the two,
         and wears that one's name -- the two must not disagree. */
      if (badge[r.product_id] && off <= (pct[r.product_id] || 0)) return;
      pct[r.product_id] = off;
      badge[r.product_id] = {
        slug: c.slug, title: c.title,
        theme: c.theme || 'minimal',
        accent: c.accent_colour || '',
        percent: off
      };
    });
    return { pct, badge };
  }
};

/* ==================================================================
   ANALYTICS (admin)

   Everything the analytics page shows is derived in the browser from
   two reads: the orders in the window, and the line items belonging to
   them. No new tables, no scheduled jobs, nothing to maintain.

   Revenue counts paid orders only, and never counts a cancelled or
   refunded one -- a dashboard that flatters the shop is worse than no
   dashboard. `truncated` is surfaced so a window too large for one
   PostgREST page is reported as approximate rather than presented as
   exact.
   ================================================================== */
const PAGE = 1000;

export const analytics = {
  /* Orders created between two ISO instants, newest last. */
  async range(fromIso, toIso) {
    const cols = 'id, order_number, status, payment_status, payment_method, ' +
                 'grand_total, subtotal, discount_total, shipping_total, ' +
                 'email, user_id, created_at';
    const res = await sb.from('orders').select(cols)
      .gte('created_at', fromIso).lt('created_at', toIso)
      .order('created_at', { ascending: true }).limit(PAGE);
    if (res.error) throw res.error;
    const rows = res.data || [];
    return { rows, truncated: rows.length >= PAGE };
  },

  /* The line items for a set of orders, for the best-seller table.
     Chunked: a long `in` list becomes a URL too long to send. */
  async itemsFor(orderIds) {
    const ids = [...new Set((orderIds || []).filter(Boolean))];
    if (!ids.length) return [];
    const out = [];
    for (let i = 0; i < ids.length; i += 60) {
      const res = await sb.from('order_items')
        .select('order_id, product_title, variant_title, quantity, line_total')
        .in('order_id', ids.slice(i, i + 60));
      if (res.error) throw res.error;
      out.push(...(res.data || []));
    }
    return out;
  },

  /* How many sizes are at or below their own low-stock level, and how
     many are at zero. Head-only counts cannot express "column vs
     column", so this reads the two small columns and counts here. */
  async stockHealth() {
    const res = await sb.from('product_variants')
      .select('id, stock_quantity, low_stock_threshold, is_active')
      .eq('is_active', true).limit(PAGE);
    if (res.error) throw res.error;
    const rows = res.data || [];
    return {
      total: rows.length,
      out: rows.filter((v) => (v.stock_quantity || 0) <= 0).length,
      low: rows.filter((v) => (v.stock_quantity || 0) > 0 &&
        (v.stock_quantity || 0) <= (v.low_stock_threshold ?? 3)).length,
      truncated: rows.length >= PAGE
    };
  }
};

/* ==================================================================
   CUSTOMERS / REVIEWS
   ================================================================== */
export const customers = {
  async list({ limit = 100 } = {}) {
    return unwrap(await sb.from('profiles')
      .select('*').order('created_at', { ascending: false }).limit(limit));
  },
  async get(id) {
    return unwrap(await sb.from('profiles')
      .select('*, addresses(*)').eq('id', id).single());
  }
};

export const reviews = {
  async list({ status } = {}) {
    let q = sb.from('reviews')
      .select('*, product:products(title, slug)')
      .order('created_at', { ascending: false });
    if (status) q = q.eq('status', status);
    return unwrap(await q);
  },
  async setStatus(id, status) {
    return unwrap(await sb.from('reviews').update({ status }).eq('id', id).select().single());
  },
  async forProduct(productId) {
    return unwrap(await sb.from('reviews')
      .select('*').eq('product_id', productId).eq('status', 'approved')
      .order('created_at', { ascending: false }));
  },

  /* Storefront read. The author embed is best-effort: profiles are RLS-private,
     so for other people's reviews it comes back null and the UI falls back to
     a generic name rather than leaking anything. */
  async approvedForProduct(productId) {
    return unwrap(await sb.from('reviews')
      .select('id, rating, title, body, created_at, author:profiles(full_name)')
      .eq('product_id', productId).eq('status', 'approved')
      .order('created_at', { ascending: false }));
  },

  /* status is sent explicitly because the RLS policy requires 'pending'
     (and a trigger forces it); never ask for anything else. */
  async submit({ productId, userId, rating, title, body }) {
    return unwrap(await sb.from('reviews').insert({
      product_id: productId, user_id: userId, rating,
      title: title || null, body: body || null, status: 'pending'
    }));
  }
};

/* ==================================================================
   SHIPPING (admin) — zones and their rates
   Rates cascade-delete with their zone in the database.
   ================================================================== */
export const shipping = {
  async zones() {
    return unwrap(await sb.from('shipping_zones')
      .select('*, rates:shipping_rates(*)').order('name'));
  },
  async createZone(row) {
    return unwrap(await sb.from('shipping_zones').insert(row).select().single());
  },
  async updateZone(id, patch) {
    return unwrap(await sb.from('shipping_zones').update(patch).eq('id', id).select().single());
  },
  async removeZone(id) {
    return unwrap(await sb.from('shipping_zones').delete().eq('id', id).select());
  },
  async createRate(row) {
    return unwrap(await sb.from('shipping_rates').insert(row).select().single());
  },
  async updateRate(id, patch) {
    return unwrap(await sb.from('shipping_rates').update(patch).eq('id', id).select().single());
  },
  async removeRate(id) {
    return unwrap(await sb.from('shipping_rates').delete().eq('id', id).select());
  }
};

/* ==================================================================
   NEWSLETTER (admin read) — signups are written by the storefront
   ================================================================== */
export const newsletter = {
  async list() {
    return unwrap(await sb.from('newsletter_subscribers')
      .select('id, email, is_active, created_at').order('created_at', { ascending: false }));
  }
};

/* ==================================================================
   DASHBOARD (admin) — period figures and the work queue
   ================================================================== */
export const dashboard = {
  /* Pulls only this month's orders (enough for both "today" and "month"),
     the count + newest of orders still to be shipped, and the newest orders.
     PostgREST caps a response (default 1000 rows); `truncated` flags that so
     the UI never presents a silently short total as exact. */
  async overview(monthStartIso) {
    const cols = 'id, order_number, email, status, payment_status, grand_total, created_at, placed_at';

    /* The retry that used to live here now sits in the client's fetch
       (see assets/js/sb.js), so every read on every page gets it, not
       just this one. */
    const [month, awaiting, recent] = await Promise.all([
      sb.from('orders').select('id, payment_status, grand_total, created_at')
        .gte('created_at', monthStartIso).limit(1000),
      sb.from('orders').select(cols, { count: 'exact' })
        .in('status', ['pending', 'confirmed', 'packed'])
        .neq('payment_status', 'failed')
        .order('created_at', { ascending: true }).limit(6),
      sb.from('orders').select(cols).order('created_at', { ascending: false }).limit(8)
    ]);
    for (const r of [month, awaiting, recent]) if (r.error) throw r.error;
    return {
      monthRows: month.data || [],
      truncated: (month.data || []).length >= 1000,
      awaiting: awaiting.data || [],
      awaitingCount: awaiting.count ?? (awaiting.data || []).length,
      recent: recent.data || []
    };
  }
};

/* ==================================================================
   CUSTOMER ACCOUNT — addresses, wishlist, newsletter, own orders
   RLS scopes every read and write here to the signed-in user, so none
   of these filter by user_id on reads; user_id is only supplied on
   insert, where the policy's WITH CHECK requires it to match auth.uid().
   ================================================================== */

/* The table column is `pincode`, but checkout snapshots addresses into
   orders.shipping_address as `postal_code`. The UI speaks the checkout
   shape, so translate at this boundary and nowhere else. */
const addressFromRow = (r) => {
  const { pincode, ...rest } = r;
  return { ...rest, postal_code: pincode };
};
const addressToRow = (a) => {
  const row = {
    full_name: a.full_name, phone: a.phone, line1: a.line1,
    line2: a.line2 || null, city: a.city, state: a.state,
    pincode: a.postal_code, country: a.country || 'India'
  };
  if (a.is_default !== undefined) row.is_default = a.is_default;
  return row;
};

export const addresses = {
  async list() {
    const rows = unwrap(await sb.from('addresses').select('*')
      .order('is_default', { ascending: false })
      .order('created_at', { ascending: true }));
    return rows.map(addressFromRow);
  },

  async create(userId, address) {
    return addressFromRow(unwrap(await sb.from('addresses')
      .insert({ ...addressToRow(address), user_id: userId, type: 'shipping' })
      .select().single()));
  },

  async update(id, address) {
    return addressFromRow(unwrap(await sb.from('addresses')
      .update(addressToRow(address)).eq('id', id).select().single()));
  },

  async remove(id) {
    return unwrap(await sb.from('addresses').delete().eq('id', id).select());
  },

  /* Two statements, not one transaction (no RPC exists and the schema is
     fixed). Clearing first means a failure part-way leaves "no default",
     never "two defaults". */
  async setDefault(id) {
    unwrap(await sb.from('addresses').update({ is_default: false })
      .neq('id', id).eq('is_default', true).select());
    return unwrap(await sb.from('addresses').update({ is_default: true })
      .eq('id', id).select().single());
  }
};

/* Products the customer can no longer see (unpublished) come back with
   product = null because the products RLS hides them; callers handle that. */
export const wishlist = {
  async list() {
    return unwrap(await sb.from('wishlist_items')
      .select(`id, product_id, created_at,
               product:products(
                 id, slug, title, base_price, compare_at_price, status,
                 category:categories(name, slug),
                 images:product_images(url, position, is_primary),
                 variants:product_variants(id, stock_quantity, price)
               )`)
      .order('created_at', { ascending: false }));
  },

  async has(productId) {
    const row = unwrap(await sb.from('wishlist_items')
      .select('id').eq('product_id', productId).maybeSingle());
    return Boolean(row);
  },

  /* unique(user_id, product_id): a second save is a no-op, not an error. */
  async add(userId, productId) {
    const { error } = await sb.from('wishlist_items')
      .insert({ user_id: userId, product_id: productId });
    if (error && error.code !== '23505') throw error;
  },

  async remove(productId) {
    return unwrap(await sb.from('wishlist_items')
      .delete().eq('product_id', productId).select());
  }
};

/* Named apart from the admin-side `newsletter` (read) export above. */
export const newsletterSignup = {
  /* Plain insert with no .select(): the table has an insert policy for
     anyone but no read policy, so asking for the row back would fail.
     Returns 'subscribed' or 'exists' (unique email, SQLSTATE 23505). */
  async subscribe(email) {
    const { error } = await sb.from('newsletter_subscribers')
      .insert({ email: String(email).trim().toLowerCase(), is_active: true });
    if (!error) return 'subscribed';
    if (error.code === '23505') return 'exists';
    throw error;
  }
};

/* Customer-side order reads. Kept apart from `orders.get`, which also
   embeds admin-only tables. A missing row (not yours, or no such id)
   resolves to null — callers must not distinguish the two. */
export const myOrders = {
  async list() {
    return unwrap(await sb.from('orders')
      .select('id, order_number, status, grand_total, created_at, order_items(id)')
      .order('created_at', { ascending: false }));
  },
  async get(id) {
    const order = unwrap(await sb.from('orders')
      .select('*, order_items(*), shipments(carrier, tracking_number, tracking_url, shipped_at, delivered_at)')
      .eq('id', id).maybeSingle());
    if (!order) return null;
    /* The timeline comes from a function, not a table read: order_events
       also holds staff-only notes. See db/006_customer_visibility.sql.
       A failure here must not cost the customer the whole order page. */
    try {
      order.timeline = unwrap(await sb.rpc('get_order_timeline', { p_order_id: id })) || [];
    } catch (e) {
      order.timeline = [];
    }
    return order;
  }
};

/* ==================================================================
   RETURNS, EXCHANGES AND REFUNDS

   A customer never writes to return_requests directly. Every customer
   call below is an RPC that proves ownership with the order number and
   the email the order was placed with, the same pair the tracking page
   uses. Every admin call checks is_admin() inside the function, so
   these helpers are convenience, not permission.
   ================================================================== */
export const returns = {
  /** Public facts: may a return be asked for at all, and for how long. */
  async policy() {
    try {
      const { data } = await sb.rpc('returns_policy');
      if (!data) return { enabled: false, window_days: 0, exchange_enabled: false, pickup_note: '' };
      return {
        enabled: !!data.enabled,
        window_days: Number(data.window_days) || 0,
        exchange_enabled: !!data.exchange_enabled,
        pickup_note: String(data.pickup_note || '')
      };
    } catch {
      return { enabled: false, window_days: 0, exchange_enabled: false, pickup_note: '' };
    }
  },

  /** What is still returnable on one order. Null if the pair is wrong. */
  async lookup(orderNumber, email) {
    return unwrap(await sb.rpc('returnable_order', {
      p_order_number: orderNumber, p_email: email
    }));
  },

  /** items: [{ order_item_id, quantity, exchange_variant_id }] */
  async request(orderNumber, email, { kind, reason, comment, items }) {
    return unwrap(await sb.rpc('request_return', {
      p_order_number: orderNumber,
      p_email: email,
      p_kind: kind,
      p_reason: reason,
      p_comment: comment || null,
      p_items: items
    }));
  },

  /** "Where has my return got to?" — no account needed. */
  async status(rrNumber, email) {
    return unwrap(await sb.rpc('my_return', {
      p_rr_number: rrNumber, p_email: email
    }));
  },

  /* ---------------- admin ---------------- */
  async list({ status, limit = 100 } = {}) {
    let q = sb.from('return_requests')
      .select('*, return_items(*), order:orders(order_number, grand_total, currency, payment_method, payment_status)')
      .order('created_at', { ascending: false })
      .limit(limit);
    if (status) q = q.eq('status', status);
    return unwrap(await q);
  },

  async get(id) {
    return unwrap(await sb.from('return_requests')
      .select('*, return_items(*), order:orders(*)')
      .eq('id', id).single());
  },

  async pendingCount() {
    const { count, error } = await sb.from('return_requests')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'requested');
    if (error) throw error;
    return count ?? 0;
  },

  async decide(id, approve, note = null) {
    return unwrap(await sb.rpc('decide_return', {
      p_request_id: id, p_approve: !!approve, p_note: note
    }));
  },

  /** restock: [{ return_item_id, quantity }] or null for "all of it". */
  async receive(id, restock = null, note = null) {
    return unwrap(await sb.rpc('receive_return', {
      p_request_id: id, p_restock: restock, p_note: note
    }));
  },

  async complete(id, { amount = null, method = null, reference = null, note = null } = {}) {
    return unwrap(await sb.rpc('complete_return', {
      p_request_id: id,
      p_amount: amount,
      p_method: method,
      p_reference: reference,
      p_note: note
    }));
  }
};

/* Recording a refund does not move money — it writes down that money
   was moved, and corrects the order's payment status. The payout
   itself happens in Razorpay, or by UPI for a COD order. */
export const refunds = {
  async record(orderId, { amount, reason = null, method = null, reference = null }) {
    return unwrap(await sb.rpc('record_refund', {
      p_order_id: orderId,
      p_amount: amount,
      p_reason: reason,
      p_method: method,
      p_reference: reference,
      p_request_id: null
    }));
  },

  async forOrder(orderId) {
    return unwrap(await sb.from('refunds')
      .select('*').eq('order_id', orderId)
      .order('created_at', { ascending: false }));
  }
};

/* Size charts. The product's own chart wins; the shop-wide default
   covers everything the admin has not filled in yet. */
export const sizeCharts = {
  async fallback() {
    try {
      const { data } = await sb.rpc('default_size_chart');
      return data || null;
    } catch { return null; }
  },
  async setDefault(chart) {
    return unwrap(await sb.from('settings')
      .upsert({ key: 'size_chart_default', value: chart }, { onConflict: 'key' })
      .select().single());
  },
  async setForProduct(productId, chart) {
    return unwrap(await sb.from('products')
      .update({ size_chart: chart }).eq('id', productId).select('id').single());
  }
};
