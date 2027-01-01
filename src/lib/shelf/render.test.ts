import test from 'node:test';
import assert from 'node:assert/strict';
import type { ShelfItem } from './types.ts';
import { renderDetail, renderDetailInfo, renderItem, tabCounts, thumbSrc } from './render.ts';
import { FakeElement, fakeDocument } from './fake-dom.ts';

const item = (extra: Partial<ShelfItem> = {}): ShelfItem => ({
  id: 'db1', title: '四叠半神话大系', category: 'anime', format: 'series', year: 2010, aka: ['The Tatami Galaxy'],
  creators: ['汤浅政明'], cast: [], press: null, length: 11, genres: ['动画'], tags: [], source: null,
  cover: 'media/shelf/db1.webp', updated: '2026-08-09',
  rounds: [{ state: 'done', start: null, end: '2026-08-09', rating: 4.5, progress: null, notes: [] }],
  ...extra,
});

const ctx = { base: '/', editing: false };

test('renders hostile titles as text', () => {
  const hostile = '<img src=x onerror=alert(1)> "q" 😴';
  const button = renderItem(fakeDocument, item({ title: hostile, cover: null }), '/') as unknown as FakeElement;
  assert.ok(button.textContent.includes(hostile));
  assert.equal(button.findAll((el) => el.tagName === 'img').length, 0);
  assert.equal(button.getAttribute('aria-label')?.startsWith(hostile), true);

  const root = new FakeElement('div');
  renderDetail(fakeDocument, root as unknown as HTMLElement, item({ title: hostile }), ctx);
  assert.ok(root.textContent.includes(hostile));
});

test('item reflects current round', () => {
  const doing = item({
    rounds: [{ state: 'doing', start: '2026-01-01', end: null, rating: null, progress: { value: 3, all: 12, unit: '集' }, notes: [] }],
  });
  const button = renderItem(fakeDocument, doing, '/') as unknown as FakeElement;
  assert.ok(button.classList.contains('shelf-item--doing'));
  assert.ok(button.classList.contains('shelf-item--series'));
  assert.equal(button.dataset.state, 'doing');
  assert.equal(button.dataset.category, 'anime');
  const bar = button.byClass('shelf-item__progress');
  assert.ok(bar);
  assert.equal(bar.style.getPropertyValue('--progress'), '0.25');
});

test('cover image uses base path', () => {
  const button = renderItem(fakeDocument, item(), '/site/') as unknown as FakeElement;
  const img = button.find((el) => el.tagName === 'img');
  assert.equal(img?.getAttribute('src'), '/site/media/shelf/db1.webp');
});

test('a data: cover is used as-is', () => {
  const button = renderItem(fakeDocument, item({ cover: 'data:image/webp;base64,AAAA' }), '/site/') as unknown as FakeElement;
  assert.equal(button.find((el) => el.tagName === 'img')?.getAttribute('src'), 'data:image/webp;base64,AAAA');
});

test('round badge only from round two', () => {
  const one = renderItem(fakeDocument, item(), '/') as unknown as FakeElement;
  assert.equal(one.byClass('shelf-item__round'), null);
  const two = renderItem(fakeDocument, item({
    rounds: [
      { state: 'done', start: null, end: '2025-01-01', rating: 4, progress: null, notes: [] },
      { state: 'doing', start: '2026-01-01', end: null, rating: null, progress: { value: 0, all: 11, unit: '集' }, notes: [] },
    ],
  }), '/') as unknown as FakeElement;
  assert.equal(two.byClass('shelf-item__round')?.textContent, '二刷');
});

test('detail lists rounds newest first with per-round stars', () => {
  const root = new FakeElement('div');
  renderDetail(fakeDocument, root as unknown as HTMLElement, item({
    rounds: [
      { state: 'done', start: null, end: '2025-01-01', rating: 4, progress: null, notes: [{ id: 'n1', text: '第一次', ref: null, date: '2025-01-01' }] },
      { state: 'done', start: '2026-02-01', end: '2026-03-01', rating: 5, progress: null, notes: [{ id: 'n2', text: '第二次', ref: '第3集', date: '2026-02-10' }] },
    ],
  }), ctx);
  const rounds = root.allByClass('shelf-round');
  assert.equal(rounds.length, 2);
  assert.ok(rounds[0].textContent.includes('二刷'));
  assert.ok(rounds[0].textContent.includes('第二次'));
  assert.ok(rounds[0].textContent.includes('第3集'));
  assert.equal(rounds[0].byClass('shelf-stars')?.style.getPropertyValue('--rating'), '5');
  assert.ok(rounds[1].textContent.includes('一刷'));
  assert.equal(rounds[1].byClass('shelf-stars')?.style.getPropertyValue('--rating'), '4');
});

test('single round detail has no round label', () => {
  const root = new FakeElement('div');
  renderDetail(fakeDocument, root as unknown as HTMLElement, item(), ctx);
  assert.ok(!root.textContent.includes('一刷'));
});

test('empty categories are hidden from tabs', () => {
  const counts = tabCounts([item()]);
  assert.equal(counts.all, 1);
  assert.equal(counts.anime, 1);
  assert.equal(counts.game, 0);
  assert.equal(tabCounts([item(), item({ id: 'g', category: 'game', format: 'game' })]).game, 1);
});

const doingItem = (all: number | null) => item({
  rounds: [{ state: 'doing', start: '2026-01-01', end: null, rating: 3, progress: { value: 2, all, unit: '集' }, notes: [{ id: 'n1', text: '好看', ref: '第2集', date: '2026-01-02' }] }],
});

test('editing detail shows controls only when editing and matches state rules', () => {
  const view = new FakeElement('div');
  renderDetail(fakeDocument, view as unknown as HTMLElement, doingItem(12), ctx);
  assert.equal(view.findAll((el) => 'edit' in el.dataset).length, 0);
  assert.equal(view.byClass('shelf-edit'), null);

  // doing: progress only, no rating
  const editDoing = new FakeElement('div');
  renderDetail(fakeDocument, editDoing as unknown as HTMLElement, doingItem(12), { base: '/', editing: true, allTags: ['治愈'] });
  const doingKinds = new Set(editDoing.findAll((el) => 'edit' in el.dataset).map((el) => el.dataset.edit));
  for (const kind of ['state', 'progress', 'progress-step', 'total', 'unit', 'tag-input', 'note-text', 'note-ref', 'note-add', 'note-edit', 'note-delete', 'delete-item']) {
    assert.ok(doingKinds.has(kind), `missing ${kind}`);
  }
  assert.equal(doingKinds.has('rating'), false, 'doing should not allow rating');
  const [remove, save] = editDoing.allByClass('shelf-edit__actions')[0].findAll(el => el.tagName === 'button');
  assert.equal(remove.dataset.edit, 'delete-item');
  assert.equal(save.dataset.edit, 'state-save');
  assert.equal(save.disabled, true);
  assert.equal(doingKinds.has('details'), false, 'details edit button should be removed');
  const pressed = editDoing.findAll((el) => el.dataset.edit === 'state' && el.getAttribute('aria-pressed') === 'true');
  assert.deepEqual(pressed.map((el) => el.dataset.value), ['doing']);
  assert.ok(editDoing.find((el) => el.tagName === 'datalist')?.textContent === '' );
  assert.equal(editDoing.find((el) => el.tagName === 'option' && el.value === '治愈')?.value, '治愈');

  // done: rating only, no progress
  const editDone = new FakeElement('div');
  renderDetail(fakeDocument, editDone as unknown as HTMLElement, item(), { base: '/', editing: true });
  const doneKinds = new Set(editDone.findAll((el) => 'edit' in el.dataset).map((el) => el.dataset.edit));
  assert.equal(doneKinds.has('progress'), false, 'done should not allow progress');
  assert.equal(editDone.findAll((el) => el.dataset.edit === 'rating').length, 10);

  // wish: neither progress nor rating
  const wishItem = item({ rounds: [{ state: 'wish', start: null, end: null, rating: null, progress: null, notes: [] }] });
  const editWish = new FakeElement('div');
  renderDetail(fakeDocument, editWish as unknown as HTMLElement, wishItem, { base: '/', editing: true });
  const wishKinds = new Set(editWish.findAll((el) => 'edit' in el.dataset).map((el) => el.dataset.edit));
  assert.equal(wishKinds.has('progress'), false, 'wish should not allow progress');
  assert.equal(wishKinds.has('rating'), false, 'wish should not allow rating');
});

test('state control hint mentions 二刷 when done', () => {
  const root = new FakeElement('div');
  renderDetail(fakeDocument, root as unknown as HTMLElement, item(), { base: '/', editing: true });
  assert.match(root.byClass('shelf-edit__hint')!.textContent, /二刷/);
  assert.equal(root.find((el) => el.dataset.edit === 'progress'), null);
});

test('progress range disabled without total', () => {
  const root = new FakeElement('div');
  renderDetail(fakeDocument, root as unknown as HTMLElement, doingItem(null), { base: '/', editing: true });
  const range = root.find((el) => el.dataset.edit === 'progress')!;
  assert.equal(range.disabled, true);
  assert.equal(root.find((el) => el.dataset.edit === 'total')!.getAttribute('placeholder'), '设置总数');

  const set = new FakeElement('div');
  renderDetail(fakeDocument, set as unknown as HTMLElement, doingItem(12), { base: '/', editing: true });
  const live = set.find((el) => el.dataset.edit === 'progress')!;
  assert.equal(live.disabled, false);
  assert.equal(live.getAttribute('max'), '12');
  assert.equal(live.value, '2');
  const steps = set.findAll(el => el.dataset.edit === 'progress-step');
  assert.deepEqual(steps.map(el => el.dataset.value), ['-1', '1']);
  assert.equal(steps.every(el => !el.disabled), true);
  assert.equal(root.findAll(el => el.dataset.edit === 'progress-step').every(el => !el.disabled), true);
});

const covers = { 'media/shelf/db1.webp': { v: 'abc12345', ph: 'data:image/webp;base64,PH' } };
const fire = (node: FakeElement, type: string) => node.listeners.get(type)?.forEach((listener) => listener({}));

test('grid cover is the small versioned thumb over a blurred stand-in', () => {
  const button = renderItem(fakeDocument, item(), '/site/', covers) as unknown as FakeElement;
  const img = button.find((el) => el.tagName === 'img')!;
  assert.equal(img.getAttribute('src'), '/site/media/shelf/thumbs/db1.webp?v=abc12345');
  assert.equal(img.getAttribute('loading'), null);
  const standIn = button.byClass('shelf-item__ph');
  assert.equal(standIn?.style.getPropertyValue('--ph'), 'url("data:image/webp;base64,PH")');
  assert.equal(standIn?.getAttribute('aria-hidden'), 'true');
});

test('the cover fades in once loaded, then the stand-in goes', () => {
  const button = renderItem(fakeDocument, item(), '/', covers) as unknown as FakeElement;
  const img = button.find((el) => el.tagName === 'img')!;
  assert.ok(img.classList.contains('is-loading'));
  fire(img, 'load');
  assert.equal(img.classList.contains('is-loading'), false);
  assert.ok(button.byClass('shelf-item__ph'), 'stand-in stays while the cover fades in');
  fire(img, 'transitionend');
  assert.equal(button.byClass('shelf-item__ph'), null);
});

test('a broken thumb falls back to the full cover, then to the lettered blank', () => {
  const button = renderItem(fakeDocument, item(), '/', covers) as unknown as FakeElement;
  const img = button.find((el) => el.tagName === 'img')!;
  fire(img, 'error');
  assert.equal(img.getAttribute('src'), '/media/shelf/db1.webp');
  assert.ok(button.find((el) => el.tagName === 'img'));
  fire(img, 'error');
  assert.equal(button.find((el) => el.tagName === 'img'), null);
  assert.equal(button.byClass('shelf-item__ph'), null);
  assert.ok(button.byClass('shelf-item__blank'));
});

test('a cover the index does not know is used as stored, with no stand-in', () => {
  const button = renderItem(fakeDocument, item({ cover: 'media/shelf/new.webp' }), '/', covers) as unknown as FakeElement;
  assert.equal(button.find((el) => el.tagName === 'img')?.getAttribute('src'), '/media/shelf/new.webp');
  assert.equal(button.byClass('shelf-item__ph'), null);
});

test('the detail shows the full cover over the stand-in', () => {
  const root = new FakeElement('div');
  renderDetail(fakeDocument, root as unknown as HTMLElement, item(), { ...ctx, covers });
  assert.equal(root.find((el) => el.tagName === 'img')?.getAttribute('src'), '/media/shelf/db1.webp');
  assert.ok(root.byClass('shelf-item__ph'));
});

test('thumbSrc names the grid image for prefetching', () => {
  assert.equal(thumbSrc('media/shelf/db1.webp', '/site/', covers), '/site/media/shelf/thumbs/db1.webp?v=abc12345');
  assert.equal(thumbSrc('media/shelf/x.webp', '/', covers), '/media/shelf/x.webp');
  assert.equal(thumbSrc('data:image/webp;base64,AAAA', '/', covers), 'data:image/webp;base64,AAAA');
});

test('only active covers have a gauge, and an unknown total is never a made-up percentage', () => {
  const active = (value: number, all: number | null, unit: '页' | '%' = '页') => {
    const work = item({ rounds: [{ state: 'doing', start: null, end: null, rating: null,
      progress: { value, all, unit }, notes: [] }] });
    return renderItem(fakeDocument, work, '/') as unknown as FakeElement;
  };
  assert.equal(active(42, null).byClass('shelf-item__progress')?.dataset.unknown, '');
  assert.match(active(42, null).getAttribute('aria-label') ?? '', /42 页/);
  assert.equal(active(25, null, '%').byClass('shelf-item__progress')?.style.getPropertyValue('--progress'), '0.25');
  assert.equal(active(30, 20).byClass('shelf-item__progress')?.style.getPropertyValue('--progress'), '1');
  assert.equal((renderItem(fakeDocument, item(), '/') as unknown as FakeElement).byClass('shelf-item__progress'), null);
});

test('game details show Steam achievements independently in both modes', () => {
  for (const editing of [false, true]) {
    const root = new FakeElement('div');
    const game = item({format:'game',category:'game'});
    const steam = {id:813230,hours:14.5,earned:20,total:20};
    renderDetail(fakeDocument, root as unknown as HTMLElement, game, {...ctx, editing, steam});
    const line = root.byClass('shelf-steam-line');
    assert.ok(line && line.classList.contains('is-perfect'));
    assert.match(line.textContent,/14.5 小时.*全成就 20 \/ 20/);
    assert.equal(game.rounds[0].progress,null);
  }
});

test('renderDetailInfo builds only the info panel with minimalist metadata and safe preview cover attributes', () => {
  const rich = item({
    cast: ['浅沼晋太郎'], press: '某出版社', tags: ['神作'], source: 'https://movie.douban.com/subject/1/',
  });
  const viewInfo = renderDetailInfo(fakeDocument, rich, { base: '/', editing: false }) as unknown as FakeElement;
  assert.equal(viewInfo.className, 'shelf-detail__info');
  assert.equal(viewInfo.byClass('shelf-detail__cover'), null);
  assert.equal(viewInfo.byClass('shelf-detail__aka'), null);
  assert.equal(viewInfo.byClass('shelf-detail__meta'), null);
  assert.ok(viewInfo.textContent.includes('四叠半神话大系'));
  assert.ok(viewInfo.textContent.includes('# 神作'));
  assert.equal(viewInfo.textContent.includes('汤浅政明'), false);
  assert.equal(viewInfo.textContent.includes('浅沼晋太郎'), false);
  assert.equal(viewInfo.textContent.includes('The Tatami Galaxy'), false);
  assert.equal(viewInfo.allByClass('shelf-detail__chip').length, 1);

  const proxied = renderItem(fakeDocument, item({ cover: 'https://eigh-bit-shelf.pages.dev/image?url=https%3A%2F%2Fimg1.doubanio.com%2Fa.jpg' }), '/') as unknown as FakeElement;
  assert.equal(proxied.find((el) => el.tagName === 'img')?.getAttribute('crossorigin'), 'anonymous');

  const direct = renderItem(fakeDocument, item({ cover: 'https://lain.bgm.tv/pic/cover/c/a.jpg' }), '/') as unknown as FakeElement;
  assert.equal(direct.find((el) => el.tagName === 'img')?.getAttribute('referrerpolicy'), 'no-referrer');
  assert.equal(direct.find((el) => el.tagName === 'img')?.getAttribute('crossorigin'), null);
});
