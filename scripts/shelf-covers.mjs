// Shelf covers for a fast first paint. From each 240 px cover under
// public/media/shelf/ this makes a 180 px thumb for the grid (thumbs/), a
// tiny blurred stand-in inlined into the page, and thumbs/list.json, which
// the service worker (public/sw.js) uses to keep every thumb on the device.
// Thumbs are versioned by the cover's content, so a cached one never goes
// stale. All of it is generated at dev start and build; none is committed.

import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

// Part of each thumb's version: bump it when the thumb settings change, so
// every thumb is rebuilt and devices fetch the new ones. Stand-ins are
// recomputed on every run, so their settings need no bump.
const THUMB_RECIPE = 'thumb180q72';
const THUMB_WIDTH = 180;
const THUMB_QUALITY = 72;
// Inlined for all 400+ covers, so as small as still reads as the cover.
const STAND_IN_WIDTH = 6;
const STAND_IN_QUALITY = 30;

async function readJson(file, fallback) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return fallback;
  }
}

/**
 * @param {{ sourceDir: string, thumbDir: string, indexFile: string, keyPrefix?: string, order?: string[] }} options
 *   order: cover paths in shelf order; the warm-up list follows it.
 * @returns {Promise<{ index: Record<string, { v: string, ph: string }>, list: string[] }>}
 */
export async function buildCoverIndex({ sourceDir, thumbDir, indexFile, keyPrefix = 'media/shelf/', order = [] }) {
  await mkdir(thumbDir, { recursive: true });
  const previous = await readJson(indexFile, {});
  const names = (await readdir(sourceDir, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && entry.name.endsWith('.webp'))
    .map((entry) => entry.name)
    .sort();

  const index = {};
  const queue = [...names];
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let name = queue.shift(); name; name = queue.shift()) {
      const key = keyPrefix + name;
      const source = await readFile(path.join(sourceDir, name));
      const v = createHash('sha1').update(THUMB_RECIPE).update(source).digest('hex').slice(0, 8);
      const thumb = path.join(thumbDir, name);
      try {
        if (previous[key]?.v !== v || !existsSync(thumb)) {
          await writeFile(thumb, await sharp(source).resize(THUMB_WIDTH).webp({ quality: THUMB_QUALITY }).toBuffer());
        }
        const standIn = await sharp(source).resize(STAND_IN_WIDTH).webp({ quality: STAND_IN_QUALITY }).toBuffer();
        index[key] = { v, ph: `data:image/webp;base64,${standIn.toString('base64')}` };
      } catch {
        // A cover sharp cannot read keeps working as the full-size file.
        await rm(thumb, { force: true });
      }
    }
  }));

  // Drop thumbs whose cover is gone.
  for (const name of await readdir(thumbDir)) {
    if (name.endsWith('.webp') && !index[keyPrefix + name]) await rm(path.join(thumbDir, name), { force: true });
  }

  const sorted = Object.fromEntries(Object.keys(index).sort().map((key) => [key, index[key]]));
  const keys = [...new Set([...order.filter((key) => sorted[key]), ...Object.keys(sorted)])];
  const list = keys.map((key) => `${key.slice(keyPrefix.length)}?v=${sorted[key].v}`);
  await writeFile(path.join(thumbDir, 'list.json'), JSON.stringify(list));
  await writeFile(indexFile, JSON.stringify(sorted));
  return { index: sorted, list };
}

/** Astro integration: refresh the covers before dev and build. */
export default function shelfCovers() {
  return {
    name: 'shelf-covers',
    hooks: {
      'astro:config:setup': async ({ config, logger }) => {
        const root = fileURLToPath(config.root);
        const shelf = await readJson(path.join(root, 'src/data/shelf.json'), []);
        const order = shelf
          .slice()
          .sort((a, b) => String(b.updated).localeCompare(String(a.updated)))
          .map((item) => item.cover)
          .filter(Boolean);
        const started = Date.now();
        const { list } = await buildCoverIndex({
          sourceDir: path.join(root, 'public/media/shelf'),
          thumbDir: path.join(root, 'public/media/shelf/thumbs'),
          indexFile: path.join(root, 'src/data/shelf-covers.json'),
          order,
        });
        logger.info(`${list.length} shelf thumbs ready in ${Date.now() - started} ms`);
      },
    },
  };
}
