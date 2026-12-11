/* ------------------------------------------------------------------
   verify-payment — step 2 of checkout.

   Deploy:  supabase functions deploy verify-payment
   Secrets: RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET

   THIS IS THE FUNCTION THAT STOPS THE STORE BEING ROBBED.

   Razorpay's browser widget hands back razorpay_order_id,
   razorpay_payment_id and razorpay_signature. The signature is
   HMAC_SHA256(order_id + "|" + payment_id, key_secret). Only someone
   holding key_secret can produce it.

   Without this check anyone can POST a fabricated "payment succeeded"
   callback and receive goods for free. It is not optional and it
   cannot be done in the browser, because the browser cannot be
   trusted with key_secret.
------------------------------------------------------------------- */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.47.10';
import { settle } from '../_shared/razorpay.ts';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};

const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

/** HMAC-SHA256, hex encoded. */
async function hmacHex(secret: string, message: string) {
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Length-independent comparison, so a timing side channel cannot leak the signature. */
function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const KEY_ID = Deno.env.get('RAZORPAY_KEY_ID');
  const KEY_SECRET = Deno.env.get('RAZORPAY_KEY_SECRET');
  const URL_ = Deno.env.get('SUPABASE_URL')!;
  const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  if (!KEY_ID || !KEY_SECRET) return json({ error: 'Payments are not configured yet.' }, 503);

  let body: any;
  try { body = await req.json(); } catch { return json({ error: 'Invalid JSON body.' }, 400); }

  const { order_id, razorpay_order_id, razorpay_payment_id, razorpay_signature } = body;

  if (!order_id || !razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
    return json({ error: 'Incomplete payment details.' }, 400);
  }

  /* ---- the signature check ---- */
  const expected = await hmacHex(KEY_SECRET, `${razorpay_order_id}|${razorpay_payment_id}`);
  if (!safeEqual(expected, String(razorpay_signature))) {
    console.error('SIGNATURE MISMATCH', { order_id, razorpay_order_id, razorpay_payment_id });
    const admin = createClient(URL_, SERVICE_KEY);
    await admin.rpc('fail_order', {
      p_order_id: order_id,
      p_reason: 'Payment signature did not verify'
    });
    return json({ error: 'That payment could not be verified.' }, 400);
  }

  const admin = createClient(URL_, SERVICE_KEY);

  /* ---- the signed payload must match the order we are about to mark paid ---- */
  const { data: payRow } = await admin
    .from('payments')
    .select('order_id')
    .eq('provider_order_id', razorpay_order_id)
    .maybeSingle();

  if (!payRow || payRow.order_id !== order_id) {
    console.error('Payment/order mismatch', { order_id, razorpay_order_id });
    return json({ error: 'That payment does not belong to this order.' }, 400);
  }

  /* ---- the money must actually have been taken ----

     A valid signature proves the callback is genuine. It says nothing
     about whether the payment was CAPTURED, and an authorised-only
     payment is released back to the customer after about five days.
     Confirming on the signature alone therefore shipped goods against
     money that was never collected whenever capture did not happen --
     which is what the dashboard's "Automatic capture" setting switched
     off produces, silently.

     So the gateway is asked. settle() reads the payment, checks it
     against what the DATABASE says is owed, captures it if Razorpay
     left it authorised, and refuses anything it cannot turn into money
     in hand. */
  const { data: ord } = await admin
    .from('orders').select('grand_total, currency').eq('id', order_id).maybeSingle();
  if (!ord) {
    console.error('Order vanished between creation and verification', order_id);
    return json({ error: 'That order could not be found.' }, 400);
  }
  const owedPaise = Math.round(Number(ord.grand_total) * 100);
  const currency = ord.currency || 'INR';

  let settled;
  try {
    settled = await settle(KEY_ID, KEY_SECRET, razorpay_payment_id,
                           razorpay_order_id, owedPaise, currency);
  } catch (e) {
    /* Razorpay could not be read. The signature was good, so the
       customer has very likely paid -- saying otherwise would make
       them pay twice. Leave the order pending and say we are still
       confirming: the payment.captured webhook finishes the job
       without the browser. */
    console.error('Could not reach Razorpay to confirm capture', e);
    return json({ error: 'Payment taken. We are still confirming your order.' }, 503);
  }

  if (!settled.ok) {
    console.error('Refusing to confirm an uncaptured payment', settled);
    if (settled.reason === 'failed') {
      await admin.rpc('fail_order', { p_order_id: order_id, p_reason: settled.detail });
      /* `not_paid` matters. The browser's default reading of any failure
         here is "paid, but not yet confirmed" -- which was sound only
         while the widget's success handler was taken to mean the money
         was taken. It does not, so the one case where the gateway says
         outright that it failed has to say so, or the shopper is told
         their payment went through when it did not. */
      return json({
        error: 'That payment did not go through. Nothing has been charged.',
        not_paid: true
      }, 400);
    }
    /* Authorised but not capturable, or the figures do not agree. The
       money may be held, so this must never read as "payment failed":
       it is a confirmation problem for a human to look at. */
    await admin.from('order_events').insert({
      order_id, status: 'pending',
      note: `Payment ${razorpay_payment_id} not confirmed: ${settled.detail}`
    });
    return json({ error: 'Payment taken. We are still confirming your order.' }, 503);
  }

  /* ---- confirm: mark paid, decrement stock, redeem coupon, all in one txn ---- */
  const { data, error } = await admin.rpc('confirm_order_payment', {
    p_order_id: order_id,
    p_provider_payment_id: razorpay_payment_id,
    p_provider_order_id: razorpay_order_id,
    p_method: settled.payment.method ?? null,
    p_raw: settled.payment as unknown as Record<string, unknown>
  });

  if (error) {
    console.error('confirm_order_payment failed', error);
    /* P0002 = something sold out between checkout and payment. The money
       is real, so this needs a refund, not a silent failure. */
    if (error.code === 'P0002') {
      return json({
        error: 'A piece sold out while your payment was going through. ' +
               'Your payment will be refunded in full within 5–7 working days.',
        refund_required: true
      }, 409);
    }
    return json({ error: 'Payment taken, but the order could not be completed. ' +
                         'Our team has been alerted.' }, 500);
  }

  const result = Array.isArray(data) ? data[0] : data;

  /* ---- receipt email, best effort: never fail a paid order over email ---- */
  /* Naming only the order is deliberate. Assembling the fields here
     meant this list and the template drifted apart silently — a field
     added to one is simply missing in the other, and the mail goes out
     looking half-finished. send-email reads the row itself, with the
     service key, so there is one description of an order email. */
  if (!result?.already) {
    try {
      const mail = await fetch(`${URL_}/functions/v1/send-email`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${SERVICE_KEY}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ type: 'order_confirmation', order_id })
      });
      /* A refusal is a perfectly successful fetch, so it lands here and
         not in the catch. Without this line a misconfigured mailer is
         silent on both sides and the only symptom is an empty Brevo log. */
      if (!mail.ok) {
        console.error('Confirmation email refused (order is still paid)',
          mail.status, await mail.text().catch(() => ''));
      }
    } catch (mailErr) {
      console.error('Confirmation email failed (order is still paid)', mailErr);
    }
  }

  return json({
    ok: true,
    already_confirmed: Boolean(result?.already),
    order_number: result?.order_number
  });
});
