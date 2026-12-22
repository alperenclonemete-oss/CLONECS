// Published tactics must be complete: the page draws them without further checks.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'../static'),dir=path.join(root,'tactics'),read=f=>JSON.parse(fs.readFileSync(path.join(dir,f+'.json'),'utf8'));
const index=read('index'),seed=new Set(JSON.parse(fs.readFileSync(path.join(root,'lineup-seed.json'),'utf8')).map(r=>r.id));
const radar=v=>Number.isFinite(v)&&v>=0&&v<=1000;
assert(index.length>=30);
assert.deepEqual(fs.readdirSync(dir).map(f=>f.replace('.json','')).sort(),[...index.map(t=>t.id),'index'].sort());
for(const row of index){
  const t=read(row.id),frames=Math.round((t.to-t.from)/t.step);
  assert(/^[a-z0-9-]+$/.test(t.id)&&['T','CT'].includes(t.side)&&t.won&&t.title&&t.team&&t.against,t.id);
  assert.equal(t.players.length,10,t.id);
  t.players.forEach((p,i)=>{
    assert.equal(p.side===t.side,i<5,t.id);
    assert(Math.abs(p.path.length-1-frames)<=1,t.id+' '+p.name);
    assert(p.path.every(f=>f===null||radar(f[0])&&radar(f[1])&&f[2]>=0&&f[2]<360),t.id+' '+p.name);
  });
  assert(t.nades.some(n=>n.by<5),t.id);
  for(const n of t.nades){
    assert(['smoke','flash','molotov','he'].includes(n.type)&&n.path.length>1&&n.t<=n.until,t.id);
    assert(n.path.every((p,i)=>!i||p[0]>=n.path[i-1][0]),t.id+' flight goes back in time');
    if(n.lineup)assert(seed.has(n.lineup),n.lineup);
  }
}
console.log('PASS '+index.length+' tactics');
