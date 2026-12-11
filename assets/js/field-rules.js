/* ------------------------------------------------------------------
   What counts as a usable name, phone number and PIN code.

   Three forms collect a customer's details: checkout, the account
   address book, and the profile panel on account.html. They had two
   copies of the phone rule between them and no copy at all in the
   third, with a comment explaining that checkout.js cannot be imported
   because it runs on load. That comment is right about checkout.js and
   wrong about the conclusion -- the rules do not belong to a page, so
   they live here and all three import them.

   The drift this prevents is not hypothetical: the profile panel saved
   whatever was typed into its phone box, so a number refused at
   checkout could still be stored on the account and read back by the
   shop as if it had passed.
------------------------------------------------------------------- */

/* Indian mobile numbers are ten digits beginning 6-9. Typed with a
   country code or a trunk 0 they are still the same number, so those
   are stripped rather than refused. */
export function normalisePhone(raw) {
  let d = String(raw || '').replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? d : null;
}

/* A PIN code is six digits and the first is the postal region, which is
   numbered 1-8 (9 is the army post office). The old test was /^\d{6}$/,
   which accepted 000000 -- a value that looks valid to every later
   check, reaches the courier, and comes back as a failed delivery. */
const PIN = /^[1-9]\d{5}$/;

export function validPin(raw) {
  return PIN.test(String(raw || '').trim());
}

/* How much text each field may hold.

   These are maxlength attributes, not validation: the browser stops the
   keystroke and nothing has to be rejected after the fact. The numbers
   are generous for a real address and far below the point where the
   value stops being one -- a 2,000-character address line is not a long
   address, it is someone finding out what the form accepts.

   `phone` is wider than the ten digits it resolves to so that
   "+91 98765 43210" can be typed as people write it. */
export const MAXLEN = {
  full_name: 80,
  phone: 20,
  line1: 120,
  line2: 120,
  city: 60,
  state: 60,
  postal_code: 6,
  country: 60
};

/** Applies the cap for `name` to `input`, if there is one. */
export function capField(input, name) {
  const n = MAXLEN[name];
  if (n) input.setAttribute('maxlength', String(n));
}
