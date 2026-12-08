/* ------------------------------------------------------------------
   send-email — transactional mail for Purestance.

   Deployed with:
     supabase functions deploy send-email

   Secrets it needs (set in the dashboard, never in this repo):
     BREVO_API_KEY     from Brevo → SMTP & API → API Keys
     MAIL_FROM         e.g. orders@yourdomain.com
     MAIL_FROM_NAME    e.g. Purestance
     SUPABASE_URL                  (provided automatically)
     SUPABASE_SERVICE_ROLE_KEY     (provided automatically)

   SECURITY. An open email endpoint is a spam relay, and the sending
   domain gets blacklisted within hours. Every call must therefore be
   either:
     - from another Edge Function using the service role key, or
     - from a signed-in admin.
   A customer can never ask this to send mail to an arbitrary address.
------------------------------------------------------------------- */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.47.10';

const BREVO_ENDPOINT = 'https://api.brevo.com/v3/smtp/email';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' }
  });

const money = (n: number) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(Number(n) || 0);

const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

/* ================= templates ================= */

function shell(title: string, body: string, preheader = '') {
  return `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title></head>
<body style="margin:0;padding:0;background:#faf9f8;">
<span style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(preheader)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#faf9f8;padding:32px 16px">
 <tr><td align="center">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"
         style="max-width:560px;background:#fff;border:1px solid #e2e0dd;border-radius:10px">
   <tr><td style="padding:30px 32px 10px;text-align:center;
        font-family:Georgia,'Times New Roman',serif;font-size:21px;letter-spacing:.4em;
        text-transform:uppercase;color:#151413">Purestance</td></tr>
   <tr><td style="padding:10px 32px 34px;font-family:Helvetica,Arial,sans-serif;
        font-size:14px;line-height:1.65;color:#151413">${body}</td></tr>
  </table>
  <p style="max-width:560px;margin:18px auto 0;font-family:Helvetica,Arial,sans-serif;
     font-size:11px;line-height:1.6;color:#8a857f;text-align:center">
    You are receiving this because you placed an order or created an account with Purestance.
  </p>
 </td></tr>
</table></body></html>`;
}

function itemRows(items: any[] = []) {
  return items.map((i) => `
    <tr>
      <td style="padding:10px 0;border-bottom:1px solid #eeecea">
        ${esc(i.product_title)}${i.variant_title ? ` <span style="color:#66625c">· ${esc(i.variant_title)}</span>` : ''}
        <div style="color:#66625c;font-size:12px">Qty ${Number(i.quantity) || 1}</div>
      </td>
      <td style="padding:10px 0;border-bottom:1px solid #eeecea;text-align:right;white-space:nowrap">
        ${money(i.line_total ?? (i.unit_price * i.quantity))}
      </td>
    </tr>`).join('');
}

const TEMPLATES: Record<string, (d: any) => { subject: string; html: string }> = {
  /* One template, two truths. A cash-on-delivery order is confirmed
     without a rupee having changed hands, so the paid wording is a lie
     to exactly the customers who most need to be told what they owe
     and when. The branch is on the order's own payment_method, looked
     up below with the service key, so a caller cannot misreport it. */
  order_confirmation: (d) => ({
    subject: `Order ${d.order_number} confirmed`,
    html: shell('Order confirmed', `
      <p>Thank you${d.name ? `, ${esc(d.name)}` : ''}.</p>
      ${d.payment_method === 'cod'
        ? `<p>We have your order <strong>${esc(d.order_number)}</strong>, and it is going into
             the packing queue now. We will email you again the moment it ships.</p>
           <p style="margin:18px 0;padding:12px 14px;background:#faf9f8;border:1px solid #e2e0dd;
              border-radius:8px">
             <strong>Cash on delivery.</strong> Please keep
             <strong>${money(d.grand_total)}</strong> ready for the courier. Nothing has been
             charged to you yet.</p>`
        : `<p>We have your order <strong>${esc(d.order_number)}</strong> and payment has gone through.
             We will email you again the moment it ships.</p>`}
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:22px 0">
        ${itemRows(d.items)}
        <tr><td style="padding:12px 0 0;color:#66625c">Subtotal</td>
            <td style="padding:12px 0 0;text-align:right">${money(d.subtotal)}</td></tr>
        ${Number(d.discount_total) > 0 ? `<tr><td style="color:#66625c">Discount</td>
            <td style="text-align:right">−${money(d.discount_total)}</td></tr>` : ''}
        <tr><td style="color:#66625c">Shipping</td>
            <td style="text-align:right">${Number(d.shipping_total) ? money(d.shipping_total) : 'Complimentary'}</td></tr>
        <tr><td style="padding-top:10px;font-weight:bold">Total</td>
            <td style="padding-top:10px;text-align:right;font-weight:bold">${money(d.grand_total)}</td></tr>
      </table>
      ${d.shipping_address ? `<p style="color:#66625c;font-size:13px">
        <strong style="color:#151413">Delivering to</strong><br>
        ${esc(d.shipping_address.full_name)}<br>
        ${esc(d.shipping_address.line1)}${d.shipping_address.line2 ? `<br>${esc(d.shipping_address.line2)}` : ''}<br>
        ${esc(d.shipping_address.city)}, ${esc(d.shipping_address.state)} ${esc(d.shipping_address.postal_code || d.shipping_address.pincode)}
      </p>` : ''}`, `Order ${d.order_number} is confirmed`)
  }),

  order_shipped: (d) => ({
    subject: `Order ${d.order_number} is on its way`,
    html: shell('On its way', `
      <p>Good news${d.name ? `, ${esc(d.name)}` : ''} — order
         <strong>${esc(d.order_number)}</strong> has left us.</p>
      ${d.carrier ? `<p>Carrier: ${esc(d.carrier)}<br>
         ${d.tracking_number ? `Tracking: ${esc(d.tracking_number)}` : ''}</p>` : ''}
      ${d.tracking_url ? `<p><a href="${esc(d.tracking_url)}"
         style="display:inline-block;background:#151413;color:#fff;padding:13px 22px;
         border-radius:6px;text-decoration:none">Track your parcel</a></p>` : ''}`,
      `${d.order_number} has shipped`)
  }),

  order_cancelled: (d) => ({
    subject: `Order ${d.order_number} cancelled`,
    html: shell('Order cancelled', `
      <p>Order <strong>${esc(d.order_number)}</strong> has been cancelled${d.reason ? `: ${esc(d.reason)}` : '.'}</p>
      <p>Any payment taken is refunded to the original method and usually appears within
         5–7 working days.</p>`, `${d.order_number} cancelled`)
  }),

  order_delivered: (d) => ({
    subject: `Order ${d.order_number} delivered`,
    html: shell('Delivered', `
      <p>Order <strong>${esc(d.order_number)}</strong> has been delivered. We hope it fits beautifully.</p>
      <p style="color:#66625c">If anything is not right, you have 30 days to return it unworn with tags attached.</p>`,
      `${d.order_number} delivered`)
  })
};

/* ================= handler ================= */
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const BREVO_API_KEY = Deno.env.get('BREVO_API_KEY');
  const MAIL_FROM = Deno.env.get('MAIL_FROM');
  const MAIL_FROM_NAME = Deno.env.get('MAIL_FROM_NAME') || 'Purestance';
  const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const URL_ = Deno.env.get('SUPABASE_URL');

  if (!BREVO_API_KEY || !MAIL_FROM) {
    return json({ error: 'Email is not configured. Set BREVO_API_KEY and MAIL_FROM.' }, 500);
  }

  /* ---- authorise ---- */
  const auth = req.headers.get('Authorization') || '';
  const token = auth.replace(/^Bearer\s+/i, '');
  let allowed = false;

  if (token && SERVICE_KEY && token === SERVICE_KEY) {
    allowed = true;                                   // another Edge Function
  } else if (token && URL_) {
    const client = createClient(URL_, SERVICE_KEY!, {
      global: { headers: { Authorization: `Bearer ${token}` } }
    });
    const { data: { user } } = await client.auth.getUser(token);
    if (user) {
      const { data: profile } = await client
        .from('profiles').select('role').eq('id', user.id).maybeSingle();
      allowed = profile?.role === 'admin' || profile?.role === 'staff';
    }
  }

  if (!allowed) return json({ error: 'Not authorised to send mail.' }, 401);

  /* ---- payload ---- */
  let body: any;
  try { body = await req.json(); } catch { return json({ error: 'Invalid JSON body.' }, 400); }

  const { type, order_id } = body;
  let to = body.to;
  let data = body.data || {};
  if (!type) return json({ error: 'type is required.' }, 400);

  /* An order email names only the order. The row is looked up here,
     with the service key, so the caller never has to assemble — or be
     trusted with — the customer's address and totals. create-order
     calls exactly this way. */
  if (order_id && !to) {
    if (!URL_ || !SERVICE_KEY) return json({ error: 'Email is not configured.' }, 500);
    const admin = createClient(URL_, SERVICE_KEY);
    const { data: order, error: lookupErr } = await admin
      .from('orders')
      .select(`order_number, email, payment_method, subtotal, discount_total,
               shipping_total, tax_total, grand_total, currency, shipping_address,
               order_items ( product_title, variant_title, quantity, unit_price, line_total )`)
      .eq('id', order_id)
      .maybeSingle();

    if (lookupErr || !order) {
      console.error('send-email: order lookup failed', order_id, lookupErr);
      return json({ error: 'That order could not be found.' }, 404);
    }

    to = order.email;
    data = {
      ...order,
      name: (order.shipping_address as any)?.full_name || '',
      items: order.order_items || [],
      ...(body.data || {})      // an explicit field still wins
    };
  }

  if (!to) return json({ error: 'to (or order_id) is required.' }, 400);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(to))) {
    return json({ error: 'Recipient is not a valid email address.' }, 400);
  }

  const build = TEMPLATES[type];
  if (!build) {
    return json({ error: `Unknown template "${type}". Known: ${Object.keys(TEMPLATES).join(', ')}` }, 400);
  }

  const { subject, html } = build(data);

  /* ---- send ---- */
  const res = await fetch(BREVO_ENDPOINT, {
    method: 'POST',
    headers: {
      'api-key': BREVO_API_KEY,
      'Content-Type': 'application/json',
      accept: 'application/json'
    },
    body: JSON.stringify({
      sender: { email: MAIL_FROM, name: MAIL_FROM_NAME },
      to: [{ email: to, name: data.name || undefined }],
      subject,
      htmlContent: html
    })
  });

  if (!res.ok) {
    const detail = await res.text();
    console.error('Brevo rejected the message', res.status, detail);

    /* Relay what the provider actually said.

       It used to be logged here and nowhere else, so the admin pressing
       the button was told "the provider rejected it" and had to go
       reading function logs to find out which of half a dozen different
       problems it was. Brevo distinguishes them precisely -- "Key not
       found" is a wrong key, "API Key is not enabled" is a disabled
       one, an IP restriction says so, an unvalidated account says so --
       and all of that was being thrown away one line before it could
       be useful.

       This is a diagnostic string from the provider, not a credential,
       and it only goes to a caller that has already proved it is the
       service key or an admin. The key itself never appears in it. */
    let code = null;
    let message = null;
    try {
      const parsed = JSON.parse(detail);
      code = typeof parsed?.code === 'string' ? parsed.code : null;
      message = typeof parsed?.message === 'string' ? parsed.message : null;
    } catch { /* not JSON: the status alone will have to do */ }

    return json({
      error: 'The email provider rejected the message.',
      status: res.status,
      provider_code: code,
      provider_message: message
    }, 502);
  }

  const result = await res.json().catch(() => ({}));
  return json({ sent: true, messageId: result.messageId ?? null });
});
