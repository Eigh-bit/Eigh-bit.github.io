import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {matches,entry,portrait} from './import-played.mjs';
const g={id:813230,minutes:1,name:'ANIMAL WELL'};
test('skip zero, non-games and existing game aliases',()=>{
  assert.equal(entry({...g,minutes:0}),null);
  assert.equal(entry(g,{type:'music'}),null);
  const row=entry(g,{name:'动物井'},'2026-12-27');
  assert.equal(row.rounds[0].end,null);
  assert.equal(matches(g,[{...row,id:'bgm415363'}]).title,'动物井');
  assert.equal(matches(g,[{...row,id:'manual',aka:['Animal Well']}]).title,'动物井');
});
test('portrait and landscape covers are supported',async()=>{
  for (const height of [160,450]) {
    const image=await sharp({create:{width:300,height,channels:3,background:'navy'}}).png().toBuffer();
    const m=await sharp(await portrait(image)).metadata();
    assert.deepEqual([m.width,m.height,m.format],[300,450,'webp']);
  }
});
