/* Shared performance calculations: missing data stays missing, never zero-filled. */
((root)=>{
 function aligned(matches,items){
   const history=new Map(matches.slice(0,30).filter(m=>m.match_id).map(m=>[String(m.match_id),m]));
   const seen=new Set(),rows=[];
   for(const item of items||[]){
     const id=String(item.match_id||''), match=history.get(id);
     if((matches.length&&!match)||(id&&seen.has(id)))continue;
     if(id)seen.add(id);
     rows.push({...item,map:item.map||item.stats?.Map||match?.map,won:match?.won,
       finished_at:timestamp(match?.finished_at)||timestamp(item.finished_at)});
     if(rows.length===30)break;
   }
   return rows;
 }
 function timestamp(value){
   if(!value)return null;
   const n=Number(value);
   const t=Number.isFinite(n)?(n<1e12?n*1000:n):/^\d{4}-\d\d-\d\d/.test(value)?Date.parse(value):NaN;
   return t>0&&Number.isFinite(new Date(t).getTime())?t:null;
 }
 const num=v=>v===null||v===undefined||typeof v==='boolean'||String(v).trim()===''?null:Number.isFinite(Number(v))?Number(v):null;
 const mean=values=>{const a=values.map(num).filter(v=>v!==null);return a.length?a.reduce((s,v)=>s+v,0)/a.length:null};
 const stats=(row,keys)=>{
   const values=new Map(Object.entries(row||{}).map(([k,v])=>[k.trim().toLowerCase(),v]));
   for(const key of keys){
     const n=num(String(values.get(key.toLowerCase())??'').replace('%','').replace(',','.'));
     if(n!==null)return n;
   }
   return null;
 };
 function headshots(row){
   const direct=stats(row,['Headshots %','Headshot %','HS %','Headshot Percentage']);
   const k=stats(row,['Kills','Total Kills']),h=stats(row,['Headshots','Headshot Kills','HS Kills']);
   return direct??(k&&h!==null?h/k*100:null);
 }
 function steam(data){
   return (data.matches||[]).filter(m=>m.status==='complete'&&m.result).map((m,index)=>{
     const r=m.result,rounds=num(r.rounds),kills=num(r.kills);
     return {...r,recordIndex:index,match_id:'demo-'+index,map:displayMap(r.map),
       mode:r.game_mode||r.mode||m.game_mode||null,hs:num(r.hs_percent),kd:num(r.kd),adr:num(r.adr),
       kr:kills!==null&&rounds>0?kills/rounds:null,heads:num(r.headshots)};
   }).reverse().map((row,i)=>({...row,recordNumber:i+1}));
 }
 function faceit(items){return (items||[]).slice(0,30).map(m=>{const s=m.stats||{};return {map:m.map||s.Map||'Bilinmiyor',kd:stats(s,['K/D Ratio','K/D','KD Ratio']),hs:headshots(s),won:m.won,match_id:m.match_id,adr:stats(s,['ADR','Average Damage per Round']),score:m.score,assists:stats(s,['Assists','Total Assists']),kills:stats(s,['Kills','Total Kills']),deaths:stats(s,['Deaths','Total Deaths']),kr:stats(s,['K/R Ratio','K/R','Kills per Round']),rounds:stats(s,['Rounds']),damage:stats(s,['Damage']),mvps:stats(s,['MVPs']),heads:stats(s,['Headshots','Headshot Kills']),finished_at:m.finished_at};}).reverse();}
 function maps(rows){const buckets=new Map();for(const r of rows){const key=r.map||'Bilinmiyor';if(!buckets.has(key))buckets.set(key,[]);buckets.get(key).push(r)}return [...buckets].map(([map,rows])=>({map,count:rows.length,kd:mean(rows.map(r=>r.kd)),adr:mean(rows.map(r=>r.adr)),hs:mean(rows.map(r=>r.hs))})).sort((a,b)=>b.count-a.count);}
 function change(rows,key){const a=rows.map(r=>num(r[key])).filter(v=>v!==null);if(a.length<6)return null;const size=Math.min(5,Math.floor(a.length/2));const previous=mean(a.slice(-size*2,-size)),recent=mean(a.slice(-size));return {previous,recent,delta:recent-previous,size};}
 function practice(rows){
   // Compare two equal windows. Do not pool modes or infer an absolute skill level.
   const sample=rows.slice(-10);
   if(sample.length<10||new Set(sample.map(r=>r.mode||'')).size>1)return null;
   const signals=[];
   for(const key of ['adr','hs','kd']){
     if(!sample.every(r=>Number.isFinite(r[key])&&r[key]>=0&&(key!=='hs'||r[key]<=100)))continue;
     const c=change(sample,key);
     if(c.previous>0&&c.delta<0)signals.push({...c,key,drop:-c.delta/c.previous,sample});
   }
   return signals.sort((a,b)=>b.drop-a.drop)[0]||null;
 }
 function displayMap(v){const raw=String(v||'').trim();return ({dust2:'Dust II',dust_2:'Dust II',inferno:'Inferno',cache:'Cache',nuke:'Nuke',mirage:'Mirage',anubis:'Anubis',overpass:'Overpass',ancient:'Ancient',train:'Train',vertigo:'Vertigo',office:'Office'})[raw.replace(/^(de_|cs_)/i,'').toLowerCase()]||raw.replace(/^de_/i,'').replace(/^./,c=>c.toUpperCase())}
 // FACEIT score keys are team identifiers. JSON key order can differ across requests.
 function playerScore(match,playerId){
   const teams=Object.entries(match?.teams||{}),results=match?.results||{};
   const scores=Object.entries(results.score||{});
   if(scores.length!==2||!scores.every(([,v])=>Number.isInteger(v)&&v>=0))return null;
   const side=id=>teams.find(([key,t])=>key===id||t?.team_id===id)?.[0]??id;
   const mine=playerId&&teams.find(([,t])=>t?.players?.some(p=>p.player_id===playerId))?.[0];
   let index=mine?scores.findIndex(([id])=>side(id)===mine):-1;
   if(index<0&&typeof match?.won==='boolean'&&results.winner){
     const win=scores.findIndex(([id])=>side(id)===side(results.winner));
     if(win>=0)index=match.won?win:1-win;
   }
   return index<0?null:scores[index][1]+' : '+scores[1-index][1];
 }
 const model={playerScore,displayMap,practice,aligned,timestamp,stats,headshots,num,mean,steam,faceit,maps,change};if(typeof module!=='undefined')module.exports=model;else root.PerformanceModel=model;
})(typeof window==='undefined'?{}:window);
