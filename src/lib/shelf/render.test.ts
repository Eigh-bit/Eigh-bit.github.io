import test from 'node:test';
import assert from 'node:assert/strict';
import type { ShelfItem } from './types.ts';
import { renderDetail, renderItem, tabCounts } from './render.ts';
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
