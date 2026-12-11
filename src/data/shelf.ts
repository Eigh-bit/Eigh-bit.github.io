// The bookshelf: everything I have watched, read or played.
// shelf.json is the single source of truth. It was imported once from my old
// 书影音 app (scripts/import-shelf.py, scripts/migrate-shelf.mjs) and is now
// edited from the page itself, which commits it back through the GitHub API.

import data from './shelf.json';
import type { Category, Format, Round, ShelfItem, State } from '../lib/shelf/types';

export type { Category, Format, Note, Progress, Round, ShelfItem, State, Unit } from '../lib/shelf/types';
export type ShelfCategory = Category;
export type ShelfFormat = Format;
export type ShelfState = State;

export const current = (item: ShelfItem): Round => item.rounds[item.rounds.length - 1];

export const shelf: ShelfItem[] = (data as ShelfItem[])
  .slice()
  .sort((a, b) => b.updated.localeCompare(a.updated));

export interface ShelfSection {
  id: Category;
  label: string;
  title: string;
  /** What the length counts. */
  unit: string;
  /** What to call the creators line. */
  creatorRole: string;
}

export const sections: ShelfSection[] = [
  { id: 'anime', label: '动画', title: 'Animation', unit: '集', creatorRole: '导演' },
  { id: 'tv', label: '剧集', title: 'Series', unit: '集', creatorRole: '导演' },
  { id: 'movie', label: '电影', title: 'Cinema', unit: '集', creatorRole: '导演' },
  { id: 'variety', label: '综艺', title: 'Variety', unit: '期', creatorRole: '导演' },
  { id: 'game', label: '游戏', title: 'Games', unit: '小时', creatorRole: '开发' },
  { id: 'book', label: '书籍', title: 'Books', unit: '页', creatorRole: '作者' },
  { id: 'comic', label: '漫画', title: 'Comics', unit: '页', creatorRole: '作者' },
];

export const stateLabel: Record<State, Record<Format, string>> = {
  done: { series: '看过', film: '看过', print: '读过', game: '玩过' },
  doing: { series: '在看', film: '在看', print: '在读', game: '在玩' },
  wish: { series: '想看', film: '想看', print: '想读', game: '想玩' },
};
