/* Every state a Razorpay payment can be in when the browser comes back,
   and what the shop is allowed to conclude from it.

   Run:  deno test supabase/functions/_shared/razorpay.test.ts --allow-net
   (no network is used -- fetch is replaced -- but the import graph asks.)
*/
import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { settle } from './razorpay.ts';

const ORDER = 'order_TEST123';
const PAY = 'pay_TEST123';
const OWED = 109900;          /* ₹1,099.00 in paise */

type Step = { status: string; amount?: number; currency?: string; order_id?: string | null;
              error_description?: string; captureFails?: boolean };

/** Replaces fetch with a scripted Razorpay. Returns a call log. */
function stub(steps: Step[]) {
  const calls: string[] = [];
  let i = 0;
  globalThis.fetch = ((url: string | URL, init?: RequestInit) => {
    const u = String(url);
    const isCapture = u.endsWith('/capture');
    calls.push(isCapture ? 'capture' : 'read');
    const step = steps[Math.min(i, steps.length - 1)];
    if (isCapture) {
      if (step.captureFails) {
        i++;
        return Promise.resolve(new Response('{"error":"refused"}', { status: 400 }));
      }
      i++;
      const after = steps[Math.min(i, steps.length - 1)];
      return Promise.resolve(new Response(JSON.stringify(body(after)), { status: 200 }));
    }
    return Promise.resolve(new Response(JSON.stringify(body(step)), { status: 200 }));
  }) as typeof fetch;
  return calls;
}

function body(s: Step) {
  return {
    id: PAY,
    order_id: s.order_id === undefined ? ORDER : s.order_id,
    status: s.status,
    amount: s.amount ?? OWED,
    currency: s.currency ?? 'INR',
    method: 'upi',
    error_description: s.error_description ?? null
  };
}

const run = () => settle('rzp_test_x', 'secret', PAY, ORDER, OWED, 'INR');

Deno.test('captured for the full amount is money in hand', async () => {
  stub([{ status: 'captured' }]);
  const r = await run();
  assertEquals(r.ok, true);
});

Deno.test('captured for more than owed is still fine', async () => {
  stub([{ status: 'captured', amount: OWED + 100 }]);
  assertEquals((await run()).ok, true);
});

Deno.test('a short capture is NOT a paid order', async () => {
  stub([{ status: 'captured', amount: OWED - 1 }]);
  const r = await run();
  assertEquals(r.ok, false);
  assertEquals(r.ok === false && r.reason, 'mismatch');
});

Deno.test('authorized is captured, then accepted', async () => {
  const calls = stub([{ status: 'authorized' }, { status: 'captured' }]);
  const r = await run();
  assertEquals(r.ok, true);
  assertEquals(calls, ['read', 'capture']);   /* it really did take the money */
});

Deno.test('authorized that cannot be captured is refused', async () => {
  stub([{ status: 'authorized', captureFails: true }, { status: 'authorized' }]);
  const r = await run();
  assertEquals(r.ok, false);
  assertEquals(r.ok === false && r.reason, 'uncapturable');
});

Deno.test('losing the capture race to the webhook is not an error', async () => {
  /* Capture refused because something else already captured it. */
  stub([{ status: 'authorized', captureFails: true }, { status: 'captured' }]);
  assertEquals((await run()).ok, true);
});

Deno.test('a failed payment is reported as failed, not as pending', async () => {
  stub([{ status: 'failed', error_description: 'declined by bank' }]);
  const r = await run();
  assertEquals(r.ok, false);
  assertEquals(r.ok === false && r.reason, 'failed');
});

Deno.test('a payment still in `created` is not money', async () => {
  stub([{ status: 'created' }]);
  const r = await run();
  assertEquals(r.ok, false);
  assertEquals(r.ok === false && r.reason, 'uncapturable');
});

Deno.test('a refunded payment does not confirm an order', async () => {
  stub([{ status: 'refunded' }]);
  assertEquals((await run()).ok, false);
});

Deno.test('a payment belonging to another order is refused', async () => {
  stub([{ status: 'captured', order_id: 'order_SOMEONE_ELSE' }]);
  const r = await run();
  assertEquals(r.ok, false);
  assertEquals(r.ok === false && r.reason, 'mismatch');
});

Deno.test('a payment in the wrong currency is refused', async () => {
  stub([{ status: 'captured', currency: 'USD' }]);
  const r = await run();
  assertEquals(r.ok, false);
  assertEquals(r.ok === false && r.reason, 'mismatch');
});

Deno.test('capture is asked for the amount the DATABASE says is owed', async () => {
  let asked: unknown = null;
  globalThis.fetch = ((url: string | URL, init?: RequestInit) => {
    if (String(url).endsWith('/capture')) {
      asked = JSON.parse(String(init?.body));
      return Promise.resolve(new Response(JSON.stringify(body({ status: 'captured' })), { status: 200 }));
    }
    return Promise.resolve(new Response(JSON.stringify(body({ status: 'authorized' })), { status: 200 }));
  }) as typeof fetch;
  await settle('k', 's', PAY, ORDER, OWED, 'INR');
  assertEquals(asked, { amount: OWED, currency: 'INR' });
});
