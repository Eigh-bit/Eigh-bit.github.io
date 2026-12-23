import test from 'node:test';
import assert from 'node:assert/strict';
import { compose, hang, libraryRows, limit, showcase, type Placed, type Photo } from './gallery.ts';

const near = (a: number, b: number) => Math.abs(a-b) < 1e-6*Math.max(1,Math.abs(b));
function seeded(seed: number) {
  return () => (seed = (seed*16807)%2147483647)/2147483647;
}
function overlaps(items: Placed[]) {
  return items.some((a,i)=>items.slice(i+1).some(b=>
    a.x < b.x+b.w-.01 && b.x < a.x+a.w-.01 && a.y < b.y+b.h-.01 && b.y < a.y+a.h-.01));
}
const desktop = {gap:7,shape:[2.1,2.75] as [number,number],min:118};
const phone = {gap:5,shape:[.72,1.15] as [number,number],min:70};
const sets = [[1.5],[.5625],[5],[.5,.5],[1.5,.67],[.05,20],[.25,1,1.8],[4,4,4,4],[.5,.5,.5,.5,.5],[1.78,1.5,.67,1,1.33],[.25,5,1,.4,3]];

test('The frame shows every photo whole, once, inside its bounds',()=>{
  for (const [width,wall] of [[1150,desktop],[336,phone]] as const) for (const ratios of sets) {
    const {items,...frame} = compose(ratios,width,wall,undefined,seeded(7));
    assert.deepEqual(items.map(p=>p.index).sort(),ratios.map((_,i)=>i));
    for (const p of items) {
      assert.ok(p.w>0 && p.h>0);
      assert.ok(near(p.w/p.h,ratios[p.index]));
      assert.ok(p.x>-1e-6 && p.y>-1e-6 && p.x+p.w<frame.width+1e-6 && p.y+p.h<frame.height+1e-6);
    }
    assert.ok(!overlaps(items));
    assert.ok(frame.width<=width+1e-6 && frame.height<=width/wall.shape[0]+1e-6);
  }
});

test('Changing the layout moves the photos, and a layout refits to a new width',()=>{
  const ratios = [1.78,1.5,.67,1,1.33];
  const random = seeded(3);
  const first = compose(ratios,1150,desktop,undefined,random);
  assert.notDeepEqual(compose(ratios,1150,desktop,first,random).items,first.items);
  const narrow = hang(first.tree,ratios,900,desktop);
  assert.deepEqual(narrow.items.map(p=>p.index),first.items.map(p=>p.index));
  assert.ok(narrow.width<=900);
  assert.throws(()=>compose([],1150,desktop),RangeError);
});

test('Only featured photos enter the mosaic',()=>{
  const photos: Photo[] = Array.from({length:12},(_,i)=>({id:String(i),width:320,height:240,featured:false,category:'生活'}));
  assert.equal(showcase(photos).length,0);
  photos[10].featured = true;
  assert.deepEqual(showcase(photos),[photos[10]]);
});

test('Shuffle avoids duplicates and changes the set when more photos are featured than fit',()=>{
  const entries: Photo[] = Array.from({length:16},(_,i)=>({id:String(i),width:4,height:3,featured:i<12,category:'动漫'}));
  const group = showcase(entries,[],()=>.999);
  const changed = showcase(entries,group,()=>.999);
  assert.equal(new Set(changed).size,limit);
  assert.ok(changed.every(p=>p.featured));
  assert.ok(changed.some(p=>!group.includes(p)));
  const pair = entries.slice(0,2);
  assert.deepEqual(showcase(pair,pair,()=>.999),[pair[1],pair[0]]);
});

test('Library rows keep the order and the whole photo at every density',()=>{
  const ratios = [4/3,3/4,9/16,16/9,3/4,4/3,1,6,.2,1.5,1.5];
  for (const width of [340,760,1180]) for (const target of [86,122,178,262]) {
    const {items,height} = libraryRows(ratios,width,{gapX:12,gapY:20,mat:8,target});
    assert.deepEqual(items.map(p=>p.index),ratios.map((_,i)=>i));
    for (const p of items) {
      assert.ok(near((p.w-16)/(p.h-16),ratios[p.index]));
      assert.ok(p.x+p.w<=width+1e-6 && p.y+p.h<=height+1e-6);
    }
    assert.ok(!overlaps(items));
  }
  assert.deepEqual(libraryRows([],300,{gapX:12,gapY:20,mat:8,target:100}),{items:[],height:0});
});
