(() => {
'use strict';
// Real rounds from tournament demos, replayed on the radar. Data: tools/extract_tactics.py.
const C=window.LineupCatalog,esc=C.esc,host=document.getElementById('tacticsTab'),VERSION=1;
const crops={ancient:[10,5,78,89],anubis:[12.5,0,76.5,98.5],cache:[.5,14.5,96.5,73.5],dust2:[2.5,0,95.5,100],inferno:[4.5,4,93,91],mirage:[7.5,12.5,87,80.5]};
const kinds={smoke:'Smoke',flash:'Flash',molotov:'Molotof',he:'HE'};
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
host.innerHTML=`
 <div class="ng tc">
  <header class="ng-heading">
   <div class="ng-mapbox"><h1><button class="tc-map" aria-expanded="false" aria-controls="tacticMaps"></button></h1><div id="tacticMaps" class="ng-maps" role="group" aria-label="Harita" hidden></div></div>
   <div class="tc-sides" role="group" aria-label="Oynadığın taraf"></div>
   <p class="tc-lead">Turnuva maçlarından gerçek rauntlar. Oyuncuların yerleri ve bombaların yolu maç kaydından alındı.</p>
  </header>
  <div class="tc-grid">
   <section class="tc-panel tc-play" aria-label="2D animasyon">
    <div class="tc-title"></div>
    <div class="tc-stage" dir="ltr"><svg role="img" aria-label="2D animasyon"></svg><output class="tc-clock" data-no-translate></output></div>
    <div class="tc-controls" dir="ltr">
     <button class="tc-button" data-toggle></button>
     <div class="tc-seek"><input type="range" step=".05" aria-label="İlerleme"><div class="tc-marks" aria-hidden="true"></div></div>
     <button class="tc-speed" data-speed aria-label="Hız" data-no-translate>1×</button>
    </div>
    <p class="tc-status" role="status"></p>
   </section>
   <aside class="tc-panel tc-list" aria-label="Taktikler"></aside>
  </div>
  <div class="tc-detail"></div>
  <details class="tc-draw"><summary>Kendi taktiğini çiz</summary><div id="tacticDraw"></div></details>
 </div>`;
const $=s=>host.querySelector(s);
const svg=$('.tc-stage svg'),seek=$('.tc-seek input'),toggle=$('[data-toggle]'),clock=$('.tc-clock'),status=$('.tc-status');
let index=[],loading=null,map='dust2',side='all',active='',data=null,time=0,focus=-1,speed=1,raf=0,last=0,ticket=0,parts=null,shownClock='';
const cache=new Map();
const visible=()=>index.filter(t=>t.map===map&&(side==='all'||t.side===side));
const get=async name=>{const r=await fetch('/static/tactics/'+name+'.json?v='+VERSION);if(!r.ok)throw Error(name);return r.json()};

function clockText(t){
 const planted=data.plant&&t>=data.plant.t,left=Math.max(0,Math.ceil(planted?40-(t-data.plant.t):115-t));
 return (planted?'C4 ':'')+Math.floor(left/60)+':'+String(left%60).padStart(2,'0');
}
// Seconds on the round clock, the way players call it.
const label=()=>raf?'Duraklat':reduced.matches?'Sonraki adım':'Oynat';
function paintToggle(){toggle.textContent=label()}
function stop(){cancelAnimationFrame(raf);raf=0;last=0;paintToggle()}
function play(){
 if(!data)return;
 if(time>=data.to-.05)time=data.from;
 if(reduced.matches){
   // No automatic motion: every press moves to the next landing, plant or the end.
   const next=[...data.nades.filter(n=>n.by<5).map(n=>n.t),data.plant?.t,data.to].filter(t=>t>time+.05).sort((a,b)=>a-b)[0];
   time=next??data.to;frame();return;
 }
 raf=requestAnimationFrame(tick);paintToggle();
}
function tick(now){
 if(host.hidden||document.hidden){stop();return}
 if(last)time=Math.min(data.to,time+Math.min(.1,(now-last)/1000)*speed);
 last=now;frame();
 if(time<data.to)raf=requestAnimationFrame(tick);else stop();
}

const el=(name,attrs={},parent)=>{const n=document.createElementNS('http://www.w3.org/2000/svg',name);for(const k in attrs)n.setAttribute(k,attrs[k]);parent?.append(n);return n};
function build(){
 const [x,y,w,h]=crops[data.map].map(v=>v*10);
 svg.setAttribute('viewBox',[x,y,w,h].join(' '));
 $('.tc-stage').dataset.map=data.map;
 $('.tc-stage').style.setProperty('--ratio',String(w/h));
 svg.replaceChildren();
 el('image',{href:'/static/radars/de_'+data.map+'_radar_psd.png',width:1000,height:1000},svg);
 const ground=el('g',{},svg),routes=el('g',{},svg),air=el('g',{},svg),people=el('g',{},svg);
 const nades=data.nades.map(n=>{
   const own=n.by<5,g=el('g',{class:'tc-nade','data-kind':n.type,...(own?{}:{'data-enemy':''})},ground);
   const area=el('circle',{cx:n.x,cy:n.y,r:0,class:'tc-area'},g);
   const fly=el('g',{class:'tc-nade','data-kind':n.type,...(own?{}:{'data-enemy':''})},air);
   return {n,area,line:el('polyline',{class:'tc-flight'},fly),dot:el('circle',{class:'tc-dot'},fly)};
 });
 const crosses=data.kills.map(k=>({k,node:el('path',{class:'tc-cross','data-side':data.players[k.of].side,d:'M-5-5 5 5M5-5-5 5'},ground)}));
 const bomb=data.plant?el('g',{class:'tc-bomb'},ground):null;
 if(bomb){el('circle',{r:9},bomb);el('text',{y:3.6},bomb).textContent='C4'}
 const players=data.players.map((p,i)=>{
   const g=el('g',{class:'tc-player','data-side':p.side,...(i<5?{'data-player':i}:{'data-enemy':''})},people);
   el('title',{},g).textContent=p.name;
   const turn=el('g',{},g);el('path',{class:'tc-view',d:'M0 0 26-10A28 28 0 0 1 26 10Z'},turn);
   el('circle',{r:i<5?10.5:7.5},g);
   if(i<5)el('text',{y:4.4},g).textContent=i+1;
   const pack=i<5&&p.path.some(f=>f?.[3])?el('circle',{class:'tc-pack',cx:8.5,cy:-8.5,r:4},g):null;
   return {p,g,turn,pack,trail:i<5?el('polyline',{class:'tc-trail','data-side':p.side},routes):null};
 });
 parts={nades,players,crosses,bomb};
 seek.min=data.from;seek.max=data.to;
 const at=t=>'left:'+((t-data.from)/(data.to-data.from)*100).toFixed(2)+'%';
 $('.tc-marks').innerHTML=data.kills.filter(k=>k.t>data.from).map(k=>'<i data-side="'+data.players[k.of].side+'" style="'+at(k.t)+'"></i>').join('')+
   (data.plant&&data.plant.t>data.from&&data.plant.t<data.to?'<b style="'+at(data.plant.t)+'">C4</b>':'');
 frame();
}
function place(path,t){
 const f=(t-data.from)/data.step,i=Math.min(path.length-1,Math.max(0,Math.floor(f))),a=path[i];
 if(!a)return null;
 const b=path[i+1]||a,k=Math.min(1,f-i),turn=((b[2]-a[2]+540)%360)-180;
 return [a[0]+(b[0]-a[0])*k,a[1]+(b[1]-a[1])*k,a[2]+turn*k,a[3]];
}
function frame(){
 if(!parts)return;
 // Markers keep their size on screen whatever the width of the map.
 const box=svg.viewBox.baseVal,width=svg.clientWidth||600,size=box.width/width*Math.max(.72,Math.min(1,width/560));
 for(const {p,g,turn,pack,trail} of parts.players){
   const at=place(p.path,time),i=g.dataset.player===undefined?-1:Number(g.dataset.player);
   g.style.display=at?'':'none';
   if(at){
     g.setAttribute('transform','translate('+at[0].toFixed(1)+' '+at[1].toFixed(1)+') scale('+size.toFixed(3)+')');
     turn.setAttribute('transform','rotate('+at[2].toFixed(1)+')');
     if(pack)pack.style.display=at[3]&&!(data.plant&&time>=data.plant.t)?'':'none';
   }
   g.toggleAttribute('data-dim',focus>=0&&i!==focus);
   if(trail){
     const end=Math.floor((time-data.from)/data.step),whole=focus===i;
     const points=p.path.slice(whole?0:Math.max(0,end-12),whole?p.path.length:end+1).filter(Boolean).map(f=>f[0]+','+f[1]);
     if(at&&!whole)points.push(at[0].toFixed(1)+','+at[1].toFixed(1));
     trail.setAttribute('points',points.join(' '));
     trail.style.strokeWidth=(whole?3:2.2)*size;
     trail.toggleAttribute('data-whole',whole);
     trail.style.display=focus>=0&&!whole?'none':'';
   }
 }
 for(const {n,area,line,dot} of parts.nades){
   const start=n.path[0][0],flying=time>=start&&time<n.t,gone=focus>=0&&n.by!==focus;
   line.style.display=dot.style.display=flying?'':'none';
   if(flying){
     let i=0;while(i<n.path.length-2&&n.path[i+1][0]<=time)i++;
     const a=n.path[i],b=n.path[i+1]||a,k=Math.min(1,(time-a[0])/Math.max(.01,b[0]-a[0])),x=a[1]+(b[1]-a[1])*k,y=a[2]+(b[2]-a[2])*k;
     line.setAttribute('points',[...n.path.slice(0,i+1).map(p=>p[1]+','+p[2]),x+','+y].join(' '));
     line.style.strokeWidth=1.8*size;
     dot.setAttribute('cx',x);dot.setAttribute('cy',y);dot.setAttribute('r',5*size);
   }
   const age=time-n.t,lasting=n.type==='smoke'||n.type==='molotov',life=lasting?n.until-n.t:.7,on=age>=0&&age<life;
   area.style.display=on?'':'none';
   if(on){
     const full=(n.type==='smoke'?144:n.type==='molotov'?130:n.type==='flash'?190:170)*data.unit;
     area.setAttribute('r',(full*(lasting?Math.min(1,.35+age*1.3):.3+age)).toFixed(1));
     area.style.opacity=lasting?Math.min(1,(life-age)/1.5):1-age/life;
   }
   line.parentNode.toggleAttribute('data-dim',gone);area.parentNode.toggleAttribute('data-dim',gone);
 }
 for(const {k,node} of parts.crosses){
   node.style.display=time>=k.t?'':'none';
   node.setAttribute('transform','translate('+k.x+' '+k.y+') scale('+size.toFixed(3)+')');
 }
 if(parts.bomb){
   parts.bomb.style.display=time>=data.plant.t?'':'none';
   parts.bomb.setAttribute('transform','translate('+data.plant.x+' '+data.plant.y+') scale('+size.toFixed(3)+')');
 }
 seek.value=time;
 seek.style.setProperty('--done',((time-data.from)/(data.to-data.from)*100).toFixed(1)+'%');
 const text=clockText(time);
 if(text!==shownClock){shownClock=text;clock.textContent=text;seek.setAttribute('aria-valuetext',text)}
 for(const row of host.querySelectorAll('.tc-nades li')){
   const n=data.nades[row.dataset.row];row.toggleAttribute('data-on',time>=n.path[0][0]&&time<Math.max(n.until,n.t+1));
 }
}

const sideTag=s=>'<span class="ng-side" data-side="'+s+'">'+s+'</span>';
function renderHeading(){
 $('.tc-map').innerHTML=`<img src="/static/map-scenes/de_${map}.webp" alt=""><span>${C.maps[map]}</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>`;
 $('#tacticMaps').innerHTML=Object.entries(C.maps).map(([id,name])=>`<button data-map="${id}" aria-pressed="${map===id}"><img loading="lazy" src="/static/map-scenes/de_${id}.webp" alt=""><span>${name}</span><small>${index.filter(t=>t.map===id).length}</small></button>`).join('');
 $('.tc-sides').innerHTML=['T','CT'].map(id=>`<button data-side-pick="${id}" aria-pressed="${side===id}">${id}</button>`).join('');
}
function renderList(){
 const rows=visible();
 $('.tc-list').innerHTML=rows.map(t=>`<button data-tactic="${esc(t.id)}" aria-pressed="${t.id===active}">${sideTag(t.side)}<span data-no-translate><strong>${esc(t.title)}</strong><small>${esc(t.team)} – ${esc(t.against)}</small></span></button>`).join('');
}
function renderDetail(){
 $('.tc-title').innerHTML=`<h2 data-no-translate>${esc(data.title)}</h2><p>${sideTag(data.side)}<span data-no-translate><b>${esc(data.team)}</b> – ${esc(data.against)}</span><span data-no-translate>${esc(data.event)}</span><span><span>Raunt</span> <span data-no-translate>${data.round}</span></span></p>`;
 const five=data.players.slice(0,5),throws=data.nades.map((n,i)=>({n,i})).filter(({n})=>n.by<5&&n.path[0][0]>=data.from-.01).sort((a,b)=>a.n.path[0][0]-b.n.path[0][0]);
 $('.tc-detail').innerHTML=`<section class="tc-panel"><h2>Oyuncular</h2><p>Birini seç, bütün yolu haritada görünsün.</p><div class="tc-players">${five.map((p,i)=>p.route.length?`
   <button data-focus="${i}" aria-pressed="${focus===i}"><b data-side="${p.side}">${i+1}</b><span data-no-translate><strong>${esc(p.name)}</strong><small>${p.route.map(esc).join(' → ')}</small></span></button>`:'').join('')}</div></section>
  <section class="tc-panel"><h2>Bombalar</h2><p>Bir bombaya bas, animasyon atıldığı ana gitsin.</p><ol class="tc-nades">${throws.map(({n,i})=>`
   <li data-row="${i}" data-kind="${n.type}"><button data-nade="${i}"><time data-no-translate>${clockText(n.path[0][0])}</time><span class="ng-icon">${C.icon(n.type)}</span><span data-no-translate><strong>${esc([n.from,n.to].filter(Boolean).join(' → '))}</strong><small>${kinds[n.type]} · ${esc(data.players[n.by].name)}</small></span></button>${n.lineup?`<button class="tc-learn" data-lineup="${esc(n.lineup)}">${n.clip?'Videosunu aç':'Atışı öğren'}</button>`:''}</li>`).join('')}</ol></section>`;
}
function empty(title,text,retry){
 stop();data=null;parts=null;active='';
 $('.tc-grid').hidden=true;
 $('.tc-detail').innerHTML='<section class="tc-panel tc-empty"><h2>'+title+'</h2><p>'+text+'</p>'+(retry?'<button data-retry>Tekrar dene</button>':'')+'</section>';
}
async function open(id,start){
 const mine=++ticket;
 stop();active=id;focus=-1;$('.tc-grid').hidden=false;status.textContent='';renderList();
 try{
   if(!cache.has(id))cache.set(id,await get(id));
   if(mine!==ticket)return;
   data=cache.get(id);time=data.from;shownClock='';renderDetail();build();
   if(start&&!reduced.matches)play();
 }catch{
   if(mine===ticket)empty('Taktik yüklenemedi','Bağlantını kontrol edip yeniden dene.',true);
 }
}
function showMap(id,start){
 ticket++;map=id;renderHeading();
 const rows=visible();
 window.dispatchEvent(new CustomEvent('clone:tactic-selected',{detail:{map}}));
 if(!rows.length){empty('Bu haritada henüz taktik yok','Bu haritadan incelenmiş bir maç kaydımız yok. Üstten başka bir harita seç.');return}
 return open(rows.some(t=>t.id===active)?active:rows[0].id,start);
}
function load(){
 return loading??=get('index').then(rows=>{index=rows;return showMap(map)}).catch(()=>{loading=null;renderHeading();empty('Taktik yüklenemedi','Bağlantını kontrol edip yeniden dene.',true)});
}
function menu(on){$('#tacticMaps').hidden=!on;$('.tc-map').setAttribute('aria-expanded',String(on))}
// Bring the whole player, controls included, into view when something around it is pressed.
function reveal(){
 if($('.tc-play').getBoundingClientRect().top<60||$('.tc-controls').getBoundingClientRect().bottom>innerHeight)$('.tc-play').scrollIntoView({block:'start',behavior:reduced.matches?'instant':'smooth'});
}

host.addEventListener('click',async e=>{
 const b=e.target.closest('button'),marker=e.target.closest('.tc-player[data-player]');
 if(marker){setFocus(Number(marker.dataset.player));return}
 if(!b||b.closest('#tacticDraw'))return;
 const d=b.dataset;
 if(b.matches('.tc-map'))menu($('#tacticMaps').hidden);
 else if(d.map){menu(false);await showMap(d.map);$('.tc-map').focus({preventScroll:true})}
 else if(d.sidePick){
   side=side===d.sidePick?'all':d.sidePick;await showMap(map);
   $('[data-side-pick="'+d.sidePick+'"]').focus({preventScroll:true});
 }else if(d.tactic){await open(d.tactic,true);$('[data-tactic="'+d.tactic+'"]')?.focus({preventScroll:true});reveal()}
 else if(d.toggle!==undefined){if(raf)stop();else play()}
 else if(d.speed!==undefined){speed=speed===1?2:1;b.textContent=speed+'×'}
 else if(d.focus!==undefined){setFocus(Number(d.focus));if(focus>=0)reveal()}
 else if(d.nade){
   const n=data.nades[d.nade];stop();
   if(reduced.matches){time=Math.min(data.to,n.t+.4);frame()}
   else{time=Math.max(data.from,n.path[0][0]-.8);frame();play()}
   reveal();
 }
 else if(d.lineup){
   await window.selectMainTab('lineups');
   window.dispatchEvent(new CustomEvent('clone:nades:open',{detail:{map:data.map,id:d.lineup}}));
 }else if(d.retry!==undefined){cache.delete(active);if(index.length)await showMap(map);else await load()}
});
function setFocus(i){
 focus=focus===i?-1:i;
 host.querySelectorAll('[data-focus]').forEach(b=>b.setAttribute('aria-pressed',String(Number(b.dataset.focus)===focus)));
 frame();
}
seek.oninput=()=>{const t=Number(seek.value);stop();time=t;frame()};
document.addEventListener('click',e=>{if(!e.target.closest?.('.tc .ng-mapbox'))menu(false)});
$('.ng-mapbox').addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('#tacticMaps').hidden){menu(false);$('.tc-map').focus()}});
window.addEventListener('clone:tactics:map',e=>{
 const id=e.detail?.map??e.detail,next=Object.hasOwn(C.maps,id)?id:map;
 if(e.detail?.id){active=e.detail.id;side='all'}
 if(index.length)showMap(next);else{map=next;load()}
});
reduced.addEventListener('change',stop);
document.addEventListener('visibilitychange',()=>{if(document.hidden)stop()});
new MutationObserver(()=>{if(host.hidden)stop();else{load();frame()}}).observe(host,{attributes:true,attributeFilter:['hidden']});
if(window.ResizeObserver)new ResizeObserver(()=>frame()).observe(svg);
renderHeading();paintToggle();
if(!host.hidden)load();
window.cloneTacticSelection=()=>({map});
})();
