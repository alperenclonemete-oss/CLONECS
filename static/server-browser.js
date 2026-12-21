(() => {
  const host=document.getElementById('serversTab');
  if(!host)return;
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const searchText=v=>String(v).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/ı/g,'i');
  const valid=v=>typeof v==='string'&&/^(\d{1,3}\.){3}\d{1,3}:\d{1,5}$/.test(v)&&v.split(':')[0].split('.').every(n=>+n<=255)&&+v.split(':')[1]>0&&+v.split(':')[1]<=65535;
  const key=()=>`clone_lab_servers_${(window.activeAccountData?.username||'guest').toLowerCase().replace(/\s+/g,'_')}`;
  window.getSavedServers=()=>{try{const x=JSON.parse(localStorage.getItem(key())||'[]');return Array.isArray(x)?x.filter(s=>s&&valid(s.address)):[]}catch{return []}};
  const icons={
    refresh:'M20 11a8 8 0 1 0-2 6M20 4v7h-7',search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6',
    star:'M12 2l3 6.4 7 .9-5 5 1.2 7L12 18l-6.2 3.3 1.2-7-5-5 7-.9z',
    pin:'M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0M15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
    filter:'M3 7h5m4 0h9M3 17h10m4 0h4M8 5h4v4H8zM13 15h4v4h-4z',
    copy:'M9 9h11v12H9zM14 5V3H3v12h2',arrow:'M5 12h14m-6-6 6 6-6 6',
    ping:'M4 19v-2m5 2v-6m5 6V9m5 10V5',check:'M4 13l5 5L20 6',
    warmup:'M14 2C7 6 12 10 6 12L5 8C0 18 9 24 15 21c6-2 7-10 2-14l-1 5c-3-3-3-6-2-10Z',
    pracc:'M3 18V6h12l5 6-5 6H9m0-6h5',cybershoke:'M13 2 3 14h8l-1 8 11-13h-9Z',
    xplay:'M4 4l16 16M4 20 20 4',info:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 16v-4m0-4v.1'
  };
  const icon=k=>`<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" aria-hidden="true"><path d="${icons[k]||icons.info}"/></svg>`;
  const el=id=>document.getElementById(id);
  let data={servers:[],providers:[]},loaded=0,busy=false,page=1,error=false,expiry,retryTimer;
  const select=(id,name,label)=>`<label>${name}<select id="${id}"><option value="">${label}</option></select></label>`;
  const chip=(id,name,i)=>`<label class="sd-chip"><input id="${id}" type="checkbox">${i?icon(i):''}<span>${name}</span></label>`;
  host.innerHTML=`<div class="sd-shell">
    <header class="sd-heading"><div><h1>Sunucular</h1><div id="sdTime"></div></div>
    <button id="serverRefresh">${icon('refresh')}<span>Listeyi yenile</span></button></header>
    <div id="serverProviders"></div>
    <div class="sd-filters">
      <div class="sd-fields">
        <label class="sd-query">Sunucu ara<div>${icon('search')}<input id="serverSearch" type="search" placeholder="İstanbul, Mirage, IP…"></div></label>
        ${select('directoryMode','Mod','Tüm modlar')+select('serverMap','Harita','Tüm haritalar')+select('serverCity','Konum','Tüm şehirler')}
        <button id="sdMore" aria-expanded="false" aria-controls="sdExtra">${icon('filter')}<span>Filtreler</span><b></b></button>
      </div>
      <div id="sdExtra" hidden>
        ${select('serverProvider','Sağlayıcı','Tümü')+select('serverCountry','Ülke','Tümü')}
        <label>Boş yer<select id="sdSlots"><option value="">Tümü</option><option value="2">2+</option><option value="3">3+</option><option value="5">5+</option><option value="10">10+</option></select></label>
        <label>CS2 ping<select id="sdMax"><option value="">Tümü</option>${[30,50,80,100,150].map(n=>`<option value="${n}">≤ ${n} ms</option>`).join('')}</select></label>
      </div>
      <div class="sd-quick">${chip('dmOnly','Deathmatch')+chip('sdRetake','Retake')+chip('serverAvailable','Boş yer var')+chip('sdActive','Oyuncu var')+chip('liveOnly','Güncel')+chip('serverSaved','Kaydettiklerim','star')}
      <button id="sdReset">Sıfırla</button></div>
    </div>
    <div class="sd-bar"><div id="serverStatus" role="status" aria-live="polite"></div>
      <select aria-label="Sıralama" id="directorySort"><option value="">Boş yeri olan aktifler önce</option><option value="open">Boş slot önce</option><option value="full">Doluluk oranı</option><option value="ping" disabled>Ping ↑</option><option value="source">Sağlayıcı listesi</option></select>
    </div>
    <div id="serverResults"></div>
    <nav class="sd-pages" aria-label="Sunucu sayfaları"><button id="serverPrev">Önceki</button><span id="serverPage"></span><button id="serverNext">Sonraki</button></nav>
    <p class="sd-note">Boş yer, bağlantı garantisi vermez. Bazı sunucular Prime veya üyelik isteyebilir. Kaydettiklerin bu tarayıcıda tutulur.</p>
    </div>`;
  const provider=id=>data.providers.find(p=>p.id===id)||{};
  const formatTime=t=>t?new Date(t*1000).toLocaleString([], {day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',second:'2-digit'}):'—';
  const mapName=m=>m?PerformanceModel.displayMap(m):'';
  const city=c=>/^[a-z]+-[a-z]+$/.test(c)?c.toUpperCase():c;
  const dm=s=>s.provider==='warmup'||/deathmatch|dm\b|^dm_/i.test(s.mode);
  const retake=s=>/retake/i.test(s.mode);
  const mode=s=>({
    'dm · single_all_weapons':'DM · All weapons','dm · multi_pmr':'DM · Multi PMR','dm · only_pistols':'Pistol DM',
    'DM':'Deathmatch','retake':'Retake','AIMDM':'Aim DM','MULTICFGDM':'MultiCFG DM','HSDM':'HS DM','AWPDM':'AWP DM','PISTOLDM':'Pistol DM','PISTOLRETAKE':'Pistol Retake'
  })[s.mode]||s.mode||'';
  function providers(){
    clearTimeout(retryTimer);
    const last=Math.max(0,...data.providers.map(p=>p.checkedAt||0));
    el('sdTime').innerHTML=`<span>Son kontrol</span> · ${formatTime(last)}`;
    el('serverProviders').innerHTML=data.providers.map(p=>{
      const off=p.status!=='updated',steam=p.source==='steam';
      const status=steam&&!off?'Steam':({updated:'Güncel',stale:'Son bilinen liste',unavailable:'Erişilemiyor'})[p.status]||'Resmî liste';
      return `<article class="sd-provider">
        <button data-source="${esc(p.id)}" aria-pressed="false" ${!p.count?'disabled':''}>
          <i>${icon(p.id)}</i><span><strong>${esc(p.name)}</strong><small><em class="${off?'sd-off':''}"></em><span>${status}</span> ${off&&p.error?.includes('403')?'· 403':''}</small></span><b>${p.count||'—'}</b>
        </button>
        ${off?`<button data-retry="${esc(p.id)}">Tekrar dene</button>`:''}</article>`;
    }).join('')+`<details class="sd-sources"><summary>${icon('info')}<span>Veri kaynakları ve ping</span></summary>
      <p id="pingNote">Tarayıcı oyun pingini ölçemez. Karttaki Ping alanına CS2’de gördüğün değeri gir. Değer 15 dakika boyunca sıralama ve filtrelemede kullanılır.</p>
      <p>Steam listesinde yalnızca sağlayıcının kayıtlı adresiyle eşleşen sunucular gösterilir. Konum son sağlayıcı kaydından gelir.</p>
      ${data.providers.map(p=>`<div><a href="${/^https:\/\//.test(p.url)?esc(p.url):'#'}" target="_blank" rel="noopener noreferrer">${esc(p.name)} ↗</a><span>Son başarı</span> ${p.updatedAt?new Date(p.updatedAt*1000).toLocaleString():'—'} <span>${esc(p.error||p.directError||'')}</span>${p.steamStatus&&p.steamStatus!=='matched'?' Steam · '+esc(p.steamStatus):''}</div>`).join('')}
      </details>`;
    function cooldown(){
      let waiting=false;
      host.querySelectorAll('[data-retry]').forEach(b=>{
        const remaining=Math.max(0,Math.ceil((provider(b.dataset.retry).retryAfter||0)-(Date.now()-loaded)/1000));
        b.disabled=busy||remaining>0;
        b.textContent=remaining?'Tekrar dene · '+remaining+' sn':'Tekrar dene';
        waiting ||= remaining>0;
      });
      if(waiting)retryTimer=setTimeout(cooldown,1000);
    }
    cooldown();
  }
  const pings=new Map(),limit=900000;
  const ping=s=>!s.stale?pings.get(s.address)?.ms??null:null;
  const measured=s=>!s.stale&&Number.isInteger(s.players)&&s.players>=0&&s.capacity>0;
  const free=s=>measured(s)?Math.max(0,s.capacity-s.players):null;
  const active=s=>measured(s)&&s.players>0;
  function expire(){
    clearTimeout(expiry);
    for(const [addr,item] of pings)if(item.until<=Date.now())pings.delete(addr);
    if(pings.size)expiry=setTimeout(()=>{expire();render()},Math.max(1,Math.min(...[...pings.values()].map(x=>x.until))-Date.now()+1));
  }
  const sid=s=>s.address;
  function all(){
    const addresses=new Set(data.servers.map(sid));
    return data.servers.concat(window.getSavedServers().filter(s=>!addresses.has(s.address)).map(s=>({...s,stale:true,map:''})));
  }
  function options(){
    const list=all();
    for(const [id,value,label,display] of [['serverProvider',s=>s.provider,'Tümü',v=>provider(v).name||v],
      ['directoryMode',mode,'Tüm modlar'],['serverCity',s=>s.city,'Tüm şehirler',city],
      ['serverCountry',s=>s.country?.toUpperCase(),'Tümü'],['serverMap',s=>s.map,'Tüm haritalar',mapName]]){
      const box=el(id),old=box.value;
      const values=[...new Set(list.map(value).filter(Boolean))].sort((a,b)=>a.localeCompare(b));
      box.replaceChildren(new Option(label,''),...values.map(v=>new Option(display?display(v):v,v)));
      if(values.includes(old))box.value=old;
    }
  }
  function card(s,saved){
    const p=provider(s.provider),addr=esc(s.address),ms=ping(s),left=free(s),known=left!==null;
    const title=mapName(s.map)||'Harita belirtilmedi';
    const scene=String(s.map||'').toLowerCase().replace(/^de_/,'');
    const photo=/^(dust2|mirage|inferno|nuke|overpass|train|vertigo|ancient|anubis|cache)$/.test(scene);
    const percent=known?Math.min(100,100*s.players/s.capacity):0;
    const extra=s.stale?[]:[s.proSlots?'Pro '+s.proSlots:'',s.legendSlots?'Legend '+s.legendSlots:''].filter(Boolean);
    const slotLabel=s.stale?'Güncelliği doğrulanamadı':!known?'Kapasite bilinmiyor':!left?'Dolu':'Boş yer';
    const n=s.name?.match(/#\d+/)?.[0]||'';
    return `<article class="server-card" aria-label="${esc(s.name||s.address)}">
      <div class="sd-scene">${photo?`<img src="/static/map-scenes/de_${scene}.webp" loading="lazy" alt="">`:''}
        <div><span class="sd-badge" data-no-translate>${esc(mode(s)||p.name)} ${n}</span>
        <button class="server-save" data-save="${addr}" aria-pressed="${saved}" aria-label="${esc(s.name||s.address)} ${saved?'kaydını kaldır':'kaydet'}">${icon('star')}</button></div>
        <h2>${esc(title)}</h2>
      </div>
      <div class="sd-body">
        <div class="sd-meta"><strong>${esc(p.name||s.provider)}</strong><span>${icon('pin')}${esc([city(s.city),s.country?.toUpperCase()].filter(Boolean).join(' · ')||'—')}</span></div>
        <div class="server-occupancy">
          <div><b>${s.stale?'—':s.players??'—'} / ${s.stale?'—':s.capacity??'—'}</b><span>${slotLabel}</span>${left?`<strong>${left}</strong>`:''}</div>
          <div class="sd-track ${known?'':'sd-unknown'}"><i style="width:${percent}%"></i></div>
          <small>${!s.stale&&s.bots!=null?'<span>Bot sayacı</span> '+esc(s.bots)+(extra.length?' · ':''):''}${esc(extra.join(' · '))}</small>
        </div>
        <div class="sd-addr"><code dir="ltr">${addr}</code>
        ${s.stale?'':`<button data-toggle-ping="${addr}" aria-expanded="false" aria-controls="ping-${addr}" class="${ms===null?'':'sd-recorded'}">${icon('ping')} ${ms===null?'Ping +':ms+' ms'}</button>`}</div>
        <form data-ping="${addr}" hidden id="ping-${addr}"><label>CS2 / ms<input type="number" inputmode="numeric" name="ms" value="${ms??''}" min="1" max="9999" required></label><button>Kaydet</button>
          <small>CS2’de gördüğün ping değerini gir. 15 dakika geçerli.</small></form>
        <div class="sd-actions"><a href="steam://connect/${addr}"><span>Bağlan</span>${icon('arrow')}</a>
        <button data-copy="${addr}" title="Komutu kopyala" aria-label="Komutu kopyala">${icon('copy')}</button></div>
      </div>
    </article>`;
  }
  function render(){
    expire();
    const val=id=>el(id).value,on=id=>el(id).checked;
    const q=searchText(val('serverSearch').trim()).split(/\s+/);
    const saved=new Set(window.getSavedServers().map(sid));
    const source=on('serverSaved')?all().filter(s=>saved.has(s.address)):data.servers;
    const canSort=data.servers.some(s=>ping(s)!==null);
    el('directorySort').querySelector('[value="ping"]').disabled=!canSort;
    if(!canSort&&val('directorySort')==='ping')el('directorySort').value='';
    const flags=['serverProvider','serverCountry','sdSlots','sdMax'].filter(val).length;
    el('sdMore').querySelector('b').textContent=flags||'';
    host.querySelectorAll('[data-source]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.source===val('serverProvider'))));
    el('sdReset').hidden=!host.querySelector('.sd-chip input:checked')&&!flags&&!q[0]&&!val('directoryMode')&&!val('serverCity')&&!val('serverMap')&&!val('directorySort');
    const matches=(id,value)=>!val(id)||val(id)===value;
    const rows=source.filter(s=>matches('serverProvider',s.provider)&&matches('serverCity',s.city)&&matches('serverCountry',s.country?.toUpperCase())
      &&matches('serverMap',s.map)&&matches('directoryMode',mode(s))
      &&(!on('dmOnly')||dm(s))&&(!on('sdRetake')||retake(s))&&(!on('liveOnly')||!s.stale)
      &&(!on('sdActive')||(!s.stale&&s.players>0))&&(!on('serverAvailable')||free(s)>0)
      &&(!val('sdSlots')||free(s)>=Number(val('sdSlots')))&&(!val('sdMax')||(ping(s)??Infinity)<=Number(val('sdMax')))
      &&(!q[0]||q.every(word=>searchText([s.name,s.provider,s.city,s.country,s.map,mapName(s.map),mode(s),s.address].join(' ')).includes(word))));
    const order=val('directorySort');
    const score=s=>free(s)>0?(active(s)?4:2):s.stale?0:!measured(s)&&s.players>0?3:1;
    if(order==='ping')rows.sort((a,b)=>(ping(a)??Infinity)-(ping(b)??Infinity));
    else if(order==='open'||order==='full'){
      const rank=s=>!measured(s)?-1:order==='open'?free(s):s.players/s.capacity;
      rows.sort((a,b)=>rank(b)-rank(a));
    }else if(!order)rows.sort((a,b)=>score(b)-score(a)||b.players-a.players);
    const size=18,pages=Math.max(1,Math.ceil(rows.length/size));
    page=Math.min(page,pages);
    el('serverStatus').innerHTML=error?'Liste güncellenemedi. Biraz sonra yeniden dene.':`<b>${rows.length}</b> <span>sunucu</span>`;
    el('serverResults').innerHTML=busy&&!loaded&&!rows.length?'<div class="sd-skeleton"></div>'.repeat(6):
      rows.slice((page-1)*size,page*size).map(s=>card(s,saved.has(s.address))).join('')||
      `<div class="sd-empty"><span>${val('sdMax')&&!canSort?'CS2’de gördüğün ping değerini gir. 15 dakika geçerli.':'Bu filtrelerle sunucu bulunamadı.'}</span><button data-reset>Sıfırla</button></div>`;
    el('serverPage').textContent=page+' / '+pages;
    el('serverPrev').disabled=page<=1;el('serverNext').disabled=page>=pages;
    el('serverPage').parentElement.hidden=pages===1;
  }
  function reset(){
    for(const field of host.querySelectorAll('.sd-filters input,.sd-filters select,#directorySort')){
      if(field.type==='checkbox')field.checked=false;else field.value='';
    }
    page=1;
  }
  window.loadServerDirectory=async(retry='')=>{
    if(busy)return;
    if(!retry&&Date.now()-loaded<90000){render();return}
    busy=true;error=false;host.setAttribute('aria-busy','true');
    el('serverRefresh').disabled=true;host.querySelectorAll('[data-retry]').forEach(b=>b.disabled=true);
    if(!data.servers.length)render();
    try{
      const response=await fetch('/api/servers'+(retry?'?retry='+encodeURIComponent(retry):''),{cache:'no-store',signal:AbortSignal.timeout(18000)});
      if(!response.ok)throw Error();
      const next=await response.json();
      if(!Array.isArray(next.servers)||!Array.isArray(next.providers))throw Error();
      data={...next,servers:next.servers.filter(s=>valid(s.address))};loaded=Date.now();
    }catch{
      error=true;loaded=0;
      data.providers=data.providers.map(p=>({...p,status:p.count?'stale':'unavailable',error:'Listeye ulaşılamadı.'}));
      data.servers=data.servers.map(s=>({...s,stale:true,map:''}));
    }finally{
      busy=false;host.setAttribute('aria-busy','false');el('serverRefresh').disabled=false;
      options();providers();render();
    }
  };
  host.addEventListener('input',e=>{
    if(!e.target.closest('.sd-filters,#directorySort'))return;
    const id=e.target.id;
    if(id==='directoryMode'||id==='dmOnly'||id==='sdRetake'){
      if(id!=='dmOnly')el('dmOnly').checked=false;
      if(id!=='sdRetake')el('sdRetake').checked=false;
      if(id!=='directoryMode')el('directoryMode').value='';
    }
    page=1;render();
  });
  const restore=(attr,value)=>[...host.querySelectorAll('['+attr+']')].find(b=>b.getAttribute(attr)===value)?.focus({preventScroll:true});
  host.addEventListener('click',async e=>{
    const b=e.target.closest('button');
    if(!b)return;
    const {source,retry,save,copy,togglePing}=b.dataset;
    if(b.id==='sdMore'){
      el('sdExtra').hidden=!el('sdExtra').hidden;
      b.setAttribute('aria-expanded',String(!el('sdExtra').hidden));return;
    }
    if(b.id==='serverRefresh'){await window.loadServerDirectory('all');return}
    if(retry){await window.loadServerDirectory(retry);restore('data-source',retry);return}
    if(source){const box=el('serverProvider');box.value=box.value===source?'':source;page=1;render()}
    if(b.id==='sdReset'||b.hasAttribute('data-reset')){reset();render()}
    if(['serverPrev','serverNext'].includes(b.id)){
      page+=b.id==='serverPrev'?-1:1;render();el('directorySort').focus({preventScroll:true});el('serverStatus').parentElement.scrollIntoView({block:'start'});
    }
    if(save){
      const old=window.getSavedServers(),row=data.servers.find(s=>s.address===save);
      const next=old.some(s=>s.address===save)?old.filter(s=>s.address!==save):row?[...old,row]:old;
      try{localStorage.setItem(key(),JSON.stringify(next));render();restore('data-save',save)}
      catch{el('serverStatus').textContent='Tarayıcı kaydetmeye izin vermedi.'}
    }
    if(copy){
      try{await navigator.clipboard.writeText('connect '+copy);el('serverStatus').textContent='Bağlantı komutu kopyalandı.';
        b.innerHTML=icon('check');setTimeout(()=>b.innerHTML=icon('copy'),1800)}
      catch{el('serverStatus').textContent='Kopyalanamadı. CS2 konsoluna yaz: connect '+copy}
    }
    if(togglePing){
      const f=el('ping-'+togglePing);f.hidden=!f.hidden;b.setAttribute('aria-expanded',String(!f.hidden));
      if(!f.hidden)f.elements.ms.focus();
    }
  });
  host.addEventListener('submit',e=>{
    const f=e.target;if(!f.matches('[data-ping]'))return;
    e.preventDefault();
    const ms=f.elements.ms.valueAsNumber;
    if(!Number.isInteger(ms)||ms<1||ms>9999)return;
    pings.set(f.dataset.ping,{ms,until:Date.now()+limit});render();restore('data-toggle-ping',f.dataset.ping);
  });
  window.addEventListener('clone:account-changed',()=>{reset();pings.clear();options();render()});
  window.addEventListener('clone:servers:dm',()=>{
    reset();for(const id of ['dmOnly','liveOnly','serverAvailable'])el(id).checked=true;render();
  });
  window.addEventListener('clone:servers:saved',()=>{reset();el('serverSaved').checked=true;render()});
})();
