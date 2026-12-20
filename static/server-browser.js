(() => {
  const host=document.getElementById('serversTab');
  if(!host)return;
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const searchText=v=>String(v).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/ı/g,'i');
  const valid=v=>typeof v==='string'&&/^(\d{1,3}\.){3}\d{1,3}:\d{1,5}$/.test(v)&&v.split(':')[0].split('.').every(n=>+n<=255)&&+v.split(':')[1]>0&&+v.split(':')[1]<=65535;
  const key=()=>`clone_lab_servers_${(window.activeAccountData?.username||'guest').toLowerCase().replace(/\s+/g,'_')}`;
  window.getSavedServers=()=>{try{const x=JSON.parse(localStorage.getItem(key())||'[]');return Array.isArray(x)?x.filter(s=>s&&valid(s.address)):[]}catch{return []}};
  let data={servers:[],providers:[]}, loaded=0, busy=false, page=1;
  host.innerHTML=`<div class="server-shell"><header class="server-heading"><div><div class="eyebrow">COMMUNITY / CS2</div><h1>Sunucu <span class="accent">bul.</span></h1><p>Isın, antrenman yap, oyuna katıl. Sunucunu seç ve Steam üzerinden bağlan.</p></div><button id="serverRefresh" class="secondary">Listeyi yenile</button></header><div id="serverProviders" class="server-providers"></div><div class="server-filters"><label>Sunucu ara<input id="serverSearch" type="search" placeholder="İstanbul, Mirage, IP…"></label><label>Sağlayıcı<select id="serverProvider"><option value="">Tümü</option></select></label><label>Mod<select id="directoryMode"><option value="">Tüm modlar</option></select></label><label>Konum<select id="serverCity"><option value="">Tüm şehirler</option></select></label><label>Ülke<select id="serverCountry"><option value="">Tümü</option></select></label><label>Harita<select id="serverMap"><option value="">Tüm haritalar</option></select></label><label>Sıralama<select id="directorySort"><option value="">Sağlayıcı listesi</option><option value="ping" disabled>Ping ↑</option><option value="open">Boş slot önce</option><option value="full">Doluluk oranı</option></select></label><label class="server-check"><input id="serverSaved" type="checkbox">Kaydettiklerim</label><label class="server-check"><input id="serverAvailable" type="checkbox">Boş yer var</label><label class="server-check"><input id="dmOnly" type="checkbox">Deathmatch</label><label class="server-check"><input id="liveOnly" type="checkbox">Güncel</label></div><p class="ping-note" id="pingNote">Ping ölçümü yok. Sunucu sırası sağlayıcıdan gelir.</p><p id="serverStatus" role="status" aria-live="polite"></p><div id="serverResults" class="server-results"></div><nav class="server-pages" aria-label="Sunucu sayfaları"><button id="serverPrev" class="secondary">Önceki</button><span id="serverPage"></span><button id="serverNext" class="secondary">Sonraki</button></nav><p class="server-footnote">Bağlan düğmesi Steam’i açar. Açılmazsa “Komutu kopyala” ile CS2 konsoluna yapıştır. Doluluk sağlayıcıya aittir. WarmupServer bot ve üyelik slotlarını ayrıca bildirir. Bot ve izleyici sayıları kullanıcı sayısına eklenmez veya çıkarılmaz. Boş slot erişim garantisi vermez. Bazı sunucular Prime veya sağlayıcı üyeliği isteyebilir. Kaydettiklerin bu tarayıcıda tutulur.</p></div>`;
  const el=id=>document.getElementById(id);
  const mapScene=s=>/^de_(dust2|mirage|inferno|nuke|overpass|train|vertigo|ancient|anubis|cache)$/.test(s.map)?`<img class="server-map-scene" src="/static/map-scenes/${s.map}.webp" alt="" loading="lazy">`:'';
  const providerLink=p=>{
    const name=esc(p.name);
    try{
      const url=new URL(p.url);
      if(url.protocol==='https:')return '<a href="'+esc(url.href)+'" target="_blank" rel="noopener noreferrer">'+name+' ↗</a>';
    }catch{}
    return '<b>'+name+'</b>';
  };
  const stamp=v=>v?new Date(v*1000).toLocaleString('tr-TR'):'Kayıt yok';
  const measured=s=>!s.stale&&Number.isInteger(s.players)&&s.players>=0&&s.capacity>0;
  function population(s){
    if(s.stale)return 'Güncelliği doğrulanamadı';
    const base=(s.players??'—')+' / '+(s.capacity??'—')+' '+(s.provider==='warmup'?'kullanıcı / gösterilen slot':'oyuncu');
    const detail=s.provider==='warmup' ? [
      s.bots!=null?'Bot sayacı '+s.bots:'',
      s.proSlots?'Pro '+s.proSlots:'',s.legendSlots?'Legend '+s.legendSlots:''
    ].filter(Boolean).join(' · '):'';
    const note=measured(s)&&s.players>s.capacity?'Gösterilen sınır aşıldı':'';
    return esc(base)+'<small>'+esc([detail,note].filter(Boolean).join(' · '))+'</small>';
  }
  let retryTimer;
  function providers(){
    clearTimeout(retryTimer);
    el('serverProviders').innerHTML=data.providers.map(p=>{
      const label=({updated:'Güncel',stale:'Son bilinen liste',unavailable:'Erişilemiyor'})[p.status]||'Resmî liste';
      return `<article>${providerLink(p)}
        <span>${esc(p.count)} sunucu · ${label}</span>
        <small>Son başarı · ${esc(stamp(p.updatedAt))}</small>
        <small>Son kontrol · ${esc(stamp(p.checkedAt))}</small>
        ${p.error?'<span class="directory-error">'+esc(p.error)+'</span>':''}
        ${['stale','unavailable'].includes(p.status)?'<button class="secondary" data-retry="'+esc(p.id)+'">Tekrar dene</button>':''}</article>`;
    }).join('');
    function cooldown(){
      let waiting=false;
      host.querySelectorAll('[data-retry]').forEach(b=>{
        const p=data.providers.find(p=>p.id===b.dataset.retry);
        const seconds=Math.max(0,Math.ceil((p.retryAfter||0)-(Date.now()-loaded)/1000));
        b.disabled=busy||seconds>0;
        b.textContent=seconds?'Tekrar dene · '+seconds+' sn':'Tekrar dene';
        waiting ||= seconds>0;
      });
      if(waiting)retryTimer=setTimeout(cooldown,1000);
    }
    cooldown();
  }
  // Only the local user's in-game reading is meaningful. Never use web/API latency.
  const pings=new Map();
  const limit=15*60*1000;
  function ping(s){
    const entry=pings.get(s.address);
    return !s.stale&&entry&&Date.now()-entry.time<limit?entry.ms:null;
  }
  function render(){
    const saved=window.getSavedServers(), favorites=new Set(saved.map(s=>s.address));
    const q=searchText(el('serverSearch').value.trim());
    const source=el('serverSaved').checked?[...data.servers,...saved.filter(s=>!data.servers.some(r=>r.address===s.address)).map(s=>({...s,stale:true,players:null,capacity:null}))]:data.servers;
    const rows=source.filter(s=>(!el("liveOnly").checked||!s.stale)&&(!el("dmOnly").checked||/deathmatch|\bdm\b|^dm_/i.test(s.mode))&&(!el("serverCountry").value||s.country===el("serverCountry").value)&&(!el("serverMap").value||s.map===el("serverMap").value)&&(!el('serverSaved').checked||favorites.has(s.address))&&(!el('serverProvider').value||s.provider===el('serverProvider').value)&&(!el('directoryMode').value||s.mode===el('directoryMode').value)&&(!el('serverCity').value||s.city===el('serverCity').value)&&(!el('serverAvailable').checked||!s.stale&&s.capacity>0&&s.players!==null&&s.players<s.capacity)&&(!q||searchText([s.name,s.city,s.country,s.map,s.mode,s.address].join(' ')).includes(q)));
    const order=el('directorySort').value;
    const count=rows.filter(s=>ping(s)!=null).length;
    el('directorySort').querySelector('[value="ping"]').disabled=!count;
    if(!count&&order==='ping')el('directorySort').value='';
    el('pingNote').textContent=count?'CS2’de ölçüp girdiğin pingler 15 dakika geçerli. Ölçülmeyenler sonda.':'Ping ölçümü yok. Sunucu sırası sağlayıcıdan gelir.';
    if(order==='ping')rows.sort((a,b)=>(ping(a)??Infinity)-(ping(b)??Infinity));
    else if(order){
      const rank=s=>order==='open'?Math.max(0,s.capacity-s.players):s.players/s.capacity;
      rows.sort((a,b)=>measured(a)&&measured(b)?rank(b)-rank(a):Number(measured(b))-Number(measured(a)));
    }
    const pages=Math.max(1,Math.ceil(rows.length/30));page=Math.min(page,pages);
    el('serverStatus').textContent=busy?'Sunucu listeleri yükleniyor…':`${rows.length} sunucu · ${data.providers.some(p=>p.status==='stale'||p.status==='unavailable')?'Bazı kaynaklar güncellenemedi.':'Sağlayıcı listeleri aşağıda.'}`;
    el('serverResults').innerHTML=rows.slice((page-1)*30,page*30).map(s=>`<article class="server-card">${mapScene(s)}<div class="server-card-top"><span>${esc(data.providers.find(p=>p.id===s.provider)?.name||s.provider)}</span><button class="secondary server-save" data-save="${esc(s.address)}" aria-pressed="${favorites.has(s.address)}" aria-label="${esc(s.name)} ${favorites.has(s.address)?'kaydını kaldır':'kaydet'}">${favorites.has(s.address)?'Kaydedildi':'Kaydet'}</button></div><h2>${esc(s.name||s.address)}</h2><div class="server-tags"><b>${esc(s.mode)}</b><span>${esc(PerformanceModel.displayMap(s.map)||'Harita belirtilmedi')}</span></div><p>${esc(s.city)} · ${esc(String(s.country||'').toUpperCase())}</p><div class="server-occupancy">${population(s)}</div><code>${esc(s.address)}</code>${s.stale?'':'<details class="ping-form"><summary>Ping · '+(ping(s)===null?'—':ping(s)+' ms')+'</summary><form data-ping="'+esc(s.address)+'"><label>CS2 / ms<input type="number" required name="ms" min="1" max="9999" step="1"></label><button type="submit" class="secondary">Kaydet</button></form></details>'}<div class="server-actions"><a href="steam://connect/${esc(s.address)}" class="button-cta">Bağlan</a><button class="secondary" data-copy="${esc(s.address)}">Komutu kopyala</button></div></article>`).join('')||'<div class="server-empty">Bu filtrelerle sunucu bulunamadı. Filtreleri değiştir veya sağlayıcıların resmî listelerini aç.</div>';
    el('serverPage').textContent=`${page} / ${pages}`;el('serverPrev').disabled=page<=1;el('serverNext').disabled=page>=pages;
  }
  window.loadServerDirectory=async(retry="")=>{
    if(busy)return;if(!retry&&Date.now()-loaded<90000){render();return;}
    busy=true;render();host.querySelectorAll("[data-retry]").forEach(b=>b.disabled=true);el('serverRefresh').disabled=true;el('serverProviders').setAttribute('aria-busy','true');
    try{
      const response=await fetch('/api/servers'+(retry?'?retry='+encodeURIComponent(retry):''),{cache:'no-store',signal:AbortSignal.timeout(15000)});
      if(!response.ok)throw Error();const next=await response.json();
      if(!Array.isArray(next.servers)||!Array.isArray(next.providers))throw Error();
      data={...next,servers:next.servers.filter(s=>valid(s.address))};loaded=Date.now();
      for(const [id,field,label] of [['serverProvider','provider','Tümü'],['directoryMode','mode','Tüm modlar'],['serverCity','city','Tüm şehirler'],['serverCountry','country','Tümü'],['serverMap','map','Tüm haritalar']]){
        const select=el(id),value=select.value;select.innerHTML=`<option value="">${label}</option>`+[...new Set([...data.servers,...window.getSavedServers()].map(s=>s[field]).filter(Boolean))].sort().map(v=>`<option value="${esc(v)}">${esc(field==='provider'?data.providers.find(p=>p.id===v)?.name||v:v)}</option>`).join('');select.value=[...select.options].some(o=>o.value===value)?value:'';
      }
    }catch{loaded=0;data.providers=data.providers.map(p=>({...p,status:p.count?'stale':'unavailable',error:'Listeye ulaşılamadı.'}));data.servers=data.servers.map(s=>({...s,stale:true}));busy=false;render();el('serverStatus').textContent='Liste güncellenemedi. Biraz sonra yeniden dene. Önceki sonuçlar varsa güncel olmayabilir.';return;}
    finally{busy=false;providers();el("serverProviders").setAttribute("aria-busy","false");el('serverRefresh').disabled=false;}
    render();
  };
  host.addEventListener('input',e=>{if(e.target.closest('.server-filters')){page=1;render();}});
  host.addEventListener('click',async e=>{
    const retry=e.target.closest('[data-retry]');
    if(retry){await window.loadServerDirectory(retry.dataset.retry);(host.querySelector('[data-retry="'+retry.dataset.retry+'"]')||el('serverRefresh')).focus({preventScroll:true});return;}
    const save=e.target.closest('[data-save]'),copy=e.target.closest('[data-copy]');
    if(save){const old=window.getSavedServers(),addr=save.dataset.save;const row=data.servers.find(s=>s.address===addr);const next=old.some(s=>s.address===addr)?old.filter(s=>s.address!==addr):row?[...old,row]:old;try{localStorage.setItem(key(),JSON.stringify(next));render();}catch{el('serverStatus').textContent='Tarayıcı kaydetmeye izin vermedi.';}}
    if(copy){try{await navigator.clipboard.writeText(`connect ${copy.dataset.copy}`);el('serverStatus').textContent='Bağlantı komutu kopyalandı.';}catch{el('serverStatus').textContent=`Kopyalanamadı. CS2 konsoluna yaz: connect ${copy.dataset.copy}`;}}
  });
  host.addEventListener('submit',e=>{
    const f=e.target;if(!f.matches('[data-ping]'))return;
    e.preventDefault();
    const ms=f.elements.ms.valueAsNumber;
    if(!Number.isInteger(ms)||ms<1||ms>9999)return;
    pings.set(f.dataset.ping,{ms,time:Date.now()});render();
    const summary=[...host.querySelectorAll('[data-ping]')].find(x=>x.dataset.ping===f.dataset.ping);
    summary?.previousElementSibling.focus({preventScroll:true});
    setTimeout(()=>{if(!host.hidden&&!host.querySelector('.ping-form[open]'))render()},limit+100);
  });
  window.addEventListener('clone:account-changed',()=>pings.clear());
  window.addEventListener('clone:servers:dm',()=>{
    for(const el of host.querySelectorAll('.server-filters input,.server-filters select')){
      if(el.type==='checkbox')el.checked=['dmOnly','liveOnly','serverAvailable'].includes(el.id);
      else el.value='';
    }
    page=1;render();
  });
  el('serverRefresh').onclick=()=>{loaded=0;window.loadServerDirectory();};
  el('serverPrev').onclick=()=>{page--;render();};el('serverNext').onclick=()=>{page++;render();};
  window.addEventListener('clone:servers:saved',()=>{el('serverSaved').checked=true;page=1;render();});
})();
