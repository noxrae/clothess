/* Assemble the public site into dist/.
 *
 * Host-neutral on purpose. The output is a plain folder of static
 * files, which is all Cloudflare Pages, Netlify or anything else
 * needs -- so changing host is a change of command, not of project.
 *
 * The repository is not the website. Alongside the pages it holds the
 * database migrations, the Edge Functions, the test suite and the
 * owner's notes -- and publishing a directory means publishing every
 * file in it. db/schema.sql would hand a reader every table name and
 * every row level security policy the shop has; the policies are the
 * thing protecting the data, so there is no reason to post the map.
 * Nothing here is a secret (no key is ever committed), but a smaller
 * public surface is free, and this is where it is taken.
 *
 * So the list below is an allow-list, not a deny-list: a new directory
 * is private until somebody adds it here. That is the safe direction
 * to be wrong in.
 *
 * There is no build step and no dependency -- this only copies -- so it
 * runs the same on a Windows laptop and in Netlify's Linux image.
 *
 *   node build-site.mjs
 */
import { cp, mkdir, rm, readdir, stat, readFile, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const dist = join(root, 'dist');

/* Directories that belong to the public site. Everything else at the
   top level -- db, supabase, tests, docs, demo, prompt.txt -- stays
   out. The policy pages customers read are served from the database
   through page.html?slug=..., not from docs/policies, which holds the
   drafts to paste into the admin. */
const DIRS = ['assets', 'admin'];

/* Netlify copies the publish directory as it finds it, so the build
   starts from nothing each time; a page deleted from the repository
   has to disappear from the site too. */
await rm(dist, { recursive: true, force: true });
await mkdir(dist, { recursive: true });

const pages = (await readdir(root)).filter((f) => f.endsWith('.html'));
if (!pages.includes('index.html')) {
  console.error('build-site: no index.html at the repository root');
  process.exit(1);
}

for (const page of pages) await cp(join(root, page), join(dist, page));

/* Cloudflare Pages reads _headers from the root of the published
   directory, so it has to be copied in rather than left behind. The
   headers are security and caching rules, not decoration: losing this
   file silently would put the stale-module bug back. */
try {
  await cp(join(root, '_headers'), join(dist, '_headers'));
} catch {
  console.error('build-site: _headers is missing — the site would deploy '
    + 'without its security and caching rules');
  process.exit(1);
}

for (const dir of DIRS) {
  try {
    if (!(await stat(join(root, dir))).isDirectory()) throw new Error('not a directory');
  } catch {
    console.error(`build-site: ${dir}/ is missing — the site would deploy broken`);
    process.exit(1);
  }
  await cp(join(root, dir), join(dist, dir), { recursive: true });
}

/* ------------------------------------------------------------------
   robots.txt and the sitemap
------------------------------------------------------------------- */
await cp(join(root, 'robots.txt'), join(dist, 'robots.txt'));

/* The favicon has to sit at the root of the site, not under assets/,
   because a browser that is given no <link rel="icon"> -- an RSS
   reader, a link preview, an old Safari -- asks for /favicon.ico and
   nothing else. Only *.html is copied from the root above, so without
   this line the file would exist in the repository and 404 on the
   live site, which is the bug it was added to fix. */
await cp(join(root, 'favicon.ico'), join(dist, 'favicon.ico'));

/* ------------------------------------------------------------------
   What is actually live.

   The repository being right is not the same as the site being right,
   and there was no way to tell the two apart from outside. A site that
   had quietly stopped deploying served perfectly valid old pages, and
   the only way to notice was to guess at a file that should exist and
   watch it 404 -- which is how eleven commits, one of them a security
   fix, sat undeployed without anyone seeing it.

   So the build says what it built. `curl https://<site>/version.json`
   now answers the question in one request.

   The commit comes from the host's own environment where there is one
   (Netlify sets COMMIT_REF, Cloudflare Pages CF_PAGES_COMMIT_SHA) and
   falls back to asking git. If none of them answer, the stamp still
   goes out saying "unknown" rather than failing a build over a label.
------------------------------------------------------------------- */
async function commitRef() {
  const fromHost = process.env.COMMIT_REF || process.env.CF_PAGES_COMMIT_SHA;
  if (fromHost) return fromHost;
  try {
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const { stdout } = await promisify(execFile)('git', ['rev-parse', 'HEAD'], { cwd: root });
    return stdout.trim();
  } catch {
    return 'unknown';
  }
}

await writeFile(join(dist, 'version.json'), JSON.stringify({
  commit: await commitRef(),
  built_at: new Date().toISOString()
}, null, 2) + '\n');

/* One place says where the shop lives, and it is the same line the
   browser reads, so a canonical link and a sitemap entry can never
   drift apart. Read rather than imported: this script has no bundler
   and config.js is an ES module meant for the browser. */
const config = await readFile(join(root, 'assets/js/config.js'), 'utf8');
const pick = (name) => (config.match(
  new RegExp(`export const ${name} = '([^']+)'`)) || [])[1];
const ORIGIN = pick('SITE_ORIGIN');
const SB_URL = pick('SUPABASE_URL');
const SB_KEY = pick('SUPABASE_KEY');

/* The shop is rendered in the browser, so a crawler that will not run
   JavaScript sees a handful of near-empty pages and no products at
   all. The sitemap is how the products get found regardless -- it is
   not a nicety here, it is the only reliable route in.

   Built from the database at deploy time, with the publishable key,
   which is the same key the browser already carries. */
const STATIC = [
  { loc: '/', priority: '1.0', changefreq: 'daily' },
  { loc: '/shop.html', priority: '0.9', changefreq: 'daily' }
];

/* A sitemap is worth having and not worth failing a deploy over. If
   the database cannot be reached the site still goes out, with the
   pages that do not depend on it, and says so loudly enough to notice.
   Silently shipping a sitemap with the products missing would be the
   worse outcome, so each shortfall is named. */
async function rows(path, label) {
  if (!SB_URL || !SB_KEY) return [];
  try {
    const res = await fetch(`${SB_URL}/rest/v1/${path}`, {
      headers: { apikey: SB_KEY, accept: 'application/json' }
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } catch (err) {
    console.warn(`build-site: could not list ${label} for the sitemap `
      + `(${err.message}) — they will be missing from it`);
    return [];
  }
}

/* The fifth field is the query parameter the page itself reads. It is
   not always "slug": campaign.js takes ?sale=, and writing ?slug= for
   it sent every crawler, and anyone following a search result, to a
   page that answered "No sale chosen". A sitemap full of dead links is
   worse than a short one, so the name is carried here beside the page
   rather than assumed. */
const sources = [
  ['product.html', 'products?select=slug,updated_at&status=eq.active', 'products', '0.8', 'slug'],
  ['campaign.html', 'campaigns?select=slug,updated_at&state=eq.live', 'campaigns', '0.7', 'sale'],
  ['look.html', 'looks?select=slug,updated_at&is_published=is.true', 'looks', '0.6', 'slug'],
  ['page.html', 'pages?select=slug,updated_at&is_published=is.true', 'pages', '0.3', 'slug']
];

const urls = [...STATIC];
for (const [page, query, label, priority, param] of sources) {
  for (const r of await rows(query, label)) {
    if (!r || !r.slug) continue;
    urls.push({
      loc: `/${page}?${param}=${encodeURIComponent(r.slug)}`,
      lastmod: r.updated_at ? String(r.updated_at).slice(0, 10) : null,
      changefreq: 'weekly',
      priority
    });
  }
}

/* & and friends are not legal raw in XML, and every product URL here
   carries a query string. */
const xmlEscape = (v) => String(v).replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));

/* An XML document, so the lines are assembled rather than written as
   one literal: a sitemap with a stray raw & in a product slug is a
   sitemap Google refuses whole. */
const tag = (name, value) => `    <${name}>${xmlEscape(value)}</${name}>`;

const body = urls.map((u) => [
  '  <url>',
  tag('loc', ORIGIN + u.loc),
  ...(u.lastmod ? [tag('lastmod', u.lastmod)] : []),
  tag('changefreq', u.changefreq),
  tag('priority', u.priority),
  '  </url>'
].join('\n'));

const sitemap = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
  ...body,
  '</urlset>',
  ''
].join('\n');

await writeFile(join(dist, 'sitemap.xml'), sitemap);

console.log(`build-site: ${pages.length} pages + _headers + robots.txt + `
  + `sitemap.xml (${urls.length} urls) + ${DIRS.join(', ')} -> dist/`);
