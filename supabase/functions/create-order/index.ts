/* ------------------------------------------------------------------
   create-order — step 1 of checkout.

   Deploy:  supabase functions deploy create-order
   Secrets: RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET
            — needed only for ONLINE orders. Cash on delivery works
              with this function deployed and no gateway at all.

   The browser sends only WHICH variant and HOW MANY. Every price,
   discount and shipping charge is recomputed in Postgres by
   create_pending_order(). Nothing the client posts can change what
   is charged — a checkout that trusts the client can be bought from
   for ₹1.

   Stock is checked here but NOT reserved. Reserving before payment
   would let anyone empty the shop by opening checkout repeatedly;
   it is decremented in confirm_order_payment() once money has
   actually moved.
------------------------------------------------------------------- */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.47.10';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};

const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const KEY_ID = Deno.env.get('RAZORPAY_KEY_ID');
  const KEY_SECRET = Deno.env.get('RAZORPAY_KEY_SECRET');
  const URL_ = Deno.env.get('SUPABASE_URL')!;
  const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

  let body: any;
  try { body = await req.json(); } catch { return json({ error: 'Invalid JSON body.' }, 400); }

  const { items, email, phone, shipping_address, billing_address, coupon_code, customer_note } = body;

  /* Cash on delivery needs no gateway, so the Razorpay keys are only
     required for an online order. This is what lets the shop take real
     orders before Razorpay is live. */
  const method = String(body.payment_method || 'online').toLowerCase();
  if (method !== 'online' && method !== 'cod') {
    return json({ error: 'Unknown payment method.' }, 400);
  }
  if (method === 'online' && (!KEY_ID || !KEY_SECRET)) {
    return json({ error: 'Payments are not configured yet.' }, 503);
  }

  if (!Array.isArray(items) || items.length === 0) {
    return json({ error: 'Your bag is empty.' }, 400);
  }
  if (items.length > 50) {
    return json({ error: 'Too many items in one order.' }, 400);
  }

  /* Normalise so only two fields per line ever reach the database. */
  const clean = items.map((i: any) => ({
    variant_id: String(i.variant_id || ''),
    quantity: Math.max(1, Math.min(20, parseInt(i.quantity, 10) || 1))
  }));
  if (clean.some((i) => !/^[0-9a-f-]{36}$/i.test(i.variant_id))) {
    return json({ error: 'That bag contains an unrecognised item.' }, 400);
  }

  const admin = createClient(URL_, SERVICE_KEY);

  /* Checkout requires an account.

     The sign-in box on checkout.html is only the polite half of this
     rule — this function is reachable over the open internet, so the
     rule has to be enforced where it cannot be skipped. Without it,
     anyone could post straight here and create orders that belong to
     nobody, with no way to tell a real customer from a script.

     The token is verified by Supabase, not merely parsed: a forged or
     expired one yields no user and is refused. */
  let userId: string | null = null;
  const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (token && token !== SERVICE_KEY) {
    const { data } = await admin.auth.getUser(token);
    userId = data.user?.id ?? null;
  }
  if (!userId) {
    return json({ error: 'Please sign in to place your order.' }, 401);
  }

  /* ---- 1. build the order, priced server-side ---- */
  const { data: created, error: createErr } = await admin.rpc('create_pending_order', {
    p_items: clean,
    p_email: email,
    p_phone: phone ?? null,
    p_shipping_address: shipping_address,
    p_billing_address: billing_address ?? null,
    p_coupon_code: coupon_code ?? null,
    p_user_id: userId,
    p_customer_note: customer_note ?? null,
    p_payment_method: method
  });

  if (createErr) {
    /* P0001 is our own "tell the shopper" class; anything else is ours to own. */
    const friendly = createErr.code === 'P0001';
    console.error('create_pending_order failed', createErr);
    return json({ error: friendly ? createErr.message : 'Could not start checkout.' },
                 friendly ? 400 : 500);
  }

  const order = Array.isArray(created) ? created[0] : created;
  if (!order?.order_id) return json({ error: 'Could not start checkout.' }, 500);

  /* ---- 2a. cash on delivery: no gateway, confirm it now ---- */
  if (method === 'cod') {
    const { data: done, error: codErr } = await admin.rpc('confirm_cod_order', {
      p_order_id: order.order_id
    });

    if (codErr) {
      /* P0002 is "sold out while the order was being placed". Nothing has
         been taken from the customer, so the order is simply released. */
      console.error('confirm_cod_order failed', codErr);
      await admin.rpc('fail_order', {
        p_order_id: order.order_id,
        p_reason: 'Could not confirm the cash on delivery order'
      });
      const friendly = codErr.code === 'P0001' || codErr.code === 'P0002';
      return json({ error: friendly ? codErr.message : 'Could not place your order.' },
                   friendly ? 409 : 500);
    }

    const row = Array.isArray(done) ? done[0] : done;

    /* Best effort: a confirmation email must never fail the order.

       Only when THIS call is the one that placed it. confirm_cod_order
       is idempotent and reports `already` when it is not; a retried
       request — a double-tapped Place order, a client retry on a slow
       reply — would otherwise send the customer the same confirmation
       a second time for an order they placed once. */
    if (!row?.already) {
      try {
        const mail = await fetch(`${URL_}/functions/v1/send-email`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ type: 'order_confirmation', order_id: order.order_id })
        });
        /* A refusal is a perfectly successful fetch, so it lands here and
           not in the catch. Without this line a misconfigured mailer is
           silent on both sides and the only symptom is an empty Brevo log. */
        if (!mail.ok) {
          console.error('COD confirmation email refused',
            mail.status, await mail.text().catch(() => ''));
        }
      } catch (e) {
        console.error('COD confirmation email failed', e);
      }
    }

    return json({
      order_id: order.order_id,
      order_number: order.order_number,
      payment_method: 'cod',
      amount_due: Number(order.grand_total),
      currency: order.currency || 'INR',
      placed: true,
      already: !!row?.already
    });
  }

  /* ---- 2b. online: create the matching Razorpay order ---- */
  const amountPaise = Math.round(Number(order.grand_total) * 100);

  const rzpRes = await fetch('https://api.razorpay.com/v1/orders', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${btoa(`${KEY_ID}:${KEY_SECRET}`)}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      amount: amountPaise,
      currency: order.currency || 'INR',
      receipt: order.order_number,
      notes: { order_id: order.order_id, order_number: order.order_number }
    })
  });

  if (!rzpRes.ok) {
    const detail = await rzpRes.text();
    console.error('Razorpay order creation failed', rzpRes.status, detail);
    await admin.rpc('fail_order', {
      p_order_id: order.order_id,
      p_reason: 'Could not reach the payment gateway'
    });
    return json({ error: 'The payment gateway is not responding. Nothing has been charged.' }, 502);
  }

  const rzp = await rzpRes.json();

  await admin.from('payments').insert({
    order_id: order.order_id,
    provider: 'razorpay',
    provider_order_id: rzp.id,
    amount: order.grand_total,
    currency: order.currency || 'INR',
    status: 'created'
  });

  /* key_id is public — it is required by the browser checkout widget.
     key_secret never leaves this function. */
  return json({
    order_id: order.order_id,
    order_number: order.order_number,
    razorpay_order_id: rzp.id,
    amount: amountPaise,
    currency: order.currency || 'INR',
    key_id: KEY_ID
  });
});
