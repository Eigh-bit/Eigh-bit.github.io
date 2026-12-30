import test from 'node:test';
import assert from 'node:assert/strict';
import { matchesMemory, change, parts, parseTags } from './memory.ts';

test('Links keep balanced parentheses, exclude punctuation and preserve the original text', () => {
  const text = '看（https://example.org/ab(c)），以及 www.example.com！<script>alert(1)</script>';
  assert.deepEqual(parts(text).filter(p => p.href).map(p => p.href), ['https://example.org/ab(c)', 'https://www.example.com/']);
  assert.equal(parts(text).map(p => p.text).join(''), text);
  assert.ok(parts('javascript:alert(1) https://user:pass@example.org').every(p => !p.href));
});

test('Tags support Chinese separators and stable deduplication', () => {
  assert.deepEqual(parseTags(' 海，风、海, 夏天, '), ['海','风','夏天']);
});

test('Memory changes retain unrelated remote entries and reject stale edits', () => {
  const a = { id:'a', title:'A', body:'hello', tags:[], date:'2026-10-12' };
  const b = { ...a, id:'b' };
  assert.deepEqual(change([a],undefined,b), [b,a]);
  assert.deepEqual(change([a,b],a,undefined), [b]);
  assert.throws(() => change([{...a,body:'remote'}],a,{...a,body:'local'}));
});

test('Search combines words across titles, dates and body, ignoring legacy tags, without case sensitivity', () => {
  const entry = { id:'1', title:'蓝色时刻', body:'Blue sea', date:'2026-12-10', tags:['摄影'] };
  assert.ok(!matchesMemory(entry,'摄影'));
  assert.ok(matchesMemory(entry,' 蓝色 BLUE 2026-12 '));
  assert.ok(matchesMemory(entry,'   '));
  assert.ok(!matchesMemory(entry,'蓝色 雨'));
});
