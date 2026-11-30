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
      if (safe) q = q.or(`title.ilike.%${safe}%,description.ilike.%${safe}%`);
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
export const orders = {
  async list({ status, paymentStatus, search, limit = 50, offset = 0 } = {}) {
    let q = sb.from('orders')
      .select('*, order_items(id, product_title, quantity)',
              { count: 'exact' })
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);
    if (status) q = q.eq('status', status);
    if (paymentStatus) q = q.eq('payment_status', paymentStatus);
    if (search) {
      /* Strip the characters PostgREST treats as syntax in an .or() filter,
         so a search box cannot alter the query it is embedded in. */
      const safe = String(search).replace(/[,()%*\\]/g, '').trim();
      if (safe) q = q.or(`order_number.ilike.%${safe}%,email.ilike.%${safe}%`);
    }
    const { data, error, count } = await q;
    if (error) throw error;
    data.totalCount = count ?? data.length;
    return data;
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
