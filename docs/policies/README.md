# Store policy pages: index and checklist

## Read this first

**These are drafts. They are not legal advice.** Have someone qualified (a lawyer, a CA, or your payment gateway's compliance contact) read every page before you take real money.

**Do not publish any page while a `[[FILL: ...]]` marker is still in it.** Customers would see the marker. The gateway reviewer would see it too and reject the store.

The drafts include some default terms I chose (see "Defaults to check" below). Change them if your real terms differ. A policy that says one thing while you do another is worse than no policy.

## Which file goes where

| File | Admin page (slug) |
|---|---|
| `terms.html` | `terms` |
| `privacy.html` | `privacy` |
| `refund.html` | `refund` |
| `shipping.html` | `shipping` |
| `contact.html` | `contact` |
| `about.html` | `about` |
| `size-guide.html` | `size-guide` |

## How to paste

1. Open the file in a text editor. Do your find-and-replace for every `[[FILL: ...]]` first.
2. Select everything and copy.
3. In the admin, go to **Content pages** and choose the page.
4. Click in the **Body (HTML)** box, select all, and paste.
5. Save. Then open the page on the shop site (`page.html?slug=<slug>`) and read it through.

The files use only the tags the public page allows (headings, paragraphs, lists, tables, bold, italic, links). Do not add pictures, colours or layout boxes. They will be stripped.

## Everything you need to gather, in one sitting

| Value | Where it is used |
|---|---|
| `[[FILL: legal entity name]]` | terms, privacy, refund, contact, about |
| `[[FILL: GSTIN]]` | terms, refund, contact |
| `[[FILL: registered address]]` | terms, privacy, contact, about |
| `[[FILL: support email]]` | terms, privacy, refund, shipping, contact, about, size-guide |
| `[[FILL: support phone]]` | terms, refund, shipping, contact |
| `[[FILL: support hours, e.g. Mon-Sat, 10 am to 6 pm IST]]` | contact |
| `[[FILL: delivery partner]]` | privacy, shipping |
| `[[FILL: grievance officer name]]` | privacy, contact |
| `[[FILL: grievance officer email]]` | privacy, contact |
| `[[FILL: grievance officer phone]]` | privacy, contact |
| `[[FILL: grievance officer hours, e.g. Mon-Sat, 10 am to 6 pm IST]]` | privacy |
| `[[FILL: city for jurisdiction]]` | terms |
| `[[FILL: retention period in years, e.g. 8]]` | privacy |
| `[[FILL: date of last update]]` | terms, privacy, refund, shipping |
| `[[FILL: list of non-returnable accessories, or write "none"]]` | refund |
| `[[FILL: who pays for return shipping on change-of-mind returns, e.g. "customer pays" or "free"]]` | refund |
| `[[FILL: one or two sentences on the brand story, who started it and why]]` | about |
| `[[FILL: where the clothes are designed and made, and anything you want to say about materials or craft]]` | about |

To be sure nothing is left, search your pasted text for `[[` before saving.

## Why there is a Grievance Officer

Indian law expects an online seller to name a Grievance Officer and give contact details. The officer receives customer complaints, acknowledges them within 48 hours and resolves them within one month. This comes from the Consumer Protection (E-Commerce) Rules, 2020 and the IT Rules. The person must be a real, reachable named individual. The payment gateway reviewer will look for this on your site. The officer details appear on the privacy and contact pages.

## Defaults to check

I chose these. Change the text if your business works differently.

- Shipping: free above ₹2,000, otherwise ₹99 flat. This matches the site settings today. If you change Settings, change the policy.
- Returns: 30 days, unworn, tags attached.
- Damaged or wrong item: report within 7 days.
- Refund: 5 to 7 working days after approval, to the original payment method.
- Dispatch within 2 working days. Delivery 3 to 5 working days (metros) and 5 to 8 (rest of India).
- We deliver across India only. No cash on delivery is mentioned.
- Exchanges for size within 30 days, if stock allows.
- Support reply within 1 working day.
- Customers must be 18 or over.
- The privacy page mentions SMS and WhatsApp order updates and email marketing with consent. Remove what you do not use.
- The size-guide table matches the table in `account.html`.
