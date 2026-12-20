// Steam matchmaking tracking. No Steam password or API key is requested here.
(() => {
  const host=document.getElementById('steamTab');
  const settings=document.getElementById('trackingSettings');
  const section=document.createElement('section');section.className='settings-section match-tracking';
  section.innerHTML=`<h2>Steam maç takibi</h2><p>Başlangıç maçını ve Steam maç geçmişi erişimini bir kez bağla. Yeni maçlar arka planda işlenir. Eski maçların tamamı geriye dönük getirilemez.</p><p><a href="https://help.steampowered.com/en/wizard/HelpWithGameIssue/?appid=730&issueid=128" target="_blank" rel="noopener noreferrer">Steam’den maç erişim kodlarını al ↗</a></p><form id="matchTrackingForm"><label>Maç geçmişi erişim kodu<input name="auth_code" type="password" autocomplete="off" placeholder="XXXX-XXXXX-XXXX" maxlength="32" required></label><label>Başlangıç maç paylaşım kodu<input name="share_code" autocomplete="off" placeholder="CSGO-xxxxx-xxxxx-xxxxx-xxxxx-xxxxx" maxlength="64" required></label><button type="submit" class="button-cta">Otomatik takibi bağla</button></form><div class="tracking-actions"><button type="button" id="trackingRefresh">Durumu yenile</button><button type="button" id="trackingDisconnect" hidden>Takibi durdur</button></div><p id="trackingStatus" role="status" aria-live="polite"></p>`;
  settings.append(section);
  const results=document.createElement('section');
  results.className='match-tracking tracking-results';
  results.hidden=true;
  results.innerHTML='<h2>Analiz edilen maçlar</h2><p id="trackingResultStatus" role="status"></p><div id="trackingSummary"></div><div id="trackingMatches"></div>';
  host.append(results);
  const stateNames={pending:'İşleyicinin ilk kontrolü bekleniyor',active:'Maç geçmişi takibi açık',error:'Bağlantı kontrolü gerekiyor',queued:'Analiz sırası bekleniyor',processing:'Demo işleniyor',retry:'Tekrar denenecek',failed:'Analiz tamamlanamadı'};
  let generation=0;
  let snapshot='';
  function render(data){
    const current=JSON.stringify([data.matches,data.summary,data.tracking?.status,data.tracking?.error,data.configured]);
    if(snapshot===current)return;
    snapshot=current;
    window.dispatchEvent(new CustomEvent('clone:steam-analysis',{detail:data}));
    document.getElementById('trackingResultStatus').textContent=data.matches?.length?'':data.tracking?'İlk maç analizi bekleniyor.':'Henüz analiz edilen maç yok.';
    document.getElementById('trackingStatus').textContent=!data.configured?'Otomatik takip sunucusu henüz etkinleştirilmedi.':data.tracking?(stateNames[data.tracking.status]||'Bekleniyor')+(data.tracking.error?' · '+data.tracking.error:''):'Steam hesabın bağlı. Maç analizi için yukarıdaki kodları ekle.';
    document.querySelector('#matchTrackingForm button').disabled=!data.configured;
    document.getElementById('trackingDisconnect').hidden=!data.tracking;
    const summary=data.summary;
    document.getElementById('trackingSummary').innerHTML=summary?.count?`<article class="steam-history-note"><div class="eyebrow">ANALİZ ÖZETİ</div><h3>${summary.count} maç birlikte</h3><p>Son analiz edilen en fazla 10 maç. Steam'deki tüm geçmişin değildir; farklı maç türleri birlikte yer alabilir.</p><div class="steam-metrics">${steamMetric('K/D',summary.kd)}${steamMetric('HS',summary.hs_percent,'%')}${steamMetric('ADR',summary.adr)}${steamMetric('Round',summary.rounds)}</div><p>HS toplam headshot / kill, ADR toplam hasar / round üzerinden hesaplanır.</p></article>`:'';
    document.getElementById('trackingMatches').innerHTML=(data.matches||[]).map(item=>{
      const r=item.result;if(!r)return `<article class="steam-history-note"><b>${esc(stateNames[item.status]||item.status)}</b><p>${esc(item.error||'Yeni maçın sonucu işlem tamamlanınca burada görünecek.')}</p></article>`;
      return `<details class="steam-history-note" name="steam-record"><summary>${esc(PerformanceModel.displayMap(r.map)||'Harita bilinmiyor')} · ${PerformanceModel.timestamp(r.finished_at)?esc(new Date(PerformanceModel.timestamp(r.finished_at)).toLocaleDateString()):'Tarih yok'} · ADR ${esc(r.adr??'—')}</summary><div class="steam-metrics">${steamMetric('K / D / A',[r.kills,r.deaths,r.assists].map(v=>v??'—').join(' / '))}${steamMetric('K/D',r.kd)}${steamMetric('HS',r.hs_percent,'%')}${steamMetric('ADR',r.adr)}${steamMetric('Round',r.rounds)}</div><p>${esc(r.note)}</p><small>${esc(r.source)}</small>${reviewPlan(r.mistakes)}${review(r.mistakes)}</details>`;
    }).join('');
  }
  function reviewPlan(m){
    if(m?.status!=='available')return '';
    const notes=[];
    if(Number.isInteger(m.eligible_deaths)&&m.eligible_deaths>0&&Number.isInteger(m.traded_deaths)&&m.eligible_deaths>m.traded_deaths)
      notes.push('<b>'+esc(m.eligible_deaths-m.traded_deaths)+' / '+esc(m.eligible_deaths)+'</b> ölümde 5 saniye içinde takas yok. İlk iki pozisyonda takım arkadaşının görüş hattını ve mesafeni kontrol et.');
    if(m.team_blind_seconds>0)notes.push('Takım arkadaşını kör ettiğin flash’larda patlama öncesi çağrını ve dönüş süresini kontrol et.');
    if(m.flashes_without_enemy_blind>0)notes.push('Rakibi kör etmeyen flash’lardan sonra takımın alan kazanıp kazanmadığına bak.');
    return notes.length?'<ul class="demo-notes">'+notes.map(n=>'<li>'+n+'</li>').join('')+'</ul>':'';
  }
  function review(m){
    if(m?.status!=='available')return '<section class="mistake-review"><h4>Hata takibi</h4><p>Bu kayıtta olay analizi yok. Yeni işleyiciyle analiz edilen demolarda görünür.</p></section>';
    return `<section class="mistake-review"><h4>Hata takibi · incelenecek noktalar</h4><div class="steam-metrics">${steamMetric('Takım arkadaşı kör süresi',m.team_blind_seconds,' sn')}${steamMetric('Takas edilen ölümler',m.traded_death_percent,'%')}${steamMetric('Rakibi kör etmeyen flash',m.flashes_without_enemy_blind+' / '+m.flashes_thrown)}</div><p>${esc(m.traded_deaths)} / ${esc(m.eligible_deaths)} rakip kaynaklı ölüm, aynı roundda takım arkadaşın tarafından 5 saniye içinde takas edildi. Kör süreleri oyuncu başına çakışmalar birleştirilerek toplanır.</p><p>Rakibi kör etmeyen flash mutlaka boşa gitmiş değildir; alan kazandırmış olabilir. Smoke, HE ve molotofun boşa gidip gitmediği bu sürümde ölçülmez. Kapsam: demonun canlı round olayları, 64 tick/sn.</p></section>`;
  }
  function reset(){
    snapshot='';document.getElementById('steamPerformanceLab')?.remove();
    generation++;
    const linked=Boolean(window.activeAccountData?.steam_id);
    section.hidden=!linked;results.hidden=!linked;
    document.getElementById('trackingMatches').replaceChildren();
    document.getElementById('trackingSummary').replaceChildren();
    document.getElementById('trackingResultStatus').textContent='';
    document.getElementById('trackingStatus').textContent='';
    document.getElementById('matchTrackingForm').reset();
  }
  function showError(message){
    document.getElementById('trackingStatus').textContent=message;
    document.getElementById('trackingResultStatus').textContent=message;
  }
  async function refresh(){
    const steamId=window.activeAccountData?.steam_id;
    if(!steamId)return;
    const current=++generation;
    try{
      const data=await api('/api/cs2/tracking');
      if(current===generation&&steamId===window.activeAccountData?.steam_id)render(data);
    }catch(error){if(current===generation)showError(error.message)}
  }
  document.getElementById('matchTrackingForm').addEventListener('submit',async e=>{e.preventDefault();const form=e.currentTarget,button=form.querySelector('button');button.disabled=true;const g=++generation;try{const data=await api('/api/cs2/tracking',{method:'POST',body:JSON.stringify(Object.fromEntries(new FormData(form)))});form.reset();if(g===generation)render(data)}catch(error){document.getElementById('trackingStatus').textContent=error.message}finally{button.disabled=false}});
  document.getElementById('trackingRefresh').addEventListener('click',refresh);
  document.getElementById('trackingDisconnect').addEventListener('click',async()=>{try{await api('/api/cs2/tracking',{method:'DELETE'});await refresh()}catch(e){document.getElementById('trackingStatus').textContent=e.message}});
  const settingsTab=document.getElementById('settingsTab');
  const observe=new MutationObserver(()=>{if(!host.hidden||!settingsTab.hidden)refresh()});
  for(const page of [host,settingsTab])observe.observe(page,{attributes:true,attributeFilter:['hidden']});
  window.addEventListener('clone:account-changed',()=>{reset();if(!host.hidden||!settingsTab.hidden)refresh()});
  window.addEventListener('clone:tracking-refresh',refresh);
  setInterval(()=>{if(!host.hidden&&!document.hidden)refresh()},30000);
  reset();
})();
