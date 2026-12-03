# Generating product photos

How to turn a design you own into front and back product photos that drop
straight into Admin → Products → Images.

---

## What the site needs

| | Value | Why |
|---|---|---|
| Shape | **4:5 portrait** | Every product frame on the site is 4:5. Anything else gets cropped. |
| Size | **1600 × 2000 px** | Sharp on a phone at 3× density, still small enough to upload. |
| Background | **`#F6F6F5`**, or transparent | The product page sits on `#F6F6F5`. A pure white cut-out shows as a bright rectangle against it — which is exactly the fault the Loki model image had. |
| Format | WebP or JPEG | Under 1 MB each if you can. The uploader accepts up to 50 MB. |
| No | text, watermarks, logos, price tags, borders | The page adds its own captions. |

---

## Read this before you generate anything

**An image generator will not reproduce your design exactly.** Ask one to
"use this design", and it will produce something that *resembles* it —
letters subtly wrong, spacing off, a colour shifted. For a brand mark or
any lettering, that is not good enough to sell from, and it is how you end
up with a shirt that says LOKI on the website and LORI on the garment.

So there are two routes, and the second is the one to trust.

### Route A — generate the whole photo (fast, approximate)

Fine for a plain garment with no print, or for a rough visual while you
decide. Use the prompt below with your design attached.

### Route B — generate a blank garment, then place the design yourself (exact)

This is the reliable one, and it is not much slower.

1. Generate a **blank** garment photo, front and back, with the prompt
   below and the design section removed.
2. Open the result in any editor — Photopea (free, in the browser), GIMP,
   Canva, Photoshop.
3. Paste your actual design file on top, scale it to the chest, and set
   the layer blend mode to **Multiply** so the fabric's folds and shadows
   show through the print. On a dark garment use **Screen** instead.
4. Flatten and export at 1600 × 2000.

The design is then pixel-for-pixel yours, because it *is* yours.

---

## The prompt

Replace everything in `[ ]`. Keep the rest as it is.

> Full-length studio product photograph of a `[men's oversized heavyweight
> cotton t-shirt]` in `[black]`, worn by a `[young South Asian male]` model,
> `[photographed from the front, facing the camera, arms relaxed at the
> sides]`.
>
> The garment is the subject and fills most of the frame. Straight-on
> camera, lens at chest height, no tilt. Soft even studio lighting from the
> front-left with a gentle fill from the right; soft natural shadow under
> the feet; no harsh highlights and no coloured light.
>
> Plain seamless background in flat light warm grey `#F6F6F5`, lit evenly,
> no gradient, no vignette, no props, no furniture, no text, no watermark,
> no logo other than the garment's own.
>
> Fabric reads as real `[240 gsm cotton]`: visible weave, natural drape,
> soft folds at the sleeve and hem. Colours true and neutral.
>
> Sharp focus across the whole garment. Portrait orientation, 4:5 aspect
> ratio, 1600 × 2000 pixels.

### The back view

Generate the back **in the same conversation, right after the front**, so
the model, fabric, lighting and background carry over. Change one clause:

> Same model, same garment, same lighting, same background, same framing —
> now **photographed from directly behind, the model facing away from the
> camera**.

Say nothing else. The more you change, the more the two images drift apart,
and a front and back that do not match look worse than a single photo.

### Adding the design (Route A only)

Append, with your design attached:

> The garment carries the attached artwork printed across the chest,
> centred, roughly `[22 cm]` wide, reproduced exactly as supplied — same
> letterforms, same colours, same proportions. Do not restyle, redraw or
> reinterpret it.

Then **check the result letter by letter against your original.** If
anything differs, stop and use Route B.

---

## Keeping a set consistent

- Generate every angle of one product in **one conversation**.
- If your tool offers a **seed**, keep the same seed for front and back.
- Do the whole product in one sitting. Come back tomorrow and the model's
  face, the grey, and the light will all have moved slightly.
- Shoot every product the same way, or the shop grid looks like a
  jumble sale. One model, one background, one light.

---

## Uploading

Admin → Products → open the product → **Images**.

- Choose several files at once, or drag them in together.
- The **first** image is the Main one — what the shop grid shows. Make that
  the front view.
- Drag the tiles to reorder. Front, back, then any detail shots.
- They upload immediately; you do not need to press Save.

The product page shows every photo you add, with thumbnails underneath, and
a shopper can swipe between them on a phone or use the arrow keys on a
computer. One photo and the thumbnails do not appear at all.

---

## Checking the background before you upload

The Loki model image was uploaded with a solid white background while the
others were cut out, which is why it showed as a white box on the page. If
you are cutting a garment out, check the file really has transparency:

- Open it in any viewer that shows a checkerboard behind transparency.
- Or drop it on a dark slide in Canva. A white rectangle will be obvious.

A photo on the `#F6F6F5` background needs no cut-out at all — that is the
simpler path, and it is what the prompt above produces.
