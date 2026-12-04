/* ------------------------------------------------------------------
   Supabase client + auth helpers.
   One client for the whole app; every page imports from here.
------------------------------------------------------------------- */
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.47.10/+esm';
import { SUPABASE_URL, SUPABASE_KEY, BUCKETS } from './config.js';

/* A dropped connection should not blank a screen.

   A page that fires several requests at once — the admin dashboard
   fires eight — only needs one of them to hit a cold DNS lookup, a
   dozing laptop radio or a flaky phone signal, and that one rejects
   with a TypeError. The screen it belonged to then shows nothing, for
   no reason the person can see or act on.

   So a request that fails at the NETWORK level is tried once more.
   Only GET is retried: a read can be repeated safely, while repeating
   a POST could place the same order twice when the first one did reach
   the server and only its reply was lost.

   An HTTP error — 400, 401, 404, 500 — is NOT retried. The server
   answered, and asking again would get the same answer. */
async function retryingFetch(input, init) {
  const method = ((init && init.method) || 'GET').toUpperCase();
  try {
    return await fetch(input, init);
  } catch (err) {
    if (method !== 'GET' || (init && init.signal && init.signal.aborted)) throw err;
    await new Promise((r) => setTimeout(r, 400));
    return fetch(input, init);
  }
}

export const sb = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true
  },
  global: { fetch: retryingFetch }
});

/* ---------------- auth ---------------- */

export async function currentUser() {
  const { data, error } = await sb.auth.getUser();
  if (error) return null;
  return data.user || null;
}

/** Returns the profile row (with role) for the signed-in user, or null. */
export async function currentProfile() {
  const user = await currentUser();
  if (!user) return null;
  const { data, error } = await sb
    .from('profiles')
    .select('id, full_name, phone, role, marketing_opt_in')
    .eq('id', user.id)
    .maybeSingle();
  if (error) throw error;
  return data ? { ...data, email: user.email } : null;
}

export async function signIn(email, password) {
  const { data, error } = await sb.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return data;
}

export async function signUp(email, password, fullName) {
  const { data, error } = await sb.auth.signUp({
    email,
    password,
    options: { data: { full_name: fullName || '' } }
  });
  if (error) throw error;
  return data;
}

export async function signOut() {
  await sb.auth.signOut();
}

/**
 * Google OAuth. Supabase handles the exchange; the browser only ever
 * sees the redirect. `next` is where to land once the session exists.
 *
 * A Google sign-in creates a profile with role 'customer' like any
 * other signup — signing in with Google does NOT grant admin access.
 * An admin must still be promoted in the database.
 */
export async function signInWithGoogle(next = '') {
  const redirectTo = new URL('auth-callback.html', baseUrl()).href +
    (next ? `?next=${encodeURIComponent(next)}` : '');

  const { data, error } = await sb.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo,
      queryParams: { access_type: 'offline', prompt: 'consent' }
    }
  });
  if (error) throw error;
  return data;
}

/** Passwordless email link — no password to forget or leak. */
export async function signInWithEmailLink(email, next = '') {
  const emailRedirectTo = new URL('auth-callback.html', baseUrl()).href +
    (next ? `?next=${encodeURIComponent(next)}` : '');

  const { error } = await sb.auth.signInWithOtp({
    email,
    options: { emailRedirectTo, shouldCreateUser: true }
  });
  if (error) throw error;
}

export async function sendPasswordReset(email) {
  const redirectTo = new URL('reset-password.html', baseUrl()).href;
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo });
  if (error) throw error;
}

export async function updatePassword(password) {
  const { error } = await sb.auth.updateUser({ password });
  if (error) throw error;
}

/**
 * Site root, so redirects work from /admin/ as well as the storefront
 * and from any host without rebuilding.
 */
function baseUrl() {
  const path = location.pathname;
  const root = path.includes('/admin/') ? path.slice(0, path.indexOf('/admin/') + 1)
                                        : path.replace(/[^/]*$/, '');
  return new URL(root, location.origin).href;
}

export { baseUrl };

/**
 * Guard for admin pages. Redirects to the login page unless the signed-in
 * user has role admin or staff. The real enforcement is row level
 * security in Postgres — this only avoids showing a broken screen.
 */
/* Like currentProfile(), but the two reads go out together instead of
   one behind the other. The user id comes from the stored session so
   the profile row can be fetched immediately; getUser() still runs and
   still has to pass, so the token is validated against the server
   exactly as before -- it just stops being a queue. */
async function currentProfileFast() {
  let stored = null;
  try {
    const { data } = await sb.auth.getSession();
    stored = (data && data.session && data.session.user) || null;
  } catch (e) { stored = null; }
  if (!stored) return currentProfile();

  const [verified, row] = await Promise.all([
    sb.auth.getUser(),
    sb.from('profiles')
      .select('id, full_name, phone, role, marketing_opt_in')
      .eq('id', stored.id).maybeSingle()
  ]);

  const user = verified.error ? null : (verified.data && verified.data.user);
  if (!user) return null;
  /* The stored session named someone else than the server did: trust
     the server and start again rather than use the row we fetched. */
  if (user.id !== stored.id) return currentProfile();
  if (row.error) throw row.error;
  return row.data ? { ...row.data, email: user.email } : null;
}

export async function requireAdmin(loginUrl = 'login.html') {
  const profile = await currentProfileFast();
  if (!profile) {
    location.replace(`${loginUrl}?next=${encodeURIComponent(location.pathname.split('/').pop())}`);
    return null;
  }
  if (profile.role !== 'admin' && profile.role !== 'staff') {
    document.body.innerHTML =
      '<div class="guard">' +
      '<h1>This account cannot use the admin area</h1>' +
      `<p>You are signed in as <strong>${escapeHtml(profile.email || '')}</strong>, ` +
      'but this account has not been given admin access. Sign in with the owner account, ' +
      'or ask whoever set up your site to grant access.</p>' +
      '<details class="guard__hint"><summary>Technical detail for your developer</summary>' +
      '<p>Run this in the database SQL editor, then reload:<br>' +
      `<code>update profiles set role = 'admin' where id = '${escapeHtml(profile.id)}';</code></p></details>` +
      '<p><a href="login.html">Sign in as someone else</a></p></div>';
    return null;
  }
  return profile;
}

/* ---------------- storage ---------------- */

/**
 * Uploads a File to a bucket and returns its public URL.
 * Names are randomised so two "front.jpg" uploads never collide.
 */
export async function uploadImage(bucket, file, folder = '') {
  if (!BUCKETS[bucket] && !Object.values(BUCKETS).includes(bucket)) {
    throw new Error(`Unknown bucket: ${bucket}`);
  }
  const ext = (file.name.split('.').pop() || 'jpg').toLowerCase();
  const name = `${crypto.randomUUID()}.${ext}`;
  const path = folder ? `${folder}/${name}` : name;

  const { error } = await sb.storage.from(bucket).upload(path, file, {
    cacheControl: '31536000',
    upsert: false,
    contentType: file.type || undefined
  });
  if (error) throw error;

  const { data } = sb.storage.from(bucket).getPublicUrl(path);
  return { url: data.publicUrl, path };
}

export async function deleteImage(bucket, path) {
  const { error } = await sb.storage.from(bucket).remove([path]);
  if (error) throw error;
}

/** Reads natural dimensions so product_images can store width/height. */
export function imageSize(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      resolve({ width: img.naturalWidth, height: img.naturalHeight });
      URL.revokeObjectURL(url);
    };
    img.onerror = () => { resolve({ width: null, height: null }); URL.revokeObjectURL(url); };
    img.src = url;
  });
}

/* ---------------- misc ---------------- */

export function slugify(text) {
  return String(text)
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}
