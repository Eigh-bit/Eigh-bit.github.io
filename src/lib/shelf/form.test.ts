import test from 'node:test';
import assert from 'node:assert/strict';
import { coverPath, newItemId, parseForm, splitList } from './form.ts';

test('splitList accepts ASCII and CJK separators', () => {
  assert.deepEqual(splitList(' a, b，c、 d ;e；; '), ['a', 'b', 'c', 'd', 'e']);
  assert.deepEqual(splitList('a, a'), ['a']);
  assert.deepEqual(splitList(''), []);
});

test('parseForm requires a title and checks numbers and URLs', () => {
  const bad = parseForm({ title: '  ', category: 'game', year: '20x', length: '-3', source: 'javascript:alert(1)' });
  assert.deepEqual(Object.keys(bad.errors).sort(), ['length', 'source', 'title', 'year']);

  const good = parseForm({
    title: ' 艾尔登法环 ', category: 'game', year: '2022', aka: 'Elden Ring', creators: '宫崎英高、FromSoftware',
    cast: '', press: '', length: '', genres: '动作，RPG', tags: '魂系', source: 'https://bgm.tv/subject/1',
  });
  assert.deepEqual(good.errors, {});
  assert.deepEqual(good.fields, {
    title: '艾尔登法环', category: 'game', year: 2022, aka: ['Elden Ring'], creators: ['宫崎英高', 'FromSoftware'],
    cast: [], press: null, length: null, genres: ['动作', 'RPG'], tags: ['魂系'], source: 'https://bgm.tv/subject/1',
  });
});

test('parseForm rejects unknown categories', () => {
  assert.ok(parseForm({ title: 'x', category: 'opera' }).errors.category);
});

test('newItemId and coverPath', () => {
  assert.equal(newItemId(0), 'm0');
  assert.match(newItemId(Date.UTC(2026, 11, 11)), /^m[0-9a-z]+$/);
  assert.equal(coverPath('m1'), 'media/shelf/m1.webp');
});

test('valuesFromDetails prefills the form from a search pick', async () => {
  const { valuesFromDetails } = await import('./form.ts');
  const values = valuesFromDetails({
    title: '三体', category: 'book', year: 2008, aka: [], creators: ['刘慈欣'], press: '重庆出版社', length: 302,
    genres: [], source: 'https://book.douban.com/subject/2567698/', coverUrl: 'https://img3.doubanio.com/x.jpg',
  });
  assert.deepEqual(values, {
    title: '三体', category: 'book', year: '2008', aka: '', creators: '刘慈欣', cast: '', press: '重庆出版社',
    length: '302', genres: '', tags: '', source: 'https://book.douban.com/subject/2567698/',
  });
  assert.deepEqual(parseForm(values).errors, {});
});
