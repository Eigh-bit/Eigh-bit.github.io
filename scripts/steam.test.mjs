import test from 'node:test';
import assert from 'node:assert/strict';
import {sync, stats, recent, library, validDestination} from './steam.mjs';

const page = '<div class="recent_game"><div class="game_name"><a href="https://steamcommunity.com/app/813230">ANIMAL WELL</a></div>33 hrs on record <span>38 / 42 Achievements</span></div>';
const shelf = [{id:'bgm415363',format:'game',title:'动物井',aka:[]},{id:'other',format:'print'}];
const before = {date:'2026-01-01',recent:[],items:{bgm415363:{id:813230,hours:1,earned:2,total:3}}};
test('public Steam data: parse hours and distinct achievement formats',()=>{
  assert.deepEqual(recent(page),[{id:813230,name:'ANIMAL WELL',hours:33,earned:38,total:42}]);
  assert.deepEqual(stats('1,100.5 hours played 0 of 20 (0%) achievements earned'),{hours:1100.5,earned:0,total:20});
  assert.deepEqual(stats('private profile 12 / 0 achievements'),{});
  assert.equal(library('<game><appID>7</appID><hoursOnRecord>1,432.5</hoursOnRecord></game>').get(7),1432.5);
});
test('public Steam data: only shelf matches, no writes to original records',async()=>{
  const result = await sync(shelf,before,async u=>u.includes('/games/')?'':page);
  assert.deepEqual(Object.keys(result.items),['bgm415363']);
  assert.equal(result.items.bgm415363.earned,38);
  assert.equal(before.items.bgm415363.earned,2);
  assert.equal(shelf[0].hours,undefined);
});
test('public Steam data: retain previous values on partial or failed fetch',async()=>{
  assert.deepEqual(await sync(shelf,before,async()=>''),before);
  const partial=await sync(shelf,before,async u=>u.includes('/stats/')?'3 of 3 achievements earned':'');
  assert.equal(partial.items.bgm415363.hours,1);
  assert.equal(partial.items.bgm415363.earned,3);
});
test('a redirect to recent activity cannot assign Cuphead stats to an unrelated title',async()=>{
  const previous={date:'2026-12-27',recent:[],items:{}};
  const result=await sync([{format:'game',id:'bgm584744'}],previous,async()=>page);
  assert.deepEqual(result.items,{});
});
test('parse Steam public games page with minutes or formatted hours',()=>{
  const attr=JSON.stringify({rgGames:[{appid:1,playtime_forever:90},{appid:2,hours_forever:'1,201.5'}]}).replaceAll('"','&quot;');
  assert.deepEqual([...library('data-profile-gameslist="'+attr+'"')],[[1,1.5],[2,1201.5]]);
});
test('shared Steam header on a personal achievement page is valid',async()=>{
  const result=await sync([{format:'game',id:'bgm437526'}],{date:'',recent:[],items:{}},async u=>u.includes('/stats/')?'<div class="profile_header_bg"></div>66 of 66 (100%) achievements earned':'');
  assert.equal(result.items.bgm437526.earned,66);
});
test('redirects must preserve game identity',()=>{
  const base='https://steamcommunity.com/profiles/76561198261346191/';
  const request=base+'stats/4115450/?tab=achievements';
  assert.ok(validDestination(request,base+'achievements/4115450'));
  assert.ok(!validDestination(request,base));
  assert.ok(!validDestination(request,base+'stats/813230/'));
});

import {loadLibrary, matchGame} from './steam-api.mjs';
test('API pulls full library but emits only shelf matches and no credentials', async()=>{
  const requests=[];
  const api=await loadLibrary('test-only',async(url,opts)=>{
    requests.push([url,opts]);
    const payload=requests.length===1 ? {response:{games:[
      {appid:813230,name:'Animal Well',playtime_forever:90},
      {appid:100,name:'unlisted title',playtime_forever:1000}
    ]}} : {playerstats:{success:true,steamID:'76561198261346191',achievements:[{achieved:1},{achieved:0}]}};
    return {ok:true,json:async()=>payload};
  });
  assert.equal(api.owned.size,2);
  const result=await sync([{id:'new',title:'动物井',aka:['ANIMAL WELL'],format:'game'}],{date:'',recent:[],items:{}},async()=>'',api);
  assert.equal(requests.length,3);
  for(const [url,opts] of requests) {
    assert.equal(url.hostname,'api.steampowered.com');
    assert.ok(!url.href.includes('test-only'));
    assert.equal(opts.headers['x-webapi-key'],'test-only');
    assert.equal(opts.redirect,'error');
  }
  assert.equal(requests[2][0].searchParams.get('appid'),'813230');
  assert.equal(result.items.new.hours,1.5);
  assert.equal(result.items.new.earned,1);
  assert.equal(result.items.new.total,2);
  assert.doesNotMatch(JSON.stringify(result),/unlisted title|test-only/);
});
test('no credentials, denied library, failed network and ambiguous games',async()=>{
  assert.equal(await loadLibrary('',()=>assert.fail()),null);
  assert.equal(await loadLibrary('mock',async()=>({ok:false})),null);
  assert.equal(await loadLibrary('mock',async()=>{throw Error('network')}),null);
  assert.equal(matchGame({title:'A'},[{id:1,name:'a'},{id:2,name:'A'}]),undefined);
});
test('recently played titles can supply hours outside the owned list',async()=>{
  const api=await loadLibrary('test-only',async url=>({ok:true,json:async()=>({response:{games:[
    url.pathname.includes('GetOwnedGames') ? {appid:100,name:'A',playtime_forever:95} : {appid:4115450,name:'Phantom Blade Zero',playtime_forever:180}
  ]}})}));
  const result=await sync([{format:'game',id:'bgm437526'}],{date:'',recent:[],items:{}},async()=>'',api);
  assert.equal(result.items.bgm437526.hours,3);
  assert.equal(api.ownedIds.has(4115450),false);
});
