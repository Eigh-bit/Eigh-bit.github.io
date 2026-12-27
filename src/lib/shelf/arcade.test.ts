import test from 'node:test';
import assert from 'node:assert/strict';
import { inState, statsFor, orderGames, platform, ratio } from './arcade.ts';
import { current, setState } from './model.ts';
import { applyOp } from './ops.ts';
import type { ShelfItem } from './types.ts';
const g: ShelfItem={id:'steam1',category:'game',format:'game',title:'游戏',year:2024,aka:[],creators:[],cast:[],genres:[],tags:[],source:null,press:null,cover:null,length:null,updated:'2026-01-01',rounds:[{state:'done',rating:4,start:null,end:null,notes:[],progress:null}]};
const records={steam1:{id:1,hours:8,earned:9,total:10,last:30}, steam2:{id:2,hours:5,earned:3,total:3,last:40}};
test('active games belong to both played and active, apart from other media',()=>{
  const active=setState(g,'doing','2026-12-27');
  assert.ok(inState(active,true,'doing') && inState(active,true,'done'));
  assert.ok(!inState(active,false,'doing'));
  assert.equal(current(setState(active,'done','2026-12-28')).rating,4);
  assert.equal(active.rounds.length,1);
  assert.equal(current(setState(active,'done','2026-12-28')).end,null);
});
test('manual completion and platform changes persist independently of achievements',()=>{
  const [saved]=applyOp([g],{kind:'details',id:g.id,at:g.updated,patch:{platform:'switch',cleared:true}});
  assert.equal(platform(saved),'switch');
  assert.equal(saved.cleared,true);
  assert.equal(ratio(records.steam1),0.9);
  assert.equal(ratio(undefined),-1);
  assert.equal(platform(g),'steam');
});
test('separate totals, no double count, sorting by recent activity, hours and completion',()=>{
  const older={...g,id:'steam2'};
  const list=[g,older,setState({...g,id:'wish'},'wish',g.updated),{...g,id:'tv',format:'series' as const}];
  assert.deepEqual(statsFor(list,records,true).map(s=>s[0]),['2','13','1','12']);
  assert.deepEqual(statsFor(list,records,false).map(s=>s[0]),['1','1','0','0']);
  assert.equal(orderGames([g,older],records,'ratio')[0],older);
  assert.equal(orderGames([g,older],records,'recent')[0],older);
  assert.equal(orderGames([g,older],records,'hours')[0],g);
});
