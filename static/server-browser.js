(() => {
const host=document.getElementById('serversTab'),P=window.ServerPlaces;
if(!host)return;
const $=s=>host.querySelector(s);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const svg=(d,fill)=>`<svg viewBox="0 0 24 24" aria-hidden="true"${fill?' data-fill':''}><path d="${d}"/></svg>`;
const icons={down:'m6 9 6 6 6-6',refresh:'M20 11a8 8 0 1 0-2 6M20 4v7h-7',save:'M6 4h12v17l-6-4-6 4z',copy:'M9 9h11v12H9zM14 5V3H3v12h2'};
const maps={ancient:'Ancient',anubis:'Anubis',cache:'Cache',dust2:'Dust II',inferno:'Inferno',mirage:'Mirage',nuke:'Nuke',overpass:'Overpass',train:'Train',vertigo:'Vertigo'};
const accountKey=()=>`clone_lab_servers_${(window.activeAccountData?.username||'guest').toLowerCase().replace(/\s+/g,'_')}`;
window.getSavedServers=()=>{try{const x=JSON.parse(localStorage.getItem(accountKey())||'[]');return Array.isArray(x)?x.filter(s=>s&&P.valid(s.address)):[]}catch{return []}};

const step=12;
let data={servers:[],providers:[]},loaded=0,busy=false,failed=false,retryTimer,shown=step,editing='',note='';
const view={mode:'dm',map:'',place:'',saved:false};
try{const old=JSON.parse(localStorage.getItem('vantap-servers')||'{}');if(P.modes[old.mode])view.mode=old.mode;if(maps[old.map])view.map=old.map}catch{}
const remember=()=>{try{localStorage.setItem('vantap-servers',JSON.stringify({mode:view.mode,map:view.map}))}catch{}};

host.innerHTML=`<div class="ng tc sv">
 <header class="ng-heading">
  <div class="ng-mapbox"><h1><button type="button" class="tc-map" aria-expanded="false" aria-controls="serverMaps"></button></h1><div id="serverMaps" class="ng-maps" role="group" aria-label="Harita" hidden></div></div>
  <div class="sv-tools"><button type="button" id="serverSaved" aria-pressed="false">${svg(icons.save,true)}<span>Kaydettiklerim</span></button><button type="button" id="serverRefresh" aria-label="Listeyi yenile" title="Listeyi yenile">${svg(icons.refresh)}</button></div>
  <div class="sv-modes" role="group" aria-label="Mod">${Object.entries(P.modes).map(([id,name])=>`<button type="button" data-mode="${id}" data-no-translate>${name}</button>`).join('')}</div>
 </header>
 <section class="tc-panel sv-panel" aria-label="Sunucular">
  <div class="sv-where"><label><span>Bulunduğun yer</span><select id="svHere"></select></label><label><span>Sunucu konumu</span><select id="svPlace"></select></label></div>
  <p class="sv-lead"></p>
  <div id="serverStatus" role="status" aria-live="polite"></div>
  <div id="serverResults"></div>
 </section>
 <details class="sv-sources"><summary>Veri kaynakları</summary><div id="serverProviders"></div></details>
</div>`;

const byName=(a,b)=>P.city(a).localeCompare(P.city(b),document.documentElement.lang||'tr');
const option=(value,label,on,own)=>`<option value="${esc(value)}"${on?' selected':''}${own?'':' data-no-translate'}>${esc(label)}</option>`;
const about=k=>{const p=P.ping(k);return p?(p.real?'':'~')+p.ms+' ms':''};
function chrome(){
 const b=$('.tc-map');
 b.innerHTML=(view.map?`<img src="/static/map-scenes/de_${view.map}.webp" alt=""><span data-no-translate>${maps[view.map]}</span>`:'<span>Tüm haritalar</span>')+svg(icons.down);
 $('#serverMaps').innerHTML=`<button type="button" class="sv-all" data-map="" aria-pressed="${!view.map}">Tüm haritalar</button>`+Object.entries(maps).map(([id,name])=>`<button type="button" data-map="${id}" aria-pressed="${id===view.map}"><img src="/static/map-scenes/de_${id}.webp" alt="" loading="lazy"><span data-no-translate>${name}</span></button>`).join('');
 host.querySelectorAll('[data-mode]').forEach(x=>x.setAttribute('aria-pressed',String(!view.saved&&x.dataset.mode===view.mode)));
 $('#serverSaved').setAttribute('aria-pressed',String(view.saved));
 const here=P.here();
 $('#svHere').innerHTML=(here?'':option('','Şehrini seç',true,true))+Object.keys(P.places).sort(byName).map(c=>option(c,P.city(c),c===here)).join('');
 const near=[...new Set(P.best(data.servers,{mode:view.mode,map:view.map}).map(P.key))];
 if(view.place&&!near.includes(view.place))near.unshift(view.place);
 $('#svPlace').innerHTML=option('','Bütün konumlar',!view.place,true)+near.sort((a,b)=>(P.ping(a)?.ms??1e4)-(P.ping(b)?.ms??1e4)||byName(a,b)).map(k=>option(k,P.city(k)+(about(k)?' · '+about(k):''),k===view.place)).join('');
}
function row(s,saved){
 const k=P.key(s),p=P.ping(k),addr=esc(s.address),free=P.free(s),name=data.providers.find(x=>x.id===s.provider)?.name||s.provider||'';
 const land=s.city&&s.country?P.country(s.country):'',country=land===P.city(k)?'':land;
 const facts=[maps[s.map],s.group&&view.saved?P.modes[s.group]:'',s.style,name].filter(Boolean).join(' · ');
 const crowd=s.stale?'<span class="sv-gone">Şu an listede yok</span>':`<b data-no-translate dir="ltr">${s.players}${s.capacity?' / '+s.capacity:''}</b><span>${free!==null&&free<=0?'Dolu':'oyuncu'}</span>${s.capacity?`<i style="--fill:${Math.min(100,100*s.players/s.capacity)}%"></i>`:''}`;
 return `<li class="server-row" data-address="${addr}">
  <span class="sv-scene">${maps[s.map]?`<img src="/static/map-scenes/de_${s.map}.webp" alt="" loading="lazy">`:''}</span>
  <span class="sv-name" data-no-translate><strong>${esc(P.city(k)||s.address)}${country?` <small>${esc(country)}</small>`:''}</strong><small>${esc(facts)}</small></span>
  <span class="sv-crowd">${crowd}</span>
  ${editing===s.address?`<form class="sv-ping" data-ping="${esc(k)}"><input type="number" name="ms" inputmode="numeric" min="1" max="999" value="${p?.real?p.ms:''}" placeholder="ms" aria-label="CS2’de gördüğün ping"><button>Kaydet</button></form>`:
   `<button type="button" class="sv-ping" data-edit="${addr}" title="Gerçek pingini gir" aria-label="Gerçek pingini gir"${p?.real?' data-real':''}${k?'':' disabled'}><span data-no-translate dir="ltr">${p?(p.real?'':'~')+p.ms+' ms':'— ms'}</span></button>`}
  <span class="sv-actions"><a href="steam://connect/${addr}">Bağlan</a><button type="button" data-copy="${addr}" title="Komutu kopyala" aria-label="Komutu kopyala">${svg(icons.copy)}</button><button type="button" data-save="${addr}" aria-pressed="${saved}" title="Kaydet" aria-label="Kaydet">${svg(icons.save,true)}</button></span>
 </li>`;
}
function render(){
 chrome();
 const saved=window.getSavedServers(),marked=new Set(saved.map(s=>s.address));
 const live=new Map(data.servers.map(s=>[s.address,s]));
 const rows=view.saved?saved.map(s=>live.get(s.address)||{...s,stale:true,map:String(s.map||'').replace(/^de_/,'')}).sort((a,b)=>!!a.stale-!!b.stale||(P.ping(P.key(a))?.ms??1e4)-(P.ping(P.key(b))?.ms??1e4)):P.best(data.servers,view);
 $('.sv-where').hidden=view.saved;
 $('.sv-lead').textContent=view.saved?'Kaydettiklerin bu tarayıcıda tutulur.':!P.here()?'Yakından uzağa sıralamak için şehrini seç.':'Yakından uzağa sıralı. ~ işaretli ping uzaklığa göre tahmindir. CS2’de gördüğün pingi üstüne basıp girersen o konumun hepsi düzelir.';
 $('#serverStatus').textContent=note||(failed&&!busy?'Liste güncellenemedi. Biraz sonra yeniden dene.':'');
 const list=rows.slice(0,shown),split=view.saved?-1:list.findIndex(s=>!s.players);
 const ul=part=>part.length?`<ul class="sv-list">${part.map(s=>row(s,marked.has(s.address))).join('')}</ul>`:'';
 $('#serverResults').innerHTML=busy&&!loaded&&!view.saved?'<div class="skeleton skeleton-row"></div>'.repeat(5):!rows.length?
  `<div class="sv-empty"><p>${view.saved?'Henüz sunucu kaydetmedin.':'Bu seçimle boş yeri olan sunucu yok.'}</p>${!view.saved&&(view.map||view.place)?'<button type="button" data-reset>Bütün harita ve konumlara bak</button>':''}</div>`:
  (split<0?ul(list):ul(list.slice(0,split))+'<h2 class="sv-sub">Şu an kimse yok</h2>'+ul(list.slice(split)))+(rows.length>shown?'<button type="button" class="sv-more" data-more>Devamını göster</button>':'');
}
function sources(){
 clearTimeout(retryTimer);
 $('#serverProviders').innerHTML=data.providers.map(p=>`<div><a href="${/^https:\/\//.test(p.url)?esc(p.url):'#'}" target="_blank" rel="noopener noreferrer" data-no-translate>${esc(p.name)}</a><span>${p.status==='updated'?`<span>${p.count}</span> <span>sunucu</span>`:`<span>Erişilemiyor</span>`}</span>${p.status==='updated'?'':`<span>${esc(p.error||p.directError||'')}</span><button type="button" data-retry="${esc(p.id)}">Tekrar dene</button>`}</div>`).join('')+
  '<p>Boş yer, bağlantı garantisi vermez. Bazı sunucular Prime veya üyelik isteyebilir.</p>';
 const wait=Math.max(0,...data.providers.map(p=>p.status==='updated'?0:p.retryAfter||0))*1000-(Date.now()-loaded);
 host.querySelectorAll('[data-retry]').forEach(b=>{b.disabled=busy||wait>0});
 if(wait>0)retryTimer=setTimeout(sources,wait+50);
}
window.loadServerDirectory=async(retry='')=>{
 if(busy)return;
 if(!retry&&Date.now()-loaded<90000){render();return}
 busy=true;failed=false;note='';host.setAttribute('aria-busy','true');$('#serverRefresh').disabled=true;render();
 try{
   const r=await fetch('/api/servers'+(retry?'?retry='+encodeURIComponent(retry):''),{cache:'no-store',signal:AbortSignal.timeout(18000)});
   if(!r.ok)throw Error();
   const next=await r.json();
   if(!Array.isArray(next.servers)||!Array.isArray(next.providers))throw Error();
   data={...next,servers:next.servers.filter(s=>P.valid(s.address))};loaded=Date.now();
 }catch{failed=true;loaded=0;data={...data,servers:[]}}
 finally{busy=false;host.setAttribute('aria-busy','false');$('#serverRefresh').disabled=false;render();sources()}
};
function openMaps(show){const b=$('.tc-map');$('#serverMaps').hidden=!show;b.setAttribute('aria-expanded',String(show))}
function choose(change){Object.assign(view,change);shown=step;editing='';note='';remember();render()}
const refocus=(attr,value)=>[...host.querySelectorAll('['+attr+']')].find(b=>b.getAttribute(attr)===value)?.focus({preventScroll:true});

host.addEventListener('click',async e=>{
 const b=e.target.closest('button');if(!b)return;const d=b.dataset;
 if(b.classList.contains('tc-map'))openMaps($('#serverMaps').hidden);
 else if(d.map!==undefined){choose({map:d.map,saved:false});openMaps(false);$('.tc-map').focus({preventScroll:true})}
 else if(d.mode)choose({mode:d.mode,saved:false});
 else if(b.id==='serverSaved')choose({saved:!view.saved});
 else if(b.id==='serverRefresh')window.loadServerDirectory('all');
 else if(d.retry)window.loadServerDirectory(d.retry);
 else if(d.reset!==undefined)choose({map:'',place:''});
 else if(d.more!==undefined){const from=shown;shown+=step;render();host.querySelectorAll('.server-row')[from]?.querySelector('a').focus({preventScroll:true})}
 else if(d.edit){editing=d.edit;render();$('form.sv-ping input')?.focus()}
 else if(d.save){
   const old=window.getSavedServers(),found=data.servers.find(s=>s.address===d.save);
   const next=old.some(s=>s.address===d.save)?old.filter(s=>s.address!==d.save):found?[...old,found]:old;
   try{localStorage.setItem(accountKey(),JSON.stringify(next));render();refocus('data-save',d.save)}catch{note='Tarayıcı kaydetmeye izin vermedi.';render()}
 }else if(d.copy){
   try{await navigator.clipboard.writeText('connect '+d.copy);note='Bağlantı komutu kopyalandı.'}catch{note='connect '+d.copy}
   $('#serverStatus').textContent=note;
 }
});
host.addEventListener('submit',e=>{
 e.preventDefault();const f=e.target.closest('[data-ping]');if(!f)return;const back=editing;
 P.setPing(f.dataset.ping,f.elements.ms.valueAsNumber);editing='';render();refocus('data-edit',back);
});
host.addEventListener('change',e=>{
 if(e.target.id==='svHere'){P.setHere(e.target.value);choose({});$('#svHere').focus({preventScroll:true})}
 else if(e.target.id==='svPlace'){choose({place:e.target.value});$('#svPlace').focus({preventScroll:true})}
});
host.addEventListener('keydown',e=>{
 if(e.key!=='Escape')return;
 if(editing){const back=editing;editing='';render();refocus('data-edit',back)}
 else if(!$('#serverMaps').hidden){openMaps(false);$('.tc-map').focus()}
});
document.addEventListener('click',e=>{if(!host.hidden&&!e.target.closest?.('#serversTab .ng-mapbox'))openMaps(false)});
window.addEventListener('clone:account-changed',()=>{view.saved=false;render()});
window.addEventListener('clone:language',render);
window.addEventListener('clone:servers:saved',()=>choose({saved:true}));
window.addEventListener('clone:servers:open',e=>choose({mode:P.modes[e.detail?.mode]?e.detail.mode:view.mode,map:maps[e.detail?.map]?e.detail.map:'',place:'',saved:false}));
render();
})();
