const fs=require('node:fs'),assert=require('node:assert/strict'),{decode}=require('../tools/pro/crosshair.cjs');
const read=f=>JSON.parse(fs.readFileSync('static/'+f+'.json'));
const teams=read('pro-teams').teams,people=read('pro_players').players,files=read('player-config-index'),photos=read('player-photo-index');
const key=s=>s.toLowerCase().replace(/[^a-z0-9]/g,'');
const seen=new Set();
let portraits=0,codes=0,downloads=0,drawn=0,demos=0;
assert.equal(teams.length,30);
for(const [i,t] of teams.entries()){
  assert(t.rank>(teams[i-1]?.rank||0)&&t.points>0);assert(Number.isInteger(t.squad_id));assert(t.players.length>=3&&t.players.length<=5);
  const asset=({aurora:'aurora-current.svg',gamerlegion:'gamerlegion.svg'})[t.logo]||t.logo+'.png';
  assert(fs.statSync('static/team-logos/'+asset).size>100,t.name);
  for(const name of t.players){
    const id=key(name);
    assert(!seen.has(id),name);seen.add(id);
    const p=people.find(p=>key(p.name)===id);
    assert(p&&p.team===t.name&&p.rank===t.rank,name);
    const x=p.crosshair_preview;
    assert(p.dpi>0&&p.sensitivity>0,name);
    if(x)drawn++;
    if(x)for(const k of ['red','green','blue','length','gap','thickness'])assert(Number.isFinite(x[k]),name+' '+k);
    if(p.crosshair_code){assert.match(p.crosshair_code,/^CS[A-HJ-Za-fh-km-z2-9]{44}$/);assert.deepEqual(decode(p.crosshair_code).length,x.length);codes++}
    if(p.demo){demos++;assert(p.crosshair_code&&p.cfg_commands.includes('apply_crosshair_code '+p.crosshair_code),name)}
    for(const list of [photos,files]){
      const row=list.find(r=>key(r.player)===id);
      if(!row?.file)continue;
      assert(row.team===t.name&&row.rank===t.rank,name);assert(fs.statSync('.'+row.file).size>0);
      if(list===photos)portraits++;else downloads++;
    }
  }
}
// Codes from before the September 2026 update are refused by the game, so none may come back.
assert(!/CSGO-/.test(JSON.stringify(people)));
for(const f of fs.readdirSync('static/configs'))assert(!/CSGO-/.test(fs.readFileSync('static/configs/'+f,'utf8')),f);
assert.equal(demos,30);assert(codes>=31&&drawn>=seen.size-2);
assert.throws(()=>decode('CSGO-fF7Hd-eNRH6-nGdJm-pfj89-h7z6A'));
console.log('PASS catalog',teams.length,seen.size,portraits,codes,downloads);
