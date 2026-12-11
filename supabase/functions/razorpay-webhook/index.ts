/* ------------------------------------------------------------------
   razorpay-webhook — the safety net.

   Deploy:  supabase functions deploy razorpay-webhook --no-verify-jwt
   Secret:  RAZORPAY_WEBHOOK_SECRET

   --no-verify-jwt matters: Razorpay is not a logged-in user and sends
   no Supabase JWT. Authenticity is proved by the X-Razorpay-Signature
   header instead, which is HMAC_SHA256(raw_body, webhook_secret).

   WHY THIS EXISTS. The browser callback that calls verify-payment can
   be lost — the customer closes the tab, the train enters a tunnel,
   the phone dies. The money is taken but the order never completes.
   Razorpay retries this webhook for hours, so the order still lands.

   Every event is recorded in webhook_events with a unique id, so a
   retry of something already processed is a no-op. Combined with
   confirm_order_payment() being idempotent, an order can be confirmed
   twice with no double stock decrement.
------------------------------------------------------------------- */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.47.10';
import { settle } from '../_shared/razorpay.ts';

async function hmacHex(secret: string, message: string) {
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });

  const SECRET = Deno.env.get('RAZORPAY_WEBHOOK_SECRET');
  const KEY_ID = Deno.env.get('RAZORPAY_KEY_ID');
  const KEY_SECRET = Deno.env.get('RAZORPAY_KEY_SECRET');
  const URL_ = Deno.env.get('SUPABASE_URL')!;
  const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  if (!SECRET) return new Response('Webhook not configured', { status: 503 });

  /* The signature covers the RAW body — parse only after verifying,
     because re-serialising JSON would change the bytes and break it. */
  const raw = await req.text();
  const signature = req.headers.get('x-razorpay-signature') || '';

  const expected = await hmacHex(SECRET, raw);
  if (!safeEqual(expected, signature)) {
    console.error('Webhook signature mismatch — ignoring');
    return new Response('Invalid signature', { status: 401 });
  }

  let event: any;
  try { event = JSON.parse(raw); } catch { return new Response('Bad JSON', { status: 400 }); }

  const admin = createClient(URL_, SERVICE_KEY);

  /* Razorpay does not send a stable event id on every event type, so
     fall back to the payment id plus the event name. */
  const payload = event.payload?.payment?.entity
               || event.payload?.refund?.entity
               || {};
  const eventId = event.id || `${payload.id || 'unknown'}:${event.event}`;

  const { error: dupErr } = await admin.from('webhook_events').insert({
    provider: 'razorpay',
    event_id: eventId,
    event_type: event.event,
    payload: event
  });

  /* 23505 = we have seen this one already. Acknowledge so Razorpay stops retrying. */
  if (dupErr) {
    if (dupErr.code === '23505') return new Response('Already processed', { status: 200 });
    console.error('Could not record webhook event', dupErr);
    return new Response('Storage error', { status: 500 });
  }

  try {
    switch (event.event) {
      /* `authorized` is here as well as `captured` because they are the
         same job seen at different moments. If the dashboard's automatic
         capture is off -- or the shopper closed the tab before the
         browser could confirm -- the gateway stops at authorized and no
         payment.captured ever arrives. The money is then released back
         after about five days and the order sits pending forever.
         settle() takes the money in that case, so the outcome does not
         depend on a dashboard toggle nobody can see from here. */
      case 'payment.authorized':
      case 'payment.captured': {
        const rzpOrderId = payload.order_id;
        if (!rzpOrderId) break;

        const { data: pay } = await admin
          .from('payments').select('order_id')
          .eq('provider_order_id', rzpOrderId).maybeSingle();
        if (!pay?.order_id) {
          console.error('Webhook for an unknown order', rzpOrderId);
          break;
        }

        if (!KEY_ID || !KEY_SECRET) {
          console.error('Razorpay API keys missing; cannot confirm capture');
          return new Response('Not configured', { status: 503 });
        }

        /* Priced from the database, never from the event. */
        const { data: ord } = await admin
          .from('orders').select('grand_total, currency')
          .eq('id', pay.order_id).maybeSingle();
        if (!ord) { console.error('Webhook for a missing order', pay.order_id); break; }
        const owedPaise = Math.round(Number(ord.grand_total) * 100);
        const currency = ord.currency || 'INR';

        let settled;
        try {
          settled = await settle(KEY_ID, KEY_SECRET, payload.id,
                                 rzpOrderId, owedPaise, currency);
        } catch (e) {
          /* Razorpay unreadable. A 500 asks for the retry this deserves --
             but the event row is already written, and the duplicate guard
             would swallow the retry, so take it back out first. */
          console.error('Could not reach Razorpay from the webhook', e);
          await admin.from('webhook_events').delete()
            .eq('provider', 'razorpay').eq('event_id', eventId);
          return new Response('Upstream unavailable', { status: 500 });
        }

        if (!settled.ok) {
          console.error('Webhook refused to confirm', settled);
          if (settled.reason === 'failed') {
            await admin.rpc('fail_order', {
              p_order_id: pay.order_id, p_reason: settled.detail
            });
          } else {
            await admin.from('order_events').insert({
              order_id: pay.order_id, status: 'pending',
              note: `Payment ${payload.id} not confirmed: ${settled.detail}`
            });
          }
          break;
        }

        const { data: confirmed, error } = await admin.rpc('confirm_order_payment', {
          p_order_id: pay.order_id,
          p_provider_payment_id: settled.payment.id,
          p_provider_order_id: rzpOrderId,
          p_method: settled.payment.method ?? null,
          p_raw: settled.payment as unknown as Record<string, unknown>
        });
        /* P0002 = sold out in the gap. Leave it pending and alert; a human
           must refund. Swallowing it would hide a real customer problem. */
        if (error) {
          console.error('confirm_order_payment from webhook failed', error);
          break;
        }

        /* The receipt, for the customer this net was cast for.
           verify-payment sends it when the browser comes back; when it
           never does, this is the only path left, and without this the
           customer who closed the tab is charged, has an order, and
           hears nothing at all.

           `already` decides who sends. The RPC takes a row lock and
           returns it true to everyone but the one call that actually
           moved the order to paid, so the browser and this webhook
           racing each other still produce exactly one email. */
        const done = Array.isArray(confirmed) ? confirmed[0] : confirmed;
        if (!done?.already) {
          try {
            const mail = await fetch(`${URL_}/functions/v1/send-email`, {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${SERVICE_KEY}`,
                'Content-Type': 'application/json'
              },
              body: JSON.stringify({ type: 'order_confirmation', order_id: pay.order_id })
            });
            /* A refusal is a perfectly successful fetch, so it lands here
               and not in the catch. */
            if (!mail.ok) {
              console.error('Webhook confirmation email refused',
                mail.status, await mail.text().catch(() => ''));
            }
          } catch (mailErr) {
            /* Never rethrow: a 500 here asks Razorpay to retry an event
               whose order is already confirmed and whose stock is already
               committed. The mail is worth a log, not a replay. */
            console.error('Webhook confirmation email failed', mailErr);
          }
        }
        break;
      }

      case 'payment.failed': {
        const rzpOrderId = payload.order_id;
        if (!rzpOrderId) break;
        const { data: pay } = await admin
          .from('payments').select('order_id')
          .eq('provider_order_id', rzpOrderId).maybeSingle();
        if (pay?.order_id) {
          await admin.rpc('fail_order', {
            p_order_id: pay.order_id,
            p_reason: payload.error_description || 'Payment failed at the gateway'
          });
        }
        break;
      }

      case 'refund.processed':
      case 'refund.created': {
        const paymentId = payload.payment_id;
        if (!paymentId) break;
        const { data: pay } = await admin
          .from('payments').select('id, order_id')
          .eq('provider_payment_id', paymentId).maybeSingle();
        if (pay?.order_id) {
          await admin.from('refunds').insert({
            order_id: pay.order_id,
            payment_id: pay.id,
            provider_refund_id: payload.id,
            amount: (payload.amount || 0) / 100,
            status: 'processed'
          });
          await admin.from('orders')
            .update({ payment_status: 'refunded' })
            .eq('id', pay.order_id);
          await admin.from('order_events').insert({
            order_id: pay.order_id, status: 'refunded',
            note: `Refund ${payload.id} processed`
          });
        }
        break;
      }

      default:
        /* Recorded above; nothing else to do. */
        break;
    }

    await admin.from('webhook_events')
      .update({ processed_at: new Date().toISOString() })
      .eq('provider', 'razorpay').eq('event_id', eventId);

    return new Response('ok', { status: 200 });
  } catch (err) {
    console.error('Webhook handler threw', err);
    /* 500 asks Razorpay to retry, which is what we want for a transient fault. */
    return new Response('Handler error', { status: 500 });
  }
});
