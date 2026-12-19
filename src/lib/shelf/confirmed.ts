import type { ShelfItem } from './types.ts';

// Bridge the gap between the Git ref update and Pages deployment.
// Only repository reads and successful commits may populate this cache.
export const CONFIRMED = 'shelf-github-confirmed-v1';
export interface Confirmed { items: ShelfItem[]; revision: number; saved: number }
export function readConfirmed(storage: Storage, revision: number, now = Date.now()): Confirmed | null {
  try {
    const data = JSON.parse(storage.getItem(CONFIRMED) ?? 'null') as Confirmed | null;
    if (!data || !Number.isSafeInteger(data.revision) || !Number.isFinite(data.saved) ||
        !Array.isArray(data.items) || !data.items.every(i => i?.id && i.rounds?.length && Array.isArray(i.tags))) return null;
    if (revision > data.revision && now - data.saved > 180000) return null;
    return now - data.saved < 86400000 ? data : null;
  } catch { return null; }
}
