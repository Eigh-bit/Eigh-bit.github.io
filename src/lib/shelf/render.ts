// DOM builders for the shelf. Data only ever lands in textContent and
// attributes, never in markup. Each builder takes the document so tests can
// pass a small fake.

import type { Category, CoverIndex, Round, ShelfItem, State, Unit } from './types.ts';
import { hours, ratio, platform, platforms } from './arcade.ts';
import { current, roundLabel } from './model.ts';
import { sectionById, stateLabel, stateNames } from './catalog.ts';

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

export const coverTitle = (title: string) => [...title.replace(/[《》「」\s]/g, '')].slice(0, 4).join('');

export function stars(doc: Doc, rating: number | null, size: 'small' | 'large' = 'small'): HTMLElement {
  const node = el(doc, 'span', size === 'large' ? 'shelf-stars shelf-stars--large' : 'shelf-stars');
  node.style.setProperty('--rating', String(rating ?? 0));
  if (rating) node.setAttribute('aria-label', `评分 ${rating} / 5`);
  return node;
}

/** The grid image: the small build-made thumb when there is one, else the cover itself. */
export function thumbSrc(cover: string, base: string, covers: CoverIndex = {}): string {
  const entry = covers[cover];
  return entry ? `${base}${cover.replace(/[^/]+$/, 'thumbs/$&')}?v=${entry.v}` : coverSrc(cover, base);
}

/**
 * The object itself: cover image or a lettered stand-in. With an index entry
 * a blurred stand-in sits under the image, so there is never a blank while
 * it loads; a missing thumb falls back to the full cover.
 */
export function renderObject(doc: Doc, item: ShelfItem, base: string, covers: CoverIndex = {}, size: 'thumb' | 'full' = 'thumb'): HTMLElement {
  const object = el(doc, 'span', 'shelf-item__object');
  object.setAttribute('data-medium', item.category);
  const title = el(doc, 'span', 'shelf-item__blank', coverTitle(item.title));
  title.setAttribute('aria-hidden', 'true');
  object.append(title);
  if (item.cover) {
    const full = coverSrc(item.cover, base);
    const entry = covers[item.cover];
    let standIn: HTMLElement | null = null;
    if (entry) {
      standIn = el(doc, 'span', 'shelf-item__ph');
      standIn.setAttribute('aria-hidden', 'true');
      standIn.style.setProperty('--ph', `url("${entry.ph}")`);
      object.append(standIn);
    }
    const img = el(doc, 'img');
    img.setAttribute('alt', '');
    img.setAttribute('decoding', 'async');
    img.setAttribute('width', '240');
    img.setAttribute('height', '340');
    // Once the cover has faded in over it, the stand-in is only extra paint.
    const dropStandIn = () => standIn?.remove();
    img.addEventListener('load', () => {
      if (!img.classList.contains('is-loading')) return dropStandIn();
      img.classList.remove('is-loading');
      img.addEventListener('transitionend', dropStandIn, { once: true });
    });
    img.addEventListener('error', () => {
      if (img.getAttribute('src') !== full) {
        img.setAttribute('src', full);
        return;
      }
      img.remove();
      standIn?.remove();
    });
    const src = size === 'thumb' ? thumbSrc(item.cover, base, covers) : full;
    if (/^https?:/.test(src)) {
      if (src.includes('/image?url=')) img.setAttribute('crossorigin', 'anonymous');
      else img.setAttribute('referrerpolicy', 'no-referrer');
    }
    img.setAttribute('src', src);
    if (!img.complete) img.classList.add('is-loading');
    else if (img.naturalWidth) dropStandIn();
    object.append(img);
  }
  return object;
}

export function searchText(item: ShelfItem): string {
  return [item.title, ...item.aka, ...item.creators, ...item.tags].join(' ').toLowerCase();
}

export function renderItem(doc: Doc, item: ShelfItem, base: string, covers: CoverIndex = {}, record?: SteamRecord): HTMLButtonElement {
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
  body.append(renderObject(doc, item, base, covers));
  if (item.format === 'game' && round.state !== 'wish') {
    const fraction = ratio(record);
    const time = hours(item, record);
    const label = [item.cleared ? '已通关' : '', time != null ? time + ' 小时' : '',
      fraction >= 0 ? (fraction === 1 ? '全成就 ' : '成就 ') + record!.earned + '/' + record!.total : ''].filter(Boolean).join('，');
    if (label) button.setAttribute('aria-label', button.getAttribute('aria-label') + '，' + label);
    if (fraction >= 0) {
      const bar = el(doc,'span','shelf-item__progress');
      bar.style.setProperty('--progress',String(fraction));
      bar.title = label;
      button.append(bar);
    }
    if (fraction === 1) {
      button.classList.add('is-perfect');
      body.append(el(doc,'span','arc-star','✦'));
    }
    if (item.cleared) {
      const medal = el(doc,'span','arc-medal','✓');
      medal.title = '已通关';
      body.append(medal);
    }
    if (time != null) body.append(el(doc,'span','arc-time',time + ' h'));
  } else if (round.state === 'doing') {
    const progress = round.progress;
    const total = progress?.all ?? (progress?.unit === '%' ? 100 : null);
    const value = Math.max(0, progress?.value ?? 0);
    const bar = el(doc, 'span', 'shelf-item__progress');
    bar.setAttribute('aria-hidden', 'true');
    const ratio = total && total > 0 ? Math.min(1, value / total) : null;
    const description = !progress ? '尚未记录进度' : progress.unit === '%' ? value + '%'
      : total ? value + ' / ' + total + ' ' + progress.unit : value + ' ' + progress.unit + '，总数未定';
    bar.style.setProperty('--progress', String(ratio ?? 0));
    if (ratio === null) bar.dataset.unknown = '';
    bar.title = description;
    button.setAttribute('aria-label', button.getAttribute('aria-label') + '，' + description);
    button.append(bar);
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

export interface SteamRecord {
  last?: number;
  id: number;
  hours?: number;
  earned?: number;
  total?: number;
  date?: string;
}

export function steamLine(doc: Doc, record: SteamRecord, label: string) {
  const { id, hours, earned, total } = record;
  const link = el(doc, 'a', 'shelf-steam-line');
  link.href = 'https://steamcommunity.com/profiles/76561198261346191/stats/' + id + '/?tab=achievements';
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.append(el(doc, 'strong', '', label));
  if (hours != null) link.append(el(doc, 'span', '', hours + ' 小时'));
  if (total && earned != null) {
    const full = earned === total;
    if (full) link.classList.add('is-perfect');
    link.append(el(doc, 'span', '', (full ? '✦ 全成就 ' : '成就 ') + earned + ' / ' + total));
    const meter = el(doc, 'i', '');
    meter.style.setProperty('--progress', String(earned / total));
    link.append(meter);
  }
  return link;
}

export interface DetailContext {
  steam?: SteamRecord;
  base: string;
  editing: boolean;
  covers?: CoverIndex;
  /** Every tag on the shelf, offered while typing a new one. */
  allTags?: string[];
}

/** Text of a round's span: "2026.02.01 — 2026.03.01", or one end. */
function roundDates(round: Round): string {
  if (round.start && round.end) return `${formatDate(round.start)} — ${formatDate(round.end)}`;
  return formatDate(round.end ?? round.start);
}

/** A button that the editor script handles by its data-edit kind. */
function action(doc: Doc, kind: string, text: string, className = 'shelf-edit__button', value?: string): HTMLButtonElement {
  const button = el(doc, 'button', className, text);
  button.type = 'button';
  button.dataset.edit = kind;
  if (value !== undefined) button.dataset.value = value;
  return button;
}

function renderNotes(doc: Doc, round: Round, editing: boolean): HTMLElement {
  const list = el(doc, 'div', 'shelf-round__notes');
  for (const note of round.notes) {
    const block = el(doc, 'blockquote', 'shelf-note');
    block.dataset.noteId = note.id;
    for (const paragraph of note.text.split(/\n+/)) block.append(el(doc, 'p', '', paragraph));
    const footer = el(doc, 'footer', '', [note.ref, formatDate(note.date)].filter(Boolean).join('  ·  '));
    if (editing) {
      const tools = el(doc, 'span', 'shelf-note__tools');
      for (const [kind, label] of [['note-edit', '编辑'], ['note-delete', '删除']]) {
        const button = action(doc, kind, label, 'shelf-note__tool');
        button.dataset.noteId = note.id;
        tools.append(button);
      }
      footer.append(tools);
    }
    block.append(footer);
    list.append(block);
  }
  return list;
}

/** One round: label, state and dates, its stars, progress and notes. */
export function renderRound(doc: Doc, item: ShelfItem, index: number, showLabel: boolean, editing = false): HTMLElement {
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

  if (item.format !== 'game' && round.progress && round.state === 'doing' && !editing) {
    const progress = el(doc, 'div', 'shelf-detail__progress');
    const bar = el(doc, 'span');
    progress.style.setProperty('--progress', String(round.progress.all ? Math.min(1, round.progress.value / round.progress.all) : 0));
    progress.append(bar, el(doc, 'em', '',
      round.progress.all ? `${round.progress.value} / ${round.progress.all} ${round.progress.unit}` : `${round.progress.value} ${round.progress.unit}`));
    node.append(progress);
  }
  if (round.notes.length) node.append(renderNotes(doc, round, editing));
  return node;
}

/** Build the dialog's info column for one work (can be swapped without rebuilding the 3D cover). */
export function renderDetailInfo(doc: Doc, item: ShelfItem, ctx: DetailContext): HTMLElement {
  const section = sectionById(item.category);
  const info = el(doc, 'div', 'shelf-detail__info');
  info.append(el(doc, 'p', 'shelf-detail__kicker', [section.label, item.year].filter(Boolean).join('  ·  ')));
  const title = el(doc, 'h2', 'shelf-detail__title', item.title);
  title.id = 'shelf-detail-title';
  info.append(title);

  if (item.format === 'game') {
    const meta = el(doc, 'dl', 'shelf-detail__meta');
    meta.append(el(doc, 'dt', '', '平台'), el(doc, 'dd', '', (platform(item, ctx.steam) === 'other' && item.platformName?.trim() || platforms[platform(item, ctx.steam)]) + (item.cleared ? '  ·  已通关' : '')));
    info.append(meta);
  }

  if (!ctx.editing && item.tags.length) {
    const chips = el(doc, 'div', 'shelf-detail__chips');
    for (const tag of item.tags) chips.append(el(doc, 'span', 'shelf-detail__chip shelf-detail__chip--mine', `# ${tag}`));
    info.append(chips);
  }

  if (item.format === 'game' && ctx.steam) {
    info.append(steamLine(doc, ctx.steam, 'Steam' + (ctx.steam.date ? ' · ' + ctx.steam.date : '')));
  }
  if (ctx.editing) info.append(renderEditPanel(doc, item, ctx.allTags ?? [], ctx.steam));

  const rounds = el(doc, 'div', 'shelf-rounds');
  const many = item.rounds.length > 1;
  for (let index = item.rounds.length - 1; index >= 0; index -= 1) rounds.append(renderRound(doc, item, index, many, ctx.editing));
  info.append(rounds);

  if (item.source) {
    const link = el(doc, 'a', 'shelf-detail__source', /douban/.test(item.source) ? '豆瓣条目' : /bgm\.tv|bangumi/.test(item.source) ? 'Bangumi 条目' : item.source.startsWith('https://store.steampowered.com/app/') ? 'Steam 商店' : '来源');
    link.setAttribute('href', item.source);
    link.setAttribute('target', '_blank');
    link.setAttribute('rel', 'noopener noreferrer');
    info.append(link);
  }

  if (ctx.editing) {
    const actions = el(doc, 'div', 'shelf-edit__actions');
    actions.append(action(doc, 'delete-item', '删除作品', 'shelf-edit__button shelf-edit__button--danger'));
    const confirm = action(doc, 'state-save', '确定', 'shelf-edit__button shelf-edit__button--primary');
    confirm.disabled = true;
    actions.append(confirm);
    info.append(actions);
  }

  return info;
}

/** Fill the dialog's info column (and cover) for one work. */
export function renderDetail(doc: Doc, root: HTMLElement, item: ShelfItem, ctx: DetailContext): void {
  const cover = el(doc, 'div', `shelf-detail__cover shelf-item--${item.format}`);
  const floating = el(doc, 'div', 'shelf-detail__float');
  const volume = el(doc, 'div', 'shelf-volume');
  volume.setAttribute('data-medium', item.category);
  for (const side of ['back', 'left', 'right', 'top', 'bottom']) {
    const face = el(doc, 'span', `shelf-volume__face shelf-volume__${side}`);
    face.setAttribute('aria-hidden', 'true');
    volume.append(face);
  }
  volume.append(renderObject(doc, item, ctx.base, ctx.covers, 'full'));
  floating.append(volume);
  cover.append(floating);

  root.replaceChildren(cover, renderDetailInfo(doc, item, ctx));
}

const UNITS: Unit[] = ['集', '页', '小时', '%'];

function field(doc: Doc, label: string, control: HTMLElement, className = 'shelf-edit__field'): HTMLElement {
  const wrap = el(doc, 'div', className);
  wrap.append(el(doc, 'span', 'shelf-edit__label', label), control);
  return wrap;
}

/** Controls for the current round and the work's tags and notes. */
export function renderEditPanel(doc: Doc, item: ShelfItem, allTags: string[], record?: SteamRecord): HTMLElement {
  const round = current(item);
  const panel = el(doc, 'div', 'shelf-edit');

  // State: one segmented control.
  const states = el(doc, 'div', 'shelf-edit__states');
  states.setAttribute('role', 'group');
  states.setAttribute('aria-label', '状态');
  for (const state of ['done', 'doing', 'wish'] as State[]) {
    const button = action(doc, 'state', stateLabel[state][item.format], 'shelf-edit__state', state);
    button.dataset.state = state;
    button.setAttribute('aria-pressed', String(round.state === state));
    button.title = item.format === 'game' ? stateLabel[state].game : stateNames[state];
    states.append(button);
  }
  panel.append(states);
  if (item.format === 'game') {
    const group = el(doc, 'div', 'arc-edit');
    const selected = platform(item, record);
    for (const [key, label] of Object.entries(platforms)) {
      const custom = key === 'other';
      const name = custom && selected === key ? item.platformName?.trim() : '';
      const button = action(doc, custom ? 'platform-edit' : 'platform', name || label, 'shelf-edit__button', key);
      button.setAttribute('aria-pressed', String(selected === key));
      if (custom) {
        button.title = name ? `修改平台：${name}` : '设置其他平台';
        button.style.setProperty('max-width', 'min(12em, 100%)');
        button.style.setProperty('overflow', 'hidden');
        button.style.setProperty('text-overflow', 'ellipsis');
        button.onclick = () => {
          // Swap the controls in place. Only the existing save action writes a change.
          const controls = Array.from(group.children);
          const field = el(doc, 'div', 'platform-name');
          const input = el(doc, 'input', 'shelf-edit__text');
          input.placeholder = '如 PS5、Xbox';
          input.setAttribute('aria-label', '其他平台名称');
          input.maxLength = 32;
          input.value = item.platformName ?? '';
          input.dataset.edit = 'platform-name';
          const cancel = action(doc, 'platform-cancel', '取消');
          const restore = () => {
            group.replaceChildren(...controls);
            button.focus();
          };
          cancel.onclick = restore;
          field.onkeydown = event => {
            if (event.key === 'Escape' && !event.isComposing) {
              event.preventDefault();
              event.stopPropagation();
              restore();
            }
          };
          field.append(input, cancel, action(doc, 'platform-save', '保存'));
          group.replaceChildren(field);
          input.focus();
          input.select();
        };
      }
      group.append(button);
    }
    const cleared = action(doc, 'cleared', item.cleared ? '✓ 已通关' : '标记通关');
    cleared.setAttribute('aria-pressed', String(!!item.cleared));
    if (round.state !== 'wish') group.append(cleared);
    panel.append(group);
  } else if (round.state === 'done') {
    panel.append(el(doc, 'p', 'shelf-edit__hint', `改为${stateLabel.doing[item.format]}/${stateLabel.wish[item.format]}将开始${roundLabel(item.rounds.length)}`));
  }

  // Progress: only while in progress (non-game).
  if (round.state === 'doing' && item.format !== 'game') {
    const progress = round.progress ?? { value: 0, all: item.format === 'film' ? 100 : item.length, unit: ({ series: '集', film: '%', print: '页', game: '小时' } as const)[item.format] };
    const box = el(doc, 'div', 'shelf-edit__progress');
    box.style.setProperty('--progress', String(progress.all ? Math.min(1, progress.value / progress.all) : 0));
    const range = el(doc, 'input', 'shelf-edit__range');
    range.type = 'range';
    range.dataset.edit = 'progress';
    range.setAttribute('min', '0');
    range.setAttribute('max', String(progress.all ?? 1));
    range.setAttribute('step', progress.unit === '小时' ? '0.5' : '1');
    range.setAttribute('aria-label', '进度');
    range.value = String(progress.value);
    range.disabled = !progress.all;
    const slider = el(doc, 'div', 'shelf-edit__slider');
    const minus = action(doc, 'progress-step', '−', 'shelf-edit__step', '-1');
    minus.setAttribute('aria-label', '减少进度');
    minus.disabled = progress.value <= 0;
    const plus = action(doc, 'progress-step', '+', 'shelf-edit__step', '1');
    plus.setAttribute('aria-label', '增加进度');
    plus.disabled = !!progress.all && progress.value >= progress.all;
    slider.append(minus, range, plus);
    box.append(slider);

    const numbers = el(doc, 'div', 'shelf-edit__numbers');
    const value = el(doc, 'input', 'shelf-edit__number');
    value.type = 'number';
    value.dataset.edit = 'progress-number';
    value.setAttribute('min', '0');
    value.setAttribute('step', progress.unit === '小时' ? '0.5' : '1');
    value.setAttribute('aria-label', '当前进度');
    value.value = String(progress.value);
    const total = el(doc, 'input', 'shelf-edit__number');
    total.type = 'number';
    total.dataset.edit = 'total';
    total.setAttribute('min', '1');
    total.setAttribute('placeholder', '设置总数');
    total.setAttribute('aria-label', '总数');
    total.value = progress.all ? String(progress.all) : '';
    const unit = el(doc, 'select', 'shelf-edit__unit');
    unit.dataset.edit = 'unit';
    unit.setAttribute('aria-label', '单位');
    for (const option of UNITS) {
      const node = el(doc, 'option', '', option);
      node.value = option;
      if (option === progress.unit) node.setAttribute('selected', '');
      unit.append(node);
    }
    unit.value = progress.unit;
    numbers.append(value, el(doc, 'span', 'shelf-edit__slash', '/'), total, unit);
    box.append(numbers);
    panel.append(field(doc, '进度', box, 'shelf-edit__field shelf-edit__field--progress'));
  }

  const tools = el(doc, 'div', 'shelf-edit__tools');
  for (const [key, label] of [['tags', '标签'], ['note', '评语']] as const) {
    const count = key === 'tags' && item.tags.length ? String(item.tags.length) : '';
    const toggle = action(doc, 'toggle-field', count, 'shelf-edit__toggle', key);
    toggle.title = label;
    toggle.setAttribute('aria-label', count ? label + '（' + count + '）' : label);
    toggle.setAttribute('aria-controls', 'shelf-edit-' + key);
    toggle.setAttribute('aria-expanded', 'false');
    tools.append(toggle);
  }

  // Stars: only when completed.
  if (round.state === 'done') {
    const rating = el(doc, 'div', 'shelf-edit__stars');
    rating.style.setProperty('--rating', String(round.rating ?? 0));
    rating.setAttribute('role', 'group');
    rating.setAttribute('aria-label', round.rating ? `评分 ${round.rating} / 5` : '未评分');
    rating.append(stars(doc, round.rating, 'large'));
    const hits = el(doc, 'span', 'shelf-edit__star-hits');
    for (let half = 1; half <= 10; half += 1) {
      const button = action(doc, 'rating', '', 'shelf-edit__star-hit', String(half / 2));
      button.setAttribute('aria-label', `${half / 2} 星`);
      button.setAttribute('aria-pressed', String(round.rating === half / 2));
      hits.append(button);
    }
    rating.append(hits);
    const bar = el(doc, 'div', 'shelf-edit__bar');
    bar.append(rating, tools);
    panel.append(field(doc, item.rounds.length > 1 ? `${roundLabel(item.rounds.length - 1)}评分` : '评分', bar));
  } else {
    const bar = el(doc, 'div', 'shelf-edit__bar');
    bar.append(tools);
    panel.append(bar);
  }

  // Tags.
  const tags = el(doc, 'div', 'shelf-edit__tags');
  for (const tag of item.tags) {
    const chip = el(doc, 'span', 'shelf-edit__tag', `# ${tag}`);
    const remove = action(doc, 'tag-remove', '×', 'shelf-edit__tag-remove', tag);
    remove.setAttribute('aria-label', `移除标签 ${tag}`);
    chip.append(remove);
    tags.append(chip);
  }
  const input = el(doc, 'input', 'shelf-edit__tag-input');
  input.type = 'text';
  input.dataset.edit = 'tag-input';
  input.setAttribute('placeholder', '输入标签，回车分隔');
  input.setAttribute('list', 'shelf-edit-tags');
  input.setAttribute('aria-label', '添加标签');
  const list = el(doc, 'datalist');
  list.id = 'shelf-edit-tags';
  for (const tag of allTags) {
    if (item.tags.includes(tag)) continue;
    const option = el(doc, 'option');
    option.value = tag;
    list.append(option);
  }
  tags.append(input, list);
  const tagsField = field(doc, '标签', tags, 'shelf-edit__field shelf-edit__field--tags');
  tagsField.id = 'shelf-edit-tags';
  tagsField.hidden = true;
  panel.append(tagsField);

  // A new note for the current round.
  const note = el(doc, 'div', 'shelf-edit__note');
  const text = el(doc, 'textarea', 'shelf-edit__textarea');
  text.dataset.edit = 'note-text';
  text.setAttribute('rows', '3');
  text.setAttribute('placeholder', '写点什么……');
  text.setAttribute('aria-label', '评语');
  const ref = el(doc, 'input', 'shelf-edit__ref');
  ref.type = 'text';
  ref.dataset.edit = 'note-ref';
  ref.setAttribute('placeholder', `位置（如 第43${({ series: '集', film: '分钟', print: '页', game: '章' } as const)[item.format]}），可不填`);
  ref.setAttribute('aria-label', '位置');
  const row = el(doc, 'div', 'shelf-edit__note-row');
  row.append(ref, action(doc, 'note-add', '暂存评语', 'shelf-edit__button shelf-edit__button--primary'));
  note.append(text, row);
  const noteField = field(doc, item.rounds.length > 1 ? `${roundLabel(item.rounds.length - 1)}评语` : '评语', note, 'shelf-edit__field shelf-edit__field--note');
  noteField.id = 'shelf-edit-note';
  noteField.hidden = true;
  panel.append(noteField);

  return panel;
}
