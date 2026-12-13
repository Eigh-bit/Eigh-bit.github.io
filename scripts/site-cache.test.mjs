import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildPrecache } from './site-cache.mjs';

async function fixture(files) {
  const dir = await mkdtemp(path.join(tmpdir(), 'site-cache-'));
  for (const [name, body] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await writeFile(path.join(dir, name), body);
  }
  return dir;
}

const site = {
  'index.html': '<h1>home</h1>',
  'bookshelf/index.html': '<h1>shelf</h1>',
  '_astro/app.Ab12.js': 'js',
  '_astro/page.Cd34.css': 'css',
  '_astro/serif.Ef56.woff2': 'font',
  'navigation.css': 'nav',
  'ocean-transit.js': 'transit',
  'favicon.svg': '<svg/>',
  'media/ocean-background.webp': 'sea',
  'media/tarot/moon.webp': 'moon',
  'media/persona-3-background.mp4': 'video',
  'media/shelf/db1.webp': 'cover',
  'media/shelf/thumbs/db1.webp': 'thumb',
  'media/shelf/thumbs/list.json': '[]',
  'media/README.md': 'notes',
  'fonts/noto-serif-sc-OFL.txt': 'licence',
  'academic/index.html': 'jekyll',
  'sw.js': 'worker',
};

test('lists pages first, then styles and scripts, then the rest', async () => {
  const dir = await fixture(site);
  try {
    const { files } = await buildPrecache(dir);
    assert.deepEqual(files, [
      './',
      'bookshelf/',
      '_astro/page.Cd34.css',
      'navigation.css',
      '_astro/app.Ab12.js',
      'ocean-transit.js',
      '_astro/serif.Ef56.woff2',
      'favicon.svg',
      'media/ocean-background.webp',
      'media/tarot/moon.webp',
    ]);
    assert.deepEqual(JSON.parse(await readFile(path.join(dir, 'sw-precache.json'), 'utf8')).files, files);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('the version changes with any listed file and only with them', async () => {
  const dir = await fixture(site);
  try {
    const first = (await buildPrecache(dir)).version;
    assert.match(first, /^[0-9a-f]{12}$/);
    await writeFile(path.join(dir, 'media/shelf/db1.webp'), 'another cover');
    assert.equal((await buildPrecache(dir)).version, first);
    await writeFile(path.join(dir, 'bookshelf/index.html'), '<h1>shelf, edited</h1>');
    assert.notEqual((await buildPrecache(dir)).version, first);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('leaves out files too large to keep on every device', async () => {
  const dir = await fixture({ ...site, 'media/huge.webp': Buffer.alloc(1_200_000) });
  try {
    const { files } = await buildPrecache(dir);
    assert.equal(files.includes('media/huge.webp'), false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
