// Serialisable edits. The page records each edit as an Op, applies it at
// once, and the save queue replays the same ops onto the latest copy of
// shelf.json before committing, so edits from two devices both survive.

import type { ShelfItem, State, Unit } from './types.ts';
import {
  addNote, deleteNote, editNote, reopen, setProgress, setProgressTotal, setRating, setState, setTags, updateDetails,
  type DetailsPatch,
} from './model.ts';

export type Op =
  | { kind: 'state'; id: string; to: State; at: string }
  | { kind: 'reopen'; id: string; at: string }
  | { kind: 'progress'; id: string; value: number; at: string }
  | { kind: 'total'; id: string; all: number | null; unit: Unit; at: string }
  | { kind: 'rating'; id: string; rating: number | null; at: string }
  | { kind: 'note-add'; id: string; text: string; ref: string | null; at: string }
  | { kind: 'note-edit'; id: string; noteId: string; text: string; at: string }
  | { kind: 'note-delete'; id: string; noteId: string; at: string }
  | { kind: 'tags'; id: string; tags: string[]; at: string }
  | { kind: 'details'; id: string; patch: Record<string, unknown>; at: string }
  | { kind: 'create'; item: ShelfItem }
  | { kind: 'delete'; id: string };

const DETAIL_KEYS = ['title', 'category', 'format', 'year', 'aka', 'creators', 'cast', 'press', 'length', 'genres', 'source', 'cover'] as const;

function cleanPatch(patch: Record<string, unknown>): DetailsPatch {
  const out: Record<string, unknown> = {};
  for (const key of DETAIL_KEYS) if (key in patch) out[key] = patch[key];
  return out as DetailsPatch;
}

function edit(item: ShelfItem, op: Exclude<Op, { kind: 'create' | 'delete' }>): ShelfItem {
  switch (op.kind) {
    case 'state': return setState(item, op.to, op.at);
    case 'reopen': return reopen(item, op.at);
    case 'progress': return setProgress(item, op.value, op.at);
    case 'total': return setProgressTotal(item, op.all, op.unit, op.at);
    case 'rating': return setRating(item, op.rating, op.at);
    case 'note-add': return addNote(item, op.text, op.ref, op.at);
    case 'note-edit': return editNote(item, op.noteId, op.text, op.at);
    case 'note-delete': return deleteNote(item, op.noteId, op.at);
    case 'tags': return setTags(item, op.tags, op.at);
    case 'details': return updateDetails(item, cleanPatch(op.patch), op.at);
  }
}

/** Apply one op. Ops on an unknown id leave the list unchanged. */
export function applyOp(items: ShelfItem[], op: Op): ShelfItem[] {
  if (op.kind === 'create') {
    return items.some((item) => item.id === op.item.id) ? items : [op.item, ...items];
  }
  if (op.kind === 'delete') return items.filter((item) => item.id !== op.id);
  const index = items.findIndex((item) => item.id === op.id);
  if (index < 0) return items;
  const next = items.slice();
  next[index] = edit(items[index], op);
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
const SQUASHABLE = new Set<Op['kind']>(['progress', 'rating', 'tags', 'total']);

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
