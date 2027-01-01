// Serialisable edits. The page records each edit as an Op, applies it at
// once, and the save queue replays the same ops onto the latest copy of
// shelf.json before committing, so edits from two devices both survive.
//
// A replay can meet a shelf that already has the op (a commit that landed
// but whose reply was lost, or a second tab) or one another device moved on
// (a work finished elsewhere). So ops say what they assumed: `rounds` is the
// round count when the edit was made, `from` the state it was made from.
// An op whose assumption no longer holds is dropped, and every op is safe to
// apply twice.

import type { ShelfItem, State, Unit } from './types.ts';
import {
  addNote, current, deleteNote, editNote, reopen, setProgress, setProgressTotal, setRating, setState, setTags, updateDetails,
  type DetailsPatch,
} from './model.ts';

export type Op =
  | { kind: 'state'; id: string; to: State; from?: State; rounds?: number; at: string }
  | { kind: 'reopen'; id: string; rounds?: number; at: string }
  | { kind: 'progress'; id: string; value: number; rounds?: number; at: string }
  | { kind: 'total'; id: string; all: number | null; unit: Unit; rounds?: number; at: string }
  | { kind: 'rating'; id: string; rating: number | null; rounds?: number; at: string }
  | { kind: 'note-add'; id: string; noteId?: string; text: string; ref: string | null; at: string }
  | { kind: 'note-edit'; id: string; noteId: string; text: string; at: string }
  | { kind: 'note-delete'; id: string; noteId: string; at: string }
  | { kind: 'tags'; id: string; add: string[]; remove: string[]; at: string }
  | { kind: 'details'; id: string; patch: Record<string, unknown>; at: string }
  | { kind: 'create'; item: ShelfItem }
  | { kind: 'delete'; id: string };

const DETAIL_KEYS = ['title', 'category', 'format', 'year', 'aka', 'creators', 'cast', 'press', 'length', 'genres', 'source', 'cover', 'platform', 'platformName', 'cleared'] as const;

function cleanPatch(patch: Record<string, unknown>): DetailsPatch {
  const out: Record<string, unknown> = {};
  for (const key of DETAIL_KEYS) if (key in patch) out[key] = patch[key];
  return out as DetailsPatch;
}

type EditOp = Exclude<Op, { kind: 'create' | 'delete' }>;

/** True when the shelf no longer looks the way it did when the op was made. */
function stale(item: ShelfItem, op: EditOp): boolean {
  if ('rounds' in op && op.rounds !== undefined && item.rounds.length !== op.rounds) return true;
  const state = current(item).state;
  if (op.kind === 'state') return state === op.to || (op.from !== undefined && state !== op.from);
  // Progress is only edited on an unfinished round.
  if (op.kind === 'progress') return state === 'done';
  return false;
}

function edit(item: ShelfItem, op: EditOp): ShelfItem {
  if (stale(item, op)) return item;
  switch (op.kind) {
    case 'state': return setState(item, op.to, op.at);
    case 'reopen': return reopen(item, op.at);
    case 'progress': return setProgress(item, op.value, op.at);
    case 'total': return setProgressTotal(item, op.all, op.unit, op.at);
    case 'rating': return setRating(item, op.rating, op.at);
    case 'note-add': return addNote(item, op.text, op.ref, op.at, op.noteId);
    case 'note-edit': return editNote(item, op.noteId, op.text, op.at);
    case 'note-delete': return deleteNote(item, op.noteId, op.at);
    case 'tags': {
      const removed = new Set(op.remove);
      return setTags(item, [...item.tags.filter((tag) => !removed.has(tag)), ...op.add], op.at);
    }
    case 'details': return updateDetails(item, cleanPatch(op.patch), op.at);
  }
}

/** True when an edit should move the work ahead of older or same-day entries. */
function bumpsOrder(prev: ShelfItem, next: ShelfItem, op: EditOp): boolean {
  if (next === prev) return false;
  if (next.updated !== prev.updated) return true;
  if (op.kind === 'rating') return current(next).rating !== null;
  if (op.kind === 'state') {
    if (next.rounds.length > prev.rounds.length) return true;
    const to = current(next).state;
    const from = current(prev).state;
    if (prev.format === 'game') return from === 'wish' && to !== 'wish';
    return to === 'done' || (from === 'wish' && to === 'doing');
  }
  if (op.kind === 'progress') return current(next).state !== current(prev).state;
  return false;
}

/** Apply one op. Ops on an unknown id leave the list unchanged. */
export function applyOp(items: ShelfItem[], op: Op): ShelfItem[] {
  if (op.kind === 'create') {
    return items.some((item) => item.id === op.item.id) ? items : [op.item, ...items];
  }
  if (op.kind === 'delete') return items.filter((item) => item.id !== op.id);
  const index = items.findIndex((item) => item.id === op.id);
  if (index < 0) return items;
  const prev = items[index];
  const updated = edit(prev, op);
  if (updated === prev) return items;
  if (bumpsOrder(prev, updated, op)) {
    return [updated, ...items.slice(0, index), ...items.slice(index + 1)];
  }
  const next = items.slice();
  next[index] = updated;
  return next;
}

/** Apply ops in order, then sort by `updated`, newest first (stable). */
export function applyOps(items: ShelfItem[], ops: Op[]): ShelfItem[] {
  return ops
    .reduce(applyOp, items)
    .map((item, index) => ({ item, index }))
    .sort((a, b) => b.item.updated.localeCompare(a.item.updated) || a.index - b.index)
    .map(({ item }) => item);
}

/** Ops where only the last of a run on the same item matters. */
const SQUASHABLE = new Set<Op['kind']>(['progress', 'rating', 'total']);

/**
 * Collapse consecutive runs of the same squashable kind on the same item to
 * their last op (a slider drag becomes one change). Anything else breaks a
 * run, so order-sensitive ops keep their meaning.
 */
export function coalesce(ops: Op[]): Op[] {
  const out: Op[] = [];
  for (const op of ops) {
    const last = out[out.length - 1];
    if (last && SQUASHABLE.has(op.kind) && last.kind === op.kind && 'id' in last && 'id' in op && last.id === op.id) {
      out[out.length - 1] = op;
    } else {
      out.push(op);
    }
  }
  return out;
}
