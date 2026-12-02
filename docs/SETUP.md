# Supabase setup — 10 minutes

Written for: you, before the build starts. Follow in order, then send me the
two values at the end.

---

## 1. Create the project

1. Go to **supabase.com** → sign in with GitHub (free, no card).
2. **New project**:
   - **Name:** `purestance`
   - **Database password:** click Generate, then **save it somewhere safe** —
     it is shown once and you need it for backups.
   - **Region:** `South Asia (Mumbai)` if you sell in India. Pick the region
     closest to your customers; it sets your page speed.
   - **Plan:** Free
3. Wait ~2 minutes for it to provision.

---

## 2. Create the tables

1. Left sidebar → **SQL Editor** → **New query**.
2. Open [`db/schema.sql`](../db/schema.sql), copy **the whole file**, paste it in.
3. Click **Run**.

You should see `Success. No rows returned`.

**Check it worked** — go to **Table Editor** and confirm:
- Roughly 30 tables are listed
- `categories` has your **6 rows** (Sweatshirt, Hoodie, Embroidery Jacket,
  Denim Jacket, Embroidery Jeans, Accessories)
- `pages` has 7 rows (the policy pages)
- **Storage** → three buckets exist: `products`, `looks`, `content`

If it errors partway, the script is safe to re-run after fixing — but tell me
the error rather than guessing.

---

## 3. Make yourself the admin

1. **Authentication** → **Users** → **Add user** → **Create new user**.
   - Email: the address you will log into the admin with
   - Password: pick a strong one
   - Tick **Auto Confirm User**
2. Copy the new user's **UID** (click the row).
3. **SQL Editor** → new query → paste this with your UID, and run it:

```sql
update profiles set role = 'admin', full_name = 'Your Name'
where id = '<paste-the-UID-here>';
```

4. Verify: `select id, full_name, role from profiles;` shows `admin`.

Without this you can log in but the admin panel will refuse you — the role is
enforced in the database, not the UI.

---

## 4. Send me these two values

**Settings** (gear icon) → **API**:

| Label in dashboard | What I need it for |
|---|---|
| **Project URL** — `https://xxxxx.supabase.co` | Where the app talks to |
| **anon** / **public** key | Browser access, limited by row-level security |

Paste both to me and I start building.

### Do not send me the service_role key

It is on the same page, marked **secret**. It **bypasses every security rule**.
It belongs only in Edge Function environment variables, which you set yourself
in the dashboard later. Never paste it in chat, never put it in a file, never
commit it.

The **anon key is safe to share and safe to commit** — it is designed to sit in
browser code, and row-level security is what protects your data. That is why
step 3 matters.

---

## 5. Later, not now

You do not need these to start, but they're next:

- **Razorpay test keys** — Razorpay Dashboard → Settings → API Keys →
  *Test Mode*. Works without KYC, so checkout can be built and tested fully
  before your account is activated.
- **Store details** for invoices and policy pages: legal business name, GSTIN,
  registered address, support email and phone.
- **Product photos** and **model cut-outs** (transparent, ~9:16, 640w + 1080w).
  Placeholders stand in until you have them.

---

## Two operational notes

**Free projects pause after about a week of no database activity.** While we
build that is fine. Before you take a real order, either upgrade to Pro (~$25/mo,
no pause + daily backups) or make sure the store gets daily traffic. A paused
project refuses requests until you restore it from the dashboard.

**There are no automatic backups on the free tier.** Take a manual dump before
any risky change:

```
Database → Backups → Download
```
