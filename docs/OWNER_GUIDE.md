# Purestance Owner Guide

This guide is for running the shop day to day. You do not need to know any code.

## 1. Signing in

- Open the admin address your developer gave you. It ends in `/admin/login.html`.
- Sign in with your admin email and password.
- If it says you are not allowed in, your account has not been made an admin. Ask your developer.
- The customer-facing shop is the main address of the site (the home page, `index.html`). Open it in another tab to see what customers see.

Never share your admin password.

## 2. Adding a product

Go to **Products**, then click **New product**.

| Field | What to do |
|---|---|
| Name | The name customers see. |
| Category | Choose one (Hoodies, Denim Jackets, and so on). |
| Price | In rupees, including GST. |
| Images | Add clear photos. The first is the main one. |
| Description | Fabric, fit, care. |
| Status | **Draft** or **Active** (see below). |
| Sizes and stock | See below. |

**Draft and live.**

| Status | What it means |
|---|---|
| Draft | Only you can see it. Customers cannot. |
| Active (live) | Customers can see and buy it. |
| Archived | Hidden, but kept in your records. |

Keep a product in Draft until its photos, price and sizes are right. Then make it Active.

**Sizes and stock are set per size.** Click **XS–XL** to add all five sizes at once, or **One size** for accessories. Then type the number in stock for each size. A size with 0 stock cannot be bought.

Click **Save** when done. Check the product on the shop.

## 3. Adding a look

A look is a model photo on the home page. Customers slide through the looks and tap a pin to jump to a product.

**Before you start:** every product in the look must already exist and be Active. You cannot pin something that is not there.

Go to **Lookbook**, then click **New look**.

**The model image**

| Need | Detail |
|---|---|
| Format | PNG with a transparent background (a cut-out) |
| Pose | Full body, head to feet |
| Shape | Tall, about 9:16 |
| Size | At least 1080 pixels wide |
| Feet | Must not be cropped |

**Check the background is really gone.** Some tools show a grey and white chessboard inside the picture, but that is part of the image, not transparency. To test it, open the PNG in your browser on a dark page, or put it on a coloured background in any editor. If you see a white or chessboard box around the model, the cut-out is not clean. Fix it and upload again.

**Steps**

1. Click **Upload model** and choose the PNG. Use **Replace** to swap it later.
2. Attach the products shown in the look.
3. Each product gets a numbered pin. Drag each pin onto the garment it marks. Positions save when you drop.
4. Click **Save**.
5. Click **Publish**. A look that is not published does not show on the shop.

## 4. Orders

Go to **Orders**. Click an order to open it. You can change its status and print the invoice.

Statuses, in the order they normally happen:

| Status | Meaning | What you do |
|---|---|---|
| pending | The customer started the order but has not paid yet. | Nothing. Do not pack it. |
| confirmed | Payment received. | Get it ready. |
| packed | Packed and ready for the courier. | Hand to the courier. |
| shipped | With the courier. | Add tracking if you have it. |
| delivered | Reached the customer. | Nothing. |
| cancelled | Stopped, or payment failed. | Refund if it was paid. |
| returned | Customer sent it back. | Refund once checked. |

Payment is shown separately: **pending**, **paid** or **failed**.

**How to tell whether to pack an order.** Look at how it is being paid for, shown next to the payment
status on the order and in the Orders list:

| Paid by | Payment shows | Pack it? |
|---|---|---|
| Online | paid | Yes. |
| Online | pending | **No.** The customer never finished paying. |
| Online | failed | **No.** |
| Cash on delivery | pending | **Yes.** There is cash to collect on arrival. |
| Cash on delivery | paid | Yes, and the cash is already recorded. |

A cash order says **pending** until the money reaches you. That is normal, not a problem: the status
that tells you to pack is **confirmed**, which a cash order gets the moment it is placed.

Refunds for online payments are made from your Razorpay dashboard. Changing the status here does not
send money back.

### Cash on delivery

Switch it on in **Settings → Cash on delivery**. You can set a handling fee, a smallest order and a
largest order. A cap on the largest order is worth having: if a customer refuses the parcel you pay
the postage both ways and may get back something you can no longer sell.

When a cash order arrives:

1. It appears in **Orders** as **confirmed**, payment **pending**, marked *Cash on delivery*.
2. Open it. The Payment box tells you in red exactly how much to collect. **Tell your courier that
   amount.** They will not know it otherwise.
3. Pack and ship it as usual.
4. When the courier hands you the money, open the order and press **Cash collected**. The order then
   shows **paid**, and the sale counts towards the takings on your dashboard.

Until you press that button the sale is not counted as money received, which is deliberate: the
dashboard should show cash you actually hold, not cash you are owed.

## 4b. When a piece comes back

Switch it on first: **Settings → Returns and exchanges**. Until you do, your website tells
customers that returns are closed, which is the honest answer if you are not ready to handle
parcels coming back.

A customer asks on your website's **Returns** page, using their order number and the email they
ordered with. No account needed. The request lands in **Returns** in this admin, and moves in
four steps:

| Step | What you press | What actually happens |
|---|---|---|
| 1 | **Approve** | Nothing moves yet. Tell them where to post the parcel. |
| 2 | **Parcel received** | The stock goes back on the shelf. Untick the box first if it came back stained, worn or torn — then it is recorded as received but not resold. |
| 3a | **Refund recorded** (a return) | Writes the refund down and corrects the order. |
| 3b | **New size posted** (an exchange) | Takes the new size off your stock and closes the request. |

**Nothing in this admin moves money.** Pay the refund first:

- Paid by card or UPI online → refund it in your **Razorpay dashboard**.
- Paid cash to the courier → send it by **UPI or bank transfer**. There is nothing to reverse.

Then write it down here. That is what stops your Orders list claiming the customer paid in full.
Put the UTR or refund id in the Reference box so you can find the payment again in six weeks.

You can also refund without a return — **Orders → the order → Payment → Record a refund** — for
a goodwill discount or a part refund on a damaged piece.

### Stopping returns before they happen

The commonest reason a garment comes back is that it did not fit. **Settings → Size guide shown
on every product** sets the measurements a shopper sees when they press "Size guide" on any
product page. A piece that is cut differently can have its own chart on its edit page. Filling
this in once is the cheapest return you will ever prevent.

## 5. Stock

- Go to **Inventory** to see the stock of every size. Tick **Low stock only** to see what is running out.
- Change the number there when you get new stock. Every change is logged.
- **Stock drops by itself when an order is placed.** For an online order that is the moment payment
  succeeds; for a cash order it is the moment the order is made, because the goods are committed
  either way. You do not need to subtract it.
- **A return puts the stock back by itself** when you press "Parcel received" in the Returns
  screen, unless you untick the box because it came back unsellable. You do not need to add it.
- If an order is cancelled, check the number is right.

## 6. Coupons, look bundle discount and shipping

| What | Where | Does it change what the customer pays? |
|---|---|---|
| Coupons | **Coupons** | Yes, when a customer enters the code at checkout. |
| Shipping: free above, flat rate | **Settings → Shipping** | **Yes. This is the one that is charged.** |
| Look bundle discount % | **Settings → Look bundle offer** | Sets one number that does two jobs: it is advertised on the look, and checkout subtracts the same percentage. The price shown is the price charged. Set it to 0 and no offer is advertised at all. A look only counts when every piece in it is in the basket. |
| Shipping zones and rates | **Shipping** | No, not at the moment. Checkout uses the two numbers in Settings. |

Today's shipping settings should be: free above ₹2,000, flat ₹99 below that. If you change them, also change the Shipping policy page.

To make a coupon, go to **Coupons** and click **Create coupon**. Set the code, the type and the value.

## 7. Policy pages

Go to **Content pages**. The policy pages (terms, privacy, refund, shipping, contact, about, size guide) are written in `docs/policies/`. Read `docs/policies/README.md` first. Fill in every `[[FILL: ...]]` before you publish.

## 8. Something looks wrong

| Problem | What to check |
|---|---|
| The sliding models on the home page are blank | You need at least one **published** look that has at least one **Active** product. Check Lookbook: is it published? Is each product Active? |
| A product is not on the shop | It is probably still **Draft**. Open it and set it to Active. Also check it has a category and at least one size with stock. |
| Prices or shipping look wrong | Check **Settings** (Shipping and Look bundle offer). Check the product price. Check any coupon the customer used. |
| A size shows as sold out | Stock for that size is 0. Check **Inventory**. |
| An order is stuck on pending | The customer has not completed payment. Check Razorpay. |
| A policy page is empty | Content pages: the body has not been pasted in yet. |

If it is still wrong, write down what you did and what you saw, and send it, with a screenshot, to your developer.
