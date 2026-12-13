export const categories = ['动漫','生活','截图','碎片'] as const;
export type Category = typeof categories[number];
export interface Photo {
  id: string;
  width: number;
  height: number;
  category: Category;
  featured: boolean;
}
export const limit = 9;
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

export function layoutWeights(count: number, random = Math.random) {
  const weights = Array.from({length:count},()=>.76 + random()*.66);
  if (count>2) weights[Math.floor(random()*count)] = count>4 ? 2.35 : 1.65;
  return weights;
}

// Pack consecutive photos into rows near the chosen density. Widths are
// proportional to the true ratios, so every frame retains the whole photo.
export function photoRows(photos: Photo[], density: number) {
  const rows: Photo[][] = [];
  let row: Photo[] = [];
  let sum = 0;
  for (const photo of photos) {
    const ratio = photo.width/photo.height;
    if (row.length && sum+ratio/2 >= density) {
      rows.push(row);
      row = [];
      sum = 0;
    }
    row.push(photo);
    sum += ratio;
  }
  if (row.length) rows.push(row);
  return rows;
}

// A slicing tree covers its parent's entire rectangle. Each cut is a shared
// grid line, so subpixel rounding never leaves a crack between neighbours.
export type Tile = { index: number } | { across: boolean; share: number; a: Tile; b: Tile };
type Layout = { tile: Tile; cost: number };

export function mosaic(ratios: number[], target: number, weights = layoutWeights(ratios.length)): Tile {
  if (!ratios.length || ratios.length > limit) throw new RangeError('Invalid mosaic size');
  const sum = (start: number, end: number) => weights.slice(start,end).reduce((x,y)=>x+y,0);
  const memo = new Map<string, Layout>();
  function solve(start: number, end: number, aspect: number): Layout {
    if (end-start === 1) {
      const source = Math.max(.42,Math.min(2.6,ratios[start]));
      const crop = Math.abs(Math.log(aspect/source));
      const strip = Math.max(0,Math.log(.62/aspect),Math.log(aspect/2.1));
      return {tile:{index:start}, cost: crop**2 * weights[start] + 8*strip**2};
    }
    const key = [start,end,Math.round(Math.log(aspect)*20)].join(':');
    const cached = memo.get(key);
    if (cached) return cached;
    let best: Layout | undefined;
    const total = sum(start,end);
    for (let mid=start+1; mid<end; mid++) {
      const share = sum(start,mid)/total;
      for (const across of [true,false]) {
        if ((aspect>3.2 && !across) || (aspect<.36 && across)) continue;
        const a = solve(start,mid,across ? aspect*share : aspect/share);
        const b = solve(mid,end,across ? aspect*(1-share) : aspect/(1-share));
        const cost = a.cost+b.cost;
        if (!best || cost < best.cost) best = {cost,tile:{across,share,a:a.tile,b:b.tile}};
      }
    }
    memo.set(key,best!);
    return best!;
  }
  return solve(0,ratios.length,target).tile;
}
