import test from 'node:test';
import assert from 'node:assert/strict';
import type { ShelfItem } from './types.ts';
import {
  addNote, createItem, current, deleteNote, editNote, formatFor, roundLabel, setProgress,
  setProgressTotal, setRating, setState, setTags, updateDetails,
} from './model.ts';

const today = '2026-12-11';

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

const make = (round: Partial<ShelfItem['rounds'][number]> = {}, extra: Partial<ShelfItem> = {}): ShelfItem => deepFreeze({
  id: 'db1', title: '四叠半神话大系', category: 'anime', format: 'series', year: 2010, aka: [], creators: [], cast: [],
  press: null, length: 11, genres: [], tags: [], source: null, cover: null, updated: '2026-08-09',
  rounds: [{ state: 'done', start: null, end: '2026-08-09', rating: 4, progress: null, notes: [], ...round }],
  ...extra,
});

test('roundLabel counts in Chinese', () => {
  assert.deepEqual([0, 1, 2, 9, 10].map(roundLabel), ['一刷', '二刷', '三刷', '十刷', '第11刷']);
});

test('done → doing starts round two', () => {
  const base = make();
  const next = setState(base, 'doing', today);
  assert.equal(next.rounds.length, 2);
  assert.deepEqual(next.rounds[0], base.rounds[0]);
  assert.deepEqual(current(next), {
    state: 'doing', start: today, end: null, rating: null, progress: { value: 0, all: 11, unit: '集' }, notes: [],
  });
});

test('done → wish starts a new round', () => {
  const next = setState(make(), 'wish', today);
  assert.equal(next.rounds.length, 2);
  assert.equal(current(next).state, 'wish');
  assert.equal(current(next).start, null);
});

test('wish → doing keeps one round', () => {
  const next = setState(make({ state: 'wish', end: null, rating: null }), 'doing', today);
  assert.equal(next.rounds.length, 1);
  assert.equal(current(next).state, 'doing');
  assert.equal(current(next).start, today);
  assert.deepEqual(current(next).progress, { value: 0, all: 11, unit: '集' });
});

test('doing → done sets end and keeps rating', () => {
  const next = setState(make({ state: 'doing', end: null, rating: 3.5 }), 'done', today);
  assert.equal(next.rounds.length, 1);
  assert.equal(current(next).end, today);
  assert.equal(current(next).rating, 3.5);
});

test('same state is a no-op', () => {
  const base = make();
  assert.equal(setState(base, 'done', today), base);
});

test('progress to total completes', () => {
  const base = make({ state: 'doing', end: null, progress: { value: 3, all: 12, unit: '集' } });
  const next = setProgress(base, 12, today);
  assert.equal(current(next).state, 'done');
  assert.equal(current(next).end, today);
  assert.equal(current(next).progress?.value, 12);
});

test('progress clamps', () => {
  const base = make({ state: 'doing', end: null, progress: { value: 3, all: 12, unit: '集' } });
  assert.equal(current(setProgress(base, -3, today)).progress?.value, 0);
  const over = setProgress(base, 99, today);
  assert.equal(current(over).progress?.value, 12);
  assert.equal(current(over).state, 'done');
});

test('progress without total never completes', () => {
  const base = make({ state: 'doing', end: null, progress: { value: 0, all: null, unit: '集' } });
  const next = setProgress(base, 5, today);
  assert.equal(current(next).progress?.value, 5);
  assert.equal(current(next).state, 'doing');
});

test('setting progress on a wish moves it to doing', () => {
  const next = setProgress(make({ state: 'wish', end: null, rating: null }), 2, today);
  assert.equal(current(next).state, 'doing');
  assert.equal(current(next).progress?.value, 2);
  assert.equal(next.rounds.length, 1);
});

test('setProgressTotal sets total and unit, clamping value', () => {
  const base = make({ state: 'doing', end: null, progress: { value: 30, all: null, unit: '集' } });
  const next = setProgressTotal(base, 20, '页', today);
  assert.deepEqual(current(next).progress, { value: 20, all: 20, unit: '页' });
  assert.equal(current(next).state, 'doing');
});

test('rating rounds to half', () => {
  assert.equal(current(setRating(make(), 3.26, today)).rating, 3.5);
  assert.equal(current(setRating(make(), 0, today)).rating, null);
  assert.equal(current(setRating(make(), null, today)).rating, null);
  assert.equal(current(setRating(make(), 9, today)).rating, 5);
  assert.equal(current(setRating(make(), 0.1, today)).rating, 0.5);
});

test('notes get unique ids across rounds', () => {
  let item = make({ notes: [{ id: 'n1', text: 'a', ref: null, date: '2026-01-01' }] });
  item = setState(item, 'doing', today);
  item = addNote(item, 'b', '第3集', today);
  item = addNote(item, 'c', null, today);
  assert.deepEqual(current(item).notes.map((note) => note.id), ['n2', 'n3']);
  assert.deepEqual(current(item).notes[0], { id: 'n2', text: 'b', ref: '第3集', date: today });
});

test('editNote and deleteNote touch only the matching id, in any round', () => {
  let item = make({ notes: [{ id: 'n1', text: 'a', ref: null, date: '2026-01-01' }] });
  item = setState(item, 'doing', today);
  item = addNote(item, 'b', null, today);
  const edited = editNote(item, 'n1', 'A!', today);
  assert.equal(edited.rounds[0].notes[0].text, 'A!');
  assert.equal(current(edited).notes[0].text, 'b');
  const removed = deleteNote(edited, 'n2', today);
  assert.equal(current(removed).notes.length, 0);
  assert.equal(removed.rounds[0].notes.length, 1);
});

test('blank notes are ignored', () => {
  const base = make();
  assert.equal(addNote(base, '   ', null, today), base);
});

test('setTags trims and dedupes', () => {
  assert.deepEqual(setTags(make(), [' 童年 ', '童年', '', '恋爱'], today).tags, ['童年', '恋爱']);
});

test('updateDetails patches only given fields', () => {
  const next = updateDetails(make(), { title: 'New', year: 2011 }, today);
  assert.equal(next.title, 'New');
  assert.equal(next.year, 2011);
  assert.equal(next.category, 'anime');
});

test('updateDetails derives format from a new category', () => {
  assert.equal(updateDetails(make(), { category: 'game' }, today).format, 'game');
});

test('only state entry, rewatch and rating advance updated', () => {
  const doing = make({ state: 'doing', end: null, rating: 3, progress: { value: 0, all: 11, unit: '集' } });
  const done = make({ state: 'done', end: '2026-08-09', rating: 4 });
  const wish = make({ state: 'wish', end: null, rating: null });

  // Actions that should advance updated: rewatch, entering doing/done, re-rating.
  for (const next of [
    setState(done, 'doing', today),
    setState(done, 'wish', today),
    setState(doing, 'done', today),
    setState(wish, 'doing', today),
    setState(wish, 'done', today),
    setRating(done, 5, today),
    setProgress(doing, 11, today),
  ]) assert.equal(next.updated, today);

  // Actions that should keep updated unchanged: tags, notes, progress ticks, total, reopen, details, clearing rating.
  const noted = addNote(done, 'x', null, today);
  for (const next of [
    noted,
    editNote(noted, noted.rounds[0].notes[0].id, 'y', today),
    deleteNote(noted, noted.rounds[0].notes[0].id, today),
    setTags(done, ['a'], today),
    setProgress(doing, 1, today),
    setProgressTotal(doing, 5, '集', today),
    setState(doing, 'wish', today),
    setRating(done, null, today),
    updateDetails(done, { cleared: true }, today),
  ]) assert.equal(next.updated, '2026-08-09');

  // Re-applying the exact same rating is a no-op.
  assert.equal(setRating(done, 4, today), done);
});

test('formatFor maps categories', () => {
  assert.deepEqual(
    (['anime', 'tv', 'variety', 'movie', 'book', 'comic', 'game'] as const).map(formatFor),
    ['series', 'series', 'series', 'film', 'print', 'print', 'game'],
  );
});

test('createItem derives format and defaults', () => {
  const item = createItem({
    id: 'm1', title: 'Elden Ring', category: 'game', year: 2022, aka: [], creators: [], cast: [],
    press: null, length: null, genres: [], source: null, cover: null,
  }, 'doing', today);
  assert.equal(item.format, 'game');
  assert.deepEqual(item.rounds, [{
    state: 'doing', start: today, end: null, rating: null, progress: { value: 0, all: null, unit: '小时' }, notes: [],
  }]);
  assert.deepEqual(item.tags, []);
  assert.equal(item.updated, today);
});

test('createItem done sets end, film progress is percent', () => {
  const done = createItem({
    id: 'm2', title: 'Film', category: 'movie', year: null, aka: [], creators: [], cast: [],
    press: null, length: null, genres: [], source: null, cover: null,
  }, 'done', today);
  assert.equal(current(done).end, today);
  const doing = setState(done, 'doing', today);
  assert.deepEqual(current(doing).progress, { value: 0, all: 100, unit: '%' });
});

test('reopen undoes a finish without starting a new round', async () => {
  const { reopen, setProgress } = await import('./model.ts');
  const base = {
    id: 'x', title: 'x', category: 'anime', format: 'series', year: null, aka: [], creators: [], cast: [], press: null,
    length: 12, genres: [], tags: [], source: null, cover: null, updated: '2026-01-01',
    rounds: [{ state: 'doing', start: '2026-01-01', end: null, rating: null, progress: { value: 11, all: 12, unit: '集' }, notes: [] }],
  } as import('./types.ts').ShelfItem;
  const done = setProgress(base, 12, '2026-02-01');
  assert.equal(done.rounds.at(-1)!.state, 'done');
  const back = reopen(done, '2026-02-01');
  assert.equal(back.rounds.length, 1);
  assert.equal(back.rounds[0].state, 'doing');
  assert.equal(back.rounds[0].end, null);
  assert.equal(back.rounds[0].progress!.value, 12);
  assert.equal(reopen(base, '2026-02-01'), base);
});
