import test from 'node:test';
import assert from 'node:assert/strict';
import { mosaic, showcase, photoRows, layoutWeights, type Tile, type Photo } from './gallery.ts';

test('Mosaics preserve each source exactly once, with positive cuts filling the panel', () => {
  for (const aspect of [1.14,2.05,2.85]) for (let n=1;n<=9;n++) {
    const indices: number[] = [];
    function visit(tile: Tile, area: number): number {
      if ('index' in tile) { indices.push(tile.index); return area; }
      assert.ok(tile.share>0 && tile.share<1);
      return visit(tile.a,area*tile.share) + visit(tile.b,area*(1-tile.share));
    }
    const ratios = Array.from({length:n},(_,i)=>[.25,1,1.8,5][i%4]);
    assert.ok(Math.abs(visit(mosaic(ratios,aspect),1)-1)<1e-9);
    assert.deepEqual(indices,ratios.map((_,i)=>i));
  }
});
test('Only featured photos enter the mosaic',()=>{
  const photos: Photo[] = Array.from({length:12},(_,i)=>({id:String(i),width:320,height:240,featured:false,category:'生活'}));
  assert.equal(showcase(photos).length,0);
  photos[10].featured = true;
  assert.deepEqual(showcase(photos),[photos[10]]);
});

test('Shuffle avoids duplicates and changes the set when there are more than nine featured photos',()=>{
  const entries: Photo[] = Array.from({length:16},(_,i)=>({id:String(i),width:4,height:3,featured:i<12,category:'动漫'}));
  const group = showcase(entries,[],()=>.999);
  const changed = showcase(entries,group,()=>.999);
  assert.equal(new Set(changed).size,9);
  assert.ok(changed.every(p=>p.featured));
  assert.ok(changed.some(p=>!group.includes(p)));
  const pair = entries.slice(0,2);
  assert.deepEqual(showcase(pair,pair,()=>.999),[pair[1],pair[0]]);
  assert.notDeepEqual(layoutWeights(9,()=>.1),layoutWeights(9,()=>.7));
});

test('Mixed phone orientations preserve photo order at every density',()=>{
  const photos: Photo[] = [[4,3],[3,4],[9,16],[16,9],[3,4],[4,3],[1,1]].map(([width,height],i)=>({
    width,height,id:String(i),featured:false,category:'生活'
  }));
  for (const n of [2,3,4,5,6,7,8]) assert.deepEqual(photoRows(photos,n).flat(),photos);
  assert.ok(photoRows(photos,2).length>photoRows(photos,6).length);
});