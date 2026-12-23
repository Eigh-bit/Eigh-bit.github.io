export const categories = ['动漫','生活','截图','碎片'] as const;
export type Category = typeof categories[number];
export interface Photo {
  id: string;
  width: number;
  height: number;
  category: Category;
  featured: boolean;
}
// How many featured photos hang in the big frame at once.
export const limit = 5;
export function showcase(photos: Photo[], previous: Photo[] = [], random = Math.random) {
  const pool = photos.filter(p => p.featured);
  for (let i=pool.length-1; i>0; i--) {
    const j = Math.floor(random()*(i+1));
    [pool[i],pool[j]] = [pool[j],pool[i]];
  }
  const old = new Set(previous.map(p=>p.id));
  const group = pool.slice(0,limit);
  // Even with a small collection, the shuffle button should change the view.
  if (pool.length > limit && group.every(p=>old.has(p.id))) {
    group[0] = pool[limit];
  } else if (group.length > 1 && group.every((p,i)=>p.id===previous[i]?.id)) {
    group.push(group.shift()!);
  }
  return group;
}

// The featured photos hang in one frame as a slicing tree: every split is a
// row or a column. Photos are never cropped, so the height of any subtree is
// a straight line in its width, h = k*w + m, and the whole tree solves exactly.
export type Split = { index: number } | { across: boolean; a: Split; b: Split };
export interface Placed { index: number; x: number; y: number; w: number; h: number }
export interface Hanging { tree: Split; items: Placed[]; width: number; height: number }
export interface Wall {
  gap: number;
  /** Tallest and widest proportions (width / height) the frame should take. */
  shape: [number, number];
  /** Photos with a shorter side below this look lost. */
  min: number;
}
interface Line { k: number; m: number }

function line(tree: Split, ratios: number[], gap: number): Line {
  if ('index' in tree) return {k:1/ratios[tree.index],m:0};
  const a = line(tree.a,ratios,gap);
  const b = line(tree.b,ratios,gap);
  if (!tree.across) return {k:a.k+b.k,m:a.m+b.m+gap};
  const sum = 1/a.k+1/b.k;
  return {k:1/sum,m:(a.m/a.k+b.m/b.k-gap)/sum};
}

/** Hangs one tree in the given width. A tree that would be too tall is narrowed instead. */
export function hang(tree: Split, ratios: number[], width: number, wall: Wall): Hanging {
  const {k,m} = line(tree,ratios,wall.gap);
  const tallest = width/wall.shape[0];
  let height = k*width+m;
  if (height > tallest) {
    height = tallest;
    width = (height-m)/k;
  }
  const items: Placed[] = [];
  function place(node: Split, x: number, y: number, w: number, h: number) {
    if ('index' in node) { items.push({index:node.index,x,y,w,h}); return; }
    const a = line(node.a,ratios,wall.gap);
    if (node.across) {
      const first = (h-a.m)/a.k;
      place(node.a,x,y,first,h);
      place(node.b,x+first+wall.gap,y,w-first-wall.gap,h);
    } else {
      const first = a.k*w+a.m;
      place(node.a,x,y,w,first);
      place(node.b,x,y+first+wall.gap,w,h-first-wall.gap);
    }
  }
  place(tree,0,0,width,height);
  return {tree,items,width,height};
}

const signature = (hanging: Hanging) => hanging.items
  .map(p=>[p.index,Math.round(p.x),Math.round(p.y)].join()).sort().join('|');

/** Tries many random trees and picks one of the best, different from `previous` when it can. */
export function compose(ratios: number[], width: number, wall: Wall, previous?: Hanging, random = Math.random): Hanging {
  if (!ratios.length || ratios.length > limit) throw new RangeError('Invalid mosaic size');
  function grow(order: number[]): Split {
    if (order.length === 1) return {index:order[0]};
    const cut = 1+Math.floor(random()*(order.length-1));
    return {across:random()<.5,a:grow(order.slice(0,cut)),b:grow(order.slice(cut))};
  }
  const order = ratios.map((_,i)=>i);
  // A single row always has room, whatever the proportions.
  const row = order.slice(1).reduce<Split>((a,index)=>({across:true,a,b:{index}}),{index:0});
  const before = previous && signature(previous);
  const found: { hanging: Hanging; cost: number }[] = [];
  for (let n=0; n<(ratios.length>1 ? 3000 : 1); n++) {
    for (let i=order.length-1; i>0; i--) {
      const j = Math.floor(random()*(i+1));
      [order[i],order[j]] = [order[j],order[i]];
    }
    const hanging = hang(n ? grow(order) : row,ratios,width,wall);
    const {items} = hanging;
    const shortest = Math.min(...items.map(p=>Math.min(p.w,p.h)));
    if (!(shortest > 0)) continue;
    const biggest = Math.max(...items.map(p=>p.w*p.h))/(hanging.width*hanging.height);
    let cost = Math.max(0,hanging.width/hanging.height-wall.shape[1])*9
      + (1-hanging.width/width)*9
      + Math.max(0,wall.min-shortest)*.06
      + Math.max(0,30-shortest)
      + (ratios.length>2 ? Math.abs(biggest-.42)*2 : 0);
    if (before && signature(hanging) === before) cost += 99;
    found.push({hanging,cost});
  }
  found.sort((a,b)=>a.cost-b.cost);
  const best = found.slice(0,8).filter(p=>p.cost < found[0].cost+.35);
  return best[Math.floor(random()*best.length)].hanging;
}

export interface Shelf { gapX: number; gapY: number; mat: number; target: number }

/**
 * Library rows: photos keep their order and whole picture, and each row is
 * scaled to fill the width at a height near the target. Boxes include the mat.
 */
export function libraryRows(ratios: number[], width: number, {gapX,gapY,mat,target}: Shelf) {
  const items: Placed[] = [];
  let row: number[] = [];
  let y = 0;
  const heightOf = (indices: number[]) =>
    (width-(indices.length-1)*gapX-indices.length*2*mat)/indices.reduce((sum,i)=>sum+ratios[i],0);
  function flush(last: boolean) {
    const h = Math.min(heightOf(row),last ? target : target*1.7);
    let x = 0;
    for (const index of row) {
      const w = ratios[index]*h+2*mat;
      items.push({index,x,y,w,h:h+2*mat});
      x += w+gapX;
    }
    y += h+2*mat+gapY;
    row = [];
  }
  ratios.forEach((_,index)=>{
    const next = heightOf([...row,index]);
    if (row.length && next < target && Math.abs(heightOf(row)-target) < Math.abs(next-target)) flush(false);
    row.push(index);
    if (heightOf(row) <= target) flush(false);
  });
  if (row.length) flush(true);
  return {items,height:Math.max(0,y-gapY)};
}
