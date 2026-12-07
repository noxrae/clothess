/* order-emails — every path that places an order sends exactly one receipt.

   The Edge Functions are Deno and talk to live Supabase, so they cannot
   be driven from the Playwright suite. What CAN be pinned, with nothing
   but node and the files themselves, is the shape of the thing: that
   each of the three paths which can confirm an order sends the mail,
   that each guards on `already` so two paths racing produce one email
   and not two, and that each notices a refusal.

   That shape is what went wrong before. The webhook — the one path that
   exists precisely for the customer whose browser never came back —
   confirmed the order and sent nothing at all, and a cash-on-delivery
   customer was told their payment had gone through.

   Run:  node tests/order-emails.cjs
*/
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', 'supabase', 'functions');
const read = (fn) => fs.readFileSync(path.join(ROOT, fn, 'index.ts'), 'utf8');

let bad = 0;
const ok = (m) => console.log('  ok   ' + m);
const no = (m) => { bad++; console.log('  FAIL ' + m); };
const is = (cond, m) => (cond ? ok(m) : no(m));

/* Comments describe the fix; they must not satisfy a check about it. */
const code = (s) =>
  s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^\s*\/\/.*$/gm, ' ');

/* The block of a function that runs after a successful confirm. Taking
   the whole file would let a mail call in some unrelated branch stand in
   for the one that matters. */
function section(src, from, to) {
  const a = src.indexOf(from);
  if (a < 0) return '';
  const b = to ? src.indexOf(to, a) : -1;
  return src.slice(a, b < 0 ? src.length : b);
}

console.log('\nsend-email — the order email knows how the order is paid');
{
  const src = read('send-email');
  const c = code(src);

  is(/\.select\(`[^`]*payment_method/.test(c),
    'the order lookup reads payment_method off the row itself');

  const tpl = section(c, 'order_confirmation:', 'order_shipped:');
  is(/payment_method\s*===\s*'cod'/.test(tpl),
    'order_confirmation branches on it');

  /* The exact failure: the paid wording reaching a COD customer. It is
     allowed to exist, but only on the far side of that branch. */
  const paidAt = tpl.indexOf('payment has gone through');
  const branchAt = tpl.search(/payment_method\s*===\s*'cod'/);
  is(paidAt > 0 && branchAt > 0 && paidAt > branchAt,
    'and the paid wording sits inside the branch, not above it');

  is(/cash on delivery/i.test(tpl) && /grand_total/.test(tpl),
    'the COD arm names the sum to have ready for the courier');
}

/* Each path: where its mail call lives, and what the idempotency flag
   is called there. All three call the same template with nothing but an
   order id, so the mail can never drift from the row. */
const PATHS = [
  { fn: 'create-order',     after: "method === 'cod'", flag: /!row\?\.already/,
    what: 'cash on delivery, confirmed without a gateway' },
  { fn: 'verify-payment',   after: 'confirm_order_payment', flag: /!result\?\.already/,
    what: 'the browser coming back from Razorpay' },
  { fn: 'razorpay-webhook', after: "case 'payment.captured'", flag: /!done\?\.already/,
    what: 'the webhook, when the browser never came back' }
];

for (const p of PATHS) {
  console.log('\n' + p.fn + ' — ' + p.what);
  const c = code(read(p.fn));
  const blk = section(c, p.after, null);

  /* Anchored on the mail call, not the surrounding function. A check
     against the whole block is answered by any line that merely reads
     alike -- `already: !!row?.already` in the reply this function
     returns, say, which says nothing about whether the mail was sent
     once. A guard is only a guard if it stands BEFORE the fetch. */
  const at = blk.indexOf('functions/v1/send-email');
  const sends = at >= 0;
  const guard = sends ? blk.slice(Math.max(0, at - 600), at) : '';
  const call  = sends ? blk.slice(at, at + 1200) : '';

  is(sends, 'sends the confirmation');
  is(/type:\s*'order_confirmation'/.test(call) &&
     /order_id/.test(call) && !/to:/.test(call) && !/data:/.test(call),
    'names only the order, letting send-email read the row');
  is(p.flag.test(guard),
    'sends it only when this call is the one that confirmed the order');
  is(/if\s*\(!mail\.ok\)/.test(call),
    'logs a refusal, which is a successful fetch and misses the catch');
  is(/catch\s*\([\w]*\)\s*{\s*console\.error/.test(call),
    'and never lets a mail fault reach the order');
}

/* A throw out of the webhook's handler returns 500, which asks Razorpay
   to replay an event whose stock is already committed. */
console.log('\nrazorpay-webhook — a mail fault must not trigger a replay');
{
  const c = code(read('razorpay-webhook'));
  const blk = section(c, "case 'payment.captured'", "case 'payment.failed'");
  const t = blk.indexOf('try');
  const f = blk.indexOf('send-email');
  is(t > 0 && f > t, 'the mail call is wrapped in its own try, inside the case');
  is(!/throw/.test(blk), 'and nothing in the case rethrows');
}

console.log('\n' + (bad ? bad + ' FAIL' : 'all good') + '\n');
process.exit(bad ? 1 : 0);
