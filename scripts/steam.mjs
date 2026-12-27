// Public Steam Community fallback and optional Web API enrichment.
import {loadLibrary, matchGame} from './steam-api.mjs';
import {readFile, writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

const profile = 'https://steamcommunity.com/profiles/76561198261346191/';
const file = new URL('../src/data/steam.json', import.meta.url);
export const apps = {bgm368119:1875580, bgm415363:813230, db35151783:2651280, bgm584744:3751230, bgm437526:4115450};
const plain = s => s.replace(/<[^>]*>/g,' ').replace(/&nbsp;|&#160;/g,' ').replace(/&amp;/g,'&').replace(/&#39;/g,"'").replace(/\s+/g,' ').trim();
const num = s => Number(s.replaceAll(',',''));
export function stats(html) {
  const text = plain(html);
  const h = text.match(/([\d,.]+) (?:hrs?|hours?) (?:on record|played)/i);
  const a = text.match(/([\d,]+)\s*(?:\/|of)\s*([\d,]+)\s*(?:\([^)]*%\)\s*)?achievements?\b/i);
  const result = {};
  if (h && Number.isFinite(num(h[1]))) result.hours = num(h[1]);
  if (a && num(a[2]) > 0 && num(a[1]) <= num(a[2])) {
    result.earned = num(a[1]);
    result.total = num(a[2]);
  }
  return result;
}

export function recent(html) {
  const list = [];
  for (const block of html.split(/<div\s+class="recent_game"[^>]*>/i).slice(1,4)) {
    const title = block.match(/class="game_name"[^>]*>\s*<a[^>]*href="[^"]*\/app\/(\d+)[^"]*"[^>]*>([\s\S]*?)<\/a>/i);
    if (!title) continue;
    const name = plain(title[2]).slice(0,120);
    const data = stats(block.split(/class="(?:recentgame_quicklinks|commentthread_area)/)[0]);
    if (name && data.hours != null) list.push({id:Number(title[1]),name,...data});
  }
  return list;
}

export function library(html) {
  const result = new Map();
  for (const game of html.matchAll(/<game>([\s\S]*?)<\/game>/g)) {
    const id = game[1].match(/<appID>(\d+)/)?.[1];
    const h = game[1].match(/<hoursOnRecord>([\d,.]+)/)?.[1];
    if (id && h && Number.isFinite(num(h))) result.set(Number(id),num(h));
  }
  const attr = html.match(/data-profile-gameslist="([^"]+)"/)?.[1];
  if (attr) {
    try {
      const list = JSON.parse(attr.replaceAll('&quot;','"').replaceAll('&#34;','"').replaceAll('&amp;','&'));
      for (const game of list.rgGames ?? []) {
        const minutes = game.playtime_forever ?? game.minutes_forever;
        const h = Number.isFinite(minutes) ? Math.round(minutes / 6) / 10 : num(String(game.hours_forever));
        if (Number.isFinite(h) && h > 0) result.set(Number(game.appid), h);
      }
    } catch { console.warn('Steam library format unavailable'); }
  }
  return result;
}

export function personalStats(html) {
  // Steam sends missing game profiles back to the account's recent activity.
  if (/class="recent_game/i.test(html)) return {};
  return stats(html);
}

const day = () => new Date().toISOString().slice(0,10);
export function validDestination(requested, final) {
  const game = new URL(requested).pathname.match(/\/stats\/(\d+)/)?.[1];
  if (!game) return true;
  const destination = new URL(final);
  return destination.hostname === 'steamcommunity.com' &&
    (destination.pathname.split('/').includes(game) || destination.searchParams.get('appid') === game);
}

async function get(url) {
  try {
    const r = await fetch(url,{signal:AbortSignal.timeout(9000)});
    if (!validDestination(url, r.url)) return '';
    if (r.ok && new URL(r.url).hostname === new URL(url).hostname) return await r.text();
  } catch {}
  return '';
}

export async function sync(shelf, previous, read = get, api = null) {
  const rows = recent(await read(profile+'?l=english'));
  const hours = new Map();
  if (api) {
    for (const {id,hours:h} of api.owned.values()) if (h != null) hours.set(id,h);
  } else {
    for (const suffix of ['&xml=1','']) {
      const result = library(await read(profile+'games/?tab=all&l=english'+suffix));
      for (const [id,h] of result) hours.set(id,h);
      if (hours.size) break;
    }
  }
  const candidates = new Map(rows.map(r=>[r.id,r]));
  if (api) for (const [id,game] of api.owned) candidates.set(id,game);
  for (const row of rows) if (hours.has(row.id)) row.hours = hours.get(row.id);
  const items = {};
  for (const work of shelf.filter(w=>w.format==='game')) {
    const id = apps[work.id] || Number(work.source?.match(/^https:\/\/store\.steampowered\.com\/app\/(\d+)/)?.[1])
      || matchGame(work, [...candidates.values()])
      || previous.items[work.id]?.id;
    if (!Number.isSafeInteger(id) || id<=0) continue;
    if (api && id === 4115450) console.log('Steam Phantom Blade Zero: owned list',api.ownedIds.has(id),'hours available',hours.has(id));
    const old = previous.items[work.id];
    const last = api?.owned.get(id)?.last;
    const row = rows.find(r=>r.id===id);
    const counts = api ? await api.achievements(id) : {};
    const fallback = row || (counts.total ? {} : personalStats(await read(profile+'stats/'+id+'/?tab=achievements&l=english')));
    const data = {...fallback,...counts};
    if (row) Object.assign(row,counts);
    if (hours.has(id)) data.hours = hours.get(id);
    if (data.hours == null && data.total == null) {
      if (old?.id===id) items[work.id]=old;
      continue;
    }
    items[work.id]={...(old?.id===id ? old : {}),id,...data,...(last ? {last} : {}),date:day()};
  }
  console.log("Steam shelf coverage: hours",Object.values(items).filter(i=>i.hours != null).length,"achievements",Object.values(items).filter(i=>i.total).length);
  console.log('Steam: recent',rows.length,'library',hours.size,'shelf matches',Object.keys(items).length);
  if (!rows.length) console.warn('::warning::Steam recent activity unavailable, retaining previous snapshot');
  return {date:rows.length ? day() : previous.date,recent:rows.length ? rows : previous.recent,items};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const shelf = JSON.parse(await readFile(new URL('../src/data/shelf.json',import.meta.url)));
  let previous = JSON.parse(await readFile(file));
  try {
    const last = JSON.parse(await get('https://eigh-bit.github.io/bookshelf/steam.json'));
    if (last.version === 2 && Array.isArray(last.recent) && last.items && last.date>=previous.date) previous = last;
  } catch {}
  const api = await loadLibrary(process.env.STEAM_API_KEY);
  if (!api) console.log('Steam: using public pages');
  const result = await sync(shelf,previous,get,api);
  await writeFile(file,JSON.stringify({version:2,...result},null,2)+'\n');
}
