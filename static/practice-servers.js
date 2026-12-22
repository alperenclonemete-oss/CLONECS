(() => {
  const el=id=>document.getElementById(id);
  const esc=v=>String(v??'').replace(/[&<>"']/g,k=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[k]));
  let cache,expires=0,pending;
  function directory(refresh){
    if(pending)return pending;
    if(!refresh&&cache&&Date.now()<expires)return Promise.resolve(cache);
    pending=fetch('/api/servers',{cache:'no-store',signal:AbortSignal.timeout(16000)})
      .then(r=>{if(!r.ok)throw Error();return r.json()})
      .then(data=>{
        if(!Array.isArray(data.servers))throw Error();
        expires=Date.now()+90000;
        return cache=data;
      }).finally(()=>{pending=null});
    return pending;
  }
  const valid=a=>/^\d{1,3}(?:\.\d{1,3}){3}:\d{1,5}$/.test(a)&&a.split(':')[0].split('.').every(n=>+n<256)&&+a.split(':')[1]>0&&+a.split(':')[1]<65536;
  const modeMatches=(s,m)=>{
    if(m==='Xplay')return s.provider==='xplay';
    if(m==='Retake')return /retake/i.test(s.mode);
    if(m==='Aim')return /aim/i.test(s.mode);
    return s.provider==='warmup'||/deathmatch|dm\b|^dm_/i.test(s.mode);
  };
  const open=s=>Number.isInteger(s.players)&&s.players>=0&&s.players<s.capacity;
  const link=a=>'<a class="button-cta" href="steam://connect/'+esc(a)+'">Steam’de aç</a><button type="button" class="secondary" data-connect-copy="'+esc(a)+'">Komutu kopyala</button>';
  const cityLabel=c=>/^[a-z]+-[a-z]+$/.test(c)?c.toUpperCase() :c;
  const timers=new WeakMap();
  const eu=s=>s.city?.startsWith('eu-')||['DE','GB','NL','FR','SE','FI','PL','TR','ES'].includes(s.country?.toUpperCase());
  const knownScenes=new Set(['ancient','anubis','cache','dust2','inferno','mirage','nuke','overpass','train','vertigo']);
  function row(s){
    const slug=String(s.map||'').toLowerCase().replace(/^de_/,'');
    const scene=knownScenes.has(slug)?'<img src="/static/map-scenes/de_'+slug+'.webp" loading="lazy" alt="">':'<svg viewBox="0 0 24 24" width="34" height="34" fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/><path d="M12 1v5m0 12v5M1 12h5m12 0h5"/></svg>';
    const fill=s.capacity>0&&Number.isFinite(s.players)?'<meter min="0" max="'+Number(s.capacity)+'" value="'+s.players+'"></meter>':'';
    return '<article><div><span class="vt-server-art" aria-hidden="true">'+scene+fill+'</span><strong data-no-translate>'+esc(cityLabel(s.city)||s.country||'—')+' · '+esc(s.mode.replace(/^dm\b/i,'DM').replace('single_all_weapons','All Weapons').replace('multi_pmr','Multi PMR').replace(/_/g,' '))+'</strong><small data-no-translate>'+esc(s.provider)+' / '+esc(s.map?.replace(/^de_/,'').replace(/^./,c=>c.toUpperCase())||'—')+' · '+(s.players??'—')+' / '+(s.capacity??'—')+'</small><code>'+esc(s.address)+'</code></div><div>'+link(s.address)+'</div></article>';
  }
  async function picks(box,mode,map,city,refresh=false){
    clearTimeout(timers.get(box));
    const run=box.dataset.run=String(Number(box.dataset.run||0)+1);
    box.innerHTML='<div class="skeleton skeleton-row" role="status" aria-label="Sunucu listeleri yükleniyor…"></div>';
    try {
      const data=await directory(refresh);
      if(!box.isConnected||box.dataset.run!==run)return;
      const pool=data.servers.filter(s=>!s.stale&&valid(s.address)&&modeMatches(s,mode)&&open(s));
      if(city){
        const last=city.value;
        city.options.length=1;
        for(const name of [...new Set(pool.map(r=>r.city).filter(Boolean))].sort())city.add(new Option(cityLabel(name),name));
        if([...city.options].some(o=>o.value===last))city.value=last;
      }
      const choices=pool.filter(s=>!city?.value||city.value===s.city);
      const same=map?choices.filter(s=>String(s.map).toLowerCase().replace(/^de_/,'')===map):[];
      const mine=data.cloneWarmup;
      const dedicated=map&&valid(mine?.address)?'<div class="own-server"><b>Vantap GG / Warmup</b> '+('<code>'+esc(mine.address)+'</code><small>Güncelliği doğrulanamadı</small>'+link(mine.address))+'</div>':'';
      const matches=same.length?same:choices;
      const favorEU=!city?.value&&Intl.DateTimeFormat().resolvedOptions().timeZone?.startsWith('Europe/');
      const options=matches.sort((a,b)=>(favorEU?Number(eu(b))-Number(eu(a)):0)||b.players-a.players);
      const message=mode==='Xplay'&&!options.length?'<a href="https://xplay.gg/servers" target="_blank" rel="noopener noreferrer">XPLAY.GG · Resmî liste ↗</a>':'';
      const visible=map&&options.length>1
        ? row(options[0])+'<details><summary>Sunucular <span data-no-translate>+ '+Math.min(2,options.length-1)+'</span></summary>'+options.slice(1,3).map(row).join('')+'</details>'
        : options.slice(0,3).map(row).join('');
      box.innerHTML=dedicated+(map&&options.length?'<p>DM · '+(same.length?'Seçilen harita':'Bu haritada boş DM bulunamadı. Diğer haritalar')+'</p>':'')+
        (options.length?visible:'<p>Güncel ve boş yeri olan sunucu bulunamadı.</p>'+message)+
        '<small>Bağlanmak için Steam’in kurulu olması gerekir.</small>';
      timers.set(box,setTimeout(()=>{
        if(box.isConnected&&box.dataset.run===run)box.innerHTML='<button class="secondary" data-reload-picks>Listeyi yenile</button>';
      },Math.max(0,expires-Date.now())));
    }catch{if(box.dataset.run===run)box.innerHTML='<p>Listeye ulaşılamadı.</p><button class="secondary" data-reload-picks>Tekrar dene</button>'}
  }
  window.practiceServers=(box,map,refresh)=>{box.dataset.map=map;return picks(box,'Deathmatch',map,null,refresh)};
  const guest=el('guestServers');
  const load=refresh=>picks(guest,el('serverMode').value,null,el('guestCity'),refresh);
  el('serverMode').onchange=()=>{el('guestCity').value='';load(false)};
  el('guestCity').onchange=()=>load(false);
  el('guestRefresh').onclick=()=>load(true);
  if('IntersectionObserver' in window){
    const obs=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting)){load(false);obs.disconnect()}},{rootMargin:'220px'});
    obs.observe(guest);
  } else load(false);
  document.addEventListener('click',async e=>{
    const btn=e.target.closest('[data-connect-copy],[data-reload-picks]');
    if(!btn)return;
    if(btn.hasAttribute('data-reload-picks')){
      if(guest.contains(btn))load(true);else window.practiceServers(btn.parentElement,btn.parentElement.dataset.map,true);
    }else if(valid(btn.dataset.connectCopy)){
      try{await navigator.clipboard.writeText('connect '+btn.dataset.connectCopy);btn.textContent='Kopyalandı'}
      catch{btn.textContent='connect '+btn.dataset.connectCopy}
    }
  });
})();
