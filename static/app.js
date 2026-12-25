const $ = (id) => document.getElementById(id);
// Inline onerror attributes are blocked by the content security policy.
document.addEventListener('error',event=>{
  const img=event.target;
  if(!(img instanceof HTMLImageElement)||!img.dataset.imgError)return;
  if(img.dataset.imgFallback){const next=img.dataset.imgFallback;delete img.dataset.imgFallback;img.src=next;return}
  if(img.dataset.imgError==='remove'){img.remove();return}
  img.hidden=true;
  if(img.id==='profileWidgetAvatar')$('profileWidgetInitials').hidden=false;
},true);
let activePlayerId=null;
let activeAccountData={};
let faceitRequest=0,steamRequest=0;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function api(path, options={}) {
  const r = await fetch(path, {headers:{'Content-Type':'application/json'}, ...options});
  const data = await r.json().catch(()=>({detail:'Sunucudan okunabilir yanıt alınamadı.'}));
  if(!r.ok) throw Object.assign(new Error(data.detail || `İstek başarısız (${r.status})`),{status:r.status});
  return data;
}
function fmtDate(ts){const n=PerformanceModel.timestamp(ts);return n?new Date(n).toLocaleDateString('tr-TR'):'Tarih yok';}
function matchLabel(m){ return PerformanceModel.displayMap(m.map) || m.match_type || m.game_mode || 'FACEIT maçı'; }
function renderStatChart(points, label, suffix = '', percentage = false) {
  const data = points.filter(point => Number.isFinite(point.value));
  if (data.length < 2) return `<div class="chart-empty"><b>${esc(label)}</b><span>Grafik için iki tarihli maç gerekli · ${data.length} kayıt</span></div>`;
  const width = 520, height = 156, left = 48, right = 14, top = 15, bottom = 24;
  const values = data.map(point => point.value);
  const min = percentage ? 0 : Math.max(0, Math.floor(Math.min(...values)));
  const max = percentage ? 100 : Math.max(min + 1, Math.ceil(Math.max(...values)));
  const format = value => value.toLocaleString('tr-TR', {maximumFractionDigits: 2}) + suffix;
  const y = value => height - bottom - (value - min) / (max - min) * (height - top - bottom);
  const grid = [max, (max + min) / 2, min].map(value =>
    `<line x1="${left}" x2="${width-right}" y1="${y(value)}" y2="${y(value)}"/><text x="${left-5}" y="${y(value)+4}" text-anchor="end">${format(value)}</text>`).join('');
  const coords = data.map((point, i) => [left + i * (width-left-right) / (data.length-1), y(point.value)]);
  const line = coords.map(([x, yy], i) => `${i ? 'L' : 'M'}${x},${yy}`).join(' ');
  const dots = coords.map(([x, yy], i) => {
    const p=data[i], tip=[PerformanceModel.displayMap(p.map),fmtDate(p.finished_at),p.won===true?'Galibiyet':p.won===false?'Mağlubiyet':'',label+' '+format(p.value)].filter(Boolean).join(' · ');
    return `<circle cx="${x}" cy="${yy}" r="4" data-match="${esc(p.match_id||'')}" data-tip="${esc(tip)}"><title>${esc(tip)}</title></circle>`;
  }).join('');
  return `<div class="chart-card"><div class="chart-head"><b>${esc(label)}</b><span>${data.length} maç</span></div><svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(label)} · son değer ${format(values.at(-1))}">${grid}<path class="chart-line" d="${line}"/>${dots}</svg><div class="plot-reader"></div><div class="chart-dates"><span>${fmtDate(data[0].finished_at)}</span><span>${fmtDate(data.at(-1).finished_at)}</span></div></div>`;
}
function readStat(row,...keys){return PerformanceModel.stats(row,keys)}
function makeWinTrend(matches){
  const ordered=(matches||[]).map(m=>({...m,finished_at:PerformanceModel.timestamp(m.finished_at)})).filter(m=>typeof m.won==='boolean'&&m.finished_at).sort((a,b)=>a.finished_at-b.finished_at);
  return ordered.map((m,i)=>{const window=ordered.slice(Math.max(0,i-4),i+1);return {match_id:m.match_id,map:m.map,won:m.won,value:Math.round(window.filter(x=>x.won).length/window.length*100),finished_at:m.finished_at};});
}
function renderMapRadar(maps){
  if(maps.length<3)return `<div class="chart-empty"><b>Harita istatistikleri</b><span>Radar grafik için sonuç ve harita adı bilinen en az 3 farklı harita gerekli. Şu an ${maps.length} harita bulundu.</span></div>`;
  const w=470,h=392,cx=w/2,cy=196,r=126,n=maps.length,angle=i=>-Math.PI/2+i*2*Math.PI/n;
  const grid=[.25,.5,.75,1].map(scale=>`<polygon points="${maps.map((_,i)=>`${(cx+Math.cos(angle(i))*r*scale).toFixed(1)},${(cy+Math.sin(angle(i))*r*scale).toFixed(1)}`).join(' ')}"/>`).join('');
  const axes=maps.map((_,i)=>`<line x1="${cx}" y1="${cy}" x2="${(cx+Math.cos(angle(i))*r).toFixed(1)}" y2="${(cy+Math.sin(angle(i))*r).toFixed(1)}"/>`).join('');
  const winPoly=maps.map((m,i)=>`${(cx+Math.cos(angle(i))*r*m.rate/100).toFixed(1)},${(cy+Math.sin(angle(i))*r*m.rate/100).toFixed(1)}`).join(' ');
  const countMax=Math.max(...maps.map(m=>m.count));
  const countPoly=maps.map((m,i)=>`${(cx+Math.cos(angle(i))*r*m.count/countMax).toFixed(1)},${(cy+Math.sin(angle(i))*r*m.count/countMax).toFixed(1)}`).join(' ');
  const labels=maps.map((m,i)=>{const a=angle(i),x=cx+Math.cos(a)*(r+33),y=cy+Math.sin(a)*(r+32);return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="middle"><tspan class="radar-name" x="${x.toFixed(1)}">${esc(m.name.toUpperCase())}</tspan><tspan class="radar-meta" x="${x.toFixed(1)}" dy="18">${m.count} · %${m.rate.toFixed(1)}</tspan></text>`;}).join('');
  return `<div class="chart-card radar-card"><div class="chart-head"><b>Harita istatistikleri · son maçlar</b><span>${maps.reduce((a,m)=>a+m.count,0)} eşleşen maç</span></div><svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Harita maç sayısı ve galibiyet oranı radar grafiği">${grid}${axes}<polygon class="radar-count" points="${countPoly}"/><polygon class="radar-win" points="${winPoly}"/>${labels}</svg><div class="radar-legend"><span><i class="legend-count"></i>Oynanan maç sayısı (ölçekli)</span><span><i class="legend-win"></i>Galibiyet oranı</span></div></div>`;
}
// Never derive a resource URL from a provider's raw map name.
function matchScene(map) {
  const slug=String(map||'').toLowerCase().replace(/^de_/,'').replace(/^dust ii$/,'dust2');
  return ['mirage','inferno','ancient','anubis','nuke','dust2','train','vertigo','overpass','cache'].includes(slug)
    ? '<img class="arena-art" alt="" src="/static/map-scenes/de_'+slug+'.webp">' : '';
}

function mapPanel(matches,entries) {
  const buckets=new Map();
  const get=raw=>{
    const name=PerformanceModel.displayMap(raw);
    if(!name || name==='Bilinmiyor')return null;
    const id=name.toLowerCase();
    if(!buckets.has(id))buckets.set(id,{name,count:0,wins:0,rows:[]});
    return buckets.get(id);
  };
  for(const m of matches){
    if(typeof m.won!=='boolean')continue;
    const b=get(m.map);
    if(b){b.count++;if(m.won)b.wins++}
  }
  for(const r of PerformanceModel.faceit(entries))get(r.map)?.rows.push(r);
  const maps=[...buckets.values()].map(b=>({...b,rate:b.count?b.wins/b.count*100:null}))
    .sort((a,b)=>b.count-a.count||b.rows.length-a.rows.length);
  if(!maps.length)return '';
  const radar=maps.filter(b=>b.count).slice(0,8);
  const mean=(b,key)=>PerformanceModel.mean(b.rows.map(r=>r[key]))?.toFixed(key==='kd'?2:1)??'—';
  const keys=['Maç','G','M','Galibiyet %','Kayıt','K/D','ADR','HS %'];
  const rows=maps.map(b=>{
    const rate=b.count?`<meter min="0" max="100" value="${b.rate}" aria-hidden="true"></meter> ${b.rate.toFixed(1)}%`:'—';
    const values=[b.count||'—',b.count?b.wins:'—',b.count?b.count-b.wins:'—',rate,
      b.rows.length||'—',mean(b,'kd'),mean(b,'adr'),mean(b,'hs')];
    const cells=values.map((value,i)=>`<td${i===3?' class="rate-cell"':''}>
      <span class="arena-mobile-key" aria-hidden="true">${keys[i]}</span>${value}</td>`).join('');
    return `<tr><th scope="row"><span class="arena-tile">${matchScene(b.name)}<b>${esc(b.name)}</b></span></th>${cells}</tr>`;
  }).join('');
  return `<section class="arena-maps">
    <h2>Harita karşılaştırması</h2>
    <div class="arena-map-layout${radar.length<3?' solo':''}">
      ${radar.length>=3?renderMapRadar(radar):''}
      <div class="arena-table" tabindex="0" role="region" aria-label="Harita karşılaştırması">
        <table><thead><tr><th>Harita</th><th>Maç</th><th><abbr title="Galibiyet">G</abbr></th><th><abbr title="Mağlubiyet">M</abbr></th><th>Galibiyet %</th><th>Kayıt</th><th>K/D</th><th>ADR</th><th>HS %</th></tr></thead><tbody>${rows}</tbody></table>
      </div>
    </div>
    <p class="notice">Maç sayısı sonucu bilinen, kayıt sayısı istatistik alınan maçları gösterir.</p>
    ${maps.some(b=>b.count<3||b.rows.length<3)?'<small>Az veri · sonuç çıkarmak için daha fazla maç gerekli</small>':''}
  </section>`;
}

function buildDashboard(p,matches,recentStats,alignedRows){
  const missing=matches===null;
  const recent=(matches||[]).slice(0,30);
  const known=recent.filter(m=>typeof m.won==='boolean');
  const wins=known.filter(m=>m.won).length;
  const losses=known.length-wins,rate=known.length?wins/known.length*100:null;
  const entries=alignedRows??PerformanceModel.aligned(recent,recentStats?.items);
  const dated=entries.filter(item=>item.finished_at).sort((a,b)=>a.finished_at-b.finished_at);
  const series=getter=>dated.map(item=>({...item,value:getter(item.stats||{})}));
  const trend=[
    renderStatChart(makeWinTrend(recent),'Kazanma oranı · son 5 sonuç','%',true),
    renderStatChart(series(row=>readStat(row,'K/D Ratio','K/D','KD Ratio')),'K/D'),
    renderStatChart(series(row=>readStat(row,'ADR','Average Damage per Round')),'ADR'),
    renderStatChart(series(PerformanceModel.headshots),'HS %','%',true)
  ].join('');
  const results=recent.slice().reverse().map(m=>`<i data-result="${m.won===true?'w':m.won===false?'l':'?'}" title="${esc([matchLabel(m),fmtDate(m.finished_at),PerformanceModel.playerScore(m,p.player_id)].filter(Boolean).join(' · '))}"></i>`).join('');
  return `<section class="card dashboard">
    <div class="season-head">
      <div class="arena-form"><h2 class="season-title">Maç özeti</h2><div dir="ltr" class="form-strip" aria-hidden="true">${results}</div></div>
      <div class="season-summary">
        <div><b>${missing?'—':known.length}</b><span>Sonucu bilinen maç</span></div>
        <div><b class="positive">${missing?'—':wins+'G'}</b><span>Galibiyet</span></div>
        <div><b class="negative">${missing?'—':losses+'M'}</b><span>Mağlubiyet</span></div>
        <div><b>${rate===null?'—':'%'+rate.toFixed(1)}</b><span>Kazanma oranı</span></div>
      </div>
    </div>
    <div id="faceitPerformanceLab" class="performance-lab"></div>
    <details class="arena-extra">
      <summary>Grafikleri karşılaştır</summary>
      <div class="faceit-trends">${trend}</div>
      <p class="notice elo-note">Tarihsel ELO değişimi FACEIT Data API yanıtında bulunmadığı için burada güncel ELO ve gerçek maç sonuçlarından hesaplanan hareketli galibiyet oranı gösterilir.</p>
    </details>
    ${mapPanel(recent,entries)}
  </section>`;
}
function showProfile(p){
  $('profileWidgetName').textContent=activeAccountData.steam_persona_name||p.nickname||$('profileWidgetName').textContent;
  $('profileMenuFaceit').textContent=p.nickname||'FACEIT profili bağlanmadı';
  if(activeAccountData.steam_avatar_url)setProfileAvatar(activeAccountData.steam_avatar_url);
  else if(p.avatar){$('profileWidgetAvatar').src=p.avatar;$('profileWidgetAvatar').hidden=false;$('profileWidgetInitials').hidden=true;}else{$('profileWidgetAvatar').hidden=true;$('profileWidgetInitials').hidden=false;}
  $('results').innerHTML = `
    <section class="card profile">
      <div class="arena-avatar"><span aria-hidden="true">${esc((p.nickname||'?').slice(0,2).toUpperCase())}</span>
        ${/^https:\/\//i.test(p.avatar||'')?`<img class="avatar" src="${esc(p.avatar)}" data-img-error="hide" alt="">`:''}
      </div>
      <div class="arena-name"><div class="name" data-no-translate>${esc(p.nickname)}</div>
        <div>${esc(p.country?.toUpperCase()||'')} ${/^https:\/\/(?:www\.)?faceit\.com\//i.test(p.faceit_url||'')?`<a target="_blank" rel="noopener noreferrer" href="${esc(p.faceit_url)}">FACEIT profil ↗</a>`:''}</div>
      </div>
      <div class="metrics">
        <div><label>Son maçlar</label><strong id="matchCount" class="skeleton skeleton-value"></strong></div>
        <div><label>Analiz durumu</label><strong id="analysisState" class="skeleton skeleton-value"></strong></div>
      </div>
      <div class="arena-rating"><div class="arena-level" title="FACEIT Level" style="--level:${Math.min(10,Math.max(0,Number(p.skill_level)||0))*10}%"><b>${esc(p.skill_level??'—')}</b></div>
        <div><label>FACEIT ELO</label><strong data-metric-value="elo">${esc(p.elo??'—')}</strong></div></div>
    </section>
    <section id="dashboardLoading" class="card dashboard loading-card" aria-label="Performans grafikleri yükleniyor"><div class="skeleton skeleton-heading"></div><div class="charts"><i class="skeleton skeleton-row"></i><i class="skeleton skeleton-row"></i></div><i class="skeleton skeleton-row"></i></section>
    <section class="card section faceit-section"><h2>Son maçlar</h2><div id="matches" class="skeleton-stack" aria-label="Maç geçmişi yükleniyor"><i class="skeleton skeleton-row"></i><i class="skeleton skeleton-row"></i><i class="skeleton skeleton-row"></i></div></section>
    <section class="card section faceit-section"><h2>Koçluk notları</h2><div id="coach" class="skeleton-stack" aria-label="İstatistikler yükleniyor"><i class="skeleton skeleton-row"></i><i class="skeleton skeleton-row"></i><i class="skeleton skeleton-row"></i></div></section>`;
}
function renderFaceitMatch(match){
  const outcome=match.won===true?'win':match.won===false?'loss':'unknown';
  const label={win:'Galibiyet',loss:'Mağlubiyet',unknown:'Sonuç bilinmiyor'}[outcome];
  const score=window.PerformanceModel.playerScore(match,activePlayerId);
  const link=/^https:\/\/(?:www\.)?faceit\.com\//i.test(match.faceit_url||'')?'<a href="'+esc(match.faceit_url)+'" target="_blank" rel="noopener noreferrer">FACEIT’te aç ↗</a>':'';
  const detail=match.match_id?'<button type="button" class="secondary" data-match-detail="'+esc(match.match_id)+'">Maç detayı</button>':'';
  return '<article class="match faceit-match"><div class="faceit-match-info"><span class="arena-tile">'+matchScene(match.map)+'<strong>'+esc(matchLabel(match))+'</strong></span><time>'+esc(fmtDate(match.finished_at))+'</time></div>'+
    '<span class="faceit-result" data-outcome="'+outcome+'">'+label+'</span><b class="faceit-score">'+esc(score||'—')+'</b>'+
    '<div class="faceit-match-actions">'+link+detail+'</div><div class="match-detail" hidden></div></article>';
}
async function loadProfile(nickname){
  const request=++faceitRequest;
  window.dispatchEvent(new Event('clone:faceit-reset'));
  if(!nickname)return;
  $('error').textContent=''; $('results').innerHTML='<section class="card loading-card" aria-label="FACEIT verisi yükleniyor"><div class="skeleton skeleton-heading"></div><div class="skeleton-stack"><i class="skeleton skeleton-row"></i><i class="skeleton skeleton-row"></i><i class="skeleton skeleton-row"></i></div></section>'; $('status').textContent='FACEIT profili aranıyor…';
  try {
    const p=await api(`/api/player?nickname=${encodeURIComponent(nickname)}`);
    if(request!==faceitRequest)return;
    if(!p.player_id) throw new Error('Oyuncu ID bilgisi alınamadı. FACEIT oyun profilini kontrol et.');
    activePlayerId=p.player_id;
    showProfile(p); $('status').textContent='Profil bulundu. Maç ve istatistik verileri yükleniyor…';
    const settled=await Promise.allSettled([api('/api/player/'+encodeURIComponent(p.player_id)+'/matches?limit=30'),api('/api/player/'+encodeURIComponent(p.player_id)+'/stats'),api('/api/player/'+encodeURIComponent(p.player_id)+'/match-stats?limit=100')]);
    if(request!==faceitRequest)return;
    const matchResult=settled[0], statsResult=settled[1], recentStatsResult=settled[2];
    let recentMatches=[]; let recentStats=null;
    if(recentStatsResult.status==='fulfilled') recentStats=recentStatsResult.value;
    if(matchResult.status==='fulfilled'){
      const statIndex=new Map((recentStats?.items||[]).filter(r=>r.match_id).map(r=>[String(r.match_id),r]));
      const items=(matchResult.value.items||[]).slice(0,30).map(m=>{
        const stat=statIndex.get(String(m.match_id));
        return {...m,map:m.map||stat?.map||stat?.stats?.Map||null};
      }); $('matchCount').textContent=items.length; $('matchCount').classList.remove('skeleton','skeleton-value');
      recentMatches=items;
      const summary=items.length&&!items.some(m=>typeof m.won==='boolean')?'<p class="notice">FACEIT yanıtında kazanan takım güvenle eşleştirilemedi; galibiyet oranı hesaplanmadı.</p>':'';
      $('matches').innerHTML=(items.length?items.map(renderFaceitMatch).join(''):'<p>Maç geçmişi bulunamadı.</p>')+summary;
      const rows=$('matches').querySelectorAll('.match');
      rows.forEach((row,index)=>{row.hidden=index>=2});
      if(rows.length>2)$('matches').insertAdjacentHTML('beforeend','<button type="button" class="secondary" id="showMoreMatches">Devamını göster</button>');
    }else{
      $('matchCount').textContent='—';
      $('matchCount').classList.remove('skeleton','skeleton-value');
      $('matches').innerHTML='<p class="error">'+esc(matchResult.reason.message)+'</p>';
    }
    const history=matchResult.status==='fulfilled'?recentMatches:null;
    const entries=history&&history.length===0?[]:PerformanceModel.aligned(recentMatches,recentStats?.items);
    $('dashboardLoading')?.remove();
    const metrics=$('results').querySelector('.profile');
    const scene=recentMatches.find(m=>matchScene(m.map));
    if(scene)metrics?.insertAdjacentHTML('afterbegin',matchScene(scene.map));
    (metrics||$('results')).insertAdjacentHTML(metrics?'afterend':'afterbegin',buildDashboard(p,history,recentStats,entries));
    window.dispatchEvent(new CustomEvent('clone:faceit-analysis',{detail:{items:entries,history:recentMatches,playerId:activePlayerId}}));
    if(recentStatsResult.status==='rejected')$('results').querySelector('.dashboard')?.insertAdjacentHTML('afterbegin','<p class="notice">Maç ölçümleri alınamadı. Eksik değerler hesaplanmadı.</p>');
    if(statsResult.status==='fulfilled'){
      try{
        const report=await api('/api/coach-report',{method:'POST',body:JSON.stringify({stats:statsResult.value,matches:recentMatches,recent_stats:recentStats})});
        if(request!==faceitRequest)return;
        $('coach').innerHTML=`${report.recommendations.map(r=>`<div class="recommendation"><h3>${esc(r.title)}</h3>${r.stat?`<p data-no-translate><strong>${esc(r.stat)}</strong></p>`:''}${r.body?`<p>${esc(r.body)}</p>`:''}</div>`).join('')}<p class="notice" style="margin-top:12px">${esc(report.confidence_note)}</p>`;
      }catch(error){
        if(request!==faceitRequest)return;
        $('coach').textContent='Koçluk önerileri şu anda alınamadı. Maç ve istatistik verilerini inceleyebilirsin.';
      }
    } else { $('coach').innerHTML=`<div class="error">İstatistikler alınamadı: ${esc(statsResult.reason.message)}. Maç geçmişi yine de görüntülenebilir.</div>`; }
    const signal=PerformanceModel.practice(PerformanceModel.faceit(entries));
    if(signal){
      const detail={adr:'20 kez counter-strafe yapıp 3–5 mermilik burst at. İlk merminin kaç kez tuttuğunu yaz.',hs:'Only HS DM’e gir, crosshair’i kafa hizasında tut. 30 tap at, kaçının headshot olduğunu say.',kd:'Son iki ölümünü demoda izle. Seni trade’leyebilecek bir takım arkadaşın var mıydı?'}[signal.key];
      $('coach').insertAdjacentHTML('afterbegin','<div class="recommendation"><h3>'+({adr:'ADR',hs:'HS %',kd:'K/D'})[signal.key]+' · '+signal.previous.toFixed(2)+' → '+signal.recent.toFixed(2)+'</h3><p>Önceki 5 kayıt → son 5 kayıt</p><p>'+detail+'</p><button type="button" class="secondary" id="coachStart">Öneriyi başlat</button></div>');
      $('coachStart').onclick=async()=>{await selectMainTab('training');window.dispatchEvent(new CustomEvent('clone:training:topic',{detail:signal.key==='kd'?'survive':signal.key}))};
    }
    if(statsResult.status==='fulfilled'){
      const lifetime=statsResult.value.lifetime||{};
      const captions={'Matches':'Maç','Wins':'Galibiyet','Win Rate %':'Kazanma oranı','Average K/D Ratio':'K/D · maç ortalaması','Average Headshots %':'HS % · maç ortalaması','K/D Ratio':'K/D','Headshots %':'HS %','Longest Win Streak':'En uzun galibiyet serisi','Current Win Streak':'Güncel galibiyet serisi','Average Damage per Round':'ADR','Total Kills':'Kills','Total Deaths':'Deaths','Total Assists':'Assists','Recent Results':'Son maçlar'};
      const fields=Object.entries(lifetime).filter(([,v])=>v!=null&&v!==''&&(!Array.isArray(v)||v.length)).sort(([k],[j])=>Number(j in captions)-Number(k in captions)).map(([k,v])=>{
        const value=Array.isArray(v)?v.map(x=>k==='Recent Results'?({'1':'W','0':'L'}[x]||'—'):x).join(' · '):v;
        return '<div><span>'+esc(captions[k]||k)+'</span><strong>'+esc(value)+(k.includes('%')&&!String(value).includes('%')?'%':'')+'</strong></div>';
      }).join('');
      $('results').insertAdjacentHTML('beforeend','<details class="card faceit-match-stats"><summary>Yaşam boyu FACEIT istatistikleri</summary><div class="life-grid">'+(fields||'Alan bulunamadı.')+'</div></details>');
    }
    const partial=settled.some(r=>r.status==='rejected');
    $('status').textContent=partial?'Bazı veriler alınamadı. Yalnızca ulaşılabilen ölçümler gösteriliyor.':'';
    if($('analysisState')){
      $('analysisState').classList.remove('skeleton','skeleton-value');
      $('analysisState').textContent=partial?'Eksik veri':'Tamamlandı';
    }
  } catch(e){ if(request!==faceitRequest)return; $('dashboardLoading')?.remove(); $('results').querySelector('.loading-card')?.remove(); $('error').textContent=e.message; $('status').textContent='Analiz başlatılamadı.'; if($('analysisState')){$('analysisState').classList.remove('skeleton','skeleton-value');$('analysisState').textContent='Hata';} }
  finally {}
}

$('results').addEventListener('click',e=>{ if(e.target.id!=='showMoreMatches') return; const rows=[...$('matches').querySelectorAll('.match')]; const next=rows.findIndex(row=>row.hidden); rows.slice(next,next+2).forEach(row=>row.hidden=false); if(!rows.some(row=>row.hidden)) e.target.remove(); });
$('results').addEventListener('click',async e=>{
  const button=e.target.closest('[data-match-detail]');
  if(!button) return;
  const panel=button.closest('.match').querySelector('.match-detail');
  const matchId=button.getAttribute('data-match-detail');
  if(panel.dataset.loaded==='true'){panel.hidden=!panel.hidden;return;}
  panel.hidden=false; panel.innerHTML='<span class="muted">FACEIT maç detayları ve oyuncu istatistikleri yükleniyor…</span>'; button.disabled=true;
  try{
    const results=await Promise.allSettled([api('/api/match/'+encodeURIComponent(matchId)),api('/api/match/'+encodeURIComponent(matchId)+'/stats')]);
    const detail=results[0].status==='fulfilled'?results[0].value:null;
    const statsData=results[1].status==='fulfilled'?results[1].value:null;
    if(!detail) throw new Error(results[0].reason.message);
    const score=detail.results?.score||{};
    const scoreText=Object.keys(score).length?Object.entries(score).map(x=>esc(x[0])+': '+esc(x[1])).join(' · '):'Skor bilgisi yok';
    const teams=Object.entries(detail.teams||{}).map(([key,team])=>{
      const roster=team.roster||team.roster_v1||team.players||[];
      const names=roster.map(player=>player.nickname||player.game_player_name).filter(Boolean).map(esc).join(', ');
      const isWinner=detail.results?.winner===key||detail.results?.winner===team.team_id;
      return '<div style="margin-top:8px"><strong>'+esc(team.name||team.nickname||key)+'</strong>'+(isWinner?' · Kazanan':'')+'<div class="muted" style="font-size:11px;margin-top:3px">'+(names||'Oyuncu listesi sunulmadı')+'</div></div>';
    }).join('');
    const playerRoundStats=[];
    for(const round of (statsData?.rounds||[])) for(const team of (round.teams||[])) for(const player of (team.players||[])) if(player.player_id===activePlayerId) playerRoundStats.push({round:round.match_round,stats:player.player_stats||{}});
    const fields=[['Kills','Kills'],['Deaths','Deaths'],['Assists','Assists'],['K/D','K/D Ratio'],['HS%','Headshots %'],['Headshots','Headshots'],['ADR','ADR']];
    const statHtml=playerRoundStats.map((entry,index)=>{
      const lines=fields.filter(x=>entry.stats[x[1]]!==undefined&&entry.stats[x[1]]!==null).map(x=>'<span style="margin-right:12px"><b>'+esc(x[0])+'</b> '+esc(entry.stats[x[1]])+'</span>').join('');
      return lines?'<div style="margin-top:7px"><strong>'+(entry.round?'Harita/maç '+esc(entry.round):'Bölüm '+(index+1))+'</strong><div class="muted" style="margin-top:4px">'+lines+'</div></div>':'';
    }).join('');
    const statsHtml=statHtml?'<div style="margin-top:10px"><strong>FACEIT maç istatistikleri</strong>'+statHtml+'</div>':'<p class="notice" style="margin:8px 0 0">'+(results[1].status==='rejected'?'Maç istatistikleri FACEIT tarafından alınamadı.':'FACEIT bu yanıtta tanınan oyuncu istatistiklerini döndürmedi.')+'</p>';
    const mapName=detail.voting?.map?.pick?.[0]?.name||detail.voting?.map?.name||detail.map||null;
    panel.innerHTML='<div><strong>'+(mapName?esc(mapName):'Harita bilgisi FACEIT yanıtında yok')+'</strong> · '+scoreText+'</div><div class="muted" style="font-size:11px;margin-top:5px">'+esc(detail.competition_name||detail.competition_type||'FACEIT maçı')+' · '+esc(detail.status||'Durum yok')+'</div>'+teams+statsHtml;
    panel.dataset.loaded='true';
  }catch(err){panel.innerHTML='<span class="error">'+esc(err.message||'Maç detayları alınamadı.')+'</span>';}
  finally{button.disabled=false;}
});

let proConfigItems=[];
let proConfigLoaded=false;
let proTeams=[];
let rankingMeta={};
let playerConfigFiles=[];
let playerPhotoFiles=[];
let favoriteConfigs=[];let favoriteOwner='';
function favoritesStorageKey(){const name=$('profileMenuAccount').textContent||'guest';return `clone_lab_favorites_${configKey(name)}`}
function readLocalFavorites(key=favoritesStorageKey()){
  try{
    const items=JSON.parse(localStorage.getItem(key)||'[]');
    return Array.isArray(items)?items.filter(item=>typeof item?.name==='string'&&typeof item?.team==='string'):[];
  }catch{return []}
}
const favoritesCacheKey=owner=>'clone-lab-config-cache:'+owner;
function getFavoriteConfigs(){return favoriteConfigs}
function isFavoriteConfig(name,team){return favoriteConfigs.some(item=>configKey(item.name)===configKey(name)&&configKey(item.team)===configKey(team))}
function favoriteButton(name,team){const saved=isFavoriteConfig(name,team);return `<button type="button" class="favorite-toggle${saved?' is-saved':''}" data-toggle-favorite data-favorite-name="${esc(name)}" data-favorite-team="${esc(team)}" aria-pressed="${saved}">${saved?'Favorilerde':'Favorilere ekle'}</button>`}
function updateFavoriteList(items,owner){
  if(activeAccountData.account_id!==owner)return;
  favoriteConfigs=items;
  try{localStorage.setItem(favoritesCacheKey(owner),JSON.stringify(items))}catch{}
  renderFavoriteConfigs();
}
async function syncAccountFavorites(force=false){
  const owner=activeAccountData.account_id;
  if(!owner||(!force&&favoriteOwner===owner))return;
  const legacyKey=favoritesStorageKey();
  const migrationKey=favoritesCacheKey(owner)+':migrated';
  let legacy=[];
  try{if(!localStorage.getItem(migrationKey))legacy=readLocalFavorites(legacyKey)}catch{}
  const remote=await api('/api/account/favorites',{cache:'no-store'});
  if(activeAccountData.account_id!==owner)return;
  let items=Array.isArray(remote.items)?remote.items:[];
  for(const item of legacy){
    if(items.some(saved=>configKey(saved.name)===configKey(item.name)&&configKey(saved.team)===configKey(item.team)))continue;
    let result;
    try{result=await api('/api/account/favorites',{method:'PUT',body:JSON.stringify({...item,saved:true})})}
    catch(error){if(error.status===409)break;throw error} // The list is full. What is saved is still shown.
    if(activeAccountData.account_id!==owner)return;
    items=Array.isArray(result.items)?result.items:items;
  }
  try{localStorage.setItem(migrationKey,'1')}catch{}
  updateFavoriteList(items,owner);
  favoriteOwner=owner;
}
window.refreshFavoriteConfigs=()=>syncAccountFavorites(true).catch(error=>accountMessage(error.message,'error'));
async function toggleFavoriteConfig(name,team){
  const owner=activeAccountData.account_id;
  if(!owner)return false;
  const saved=!isFavoriteConfig(name,team);
  const result=await api('/api/account/favorites',{method:'PUT',body:JSON.stringify({name,team,saved})});
  updateFavoriteList(Array.isArray(result.items)?result.items:[],owner);
  return saved;
}
function updateFavoriteButton(button,saved){button.classList.toggle('is-saved',saved);button.setAttribute('aria-pressed',String(saved));button.textContent=saved?'Favorilerde':'Favorilere ekle'}
function configValue(value){if(value===undefined||value===null)return '';const clean=String(value).trim();return !clean||/^(null|undefined|n\/a|na|unknown|not available|not set)$/i.test(clean)?'':clean}
function configMetric(label,value){const clean=configValue(value);return clean?`<div class="config-metric"><span>${esc(label)}</span><b>${esc(clean)}</b></div>`:''}
function configKey(value){return configImageSlug(value)}
const pcPlayer=name=>proConfigItems.find(row=>configKey(row.name)===configKey(name))||{};
const pcFile=name=>playerConfigFiles.find(row=>configKey(row.player)===configKey(name)&&/^\/static\/configs\/[\w.-]+\.cfg$/.test(row.file));
const pcTeam=name=>proTeams.find(t=>configKey(t.name)===configKey(name));
const pcTime=date=>/^\d{4}-\d{2}-\d{2}$/.test(date)?new Date(date+'T00:00:00Z').toLocaleDateString(document.documentElement.lang,{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'}):/^[A-Z][a-z]{2} \d{1,2}, \d{4}$/.test(date)?pcTime(new Date(date+' UTC').toISOString().slice(0,10)):date;
function teamLogoImage(t,alt=''){
  if(!t)return '';
  const slug=t.logo||configImageSlug(t.name);
  const src=slug==='gamerlegion'?'gamerlegion.svg':slug==='aurora'?'aurora-current.svg':slug+'.png';
  const source='/static/team-logos/'+src;
  return `<img src="${esc(source)}" data-club="${esc(slug)}" alt="${esc(alt)}" loading="lazy" referrerpolicy="no-referrer" data-img-error="remove">`;
}
function pcPhoto(name,team){
  const photo=playerPhotoEntry(name,team?.rank);
  const path=photo?.file||photo?.remote_url||pcSquadPhotos.get(configKey(name));
  return `<div class="pc-portrait"><span aria-hidden="true">${esc(name.slice(0,2).toUpperCase())}</span>${path?`<img src="${esc(path)}" loading="lazy" alt="" referrerpolicy="no-referrer" data-img-error="remove">`:''}</div>`;
}
// Approximate the stationary shape. Legacy game units and pixel-based settings use different scales.
function pcSight(p,mini=false){
  const x=p.crosshair_preview;
  if(!x)return '';
  const legacy=x.format==='legacy-v1';
  const rgb=legacy&&x.color<5?['#ff2525','#00ff00','#ffff00','#2020ff','#00ffff'][x.color]:`rgb(${x.red},${x.green},${x.blue})`;
  const len=Math.max(0,legacy?Math.round(x.length*2):x.length);
  const thick=Math.max(1,legacy?Math.round(x.thickness*2):x.thickness);
  const gap=legacy?Math.max(0,4+x.gap):x.gap;
  const dot=x.style==='Dot Only'||x.centerDotEnabled;
  const outline=x.outlineEnabled||x.outlineMode;
  const arm=`<rect x="${gap}" y="${-thick/2}" width="${len}" height="${thick}"/>`;
  const arms=x.style==='Dot Only'?'':[0,90,180,...(x.tStyleEnabled?[]:[270])].map(a=>`<g transform="rotate(${a})">${arm}</g>`).join('');
  const shape=arms+(dot?`<rect x="${-thick/2}" y="${-thick/2}" width="${thick}" height="${thick}"/>`:'');
  const scale=Math.max(mini?20:40,2*(len+Math.abs(gap)+2));
  return `<svg class="pc-sight" viewBox="${-scale/2} ${-scale/2} ${scale} ${scale}" aria-hidden="true">
    ${outline?`<g fill="none" stroke="rgb(${x.outlineRed||0},${x.outlineGreen||0},${x.outlineBlue||0})" stroke-opacity="${(x.outlineAlpha??255)/255}" stroke-width="${2*(x.outline||1)}">${shape}</g>`:''}
    <g fill="${esc(rgb)}" opacity="${x.alphaEnabled===false?1:(x.alpha??255)/255}">${shape}</g></svg>`;
}
function pcCard(name,team,fav=false){
  const p=pcPlayer(name),t=pcTeam(team);
  const attr=fav?'data-favorite-config':'data-config-player';
  return `<button class="pc-player" type="button" data-no-translate ${attr}="${esc(name)}" data-favorite-team="${esc(team)}">
    <div class="pc-art">${pcPhoto(name,t)}${p.crosshair_preview?`<i>${pcSight(p,true)}</i>`:''}</div>
    <div class="pc-caption"><strong>${esc(name)}</strong><span>${esc(team)}</span></div>
    <div class="pc-summary">${p.dpi?`<span>${esc(p.dpi)} DPI</span>`:''}${p.sensitivity?`<span>${esc(p.sensitivity)} SENS</span>`:''}</div>
  </button>`;
}
function renderFavoriteConfigs(){
  $('configFavoritesGrid').innerHTML=favoriteConfigs.map(item=>pcCard(item.name,item.team,true)).join('');
  $('configFavoritesEmpty').hidden=!!favoriteConfigs.length;
}
let pcView='teams',pcReturn='teams',pcFocus=null;
const pcSquadPhotos=new Map();
function renderConfigTeams(){
  const q=configKey($('configSearch').value),filter=$('pcFilter').value;
  const eligible=name=>!filter||(filter==='cfg'?pcFile(name):pcPlayer(name).crosshair_code);
  const rows=proTeams.map(t=>({...t,players:t.players.filter(name=>eligible(name)&&(!q||configKey(t.name).includes(q)||configKey(t.logo).includes(q)||configKey(name).includes(q)))})).filter(t=>t.players.length);
  const players=pcView==='players'||(!!q&&rows.every(t=>!configKey(t.name).includes(q)&&!configKey(t.logo).includes(q)));
  $('pcTeams').setAttribute('aria-pressed',String(!players));
  $('pcPlayers').setAttribute('aria-pressed',String(players));
  const list=rows.map(t=>players?t.players.map(n=>pcCard(n,t.name)).join(''):
    `<button class="pc-club" type="button" data-no-translate data-config-team="${esc(t.name)}">
       <i>#${t.rank}</i><span class="config-team-logo">${teamLogoImage(t)}</span><strong>${esc(t.name)}</strong>
    </button>`).join('');
  $('configTeamsGrid').innerHTML=list||'<p class="pc-empty">Bu aramayla eşleşen takım yok.</p>';
}
let squadRequest;
async function showSquad(team){
  const box=$('vtSquad'),id=team.squad_id;
  squadRequest?.abort();box.hidden=true;box.replaceChildren();
  if(!Number.isInteger(id))return;
  const request=squadRequest=new AbortController();
  try{
    const response=await api('/api/esports/team/'+id,{signal:AbortSignal.any([request.signal,AbortSignal.timeout(13000)])});
    const club=response?.data;
    if(request.signal.aborted||club?.id!==id||club.current_videogame?.slug!=='cs-go'||!Array.isArray(club.players))return;
    const others=club.players.filter(p=>p.active===true&&typeof p.name==='string'&&p.name.trim()&&!team.players.some(n=>configKey(n)===configKey(p.name)));
    if(!others.length)return;
    for(const p of others)if(/^https:\/\/cdn-api\.pandascore\.co\//i.test(p.image_url))pcSquadPhotos.set(configKey(p.name),p.image_url);
    box.innerHTML=`<h3>PandaScore</h3><p>Aktif işaretlenen oyuncular. Maçın ilk beşi değişebilir.</p>
      ${response.stale||response.status!=='ok'?'<p>Güncelleme başarısız</p>':''}
      <div class="pc-extra">${others.map(p=>`<button data-no-translate type="button" data-squad-player="${esc(p.name)}">${esc(p.name)}</button>`).join('')}</div>`;
    box.hidden=false;
    box.onclick=e=>{const b=e.target.closest('[data-squad-player]');if(b)goConfigPlayer(b.dataset.squadPlayer,team.name)};
  }catch{/* The dated ranking remains available when the optional supplemental feed is down. */}
}
function openConfigTeam(team){
  const t=pcTeam(team);if(!t)return;
  $('configSelectedTeam').textContent=team;
  $('configSelectedTeam').dataset.noTranslate='';
  $('pcBadge').innerHTML=teamLogoImage(t);
  $('pcRank').textContent='#'+t.rank;
  $('configPlayersGrid').innerHTML=t.players.map(n=>pcCard(n,team)).join('');
  showSquad(t);setConfigView('players');$('configBackTeams').focus({preventScroll:true});
}
function configImageSlug(value){return String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'').slice(0,50)}
function playerPhotoEntry(name,rank){return playerPhotoFiles.find(item=>configKey(item.player)===configKey(name)&&Number(item.rank)===Number(rank))||playerPhotoFiles.find(item=>configKey(item.player)===configKey(name))||null}
function mergeProConfigItems(apiItems,localItems){const merged=new Map();for(const item of [...(apiItems||[]),...(localItems||[])]){if(!item?.name)continue;const key=configKey(item.name);const current=merged.get(key)||{};
  // Do not pair one source's sensitivity with a different snapshot's DPI.
  const dpi=Number(String(item.dpi).replace(',','.'));
  const sensitivity=Number(String(item.sensitivity).replace(',','.'));
  if(dpi>0&&sensitivity>0&&Number.isFinite(dpi*sensitivity)){
    current.dpi=item.dpi;
    current.sensitivity=item.sensitivity;
    current.edpi=Number((dpi*sensitivity).toFixed(2));
    current.calculatedEdpi=true;
  }else if(!current.dpi&&!current.sensitivity){
    current.dpi=item.dpi;current.sensitivity=item.sensitivity;current.edpi=item.edpi;
  }
  for(const [field,value] of Object.entries(item)){if(['dpi','sensitivity','edpi','calculatedEdpi','__proto__','constructor','prototype'].includes(field))continue;if(value!==null&&value!==undefined&&value!=='')current[field]=value;}merged.set(key,current);}return [...merged.values()]}
function pcStats(title,values){
  const metrics=values.map(([name,value])=>configMetric(name,value)).join('');
  return metrics?`<section class="pc-block"><h3>${title}</h3><div class="pc-metrics">${metrics}</div></section>`:'';
}
function pcPreview(p){
  const x=p.crosshair_preview;if(!x)return '';
  const code=p.crosshair_code;
  const scene=['Mirage','Dust II','Nuke'];
  return `<section class="pc-aim">
    <div class="pc-stage" data-scene="mirage" data-mag="2">
      <div class="pc-scales">${[1,2,4].map(z=>`<button type="button" data-zoom="${z}" aria-pressed="${z===2}">${z}×</button>`).join('')}</div>
      ${pcSight(p)}
      <div class="pc-scenes" data-no-translate>${scene.map((label,i)=>`<button type="button" data-bg="${['mirage','dust2','nuke'][i]}" aria-pressed="${!i}">${label}</button>`).join('')}</div>
    </div>
    <div class="pc-scope"><div class="pc-info"><h3>Crosshair</h3><small>${p.demo?esc(p.demo.event)+' demosundan':'Yaklaşık önizleme'}</small></div>
    <div class="pc-specs">${[['Uzunluk',x.length],['Kalınlık',x.thickness],['Boşluk',x.gap]].map(([l,v])=>`<div><span>${l}</span><b>${esc(v)}${x.format==='legacy-v1'?'':' px'}</b></div>`).join('')}</div>
    ${code?`<div class="pc-code"><code data-no-translate dir="ltr">${esc(code)}</code><button type="button" data-copy-crosshair="${esc(code)}">Kodu kopyala</button></div>`:`<small>${/^legacy/.test(x.format)?'Eski crosshair’i. CS2 güncellemesinden sonra kodu çalışmıyor.':'Önizleme yayımlanan ölçülere dayanır. Paylaşım kodu bulunmuyor.'}</small>`}
    </div></section>`;
}
const pcReturnView=()=>!$('configFavoritesView').hidden?'favorites':!$('configPlayersView').hidden?'players':'teams';
function renderConfigPlayer(name,team,displayTeam=team,from=pcReturnView()){
  const p=pcPlayer(name),t=pcTeam(displayTeam),file=pcFile(name);
  pcReturn=from;
  if($('configProfileView').hidden)pcFocus=document.activeElement;
  $('configBackPlayers').textContent=pcReturn==='favorites'?'← Favori CFG’lerim':pcReturn==='players'?'← Takıma dön':'← Oyunculara dön';
  const links=new Map();
  for(const src of [{url:p.source_url,label:p.source_label},...p.source_urls||[],{url:p.github_source,label:'GitHub'},{url:file?.source_url,label:'CFG'}]){
    if(/^https:\/\//.test(src?.url)&&!links.has(src.url))links.set(src.url,src.label||'Kaynak');
  }
  const commands=(Array.isArray(p.cfg_commands)?p.cfg_commands:[]).filter(Boolean);
  const hz=n=>n?n+' Hz':'';
  const aim=pcStats('Mouse',[['DPI',p.dpi],['Oyun içi sens',p.sensitivity],['eDPI',p.edpi],['Zoom sens',p.zoom_sensitivity],['Polling rate',hz(p.hz)],['Mouse',p.mouse],['Mousepad',p.mousepad]]);
  const screen=pcStats('Görüntü',[['Çözünürlük',p.resolution],['En-boy / ölçek',p.aspect_ratio],['Yenileme hızı',hz(p.refresh_rate)],['Ölçekleme',p.scaling_mode],['Parlaklık',p.brightness]]);
  const model=pcStats('Viewmodel',[['FOV',p.viewmodel_fov],['X konumu',p.viewmodel_offset_x],['Y konumu',p.viewmodel_offset_y],['Z konumu',p.viewmodel_offset_z],['Silah eli',typeof p.left_handed==='boolean'?(p.left_handed?'Sol':'Sağ'):'']]);
  $('configProfile').innerHTML=`<article class="pc-detail">
    <div class="pc-top"><section class="pc-id">
      <div class="pc-cover">${pcPhoto(name,t)}${teamLogoImage(t)}</div>
      <div class="pc-details"><h2 data-no-translate>${esc(name)}</h2><p data-no-translate>${esc(displayTeam)}${p.role?' · '+esc(p.role):''}</p>
      <div class="pc-actions">${favoriteButton(name,displayTeam)}${file?`<a href="${esc(file.file)}" download>CFG indir ↓</a>`:''}</div></div></section>
      ${pcPreview(p)||'<div class="pc-empty">Bu oyuncunun crosshair’i henüz yok.</div>'}</div>
    <div class="pc-stats">${aim}${screen}${model}</div>
    ${commands.length?`<details class="pc-commands"><summary>CFG · ${commands.length}</summary><pre data-no-translate dir="ltr"><code>${commands.map(esc).join('\n')}</code></pre></details>`:''}
    <footer class="pc-links">${[...links].map(([url,label])=>`<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label)} ↗</a>`).join('')}<span data-no-translate>${esc(pcTime(p.source_updated||p.source_checked||''))}</span></footer></article>`;
  setConfigView('profile');$('configBackPlayers').focus({preventScroll:true});
}
// Every step gets its own place in the browser history, so the phone's back button walks back through them.
function goConfig(rest,data={}){VantapNav.view(rest,{...data,up:1})}
function goConfigTeam(team){goConfig('team/'+configKey(team));openConfigTeam(team)}
function goConfigPlayer(name,team){const from=pcReturnView();goConfig('player/'+configKey(name),{name,team,from});renderConfigPlayer(name,team)}
window.addEventListener('clone:route',async event=>{
  const {tab,rest,data}=event.detail;if(tab!=='configs')return;
  await loadProConfigs();
  if(!proConfigLoaded||VantapNav.inside('configs')!==rest)return;
  const [kind,id]=rest.split('/'),focus=pcFocus;
  const team=kind==='team'&&proTeams.find(t=>configKey(t.name)===id);
  const home=kind==='player'&&proTeams.find(t=>t.players.some(n=>configKey(n)===id));
  if(team)openConfigTeam(team.name);
  else if(kind==='player'&&(data.name||home))renderConfigPlayer(data.name||home.players.find(n=>configKey(n)===id),data.team||home.name,undefined,data.from||'teams');
  else if(kind==='saved'){renderFavoriteConfigs();setConfigView('favorites')}
  else setConfigView('teams');
  if(kind!=='player'&&focus?.isConnected&&focus.offsetParent)focus.focus({preventScroll:true});
});
async function rankingSource(){
  try{
    const r=await fetch('/api/rankings',{cache:'no-store',signal:AbortSignal.timeout(4500)});
    const data=r.ok&&await r.json();
    if(Array.isArray(data?.teams)&&data.teams.length)return {ok:true,json:async()=>data};
  }catch{}
  return fetch('/static/pro-teams.json');
}
async function loadProConfigs(){
  if(proConfigLoaded)return;
  $('configStatus').innerHTML='<div class="skeleton skeleton-row" aria-label="Oyuncu verileri yükleniyor"></div>';
  $('configTeamsGrid').innerHTML='<div class="skeleton pc-club"></div>'.repeat(10);
  const local=async(name,fallback)=>{
    try{const r=await fetch('/static/'+name+'.json',{cache:'no-cache'});if(r.ok)return await r.json()}catch{}
    return fallback;
  };
  try{
    const [data,response,files,photos]=await Promise.all([
      api('/api/pro-configs',{signal:AbortSignal.timeout(8000)}).catch(()=>null),
      rankingSource(),local('player-config-index',[]),local('player-photo-index',[])
    ]);
    if(!response.ok)throw new Error('Takım listesi yüklenemedi.');
    const ranking=await response.json();
    rankingMeta=ranking;
    proTeams=ranking.teams.filter(t=>typeof t.name==='string'&&Array.isArray(t.players)&&t.players.length>0);
    if(!proTeams.length)throw new Error('Takım listesi boş. Sayfayı yenileyip tekrar dene.');
    const bundled=data?.items?.length&&!data.fallback?{}:await local('pro_players',{});
    proConfigItems=mergeProConfigItems(data?.items,bundled.players);
    playerConfigFiles=files;playerPhotoFiles=photos;
    renderConfigTeams();proConfigLoaded=true;
    const people=proTeams.flatMap(t=>t.players);
    const date=pcTime(ranking.ranking_date);
    $('configStatus').innerHTML=`<a href="${esc(ranking.source_url)}" target="_blank" rel="noopener noreferrer" ><span>Valve sıralaması</span> · <span data-no-translate>${esc(date)}</span> ↗</a>
      <span>${proTeams.length} <span>takım</span></span><span>${people.length} <span>oyuncu</span></span>`;
  }catch(error){$('configTeamsGrid').innerHTML='';$('configStatus').textContent=error.message}
}
$('appTabs').addEventListener('click',async event=>{const button=event.target.closest('[data-tab]');if(!button)return;const tab=button.dataset.tab;await selectMainTab(tab==='faceit'&&!activeAccountData.faceit_nickname&&activeAccountData.steam_id?'steam':tab);});
$('configSearch').addEventListener('input',renderConfigTeams);
$('pcFilter').onchange=renderConfigTeams;
for(const id of ['pcTeams','pcPlayers'])$(id).onclick=()=>{
  pcView=id==='pcTeams'?'teams':'players';
  if(pcView==='teams')$('configSearch').value='';
  renderConfigTeams();
};
$('pcSaved').onclick=()=>{goConfig('saved');renderFavoriteConfigs();setConfigView('favorites')};
$('configsTab').addEventListener('click',event=>{
  const player=event.target.closest('[data-config-player]');
  if(player)goConfigPlayer(player.dataset.configPlayer,player.dataset.favoriteTeam);
  const team=event.target.closest('[data-config-team]');
  if(team)goConfigTeam(team.dataset.configTeam);
  const switcher=event.target.closest('[data-bg],[data-zoom]');
  if(!switcher)return;
  const box=switcher.closest('.pc-stage');
  if(switcher.dataset.bg)box.dataset.scene=switcher.dataset.bg;
  else box.dataset.mag=switcher.dataset.zoom;
  for(const btn of switcher.parentElement.children)btn.setAttribute('aria-pressed',String(btn===switcher));
});
$('configProfile').addEventListener('click',async event=>{const button=event.target.closest('[data-copy-crosshair]');if(!button)return;try{await navigator.clipboard.writeText(button.dataset.copyCrosshair);button.textContent='Kopyalandı';setTimeout(()=>button.textContent='Kodu kopyala',1500);}catch{getSelection().selectAllChildren(button.previousElementSibling);button.textContent='Kopyalanamadı';}});
function setConfigView(view){$('configsTab').dataset.view=view;window.scrollTo({top:0,behavior:'instant'});$('configTeamsView').hidden=view!=='teams';$('configPlayersView').hidden=view!=='players';$('configProfileView').hidden=view!=='profile';$('configFavoritesView').hidden=view!=='favorites'}
async function selectMainTab(target){
  const selected=typeof target==='string'?target:(target?'configs':'faceit');
  const panels={esports:$('esportsTab'),training:$('trainingTab'),tactics:$('tacticsTab'),servers:$('serversTab'),faceit:$('faceitTab'),steam:$('steamTab'),configs:$('configsTab'),lineups:$('lineupsTab'),studio:$('studioTab'),settings:$('settingsTab')};
  if(!panels[selected])return;
  const wasHidden=panels[selected].hidden;
  Object.entries(panels).forEach(([name,panel])=>{if(panel)panel.hidden=name!==selected;});
  window.VantapNav.tab(selected);
  if(wasHidden)window.scrollTo({top:0,behavior:'instant'});
  if(selected==='training')await window.loadTraining?.();
  if(selected==='servers')await window.loadServerDirectory?.();
  if(selected==='configs')await loadProConfigs();
  if(selected==='settings')window.renderPlayerCenter?.();
  if(selected==='steam')await loadSteamProfile();
  if(selected==='faceit'&&activeAccountData.faceit_nickname&&!$('results').hasChildNodes())await loadProfile(activeAccountData.faceit_nickname);
}function closeProfileMenu(){const menu=$('profileDropdown');menu.classList.remove('is-open');$('profileMenuButton').setAttribute('aria-expanded','false');setTimeout(()=>{if(!menu.classList.contains('is-open'))menu.hidden=true;},150)}
$('profileMenuButton').addEventListener('click',()=>{const menu=$('profileDropdown'),open=menu.hidden;menu.hidden=!open;$('profileMenuButton').setAttribute('aria-expanded',String(open));requestAnimationFrame(()=>menu.classList.toggle('is-open',open));});
$('profileDropdown').addEventListener('click',async event=>{
  const favorite=event.target.closest('[data-toggle-favorite]');if(favorite){favorite.disabled=true;try{const saved=await toggleFavoriteConfig(favorite.dataset.favoriteName,favorite.dataset.favoriteTeam);updateFavoriteButton(favorite,saved)}catch(error){accountMessage('Favori kaydedilemedi: '+error.message,'error')}finally{favorite.disabled=false}return;}
  const item=event.target.closest('[data-profile-menu]');if(!item)return;const action=item.dataset.profileMenu;
  closeProfileMenu();
  if(action==='settings'||action==='saved'){await selectMainTab('settings');if(action==='saved')$('savedTitle').scrollIntoView({block:'center'});}
});
$('configProfile').addEventListener('click',async event=>{const favorite=event.target.closest('[data-toggle-favorite]');if(!favorite)return;favorite.disabled=true;try{const saved=await toggleFavoriteConfig(favorite.dataset.favoriteName,favorite.dataset.favoriteTeam);updateFavoriteButton(favorite,saved)}catch(error){accountMessage('Favori kaydedilemedi: '+error.message,'error')}finally{favorite.disabled=false}});
$('configFavoritesGrid').addEventListener('click',event=>{const item=event.target.closest('[data-favorite-config]');if(item)goConfigPlayer(item.dataset.favoriteConfig,item.dataset.favoriteTeam)});
const pcBack=()=>VantapNav.up(1,()=>{VantapNav.view('',{},true);setConfigView('teams')});
for(const id of ['configBackFavorites','configBackTeams','configBackPlayers'])$(id).addEventListener('click',pcBack);
document.addEventListener('click',event=>{if(!$('profileWidget').contains(event.target))closeProfileMenu();});
document.addEventListener('keydown',event=>{if(event.key==='Escape'){closeProfileMenu();closeAuthModal();}});
const authTitles={login:'Giriş yap',register:'Kayıt ol',forgot:'Parolanı yenile',reset:'Yeni parola belirle'};
function setAuthMode(mode){
  const register=mode==='register',plain=mode==='login'||register;
  for(const name in authTitles)$(name+'Panel').hidden=name!==mode;
  for(const part of [document.querySelector('.auth-dialog .steam-login-btn'),$('authNote'),$('authDivider')])part.hidden=!plain;
  $('authDialogTitle').textContent=authTitles[mode];
  $('authSteamText').textContent=register?'Steam ile kayıt ol':'Steam ile Giriş Yap';
  accountMessage('');
}
let authReturnFocus=null;
let authCloseTimer=null;
let authOpenFrame=null;
let authFocusTimer=null;
const authFirst=mode=>$(mode+'Panel').querySelector('input,.auth-second');
function openAuthModal(mode='login'){
  clearTimeout(authCloseTimer);
  cancelAnimationFrame(authOpenFrame);
  clearTimeout(authFocusTimer);
  authReturnFocus=document.activeElement;
  $('authModal').hidden=false;
  document.body.classList.add('auth-modal-open');
  setAuthMode(mode);
  authOpenFrame=requestAnimationFrame(()=>$('authModal').classList.add('is-open'));
  authFocusTimer=setTimeout(()=>authFirst(mode)?.focus({preventScroll:true}),80);
}
function closeAuthModal(){
  const modal=$('authModal');
  if(!modal||modal.hidden)return;
  cancelAnimationFrame(authOpenFrame);
  clearTimeout(authFocusTimer);
  clearTimeout(authCloseTimer);
  modal.classList.remove('is-open');
  document.body.classList.remove('auth-modal-open');
  authCloseTimer=setTimeout(()=>{if(modal.classList.contains('is-open'))return;modal.hidden=true;if(authReturnFocus?.focus)authReturnFocus.focus();},180);
}
document.querySelectorAll('[data-auth-open]').forEach(button=>button.addEventListener('click',()=>openAuthModal(button.dataset.authOpen)));
document.querySelectorAll('[data-auth-mode]').forEach(button=>button.addEventListener('click',()=>{
  setAuthMode(button.dataset.authMode);
  document.querySelector('.auth-dialog').scrollTop=0;
  authFirst(button.dataset.authMode)?.focus({preventScroll:true});
}));
document.querySelectorAll('[data-auth-close]').forEach(button=>button.addEventListener('click',closeAuthModal));
function setProfileAvatar(url){
  const image=$('profileWidgetAvatar');
  if(url)image.src=url;else image.removeAttribute('src');
  image.hidden=!url;
  $('profileWidgetInitials').hidden=Boolean(url);
}

async function setAccountState(data,openSavedProfile=false){
  const prior=activeAccountData;
  const loggedIn=Boolean(data?.authenticated);
  activeAccountData=loggedIn?data:{};
  window.activeAccountData=activeAccountData;
  $('landingPage').hidden=loggedIn;
  $('authActions').hidden=loggedIn;
  $('profileWidget').hidden=!loggedIn;
  $('appTabs').hidden=!loggedIn;
  $('portalWatermark').hidden=!loggedIn;
  const newSession=!loggedIn||prior.account_id!==data.account_id;
  if(newSession){
    $('inlineFaceit').reset();$('inlineFeedback').textContent='';
    favoriteConfigs=[];favoriteOwner='';renderFavoriteConfigs();
    $('steamDisconnectForm').reset();$('steamDisconnectForm').hidden=true;
    $('steamDisconnectToggle').setAttribute('aria-expanded','false');
    showSteamConnect(false);
    closeSecurityForms();securityMessage('');
    for(const panel of document.querySelectorAll('.tab-panel'))panel.hidden=true;
    document.getElementById('steamPerformanceLab')?.remove();
  }
  if(newSession||prior.faceit_nickname!==data.faceit_nickname){
    faceitRequest++;activePlayerId=null;
    $('results').replaceChildren();$('error').textContent='';$('status').textContent='';
  }
  if(newSession||prior.steam_id!==data.steam_id){
    steamRequest++;
    $('steamResults').replaceChildren();$('steamStatus').textContent='';
  }
  if(!loggedIn){
    setProfileAvatar(null);favoriteConfigs=[];favoriteOwner='';renderFavoriteConfigs();closeProfileMenu();
    window.dispatchEvent(new Event('clone:account-changed'));
    return;
  }
  closeAuthModal();
  $('profileMenuAccount').textContent=data.username||'';
  $('profileMenuSteam').textContent=data.steam_id?`Steam · ${data.steam_persona_name||data.steam_id}`:'';
  $('profileMenuFaceit').textContent=data.faceit_nickname?`FACEIT · ${data.faceit_nickname}`:'';
  $('profileWidgetName').textContent=data.steam_persona_name||data.faceit_nickname||data.username||'';
  $('profileWidgetInitials').textContent=String(data.username||'VG').slice(0,2).toUpperCase();
  if(newSession||prior.steam_id!==data.steam_id||prior.faceit_nickname!==data.faceit_nickname)setProfileAvatar(data.steam_avatar_url);
  $('savedFaceitNickname').value=data.faceit_nickname||'';
  $('faceitEmpty').hidden=Boolean(data.faceit_nickname);
  $('faceitRefresh').hidden=!data.faceit_nickname;
  $('steamNotConnected').hidden=Boolean(data.steam_id);
  $('steamRefresh').hidden=!data.steam_id;
  $('steamConnectSetting').hidden=Boolean(data.steam_id);
  if(data.steam_id)showSteamConnect(false);
  $('steamDisconnectToggle').hidden=!data.steam_id;
  $('faceitDisconnect').hidden=!data.faceit_nickname;
  $('faceitEdit').hidden=!data.faceit_nickname;
  $('faceitEdit').setAttribute('aria-expanded','false');
  $('faceitLinkForm').hidden=Boolean(data.faceit_nickname);
  $('steamReplacementLabel').hidden=!data.steam_only_login;
  const steamForm=$('steamDisconnectForm');
  steamForm.elements.username.required=Boolean(data.steam_only_login);
  steamForm.elements.username.disabled=!data.steam_only_login;
  steamForm.elements.password.autocomplete=data.steam_only_login?'new-password':'current-password';
  $('steamPasswordLabel').textContent=data.steam_only_login?'Yeni Vantap parolan':'Vantap parolan';
  $('steamDisconnectCopy').textContent=data.steam_only_login?'Önce Vantap giriş bilgilerini belirle. Böylece Steam bağlantısını kaldırdıktan sonra hesabına erişebilirsin.':'Parolanı doğrula. Steam maç takibi de durdurulacak.';
  $('passwordRow').hidden=Boolean(data.steam_only_login);
  $('passwordForm').elements.username.value=data.username||'';
  $('settingsEmail').textContent=!data.email?'Henüz eklemedin.':data.email;
  $('settingsEmail').toggleAttribute('data-no-translate',Boolean(data.email));
  $('emailToggle').textContent=data.email?'Değiştir':'Ekle';
  const unproven=Boolean(data.email&&!data.email_verified&&data.mail_service);
  $('emailProof').hidden=$('emailProofSend').hidden=!unproven;
  $('emailForm').elements.email.value=data.email||'';
  $('emailForm').elements.mail.checked=Boolean(data.mail);
  $('deletePasswordLabel').hidden=Boolean(data.steam_only_login);
  $('deleteForm').elements.password.required=!data.steam_only_login;
  const persistenceNote=$('accountPersistenceNote');
  persistenceNote.hidden=Boolean(data.persistent_storage);
  persistenceNote.textContent=data.persistent_storage?'':'Sunucuda kalıcı depolama etkin değil. Hesap değişiklikleri yeniden başlatmada kaybolabilir.';
  window.renderPlayerCenter?.();
  window.dispatchEvent(new Event('clone:account-changed'));
  if(newSession||openSavedProfile)await window.VantapNav.open(data.faceit_nickname?'faceit':data.steam_id?'steam':'lineups');
  try{await syncAccountFavorites();if(activeAccountData===data)window.renderPlayerCenter?.()}
  catch(error){if(activeAccountData===data){favoriteConfigs=readLocalFavorites(favoritesCacheKey(data.account_id));renderFavoriteConfigs();accountMessage('Favoriler eşitlenemedi: '+error.message,'error')}}
}
function securityMessage(text,type=''){const el=$('securityMessage');el.textContent=text;el.className='profile-message'+(type?' '+type:'')}
function closeSecurityForms(){
  for(const name of ['email','password','logoutAll','delete']){
    $(name+'Form').hidden=true;$(name+'Toggle').setAttribute('aria-expanded','false');
    for(const input of $(name+'Form').querySelectorAll('[type=password]'))input.value='';
  }
  $('emailForm').elements.email.value=activeAccountData?.email||'';
  $('emailForm').elements.mail.checked=Boolean(activeAccountData?.mail);
  askForPassword();
}
function accountMessage(text,type=''){
  const el=$('authMessage');el.textContent=text;el.className='account-message'+(type?' '+type:'');const profile=$('profileMessage');profile.textContent=text;profile.className='profile-message'+(type?' '+type:'');
}
async function restoreAccount(){
  try{
    const data=await api('/api/account');
    const params=new URLSearchParams(location.search),steamResult=params.get('steam_login'),reason=params.get('reason');
    const proof=data.authenticated&&steamResult==='success'&&await spendWaitingLink();
    if(data.authenticated&&(steamResult==='success')&&goOn())return;
    if(proof)await showProof(proof);
    else{await setAccountState(data,true);await followLink(data)}
    if(steamResult==='success'||steamResult==='linked'){
      if(steamResult==='linked'){await selectMainTab('settings');accountMessage('Steam hesabı bağlandı.','success');}
      history.replaceState({},'',location.pathname+location.hash);
    }else if(steamResult==='error'){
      const messages={state:'Steam giriş doğrulaması başarısız oldu. Lütfen tekrar dene.',expired:'Steam giriş isteğinin süresi doldu. Tekrar dene.',cancelled:'Steam girişi iptal edildi.',setup:'Steam girişi için sunucu adresi yapılandırılmamış.',return:'Steam dönüş adresi doğrulanamadı.',identity:'Steam hesabı doğrulanamadı.',verify:'Steam doğrulama sunucusuna erişilemedi.',already_linked:'Bu Steam hesabı başka bir Vantap hesabına bağlı.',unknown:'Bu Steam hesabına bağlı bir Vantap hesabı yok. Steam ile kayıt olabilirsin.'};
      if(data.authenticated)await selectMainTab('settings');else openAuthModal('login');accountMessage(messages[reason]||'Steam ile giriş tamamlanamadı. Tekrar dene.','error');history.replaceState({},'',location.pathname+location.hash);
    }
  }catch(e){accountMessage('Hesap bilgisi alınamadı: '+e.message,'error');}
}async function submitAuth(form,path){
  const button=form.querySelector('button[type="submit"]'),body=Object.fromEntries(new FormData(form).entries());
  if('repeat_password' in body){
    if(body.repeat_password!==body.password){accountMessage('Parolalar aynı değil.','error');form.elements.repeat_password.focus();return}
    delete body.repeat_password;
    for(const name of ['terms','mail'])body[name]=Boolean(form.elements[name]?.checked);
    body.lang=siteLanguage();
  }
  button.disabled=true;accountMessage('Hesabın kontrol ediliyor…');
  try{
    const data=await api(path,{method:'POST',body:JSON.stringify(body)});
    accountMessage(path.endsWith('/register')?'Yeni hesap oluşturuldu.':'Giriş başarılı.','success');
    form.reset();
    const proof=await spendWaitingLink();
    if(goOn())return;
    if(proof)await showProof(proof);else await setAccountState(data,true);
  }catch(e){accountMessage(e.message,'error');}
  finally{button.disabled=false;}
}
const siteLanguage=()=>document.documentElement.lang||'tr';
// The Plus page sends visitors here to sign in and wants them back afterwards.
function goOn(){
  let to;try{to=sessionStorage.getItem('vantap-next');sessionStorage.removeItem('vantap-next')}catch{}
  if(to==='/plus')location.href=to;
  return to==='/plus';
}
// One-time links from our mails: /#reset=… and /#verify=…
let resetToken='';
async function followLink(data){
  const [,kind,token]=location.hash.match(/^#(reset|verify|login)(?:=([\w-]+))?$/)||[];
  if(!kind)return;
  history.replaceState({},'',location.pathname);
  if(kind==='login'){if(!data.authenticated)openAuthModal('login');return}
  if(kind==='reset'){resetToken=token||'';openAuthModal('reset');return}
  if(data.authenticated)return showProof(await spendLink(token));
  // Only the account itself may confirm its address, so the link waits for the sign-in, also through Steam.
  waitingLink=token;
  try{sessionStorage.setItem('vantap-verify',token)}catch{}
  openAuthModal('login');accountMessage('Adresini onaylamak için hesabına giriş yap.');
}
let waitingLink='';
async function spendLink(token){
  try{await api('/api/account/verify',{method:'POST',body:JSON.stringify({token})});return ['E-posta adresin onaylandı.','success']}
  catch(error){return [error.message,'error']}
}
// Right after the sign-in and before anything is drawn, because opening a section may take long.
async function spendWaitingLink(){
  let token=waitingLink;waitingLink='';
  try{token=token||sessionStorage.getItem('vantap-verify');sessionStorage.removeItem('vantap-verify')}catch{}
  return token?spendLink(token):null;
}
async function showProof(message){
  await setAccountState(await api('/api/account'));await selectMainTab('settings');securityMessage(...message);
}
function steamMetric(label,value,suffix=''){
  const shown=value===null||value===undefined?'—':String(value)+suffix;
  return `<article class="steam-metric"><span>${esc(label)}</span><b>${esc(shown)}</b></article>`;
}
function renderSteamProfile(data){
  const profile=data.steam||{},cs2=data.cs2||{};
  const fmt=new Intl.NumberFormat(document.documentElement.lang||'tr');
  const hours=value=>{
    const minutes=PerformanceModel.num(value);
    if(minutes==null||minutes<0)return '—';
    const unit=(n,key)=>new Intl.NumberFormat(fmt.resolvedOptions().locale,{style:'unit',unit:key,unitDisplay:'short'}).format(n);
    return unit(Math.floor(minutes/60),'hour')+' '+unit(Math.floor(minutes%60),'minute');
  };
  const name=profile.persona_name||'Steam';
  const photo=/^https:\/\//i.test(profile.avatar_url||'')?'<img src="'+esc(profile.avatar_url)+'" alt="" data-img-error="hide">':'';
  const link=/^https:\/\/steamcommunity\.com\//i.test(profile.profile_url||'')?'<a href="'+esc(profile.profile_url)+'" target="_blank" rel="noopener noreferrer">Steam profilini aç ↗</a>':'';
  const stats=cs2.stats||[];
  const labels={total_kills:'Kills',total_deaths:'Deaths',total_rounds_played:'Round sayısı',total_kills_headshot:'Headshots',total_damage_done:'Damage',total_mvps:'MVP'};
  const values=Object.fromEntries(stats.map(item=>[item.name,item.value]));
  const primary=Object.keys(labels).filter(k=>PerformanceModel.num(values[k])!=null).map(k=>steamMetric(labels[k],fmt.format(values[k]))).join('');
  const rows=stats.map(item=>`<div><span>${esc(String(item.name).replaceAll('_',' '))}</span><b>${esc(typeof item.value==='number'?fmt.format(item.value):item.value)}</b></div>`).join('');
  $('steamResults').innerHTML=`
    <section class="cs-identity">
      <div class="cs-avatar"><span aria-hidden="true">${esc(name.slice(0,2).toUpperCase())}</span>${photo}</div>
      <div><h2 data-no-translate>${esc(name)}</h2>${link}</div>
      <dl><div><dt>Toplam CS2 süresi</dt><dd dir="ltr">${hours(cs2.playtime_minutes)}</dd></div>
          <div><dt>Son 2 haftada</dt><dd dir="ltr">${hours(cs2.recent_playtime_minutes)}</dd></div></dl>
    <details class="cs-library"><summary><span>Steam oyun istatistiği</span><b>${stats.length||'—'}</b></summary>
      ${primary?'<div class="steam-metrics">'+primary+'</div>':''}
      ${rows?'<div class="cs-stat-list" tabindex="0">'+rows+'</div>':'<p>Steam bu profil için herkese açık CS2 oyun istatistiği döndürmedi.</p>'}
      <p>${esc(data.source||'Steam Web API')} · ${esc(data.privacy_note)}</p>
    </details></section>
    ${data.unavailable_sources?.length?'<p class="notice">Steam gizlilik ayarları veya geçici erişim sorunları bazı alanları etkileyebilir.</p>':''}`;
}
async function loadSteamProfile(){
  const request=++steamRequest;
  if(!activeAccountData.steam_id)return;
  $('steamStatus').className='provider-status';
  $('steamStatus').innerHTML='<div class="skeleton-stack" aria-label="Steam verisi yükleniyor"><i class="skeleton skeleton-row"></i><i class="skeleton skeleton-row"></i></div>';
  try{
    const data=await api('/api/steam/profile');
    if(request!==steamRequest)return;
    renderSteamProfile(data);$('steamStatus').textContent='';
  }catch(error){
    if(request!==steamRequest)return;
    $('steamStatus').textContent=error.message;$('steamStatus').className='error';
  }
}
$('steamRefresh').addEventListener('click',()=>{
  loadSteamProfile();
  window.dispatchEvent(new Event('clone:tracking-refresh'));
});
$('faceitRefresh').addEventListener('click',()=>loadProfile(activeAccountData.faceit_nickname));
document.querySelectorAll('[data-open-connections]').forEach(button=>button.addEventListener('click',async()=>{
  await selectMainTab('settings');
  $('connectionsTitle').scrollIntoView({block:'start'});
  (button.closest('#steamTab')?$('steamConnectSetting'):$('savedFaceitNickname')).focus({preventScroll:true});
}));
$('loginForm').addEventListener('submit',e=>{e.preventDefault();submitAuth(e.currentTarget,'/api/account/login');});
$('registerForm').addEventListener('submit',e=>{e.preventDefault();submitAuth(e.currentTarget,'/api/account/register');});
$('forgotForm')?.addEventListener('submit',async event=>{
  event.preventDefault();
  const form=event.currentTarget,button=form.querySelector('button');
  button.disabled=true;
  try{
    await api('/api/account/forgot',{method:'POST',body:JSON.stringify({name:form.elements.name.value.trim(),lang:siteLanguage()})});
    form.reset();
    accountMessage('Bu bilgiyle bir hesap varsa mail yola çıktı. Gelmezse spam klasörüne de bak.','success');
  }catch(error){accountMessage(error.message,'error')}
  finally{button.disabled=false}
});
$('resetForm').addEventListener('submit',async event=>{
  event.preventDefault();
  const form=event.currentTarget,button=form.querySelector('button'),fields=form.elements;
  if(fields.password.value!==fields.repeat_password.value){accountMessage('Parolalar aynı değil.','error');fields.repeat_password.focus();return}
  button.disabled=true;
  try{
    const data=await api('/api/account/reset',{method:'POST',body:JSON.stringify({token:resetToken,password:fields.password.value,lang:siteLanguage()})});
    form.reset();resetToken='';
    await setAccountState(data,true);await selectMainTab('settings');
    securityMessage(data.steam_removed?'Yeni parolan kaydedildi. Adresin ilk kez onaylandığı için Steam bağlantısı kaldırıldı, buradan yeniden bağlayabilirsin.':'Yeni parolan kaydedildi. Diğer cihazlardaki oturumlar kapatıldı.','success');
  }catch(error){accountMessage(error.message,'error')}
  finally{button.disabled=false}
});
async function saveFaceitProfile(event){
  event.preventDefault();
  const form=event.currentTarget,inline=form.id==='inlineFaceit';
  const button=form.querySelector('button[type="submit"]');
  const owner=activeAccountData.account_id;
  const notify=(message,kind)=>{if(inline)$('inlineFeedback').textContent=message;else accountMessage(message,kind)};
  button.disabled=true;
  notify('FACEIT profili aranıyor…');
  try{
    const nickname=form.elements.nickname.value.trim();
    const data=await api('/api/account/faceit',{method:'POST',body:JSON.stringify({nickname})});
    if(!activeAccountData.authenticated||owner!==activeAccountData.account_id)return;
    await setAccountState({...activeAccountData,faceit_nickname:data.faceit_nickname,persistent_storage:data.persistent_storage});
    if(inline){
      form.reset();
      notify('');
      if(!$('faceitTab').hidden&&activeAccountData.account_id===owner)await selectMainTab('faceit');
    }else notify('FACEIT hesabın kaydedildi. Analizin FACEIT Analiz sayfasında.','success');
  }catch(error){if(activeAccountData.account_id===owner)notify(error.message,'error')}
  finally{button.disabled=false}
}
$('faceitLinkForm').addEventListener('submit',saveFaceitProfile);
$('inlineFaceit').addEventListener('submit',saveFaceitProfile);
$('faceitEdit').addEventListener('click',event=>{
  const form=$('faceitLinkForm');
  form.hidden=!form.hidden;
  event.currentTarget.setAttribute('aria-expanded',String(!form.hidden));
  if(!form.hidden)$('savedFaceitNickname').select();
});
$('settingsLogout').addEventListener('click',()=>$('logoutButton').click());
$('faceitDisconnect').addEventListener('click',async event=>{
  const button=event.currentTarget;
  button.disabled=true;
  try{
    const data=await api('/api/account/faceit',{method:'DELETE'});
    await setAccountState(data);
    accountMessage('FACEIT bağlantısı kaldırıldı.','success');
    $('savedFaceitNickname').focus();
  }catch(error){accountMessage(error.message,'error')}
  finally{button.disabled=false}
});
// A connected Steam account opens this one from then on, so it needs the password.
function showSteamConnect(open){
  const form=$('steamConnectForm');
  form.reset();form.hidden=!open;
  $('steamConnectSetting').setAttribute('aria-expanded',String(open));
  if(open)form.elements.password.focus();
}
$('steamConnectSetting').addEventListener('click',()=>showSteamConnect($('steamConnectForm').hidden));
$('steamConnectForm').addEventListener('submit',async event=>{
  event.preventDefault();
  const form=event.currentTarget,button=form.querySelector('button');
  button.disabled=true;
  try{location.href=(await api('/api/auth/steam/link',{method:'POST',body:JSON.stringify({password:form.elements.password.value})})).url}
  catch(error){accountMessage(error.message,'error');button.disabled=false}
});
window.addEventListener('pageshow',()=>{$('steamConnectForm').querySelector('button').disabled=false});
$('steamDisconnectToggle').addEventListener('click',event=>{
  const form=$('steamDisconnectForm');
  form.hidden=!form.hidden;
  event.currentTarget.setAttribute('aria-expanded',String(!form.hidden));
  if(form.hidden)form.reset();else form.elements[activeAccountData.steam_only_login?'username':'password'].focus();
});
$('steamDisconnectForm').addEventListener('submit',async event=>{
  event.preventDefault();
  const form=event.currentTarget,button=form.querySelector('button');
  button.disabled=true;
  try{
    const data=await api('/api/account/steam/disconnect',{method:'POST',body:JSON.stringify(Object.fromEntries(new FormData(form)))});
    form.reset();form.hidden=true;
    $('steamDisconnectToggle').setAttribute('aria-expanded','false');
    await setAccountState(data);
    accountMessage('Steam bağlantısı kaldırıldı ve otomatik takip durduruldu.','success');
    $('steamConnectSetting').focus();
  }catch(error){accountMessage(error.message,'error')}
  finally{button.disabled=false}
});
for(const name of ['email','password','logoutAll','delete'])$(name+'Toggle').addEventListener('click',event=>{
  const open=$(name+'Form').hidden;
  closeSecurityForms();securityMessage('');
  if(!open)return;
  $(name+'Form').hidden=false;event.currentTarget.setAttribute('aria-expanded','true');
  $(name+'Form').querySelector('label:not([hidden]) input,button').focus();
});
// A new address can renew the password, so the change needs the old one.
$('emailForm').elements.email.addEventListener('input',askForPassword);
function askForPassword(){
  const fields=$('emailForm').elements,ask=!activeAccountData.steam_only_login&&fields.email.value.trim().toLowerCase()!==(activeAccountData.email||'');
  $('emailPasswordLabel').hidden=!ask;fields.password.required=ask;if(!ask)fields.password.value='';
}
$('emailProofSend').addEventListener('click',async event=>{
  const button=event.currentTarget;button.disabled=true;
  try{await api('/api/account/verify/send',{method:'POST',body:JSON.stringify({lang:siteLanguage()})});securityMessage('Onay maili gönderildi.','success')}
  catch(error){securityMessage(error.message,'error')}
  finally{button.disabled=false}
});
$('emailForm').addEventListener('submit',async event=>{
  event.preventDefault();
  const form=event.currentTarget,button=form.querySelector('button'),fields=form.elements,owner=activeAccountData.account_id;
  if(fields.mail.checked&&!fields.email.value.trim()){securityMessage('Geçerli bir e-posta adresi gir.','error');fields.email.focus();return}
  button.disabled=true;
  try{
    const data=await api('/api/account/email',{method:'POST',body:JSON.stringify({email:fields.email.value.trim(),mail:fields.mail.checked,password:fields.password.value||null,lang:siteLanguage()})});
    if(owner!==activeAccountData.account_id)return;
    closeSecurityForms();
    await setAccountState(data);
    securityMessage('E-posta ayarın kaydedildi.','success');
    $('emailToggle').focus();
  }catch(error){if(owner===activeAccountData.account_id)securityMessage(error.message,'error')}
  finally{button.disabled=false}
});
$('deleteForm').addEventListener('submit',async event=>{
  event.preventDefault();
  const form=event.currentTarget,button=form.querySelector('button'),steam=activeAccountData.steam_only_login;
  button.disabled=true;
  try{
    const data=await api('/api/account/delete',{method:'POST',body:JSON.stringify({confirm:true,...(steam?{}:{password:form.elements.password.value})})});
    closeSecurityForms();
    await setAccountState(data);
  }catch(error){securityMessage(error.message,'error')}
  finally{button.disabled=false}
});
$('passwordForm').addEventListener('submit',async event=>{
  event.preventDefault();
  const form=event.currentTarget,button=form.querySelector('button'),fields=form.elements,owner=activeAccountData.account_id;
  if(fields.new_password.value!==fields.repeat_password.value){securityMessage('Yeni parolalar aynı değil.','error');fields.repeat_password.focus();return}
  button.disabled=true;
  try{
    await api('/api/account/password',{method:'POST',body:JSON.stringify({current_password:fields.current_password.value,new_password:fields.new_password.value,lang:siteLanguage()})});
    if(owner!==activeAccountData.account_id)return;
    closeSecurityForms();
    securityMessage('Parolan değişti. Diğer cihazlardaki oturumlar kapatıldı.','success');
    $('passwordToggle').focus();
  }catch(error){if(owner===activeAccountData.account_id)securityMessage(error.message,'error')}
  finally{button.disabled=false}
});
$('logoutAllForm').addEventListener('submit',async event=>{
  event.preventDefault();
  const button=event.currentTarget.querySelector('button');
  button.disabled=true;
  try{await setAccountState(await api('/api/account/logout-all',{method:'POST'}));accountMessage('Tüm cihazlarda oturum kapatıldı.')}
  catch(error){securityMessage(error.message,'error')}
  finally{button.disabled=false}
});
$('logoutButton').addEventListener('click',async()=>{
  try{await api('/api/account/logout',{method:'POST'});await setAccountState({authenticated:false});accountMessage('Oturum kapatıldı.');}
  catch(e){accountMessage(e.message,'error');}
});
const lineupScene=$('lineupScene');
const lineupHand=document.querySelector('.lineup-hand');
const lineupGrenade=document.querySelector('.lineup-grenade');
const lineupResult=document.querySelector('.lineup-result');
const lineupCopy=$('lineupCopy');
const lineupStageLabel=$('lineupStageLabel');
const smokeCanvas=$('smokeCanvas');
const smokeContext=smokeCanvas?.getContext('2d');
const smokeArtwork=new Image();
const guideRevealTargets=[...document.querySelectorAll('.guide-panel-top,.guide-instructions,.guide-video-card,.guide-panel-foot')];
function fitSmokeArtwork(){
  if(!smokeCanvas||!smokeContext||!smokeArtwork.complete||!smokeArtwork.naturalWidth)return;
  const bounds={width:smokeCanvas.clientWidth,height:smokeCanvas.clientHeight},ratio=Math.min(window.devicePixelRatio||1,window.innerWidth<700?1:1.5);
  if(!bounds.width||!bounds.height)return;
  smokeCanvas.width=Math.max(1,Math.round(bounds.width*ratio));smokeCanvas.height=Math.max(1,Math.round(bounds.height*ratio));
  smokeContext.setTransform(ratio,0,0,ratio,0,0);smokeContext.clearRect(0,0,bounds.width,bounds.height);
  const scale=Math.min(bounds.width/smokeArtwork.width,bounds.height/smokeArtwork.height);
  const width=smokeArtwork.width*scale,height=smokeArtwork.height*scale;
  smokeContext.drawImage(smokeArtwork,(bounds.width-width)/2,(bounds.height-height)/2,width,height);
}
function mountLineupMotion(signal){
    const gsap=window.gsap, ScrollTrigger=window.ScrollTrigger;
    const small=window.innerWidth<700;
    smokeArtwork.decoding='async';
    smokeArtwork.addEventListener('load',async()=>{
      try{await smokeArtwork.decode()}catch{}
      if(!signal.aborted)fitSmokeArtwork();
    },{signal});
    fitSmokeArtwork();
    window.addEventListener('resize',fitSmokeArtwork,{passive:true,signal});
    const section=$('lineupFeature');
    const grenadeArtwork=lineupGrenade.querySelector('img');
    const palm=document.createElement('i');
    Object.assign(palm.style,{position:'absolute',left:'74%',top:'38%',width:'1px',height:'1px'});
    lineupHand.append(palm);
    const flight={progress:0};
    const trajectory=$('smoke-trajectory');
    let pathLength=0,geometryKey='';
    function anchor(){const a=palm.getBoundingClientRect(),b=lineupScene.getBoundingClientRect();return {x:a.left-b.left,y:a.top-b.top};}
    function updateFlightPath(){
      const key=[lineupScene.clientWidth,lineupScene.clientHeight,lineupHand.clientWidth,lineupHand.clientHeight].join(':');
      if(key===geometryKey)return;
      // Release pose: -5% translation, -4deg rotation, origin 24% 88%.
      // Compute it independently of GSAP's in-progress hand tween.
      const w=lineupHand.clientWidth,h=lineupHand.clientHeight,r=-4*Math.PI/180;
      const dx=(.74-.24)*w,dy=(.38-.88)*h;
      const release={x:.24*w+Math.cos(r)*dx-Math.sin(r)*dy-.05*w,
        y:lineupScene.clientHeight*1.05-h+.88*h+Math.sin(r)*dx+Math.cos(r)*dy-.05*h};
      const x=release.x/lineupScene.clientWidth*1600,y=release.y/lineupScene.clientHeight*900;
      trajectory.setAttribute('d',`M ${x} ${y} C 420 240 980 184 1580 306 C 1380 310 1110 440 920 630 C 875 676 850 690 840 704`);
      pathLength=trajectory.getTotalLength();geometryKey=key;
    }
    const setX=gsap.quickSetter(lineupGrenade,'x','px'),setY=gsap.quickSetter(lineupGrenade,'y','px');
    const setAlpha=gsap.quickSetter(lineupGrenade,'opacity'),setProgress=gsap.quickSetter($('lineupProgress'),'scaleX');
    function syncGrenade(){
      if(!lineupScene.clientWidth||!lineupScene.clientHeight)return;
      updateFlightPath();
      let point;
      if(flight.progress>0){
        // The visible SVG and grenade share the exact same path, including on resize/reverse scroll.
        const svgPoint=trajectory.getPointAtLength(pathLength*flight.progress);
        const matrix=trajectory.getScreenCTM();
        if(matrix){const screen=new DOMPoint(svgPoint.x,svgPoint.y).matrixTransform(matrix),bounds=lineupScene.getBoundingClientRect();point={x:screen.x-bounds.left,y:screen.y-bounds.top};}
      }
      point ||= anchor();
      setX(point.x); setY(point.y);
      if(flight.progress===0){const alpha=gsap.getProperty(lineupHand,'opacity');setAlpha(alpha);lineupGrenade.style.visibility=alpha?'visible':'hidden';}
    }
    lineupHand.querySelector('img').addEventListener('load',()=>{geometryKey='';syncGrenade();},{once:true,signal});
    window.addEventListener('resize',syncGrenade,{passive:true,signal});
    gsap.set(lineupHand,{xPercent:-76,yPercent:34,rotation:-27,autoAlpha:0});
    gsap.set(lineupGrenade,{left:0,top:0,xPercent:-50,yPercent:-50,x:0,y:0,scale:1,autoAlpha:0,transformOrigin:'50% 50%'});
    gsap.set(smokeCanvas,{visibility:'hidden',opacity:0,scale:.38,transformOrigin:'50% 65%'});
    gsap.set(guideRevealTargets,{autoAlpha:0,y:22,filter:small?'none':'blur(8px)'});
    const controls=section.querySelector('.cl-reel-controls');
    const skip=$('skipThrow'),play=$('playThrow');
    const route=section.querySelector('.trajectory');
    controls.hidden=false;
    function state(done){
      const hadFocus=controls.contains(document.activeElement);
      lineupResult.classList.toggle('guide-ready',done);
      lineupResult.inert=!done;
      skip.hidden=done;play.hidden=!done;
      lineupStageLabel.textContent='Smoke';
      if(hadFocus)(done?play:skip).focus({preventScroll:true});
    }
    state(false);
    const lineupTimeline=gsap.timeline({
      paused:true,
      onUpdate(){syncGrenade();setProgress(this.progress())},
      onComplete(){state(true)}
    });
    lineupTimeline
      .fromTo(route,{autoAlpha:0},{autoAlpha:.8,duration:.25},0)
      .to(lineupHand,{xPercent:-5,yPercent:-5,rotation:-4,autoAlpha:1,duration:.42,ease:'power1.out'},0)
      .to(lineupHand,{xPercent:-95,yPercent:45,rotation:24,autoAlpha:0,duration:.38,ease:'power2.in'},.42)
      .set(lineupGrenade,{autoAlpha:1},.42)
      .to(flight,{progress:1,duration:1.14,ease:'none'},.42)
      .to(grenadeArtwork,{rotation:360,duration:1.14,ease:'none',transformOrigin:'50% 50%'},.42)
      .to(lineupGrenade,{scale:.28,autoAlpha:0,duration:.08},1.56)
      .to(smokeCanvas,{visibility:'visible',opacity:.25,scale:1.2,duration:.54,ease:'power2.out'},1.56)
      .to(lineupCopy,{autoAlpha:0,duration:.2},.48)
      .to(route,{autoAlpha:0,duration:.16},1.52)
      .to(guideRevealTargets,{autoAlpha:1,y:0,filter:small?'none':'blur(0px)',duration:.32,stagger:.05,ease:'power2.out'},1.8);
    setProgress(0);
    const finish=()=>lineupTimeline.progress(1).pause();
    // Keep the multi-megabyte blueprint files out of the initial page load.
    let artLoaded=false;
    function loadArt(){
      if(artLoaded)return;
      artLoaded=true;
      for(const img of section.querySelectorAll('img[data-art]')){
        if(!img.src){img.decoding='async';img.loading='eager';img.src=img.dataset.art}
      }
      if(!smokeArtwork.src)smokeArtwork.src='/static/lineup/smoke-cloud.webp';
    }
    const lazyArt=ScrollTrigger.create({trigger:section,start:'top 148%',once:true,onEnter:loadArt});
    section.classList.add('scrub-ready');
    let held=false, last=false;
    // Native disclosures and font swaps move the scene during touch scrolling.
    // Sample its real viewport position once per frame, including reverse scroll.
    let resizeFrame=0, upstream;
    function scrub(){
      resizeFrame=0;
      const rect=section.getBoundingClientRect();
      const travel=Math.max(1,rect.height-innerHeight*.64);
      const progress=Math.max(0,Math.min(1,(innerHeight*.20-rect.top)/(travel*.94)));
      if(held&&progress>.02)return;
      held=false;
      if(progress>0)loadArt();
      if(lineupTimeline.progress()!==progress)lineupTimeline.progress(progress).pause();
      if(last!==(progress===1)){last=progress===1;state(last)}
    }
    const remeasure=()=>{
      if(!resizeFrame)resizeFrame=requestAnimationFrame(scrub);
    };
    window.addEventListener('scroll',remeasure,{signal,passive:true});
    window.addEventListener('resize',remeasure,{signal,passive:true});
    remeasure();
    if('ResizeObserver' in window){
      upstream=new ResizeObserver(remeasure);
      upstream.observe($('guestWelcome'));
      upstream.observe($('features'));
    }
    skip.addEventListener('click',()=>{held=true;last=true;finish()},{signal});
    play.addEventListener('click',()=>{
      held=false;last=false;
      const start=scrollY+section.getBoundingClientRect().top-innerHeight*.20;
      window.scrollTo({top:Math.floor(start),behavior:'instant'});
      lineupTimeline.pause(0);setProgress(0);state(false);syncGrenade();
    },{signal});
    signal.addEventListener('abort',()=>{
      upstream?.disconnect();cancelAnimationFrame(resizeFrame);
      section.classList.remove('scrub-ready');lazyArt.kill();palm.remove();controls.hidden=true;
      lineupResult.inert=false;
      lineupResult.classList.remove('guide-ready');
      $('lineupProgress').style.removeProperty('transform');
    },{once:true});
}
if('IntersectionObserver' in window){
  const revealObserver=new IntersectionObserver(entries=>entries.forEach(entry=>{if(entry.isIntersecting){entry.target.classList.add('is-visible');revealObserver.unobserve(entry.target);}}),{threshold:.12});
  document.querySelectorAll('.reveal-on-scroll').forEach(element=>revealObserver.observe(element));
}else document.querySelectorAll('.reveal-on-scroll').forEach(element=>element.classList.add('is-visible'));
restoreAccount();
