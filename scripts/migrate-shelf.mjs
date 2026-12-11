// One-off: turn the imported shelf entries (one state/rating/notes per work)
// into per-round records. Safe to re-run: already-migrated entries pass
// through unchanged.
//   node scripts/migrate-shelf.mjs

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const UNITS = { Episode: '集', Page: '页' };

export function migrateItem(old) {
  if (Array.isArray(old.rounds)) return old;
  const { state, rating, date, progress, notes, ...rest } = old;
  const round = {
    state,
    start: state === 'done' ? null : date,
    end: state === 'done' ? date : null,
    rating: rating ?? null,
    progress: progress ? { value: progress.value, all: progress.all ?? null, unit: UNITS[progress.unit] ?? progress.unit } : null,
    notes: (notes ?? []).map((note, index) => ({ id: `n${index + 1}`, text: note.text, ref: note.ref ?? null, date: note.date })),
  };
  return { ...rest, rounds: [round], updated: date };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const dir = new URL('../src/data/', import.meta.url);
  const read = (name) => (existsSync(new URL(name, dir)) ? JSON.parse(readFileSync(new URL(name, dir), 'utf8')) : []);
  const items = [...read('shelf-extra.json'), ...read('shelf.json')]
    .map(migrateItem)
    .sort((a, b) => b.updated.localeCompare(a.updated));
  writeFileSync(new URL('shelf.json', dir), `${JSON.stringify(items, null, 1)}\n`);
  console.log(`migrated ${items.length} entries`);
}
