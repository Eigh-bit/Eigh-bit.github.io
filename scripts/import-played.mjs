import {readFile, writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {setTimeout as pause} from 'node:timers/promises';
import sharp from 'sharp';
import {loadLibrary} from './steam-api.mjs';
import {apps} from './steam.mjs';

const norm = s => s.replace(/[™®©]/g,'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
export function matches(game, shelf, extra = '') {
  const names = [game.name,extra].filter(Boolean).map(norm).filter(Boolean);
  return shelf.find(w=>w.format==='game' && (w.id==='steam'+game.id || apps[w.id]===game.id ||
    w.source?.match(/^https:\/\/store\.steampowered\.com\/app\/(\d+)/)?.[1]===String(game.id) ||
    (!apps[w.id] && !w.id.startsWith('steam') && [w.title,...w.aka].some(s=>names.includes(norm(s))))));
}

export function entry(game, meta, today) {
  if ([431960,1281930].includes(game.id) || !(game.minutes>0) || (meta?.type && !['game','demo','mod'].includes(meta.type))) return null;
  const title = meta?.name?.trim() || game.name;
  const id = 'steam'+game.id;
  const date = game.last>0 ? new Date((game.last+28800)*1000).toISOString().slice(0,10) : today;
  const year = Number(meta?.release_date?.date?.match(/\b(?:19|20)\d{2}\b/)?.[0]) || null;
  return {title,category:'game',year,aka:game.name===title?[]:[game.name],
    creators:meta?.developers || [],cast:[],press:null,length:null,
    genres:meta?.genres?.map(g=>g.description).filter(Boolean).slice(0,5)||[],
    source:'https://store.steampowered.com/app/'+game.id+'/',tags:[],id,
    cover:'media/shelf/'+id+'.webp',format:'game',
    rounds:[{state:'done',start:null,end:null,rating:null,progress:null,notes:[]}],
    updated:date>today?today:date};
}

async function get(url, json=false) {
  try {
    const r=await fetch(url,{signal:AbortSignal.timeout(8500)});
    if (!r.ok) return;
    if (json) return await r.json();
    if (r.headers.get('content-type')?.startsWith('image/')) return Buffer.from(await r.arrayBuffer());
  } catch {}
}

async function assets(games) {
  const index=new Map();
  for (let i=0;i<games.length;i+=20) {
    const query={ids:games.slice(i,i+20).map(g=>({appid:g.id})),context:{language:'schinese',country_code:'US'},
      data_request:{include_assets:true,include_release:true,include_basic_info:true}};
    const res=await get('https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?input_json='+encodeURIComponent(JSON.stringify(query)),true);
    for(const item of res?.response?.store_items||[]) index.set(item.appid||item.id,item);
  }
  return index;
}

export async function portrait(img) {
  const {width,height}=await sharp(img).metadata();
  if (width<120 || height<80) return;
  if (height>width) return sharp(img).resize(300,450).webp({quality:86}).toBuffer();
  // Preserve the complete logo on legacy landscape-only capsules.
  const base=await sharp(img).resize(300,450).blur(18).modulate({brightness:0.55}).png().toBuffer();
  const strip=await sharp(img).resize(300).png().toBuffer();
  return sharp(base).composite([{input:strip,gravity:'centre'}]).webp({quality:86}).toBuffer();
}

async function cover(id, meta, store) {
  const root='https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/'+id+'/';
  const path=store?.assets?.library_capsule;
  const paths=[path && !path.includes('..') && root+path,root+'library_600x900.jpg',
    'https://cdn.cloudflare.steamstatic.com/steam/apps/'+id+'/library_600x900.jpg',
    meta?.header_image?.match(/^https:\/\/[a-z0-9.-]+\.steamstatic\.com\//)?.[0] && meta.header_image,root+'header.jpg'];
  for (const url of new Set(paths.filter(Boolean))) {
    const img=await get(url);
    if (!img) continue;
    try {
      const result=await portrait(img);
      if (result) return {result,native:(await sharp(img).metadata()).height>(await sharp(img).metadata()).width};
    } catch {}
  }
}

async function run() {
  const api=await loadLibrary(process.env.STEAM_API_KEY);
  if (!api) throw Error('No Steam library');
  const file='src/data/shelf.json';
  const shelf=JSON.parse(await readFile(file,'utf8'));
  const today=new Date(Date.now()+28800000).toISOString().slice(0,10);
  const played=[...api.owned.values()].filter(g=>g.minutes>0).sort((a,b)=>b.minutes-a.minutes);
  const index=await assets(played);
  const additions=[];
  let existing=0, excluded=0, native=0, missing=0, localized=0;
  for(const g of played) {
    const store=index.get(g.id);
    const meta=(await get('https://store.steampowered.com/api/appdetails?appids='+g.id+'&l=schinese&cc=us',true))?.[g.id]?.data;
    await pause(280);
    const row=entry(g,meta,today);
    if(!row){excluded++;console.log('Excluded type',meta?.type);continue}
    const old=matches(g,shelf,row.title);
    if(old) existing++;
    if(old?.cover) continue;
    if (!meta && store?.name && store.name!==row.title) {row.aka=[row.title];row.title=store.name}
    const art=await cover(g.id,meta,store);
    if(art) {
      await writeFile('public/'+row.cover,art.result);
      if (art.native) native++;
    } else { missing++; console.log('Missing cover for played game',g.id);row.cover=null }
    if(old) {old.cover=row.cover;continue}
    if(meta?.developers?.length) localized++;
    additions.push(row);
    console.log('Played game',g.id,JSON.stringify(row.title),art?.native?'portrait':art?'landscape':'missing');
  }
  console.log('Import summary',JSON.stringify({played:played.length,existing,excluded,added:additions.length,native,missing,metadata:localized}));
  if (missing > Math.max(3,played.length*0.1)) throw Error('Insufficient artwork coverage');
  if (new Set(additions.map(g=>g.id)).size!==additions.length) throw Error('Duplicate Steam ID');
  const all=[...shelf,...additions].sort((a,b)=>b.updated.localeCompare(a.updated));
  await writeFile(file,JSON.stringify(all,null,1)+'\n');
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) await run();
