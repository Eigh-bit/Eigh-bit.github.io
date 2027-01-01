// Pure edits on a shelf item. Every function returns a new item (never
// mutates). Only adding, starting a new round / moving to active or done,
// or setting a rating advances `updated`; tag, note, progress, and detail
// edits leave shelf order untouched.

import type { Category, Format, Note, Progress, Round, ShelfItem, State, Unit } from './types.ts';

export const current = (item: ShelfItem): Round => item.rounds[item.rounds.length - 1];

const NUMERALS = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];

/** 0 → 一刷, 1 → 二刷 … 9 → 十刷, then 第11刷. */
export function roundLabel(index: number): string {
  return index < NUMERALS.length ? `${NUMERALS[index]}刷` : `第${index + 1}刷`;
}

export function formatFor(category: Category): Format {
  switch (category) {
    case 'movie': return 'film';
    case 'book':
    case 'comic': return 'print';
    case 'game': return 'game';
    default: return 'series';
  }
}

const UNIT_FOR: Record<Format, Unit> = { series: '集', film: '%', print: '页', game: '小时' };

function freshProgress(item: Pick<ShelfItem, 'format' | 'length'>): Progress {
  const unit = UNIT_FOR[item.format];
  if (unit === '%') return { value: 0, all: 100, unit };
  return { value: 0, all: item.length && item.length > 0 ? item.length : null, unit };
}

function withRound(item: ShelfItem, round: Round, updated = item.updated): ShelfItem {
  return { ...item, rounds: [...item.rounds.slice(0, -1), round], updated };
}

/** Change state, following the round rules. */
export function setState(item: ShelfItem, to: State, today: string): ShelfItem {
  const round = current(item);
  if (round.state === to) return item;
  // Moving a game in or out of the active list is not another playthrough.
  if (item.format === 'game') return withRound(item, {
    ...round, state: to, start: to === 'doing' ? round.start ?? today : round.start,
  }, round.state === 'wish' ? today : item.updated);

  if (round.state === 'done') {
    // Going back to something already finished: a new round.
    const next: Round = {
      state: to,
      start: to === 'doing' ? today : null,
      end: null,
      rating: null,
      progress: to === 'doing' ? freshProgress(item) : null,
      notes: [],
    };
    return { ...item, rounds: [...item.rounds, next], updated: today };
  }

  if (to === 'done') {
    return withRound(item, { ...round, state: 'done', end: today }, today);
  }

  if (to === 'doing') {
    return withRound(item, {
      ...round,
      state: 'doing',
      start: round.start ?? today,
      progress: round.progress ?? freshProgress(item),
    }, today);
  }

  // doing → wish: put it back on the wish list, same round.
  return withRound(item, { ...round, state: 'wish' });
}

/** Move progress; reaching the total finishes the round. */
export function setProgress(item: ShelfItem, value: number, today: string): ShelfItem {
  let next = current(item).state === 'doing' ? item : setState(item, 'doing', today);
  const round = current(next);
  const progress = round.progress ?? freshProgress(next);
  const all = progress.all;
  const clamped = Math.max(0, all ? Math.min(value, all) : value);
  next = withRound(next, { ...round, progress: { ...progress, value: Number.isFinite(clamped) ? clamped : 0 } });
  if (item.format !== 'game' && all && clamped >= all) next = setState(next, 'done', today);
  return next;
}

/** Undo a finish: the current round goes back to doing, keeping its progress. */
export function reopen(item: ShelfItem, today: string): ShelfItem {
  const round = current(item);
  if (round.state !== 'done') return item;
  return withRound(item, { ...round, state: 'doing', end: null, start: round.start ?? today });
}

export function setProgressTotal(item: ShelfItem, all: number | null, unit: Unit, _today: string): ShelfItem {
  const round = current(item);
  const total = all && all > 0 ? all : null;
  const progress = round.progress ?? freshProgress(item);
  const value = total ? Math.min(progress.value, total) : progress.value;
  return withRound(item, { ...round, progress: { value, all: total, unit } });
}

export function setRating(item: ShelfItem, rating: number | null, today: string): ShelfItem {
  const round = current(item);
  const value = !rating || rating <= 0 ? null : Math.min(5, Math.max(0.5, Math.round(rating * 2) / 2));
  if (value === round.rating) return item;
  return withRound(item, { ...round, rating: value }, value === null ? item.updated : today);
}

function nextNoteId(item: ShelfItem): string {
  const max = item.rounds
    .flatMap((round) => round.notes)
    .reduce((top, note) => Math.max(top, Number(note.id.replace(/^n/, '')) || 0), 0);
  return `n${max + 1}`;
}

/** A note id made where the note is written, so two devices never pick the same one. */
export function newNoteId(now = Date.now(), random = Math.random()): string {
  return `n${now.toString(36)}${Math.floor(random * 36 ** 4).toString(36).padStart(4, '0')}`;
}

/** Add a note. With an `id` already on the item, nothing changes (a replayed add). */
export function addNote(item: ShelfItem, text: string, ref: string | null, today: string, id?: string): ShelfItem {
  const body = text.trim();
  if (!body) return item;
  if (id && item.rounds.some((round) => round.notes.some((note) => note.id === id))) return item;
  const note: Note = { id: id ?? nextNoteId(item), text: body, ref: ref?.trim() || null, date: today };
  const round = current(item);
  return withRound(item, { ...round, notes: [...round.notes, note] });
}

function mapNotes(item: ShelfItem, map: (notes: Note[]) => Note[]): ShelfItem {
  return { ...item, rounds: item.rounds.map((round) => ({ ...round, notes: map(round.notes) })) };
}

export function editNote(item: ShelfItem, id: string, text: string, _today: string): ShelfItem {
  const body = text.trim();
  if (!body) return deleteNote(item, id, _today);
  return mapNotes(item, (notes) => notes.map((note) => (note.id === id ? { ...note, text: body } : note)));
}

export function deleteNote(item: ShelfItem, id: string, _today: string): ShelfItem {
  return mapNotes(item, (notes) => notes.filter((note) => note.id !== id));
}

export function setTags(item: ShelfItem, tags: string[], _today: string): ShelfItem {
  const clean = [...new Set(tags.map((tag) => tag.trim()).filter(Boolean))];
  return { ...item, tags: clean };
}

export type DetailsPatch = Partial<Pick<ShelfItem,
  'title' | 'category' | 'format' | 'year' | 'aka' | 'creators' | 'cast' | 'press' | 'length' | 'genres' | 'source' | 'cover' | 'platform' | 'platformName' | 'cleared'>>;

export function updateDetails(item: ShelfItem, patch: DetailsPatch, _today: string): ShelfItem {
  const next = { ...item, ...patch };
  if (patch.category && !patch.format) next.format = formatFor(patch.category);
  return next;
}

export type NewItemFields = Omit<ShelfItem, 'rounds' | 'updated' | 'tags' | 'format'> & { tags?: string[]; format?: Format };

export function createItem(fields: NewItemFields, state: State, today: string): ShelfItem {
  const format = fields.format ?? formatFor(fields.category);
  const base = { ...fields, format, tags: fields.tags ?? [] };
  const round: Round = {
    state,
    start: state === 'wish' ? null : today,
    end: state === 'done' && format !== 'game' ? today : null,
    rating: null,
    progress: state === 'doing' ? freshProgress(base) : null,
    notes: [],
  };
  if (state === 'done') round.start = null;
  return { ...base, rounds: [round], updated: today };
}
