const $ = (id) => document.getElementById(id);
let activePlayerId=null;
let activeAccountData={};
let faceitRequest=0,steamRequest=0;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function api(path, options={}) {
  const r = await fetch(path, {headers:{'Content-Type':'application/json'}, ...options});
  const data = await r.json().catch(()=>({detail:'Sunucudan okunabilir yanıt alınamadı.'}));
  if(!r.ok) throw new Error(data.detail || `İstek başarısız (${r.status})`);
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
function renderMapBreakdown(maps) {
  if (!maps.length) return '';
  const number = new Intl.NumberFormat('tr-TR', {maximumFractionDigits: 1});
  const rows = maps.map(({name, count, wins, rate}) => `
    <tr>
      <th scope="row">${esc(name.replace(/^de_/i, '').replaceAll('_', ' '))}</th>
      <td>${count}</td>
      <td>${wins}</td>
      <td>${count - wins}</td>
      <td><span class="map-breakdown-rate">
        <span class="map-breakdown-bar" aria-hidden="true"><i style="width:${Math.max(0, Math.min(100, rate))}%"></i></span>
        <strong>%${number.format(rate)}</strong>
      </span></td>
    </tr>`).join('');
  return `<div class="map-breakdown">
    <table>
      <caption>Harita karşılaştırması</caption>
      <thead><tr><th scope="col">Harita</th><th scope="col">Maç</th><th scope="col"><abbr title="Galibiyet">G</abbr></th><th scope="col"><abbr title="Mağlubiyet">M</abbr></th><th scope="col">Galibiyet %</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
  </div>`;
}

function renderMapRadar(maps){
  if(maps.length<3)return `<div class="chart-empty"><b>Harita istatistikleri</b><span>Radar grafik için sonuç ve harita adı bilinen en az 3 farklı harita gerekli. Şu an ${maps.length} harita bulundu.</span></div>`;
  const w=680,h=370,cx=w/2,cy=185,r=118,n=maps.length,angle=i=>-Math.PI/2+i*2*Math.PI/n;
  const grid=[.25,.5,.75,1].map(scale=>`<polygon points="${maps.map((_,i)=>`${(cx+Math.cos(angle(i))*r*scale).toFixed(1)},${(cy+Math.sin(angle(i))*r*scale).toFixed(1)}`).join(' ')}"/>`).join('');
  const axes=maps.map((_,i)=>`<line x1="${cx}" y1="${cy}" x2="${(cx+Math.cos(angle(i))*r).toFixed(1)}" y2="${(cy+Math.sin(angle(i))*r).toFixed(1)}"/>`).join('');
  const winPoly=maps.map((m,i)=>`${(cx+Math.cos(angle(i))*r*m.rate/100).toFixed(1)},${(cy+Math.sin(angle(i))*r*m.rate/100).toFixed(1)}`).join(' ');
  const countMax=Math.max(...maps.map(m=>m.count));
  const countPoly=maps.map((m,i)=>`${(cx+Math.cos(angle(i))*r*m.count/countMax).toFixed(1)},${(cy+Math.sin(angle(i))*r*m.count/countMax).toFixed(1)}`).join(' ');
  const labels=maps.map((m,i)=>{const a=angle(i),x=cx+Math.cos(a)*(r+35),y=cy+Math.sin(a)*(r+24);return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="${Math.cos(a)>.25?'start':Math.cos(a)<-.25?'end':'middle'}"><tspan class="radar-name" x="${x.toFixed(1)}">${esc(m.name.toUpperCase())}</tspan><tspan class="radar-meta" x="${x.toFixed(1)}" dy="15">${m.count} maç · %${m.rate.toFixed(1)}</tspan></text>`;}).join('');
  return `<div class="chart-card radar-card"><div class="chart-head"><b>Harita istatistikleri · son maçlar</b><span>${maps.reduce((a,m)=>a+m.count,0)} eşleşen maç</span></div><svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Harita maç sayısı ve galibiyet oranı radar grafiği">${grid}${axes}<polygon class="radar-count" points="${countPoly}"/><polygon class="radar-win" points="${winPoly}"/>${labels}</svg><div class="radar-legend"><span><i class="legend-count"></i>Oynanan maç sayısı (ölçekli)</span><span><i class="legend-win"></i>Galibiyet oranı</span></div></div>`;
}
function buildDashboard(p,matches,recentStats,alignedRows){
  const historyMissing=matches===null;
  const recent=(matches||[]).slice(0,30),known=recent.filter(m=>m.won===true||m.won===false),wins=known.filter(m=>m.won===true).length,losses=known.length-wins,rate=known.length?wins/known.length*100:null;
  const entries = alignedRows??PerformanceModel.aligned(recent,recentStats?.items);
  const sourceRows=entries.map(item=>item.stats||{});
  const dated=entries.filter(item=>item.finished_at).sort((a,b)=>a.finished_at-b.finished_at);
  const series=getter=>dated.map(item=>({...item,value:getter(item.stats||{})}));
  const mean=(...keys)=>{const vals=sourceRows.map(r=>readStat(r,...keys)).filter(v=>v!==null);return vals.length?vals.reduce((a,v)=>a+v,0)/vals.length:null;};
  const avg=(v,d=1)=>v===null?'—':Number(v).toFixed(d);
  const kills=mean('Kills','Total Kills'),deaths=mean('Deaths','Total Deaths'),assists=mean('Assists','Total Assists');
  const kd=mean('K/D Ratio','K/D','KD Ratio'),kr=mean('K/R Ratio','K/R','Kills per Round'),adr=mean('ADR','Average Damage per Round');
  const headshotRate=PerformanceModel.headshots;
  const hsValues=sourceRows.map(headshotRate).filter(v=>v!==null);
  const hs=hsValues.length?hsValues.reduce((a,v)=>a+v,0)/hsValues.length:null;
  const kda=[kills,deaths,assists].every(v=>v!==null)?`${avg(kills,0)} / ${avg(deaths,0)} / ${avg(assists,0)}`:'—';
  const statMaps=new Map((recentStats?.items||[]).filter(x=>x.match_id&&x.map).map(x=>[String(x.match_id),x.map]));
  const mapBuckets=new Map();for(const m of (matches||[])){const name=String(m.map||statMaps.get(String(m.match_id))||'').trim();if(!name||(m.won!==true&&m.won!==false))continue;const key=name.toLowerCase();if(!mapBuckets.has(key))mapBuckets.set(key,{name:PerformanceModel.displayMap(name),count:0,wins:0});const b=mapBuckets.get(key);b.count++;if(m.won)b.wins++;}  const mapData=[...mapBuckets.values()].sort((a,b)=>b.count-a.count).slice(0,8).map(m=>({...m,rate:m.wins/m.count*100}));
  const cards=[['K/D/A',kda],['K/D',avg(kd,2)],['ADR',avg(adr)],['HS %',hs===null?'—':avg(hs)+'%'],['K/R',avg(kr,2)]];
  const trend = [
    renderStatChart(makeWinTrend(recent.map(m=>({...m,map:m.map||statMaps.get(String(m.match_id))}))), 'Kazanma oranı · son 5 sonuç', '%', true),
    renderStatChart(series(row => readStat(row, 'K/D Ratio', 'K/D', 'KD Ratio')), 'K/D'),
    renderStatChart(series(row => readStat(row, 'ADR', 'Average Damage per Round')), 'ADR'),
    renderStatChart(series(headshotRate), 'HS %', '%', true)
  ].join('');
  return `<section class="card dashboard"><div class="season-head"><div><div class="eyebrow">FACEIT · CS2 · SON PERFORMANS</div><div class="season-title">Maç özeti</div></div><div class="season-summary"><div><b>${historyMissing?"—":known.length}</b><span>Sonucu bilinen maç</span></div><div><b class="positive">${historyMissing?"—":wins+"G"}</b><span>Galibiyet</span></div><div><b class="negative">${historyMissing?"—":losses+"M"}</b><span>Mağlubiyet</span></div><div><b>${rate===null?'—':`%${rate.toFixed(1)}`}</b><span>Kazanma oranı</span></div></div></div><div class="performance-head"><b>Son 30 maç performansı</b><span>İstatistik alınan ${sourceRows.length} maç · ${known.length} sonucu eşleşen maç</span></div><div class="dashboard-metrics">${cards.map(x=>`<div class="metric"><label>${esc(x[0])}</label><strong data-metric-value="${esc(x[0])}">${esc(x[1])}</strong></div>`).join('')}</div><div class="faceit-trends">${trend}</div><p class="notice elo-note">Tarihsel ELO değişimi FACEIT Data API yanıtında bulunmadığı için burada güncel ELO ve gerçek maç sonuçlarından hesaplanan hareketli galibiyet oranı gösterilir.</p>${mapData.length >= 3 ? renderMapRadar(mapData) : ''}${renderMapBreakdown(mapData)}</section>`;
}
function showProfile(p){
  $('profileWidgetName').textContent=activeAccountData.steam_persona_name||p.nickname||$('profileWidgetName').textContent;
  $('profileMenuFaceit').textContent=p.nickname||'FACEIT profili bağlanmadı';
  if(activeAccountData.steam_avatar_url)setProfileAvatar(activeAccountData.steam_avatar_url);
  else if(p.avatar){$('profileWidgetAvatar').src=p.avatar;$('profileWidgetAvatar').hidden=false;$('profileWidgetInitials').hidden=true;}else{$('profileWidgetAvatar').hidden=true;$('profileWidgetInitials').hidden=false;}
  $('results').innerHTML = `
    <section class="card profile"><img class="avatar" src="${esc(p.avatar || '')}" onerror="this.style.visibility='hidden'" alt="${esc(p.nickname)} FACEIT profil fotoğrafı"><div style="flex:1;min-width:0"><div class="name">${esc(p.nickname)}</div><div class="muted" style="font-size:13px;margin-top:5px">${esc(p.country || 'Ülke bilgisi yok')} · FACEIT Level ${esc(p.skill_level ?? '—')}</div></div><div style="text-align:right"><div class="muted" style="font-size:12px">FACEIT ELO</div><strong data-metric-value="elo" style="font-size:25px;color:var(--accent)">${esc(p.elo ?? '—')}</strong><div style="margin-top:6px"><a href="${esc(p.faceit_url || '#')}" target="_blank" rel="noreferrer" style="color:var(--accent);font-size:12px">FACEIT profil ↗</a></div></div></section>
    <section class="metrics"><div class="metric"><label>Son maçlar</label><strong id="matchCount" class="skeleton skeleton-value" aria-label="Yükleniyor"></strong></div><div class="metric"><label>Analiz durumu</label><strong id="analysisState" class="skeleton skeleton-value" style="font-size:17px" aria-label="Yükleniyor"></strong></div></section>
    <section id="dashboardLoading" class="card dashboard loading-card" aria-label="Performans grafikleri yükleniyor"><div class="skeleton skeleton-heading"></div><div class="charts"><i class="skeleton skeleton-row"></i><i class="skeleton skeleton-row"></i></div><i class="skeleton skeleton-row"></i></section>
    <section class="card section faceit-section"><h2>Son maçlar</h2><div id="matches" class="skeleton-stack" aria-label="Maç geçmişi yükleniyor"><i class="skeleton skeleton-row"></i><i class="skeleton skeleton-row"></i><i class="skeleton skeleton-row"></i></div></section>
    <section class="card section faceit-section"><h2>Koçluk notları</h2><div id="coach" class="skeleton-stack" aria-label="İstatistikler yükleniyor"><i class="skeleton skeleton-row"></i><i class="skeleton skeleton-row"></i><i class="skeleton skeleton-row"></i></div></section>`;
}
function renderFaceitMatch(match){
  const outcome=match.won===true?'win':match.won===false?'loss':'unknown';
  const label={win:'Galibiyet',loss:'Mağlubiyet',unknown:'Sonuç bilinmiyor'}[outcome];
  const score=window.PerformanceModel.playerScore(match,activePlayerId);
  const link=match.faceit_url?'<a href="'+esc(match.faceit_url)+'" target="_blank" rel="noopener noreferrer">FACEIT’te aç ↗</a>':'';
  const detail=match.match_id?'<button type="button" class="secondary" data-match-detail="'+esc(match.match_id)+'">Maç detayı</button>':'';
  return '<article class="match faceit-match"><div class="faceit-match-info"><strong>'+esc(matchLabel(match))+'</strong><time>'+esc(fmtDate(match.finished_at))+'</time></div>'+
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
      const items=(matchResult.value.items||[]).slice(0,30); $('matchCount').textContent=items.length; $('matchCount').classList.remove('skeleton','skeleton-value');
      recentMatches=items;
      const known=items.filter(m=>m.won===true||m.won===false); const wins=known.filter(m=>m.won===true).length;
      const summary=known.length ? '<p class="notice">Sonucu bilinen '+known.length+' maç: '+wins+' galibiyet, '+(known.length-wins)+' mağlubiyet (%'+(wins/known.length*100).toFixed(1)+'). Bu oran yalnızca bu listedeki sonuçları kapsar.</p>' : '<p class="notice">FACEIT yanıtında kazanan takım güvenle eşleştirilemedi; galibiyet oranı hesaplanmadı.</p>';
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
    const metrics=$('results').querySelector('.metrics');
    (metrics||$('results')).insertAdjacentHTML(metrics?'afterend':'afterbegin',buildDashboard(p,history,recentStats,entries));
    window.dispatchEvent(new CustomEvent('clone:faceit-analysis',{detail:{items:entries,history:recentMatches,playerId:activePlayerId}}));
    if(recentStatsResult.status==='rejected')$('results').querySelector('.dashboard')?.insertAdjacentHTML('afterbegin','<p class="notice">Maç ölçümleri alınamadı. Eksik değerler hesaplanmadı.</p>');
    if(statsResult.status==='fulfilled'){
      try{
        const report=await api('/api/coach-report',{method:'POST',body:JSON.stringify({stats:statsResult.value,matches:recentMatches,recent_stats:recentStats})});
        if(request!==faceitRequest)return;
        $('coach').innerHTML=`${report.recommendations.map(r=>`<div class="recommendation"><span class="tag">${esc(r.priority)}</span><h3>${esc(r.title)}</h3><p>${esc(r.body)}</p></div>`).join('')}<p class="notice" style="margin-top:12px">${esc(report.confidence_note)}</p>`;
      }catch(error){
        if(request!==faceitRequest)return;
        $('coach').textContent='Koçluk önerileri şu anda alınamadı. Maç ve istatistik verilerini inceleyebilirsin.';
      }
    } else { $('coach').innerHTML=`<div class="error">İstatistikler alınamadı: ${esc(statsResult.reason.message)}. Maç geçmişi yine de görüntülenebilir.</div>`; }
    const signal=PerformanceModel.practice(PerformanceModel.faceit(entries));
    if(signal){
      const detail={adr:'DM’de 20 kez durup kısa seri at. İlk mermi isabetini not et.',hs:'Kafa hizasını koruyarak 30 tekli atış dene. Vuruşları say.',kd:'Son iki ölümünü izle. Temasta takas alabilecek bir takım arkadaşın var mıydı?'}[signal.key];
      $('coach').insertAdjacentHTML('afterbegin','<div class="recommendation"><h3>'+({adr:'ADR',hs:'HS %',kd:'K/D'})[signal.key]+' · '+signal.previous.toFixed(2)+' → '+signal.recent.toFixed(2)+'</h3><p>Önceki 5 kayıt → son 5 kayıt</p><p>'+detail+'</p><button type="button" class="secondary" id="coachStart">Öneriyi başlat</button></div>');
      $('coachStart').onclick=async()=>{await selectMainTab('training');$('dailySuggest')?.click()};
    }
    if(statsResult.status==='fulfilled'){
      const lifetime=statsResult.value.lifetime||{};
      const captions={'Matches':'Maç','Wins':'Galibiyet','Win Rate %':'Kazanma oranı','Average K/D Ratio':'K/D · maç ortalaması','Average Headshots %':'HS % · maç ortalaması','K/D Ratio':'K/D','Headshots %':'HS %','Longest Win Streak':'En uzun galibiyet serisi','Current Win Streak':'Güncel galibiyet serisi','Average Damage per Round':'ADR','Total Kills':'Öldürme','Total Deaths':'Ölüm','Total Assists':'Asist','Recent Results':'Son maçlar'};
      const fields=Object.entries(lifetime).filter(([,v])=>v!=null&&v!==''&&(!Array.isArray(v)||v.length)).sort(([k],[j])=>Number(j in captions)-Number(k in captions)).map(([k,v])=>{
        const value=Array.isArray(v)?v.map(x=>k==='Recent Results'?({'1':'W','0':'L'}[x]||'—'):x).join(' · '):v;
        return '<div><span>'+esc(captions[k]||k)+'</span><strong>'+esc(value)+(k.includes('%')&&!String(value).includes('%')?'%':'')+'</strong></div>';
      }).join('');
      $('results').insertAdjacentHTML('beforeend','<details class="card faceit-match-stats"><summary>Yaşam boyu FACEIT istatistikleri</summary><div class="life-grid">'+(fields||'Alan bulunamadı.')+'</div></details>');
    }
    const partial=settled.some(r=>r.status==='rejected');
    $('status').textContent=partial?'Bazı veriler alınamadı. Yalnızca ulaşılabilen ölçümler gösteriliyor.':'Analiz tamamlandı. Bu öneriler mevcut API verileriyle sınırlıdır.';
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
let hltvTeams=[];
let hltvRankingMeta={};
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
function favoriteButton(name,team){const saved=isFavoriteConfig(name,team);return `<button type="button" class="favorite-toggle${saved?' is-saved':''}" data-toggle-favorite data-favorite-name="${esc(name)}" data-favorite-team="${esc(team)}" aria-pressed="${saved}">${saved?'🔖 Favorilerde':'☆ Favorilere ekle'}</button>`}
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
    const result=await api('/api/account/favorites',{method:'PUT',body:JSON.stringify({...item,saved:true})});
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
function updateFavoriteButton(button,saved){button.classList.toggle('is-saved',saved);button.setAttribute('aria-pressed',String(saved));button.textContent=saved?'🔖 Favorilerde':'☆ Favorilere ekle'}
function renderFavoriteConfigs(){const items=favoriteConfigs;$('configFavoritesGrid').innerHTML=items.map(item=>`<button type="button" class="config-player-card" data-favorite-config="${esc(item.name)}" data-favorite-team="${esc(item.team)}"><span class="config-player-photo"><span>${esc(String(item.name||'?').slice(0,2).toUpperCase())}</span></span><b>${esc(item.name)}</b><small>${esc(item.team)}</small></button>`).join('');$('configFavoritesEmpty').hidden=items.length>0}
function configValue(value){if(value===undefined||value===null)return '';const clean=String(value).trim();return !clean||/^(null|undefined|n\/a|na|unknown|not available|not set)$/i.test(clean)?'':clean}
function configMetric(label,value){const clean=configValue(value);return clean?`<div class="config-metric"><span>${esc(label)}</span><b>${esc(clean)}</b></div>`:''}
function configSection(title,content){return content?`<h3 class="config-section-title">${esc(title)}</h3>${content}`:''}
function configKey(value){return configImageSlug(value)}
function teamLogoImage(teamData,alt){
  const slug=teamData.logo||configTeamImageSlug(teamData.name);
  const local=new Set(["spirit","vitality","furia","mouz","aurora","falcons","fut","legacy","betboom","g2","navi","parivision","mibr","1win","9z","mongolz","astralis","faze","nip","nemiga","b8","liquid","heroic","magic","envy","gamerlegion","luminosity","alliance","eternalfire"]);
  const source=slug==='gamerlegion'?'/static/team-logos/gamerlegion.svg'
    :slug==='aurora'?'/static/team-logos/aurora-current.svg'
    :local.has(slug)?'/static/team-logos/'+slug+'.png':hltvRankingMeta.logo_urls?.[teamData.rank];
  if(!source)return '';
  return '<img src="'+esc(source)+'" data-club="'+esc(slug)+'" alt="'+esc(alt)+'" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">';
}
function renderConfigTeams(){
  const query=$('configSearch').value.trim().toLocaleLowerCase('tr'); const teams=hltvTeams.filter(team=>!query||team.name.toLocaleLowerCase('tr').includes(query)||team.players.some(name=>name.toLocaleLowerCase('tr').includes(query)));
  const teamCards=teams.map(team=>`<button type="button" class="config-team-card" data-config-team="${esc(team.name)}"><span class="config-team-logo">${teamLogoImage(team,team.name+' takım logosu')}</span><b><i>#${team.rank}</i> ${esc(team.name)}</b></button>`).join('');
  $('configTeamsGrid').innerHTML=teamCards||'<div class="config-missing">Bu aramayla eşleşen takım yok.</div>';
}// Match by provider team id, never by position in the historical ranking.
const squadIds=Object.freeze({"Spirit": 124523, "Vitality": 3455, "FURIA": 124530, "MOUZ": 3240, "Aurora": 131505, "Falcons": 130564, "FUT": 136955, "Legacy": 133708, "BetBoom": 133458, "G2": 3210, "Natus Vincere": 3216, "PARIVISION": 133719, "MIBR": 3250, "1win": 126944, "9z": 126709, "The MongolZ": 3272, "Astralis": 3209, "FaZe": 3212, "Ninjas in Pyjamas": 3218, "Nemiga": 124522, "B8": 129381, "Liquid": 3213, "HEROIC": 3246, "magic": 137739, "Envy": 3222, "GamerLegion": 125847, "Luminosity": 3228, "Alliance": 133725, "Eternal Fire": 129413});
let squadRequest;
async function showSquad(team){
 const box=$('vtSquad'),id=squadIds[team.name];
 squadRequest?.abort();
 box.hidden=!Number.isInteger(id);
 if(box.hidden)return;
 const request=squadRequest=new AbortController();
 box.innerHTML='<div class="skeleton skeleton-row" role="status" aria-label="Kadro yükleniyor…"></div>';
 try{
   const response=await api('/api/esports/team/'+id,{signal:AbortSignal.any([request.signal,AbortSignal.timeout(13000)])});
   if(request.signal.aborted)return;
   const club=response?.data;
   if(club?.id!==id||club.current_videogame?.slug!=='cs-go'||!Array.isArray(club.players))throw Error();
   const players=club.players.filter(p=>p.active===true&&typeof p.name==='string'&&p.name.trim());
   if(!players.length)throw Error();
   const stamp=response.updated_at?new Date(response.updated_at*1000).toLocaleString(document.documentElement.lang):'';
   const chips=players.map(p=>{
     const picture=typeof p.image_url==='string'&&/^https:\/\/cdn-api\.pandascore\.co\//i.test(p.image_url)?p.image_url:'';
     const name=p.name.trim();
     const photo=picture||playerPhotoEntry(name,team.rank)?.file;
     return '<button type="button" data-no-translate data-squad-player="'+esc(name)+'">'+(photo?'<img loading="lazy" referrerpolicy="no-referrer" src="'+esc(photo)+'" alt="" onerror="this.remove()">':'')+esc(name)+'</button>';
   }).join('');
   box.innerHTML='<header><b data-no-translate>PandaScore · '+esc(club.name)+'</b><small data-no-translate>'+esc(stamp)+'</small></header>'+
     (response.stale||response.status!=='ok'?'<p>Güncelleme başarısız</p>':'')+
     '<div class="vt-roster-list">'+chips+'</div><p>Aktif işaretlenen oyuncular. Maçın ilk beşi değişebilir.</p>';
   box.onclick=e=>{
     const card=e.target.closest('[data-squad-player]');
     if(card)renderTop30Player(card.dataset.squadPlayer,team.name);
   };
 }catch{
   if(!request.signal.aborted)box.innerHTML='<b>PandaScore</b><p>Kadro alınamadı.</p>';
 }
}
function openConfigTeam(team){
  const teamData=hltvTeams.find(item=>item.name===team);if(!teamData)return;const players=teamData.players;
  showSquad(teamData);
  $('vtArchiveDate').textContent=hltvRankingMeta.ranking_date||'';
  $('configSelectedTeam').textContent=`#${teamData.rank} ${team}`; $('configPlayersGrid').innerHTML=players.map(name=>{const initials=String(name||'?').slice(0,2).toUpperCase();const photo=playerPhotoUrl(name,teamData.rank);return `<button type="button" class="config-player-card" data-config-player="${esc(name)}"><span class="config-player-photo"><span>${esc(initials)}</span><img src="${esc(photo)}" alt="${esc(name)} profil fotoğrafı" loading="lazy" referrerpolicy="no-referrer" onerror="if(!this.dataset.fallback){this.dataset.fallback='1';this.src='${esc(playerPhotoFallbackUrl(name))}'}else{this.remove()}"></span><b>${esc(name)}</b><small>${esc(proConfigItems.find(item=>configKey(item.name)===configKey(name))?.role||'Oyuncu')}</small></button>`}).join('');
  $('configTeamsView').hidden=true;$('configProfileView').hidden=true;$('configPlayersView').hidden=false;
}
function configImageSlug(value){return String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'').slice(0,50)}
function configTeamImageSlug(value){const key=String(value||'').toLowerCase().replace(/[^a-z0-9]+/g,'');const aliases={'teamspirit':'spirit','teamvitality':'vitality','natusvincere':'navi','fazeclan':'faze','falconsesports':'falcons','teamfalcons':'falcons','ninjasinpyjamas':'nip'};return aliases[key]||configImageSlug(value)}
function configAvatar(url,alt,initials,team=false,fallbackUrl=''){const fallback=fallbackUrl?`if(!this.dataset.fallback){this.dataset.fallback='1';this.src='${esc(fallbackUrl)}'}else{this.remove()}`:'this.remove()';return `<div class="config-avatar-wrap ${team?'team-avatar':''}"><span aria-hidden="true">${esc(initials)}</span>${url?`<img src="${esc(url)}" alt="${esc(alt)}" loading="lazy" referrerpolicy="no-referrer" onerror="${fallback}">`:''}</div>`}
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
function playerPhotoFallbackUrl(name){return `https://csdb.gg/images/players/${configImageSlug(name)}.webp`}
function playerPhotoUrl(name,rank){const photo=playerPhotoEntry(name,rank);return photo?.file||photo?.remote_url||playerPhotoFallbackUrl(name)}
function renderConfigPlayer(name,team,displayTeam=team){
  const player=proConfigItems.find(item=>configKey(item.name)===configKey(name)&&configKey(item.team)===configKey(team))||proConfigItems.find(item=>configKey(item.name)===configKey(name));if(!player)return;
  const download=playerConfigFiles.find(item=>configKey(item.player)===configKey(player.name));const downloadLink=download?.file?`<a class="cfg-download" href="${esc(download.file)}" download>CFG indir ↓</a>`:'';
  const crosshair=configValue(player.crosshair_code);const crosshairSection=crosshair?`<div class="config-crosshair"><code>${esc(crosshair)}</code><button type="button" class="secondary" data-copy-crosshair="${esc(crosshair)}">Kodu kopyala</button></div>`:'';
  const teamData=hltvTeams.find(item=>configKey(item.name)===configKey(displayTeam));const rank=teamData?.rank;const initials=String(player.name||'?').slice(0,2).toUpperCase();const teamInitials=String(displayTeam||'?').split(/\s+/).map(word=>word[0]).join('').slice(0,3).toUpperCase();
  const visuals=`<div class="config-profile-visuals"><div class="config-avatar-wrap team-avatar"><span aria-hidden="true">${esc(teamInitials)}</span>${teamData?teamLogoImage(teamData,displayTeam+' logosu'):''}</div>${configAvatar(playerPhotoUrl(player.name,rank),`${player.name} profil fotoğrafı`,initials,false,playerPhotoFallbackUrl(player.name))}</div>`;
  const sources=[];if(player.source_url)sources.push(`<a href="${esc(player.source_url)}" target="_blank" rel="noopener noreferrer">${esc(player.source_label||'CFG kaynağı')} ↗</a>`);if(Array.isArray(player.source_urls))for(const source of player.source_urls){if(source?.url)sources.push(`<a href="${esc(source.url)}" target="_blank" rel="noopener noreferrer">${esc(source.label||'Ayar kaynağı')} ↗</a>`)}if(player.github_source)sources.push(`<a href="${esc(player.github_source)}" target="_blank" rel="noopener noreferrer">Açık ayar veri tabanı ↗</a>`);const portrait=playerPhotoEntry(player.name,rank);if(portrait?.attribution_url)sources.push(`<a href="${esc(portrait.attribution_url)}" target="_blank" rel="noopener noreferrer">${esc(portrait.source||'Oyuncu fotoğrafı kaynağı')} ↗</a>`);const sourceLinks=sources.length?`<div class="config-source-links">${sources.join('')}</div>`:'';const sourceDate=player.source_updated?`Kaynak güncellemesi: ${esc(player.source_updated)}.`:'';
  const makeMetrics=(entries)=>entries.map(([label,value])=>configMetric(label,value)).join('');
  const aim=makeMetrics([['DPI',player.dpi],['Oyun içi hassasiyet',player.sensitivity],[player.calculatedEdpi?'eDPI · DPI × hassasiyet':'eDPI',player.edpi],['Zoom hassasiyeti',player.zoom_sensitivity],['Polling rate',player.hz?player.hz+' Hz':null],['Mouse',player.mouse]]);
  const view=makeMetrics([['Çözünürlük',player.resolution],['En-boy / ölçek',player.aspect_ratio]]);
  const video=makeMetrics([['Yenileme hızı',player.refresh_rate?player.refresh_rate+' Hz':null],['Ölçekleme',player.scaling_mode],['Parlaklık',player.brightness]]);
  const viewmodel=makeMetrics([['FOV',player.viewmodel_fov],['X konumu',player.viewmodel_offset_x],['Y konumu',player.viewmodel_offset_y],['Z konumu',player.viewmodel_offset_z],['Preset',player.viewmodel_presetpos]]);
  const commands=Array.isArray(player.cfg_commands)?player.cfg_commands.filter(Boolean):[];const commandSection=commands.length?`<details class="config-command-list"><summary>CFG komutları · ${commands.length}</summary><pre class="config-cfg-commands"><code>${commands.map(esc).join('\n')}</code></pre></details>`:'';
  $('configProfile').innerHTML=`<article class="config-profile"><div class="config-profile-head">${visuals}<div class="config-player-heading"><h2>${esc(player.name)}</h2><div class="muted">${esc(displayTeam)}${player.role?' · '+esc(player.role):''}</div></div>${downloadLink}</div><div class="config-profile-actions">${favoriteButton(player.name,displayTeam)}${sourceLinks}</div>${sourceDate?`<p class="config-source">${sourceDate}</p>`:''}${configSection('AIM & MOUSE',aim?`<div class="config-metrics">${aim}</div>`:'')}${configSection('CROSSHAIR',crosshairSection)}${configSection('GÖRÜNTÜ',view?`<div class="config-metrics">${view}</div>`:'')}${configSection('VIDEO & GRAFİK',video?`<div class="config-metrics">${video}</div>`:'')}${configSection('VIEWMODEL',viewmodel?`<div class="config-metrics">${viewmodel}</div>`:'')}${commandSection}</article>`;
  $('configPlayersView').hidden=true;$('configTeamsView').hidden=true;$('configProfileView').hidden=false;
}function renderTop30Player(name,team){const teamData=hltvTeams.find(item=>configKey(item.name)===configKey(team));const known=proConfigItems.find(item=>configKey(item.name)===configKey(name)&&configKey(item.team)===configKey(team))||proConfigItems.find(item=>configKey(item.name)===configKey(name));if(known){renderConfigPlayer(name,team,team);return}const slug=configImageSlug(name);const initials=String(name||'?').slice(0,2).toUpperCase();const download=playerConfigFiles.find(item=>configKey(item.player)===configKey(name));const downloadLink=download?.file?`<a class="cfg-download" href="${esc(download.file)}" download>CFG indir ↓</a>`:'';const links=`<div class="config-directory-links" style="margin-top:12px"><a href="https://confighub.gg/cs2/${slug}" target="_blank" rel="noopener noreferrer">Kaynak profili aç ↗</a><a href="https://cstools.io/pros/${slug}" target="_blank" rel="noopener noreferrer">CS Tools profili ↗</a></div>`;const teamImage=teamData?'<div class="config-avatar-wrap team-avatar">'+teamLogoImage(teamData,team+' logosu')+'</div>':'';$('configProfile').innerHTML=`<article class="config-profile"><div class="config-profile-head">${teamImage}${configAvatar(playerPhotoUrl(name,teamData?.rank),`${name} profil fotoğrafı`,initials)}<div class="config-player-heading"><h2>${esc(name)}</h2><div class="muted">#${teamData?.rank||'—'} ${esc(team)}</div></div>${downloadLink}</div><div class="config-profile-actions">${favoriteButton(name,team)}${links}</div><p class="notice">Bu oyuncunun doğrulanmış ayarları henüz bulunamadı. Kaynak bağlantılarından kontrol edebilirsin.</p></article>`;$('configPlayersView').hidden=true;$('configTeamsView').hidden=true;$('configProfileView').hidden=false}
async function rankingSource(){
  try{
    const r=await fetch('/api/rankings',{cache:'no-store',signal:AbortSignal.timeout(4500)});
    const data=r.ok&&await r.json();
    if(Array.isArray(data?.teams)&&data.teams.length)return {ok:true,json:async()=>data};
  }catch{}
  return fetch('/static/hltv-top30.json');
}
function rankingStatus({update}){
  const state=update?.state;
  const label=state==='ok'?'':state==='disabled'?'Hizmet yapılandırılmadı':state==='pending'?'…':'Güncelleme başarısız';
  const stamp=update?.checked_at;
  return '<div class="ranking-update">'+(label?'<strong>Arşiv</strong> <span>'+label+'</span>':'')+(stamp?'<span>Son kontrol</span> <time data-no-translate>'+esc(new Date(stamp).toLocaleString())+'</time>':'')+'</div>';
}
async function loadProConfigs(){
  if(proConfigLoaded)return; $('configStatus').className='config-loading';$('configStatus').innerHTML='<div class="skeleton-stack" aria-label="Oyuncu verileri yükleniyor"><i class="skeleton skeleton-row"></i><i class="skeleton skeleton-row"></i></div>';$('configTeamsGrid').innerHTML=Array.from({length:6},()=>'<div class="config-team-skeleton"><i class="skeleton skeleton-square"></i><i class="skeleton skeleton-name"></i></div>').join('');
  try{const [data,rankingResponse,cfgResponse,photoResponse,localResponse]=await Promise.all([api('/api/pro-configs',{signal:AbortSignal.timeout(8000)}).catch(()=>({items:[]})),rankingSource(),fetch('/static/player-config-index.json').catch(()=>({ok:false})),fetch('/static/player-photo-index.json').catch(()=>({ok:false})),fetch('/static/pro_players.json')]);if(!rankingResponse.ok)throw new Error('HLTV takım listesi yüklenemedi.');const ranking=await rankingResponse.json();const localSnapshot=localResponse.ok?await localResponse.json():{};proConfigItems=mergeProConfigItems(data.items,localSnapshot.players);hltvTeams=Array.isArray(ranking.teams)?ranking.teams:[];hltvRankingMeta=ranking;playerConfigFiles=cfgResponse.ok?await cfgResponse.json():[];playerPhotoFiles=photoResponse.ok?await photoResponse.json():[];hltvTeams=hltvTeams.filter(team=>typeof team.name==='string'&&Array.isArray(team.players)&&team.players.length>0);if(!hltvTeams.length)throw new Error('Takım listesi boş. Sayfayı yenileyip tekrar dene.');renderConfigTeams();proConfigLoaded=true;$('configStatus').className='notice';$('configStatus').innerHTML=rankingStatus(ranking)+`HLTV · ${esc(ranking.ranking_date)} sıralaması · ${hltvTeams.length} takım / ${hltvTeams.reduce((n,t)=>n+t.players.length,0)} oyuncu · ${playerConfigFiles.length} indirilebilir CFG · ${playerPhotoFiles.filter(item=>item.file).length} yerel + ${playerPhotoFiles.filter(item=>item.remote_url).length} uzak kaynaklı portre · <a href="${esc(ranking.source_url)}" target="_blank" rel="noopener noreferrer">kaynağı aç ↗</a>${ranking.note?`<span class="config-note">${esc(ranking.note)}</span>`:''}`; }
  catch(error){$('configTeamsGrid').innerHTML='';$('configStatus').textContent=error.message;$('configStatus').className='error';}
}
$('appTabs').addEventListener('click',async event=>{const button=event.target.closest('[data-tab]');if(button)await selectMainTab(button.dataset.tab);});
$('configSearch').addEventListener('input',renderConfigTeams);
$('configTeamsGrid').addEventListener('click',event=>{const card=event.target.closest('[data-config-team]');if(card)openConfigTeam(card.dataset.configTeam)});
$('configPlayersGrid').addEventListener('click',event=>{const card=event.target.closest('[data-config-player]');if(card)renderTop30Player(card.dataset.configPlayer,$('configSelectedTeam').textContent.replace(/^#\d+\s*/,''))});
$('configBackTeams').addEventListener('click',()=>{$('configPlayersView').hidden=true;$('configProfileView').hidden=true;$('configTeamsView').hidden=false});
$('configBackPlayers').addEventListener('click',()=>{$('configProfileView').hidden=true;$('configPlayersView').hidden=false});
$('configProfile').addEventListener('click',async event=>{const button=event.target.closest('[data-copy-crosshair]');if(!button)return;try{await navigator.clipboard.writeText(button.dataset.copyCrosshair);button.textContent='Kopyalandı';setTimeout(()=>button.textContent='Kodu kopyala',1500);}catch{$('configStatus').textContent='Panoya erişilemedi; crosshair kodunu seçip kopyalayabilirsin.';}});
function setConfigView(view){$('configTeamsView').hidden=view!=='teams';$('configPlayersView').hidden=view!=='players';$('configProfileView').hidden=view!=='profile';$('configFavoritesView').hidden=view!=='favorites'}
async function selectMainTab(target){
  const selected=typeof target==='string'?target:(target?'configs':'faceit');
  const panels={esports:$('esportsTab'),training:$('trainingTab'),tactics:$('tacticsTab'),servers:$('serversTab'),faceit:$('faceitTab'),steam:$('steamTab'),configs:$('configsTab'),lineups:$('lineupsTab'),studio:$('studioTab'),settings:$('settingsTab')};
  if(!panels[selected])return;
  const wasHidden=panels[selected].hidden;
  Object.entries(panels).forEach(([name,panel])=>{if(panel)panel.hidden=name!==selected;});
  document.querySelectorAll('.app-tab').forEach(tab=>tab.setAttribute('aria-selected',String(tab.dataset.tab===selected)));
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
  if(action==='home'||action==='settings'||action==='saved'){await selectMainTab('settings');window.renderPlayerCenter?.(action==='saved'?'saved':action==='settings'?'connections':'home');}
});
$('configProfile').addEventListener('click',async event=>{const favorite=event.target.closest('[data-toggle-favorite]');if(!favorite)return;favorite.disabled=true;try{const saved=await toggleFavoriteConfig(favorite.dataset.favoriteName,favorite.dataset.favoriteTeam);updateFavoriteButton(favorite,saved)}catch(error){accountMessage('Favori kaydedilemedi: '+error.message,'error')}finally{favorite.disabled=false}});
$('configFavoritesGrid').addEventListener('click',event=>{const item=event.target.closest('[data-favorite-config]');if(item)renderTop30Player(item.dataset.favoriteConfig,item.dataset.favoriteTeam)});
$('configBackFavorites').addEventListener('click',()=>setConfigView('teams'));
$('configBackTeams').addEventListener('click',()=>setConfigView('teams'));
$('configBackPlayers').addEventListener('click',()=>setConfigView('players'));
document.addEventListener('click',event=>{if(!$('profileWidget').contains(event.target))closeProfileMenu();});
document.addEventListener('keydown',event=>{if(event.key==='Escape'){closeProfileMenu();closeAuthModal();}});
function setAuthMode(mode){
  const register=mode==='register';
  $('loginPanel').hidden=register;
  $('registerPanel').hidden=!register;
  $('authLoginTab').classList.toggle('is-active',!register);
  $('authRegisterTab').classList.toggle('is-active',register);
  $('authLoginTab').setAttribute('aria-selected',String(!register));
  $('authRegisterTab').setAttribute('aria-selected',String(register));
}
let authReturnFocus=null;
let authCloseTimer=null;
let authOpenFrame=null;
let authFocusTimer=null;
function openAuthModal(mode='login'){
  clearTimeout(authCloseTimer);
  cancelAnimationFrame(authOpenFrame);
  clearTimeout(authFocusTimer);
  authReturnFocus=document.activeElement;
  $('authModal').hidden=false;
  document.body.classList.add('auth-modal-open');
  setAuthMode(mode);
  authOpenFrame=requestAnimationFrame(()=>$('authModal').classList.add('is-open'));
  authFocusTimer=setTimeout(()=>$(mode==='register'?'registerUsername':'loginUsername').focus(),80);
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
document.querySelectorAll('[data-auth-mode]').forEach(button=>button.addEventListener('click',()=>setAuthMode(button.dataset.authMode)));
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
  $('authLoggedOut').hidden=loggedIn;
  $('profileWidget').hidden=!loggedIn;
  $('appTabs').hidden=!loggedIn;
  $('appBranding').hidden=!loggedIn;
  $('portalWatermark').hidden=!loggedIn;
  const newSession=!loggedIn||prior.account_id!==data.account_id;
  if(newSession){
    favoriteConfigs=[];favoriteOwner='';renderFavoriteConfigs();
    $('steamDisconnectForm').reset();$('steamDisconnectForm').hidden=true;
    $('steamDisconnectToggle').setAttribute('aria-expanded','false');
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
  $('steamDisconnectToggle').hidden=!data.steam_id;
  $('faceitDisconnect').hidden=!data.faceit_nickname;
  $('steamReplacementLabel').hidden=!data.steam_only_login;
  const steamForm=$('steamDisconnectForm');
  steamForm.elements.username.required=Boolean(data.steam_only_login);
  steamForm.elements.username.disabled=!data.steam_only_login;
  steamForm.elements.password.autocomplete=data.steam_only_login?'new-password':'current-password';
  $('steamPasswordLabel').textContent=data.steam_only_login?'Yeni Vantap GG parolan':'Vantap GG parolan';
  $('steamDisconnectCopy').textContent=data.steam_only_login?'Önce Vantap GG giriş bilgilerini belirle. Böylece Steam bağlantısını kaldırdıktan sonra hesabına erişebilirsin.':'Parolanı doğrula. Steam maç takibi de durdurulacak.';
  const persistenceNote=$('accountPersistenceNote');
  persistenceNote.hidden=Boolean(data.persistent_storage);
  persistenceNote.textContent=data.persistent_storage?'':'Sunucuda kalıcı depolama etkin değil. Hesap değişiklikleri yeniden başlatmada kaybolabilir.';
  window.renderPlayerCenter?.();
  window.dispatchEvent(new Event('clone:account-changed'));
  if(newSession||openSavedProfile)await selectMainTab(data.faceit_nickname?'faceit':data.steam_id?'steam':'settings');
  try{await syncAccountFavorites();if(activeAccountData===data)window.renderPlayerCenter?.()}
  catch(error){if(activeAccountData===data){favoriteConfigs=readLocalFavorites(favoritesCacheKey(data.account_id));renderFavoriteConfigs();accountMessage('Favoriler eşitlenemedi: '+error.message,'error')}}
}
function accountMessage(text,type=''){
  const el=$('authMessage');el.textContent=text;el.className='account-message'+(type?' '+type:'');const profile=$('profileMessage');profile.textContent=text;profile.className='profile-message'+(type?' '+type:'');
}
async function restoreAccount(){
  try{
    const data=await api('/api/account');
    const params=new URLSearchParams(location.search),steamResult=params.get('steam_login'),reason=params.get('reason');
    await setAccountState(data,true);
    if(steamResult==='success'||steamResult==='linked'){
      if(steamResult==='linked'){await selectMainTab('settings');accountMessage('Steam hesabı bağlandı.','success');}
      history.replaceState({},'',location.pathname+location.hash);
    }else if(steamResult==='error'){
      const messages={state:'Steam giriş doğrulaması başarısız oldu. Lütfen tekrar dene.',expired:'Steam giriş isteğinin süresi doldu. Tekrar dene.',cancelled:'Steam girişi iptal edildi.',setup:'Steam girişi için sunucu adresi yapılandırılmamış.',return:'Steam dönüş adresi doğrulanamadı.',identity:'Steam hesabı doğrulanamadı.',verify:'Steam doğrulama sunucusuna erişilemedi.',already_linked:'Bu Steam hesabı başka bir Vantap GG hesabına bağlı.'};
      if(data.authenticated)await selectMainTab('settings');else openAuthModal('login');accountMessage(messages[reason]||'Steam ile giriş tamamlanamadı. Tekrar dene.','error');history.replaceState({},'',location.pathname+location.hash);
    }
  }catch(e){accountMessage('Hesap bilgisi alınamadı: '+e.message,'error');}
}async function submitAuth(form,path){
  const button=form.querySelector('button[type="submit"]');button.disabled=true;accountMessage('Hesabın kontrol ediliyor…');
  try{
    const body=Object.fromEntries(new FormData(form).entries());
    const data=await api(path,{method:'POST',body:JSON.stringify(body)});
    accountMessage(path.endsWith('/register')?'Yeni hesap oluşturuldu.':'Giriş başarılı.','success');
    const passwordField=form.querySelector('[name="password"]');if(passwordField)passwordField.value='';
    await setAccountState(data,true);
  }catch(e){accountMessage(e.message,'error');}
  finally{button.disabled=false;}
}
function steamMetric(label,value,suffix=''){
  const shown=value===null||value===undefined?'—':String(value)+suffix;
  return `<article class="steam-metric"><span>${esc(label)}</span><b>${esc(shown)}</b></article>`;
}
function renderSteamProfile(data){
  const profile=data.steam||{},cs2=data.cs2||{};
  const hours=value=>value!==null&&value!==undefined&&Number.isFinite(Number(value))?Math.round(Number(value)/60).toLocaleString('tr-TR')+' saat':null;
  const metrics=[steamMetric('Toplam CS2 süresi',hours(cs2.playtime_minutes)),steamMetric('Son 2 haftada',hours(cs2.recent_playtime_minutes)),steamMetric('Steam oyun istatistiği',cs2.stats_available?cs2.stats.length:null,' kayıt')].join('');
  const avatar=profile.avatar_url?`<img class="steam-profile-avatar" src="${esc(profile.avatar_url)}" alt="${esc(profile.persona_name||'Steam')} avatarı">`:'<div class="steam-profile-avatar steam-avatar-fallback">S</div>';
  const stats=(cs2.stats||[]).map(item=>`<div class="steam-stat-row"><span>${esc(String(item.name).replaceAll('_',' '))}</span><b>${esc(item.value)}</b></div>`).join('');
  const statusNote=data.unavailable_sources?.length?'<p class="notice">Steam gizlilik ayarları veya geçici erişim sorunları bazı alanları etkileyebilir.</p>':'';
  $('steamResults').innerHTML=`<section class="steam-profile-card">${avatar}<div class="steam-profile-copy"><span class="eyebrow">STEAM PLAYER</span><h2>${esc(profile.persona_name||'Steam hesabı')}</h2><a href="${esc(profile.profile_url||'#')}" target="_blank" rel="noopener noreferrer">Steam profilini aç ↗</a></div><span class="steam-app-badge">COUNTER-STRIKE 2 · 730</span></section><div class="steam-metrics">${metrics}</div>${stats?`<details class="steam-stats-details"><summary>Steam’in yayımladığı ${stats.length} oyun istatistiği</summary><div class="steam-stats-grid">${stats}</div></details>`:'<div class="notice">Steam bu profil için herkese açık CS2 oyun istatistiği döndürmedi.</div>'}<section class="steam-history-note"><b>Maç geçmişi</b><p>${esc(cs2.match_history?.message||'Steam Web API kişisel CS2 maç geçmişini maç maç sağlamıyor.')}</p></section>${statusNote}<p class="steam-source">Kaynak: ${esc(data.source||'Steam Web API')}. ${esc(data.privacy_note||'Gizlilik ayarları erişilebilir alanları etkileyebilir.')}</p>`;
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
  $('savedFaceitNickname').focus({preventScroll:true});
}));
$('loginForm').addEventListener('submit',e=>{e.preventDefault();submitAuth(e.currentTarget,'/api/account/login');});
$('registerForm').addEventListener('submit',e=>{e.preventDefault();submitAuth(e.currentTarget,'/api/account/register');});
$('faceitLinkForm').addEventListener('submit',async event=>{
  event.preventDefault();
  const button=event.currentTarget.querySelector('button[type="submit"]');
  button.disabled=true;
  accountMessage('FACEIT profili aranıyor…');
  try{
    const nickname=$('savedFaceitNickname').value.trim();
    const data=await api('/api/account/faceit',{method:'POST',body:JSON.stringify({nickname})});
    await setAccountState({...activeAccountData,faceit_nickname:data.faceit_nickname,persistent_storage:data.persistent_storage});
    accountMessage('FACEIT profili kaydedildi. Analizin FACEIT sekmesinde hazır.','success');
  }catch(error){accountMessage(error.message,'error')}
  finally{button.disabled=false}
});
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
$('logoutButton').addEventListener('click',async()=>{
  try{await api('/api/account/logout',{method:'POST'});await setAccountState({authenticated:false});accountMessage('Oturum kapatıldı.');}
  catch(e){accountMessage(e.message,'error');}
});
const quickServerStorage='clone_lab_servers_guest';
function validQuickServerAddress(address){
  const match=/^(?:[a-z0-9.-]+|\[[0-9a-f:]+\]):(\d{1,5})$/i.exec(address);
  return Boolean(match&&Number(match[1])>=1&&Number(match[1])<=65535);
}
function quickServers(){
  try{
    const rows=JSON.parse(localStorage.getItem(quickServerStorage)||'[]');
    return Array.isArray(rows)?rows.filter(row=>typeof row?.address==='string'&&validQuickServerAddress(row.address)):[];
  }catch{return []}
}
function showQuickServerAddresses(){
  const list=$('quickServerAddresses');
  list.replaceChildren(...quickServers().map(({address})=>{
    const option=document.createElement('option');
    option.value=address;
    return option;
  }));
}
function quickServerMessage(text,error=false){
  const message=$('serverMessage');
  message.textContent=text;
  message.classList.toggle('is-error',error);
}
function quickServerAddress(){
  const input=$('serverAddress');
  const address=input.value.trim();
  if(validQuickServerAddress(address))return address;
  quickServerMessage('Geçerli bir sunucu adresi ve port gir (ör. sunucu:27015).',true);
  input.focus();
  return null;
}
$('serverConnect').addEventListener('click',()=>{
  const address=quickServerAddress();
  if(!address)return;
  quickServerMessage($('serverMode').value+' sunucusu için Steam bağlantısı açılıyor…');
  window.location.href='steam://connect/'+address;
});
$('serverSave').addEventListener('click',()=>{
  const address=quickServerAddress();
  if(!address)return;
  const rows=[{address,mode:$('serverMode').value},...quickServers().filter(row=>row.address!==address)];
  try{
    localStorage.setItem(quickServerStorage,JSON.stringify(rows.slice(0,20)));
    showQuickServerAddresses();
    quickServerMessage('Sunucu adresi bu tarayıcıya kaydedildi.');
  }catch{quickServerMessage('Tarayıcı sunucu adresini kaydetmeye izin vermedi.',true)}
});
showQuickServerAddresses();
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
      lineupStageLabel.textContent=done?'Mirage / T':'Mirage  /  Kitchen Window';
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
      if(!smokeArtwork.src)smokeArtwork.src='/static/lineup/smoke-cloud.png';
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
$('sidebarToggle').addEventListener('click',()=>{const collapsed=document.body.classList.toggle('sidebar-collapsed');$('sidebarToggle').setAttribute('aria-expanded',String(!collapsed));$('sidebarToggle').setAttribute('aria-label',collapsed?'Menüyü genişlet':'Menüyü daralt');});

if(window.matchMedia('(max-width:760px)').matches){document.body.classList.add('sidebar-collapsed');$('sidebarToggle').setAttribute('aria-expanded','false');$('sidebarToggle').setAttribute('aria-label','Menüyü genişlet');}
