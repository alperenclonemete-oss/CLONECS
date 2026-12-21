const assert=require('node:assert/strict');const M=require('../static/performance-model.js');
assert.equal(M.mean([null,undefined,'']),null);assert.equal(M.mean([0,10,null]),5);
assert.deepEqual(M.steam({matches:[{status:'failed',result:{kd:99}},{status:'complete',result:{map:'de_mirage',kd:0,hs_percent:null,adr:55}}]}).map(r=>[r.kd,r.hs]),[[0,null]]);
assert.equal(M.change([{kd:0},{kd:1}], 'kd'),null);
const c=M.change([1,1,1,2,2,2].map(kd=>({kd})),'kd');assert.equal(c.delta,1);assert.equal(c.size,3);
assert.equal(M.faceit([{stats:{'K/D Ratio':'1.2','Headshots %':'50%'}}])[0].hs,50);
assert.equal(M.faceit([{stats:{}}])[0].adr,null);
assert.equal(M.maps([{map:'de_mirage',kd:null},{map:'de_mirage',kd:2}])[0].kd,2);
console.log('PASS: missing metrics, zero values, window comparisons, FACEIT parsing, map aggregation');

const history=[{match_id:'x',won:false,map:'de_nuke',finished_at:1700000000}];
const items=M.aligned(history,[{match_id:'y'},{match_id:'x',stats:{'HEADSHOTS':'2','Kills':4,'Adr':'65,5'}},{match_id:'x'}]);
assert.equal(items.length,1);
assert.deepEqual(M.faceit(items).map(r=>[r.map,r.adr,r.hs,r.won,r.finished_at]),[['de_nuke',65.5,50,false,1700000000000]]);
assert.equal(M.timestamp(''),null);
assert.equal(M.timestamp('not a date'),null);
const sample=Array.from({length:10},(_,i)=>({adr:i<5?90:60,hs:40}));
assert.equal(M.practice(sample).key,'adr');
assert.equal(M.practice(sample.slice(1)),null);
assert.equal(M.practice([...sample].reverse()),null);
assert.equal(M.practice([...sample.slice(1),{adr:null}]),null);
assert.equal(M.practice([...sample.slice(1),{adr:0,mode:'casual'}]),null);

const teams={faction1:{team_id:'A',players:[{player_id:'a'}]},faction2:{team_id:'B',players:[{player_id:'b'}]}};
for(const score of [{faction1:12,faction2:16},{faction2:16,faction1:12},{B:16,A:12}]){
 const results={winner:'B',score};
 assert.equal(M.playerScore({teams,results},'b'),'16 : 12');
 assert.equal(M.playerScore({teams,results},'a'),'12 : 16');
 assert.equal(M.playerScore({teams,results,won:false}),'12 : 16');
 assert.equal(M.playerScore({teams,results}),null);
}
assert.equal(M.playerScore({teams,results:{score:{A:0,B:13}}},'a'),'0 : 13');
assert.equal(M.playerScore({teams,results:{score:{A:0}}},'a'),null);

// Record order is not a match timestamp. Exclude pending demos, keep zero and distinguish missing rounds.
const demos=M.steam({matches:[
 {status:'complete',created_at:1750001110,result:{map:'de_dust2',kills:0,rounds:16}},
 {status:'processing'},
 {status:'complete',result:{map:'de_cache',kills:12,rounds:0}},
 {status:'complete',result:{map:'de_nuke',kills:16,rounds:20}}
]});
assert.deepEqual(demos.map(r=>[r.map,r.recordIndex,r.recordNumber,r.kr]),[['Nuke',2,1,.8],['Cache',1,2,null],['Dust II',0,3,0]]);
assert.equal(demos[2].finished_at,undefined);
