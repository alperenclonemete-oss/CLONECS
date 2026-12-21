const fs=require('node:fs'),assert=require('node:assert/strict');
const read=f=>JSON.parse(fs.readFileSync('static/'+f+'.json'));
const teams=read('hltv-top30').teams,people=read('pro_players').players,files=read('player-config-index'),photos=read('player-photo-index');
const key=s=>s.toLowerCase().replace(/[^a-z0-9]/g,'');
const seen=new Set();
let portraits=0,codes=0,downloads=0;
assert.equal(teams.length,30);
for(const [i,t] of teams.entries()){
  assert.equal(t.rank,i+1);assert(Number.isInteger(t.squad_id));assert(t.players.length>=3&&t.players.length<=5);
  const asset=({aurora:'aurora-current.svg',gamerlegion:'gamerlegion.svg'})[t.logo]||t.logo+'.png';
  assert(fs.statSync('static/team-logos/'+asset).size>100,t.name);
  for(const name of t.players){
    const id=key(name);
    assert(!seen.has(id),name);seen.add(id);
    const p=people.find(p=>key(p.name)===id);
    assert(p&&p.team===t.name&&p.rank===t.rank,name);
    const x=p.crosshair_preview;
    assert(x&&p.dpi>0&&p.sensitivity>0,name);
    for(const k of ['red','green','blue','length','gap','thickness'])assert(Number.isFinite(x[k]),name+' '+k);
    if(p.crosshair_code){assert.match(p.crosshair_code,/^(?:CSGO(?:-[A-HJ-Za-fh-z2-9]{5}){5}|CS[A-HJ-Za-fh-z2-9]{44})$/);codes++}
    for(const list of [photos,files]){
      const row=list.find(r=>key(r.player)===id);
      if(!row?.file)continue;
      assert(row.team===t.name&&row.rank===t.rank,name);assert(fs.statSync('.'+row.file).size>0);
      if(list===photos)portraits++;else downloads++;
    }
  }
}
console.log('PASS catalog',teams.length,seen.size,portraits,codes,downloads);
