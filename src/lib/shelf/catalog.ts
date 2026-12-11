// Fixed vocabulary of the shelf: categories (tabs) and how each state reads.

import type { Category, Format, State } from './types.ts';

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
  { id: 'movie', label: '电影', title: 'Cinema', unit: '分钟', creatorRole: '导演' },
  { id: 'variety', label: '综艺', title: 'Variety', unit: '期', creatorRole: '导演' },
  { id: 'game', label: '游戏', title: 'Games', unit: '小时', creatorRole: '开发' },
  { id: 'book', label: '书籍', title: 'Books', unit: '页', creatorRole: '作者' },
  { id: 'comic', label: '漫画', title: 'Comics', unit: '页', creatorRole: '作者' },
];

export const sectionById = (id: Category): ShelfSection => sections.find((section) => section.id === id) ?? sections[0];

export const stateLabel: Record<State, Record<Format, string>> = {
  done: { series: '看过', film: '看过', print: '读过', game: '玩过' },
  doing: { series: '在看', film: '在看', print: '在读', game: '在玩' },
  wish: { series: '想看', film: '想看', print: '想读', game: '想玩' },
};

/** Filter-bar names for the three states, shared by every category. */
export const stateNames: Record<State, string> = { done: '已阅', doing: '进行中', wish: '想要' };
