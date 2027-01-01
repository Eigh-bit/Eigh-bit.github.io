import { current, setProgress, setState } from './model.ts';
import type { Op } from './ops.ts';
import type { Progress, ShelfItem } from './types.ts';

// The draft is based on the round that will be active after a pending state change.
export function progressBase(item: ShelfItem, at: string): Progress {
  const active = setState(item, 'doing', at);
  return current(active).progress ?? current(setProgress(active, 0, at)).progress!;
}

export function clampProgress(value: number, all: number | null): number {
  return Math.max(0, all ? Math.min(value, all) : value);
}

export function stepProgress(progress: Progress, direction: number): number {
  const step = progress.unit === '小时' ? 0.5 : 1;
  return clampProgress(progress.value + direction * step, progress.all);
}

export function progressOps(item: ShelfItem, draft: Progress | null, at: string): Op[] {
  if (!draft) return [];
  const base = progressBase(item, at);
  const rounds = item.rounds.length;
  const ops: Op[] = [];
  if (draft.all !== base.all || draft.unit !== base.unit) {
    ops.push({ kind: 'total', id: item.id, all: draft.all, unit: draft.unit, rounds, at });
  }
  if (draft.value !== clampProgress(base.value, draft.all)) {
    ops.push({ kind: 'progress', id: item.id, value: draft.value, rounds, at });
  }
  return ops;
}
