import type { ShelfItem } from './types.ts';
import type { SteamRecord } from './render.ts';
import { current } from './model.ts';

export const platforms = { steam: 'Steam', switch: 'Switch', other: '其他' } as const;
export type Platform = keyof typeof platforms;
export type Records = Record<string, SteamRecord>;

export function platform(item: ShelfItem, record?: SteamRecord): Platform {
  if (item.platform) return item.platform;
  if (['bgm368119','bgm415363','db35151783','bgm584744','bgm437526'].includes(item.id)) return 'steam';
  if (record || /^steam\d+$/.test(item.id) || item.source?.startsWith('https://store.steampowered.com/app/')) return 'steam';
  if (['bgm249470','db38360814'].includes(item.id)) return 'switch';
  return 'other';
}

export function inState(item: ShelfItem, games: boolean, state: string) {
  if ((item.format === 'game') !== games) return false;
  const s = current(item).state;
  return s === state || (games && state === 'done' && s === 'doing');
}

export function ratio(r?: SteamRecord) {
  return r?.total && r.earned != null ? r.earned / r.total : -1;
}

export function hours(item: ShelfItem, r?: SteamRecord) {
  const p = current(item).progress;
  return r?.hours ?? (p?.unit === '小时' && p.value > 0 ? p.value : item.length);
}

export function statsFor(items: ShelfItem[], records: Records, games: boolean): [string,string][] {
  const played = items.filter(i => inState(i, games, 'done'));
  if (!games) return [[String(items.filter(i=>i.format!=="game").length),"收藏"],[String(played.length),"阅毕"],
    [String(items.filter(i=>inState(i,false,"doing")).length),"在读"],[String(items.filter(i=>inState(i,false,"wish")).length),"想要"]];
  let time = 0, perfect = 0, earned = 0;
  for (const item of played) {
    const r = records[item.id];
    time += hours(item,r) ?? 0;
    if (ratio(r) === 1) perfect++;
    earned += r?.earned ?? 0;
  }
  return [[String(played.length),'玩过'],[Math.round(time).toLocaleString('en-US'),'小时'],[String(perfect),'全成就'],[earned.toLocaleString('en-US'),'已解锁']];
}

export function orderGames(items: ShelfItem[], records: Records, order: string) {
  function score(item: ShelfItem) {
    const r = records[item.id];
    switch (order) {
      case 'hours': return hours(item,r) ?? -1;
      case 'ratio': return ratio(r);
      case 'rating': return current(item).rating ?? -1;
      case 'year': return item.year ?? -1;
      default: return r?.last || Date.parse(current(item).start || current(item).end || item.updated) / 1000 || 0;
    }
  }
  return items.slice().sort((a,b)=>score(b)-score(a));
}
