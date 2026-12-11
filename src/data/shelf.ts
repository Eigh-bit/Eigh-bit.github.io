// The bookshelf: everything I have watched, read or played.
// shelf.json is the single source of truth. It was imported once from my old
// 书影音 app (scripts/import-shelf.py, scripts/migrate-shelf.mjs) and is now
// edited from the page itself, which commits it back through the GitHub API.

import data from './shelf.json';
import type { ShelfItem } from '../lib/shelf/types';

export type { Category, Format, Note, Progress, Round, ShelfItem, State, Unit } from '../lib/shelf/types';
export { sections, stateLabel, type ShelfSection } from '../lib/shelf/catalog';
export { current } from '../lib/shelf/model';

export const shelf: ShelfItem[] = (data as ShelfItem[])
  .slice()
  .sort((a, b) => b.updated.localeCompare(a.updated));
