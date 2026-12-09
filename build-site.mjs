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
import { cp, mkdir, rm, readdir, stat } from 'node:fs/promises';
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

console.log(`build-site: ${pages.length} pages + _headers + ${DIRS.join(', ')} -> dist/`);
