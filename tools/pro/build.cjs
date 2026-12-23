// Rebuild the Pro Config data from Valve's standings and the settings read from demos.
// node tools/pro/build.cjs standings_global_YYYY_MM_DD.md
// Standings: github.com/ValveSoftware/counter-strike_regional_standings, live/<year>/. Then bump the numbers in the tests.
const fs=require('node:fs'),path=require('node:path'),{decode}=require('./crosshair.cjs');
const file=process.argv[2],day=path.basename(file).match(/(\d{4})_(\d\d)_(\d\d)/);
const read=f=>JSON.parse(fs.readFileSync(f,'utf8')),write=(f,d)=>save(f,JSON.stringify(d,null,2)+'\n');
// Only changed files are written: OneDrive locks files that change twice in a row.
function save(f,text){if(fs.readFileSync(f,'utf8').replace(/\r\n/g,'\n')!==text)fs.writeFileSync(f,text)}
const key=s=>s.normalize('NFD').toLowerCase().replace(/[^a-z0-9]/g,'');
const demos=read('tools/pro/demo-settings.json'),book=read('static/pro_players.json'),old=read('static/pro-teams.json');
const people=book.players,find=n=>people.find(p=>key(p.name)===key(n));

// Valve lists the five who earned the points. Where a team has changed since, the newer line-up wins.
const lineups={Vitality:['ZywOo','flameZ','ropz','mezii','apEX']};
const last=43;
const teams=fs.readFileSync(file,'utf8').split('\n').map(l=>l.match(/^\| (\d+) *\| *(\d+) \| (.+?) *\| (.+?) *\|/)).filter(Boolean)
 .filter(m=>+m[1]<=last).map(([,rank,points,name,roster])=>{
  const was=old.teams.find(t=>key(t.name)===key(name));
  const logo=was?.logo||key(name);
  const players=(lineups[name]||roster.split(', ')).map(n=>find(n)?.name||n);
  return {rank:+rank,points:+points,name:was?.name||name,players,logo,squad_id:was?.squad_id??null};
 }).filter(t=>['png','svg'].some(e=>fs.existsSync(`static/team-logos/${t.logo}.${e}`))&&t.players.filter(n=>find(n)?.dpi&&find(n).crosshair_preview).length>=3);
write('static/pro-teams.json',{source:'Valve Regional Standings',ranking_date:day.slice(1).join('-'),
 source_url:`https://github.com/ValveSoftware/counter-strike_regional_standings/blob/main/live/${day[1]}/standings_global_${day[0]}.md`,teams});

const home=new Map(teams.flatMap(t=>t.players.map(n=>[key(n),t])));
const place=(row,name)=>{const t=home.get(key(name))||teams.find(t=>t.name===row.team);if(home.has(key(name)))row.team=t.name;row.rank=t?.rank??null};
const preset=d=>({'1,1,-1,60':1,'2.5,0,-1.5,68':3})[[d.x,d.y,d.z,d.fov]]||0;
for(const p of people){
 place(p,p.name);
 // The game has refused CSGO- codes since the update of September 2026.
 if(/^CSGO-/.test(p.crosshair_code||''))delete p.crosshair_code;
 p.cfg_commands=(p.cfg_commands||[]).filter(c=>!c.includes('CSGO-'));
 const name=Object.keys(demos).find(n=>key(n)===key(p.name)),d=demos[name];
 if(d){
  const x=decode(d.code),view=[['fov',d.fov],['offset_x',d.x],['offset_y',d.y],['offset_z',d.z],['presetpos',preset(d)]].map(([k,v])=>['viewmodel_'+k,v]);
  Object.assign(p,{crosshair_code:d.code,crosshair_preview:x,crosshair_color:`RGB ${x.red},${x.green},${x.blue}`,...Object.fromEntries(view)});
  if(typeof d.left==='boolean')p.left_handed=d.left;else delete p.left_handed;
  p.demo={event:d.event,month:d.month};
  for(const k of ['crosshair_code','crosshair_color',...view.map(v=>v[0])])(p.field_sources??={})[k]=d.event+' demo';
  p.cfg_commands=[...p.cfg_commands.filter(c=>!/^(viewmodel_|apply_crosshair_code|cl_prefer_lefthanded)/.test(c)),'apply_crosshair_code '+d.code,...view.map(v=>v.join(' ')),
   ...(typeof d.left==='boolean'?['cl_prefer_lefthanded '+(d.left?1:0)]:[])];
 }
 if(p.config_file)cfg(p,d);
}
function cfg(p,d){
 const f='.'+p.config_file;if(!fs.existsSync(f))return;
 const block=/^\/\/ (Crosshair|Viewmodel)/;
 let parts=fs.readFileSync(f,'utf8').replace(/\r\n/g,'\n').split(/\n[ \t]*\n/).filter(b=>!/apply_crosshair_code "?CSGO-/.test(b));
 if(d){
  parts=parts.filter(b=>!block.test(b.trim()));
  const aim=['// Crosshair and viewmodel, read from a '+d.event+' demo by vantap.app',...p.cfg_commands.filter(c=>/^(viewmodel_|apply_crosshair_code|cl_prefer_lefthanded)/.test(c)).map(c=>c.replace(/ (.+)$/,' "$1"'))].join('\n');
  const end=parts.findIndex(b=>/^\s*(echo|host_writeconfig)/.test(b));parts.splice(end<0?parts.length:end,0,aim);
 }
 save(f,parts.join('\n\n').trimEnd()+'\n');
}
// A file with nothing but a sensitivity in it is not worth a download button.
const worth=r=>{const f='.'+r.file;return fs.existsSync(f)&&fs.readFileSync(f,'utf8').split('\n').filter(l=>l.trim()&&!/^\s*(\/\/|echo|host_writeconfig)/.test(l)).length>2};
for(const f of ['static/player-config-index.json','static/player-photo-index.json']){
 const rows=read(f).filter(r=>f.includes('photo')||worth(r));for(const r of rows)place(r,r.player);write(f,rows);
 if(!f.includes('photo'))for(const p of people)if(p.config_file&&!rows.some(r=>r.file===p.config_file))delete p.config_file;
}
delete book.roster_source_url;book.generated_at=new Date().toISOString();write('static/pro_players.json',book);
console.log(teams.length,'teams',home.size,'players',people.filter(p=>p.demo).length,'from demos');
