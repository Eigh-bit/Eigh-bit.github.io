// DOM builders for the shelf. Data only ever lands in textContent and
// attributes, never in markup. Each builder takes the document so tests can
// pass a small fake.

import type { Category, Round, ShelfItem } from './types.ts';
import { current, roundLabel } from './model.ts';
import { sectionById, stateLabel } from './catalog.ts';

type Doc = Pick<Document, 'createElement'>;

export function el<K extends keyof HTMLElementTagNameMap>(
  doc: Doc, tag: K, className?: string, text?: string | number | null,
): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

/** Resolve a stored cover path (or a data URL for a just-uploaded cover). */
export const coverSrc = (cover: string, base: string) => (/^(data:|blob:|https?:)/.test(cover) ? cover : `${base}${cover}`);

export const formatDate = (date: string | null) => (date ? date.replaceAll('-', '.') : '');

const initial = (title: string) => [...title.replace(/[《》「」\s]/g, '')].slice(0, 4).join('');

export function stars(doc: Doc, rating: number | null, size: 'small' | 'large' = 'small'): HTMLElement {
  const node = el(doc, 'span', size === 'large' ? 'shelf-stars shelf-stars--large' : 'shelf-stars');
  node.style.setProperty('--rating', String(rating ?? 0));
  if (rating) node.setAttribute('aria-label', `评分 ${rating} / 5`);
  return node;
}

/** The object itself: cover image or a lettered stand-in. */
export function renderObject(doc: Doc, item: ShelfItem, base: string): HTMLElement {
  const object = el(doc, 'span', 'shelf-item__object');
  if (item.cover) {
    const img = el(doc, 'img');
    img.setAttribute('src', coverSrc(item.cover, base));
    img.setAttribute('alt', '');
    img.setAttribute('loading', 'lazy');
    img.setAttribute('decoding', 'async');
    img.setAttribute('width', '240');
    img.setAttribute('height', '340');
    object.append(img);
  } else {
    object.append(el(doc, 'span', 'shelf-item__blank', initial(item.title)));
  }
  return object;
}

export function searchText(item: ShelfItem): string {
  return [item.title, ...item.aka, ...item.creators, ...item.tags].join(' ').toLowerCase();
}

export function renderItem(doc: Doc, item: ShelfItem, base: string): HTMLButtonElement {
  const round = current(item);
  const button = el(doc, 'button', `shelf-item shelf-item--${item.format} shelf-item--${round.state}`);
  button.type = 'button';
  button.dataset.id = item.id;
  button.dataset.category = item.category;
  button.dataset.state = round.state;
  button.dataset.rounds = String(item.rounds.length);
  button.setAttribute('aria-label',
    `${item.title}，${stateLabel[round.state][item.format]}${round.rating ? `，${round.rating} 星` : ''}`);

  const body = el(doc, 'span', 'shelf-item__body');
  body.append(renderObject(doc, item, base));
  if (round.state === 'doing' && round.progress?.all) {
    const bar = el(doc, 'span', 'shelf-item__progress');
    bar.style.setProperty('--progress', String(Math.min(1, round.progress.value / round.progress.all)));
    body.append(bar);
  }
  if (item.rounds.length > 1) body.append(el(doc, 'span', 'shelf-item__round', roundLabel(item.rounds.length - 1)));

  const tag = el(doc, 'span', 'shelf-item__tag');
  tag.setAttribute('aria-hidden', 'true');
  tag.append(el(doc, 'span', 'shelf-item__name', item.title));
  if (round.rating) tag.append(stars(doc, round.rating));

  button.append(body, tag);
  return button;
}

export type TabCounts = Record<Category | 'all', number>;

export function tabCounts(items: ShelfItem[]): TabCounts {
  const counts = { all: items.length, anime: 0, tv: 0, movie: 0, variety: 0, book: 0, comic: 0, game: 0 };
  for (const item of items) counts[item.category] += 1;
  return counts;
}

export interface DetailContext {
  base: string;
  editing: boolean;
}

/** Text of a round's span: "2026.02.01 — 2026.03.01", or one end. */
function roundDates(round: Round): string {
  if (round.start && round.end) return `${formatDate(round.start)} — ${formatDate(round.end)}`;
  return formatDate(round.end ?? round.start);
}

function renderNotes(doc: Doc, round: Round): HTMLElement {
  const list = el(doc, 'div', 'shelf-round__notes');
  for (const note of round.notes) {
    const block = el(doc, 'blockquote', 'shelf-note');
    block.dataset.noteId = note.id;
    for (const paragraph of note.text.split(/\n+/)) block.append(el(doc, 'p', '', paragraph));
    block.append(el(doc, 'footer', '', [note.ref, formatDate(note.date)].filter(Boolean).join('  ·  ')));
    list.append(block);
  }
  return list;
}

/** One round: label, state and dates, its stars, progress and notes. */
export function renderRound(doc: Doc, item: ShelfItem, index: number, showLabel: boolean): HTMLElement {
  const round = item.rounds[index];
  const node = el(doc, 'section', 'shelf-round');
  node.dataset.round = String(index);
  const head = el(doc, 'header', 'shelf-round__head');
  if (showLabel) head.append(el(doc, 'span', 'shelf-round__label', roundLabel(index)));
  const state = el(doc, 'span', 'shelf-detail__state', [stateLabel[round.state][item.format], roundDates(round)].filter(Boolean).join('  ·  '));
  state.dataset.state = round.state;
  head.append(state);
  if (round.rating) head.append(stars(doc, round.rating, 'large'));
  node.append(head);

  if (round.progress && round.state === 'doing') {
    const progress = el(doc, 'div', 'shelf-detail__progress');
    const bar = el(doc, 'span');
    progress.style.setProperty('--progress', String(round.progress.all ? Math.min(1, round.progress.value / round.progress.all) : 0));
    progress.append(bar, el(doc, 'em', '',
      round.progress.all ? `${round.progress.value} / ${round.progress.all} ${round.progress.unit}` : `${round.progress.value} ${round.progress.unit}`));
    node.append(progress);
  }
  if (round.notes.length) node.append(renderNotes(doc, round));
  return node;
}

/** Fill the dialog's info column (and cover) for one work. */
export function renderDetail(doc: Doc, root: HTMLElement, item: ShelfItem, ctx: DetailContext): void {
  const section = sectionById(item.category);
  const cover = el(doc, 'div', `shelf-detail__cover shelf-item--${item.format}`);
  cover.append(renderObject(doc, item, ctx.base));
  const img = cover.querySelector?.('img');
  if (img) img.setAttribute('loading', 'eager');

  const info = el(doc, 'div', 'shelf-detail__info');
  info.append(el(doc, 'p', 'shelf-detail__kicker', [section.label, item.year].filter(Boolean).join('  ·  ')));
  const title = el(doc, 'h2', 'shelf-detail__title', item.title);
  title.id = 'shelf-detail-title';
  info.append(title);
  if (item.aka.length) info.append(el(doc, 'p', 'shelf-detail__aka', item.aka.join(' / ')));

  const rows: [string, string | null][] = [
    [section.creatorRole, item.creators.join('、') || null],
    item.format === 'print' ? ['出版', item.press] : ['主演', item.cast.join('、') || null],
    [item.format === 'print' ? '页数' : item.format === 'game' ? '时长' : '集数',
      item.length && item.format !== 'film' ? `${item.length} ${section.unit}` : null],
  ];
  const meta = el(doc, 'dl', 'shelf-detail__meta');
  for (const [term, value] of rows) if (value) meta.append(el(doc, 'dt', '', term), el(doc, 'dd', '', value));
  if (meta.children.length) info.append(meta);

  const chips = el(doc, 'div', 'shelf-detail__chips');
  for (const genre of item.genres) chips.append(el(doc, 'span', 'shelf-detail__chip', genre));
  for (const tag of item.tags) chips.append(el(doc, 'span', 'shelf-detail__chip shelf-detail__chip--mine', `# ${tag}`));
  if (chips.children.length) info.append(chips);

  const rounds = el(doc, 'div', 'shelf-rounds');
  const many = item.rounds.length > 1;
  for (let index = item.rounds.length - 1; index >= 0; index -= 1) rounds.append(renderRound(doc, item, index, many));
  info.append(rounds);

  if (item.source) {
    const link = el(doc, 'a', 'shelf-detail__source', /douban/.test(item.source) ? '豆瓣条目' : /bgm\.tv|bangumi/.test(item.source) ? 'Bangumi 条目' : '来源');
    link.setAttribute('href', item.source);
    link.setAttribute('target', '_blank');
    link.setAttribute('rel', 'noopener noreferrer');
    info.append(link);
  }

  root.replaceChildren(cover, info);
}
