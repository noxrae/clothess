/* ------------------------------------------------------------------
   Talking to Razorpay's API, for the two functions that must.

   A valid signature proves a callback really came from Razorpay. It
   does NOT prove the money was taken. Razorpay holds `authorized`
   (the bank agreed) and `captured` (we actually took it) as separate
   states, and only the second is money. A payment left authorized is
   released back to the customer after about five days.

   Marking an order paid on the signature alone therefore shipped
   goods against money that was never collected, whenever capture did
   not happen -- which is exactly what an "Automatic capture" setting
   switched off in the dashboard produces. The dashboard toggle is not
   something this code can see, so it stops being trusted: we ask what
   state the payment is actually in, and capture it ourselves if the
   gateway has not.
------------------------------------------------------------------- */

const API = 'https://api.razorpay.com/v1';

export type RzpPayment = {
  id: string;
  order_id: string | null;
  status: 'created' | 'authorized' | 'captured' | 'refunded' | 'failed';
  amount: number;        // paise
  currency: string;
  method?: string | null;
  error_description?: string | null;
};

function auth(keyId: string, keySecret: string) {
  return `Basic ${btoa(`${keyId}:${keySecret}`)}`;
}

/** The payment as Razorpay holds it. Throws if the API cannot be read. */
export async function fetchPayment(
  keyId: string, keySecret: string, paymentId: string
): Promise<RzpPayment> {
  const res = await fetch(`${API}/payments/${encodeURIComponent(paymentId)}`, {
    headers: { Authorization: auth(keyId, keySecret) }
  });
  if (!res.ok) {
    throw new Error(`Razorpay payment read failed: ${res.status} ${await res.text().catch(() => '')}`);
  }
  return await res.json() as RzpPayment;
}

/**
 * Take the money on an authorized payment.
 *
 * The amount is passed explicitly and is the ORDER's amount, never a
 * figure from the request: capturing is the moment the charge becomes
 * real, so it is priced from what the database says is owed.
 *
 * Capturing an already-captured payment answers 400 from Razorpay. The
 * caller checks the status first, so that is a race (the webhook and
 * the browser arriving together), not an error worth failing on -- it
 * re-reads and lets the status decide.
 */
export async function capturePayment(
  keyId: string, keySecret: string, paymentId: string,
  amountPaise: number, currency: string
): Promise<RzpPayment> {
  const res = await fetch(`${API}/payments/${encodeURIComponent(paymentId)}/capture`, {
    method: 'POST',
    headers: { Authorization: auth(keyId, keySecret), 'Content-Type': 'application/json' },
    body: JSON.stringify({ amount: amountPaise, currency })
  });
  if (!res.ok) {
    throw new Error(`Razorpay capture failed: ${res.status} ${await res.text().catch(() => '')}`);
  }
  return await res.json() as RzpPayment;
}

export type Settled =
  | { ok: true; payment: RzpPayment }
  | { ok: false; reason: 'failed' | 'mismatch' | 'uncapturable'; detail: string };

/**
 * Decide whether a payment may be treated as money in hand, capturing
 * it if the gateway left it authorized.
 *
 * @param expectedPaise what the DATABASE says the order costs.
 */
export async function settle(
  keyId: string, keySecret: string, paymentId: string,
  rzpOrderId: string, expectedPaise: number, currency: string
): Promise<Settled> {
  let pay = await fetchPayment(keyId, keySecret, paymentId);

  /* The payment must belong to the order we are about to mark paid.
     The signature already ties the two together; this says the same
     thing from Razorpay's own records rather than from the browser's
     copy of them. */
  if (pay.order_id && pay.order_id !== rzpOrderId) {
    return { ok: false, reason: 'mismatch',
      detail: `payment ${pay.id} belongs to order ${pay.order_id}, not ${rzpOrderId}` };
  }
  if (pay.currency && pay.currency !== currency) {
    return { ok: false, reason: 'mismatch',
      detail: `paid in ${pay.currency}, order is in ${currency}` };
  }

  if (pay.status === 'failed') {
    return { ok: false, reason: 'failed', detail: pay.error_description || 'payment failed' };
  }

  if (pay.status === 'authorized') {
    try {
      pay = await capturePayment(keyId, keySecret, pay.id, expectedPaise, currency);
    } catch (e) {
      /* Lost a race with the webhook, or Razorpay refused. Re-read: if
         something else captured it we are fine, otherwise report. */
      pay = await fetchPayment(keyId, keySecret, paymentId);
      if (pay.status !== 'captured') {
        return { ok: false, reason: 'uncapturable', detail: String(e) };
      }
    }
  }

  if (pay.status !== 'captured') {
    return { ok: false, reason: 'uncapturable', detail: `payment is ${pay.status}` };
  }

  /* Short capture. Razorpay allows capturing less than the authorised
     amount, and an order part-paid is not an order paid. */
  if (Number(pay.amount) < expectedPaise) {
    return { ok: false, reason: 'mismatch',
      detail: `captured ${pay.amount} paise against ${expectedPaise} owed` };
  }

  return { ok: true, payment: pay };
}
