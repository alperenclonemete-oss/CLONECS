(() => {
'use strict';
// One plan a day. The topic and the map come from the player's own matches (/api/training).
const C=window.LineupCatalog,M=window.PerformanceModel,esc=C.esc,host=document.getElementById('trainingTab');
const $=s=>host.querySelector(s);
const topics={
 adr:{name:'Hasar',label:'Round başına hasar',digits:0},
 hs:{name:'Headshot',label:'Headshot oranı',digits:0,unit:'%'},
 survive:{name:'Hayatta kalma',label:'Round başına ölüm',digits:2},
 entry:{name:'Entry',label:'Kazanılan opening düello',digits:0,unit:'%'},
 flash:{name:'Flash',label:'Maç başına flash yiyen rakip',digits:1},
 utility:{name:'Utility hasarı',label:'Maç başına utility hasarı',digits:0},
};
const steamLabels={survive:'K/D',flash:'Rakibi kör eden flash'};
// [id, title, what to do, what to count, out of (0 = open end), where]
const warmups=[
 ['vt-warm','Isınma rutini','Programı Isınma, süreyi 5 dakika yap ve başlat. Tracking, flick, arena, spray ve counter-strafe sırayla gelir.','',0,'warm'],
 ['vt-strafe','Counter-strafe','A veya D ile çık, ters tuşla dur ve tek mermi at. Mermi çıkarken kaç hızda olduğun ekranda yazar.','20 denemenin kaçını tutturdun?',20,'strafe'],
 ['vt-reflex','Refleks','Bot çıkar çıkmaz vur. Geç kalırsan yer değiştirir.','45 botun kaçını vurdun?',45,'reflex'],
];
const drills={
 adr:[
  ['vt-spray','Spray','Elindeki silahın spray’i duvarda çizili. Crosshair’i yeşil topun üstünde tut, şarjörü sonuna kadar sık.','AK’nin 30 mermisinin kaçı halkada?',30,'spray'],
  ['vt-transfer','Spray transfer','Yan yana duran üç botu tek spray’de indir. Tetiği erken bırakırsan yeni grup gelir.','10 grubun kaçını bitirdin?',10,'transfer']],
 hs:[
  ['vt-hs','Only headshot arena','AK al, Sadece headshot’ı aç, turu 60 saniye yap. Kafaya tap at, spray yapma.','60 saniyede kaç headshot aldın?',0,'arena'],
  ['vt-peek','Köşe tut','Crosshair’i köşede kafa hizasında beklet. Bot çıkınca vur, crosshair’i aşağı yukarı oynatma.','Headshot oranın yüzde kaç?',100,'peek']],
 survive:[
  ['vt-hold','Site savunma','Botlar site’a ayrı yollardan gelir, her dalgada biri artar. Kill alınca cover’a dön, aynı yerden re-peek atma.','Kaç dalga dayandın?',0,'hold'],
  ['vt-clutch','Clutch','Üç bota karşı oyna. Tek açıya peek at, vurduktan sonra yer değiştir.','5 clutch’ın kaçını aldın?',5,'clutch'],
  ['deaths','Demoda son ölümlerin','Son maçının demosunu CS2’de aç ve ilk beş ölümünü izle. O an yalnız mıydın, flash var mıydı, bak.','5 ölümün kaçını takım arkadaşın trade’leyebilirdi?',5,'demo']],
 entry:[
  ['vt-prefire','Prefire','Köşeyi dönmeden crosshair’i rakibin tuttuğu yere koy, dönerken sık. Rota bitince sıradaki kendiliğinden başlar.','4 rotanın kaçını ölmeden bitirdin?',4,'prefire'],
  ['vt-combat','Çatışma','Üç yollu salonda botlar seni arar ve ateş eder. Köşeleri tek tek clear’la, koşarken ateş etme.','10 düellonun kaçını aldın?',10,'combat']],
 flash:[
  ['self','Kendi flash’ınla peek at','Aşağıdaki flash’lardan birini at, patlamadan önce arkanı dön ve hemen peek at.','10 denemenin kaçında flash yemeden peek attın?',10,'map'],
  ['call','Flash at, call ver','Retake sunucusunda her peek’ten önce bir flash at. Attığın anda takımına call ver.','10 flash’ın kaçı rakibi kör etti?',10,'retake']],
 utility:[
  ['land','Molotofu yerine düşür','Aşağıdaki molotof ve HE lineup’larını boş haritada tekrarla. Hepsini maçtaki hızında at.','10 bombanın kaçı yerine düştü?',10,'map'],
  ['spend','Bombanı atmadan ölme','Retake sunucusunda her roundda en az bir HE veya molotof kullan.','10 roundun kaçında bombalarını bitirdin?',10,'retake']],
};
// Drills in our own Workshop map: the button in its menu (Turkish, English), a picture, and 1 when it opens an official map.
const halls={
 warm:['Rutin','Routine','arena'],strafe:['Counter-strafe','Counter-strafe','strafe'],reflex:['Refleks','Reflex','reflex'],
 spray:['Spray','Spray','spray'],transfer:['Spray transfer','Spray transfer','transfer'],arena:['Arena','Arena','arena'],
 peek:['Peek','Peek','peek'],combat:['Çatışma','Combat','combat'],
 prefire:['Prefire','Prefire','prefire',1],clutch:['Clutch','Clutch','clutch',1],hold:['Savunma','Hold','hold',1],
};
const places={
 retake:'Sunuculardan bir Retake sunucusu seç.',
 map:'CS2’de Oyna → Antrenman bölümünden bugünün haritasını aç.',
 demo:'CS2’de İzle → Maçların bölümünden demoyu indir.',
};
const lengths={20:[5,8,7],30:[8,12,10],45:[10,17,10,8]};

let key='',state=blank(),report=null,status='idle',ticket=0,loadedAt=0,open='',timer=null,sound=null,tactics=[];
function blank(){return {minutes:30,map:'mirage',days:{},throws:{}}}
const dayKey=(back=0)=>{const d=new Date();d.setDate(d.getDate()-back);return d.toLocaleDateString('sv-SE')};
const dayNumber=()=>Math.floor(Date.parse(dayKey())/864e5);
const today=()=>state.days[dayKey()]??={};
let past={status:'idle'},dates={status:'idle'};
const parse=k=>{try{return JSON.parse(localStorage.getItem(k)||'null')}catch{return null}};
const object=v=>v&&typeof v==='object'&&!Array.isArray(v)?v:{};

function restore(){
 const account=window.activeAccountData||{},next=account.account_id?'clone-practice-v3:'+account.account_id:'';
 if(next===key)return;
 key=next;stopTimer();state=blank();report=null;status='idle';ticket++;open='';past={status:'idle'};dates={status:'idle'};
 const saved=next&&parse(next);
 if(saved){
   state={minutes:lengths[saved.minutes]?saved.minutes:30,map:C.maps[saved.map]?saved.map:'mirage',days:object(saved.days),throws:object(saved.throws)};
   return;
 }
 // Keep finished days and notes from the older three-program page.
 const old=next&&parse('clone-practice-v2:'+account.account_id);
 if(!old)return;
 if(C.maps[old.map])state.map=old.map;
 for(const [id,entry] of Object.entries(object(old.log))){
   const date=id.split(':')[0];if(!/^\d{4}-\d\d-\d\d$/.test(date))continue;
   const day=state.days[date]??={};
   if(entry?.done?.length)day.done={...day.done,['old-'+id]:entry.done.length*5};
   if(entry?.note)day.note=[day.note,entry.note].filter(Boolean).join('\n').slice(0,500);
 }
}
function save(){
 if(!key)return;
 state.days=Object.fromEntries(Object.entries(state.days).filter(([,d])=>Object.keys(d).length).sort(([a],[b])=>b.localeCompare(a)).slice(0,120));
 try{localStorage.setItem(key,JSON.stringify(state))}catch{const p=$('.tr-saved');if(p)p.textContent='Tarayıcı kayıt alanına erişilemedi.'}
}

async function load(force){
 const account=window.activeAccountData||{};
 if(!key||(!force&&(status==='loading'||status==='ready'&&Date.now()-loadedAt<6e5)))return;
 if(!account.faceit_nickname&&!account.steam_id){status='unlinked';report=null;return}
 const mine=++ticket;status='loading';
 const get=async url=>{const r=await fetch(url,{signal:AbortSignal.timeout(45000)});if(!r.ok)throw Error(r.status);return r.json()};
 try{
   let next=account.faceit_nickname?await get('/api/training'):null;
   if(!next?.topics?.length&&account.steam_id){
     const steam=steamReport(await get('/api/cs2/tracking').catch(()=>({})));
     if(steam.topics.length||!next)next=steam;
   }
   if(mine!==ticket)return;
   report={...next,topics:(next?.topics||[]).filter(t=>topics[t.key]),maps:(next?.maps||[]).filter(m=>C.maps[m.map])};
   status='ready';loadedAt=Date.now();
 }catch{if(mine===ticket){status='failed';report=null}}
 if(mine===ticket)render();
}
// Demos hold only this player, so recent matches are compared with the ones before them.
function steamReport(data){
 const rows=M.steam(data),out=[];
 for(const [id,field] of [['adr','adr'],['hs','hs'],['survive','kd']]){
   const c=M.change(rows,field);
   if(c&&c.previous>0)out.push({key:id,you:c.recent,before:c.previous,size:c.size,drop:-c.delta/c.previous});
 }
 out.sort((a,b)=>b.drop-a.drop);
 const seen=rows.map(r=>r.mistakes).filter(m=>m?.status==='available'&&m.flashes_thrown>0&&Number.isInteger(m.flashes_without_enemy_blind));
 const thrown=seen.reduce((n,m)=>n+m.flashes_thrown,0),empty=seen.reduce((n,m)=>n+m.flashes_without_enemy_blind,0);
 if(thrown>=10)out.push({key:'flash',you:100*(thrown-empty)/thrown});
 return {source:'steam',topics:out,maps:[],matches:rows.length};
}

const topic=()=>topics[today().topic]?today().topic:dates.plan?.days.includes(weekday())?dayTopic():report?.topics[0]?.key||Object.keys(topics)[dayNumber()%6];

// ---- Weekly report and calendar
const weekday=(ahead=0)=>{const d=new Date();d.setDate(d.getDate()+ahead);return (d.getDay()+6)%7};
// Training days take turns between the three weakest topics.
function dayTopic(ahead=0){
 const weak=(report?.topics||[]).slice(0,3).map(t=>t.key),list=weak.length?weak:Object.keys(topics);
 return list[(dayNumber()+ahead)%list.length];
}
async function loadExtras(force){
 if(!key)return;
 const mine=key,get=async(url,into,read)=>{
   if(!force&&into.status!=='idle'&&into.status!=='failed')return into;
   into.status='loading';
   try{
     const r=await fetch(url,{signal:AbortSignal.timeout(45000)});
     if(r.status===402)return {status:'locked'};
     if(!r.ok)throw Error(r.status);
     return {status:'ready',...read(await r.json())};
   }catch{return {status:'failed'}}
 };
 const [a,b]=await Promise.all([get('/api/training/week',past,data=>({data:data.weeks?data:null})),get('/api/training/calendar',dates,data=>({plan:data.calendar||null}))]);
 if(mine!==key)return;
 past=a;dates=b;render();
}
const locked=text=>`<p>${text}</p><a class="tr-link" href="/plus">Plus’a geç</a>`;
const mapName=id=>C.maps[id]||id.replace(/^./,c=>c.toUpperCase());
const digits={adr:1,kd:2,hs:0};
function reportPanel(){
 const head='<h2 id="trReport">Haftan</h2>',{status,data}=past;
 if(status==='locked')return head+locked('Son 7 günün önceki haftayla yan yana.');
 if(status==='failed')return head+'<p>Maç verine şu an ulaşılamadı.</p><button type="button" data-again>Tekrar dene</button>';
 if(status!=='ready')return head+'<div class="skeleton skeleton-row"></div><div class="skeleton skeleton-row"></div>';
 if(!data?.source)return head+'<p>FACEIT hesabını bağlayınca haftan burada çıkar.</p>';
 const {this:now,last,changes,maps,best}=data;
 if(!now.matches)return head+'<p>Son 7 günde maçın yok.</p>';
 const cell=(id,name)=>{
   const v=now[id],c=changes[id],shown=v==null?'—':v.toFixed(digits[id])+(id==='hs'?'%':'');
   return `<div><dt data-no-translate>${name}</dt><dd><b data-no-translate>${shown}</b>${c==null?'':`<span data-no-translate data-way="${c>0?'up':c<0?'down':''}">${c>0?'+':''}${c.toFixed(digits[id])}</span>`}</dd></div>`};
 return `<div class="ng-top">${head}<span>Son 7 gün</span></div>
  <dl class="tr-numbers"><div><dt>Maç</dt><dd><b data-no-translate>${now.matches}</b>${now.won==null?'':`<span>${now.won} galibiyet</span>`}</dd></div>${cell('adr','ADR')}${cell('kd','K/D')}${cell('hs','HS')}</dl>
  <p>${Object.keys(changes).length?'Yandaki sayılar bir önceki haftaya göre fark.':`<span>Fark için iki haftada da en az 3 maç gerekir.</span> <span>Önceki hafta</span>: <span>${last.matches} maç</span>`}</p>
  <ul class="tr-maps">${maps.map(m=>`<li><span data-no-translate>${esc(mapName(m.map))}</span><span>${m.won==null?`${m.matches} maç`:`${m.won} / ${m.matches} galibiyet`}</span><span data-no-translate>${m.adr==null?'':'ADR '+Math.round(m.adr)}</span></li>`).join('')}</ul>
  ${best&&now.matches>1?`<p><span>En iyi maçın:</span> <span data-no-translate>${esc(mapName(best.map))} · ADR ${Math.round(best.adr)}${best.kills==null?'':' · '+best.kills+'–'+best.deaths}</span></p>`:''}`;
}
function calendarPanel(){
 const head='<h2 id="trCalendar">Takvim</h2>',{status,plan:p}=dates;
 if(status==='locked')return head+locked('Antrenman günlerini seç, telefonun haber versin.');
 if(status==='failed')return head+'<p>Takvimin açılamadı.</p><button type="button" data-again>Tekrar dene</button>';
 if(status!=='ready')return head+'<div class="skeleton skeleton-row"></div>';
 const lang=document.documentElement.lang||'tr',days=p?.days||[];
 // 6 January 2025 was a Monday.
 const name=(n,weekday)=>esc(new Date(2025,0,6+n).toLocaleDateString(lang,{weekday}));
 const next=[0,1,2,3,4,5,6,7].filter(n=>days.includes(weekday(n))).slice(0,3);
 return `${head}<p>${days.length?'Her güne geride kaldığın konulardan biri düşer.':'Hangi günler çalışacaksın?'}</p>
  <div class="tr-pick" role="group" aria-label="Antrenman günleri">${[0,1,2,3,4,5,6].map(n=>`<button type="button" data-day="${n}" aria-pressed="${days.includes(n)}" aria-label="${name(n,'long')}" data-no-translate>${name(n,'short')}</button>`).join('')}</div>
  ${days.length?`<div class="tr-when"><label><span>Saat</span><input type="time" data-start value="${esc(p.start)}"></label><label><span>Süre</span><select data-length>${Object.keys(lengths).map(n=>`<option value="${n}"${Number(n)===p.minutes?' selected':''}>${n} dk</option>`).join('')}</select></label></div>
  <ol class="tr-next">${next.map(n=>`<li><span${n>1?' data-no-translate':''}>${n===0?'Bugün':n===1?'Yarın':name(weekday(n),'long')}</span><b>${topics[n?dayTopic(n):topic()].name}</b></li>`).join('')}</ol>
  <a class="tr-link" href="/api/training/calendar.ics?lang=${lang==='tr'?'tr':'en'}" download>Telefonunun takvimine ekle</a>`:''}
  <p class="tr-saved" data-calendar-note role="status"></p>`;
}
let saving=0;
async function saveDates(values){
 const before=dates.plan,turn=++saving;
 dates.plan={start:'20:00',minutes:state.minutes,days:[],...before,...values};
 if(!dates.plan.days.length)dates.plan=null;
 else state.minutes=dates.plan.minutes;
 save();render();
 const {days=[],minutes=30,start='20:00'}=dates.plan||{};
 let text='';
 try{
   const r=await fetch('/api/training/calendar',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({days,minutes,start})});
   if(!r.ok)throw Error(r.status);
 }catch{if(turn===saving){dates.plan=before;text='Takvim kaydedilemedi. Tekrar dene.';render()}}
 const note=$('[data-calendar-note]');if(note&&text)note.textContent=text;
}
const map=()=>C.maps[today().map]?today().map:report?.maps[0]?.map||state.map;
function plan(){
 const n=dayNumber(),mins=lengths[state.minutes],focus=topic(),here=window.VantapMap.pool.includes(map());
 // Prefire, clutch and hold need a map that ours can open.
 const pick=list=>{const fit=list.filter(d=>here||!halls[d[5]]?.[3]);return fit[n%fit.length]};
 const list=[
   {id:'warmup',kind:'Isınma',mins:mins[0],drill:pick(warmups)},
   {id:'focus-'+focus,kind:'Bugünün konusu',mins:mins[1],drill:pick(drills[focus])},
   {id:'throws',kind:'Lineup’lar',mins:mins[2],title:'Üç lineup öğren'}];
 const rounds=tactics.filter(t=>t.map===map());
 if(mins[3])list.push({id:'tactic',kind:'Taktik',mins:mins[3],title:'Bir pro roundu izle',round:rounds[n%rounds.length]});
 return list;
}
// Throws not learned yet come first: favourites, then clips, then what tournament teams use most.
function throwsToday(){
 const kinds={flash:['flash'],utility:['molotov','he']}[topic()],favorites=parse('clonecs-nade-favorites')||[];
 const uses=r=>Object.values(C.used(r)).reduce((a,b)=>a+b,0);
 const score=r=>(kinds?.includes(r.type)?1000:0)+(favorites.includes?.(r.id)?500:0)+(r.clip?200:0)+Math.min(99,uses(r));
 const learned=r=>state.throws[r.id]&&state.throws[r.id]!==dayKey()?1:0;
 const rows=[...(C.read().maps[map()]?.lineups||[])].sort((a,b)=>learned(a)-learned(b)||score(b)-score(a)||a.id.localeCompare(b.id));
 // The catalog holds several ways to the same landing; one per title is enough for a day.
 const seen=new Set();
 return rows.filter(r=>!seen.has(r.title)&&seen.add(r.title)).slice(0,3);
}

const num=(v,k)=>v==null?'—':v.toFixed(k==='survive'&&report.source==='steam'?2:topics[k].digits)+(topics[k].unit||(k==='flash'&&report.source==='steam'?'%':''));
// Where a drill waits inside our own map: E, then the way through its menu. That menu speaks Turkish and English only.
function hall(where){
 const [tr,en,shot,official]=halls[where],m=map(),turkish=document.documentElement.lang==='tr',name=turkish?tr:en;
 const way=official?['Prefire',mapName(m),...(where==='prefire'?[]:[name])]:[turkish?'Antrenman':'Training',name];
 return `<figure class="tr-hall"><img src="/static/vantap-map/${shot}.webp" alt="" width="1280" height="720" decoding="async">
  <figcaption><span>vantap map’inde</span><span class="tr-way" dir="ltr" data-no-translate><kbd>E</kbd>${way.map(w=>`<b>${esc(w)}</b>`).join('')}</span>
  <button type="button" data-get-map>${window.VantapMap.added()?'Map nasıl açılır?':'Map’i ekle'}</button></figcaption></figure>`;
}
const spell=n=>'<b data-no-translate>'+n+'</b>';
function heading(){
 const m=map(),hard=report?.maps[0],row=report?.maps.find(r=>r.map===m);
 const why=today().map?'Haritayı bugün için sen seçtin.':hard?'Son maçlarında en düşük kazanma oranın bu haritada.':'';
 return `<header class="ng-heading">
  <div class="ng-mapbox"><h1><button type="button" class="tc-map" aria-expanded="false" aria-controls="practiceMaps"><img src="/static/map-scenes/de_${m}.webp" alt=""><span data-no-translate>${C.maps[m]}</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button></h1>
   <div id="practiceMaps" class="ng-maps" role="group" aria-label="Harita" hidden>${Object.entries(C.maps).map(([id,name])=>`<button type="button" data-map="${id}" aria-pressed="${id===m}"><img src="/static/map-scenes/de_${id}.webp" alt="" loading="lazy"><span data-no-translate>${name}</span></button>`).join('')}</div></div>
  <div class="tc-sides" role="group" aria-label="Süre">${Object.keys(lengths).map(n=>`<button type="button" data-minutes="${n}" aria-pressed="${Number(n)===state.minutes}">${n} dk</button>`).join('')}</div>
  ${why?`<p class="tc-lead"><span>${why}</span>${row?` <span class="tr-record">${row.won} / ${row.played} galibiyet</span>`:''}</p>`:''}
 </header>`;
}
function previous(id){
 const found=Object.entries(state.days).filter(([d,v])=>d<dayKey()&&Number.isInteger(v.results?.[id])).sort(([a],[b])=>b.localeCompare(a))[0];
 return found?found[1].results[id]:null;
}
function body(step){
 let html='';
 if(step.drill){
   const [id,,text,question,of,where]=step.drill,last=previous(id),value=today().results?.[id];
   html=`${halls[where]?hall(where):''}<p>${text}</p>${places[where]?`<p class="tr-where">${places[where]}</p>`:''}
    ${question?`<label class="tr-result"><span>${question}</span><span class="tr-count"><input type="number" inputmode="numeric" min="0" max="${of||999}" data-result="${id}" value="${value??''}" aria-label="${question}">${of?`<span data-no-translate>/ ${of}</span>`:''}</span></label>`:''}
    ${last!==null?`<p class="tr-last"><span>Geçen sefer</span> ${spell(of?last+' / '+of:last)}</p>`:''}`;
   if(where==='retake')html+='<button type="button" data-go="servers">Sunucu seç</button>';
 }else if(step.id==='throws'){
   const rows=throwsToday();
   html='<p>Her lineup’ı art arda üç kez tuttur. Tutturduğunu işaretle, yarın yerine yenisi gelir.</p>'+
    (rows.length?`<ul class="tr-throws">${rows.map(r=>`<li><button type="button" data-throw="${esc(r.id)}"><span class="ng-icon" data-kind="${r.type}">${C.icon(r.type)}</span><span data-no-translate>${esc(r.title)}</span></button><label><input type="checkbox" data-learned="${esc(r.id)}"${state.throws[r.id]?' checked':''}>Tuttu</label></li>`).join('')}</ul>`:'<p>Bu haritada kayıtlı lineup yok.</p>');
 }else{
   html='<p>Önce bir oyuncuyu seç ve yalnızca onu izle. Bombayı ne zaman attığına, nerede beklediğine bak.</p>'+
    (step.round?`<button type="button" data-round="${esc(step.round.id)}"><span class="ng-side" data-side="${step.round.side}">${step.round.side}</span><span data-no-translate>${esc(step.round.title)} · ${esc(step.round.team)}</span></button>`:'<p>Bu haritada henüz taktik yok</p>');
 }
 return html;
}
function steps(){
 const list=plan(),done=today().done||{};
 if(!list.some(s=>s.id===open))open=list.find(s=>!done[s.id])?.id||'';
 const finished=list.filter(s=>done[s.id]).length;
 return `<section class="tc-panel tr-plan" aria-labelledby="trPlan">
  <div class="ng-top"><h2 id="trPlan">Bugünün planı</h2><span data-no-translate>${finished} / ${list.length}</span></div>
  <ol>${list.map((s,i)=>{
    const on=s.id===open,ready=done[s.id];
    return `<li data-step="${s.id}"${on?' data-open':''}${ready?' data-done':''}>
     <button type="button" class="tr-step" data-open-step="${s.id}" aria-expanded="${on}"><b data-no-translate>${ready?'✓':i+1}</b><span><small>${s.kind}</small><strong>${s.drill?s.drill[1]:s.title}</strong></span><span class="tr-mins">${s.mins} dk</span></button>
     ${on?`<div class="tr-body">${body(s)}<div class="tr-run"><output class="tr-clock" data-no-translate></output><button type="button" class="tc-button" data-timer></button><button type="button" data-finish>${ready?'Geri al':'Bitirdim'}</button></div></div>`:''}</li>`}).join('')}</ol>
  ${finished===list.length?'<p class="tr-all">Bugünlük tamam. Şimdi maça gir, yarın plan yeni maçlarına göre değişir.</p>':''}
 </section>`;
}
function chart(row){
 const n=row.places.filter(p=>p!==null).length;
 return `<figure class="tr-chart"><figcaption><span>Maç maç sıran</span> · <span>${topics[row.key].name}</span></figcaption>
  <div dir="ltr" role="img" aria-label="Maç maç sıran" data-no-translate>${row.places.map(p=>`<i${p===null?' data-none':p<=5?' data-good':''} style="--h:${p===null?0:(11-p)*10}%"><b>${p===null?'—':Math.round(p)}</b></i>`).join('')}</div>
  <p>${n>1?'Soldan sağa eskiden yeniye. 1 lobinin en iyisi, 10 sonuncusu.':''}</p></figure>`;
}
function why(){
 const chosen=topic(),rows=report?.topics||[],row=rows.find(t=>t.key===chosen),lobby=report?.source==='faceit';
 let lead='',action='';
 if(status==='loading')lead='Son maçların okunuyor…';
 else if(status==='unlinked'){lead='Planın kendi maçlarından kurulsun istersen FACEIT hesabını bağla. O zamana kadar konuyu kendin seç.';action='<button type="button" class="tc-button" data-connect>FACEIT hesabını bağla</button>'}
 else if(status==='failed'){lead='Maç verine şu an ulaşılamadı. Konuyu kendin seçebilirsin.';action='<button type="button" data-reload>Tekrar dene</button>'}
 else if(!rows.length)lead='Karşılaştırma için yeterli maç yok. En az 5 tam maçtan sonra konuyu maçların belirler.';
 else if(lobby)lead=rows[0].place>5.5?'Aynı maçlardaki diğer 9 oyuncuya göre en geride olduğun konu üstte.':'Aynı maçlarda lobinin altında kaldığın bir konu yok. En az önde olduğun konu üstte.';
 else lead=rows[0].drop>0?'Steam demolarında önceki maçlarına göre en çok düşen konu üstte.':'Steam demolarında önceki maçlarına göre düşen bir konu yok.';
 const item=(id,r)=>{
   const label=report?.source==='steam'&&steamLabels[id]||topics[id].label;
   const compare=r?`<span class="tr-versus"><span><span>Sen</span> ${num(r.you,id)}</span>${r.lobby!=null?`<span><span>Lobi</span> ${num(r.lobby,id)}</span>`:r.before!=null?`<span><span>Önce</span> ${num(r.before,id)}</span>`:''}</span>`:'';
   const line=r?.place?`<span class="tr-line" dir="ltr" style="--at:${(r.place-1)/9*100}%"${r.place<=5.5?' data-good':''} aria-hidden="true"></span>`:'';
   return `<button type="button" data-topic="${id}" aria-pressed="${id===chosen}"><span class="tr-topic"><strong>${topics[id].name}</strong>${r?`<small>${label}</small>`:''}</span>${compare}${line}</button>`};
 return `<aside class="tc-panel tr-why" aria-labelledby="trWhy" aria-busy="${status==='loading'}">
  <h2 id="trWhy">Neye çalışmalısın?</h2><p>${lead}</p>${action}
  ${status==='loading'?'<div class="skeleton skeleton-row"></div><div class="skeleton skeleton-row"></div><div class="skeleton skeleton-row"></div>':
    `<div class="tr-topics${rows.length?'':' tr-plain'}" role="group" aria-label="Bugünün konusu">${rows.length?rows.map(r=>item(r.key,r)).join(''):Object.keys(topics).map(id=>item(id)).join('')}</div>`}
  ${rows.length?'<p class="tr-hint">Başka bir konuya basarsan bugünün planı ona göre değişir.</p>':''}
  ${row?.places?chart(row):''}
 </aside>`;
}
function week(){
 const lang=document.documentElement.lang||'tr';
 const days=[6,5,4,3,2,1,0].map(back=>{
   const id=dayKey(back),mins=Object.values(state.days[id]?.done||{}).reduce((a,b)=>a+(Number(b)||0),0);
   return {mins,name:new Date(id+'T12:00:00').toLocaleDateString(lang,{weekday:'short'}),now:!back};
 });
 const top=Math.max(45,...days.map(d=>d.mins)),sum=days.reduce((a,d)=>a+d.mins,0);
 return `<section class="tc-panel tr-report" aria-labelledby="trReport">${reportPanel()}</section>
 <section class="tc-panel tr-calendar" aria-labelledby="trCalendar">${calendarPanel()}</section>
 <section class="tc-panel tr-week" aria-labelledby="trWeek"><div class="ng-top"><h2 id="trWeek">Çalıştığın süre</h2><span>${sum} dk</span></div>
  <div class="tr-days" data-no-translate>${days.map(d=>`<div${d.now?' data-now':''}><i style="--h:${d.mins/top*100}%"></i><b>${d.mins||''}</b><span>${esc(d.name)}</span></div>`).join('')}</div></section>
 <section class="tc-panel tr-note"><label for="practiceNote"><h2>Çalışma notu</h2></label><p id="trAsk">Bir sonraki maçta neyi tekrar edeceksin?</p><textarea id="practiceNote" rows="3" maxlength="500" aria-describedby="trAsk">${esc(today().note||'')}</textarea><p class="tr-saved" role="status">Çalışmaların ve notların bu tarayıcıda saklanır.</p></section>`;
}
function render(){
 if(!host.firstChild)host.innerHTML='<div class="ng tc tr"><div class="tr-head"></div><div class="tc-grid tr-grid"><div class="tr-left"></div><div class="tr-right"></div></div><div class="tr-foot"></div></div>';
 const focus=host.contains(document.activeElement)?mark(document.activeElement):'';
 $('.tr-head').innerHTML=heading();$('.tr-left').innerHTML=steps();$('.tr-right').innerHTML=why();$('.tr-foot').innerHTML=week();
 paintClock();if(focus)$(focus)?.focus({preventScroll:true});
}
// Enough of an element's identity to find it again after the page is drawn anew.
function mark(n){
 for(const name of ['data-minutes','data-topic','data-open-step','data-map','data-learned','data-result','data-timer','data-finish','data-reload','data-day','data-start','data-length','data-again','data-get-map'])
   if(n.hasAttribute(name))return '['+name+'="'+CSS.escape(n.getAttribute(name))+'"]';
 return n.id?'#'+n.id:n.classList.contains('tc-map')?'.tc-map':'';
}

function stopTimer(){if(timer)clearInterval(timer.tick);timer=null;hush()}
function hush(){try{sound?.close()}catch{}sound=null}
// Booked on the audio clock: browsers slow page timers down while the game is in front.
function book(seconds){
 hush();const Audio=window.AudioContext||window.webkitAudioContext;if(!Audio)return;
 try{
   sound=new Audio();
   for(const [after,pitch] of [[0,660],[.25,880]]){
     const o=sound.createOscillator(),g=sound.createGain(),at=sound.currentTime+seconds+after;
     o.frequency.value=pitch;g.gain.setValueAtTime(0,sound.currentTime);g.gain.setValueAtTime(.12,at);g.gain.exponentialRampToValueAtTime(.001,at+.22);
     o.connect(g).connect(sound.destination);o.start(at);o.stop(at+.24);
   }
 }catch{sound=null}
}
const leftMs=()=>timer.left??Math.max(0,timer.ends-Date.now());
function run(){
 const step=plan().find(s=>s.id===open);if(!step)return;
 if(timer?.step===open&&leftMs()>0){
   if(timer.left==null){timer.left=leftMs();clearInterval(timer.tick);hush()}
   else{timer.ends=Date.now()+timer.left;timer.left=null;timer.tick=setInterval(paintClock,250);book(leftMs()/1000)}
 }else{
   stopTimer();timer={step:open,left:null,ends:Date.now()+step.mins*6e4,tick:setInterval(paintClock,250)};book(step.mins*60);
 }
 paintClock();
}
function paintClock(){
 const out=$('.tr-clock');if(!out)return;
 const step=plan().find(s=>s.id===open),mine=timer?.step===open,secs=mine?Math.ceil(leftMs()/1000):(step?.mins||0)*60;
 const text=Math.floor(secs/60)+':'+String(secs%60).padStart(2,'0'),b=$('[data-timer]');
 if(out.textContent!==text)out.textContent=text;
 out.toggleAttribute('data-over',mine&&!secs);
 const label=!mine?'Süreyi başlat':!secs?'Yeniden başlat':timer.left==null?'Duraklat':'Devam et';
 if(b.dataset.label!==label){b.dataset.label=label;b.textContent=label}
 if(mine&&!secs)clearInterval(timer.tick);
}
function finish(){
 const day=today(),step=plan().find(s=>s.id===open);if(!step)return;
 day.done??={};
 if(day.done[step.id]){delete day.done[step.id];if(!Object.keys(day.done).length)delete day.done}
 else{day.done[step.id]=step.mins;if(timer?.step===step.id)stopTimer();open=''}
 save();render();
 $('[data-open-step][aria-expanded=true]')?.focus({preventScroll:true});
}
function change(edit){edit(today());stopTimer();open='';save();render()}
function maps(show){
 const b=$('.tc-map'),box=$('#practiceMaps');if(!b)return;
 box.hidden=!show;b.setAttribute('aria-expanded',String(show));
}
async function go(tab,event,detail){await window.selectMainTab(tab);if(event)window.dispatchEvent(new CustomEvent(event,{detail}))}

host.addEventListener('click',async e=>{
 const b=e.target.closest('button');if(!b)return;const d=b.dataset;
 if(b.classList.contains('tc-map'))maps($('#practiceMaps').hidden);
 else if(d.map)change(day=>{day.map=d.map;state.map=d.map});
 else if(d.minutes)change(()=>{state.minutes=Number(d.minutes)});
 else if(d.topic)change(day=>{day.topic=d.topic});
 else if(d.openStep){open=open===d.openStep?'none':d.openStep;if(open==='none'){open='';b.setAttribute('aria-expanded','false');b.nextElementSibling?.remove();b.parentElement.removeAttribute('data-open')}else render()}
 else if(d.timer!==undefined)run();
 else if(d.finish!==undefined)finish();
 else if(d.day){const n=Number(d.day),days=dates.plan?.days||[];saveDates({days:days.includes(n)?days.filter(x=>x!==n):[...days,n].sort()})}
 else if(d.again!==undefined){loadExtras(true);render()}
 else if(d.getMap!==undefined)window.VantapMap.open();
 else if(d.throw)go('lineups','clone:nades:open',{map:map(),id:d.throw});
 else if(d.round)go('tactics','clone:tactics:map',{map:map(),id:d.round});
 else if(d.go)go('servers','clone:servers:open',{mode:'retake',map:map()});
 else if(d.connect!==undefined){await go('settings');document.getElementById('connectionsTitle')?.scrollIntoView({block:'start'});document.getElementById('savedFaceitNickname')?.focus({preventScroll:true})}
 else if(d.reload!==undefined){load(true);render()}
});
host.addEventListener('input',e=>{if(e.target.id==='practiceNote'){const v=e.target.value.slice(0,500);if(v)today().note=v;else delete today().note;save()}});
host.addEventListener('change',e=>{
 const d=e.target.dataset;
 if(d.start!==undefined){if(e.target.value)saveDates({start:e.target.value})}
 else if(d.length!==undefined)saveDates({minutes:Number(e.target.value)});
 else if(d.learned){if(e.target.checked)state.throws[d.learned]=dayKey();else delete state.throws[d.learned];save()}
 else if(d.result){
   const day=today(),v=e.target.value.trim(),n=Math.min(Number(e.target.max),Math.max(0,Math.round(Number(v))));
   day.results??={};if(v===''||!Number.isFinite(n))delete day.results[d.result];else{day.results[d.result]=n;e.target.value=n}
   save();
 }
});
document.addEventListener('click',e=>{if(!host.hidden&&!e.target.closest?.('#trainingTab .ng-mapbox'))maps(false)});
host.addEventListener('keydown',e=>{if(e.key==='Escape'&&$('.tc-map')?.getAttribute('aria-expanded')==='true'){maps(false);$('.tc-map').focus()}});
window.addEventListener('clone:account-changed',()=>{restore();loadedAt=0;if(status!=='loading')status='idle';past={status:'idle'};if(!host.hidden){load();loadExtras();render()}});
window.addEventListener('clone:training:topic',e=>{if(topics[e.detail]&&key)change(day=>{day.topic=e.detail})});
window.addEventListener('vantap:map',()=>{if(!host.hidden&&host.firstChild)render()});
window.addEventListener('clone:language',()=>{if(!host.hidden&&host.firstChild)render()});
window.loadTraining=async()=>{
 restore();load();loadExtras();render();
 await Promise.all([C.ready,tactics.length||fetch('/static/tactics/index.json?v=1').then(r=>r.json()).then(rows=>{tactics=rows}).catch(()=>{})]);
 if(!host.hidden)render();
};
})();
