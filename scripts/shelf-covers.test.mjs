import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { buildCoverIndex } from './shelf-covers.mjs';

const cover = (r, g, b) => sharp({ create: { width: 240, height: 340, channels: 3, background: { r, g, b } } }).webp().toBuffer();

async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), 'shelf-covers-'));
  const sourceDir = path.join(root, 'shelf');
  const thumbDir = path.join(sourceDir, 'thumbs');
  await mkdir(thumbDir, { recursive: true });
  await writeFile(path.join(sourceDir, 'a.webp'), await cover(200, 40, 40));
  await writeFile(path.join(sourceDir, 'b.webp'), await cover(40, 40, 200));
  await writeFile(path.join(thumbDir, 'gone.webp'), await cover(0, 0, 0));
  const indexFile = path.join(root, 'shelf-covers.json');
  return { root, sourceDir, thumbDir, indexFile };
}

test('builds small thumbs, blurred stand-ins and a warm-up list', async () => {
  const dirs = await fixture();
  try {
    const { index, list } = await buildCoverIndex({ ...dirs, order: ['media/shelf/b.webp'] });

    assert.deepEqual(Object.keys(index).sort(), ['media/shelf/a.webp', 'media/shelf/b.webp']);
    for (const entry of Object.values(index)) {
      assert.match(entry.v, /^[0-9a-f]{8}$/);
      assert.match(entry.ph, /^data:image\/webp;base64,/);
      assert.ok(entry.ph.length < 400, `stand-in too large: ${entry.ph.length}`);
    }
    const meta = await sharp(await readFile(path.join(dirs.thumbDir, 'a.webp'))).metadata();
    assert.equal(meta.width, 180);

    // Shelf order first, so the covers seen first are warmed first.
    assert.deepEqual(list, [`b.webp?v=${index['media/shelf/b.webp'].v}`, `a.webp?v=${index['media/shelf/a.webp'].v}`]);
    assert.deepEqual(JSON.parse(await readFile(path.join(dirs.thumbDir, 'list.json'), 'utf8')), list);
    assert.deepEqual(JSON.parse(await readFile(dirs.indexFile, 'utf8')), index);
    assert.equal(existsSync(path.join(dirs.thumbDir, 'gone.webp')), false);
  } finally {
    await rm(dirs.root, { recursive: true, force: true });
  }
});

test('reuses unchanged thumbs and re-versions a replaced cover', async () => {
  const dirs = await fixture();
  try {
    const first = await buildCoverIndex(dirs);
    const before = (await stat(path.join(dirs.thumbDir, 'a.webp'))).mtimeMs;
    await writeFile(path.join(dirs.sourceDir, 'b.webp'), await cover(40, 200, 40));
    await new Promise((resolve) => setTimeout(resolve, 20));

    const second = await buildCoverIndex(dirs);
    assert.equal(second.index['media/shelf/a.webp'].v, first.index['media/shelf/a.webp'].v);
    assert.equal((await stat(path.join(dirs.thumbDir, 'a.webp'))).mtimeMs, before);
    assert.notEqual(second.index['media/shelf/b.webp'].v, first.index['media/shelf/b.webp'].v);
  } finally {
    await rm(dirs.root, { recursive: true, force: true });
  }
});

test('an unreadable cover is left out instead of failing the build', async () => {
  const dirs = await fixture();
  try {
    await writeFile(path.join(dirs.sourceDir, 'broken.webp'), 'not an image');
    const { index } = await buildCoverIndex(dirs);
    assert.equal(index['media/shelf/broken.webp'], undefined);
    assert.ok(index['media/shelf/a.webp']);
  } finally {
    await rm(dirs.root, { recursive: true, force: true });
  }
});
