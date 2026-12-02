# Google sign-in and email — setup and costs

Written for: you, doing the dashboard steps I cannot do from here.

---

## What it costs

| Thing | Cost |
|---|---|
| Google sign-in (Google Cloud OAuth) | **₹0** — Google does not charge for sign-in |
| Supabase Auth, up to 50,000 monthly users | **₹0** on the free plan |
| Brevo transactional email, 300/day (~9,000/month) | **₹0**, free forever |
| **Total added running cost** | **₹0** |

Costs that exist regardless, and are not from this work:

| Thing | Cost | When |
|---|---|---|
| **Domain name** | ~₹800–1,200/year | Needed before launch — see deliverability below |
| **Razorpay fees** | ~2% + GST per transaction | Only when you actually sell |
| **Supabase Pro** | ~$25/month | Before real orders — free projects pause after a week idle and have no backups |

---

## The catch nobody mentions: Supabase only sends 2 emails an hour

Supabase's built-in email sender is capped at **2 emails per hour**, and that
cap is the same on the free plan and on Pro — upgrading does not change it. It
exists for development only.

That means sign-in links, password resets and confirmations will silently fail
the moment you have more than a couple of users. Connecting your own SMTP raises
it to 30/hour and upwards.

**So custom SMTP is not optional.** It is the difference between email working
and email appearing to work.

---

## 1. Brevo — the email provider (10 minutes, free)

I chose Brevo over Resend because the daily allowance matters more than the
monthly one for a shop. Resend gives 3,000/month but caps at **100/day**; Brevo
gives **300/day**. One busy day — order confirmations, shipping notices, sign-in
links — eats 100 quickly. SendGrid retired its permanent free plan, so it is out.

1. Sign up at **brevo.com** (free, no card).
2. **Settings → Senders, Domains & Dedicated IPs → Domains → Add a domain.**
   Add your domain and create the DNS records it gives you (SPF, DKIM, DMARC).
3. **SMTP & API → API Keys → Generate a new API key.** Copy it.
4. **SMTP & API → SMTP tab.** Note the server, port 587, login and the SMTP key.

### Why you need a domain

Brevo and Gmail will not let you send as `you@gmail.com`. Mail from an
unverified domain lands in spam, and order confirmations that go to spam become
support tickets and chargebacks. Buy the domain before launch — it is the one
unavoidable rupee cost in the whole stack.

---

## 2. Point Supabase at Brevo

**Supabase → Project Settings → Authentication → SMTP Settings → Enable custom SMTP**

| Field | Value |
|---|---|
| Host | `smtp-relay.brevo.com` |
| Port | `587` |
| Username | your Brevo SMTP login |
| Password | your Brevo **SMTP key** (not the API key) |
| Sender email | `no-reply@yourdomain.com` |
| Sender name | `Purestance` |

Then **Authentication → Rate Limits** and raise "Emails per hour" from 30 to
something sensible, e.g. 100.

This covers sign-in links, password resets and confirmations. Order emails go
through the Edge Function instead, using the **API** key.

---

## 3. Google sign-in (15 minutes, free)

### In Google Cloud Console

1. **console.cloud.google.com** → create a project, call it `purestance`.
2. **APIs & Services → OAuth consent screen**
   - User type: **External**, then **Publish app** (otherwise only test users can sign in)
   - App name: `Purestance`, support email, developer email
   - Scopes: the defaults — `email`, `profile`, `openid`. Nothing more.
3. **APIs & Services → Credentials → Create credentials → OAuth client ID**
   - Type: **Web application**
   - **Authorised JavaScript origins** — add every origin you use:
     ```
     http://127.0.0.1:8173
     https://your-live-domain.com
     ```
   - **Authorised redirect URI** — exactly this, from your Supabase project:
     ```
     https://muubkbvefrcyromiyrud.supabase.co/auth/v1/callback
     ```
4. Copy the **Client ID** and **Client secret**.

### In Supabase

**Authentication → Providers → Google** → enable, paste the Client ID and
Client secret, save.

**Authentication → URL Configuration:**
- Site URL: your live domain (or `http://127.0.0.1:8173` while building)
- Redirect URLs — add both:
  ```
  http://127.0.0.1:8173/auth-callback.html
  https://your-live-domain.com/auth-callback.html
  ```

A redirect URL that is not on this list is rejected, and that is the single most
common reason Google sign-in fails with "requested path is invalid".

---

## 4. Security: Google sign-in does not grant admin

This is deliberate and worth understanding.

Signing in with Google creates a profile with role `customer`, exactly like any
other signup. The `handle_new_user` trigger sets that, and migration 003 added a
trigger that **refuses role changes from anyone who is not already an admin**.

So if you want to use your Google account for the admin panel, sign in with it
once to create the account, then promote it by hand:

```sql
update profiles set role = 'admin'
where id = (select id from auth.users where email = 'you@yourdomain.com');
```

Anyone else who signs in with Google gets a normal customer account and cannot
reach the admin, no matter what the UI shows them.

---

## 5. Deploy the order-email function

Order confirmations, shipping and cancellation notices are sent by an Edge
Function rather than by Supabase Auth.

```bash
npm install -g supabase
supabase login
supabase link --project-ref muubkbvefrcyromiyrud

supabase secrets set BREVO_API_KEY=xkeysib-...your-api-key
supabase secrets set MAIL_FROM=orders@yourdomain.com
supabase secrets set MAIL_FROM_NAME=Purestance

supabase functions deploy send-email
```

`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are injected automatically — do
not set them yourself and never put them in this repo.

### It is locked down on purpose

An open email endpoint is a spam relay, and the sending domain gets blacklisted
within hours — taking your order confirmations down with it. `send-email`
therefore accepts a call only from:

- another Edge Function using the service role key (how checkout will call it), or
- a signed-in **admin**

A customer cannot make it send mail to an arbitrary address.

Templates included: `order_confirmation`, `order_shipped`, `order_delivered`,
`order_cancelled`.

---

## Checklist

- [ ] Domain bought
- [ ] Brevo account, domain verified (SPF/DKIM/DMARC)
- [ ] Supabase custom SMTP enabled, rate limit raised
- [ ] Google OAuth client created, consent screen **published**
- [ ] Google provider enabled in Supabase
- [ ] Redirect URLs added for local **and** live
- [ ] Your account promoted to `admin`
- [ ] `send-email` deployed with its three secrets

Until Google and SMTP are switched on, the buttons are live but will report
"Google sign-in is not switched on yet" and sign-in links will hit the 2/hour
cap. Both are configuration, not code.
