# Step-by-step setup

Everything here is free. Do them in this order — later steps depend on earlier ones.

Your Supabase project reference is **`muubkbvefrcyromiyrud`**. You will need it more than once.

---

## A. Deploy `create-order`

This is the function that turns a bag into a real order. **Nothing can be ordered until it is
deployed.** For Cash on Delivery it needs no payment keys at all.

### A1. Install the Supabase CLI

Open **PowerShell** and run:

```
npm install -g supabase
```

Check it worked:

```
supabase --version
```

You should see a version number. If you get *"supabase is not recognized"*, close PowerShell,
open it again, and try once more — the PATH only updates in a new window.

> **No Node/npm?** Install Node.js LTS from nodejs.org first, then come back.

### A2. Sign in

```
supabase login
```

A browser window opens. Sign in with the same account your Supabase project is under. When it says
you can close the window, go back to PowerShell.

### A3. Go to your project folder

```
cd "c:\Users\SanjayS\Desktop\sanjuappy\buggy"
```

### A4. Link this folder to your Supabase project

```
supabase link --project-ref muubkbvefrcyromiyrud
```

It may ask for your **database password** — that is the one you chose when you created the project,
not your login password. If you do not have it: Supabase dashboard → **Project Settings** →
**Database** → **Reset database password**. Copy the new one somewhere safe before continuing.

### A5. Deploy

```
supabase functions deploy create-order
```

You should see something like `Deployed Function create-order`.

**Then test it (step B below) before doing anything else.** Checkout now requires a signed-in
account, and the function refuses anyone it cannot identify. Supabase *also* checks the sign-in at
its gateway, before your function runs. Two layers is the safer arrangement, and it is what the
command above gives you.

If a genuinely signed-in customer is told *"Please sign in to place your order"* or the browser
reports a network error at checkout, the gateway is rejecting the request before your function sees
it. In that case redeploy with the check left to the function alone:

```
supabase functions deploy create-order --no-verify-jwt
```

This is still safe: the function verifies the customer with Supabase itself and refuses a forged or
expired token. Try the plain command first — only use the flag if the plain one does not work.

### A6. Check it is live

Supabase dashboard → **Edge Functions**. `create-order` should be listed, with an invocation count
that goes up when someone checks out.

---

## B. Place a test order

1. Admin → **Settings** → **Cash on delivery** → make sure it is ticked and **Save**.
2. Open your shop, **sign in** (checkout now requires an account).
3. Add something to the bag whose price is between your smallest and largest COD amounts.
4. Click the bag → **Checkout** → fill the address → choose **Cash on delivery** → **Place order**.
5. Admin → **Orders**. It should be there, **confirmed**, marked *Cash on delivery*.

If step 4 fails, the message tells you what is wrong. Send it to your developer as it appears.

---

## B2. Turn returns on

`db/011_returns_exchanges.sql` has to be run first — Supabase dashboard → **SQL Editor** →
paste the file → **Run**. It is safe to run twice.

Then: Admin → **Settings** → **Returns and exchanges** → tick it on, set how many days, and
**Save**. Until you do, the returns page on your website says returns are closed, which is the
honest answer if you are not ready to take parcels back yet.

While you are in Settings, fill in **Size guide shown on every product**. A size that does not
fit is the commonest reason a piece comes back, so this is the cheapest return you will ever
prevent. A product that needs its own measurements has a Size guide box on its own edit page.

A return then runs: the customer asks on `returns.html` → you approve it in Admin → **Returns**
→ you mark the parcel received, which puts the stock back → you pay the money back and write it
down, or post the new size for an exchange.

**Nothing on these screens moves money.** A card refund is issued in your Razorpay dashboard; a
cash-on-delivery refund goes back by UPI or bank transfer. Writing it down is what corrects the
order, so your Orders list stops saying the customer paid in full.

---

## C. Order emails (needs Brevo)

### C1. Get a Brevo API key

Brevo → **SMTP & API** → **API Keys** → **Generate a new API key**. Copy it.
This is **not** the same as an SMTP key.

### C2. Verify a sender address

Brevo → **Senders, Domains & Dedicated IPs** → **Senders** → **Add a sender**.
Without your own domain, use an email you control (your Gmail works). Brevo sends a confirmation
you must click.

### C3. Set the secrets

In PowerShell, in the project folder:

```
supabase secrets set BREVO_API_KEY=paste_the_key_here
supabase secrets set MAIL_FROM=the_verified_address@example.com
supabase secrets set MAIL_FROM_NAME=SANJU
```

**Keep these to yourself.** Never paste a key into a chat, a file in this project, or an email.

### C4. Deploy the email function

```
supabase functions deploy send-email
```

No flag this time: only your own server may call it, which is what stops it becoming a spam relay.

> **This one is not deployed yet.** `create-order` is live, but `send-email` answers
> *"Requested function was not found"*. That means a customer who places an order gets no
> confirmation email, and the order number they need for the tracking and returns pages is only
> on the screen in front of them. The order itself is placed correctly either way — the function
> is called best-effort and a failure never loses an order — but until this is deployed, give
> people their order number some other way.

---

## D. Supabase auth settings

Supabase dashboard → **Authentication** → **URL Configuration**.

| Field | While testing locally | Once GitHub Pages is on |
|---|---|---|
| Site URL | `http://127.0.0.1:8173` | `https://noxrae.github.io/clothess` |
| Redirect URLs | `http://127.0.0.1:8173/**` | add `https://noxrae.github.io/clothess/**` |

Add both — you can keep the local one for testing.

**Without this, password reset and Google sign-in both fail**, because Supabase refuses to send
anyone to a web address it has not been told about.

### Auth emails through Brevo

Supabase dashboard → **Project Settings** → **Authentication** → **SMTP Settings** → enable
custom SMTP. From Brevo → **SMTP & API** → **SMTP** tab:

| Field | Value |
|---|---|
| Host | `smtp-relay.brevo.com` |
| Port | `587` |
| Username | the login Brevo shows on that tab |
| Password | the **SMTP key** (not the API key from C1) |
| Sender email | the address you verified in C2 |

Without this, Supabase sends **at most 2 auth emails per hour, on every plan including paid**. The
third person to sign up in an hour silently gets nothing.

---

## E. Google sign-in

Google is free. Two halves: Google's side, then Supabase's side.

### E1. Google Cloud Console

1. Go to `console.cloud.google.com` and sign in.
2. Top bar → project dropdown → **New Project** → name it `SANJU` → **Create**. Wait, then make
   sure the new project is selected in that dropdown.
3. Left menu → **APIs & Services** → **OAuth consent screen**.
   - User type: **External** → **Create**
   - App name: `SANJU`
   - User support email: your email
   - Developer contact email: your email
   - **Save and Continue** through Scopes and Test Users. You need no extra scopes: Supabase asks
     only for email and basic profile.
4. Still in Test Users, press **Add users** and add **every email you want to be able to sign in
   while testing**, including your own. Until the app is published, nobody else can sign in.
5. Left menu → **Credentials** → **Create Credentials** → **OAuth client ID**.
   - Application type: **Web application**
   - Name: `SANJU web`
   - **Authorised JavaScript origins** — press Add URI for each:
     - `http://127.0.0.1:8173`
     - `https://noxrae.github.io` *(once Pages is on)*
   - **Authorised redirect URIs** — this one matters most, and must be exact:
     - `https://muubkbvefrcyromiyrud.supabase.co/auth/v1/callback`
   - **Create**
6. Copy the **Client ID** and **Client secret**.

> The redirect URI points at **Supabase**, not at your site. Google hands the user to Supabase,
> and Supabase hands them back to you. A single wrong character gives
> *"Error 400: redirect_uri_mismatch"* — if you see that, this is the line to check.

### E2. Supabase

Dashboard → **Authentication** → **Providers** → **Google** → enable it → paste the Client ID and
Client secret → **Save**.

### E3. Test it

Open your shop → **Account** → **Continue with Google**. It should sign you in and come back.

### E4. When you buy your domain

Come back to **Credentials → your OAuth client** and add the new domain to both the JavaScript
origins and nothing else — the redirect URI stays pointing at Supabase and does not change. Then
publish the consent screen (**OAuth consent screen → Publish App**) so anyone can sign in, not just
your test users. Publishing asks you to verify ownership of the domain.

**Sign-up and sign-in are the same button.** Google tells Supabase the email; if it is new, an
account is created, and if it exists, they are signed in. There is nothing separate to set up for
sign-up.

---

## F. Passwords

### Shoppers

Account page → the **Password** tab → **Forgot password**. A reset link is emailed.
They can also use the **Email link** tab to sign in with no password at all.

### You (admin)

Admin sign-in page → **Forgot your password?** — type your email in the box above it first.

Either route needs section **D** done, or the email never arrives.

If you are locked out entirely: Supabase dashboard → **Authentication** → **Users** → find your
account → three-dot menu → **Reset password**.

---

## G. Dragging a pin (what it actually looks like)

A "look" is the model photo on your home page. Each product in that look gets a **small round
numbered dot** sitting on the photo. A shopper taps the dot to open that product. The dot has to sit
on the garment it stands for — the dot for the jacket should be on the jacket.

1. Admin → **Lookbook**.
2. Click a look, e.g. **Indigo Hours**.
3. Find the card titled **Model photo & pins**. The model photo is there with the dots on it.
4. **Hold the left mouse button down on a dot, move the mouse, let go.** The dot stays where you
   dropped it.
5. There is **no Save button** for this. It saves the moment you release.
6. Reload the page. The dot should still be where you put it. That is the whole test.

If the photo has no dots, the look has no products yet. Add them in the card below
(**Products in this look**); each one you add gets a new numbered dot in the top-left corner of
the photo, waiting to be dragged into place.
