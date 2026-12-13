// The list of files the service worker (public/sw.js) keeps on the device
// so that moving between pages never waits on the network: every page of
// this site and the styles, scripts, fonts and images they use. Written to
// dist/sw-precache.json after each build, with a version that changes
// whenever a listed file does.
//
// Left out: the academic site (built separately, cached as visited), the
// bookshelf covers (sw.js keeps those itself), videos, and anything over
// 1 MB.

import { createHash } from 'node:crypto';
import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MAX_BYTES = 1_000_000;
const SKIP_DIRS = new Set(['academic', 'media/shelf']);
const KEEP = /\.(html|css|js|woff2|svg|webp|png|jpe?g|avif|ico)$/;
const SKIP_FILES = new Set(['sw.js']);

// Pages, then what blocks the first paint, then fonts and images.
const rank = (file) => (file.endsWith('.html') ? 0 : file.endsWith('.css') ? 1 : file.endsWith('.js') ? 2 : file.endsWith('.woff2') ? 3 : 4);

async function walk(root, dir = '') {
  const out = [];
  for (const entry of await readdir(path.join(root, dir), { withFileTypes: true })) {
    const name = dir ? `${dir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(name)) out.push(...await walk(root, name));
    } else if (KEEP.test(entry.name) && !SKIP_FILES.has(name)) {
      out.push(name);
    }
  }
  return out;
}

/**
 * @param {string} dist the built site
 * @returns {Promise<{ version: string, files: string[] }>} files relative to
 *   the site root, pages as their folder ("./", "bookshelf/")
 */
export async function buildPrecache(dist) {
  const found = [];
  for (const file of await walk(dist)) {
    if ((await stat(path.join(dist, file))).size <= MAX_BYTES) found.push(file);
  }
  found.sort((a, b) => rank(a) - rank(b) || (a === 'index.html' ? -1 : b === 'index.html' ? 1 : a.localeCompare(b)));

  const hash = createHash('sha1');
  for (const file of found) hash.update(file).update('\0').update(await readFile(path.join(dist, file)));
  const version = hash.digest('hex').slice(0, 12);

  const files = found.map((file) => (file.endsWith('index.html') ? file.slice(0, -'index.html'.length) || './' : file));
  await writeFile(path.join(dist, 'sw-precache.json'), JSON.stringify({ version, files }));
  return { version, files };
}

/** Astro integration: write the list after each build. */
export default function siteCache() {
  return {
    name: 'site-cache',
    hooks: {
      'astro:build:done': async ({ dir, logger }) => {
        const { version, files } = await buildPrecache(fileURLToPath(dir));
        logger.info(`${files.length} files for the service worker, version ${version}`);
      },
    },
  };
}
