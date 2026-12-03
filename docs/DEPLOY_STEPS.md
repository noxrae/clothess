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
cd "c:\Users\SanjayS\Desktop\purestanceappy\buggy"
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

## B1b. Let the bag follow the account (run this one)

`db/014_account_cart.sql` — Supabase dashboard → **SQL Editor** → paste the file → **Run**.
Safe to run twice.

Until you run it, a shopper's bag lives only in the browser they filled it in. Sign out and
back in, or pick the shop up on a laptop, and it is empty. The `carts` and `cart_items`
tables have been in the database from the start; nothing was ever writing to them. The
storefront now does.

The file does two things:

- **Merges duplicate carts.** `carts.user_id` was never unique, so accounts on this database
  already own more than one cart row each and a bag could end up split across them. The merge
  keeps the newest cart, moves every piece onto it and **adds the quantities** where the same
  size appears twice — nothing a shopper put in is thrown away. Then it adds the index that
  stops it happening again.
- **Spells out the write rule** on `cart_items`, which previously stated only who may read.

Nothing breaks before you run it — the site copes with the duplicates — but a bag can behave
oddly across devices until you do.

---

## B2. Returns (optional — they start switched off)

`db/011_returns_exchanges.sql` has to be run first — Supabase dashboard → **SQL Editor** →
paste the file → **Run**. It is safe to run twice.

**Running it does not switch returns on.** Returns arrive switched **off**, and your website
then does not mention them anywhere — no footer link, no button on the tracking page, and any
request is refused by the database itself. That is the honest state for a shop that is not ready
to take parcels back yet, and it is where you are now.

When you are ready: Admin → **Settings** → **Returns and exchanges**. The box at the top of that
panel says, in plain words, whether returns are on or off right now. Tick **Let customers ask for
a return**, set how many days, and **Save**. Admin → **Returns** shows the same state, so you can
always tell at a glance.

Switching it off again is just as safe. Nothing already asked for is lost; the shop simply stops
offering it.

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

### C0. Create the Brevo account

1. Go to **https://www.brevo.com** → **Sign up free**. Use the Gmail address you want your
   customers to reply to — that same address becomes your sender in C2.
2. Confirm the email Brevo sends you.
3. Brevo asks a few setup questions (company name, what you send, roughly how many contacts).
   Answer honestly: *Purestance*, *transactional emails*, *under 1,000*. Nothing here is binding.
4. It may ask for a phone number and send an SMS code. This is their anti-spam check, not a
   paid step — the free plan stays free.
5. If Brevo asks you to pick a plan, choose **Free**. 300 emails a day, no card.
6. A brand-new account sometimes needs a short manual review before it can send. If you see
   *"your account is under validation"*, you can still do every step below; only the actual
   sending waits. Brevo usually clears it within a day, faster if you reply to their email
   saying you are sending order confirmations for your own small clothing shop.

### C1. Get a Brevo API key

Brevo → **SMTP & API** → **API Keys** → **Generate a new API key**. Copy it.
This is **not** the same as an SMTP key.

### C2. Verify a sender address — without a domain

You do **not** need a domain to start. Brevo lets you verify one address on its own:

Brevo → **Senders, Domains & Dedicated IPs** → **Senders** → **Add a sender** → type your Gmail
address. Brevo emails you a **6-digit code**; type it back in and press **Verify sender**.
That address can now send. The free plan allows **300 emails a day**.

**Know this before you rely on it.** A free address such as `@gmail.com` cannot be
authenticated, because you do not own gmail.com and cannot add DNS records to it. Brevo's own
documentation says that when you send from an unauthenticated free address, Brevo
**temporarily replaces your From address with a compliant one of its own**. So your customer may
see the email arriving from a Brevo address rather than from you, and some will land in spam.

It works, and it is the right thing to use while you are testing. It is not what you want
customers seeing on launch day. Which is the real argument for buying the domain sooner rather
than later — see C5.

### C2b. A better stopgap for password-reset emails

The emails Supabase itself sends — password resets, email-link sign-in, address confirmation —
can go through **Gmail directly** instead, which lands in the inbox because it genuinely is
Gmail. Free Gmail allows roughly **500 a day**, far more than you will need before launch.

1. Your Google account must have **2-Step Verification** switched on. Google will not issue an
   app password without it.
2. Google Account → **Security** → **2-Step Verification** → **App passwords** → create one,
   name it `Purestance`. Google shows a 16-character password **once**. Copy it.
3. Supabase dashboard → **Project Settings** → **Authentication** → **SMTP Settings**:

   | Field | Value |
   |---|---|
   | Host | `smtp.gmail.com` |
   | Port | `587` |
   | Username | your full Gmail address |
   | Password | the 16-character app password (**not** your Google password) |
   | Sender email | the same Gmail address |

That app password is as good as your Google password. It goes in the Supabase dashboard and
nowhere else — never in this project, never in a message.

So, for now: **Gmail for the sign-in and password emails, Brevo for the order emails.** Both are
free, neither needs a domain.

### C3. Set the secrets

In PowerShell, in the project folder:

```
supabase secrets set BREVO_API_KEY=paste_the_key_here
supabase secrets set MAIL_FROM=the_verified_address@example.com
supabase secrets set MAIL_FROM_NAME=Purestance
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

### C5. When you buy the domain

This is the step that makes email look professional, and it takes about ten minutes.

1. Brevo → **Senders, Domains & Dedicated IPs** → **Domains** → **Add a domain**.
2. Brevo gives you three DNS records — **SPF**, **DKIM** and **DMARC**. Add them wherever you
   bought the domain, in its DNS settings.
3. Wait for Brevo to show the domain as authenticated. It is usually minutes, occasionally a few
   hours.
4. Add a sender such as `orders@yourdomain.com` — it verifies instantly now, with no code.
5. Change one secret and redeploy:

   ```
   supabase secrets set MAIL_FROM=orders@yourdomain.com
   supabase functions deploy send-email
   ```

6. Point Supabase's own SMTP at Brevo instead of Gmail (section D), using the same address.

From then on Brevo stops rewriting your From address, email arrives from your own name, and far
less of it goes to spam. Nothing in the code changes — only the secret and the DNS.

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

### Auth emails through Brevo (once you have the domain)

> Before the domain, use Gmail instead — section **C2b**. Come back here afterwards.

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
2. Top bar → project dropdown → **New Project** → name it `Purestance` → **Create**. Wait, then make
   sure the new project is selected in that dropdown.
3. Left menu → **APIs & Services** → **OAuth consent screen**.
   - User type: **External** → **Create**
   - App name: `Purestance`
   - User support email: your email
   - Developer contact email: your email
   - **Save and Continue** through Scopes and Test Users. You need no extra scopes: Supabase asks
     only for email and basic profile.
4. Still in Test Users, press **Add users** and add **every email you want to be able to sign in
   while testing**, including your own. Until the app is published, nobody else can sign in.
5. Left menu → **Credentials** → **Create Credentials** → **OAuth client ID**.
   - Application type: **Web application**
   - Name: `Purestance web`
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
