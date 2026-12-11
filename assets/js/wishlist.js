/* ------------------------------------------------------------------
   Save-for-later heart on the product page.
   Signed-out visitors get a sign-in prompt instead of a dead button.
------------------------------------------------------------------- */
import { wishlist } from './db.js';
import { currentUser } from './sb.js';
import { h } from './dom.js';
import { accountHrefBackHere } from './safe-next.js';

const HEART = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-7.5-4.6-9.5-9.2C1.2 8.6 3 5 6.4 5c2 0 3.4 1.1 4.1 2.3h3C14.2 6.1 15.600 5 17.600 5 21 5 22.800 8.600 21.500 11.800 19.500 16.400 12 21 12 21z" stroke-linejoin="round"/></svg>';

export async function mountWishlistButton(host, productId) {
  const wrap = h('div', 'wish');
  const btn = h('button', 'wish__btn', null, { type: 'button', 'aria-pressed': 'false' });
  btn.insertAdjacentHTML('afterbegin', HEART); // static markup, no data interpolated
  const label = h('span', null, 'Save for later');
  btn.append(label);
  const msg = h('p', 'wish__msg', null, { role: 'status', 'aria-live': 'polite' });
  wrap.append(btn, msg);
  host.append(wrap);

  let user = null;
  let saved = false;
  try {
    user = await currentUser();
    if (user) saved = await wishlist.has(productId);
  } catch (err) {
    console.warn('Wishlist state unavailable:', err);
  }

  const paint = () => {
    btn.setAttribute('aria-pressed', String(saved));
    label.textContent = saved ? 'Saved' : 'Save for later';
  };
  paint();

  btn.addEventListener('click', async () => {
    msg.replaceChildren();
    if (!user) {
      const a = h('a', null, 'Sign in', { href: accountHrefBackHere() });
      msg.append(a, ' to save pieces to your account.');
      return;
    }
    btn.disabled = true;
    try {
      if (saved) await wishlist.remove(productId); else await wishlist.add(user.id, productId);
      saved = !saved;
      paint();
      msg.textContent = saved ? 'Saved to your account.' : 'Removed from saved pieces.';
    } catch (err) {
      console.warn('Wishlist update failed:', err);
      msg.textContent = 'We could not update your saved pieces. Please try again.';
    }
    btn.disabled = false;
  });
}
