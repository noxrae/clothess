/* ------------------------------------------------------------------
   Supabase client + auth helpers.
   One client for the whole app; every page imports from here.
------------------------------------------------------------------- */
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.47.10/+esm';
import { SUPABASE_URL, SUPABASE_KEY, BUCKETS } from './config.js';

export const sb = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true
  }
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
    .select('id, full_name, phone, role')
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
 * Guard for admin pages. Redirects to the login page unless the signed-in
 * user has role admin or staff. The real enforcement is row level
 * security in Postgres — this only avoids showing a broken screen.
 */
export async function requireAdmin(loginUrl = 'login.html') {
  const profile = await currentProfile();
  if (!profile) {
    location.replace(`${loginUrl}?next=${encodeURIComponent(location.pathname.split('/').pop())}`);
    return null;
  }
  if (profile.role !== 'admin' && profile.role !== 'staff') {
    document.body.innerHTML =
      '<div class="guard">' +
      '<h1>Not authorised</h1>' +
      `<p>You are signed in as <strong>${escapeHtml(profile.email || '')}</strong>, ` +
      'but that account does not have the admin role.</p>' +
      '<p class="guard__hint">Run this in the Supabase SQL editor, then reload:<br>' +
      `<code>update profiles set role = 'admin' where id = '${profile.id}';</code></p>` +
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
