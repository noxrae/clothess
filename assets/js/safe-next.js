/* ------------------------------------------------------------------
   Where a sign-in is allowed to send you afterwards.

   Three pages take a ?next= and hand it to location.replace() once the
   session lands: account.html, auth-callback.html and admin/login.html.
   A redirect target that comes from the address bar is attacker-typed
   input, and location.replace() is not a navigation primitive only --
   given a "javascript:" URL it EXECUTES it, in this origin, in a page
   where the session token is already in storage. That is script
   execution and account takeover from a link, and for an admin it is
   the whole shop.

   An absolute or protocol-relative value is the quieter half of the
   same bug: it turns the shop's own sign-in into the first hop of a
   phishing chain, which is exactly how such links are dressed up.

   So the rule is an allow-list, not a deny-list: a bare relative page
   on this site, nothing else. No scheme, no host, no slashes (except
   the single optional admin/ below), no fragment. Everything that is
   not plainly one of our own pages is refused and the caller falls
   back to its own default.

   This lives in one module because it previously did not: account.html
   had the check and the other two did not, and the two without it were
   the two that were exploitable. One implementation, three callers.
------------------------------------------------------------------- */

/* A relative .html page in the site root, optionally carrying a query
   string. The character class has no "/" and no ":", so "javascript:",
   "//evil.example", "https://evil.example" and "..%2f..%2f" all fail
   before they can reach location.replace(). */
const PAGE = /^[a-z0-9._-]+\.html(\?[^#]*)?$/i;

/* The same, allowing one leading "admin/" -- auth-callback.html sends
   staff to admin/index.html. The segment after it still cannot contain
   a slash, so "admin/../../evil.html" is not expressible. */
const ADMIN_PAGE = /^(admin\/)?[a-z0-9._-]+\.html(\?[^#]*)?$/i;

/**
 * @param {string|null|undefined} raw  the ?next= value, already decoded
 *        by URLSearchParams.
 * @param {{ allowAdmin?: boolean }} [opts]  allowAdmin permits a single
 *        leading "admin/" segment.
 * @returns {string|null} the value if it is one of our own pages, else
 *        null — callers treat null as "use the default destination".
 */
export function safeNext(raw, opts) {
  const v = String(raw == null ? '' : raw).trim();
  if (!v) return null;
  /* A tab, newline or control character inside a scheme is ignored by
     browsers ("java\tscript:"), so reject them outright rather than
     trusting the pattern to have seen the real string. */
  if (/[\u0000-\u001f\u007f]/.test(v)) return null;
  const re = opts && opts.allowAdmin ? ADMIN_PAGE : PAGE;
  return re.test(v) ? v : null;
}

/**
 * A sign-in link that comes back to where the shopper is standing.
 *
 * Prompts like "Sign in to save this piece" used to point at a bare
 * account.html, so signing in landed on the account page and the
 * product -- the whole reason they signed in -- was gone.
 *
 * Built through the same allow-list rather than beside it, so a page
 * this cannot express (a host rewriting away the .html, say) returns
 * the plain link instead of an address that would be refused on
 * arrival anyway.
 *
 * @returns {string} 'account.html' or 'account.html?next=<page>'
 */
export function accountHrefBackHere() {
  const here = location.pathname.replace(/^.*\//, '') + location.search;
  const ok = safeNext(here);
  return ok ? `account.html?next=${encodeURIComponent(ok)}` : 'account.html';
}
