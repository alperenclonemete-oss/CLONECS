// Esports: one big event with its bracket, what is on, what was played, and the events around it.
(() => {
'use strict';
const host=document.getElementById('esportsTab');
if(!host)return;
const Nav=window.VantapNav,narrow=matchMedia('(max-width:760px)');
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const id=v=>Number.isSafeInteger(Number(v))&&Number(v)>0?Number(v):0;
const list=v=>Array.isArray(v)?v:[];
const lang=()=>document.documentElement.lang||'tr';
const HOUR=36e5,DAY=864e5,BIG=['s','a'];
const icons={
 back:'<path d="M15 5l-7 7 7 7"/>',open:'<path d="M9 5l7 7-7 7"/>',
 eye:'<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="2.8"/>',
 star:'<path d="M12 3.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.6 9.7l5.8-.8z"/>'
};
const icon=n=>`<svg viewBox="0 0 24 24" aria-hidden="true">${icons[n]}</svg>`;

host.innerHTML='<h1 class="page-name">E-spor</h1><div class="es"></div><p class="es-status" role="status" aria-live="polite"></p>';
const root=host.querySelector('.es'),status=host.querySelector('.es-status');
let place={kind:'',id:0},view='next',stage=0,shown={matches:10,events:8,rounds:5},turn=0,rounds=null;
const store=new Map();  // path -> {at, answer}

/* What this player wants to see: favourite teams, hidden scores. */
let teams=new Set(),hidden=false,mine=false;
const key=()=>'cl-esports-v1:'+String(window.activeAccountData?.account_id||'guest');
function save(){try{localStorage.setItem(key(),JSON.stringify({teams:[...teams],hidden}))}catch{status.textContent='Tercihler bu oturumda geçerli.'}}
function restore(){
 let saved;try{saved=JSON.parse(localStorage.getItem(key()))}catch{}
 teams=new Set(list(saved?.teams).map(id).filter(Boolean));hidden=saved?.hidden===true;mine=false;
}

async function get(path,keep=6e4){
 const old=store.get(path);
 if(old&&Date.now()-old.at<keep)return old.answer;
 let answer;
 try{
  const r=await fetch('/api/esports/'+path,{signal:AbortSignal.timeout(20000)});
  if(!r.ok)throw Error();
  answer=await r.json();
 }catch{answer={status:'unavailable',data:[],message:'Veri şu anda alınamadı.'}}
 // A failed answer never replaces what is already on screen.
 if(answer.status!=='ok'&&!answer.stale&&old?.answer.status==='ok')return old.answer;
 store.set(path,{at:Date.now(),answer});
 return answer;
}
const seen=path=>list(store.get(path)?.answer.data);

/* ---- words and dates ---- */
const time=v=>new Date(v).toLocaleTimeString(lang(),{hour:'2-digit',minute:'2-digit',numberingSystem:'latn'});
function dayName(v){
 const d=new Date(v),n=new Date();d.setHours(0,0,0,0);n.setHours(0,0,0,0);
 const away=Math.round((d-n)/DAY);
 return away===0?'Bugün':away===1?'Yarın':away===-1?'Dün':'';
}
const dayDate=v=>new Date(v).toLocaleDateString(lang(),{day:'numeric',month:'long',weekday:'long',numberingSystem:'latn'});
function range(a,b){
 const from=new Date(a),to=new Date(b||a),f=new Intl.DateTimeFormat(lang(),{day:'numeric',month:'long',year:'numeric',numberingSystem:'latn'});
 if(!Number.isFinite(from.getTime()))return '';
 return to>from&&f.formatRange?f.formatRange(from,to):f.format(from);
}
const money=p=>p?new Intl.NumberFormat(lang(),{style:'currency',currency:p.currency,currencyDisplay:'narrowSymbol',maximumFractionDigits:0,numberingSystem:'latn'}).format(p.amount):'';
// The provider names rounds in English. Known ones get the word players use here.
function roundName(text){
 if(!text)return '';
 const side=/upper bracket/i.test(text)?'Upper bracket · ':/lower bracket/i.test(text)?'Lower bracket · ':'';
 const t=text.replace(/(upper|lower) bracket/i,'').trim();
 const last=t.match(/^round of (\d+)/i),nth=t.match(/^round (\d+)/i);
 const name=/^(grand )?final/i.test(t)?'Final':/^semi-?final/i.test(t)?'Yarı final':/^quarter-?final/i.test(t)?'Çeyrek final':
  /^(3rd|third) place/i.test(t)?'Üçüncülük maçı':/^elimination/i.test(t)?'Elenme maçı':/^decider/i.test(t)?'Decider maçı':/^winners/i.test(t)?'Winners maçı':
  last?'Son '+last[1]+' turu':nth?nth[1]+'. tur':/^opening/i.test(t)?'Açılış maçı':t;
 return side+name;
}
const stageName=s=>/^play-?offs?$/i.test(s||'')?'Playoffs':s||'';

/* ---- small pieces ---- */
const logo=(t,size='')=>`<span class="es-logo ${size}" aria-hidden="true">${t?.logo?`<img src="${esc(t.logo)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-img-error="remove"${t.badge?` data-club="${esc(t.badge)}"`:''}>`:`<i>${esc((t?.name||'?').slice(0,1))}</i>`}</span>`;
const teamName=t=>t?`<span data-no-translate>${esc(t.name)}</span>`:'<span class="es-open">Belli değil</span>';
const score=(m,i)=>m.score?hidden?'•':m.score[i]??'':'';
const lost=(m,i)=>!hidden&&m.winner&&m.teams[i]&&m.teams[i].id!==m.winner;
const when=m=>m.status==='running'?`<b class="es-live">${hidden||!(m.bo>1)?'Canlı':Math.min(list(m.maps).length+1,m.bo)+'. harita'}</b>`:m.status==='canceled'?'<span>İptal</span>':m.status==='postponed'?'<span>Ertelendi</span>':m.at?`<time datetime="${esc(m.at)}">${esc(time(m.at))}</time>`:'';
// With hidden scores a later round must not give away who got there.
const veiled='<span class="es-open">Gizli</span>';
function side(m,i,veil){
 const t=veil?null:m.teams[i];
 return `<span class="es-side"${lost(m,i)?' data-lost':''}>${logo(t)}${veil?veiled:teamName(t)}${t&&teams.has(t.id)?`<i class="es-fav">${icon('star')}</i>`:''}<b class="es-score" data-no-translate>${esc(score(m,i))}</b></span>`;
}
function row(m,about,veil){
 return `<button type="button" class="es-row" data-match="${id(m.id)}"><span class="es-when">${when(m)}</span><span class="es-sides">${side(m,0,veil)}${side(m,1,veil)}</span><span class="es-about">${about}</span></button>`;
}
const about=m=>`<span data-no-translate>${esc(m.event?.name||'')}</span><small>${esc([roundName(m.round)||stageName(m.stage),m.bo?'BO'+m.bo:''].filter(Boolean).join(' · '))}</small>`;
function days(rows,text=about){
 let html='',last='';
 for(const m of rows){
  const live=m.status==='running',d=live?'live':m.at?new Date(m.at).toDateString():'';
  if(d!==last){
   const name=live?'Canlı':m.at?dayName(m.at):'Tarih açıklanmadı';
   html+=`<h3 class="es-day">${name?`<span>${name}</span>`:''}${!live&&m.at?` <small data-no-translate>${esc(dayDate(m.at))}</small>`:''}</h3>`;last=d;
  }
  html+=row(m,text(m));
 }
 return html;
}
const skeleton=n=>'<div class="skeleton skeleton-row es-wait"></div>'.repeat(n);
const more=(what,left)=>left>0?`<button type="button" class="secondary es-more" data-more="${what}">Devamını göster</button>`:'';
const tools=()=>`<div class="es-tools"><button type="button" class="secondary" data-hide aria-pressed="${hidden}">${icon('eye')}<span>${hidden?'Skorları göster':'Skorları gizle'}</span></button></div>`;
const back=()=>`<button type="button" class="es-back" data-back>${icon('back')}<span>Geri</span></button>`;
// Where the numbers come from and how old they are.
function source(){
 const at=[...store].filter(([p])=>/^match/.test(p)).map(([,v])=>v.answer.updated_at).filter(Boolean);
 return `<p class="es-source"><span>Kaynak</span> <a href="https://pandascore.co" target="_blank" rel="noopener noreferrer" data-no-translate>PandaScore</a>${at.length?`<span>Son güncelleme</span> <span data-no-translate>${esc(time(Math.max(...at)*1000))}</span>`:''}</p>`;
}
const failed=answer=>`<div class="es-none"><p>${esc(answer?.message||'Veri şu anda alınamadı.')}</p><button type="button" class="secondary" data-retry>Tekrar dene</button></div>`;

/* ---- bracket ---- */
// Follows the winners backwards from the final, so single and double elimination draw the same way.
function tree(rows){
 const all=new Map(rows.map(m=>[m.id,m])),fed=new Set(rows.flatMap(m=>list(m.from).filter(f=>!f.lost).map(f=>f.id)));
 const roots=rows.filter(m=>!fed.has(m.id)&&list(m.from).some(f=>!f.lost&&all.has(f.id)));
 if(roots.length!==1||rows.length<3)return null;
 const used=new Set();
 const walk=m=>{used.add(m.id);return {m,kids:list(m.from).filter(f=>!f.lost&&all.has(f.id)&&!used.has(f.id)).map(f=>walk(all.get(f.id)))}};
 const top=walk(roots[0]);
 return {top,rest:rows.filter(m=>!used.has(m.id))};
}
const tile=(m,veil)=>`<button type="button" class="es-tile" data-match="${id(m.id)}"><small>${esc(roundName(m.round))}${m.status==='running'?' <b class="es-live">Canlı</b>':''}</small>${side(m,0,veil)}${side(m,1,veil)}</button>`;
const branch=(n,rest)=>`<div class="es-branch">${n.kids.length?`<div class="es-kids" data-kids="${n.kids.length}">${n.kids.map(k=>branch(k)).join('')}</div>`:''}${rest?`<div class="es-last">${tile(n.m,hidden&&n.kids.length)}<div class="es-rest">${rest.map(m=>tile(m,hidden&&list(m.from).length)).join('')}</div></div>`:tile(n.m,hidden&&n.kids.length)}</div>`;
const deep=n=>1+Math.max(0,...n.kids.map(deep));
const small=m=>`<small>${esc([roundName(m.round),m.bo?'BO'+m.bo:''].filter(Boolean).join(' · '))}</small>`;
function bracket(rows,event){
 const t=tree(rows);
 if(!t)return '';
 if(!narrow.matches)return `<div class="es-draw"><div class="es-bracket" style="--rounds:${deep(t.top)}" tabindex="0" role="group" aria-label="Bracket">${branch(t.top,t.rest)}</div></div>`;
 // On a phone: the final first, then the round before it. The first screen stops after the semi-finals.
 const levels=[];
 (function add(n,d){(levels[d]??=[]).push(n.m);n.kids.forEach(k=>add(k,d+1))})(t.top,0);
 if(!event)levels[0].push(...t.rest);
 if(hidden)levels.reverse();
 const shownLevels=event?levels.slice(0,2):levels,date=m=>m.at?`<small data-no-translate>${esc(new Date(m.at).toLocaleDateString(lang(),{day:'numeric',month:'short',numberingSystem:'latn'}))}</small>`:'';
 return `<div class="es-levels">${shownLevels.flat().map(m=>row(m,small(m)+date(m),hidden&&list(m.from).length)).join('')}</div>${event&&levels.length>2?`<button type="button" class="secondary es-more" data-event="${event}">Bracket’in tamamı</button>`:''}`;
}
function standings(rows){
 return !hidden&&rows.length&&rows.every(r=>r.team&&Number.isInteger(r.wins)&&Number.isInteger(r.losses))?`<ol class="es-table">${rows.map(r=>`<li>${logo(r.team)}${teamName(r.team)}<b data-no-translate>${r.wins} – ${r.losses}</b></li>`).join('')}</ol>`:'';
}

/* ---- one event, on the first screen and on its own page ---- */
const best=e=>[...e.stages].reverse().find(s=>s.bracket&&/play-?off|final/i.test(s.name)&&Date.parse(s.from)<=Date.now()+DAY)||[...e.stages].reverse().find(s=>Date.parse(s.from)<=Date.now())||e.stages[0];
function featured(events){
 const now=Date.now(),big=events.filter(e=>BIG.includes(e.tier)&&Date.parse(e.from)<=now);
 return big.find(e=>Date.parse(e.to)>=now)||big[0]||events.find(e=>Date.parse(e.from)<=now&&Date.parse(e.to)>=now);
}
function eventHead(e,open){
 const won=e.winner&&!hidden?`<p class="es-champion">${logo(e.winner,'big')}<span><small>Şampiyon</small>${teamName(e.winner)}</span></p>`:'';
 const facts=[range(e.from,e.to),money(e.prize)].filter(Boolean).map(t=>`<span>${esc(t)}</span>`).join('');
 return `<header class="es-head"><div><h2 data-no-translate>${open?`<button type="button" data-event="${id(e.id)}">${esc(e.name)}${icon('open')}</button>`:esc(e.name)}</h2><p class="es-facts" data-no-translate>${facts}</p></div>${won}</header>`;
}
function stageBody(s,event){
 const path=`tournament/${id(s.id)}/`,games=store.get(path+(s.bracket?'brackets':'matches'));
 if(!games)return skeleton(4);
 if(games.answer.status!=='ok'&&!games.answer.stale)return failed(games.answer);
 const rows=list(games.answer.data),drawn=s.bracket?bracket(rows,event):'';
 if(drawn)return drawn;
 if(!rows.length)return '<p class="es-none">Maçlar açıklanmadı.</p>';
 const sorted=[...rows].sort((a,b)=>Date.parse(b.at||0)-Date.parse(a.at||0)),table=standings(seen(path+'standings'));
 return `<div class="${table?'es-cols':''}"><div>${days(sorted,small)}</div>${table?`<section><h3 class="es-title">Puan durumu</h3>${table}</section>`:''}</div>`;
}
const loadStage=s=>Promise.all([get(`tournament/${id(s.id)}/${s.bracket?'brackets':'matches'}`),s.bracket&&/play-?off/i.test(s.name)?0:get(`tournament/${id(s.id)}/standings`,6e5)]);

/* ---- first screen ---- */
function matchRows(){
 const now=Date.now(),known=m=>m.teams.some(Boolean),liked=m=>!mine||m.teams.some(t=>t&&teams.has(t.id));
 const weight=m=>BIG.includes(m.tier)?0:1;
 if(view==='past')return seen('matches/past').filter(m=>m.at&&Date.parse(m.at)>now-60*DAY&&known(m)&&liked(m)).sort((a,b)=>Date.parse(b.at)-Date.parse(a.at));
 return [...seen('matches/running').filter(known).sort((a,b)=>weight(a)-weight(b)),
  ...seen('matches/upcoming').filter(m=>m.at&&Date.parse(m.at)>now-6*HOUR&&known(m)).sort((a,b)=>Date.parse(a.at)-Date.parse(b.at))].filter(liked);
}
function eventRows(events){
 const now=Date.now(),state=e=>Date.parse(e.from)>now?1:Date.parse(e.to)>=now||!e.to?0:2,size=e=>'sabcd'.indexOf(e.tier);
 return [...events].sort((a,b)=>state(a)-state(b)||(state(a)===2&&(size(a)<3||size(b)<3)?Math.min(size(a),2)-Math.min(size(b),2):0)||(state(a)===1?Date.parse(a.from)-Date.parse(b.from):Date.parse(b.to)-Date.parse(a.to)))
  .map(e=>`<button type="button" class="es-event" data-event="${id(e.id)}"><span><strong data-no-translate>${esc(e.name)}</strong><small data-no-translate>${esc([range(e.from,e.to),money(e.prize)].filter(Boolean).join(' · '))}</small></span>${state(e)===0?'<b class="es-live">Canlı</b>':state(e)===2&&e.winner&&!hidden?logo(e.winner):''}</button>`);
}
function matchPart(){
 const paths=view==='past'?['matches/past']:['matches/running','matches/upcoming'],answers=paths.map(p=>store.get(p)?.answer);
 if(answers.some(a=>!a))return skeleton(6);
 const rows=matchRows();
 if(!rows.length)return answers.every(a=>a.status!=='ok'&&!a.stale)?failed(answers[0]):`<p class="es-none">${mine?'Favori takımlarının maçı görünmüyor.':'Şu an listede maç yok.'}</p>`;
 return days(rows.slice(0,shown.matches))+more('matches',rows.length-shown.matches);
}
function home(){
 const answer=store.get('events')?.answer,events=list(answer?.data),top=featured(events),s=top&&best(top),rows=eventRows(events.filter(e=>e!==top));
 const old=answer&&!events.length&&answer.status==='setup';
 if(old){root.innerHTML=failed(answer);return}
 root.innerHTML=`${top||!answer?`<section class="es-top" aria-label="Öne çıkan turnuva">${top?eventHead(top,true)+stageBody(s,id(top.id)):skeleton(5)}</section>`:''}
 <div class="es-cols"><section class="es-list"><div class="es-bar"><div class="es-seg" role="group" aria-label="Maçlar">${[['next','Sıradaki'],['past','Sonuçlar']].map(([k,n])=>`<button type="button" data-view="${k}" aria-pressed="${k===view}">${n}</button>`).join('')}</div>${teams.size?`<button type="button" class="secondary es-mine" data-mine aria-pressed="${mine}">${icon('star')}<span>Favorilerim</span></button>`:''}${tools()}</div>${matchPart()}</section>
 <section class="es-events"><h2 class="es-title">Turnuvalar</h2>${answer?rows.length?rows.slice(0,shown.events).join('')+more('events',rows.length-shown.events):failed(answer):skeleton(6)}</section></div>`;
}

/* ---- event page ---- */
function eventPage(){
 const answer=store.get('events')?.answer,e=list(answer?.data).find(e=>e.id===place.id);
 if(!answer){root.innerHTML=back()+skeleton(6);return}
 if(!e){root.innerHTML=back()+failed(answer.status==='ok'?{message:'Bu turnuva listede yok.'}:answer);return}
 const s=e.stages.find(s=>s.id===stage)||best(e);
 root.innerHTML=`<div class="es-bar">${back()}${tools()}</div>${eventHead(e)}${e.stages.length>1?`<div class="es-seg es-stages" role="group" aria-label="Turnuva bölümleri">${[...e.stages].reverse().map(x=>`<button type="button" data-stage="${id(x.id)}" aria-pressed="${x===s}" data-no-translate>${esc(stageName(x.name))}</button>`).join('')}</div>`:''}<div class="es-stage">${stageBody(s)}</div>`;
}

/* ---- match page ---- */
const configName=n=>typeof configKey==='function'?configKey(n):'';
function players(m,t){
 const squad=t&&seen(`tournament/${id(m.stage_id)}/rosters`).find(s=>s.id===t.id);
 const known=t?.club&&typeof proTeams!=='undefined'&&proTeams.find(p=>p.squad_id===t.club);
 const rows=list(squad?.players).map(p=>{
  const ours=known&&known.players.find(n=>configName(n)===configName(p.name));
  return `<li>${ours?`<button type="button" data-player="${esc(ours)}" data-team="${esc(known.name)}"><span data-no-translate>${esc(p.name)}</span><small>Ayarları</small></button>`:`<span data-no-translate>${esc(p.name)}</span>`}</li>`}).join('');
 return t?`<section><h3>${logo(t)}${teamName(t)}<button type="button" class="es-star" data-follow="${id(t.id)}" aria-pressed="${teams.has(t.id)}" aria-label="${esc(t.name)} favori takım">${icon('star')}</button></h3>${rows?`<ul>${rows}</ul>`:store.has(`tournament/${id(m.stage_id)}/rosters`)?'<p>Kadro açıklanmadı.</p>':skeleton(3)}</section>`:'';
}
function roundsOf(m){
 const names=m.teams.map(t=>configName(t?.name));
 return list(rounds).filter(r=>r.event===m.event?.name&&names.includes(configName(r.team))&&names.includes(configName(r.against)));
}
function matchPage(){
 const answer=store.get('match/'+place.id)?.answer,m=answer?.data;
 if(!answer){root.innerHTML=back()+skeleton(6);return}
 if(!m?.teams){root.innerHTML=back()+failed(answer);return}
 const waiting=m.status==='not_started',live=m.status==='running',maps=hidden?[]:list(m.maps).filter(g=>g.winner),picks=roundsOf(m);
 const big=i=>`<div class="es-club"${lost(m,i)?' data-lost':''}>${logo(m.teams[i],'huge')}<h2>${teamName(m.teams[i])}</h2></div>`;
 const facts=[roundName(m.round)||stageName(m.stage),m.bo?'BO'+m.bo:'',m.forfeit?'Hükmen':''].filter(Boolean).join(' · ');
 root.innerHTML=`<div class="es-bar">${back()}${tools()}</div>
 <section class="es-match"><p class="es-where">${m.event?.id?`<button type="button" data-event="${id(m.event.id)}" data-no-translate>${esc(m.event.name)}${icon('open')}</button>`:''}<span>${esc(facts)}</span></p>
 <div class="es-versus">${big(0)}<div class="es-result">${m.score&&!waiting?`<strong data-no-translate>${esc(score(m,0))}<i>:</i>${esc(score(m,1))}</strong>`:m.at?`<strong data-no-translate>${esc(time(m.at))}</strong>`:''}${live?'<b class="es-live">Canlı</b>':m.at?`<small>${dayName(m.at)?`<span>${dayName(m.at)}</span>`:''} <span data-no-translate>${esc(dayDate(m.at))}</span></small>`:''}</div>${big(1)}</div>
 ${maps.length?`<ol class="es-maps">${maps.map((g,i)=>`<li>${logo(m.teams.find(t=>t?.id===g.winner))}<span><b>${i+1}. harita</b>${g.minutes?`<small>${g.minutes} dk</small>`:''}</span></li>`).join('')}</ol>`:''}
 ${(live||waiting)&&(m.stream||waiting)?`<div class="es-actions">${m.stream&&/^https:\/\//.test(m.stream)?`<a class="es-watch" href="${esc(m.stream)}" target="_blank" rel="noopener noreferrer">Yayını aç</a>`:''}${waiting&&m.at?`<button type="button" class="secondary" data-calendar>Takvime ekle</button>`:''}</div>`:''}</section>
 <div class="es-squads">${players(m,m.teams[0])}${players(m,m.teams[1])}</div>
 ${picks.length?`<section class="es-rounds"><h2 class="es-title">Bu iki takımın round’ları</h2>${picks.slice(0,shown.rounds).map(r=>`<button type="button" data-round="${esc(r.id)}" data-map="${esc(r.map)}"><img src="/static/map-scenes/de_${esc(r.map)}.webp" alt="" loading="lazy" width="96" height="54"><span><strong data-no-translate>${esc(r.title)}</strong><small data-no-translate>${esc(window.LineupCatalog?.maps[r.map]||r.map)} · ${esc(r.team)} · ${esc(r.side)}</small></span>${icon('open')}</button>`).join('')}${more('rounds',picks.length-shown.rounds)}</section>`:''}`;
}

/* ---- loading ---- */
const draw=()=>{({event:eventPage,match:matchPage}[place.kind]||home)();if(!root.querySelector('.es-wait'))root.insertAdjacentHTML('beforeend',source())};
function paint(){
 const at=document.activeElement,mark=host.contains(at)&&at!==host?['data-match','data-event','data-view','data-hide','data-mine','data-follow','data-stage','data-more','data-back'].map(a=>at.hasAttribute(a)&&`[${a}="${at.getAttribute(a)}"]`).find(Boolean):'';
 draw();
 if(mark)root.querySelector(mark)?.focus({preventScroll:true});
}
async function load(){
 const mineTurn=++turn,fresh=()=>mineTurn===turn&&!host.hidden;
 const step=async promise=>{const answer=await promise;if(fresh())paint();return answer};
 paint();
 if(place.kind==='match'){
  const m=(await step(get('match/'+place.id)))?.data;
  if(!fresh()||!m?.teams)return;
  await Promise.all([
   step(get(`tournament/${id(m.stage_id)}/rosters`,HOUR)),
   m.teams.some(t=>t?.club)&&typeof loadProConfigs==='function'?step(loadProConfigs()):0,
   rounds?0:step(fetch('/static/tactics/index.json').then(r=>r.json()).then(r=>{rounds=r},()=>{rounds=[]}))
  ]);
  return;
 }
 if(place.kind==='event'){
  const e=list((await step(get('events',9e5)))?.data).find(e=>e.id===place.id);
  if(e&&fresh())await step(loadStage(e.stages.find(s=>s.id===stage)||best(e)));
  return;
 }
 await Promise.all([
  get('events',9e5).then(async answer=>{
   if(!fresh())return;paint();
   const top=featured(list(answer.data));if(top)await step(loadStage(best(top)));
  }),
  view==='past'?step(get('matches/past',3e5)):step(Promise.all([get('matches/running'),get('matches/upcoming',3e5)]))
 ]);
}
function show(kind,item){place={kind,id:item};stage=0;shown.rounds=5;return load()}
function go(kind,item){Nav.view(kind+'/'+item,{up:(Nav.state().up||0)+1});show(kind,item);scrollTo({top:0,behavior:'instant'});root.querySelector('[data-back]')?.focus({preventScroll:true})}
window.addEventListener('clone:route',e=>{
 const {tab,rest}=e.detail;if(tab!=='esports')return;
 const [kind,item]=rest.split('/');
 show(['event','match'].includes(kind)&&id(item)?kind:'',id(item));
});
restore();
window.addEventListener('clone:account-changed',()=>{restore();if(!host.hidden)paint()});
window.addEventListener('clone:language',()=>{if(!host.hidden&&root.childElementCount)paint()});
narrow.addEventListener('change',()=>{if(!host.hidden&&root.childElementCount)paint()});
// Scores move on by themselves while the page is open.
setInterval(()=>{if(host.hidden||document.hidden)return;const m=store.get('match/'+place.id)?.answer.data;if(place.kind===''||place.kind==='match'&&m?.status!=='finished')load()},65000);

function calendar(m){
 const utc=d=>d.toISOString().replace(/[-:]/g,'').split('.')[0]+'Z',from=new Date(m.at);
 if(!Number.isFinite(from.getTime()))return;
 const clean=m.teams.map(t=>t?.name||'TBD').join(' vs ').replace(/[\u0000-\u001f\u007f]/g,' ').replace(/([\\,;])/g,'\\$1');
 const lines=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Vantap//CS2//TR','BEGIN:VEVENT','UID:match-'+id(m.id)+'@vantap.app','DTSTAMP:'+utc(new Date()),
  'DTSTART:'+utc(from),'DTEND:'+utc(new Date(+from+(m.bo||1)*HOUR)),'SUMMARY:CS2 '+clean,'END:VEVENT','END:VCALENDAR'];
 const enc=new TextEncoder();
 const text=lines.map(line=>{let n=0,out='';for(const c of line){const size=enc.encode(c).length;if(n+size>75){out+='\r\n ';n=1}out+=c;n+=size}return out}).join('\r\n')+'\r\n';
 const a=document.createElement('a');
 a.href=URL.createObjectURL(new Blob([text],{type:'text/calendar;charset=utf-8'}));a.download='vantap-'+id(m.id)+'.ics';a.click();
 setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}

host.addEventListener('click',async e=>{
 const b=e.target.closest('button');if(!b)return;
 const d=b.dataset,has=n=>b.hasAttribute('data-'+n);
 if(has('back'))Nav.up(1,()=>{Nav.view('',{},true);show('',0)});
 else if(has('hide')){hidden=!hidden;save();paint()}
 else if(has('mine')){mine=!mine;paint()}
 else if(d.view){view=d.view;shown.matches=10;load()}
 else if(d.more){shown[d.more]+=d.more==='matches'?20:15;paint()}
 else if(id(d.stage)){stage=id(d.stage);load()}
 else if(has('retry')){for(const [path,v] of store)if(v.answer.status!=='ok')store.delete(path);load()}
 else if(id(d.follow)){const t=id(d.follow);if(!teams.delete(t))teams.add(t);if(!teams.size)mine=false;save();paint()}
 else if(has('calendar'))calendar(store.get('match/'+place.id).answer.data);
 else if(d.player){await window.selectMainTab('configs');await loadProConfigs();goConfigPlayer(d.player,d.team)}
 else if(d.round){await window.selectMainTab('tactics');window.dispatchEvent(new CustomEvent('clone:tactics:map',{detail:{map:d.map,id:d.round}}))}
 else if(id(d.match))go('match',id(d.match));
 else if(id(d.event))go('event',id(d.event));
});
})();
