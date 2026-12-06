# Image briefs

Every picture this site shows goes into a box of a fixed shape. If the
picture is the wrong shape, the browser crops it — and it crops from the
middle, which on a poster is the empty ground under the subject and on a
model shot is the waist. Nothing in CSS can put back what the crop threw
away.

So this file holds, for each slot: the exact pixel size, the aspect ratio,
whether the background must be transparent, and a prompt you can paste
into an image generator as it stands.

Sizes are given at 2× — twice what the box is on screen — because phones
and laptops have double-density displays and an image delivered at 1×
looks soft on every one of them.

---

## 1. Lookbook figures (the runway on the home page)

This is the one that matters most, because it is the only slot on the site
where a **transparent background is not optional**. The figures walk in
front of each other. A figure saved on white is a white rectangle sliding
across the model behind it, and the edge of that rectangle is a hard
vertical line through somebody's shoulder. There is a feather in the CSS
that softens it, but a feather hides a seam — it does not remove one.

| | |
|---|---|
| **Pixel size** | **1080 × 1920** |
| **Aspect ratio** | 9:16 (portrait) — this is exact, not approximate |
| **Format** | **PNG-24 with an alpha channel** |
| **Background** | **Fully transparent.** Not white, not black, not a colour you intend to remove later |
| **Where the model sits** | Full length, head to feet |
| **Feet** | Touching the **bottom edge** of the canvas, or within 1% of it |
| **Clear margin left and right** | **At least 200 px each side** (≈18%) with nothing in it |
| **Clear margin at the top** | **At least 150 px** (≈8%) above the head |
| **Shadow** | **None.** No contact shadow, no drop shadow, no reflection — the page draws its own |

The margins are not padding for its own sake. The outer 15% of each side
is feathered to transparent so the figures can overlap; anything an arm,
a bag or a hem puts out there fades away mid-garment.

### Prompt

> Full-length studio fashion photograph of a single model standing
> upright, facing the camera, shot straight on at chest height with a
> 85mm lens. The model is wearing [GARMENT DESCRIPTION — e.g. an
> oversized black hoodie, wide-leg washed denim and black leather
> sneakers]. Even, soft, neutral studio lighting from the front with a
> gentle fill on both sides; no hard shadows on the body, no rim light,
> no coloured gels. Natural relaxed posture, arms at the sides, weight
> even on both feet, both shoes fully visible.
>
> **The background must be fully transparent — an alpha channel, not a
> white or grey backdrop.** Cut the subject out cleanly along the hair,
> the shoulders and the soles. Do not render a floor, a backdrop, a
> contact shadow, a drop shadow or a reflection of any kind.
>
> Output a PNG with transparency at exactly **1080 × 1920 pixels**,
> portrait 9:16. Compose the figure centred horizontally with the soles
> of the shoes touching the bottom edge of the frame, at least 150 px of
> empty transparent space above the head, and at least 200 px of empty
> transparent space to the left and to the right of the widest point of
> the body. Photorealistic, sharp focus throughout, high detail in the
> fabric weave and the stitching, no text, no watermark, no logo.

### Checking what you got back

Open the file and put it on a **dark** background, not a white one. A
white rectangle on a white page is invisible, which is exactly how this
problem survived the first time.

- The area around the model must show as the checkerboard, not as white.
- `file.png` should be PNG, not JPEG. **JPEG cannot hold transparency at
  all** — if a tool hands you a `.jpg`, the background is already baked in
  and no amount of converting will bring it back.
- If the generator insists on a backdrop, remove it before saving. A
  white one removed by a background-eraser leaves a pale halo around dark
  hair; check the hair at 400%.

### Then convert it

The site serves WebP, which is roughly a third of the size and keeps the
alpha channel:

```
cwebp -q 82 -alpha_q 100 look-name.png -o look-name-1080.webp
```

Keep the PNG. It is the master; the WebP is a copy for the browser.

---

## 2. Product photographs (the shop grid and the sale cards)

| | |
|---|---|
| **Pixel size** | **1600 × 2000** |
| **Aspect ratio** | 4:5 (portrait) |
| **Format** | PNG with alpha preferred; JPEG acceptable |
| **Background** | Transparent if you can; otherwise a **plain, even white** — no gradient, no floor line, no props |

Transparent matters less here than on the runway, because these do not
overlap. But it matters: the sale page's card design wants the garment
floating in a dark green aura, and a garment on a white rectangle cannot
float on anything. What the theme does instead is darken the white
backdrop toward the card — and because darkening cannot tell a backdrop
from a garment, it takes some of the garment's light with it. On a black
hoodie that is invisible. On pale denim it is not.

### Prompt

> Studio product photograph of [GARMENT], shot straight on, filling the
> frame from top to bottom with a small even margin. Neutral soft
> lighting, true-to-life colour, sharp focus, visible fabric texture and
> stitch detail.
>
> **Transparent background — alpha channel, no backdrop, no shadow, no
> reflection, no surface under the garment.**
>
> Output PNG with transparency at exactly **1600 × 2000 pixels**, 4:5
> portrait. The garment centred, occupying about 85% of the frame height,
> with empty transparent space around it. No text, no labels, no
> watermark, no hanger, no mannequin visible outside the garment.

If the piece is shown on a model, the same rules as the lookbook apply —
full length, feet at the bottom, transparent — just at 1600 × 2000.

---

## 3. Campaign hero (the picture at the top of a sale page)

| | |
|---|---|
| **Pixel size** | **2400 × 1350** |
| **Aspect ratio** | 16:9 |
| **Format** | JPEG at quality 82–88, or WebP |
| **Background** | Opaque — this one is a scene, not a cut-out |

The box this goes into is wider than 16:9 on a desktop and **taller** than
it on a phone, so it gets cropped in both directions depending on the
screen. Compose for that:

- **The subject belongs in the middle third, horizontally and
  vertically.** The page shifts its window toward the upper half on a
  desktop and toward the right on a phone; a subject in the centre
  survives both.
- **Leave the outer 15% on every side expendable.** Anything there will
  be gone on some screen.
- **Do not bake text into it.** Not the sale name, not a button, not a
  price. The page sets all of that in live type over the picture, in a
  font that resizes, that a screen reader can read and that you can edit
  in the admin without re-exporting anything. Text in the file is text
  that is the wrong size on every screen but the one it was made for.
- **Do not bake in a navigation bar, a logo or a mock-up of a web page.**
  A screenshot of a website used as a hero is a picture of a website
  inside a website.
- Keep the lower third quiet — the title, the countdown and the button sit
  over it.

### Prompt

> Wide cinematic environment illustration of [SCENE DESCRIPTION]. Dramatic
> atmospheric lighting, deep shadows, volumetric haze, high detail,
> photorealistic rendering.
>
> Composition: the focal subject centred in the middle third of the frame,
> with the horizon slightly below centre. Leave the outer 15% of every
> edge visually unimportant — it will be cropped on some screens. Keep the
> lower third low in detail and low in brightness so that white text
> placed over it stays legible.
>
> Output at exactly **2400 × 1350 pixels**, 16:9 landscape.
> **No text of any kind, no lettering, no logos, no watermark, no user
> interface, no navigation bar, no buttons.**

---

## 4. Home-page band (the strip on the home page)

**Use the same file as the campaign hero.** Upload it to both fields. The
band is a much wider letterbox — roughly 5.7:1 on a desktop — cut from the
same 16:9 picture, and it takes its window from the upper part of the
frame, so a subject composed for the hero is already composed for this.

If you do want a separate one: **2400 × 800**, 3:1, same rules, subject
centred, no text.

---

## 5. One table for all of it

| Slot | Pixels | Ratio | Transparent? | Text in the file? |
|---|---|---|---|---|
| Lookbook figure | 1080 × 1920 | 9:16 | **Required** | Never |
| Product photo | 1600 × 2000 | 4:5 | Preferred | Never |
| Campaign hero | 2400 × 1350 | 16:9 | No | Never |
| Home band | 2400 × 1350 (same file) | 16:9 | No | Never |

---

## 6. Two things that are true of every slot

**Never bake text into an image.** Every word on this site comes from a
field in the admin. Text in a picture cannot be edited, cannot be
searched, cannot be read aloud, is the wrong size on a phone, and goes
stale the moment the sale is renamed.

**Never use a screenshot of a web page as artwork.** It carries that
page's navigation, its buttons and its typography into yours, at whatever
resolution the screen happened to be. If a mock-up has a look you want,
describe the look in the prompt — do not photograph the mock-up.
