(()=>{
 const M=window.PerformanceModel,escape=window.LineupCatalog.esc;
 const format=v=>v===null||v===undefined?'—':Number(v).toFixed(2);
 const labels={kd:'K/D',adr:'ADR',hs:'HS %'};
 function describe(r){
   const date=M.timestamp(r.finished_at);
   return [date?new Date(date).toLocaleDateString('tr-TR'):'Tarih yok',r.won===true?'Galibiyet':r.won===false?'Mağlubiyet':''].filter(Boolean).join(' · ');
 }
 function inspect(root){
   for(const box of root.querySelectorAll('.plot-reader')){
     const svg=box.previousElementSibling, points=[...svg.querySelectorAll('[data-tip]')];
     if(!points.length)continue;
     box.innerHTML='<output></output><input type="range" min="1" aria-label="Grafikteki kaydı seç">';
     const slider=box.lastElementChild;
     slider.max=points.length;
     slider.setAttribute('aria-label',(svg.getAttribute('aria-label')||'Grafik')+' · kayıt seç');
     let active;
     function show(i){
       if(active===points[i])return;
       active?.classList.remove('plot-current');
       active=points[i];active.classList.add('plot-current');
       slider.value=i+1;
       slider.setAttribute('aria-valuetext',active.dataset.tip);
       box.firstElementChild.textContent=active.dataset.tip;
     }
     slider.oninput=()=>show(Number(slider.value)-1);
     function nearest(e){
       const matrix=svg.getScreenCTM();if(!matrix)return;
       const x=new DOMPoint(e.clientX,e.clientY).matrixTransform(matrix.inverse()).x;
       const distance=p=>Math.abs(p.cx.baseVal.value-x);
       show(points.reduce((best,p,i)=>distance(p)<distance(points[best])?i:best,0));
     }
     svg.onclick=nearest;
     svg.onpointermove=e=>{if(e.pointerType==='mouse')nearest(e)};
     show(points.length-1);
   }
 }
 function chart(rows,key){const points=rows.map((r,i)=>({i,v:M.num(r[key])})).filter(r=>r.v!==null);if(points.length<2)return '<p class="notice">Grafik için en az iki geçerli ölçüm gerekli.</p>';
 const lo=Math.min(...points.map(p=>p.v)),hi=Math.max(...points.map(p=>p.v)),span=hi-lo||1;
 const xy=p=>[60+p.i*602/Math.max(1,rows.length-1),160-(p.v-lo)/span*120];
 return `<small class="plot-bounds">En düşük ${format(lo)} · En yüksek ${format(hi)}</small><svg class="performance-plot" viewBox="0 0 700 200" role="img" aria-label="${labels[key]} kayıt sırası grafiği"><text x="0" y="36">${format(hi)}</text><text x="0" y="165">${format(lo)}</text><path class="plot-grid" d="M60 40H680 M60 100H680 M60 160H680"/><path class="plot-line" d="${points.map((p,i)=>(i?'L':'M')+xy(p).join(',')).join(' ')}"/>${points.map(p=>{const [x,y]=xy(p);const tip='Kayıt '+(p.i+1)+' · '+rows[p.i].map+' · '+describe(rows[p.i])+' · '+labels[key]+' '+format(p.v);return `<circle data-tip="${escape(tip)}" cx="${x}" cy="${y}" r="5"><title>${escape(tip)}</title></circle>`}).join('')}</svg><div class="plot-reader"></div>`;
 }
 function render(host,all,source){
 const modes=source==='Steam'?[...new Set(all.map(r=>r.mode).filter(v=>typeof v==='string'&&v.trim()))]:[];
 const mode=modes.includes(host.dataset.mode)?host.dataset.mode:'';
 const rows=mode?all.filter(r=>r.mode===mode):all;
 const filter=modes.length?'<label>Maç modu <select data-mode><option value="">Tüm kayıtlar</option>'+modes.map(v=>'<option '+(mode===v?'selected':'')+' value="'+escape(v)+'">'+escape(v)+'</option>').join('')+'</select></label>':'';
 let key=host.dataset.metric||'adr';host.innerHTML=`<div class="performance-heading"><div><div class="eyebrow">${escape(source)} / PERFORMANCE LAB</div><h2>Performansını takip et</h2></div><div class="performance-switch">${Object.entries(labels).map(([k,l])=>`<button data-metric="${k}" aria-pressed="${key===k}">${l}</button>`).join('')}</div></div>${filter}<p>${rows.length} analiz edilmiş kayıt. ${source==='Steam'?'Sıra, sisteme eklenme sırasıdır; gerçek maç tarihi değildir. Farklı maç modları birlikte olabilir.':'API listesinin ters sırası gösterilir; tarihsiz kayıtlar olabilir.'} Eksik değerler ortalamaya katılmaz.</p><div class="performance-kpis">${Object.entries(labels).map(([k,l])=>{const c=M.change(rows,k);return `<article><small>${l} · maç ortalaması</small><strong>${format(M.mean(rows.map(r=>r[k])))}</strong><span>${c?`Son ${c.size} / önceki ${c.size}: ${c.delta>=0?'+':''}${format(c.delta)}${k==='hs'?' yüzde puan':''}`:'Karşılaştırma için en az 6 ölçüm gerekli'}</span></article>`}).join('')}</div><div class="performance-chart">${chart(rows,key)}</div><details><summary>Grafik değerlerini tablo olarak incele</summary><div class="performance-scroll"><table><thead><tr><th>Kayıt</th><th>Harita</th><th>Tarih / sonuç</th><th>K/D</th><th>ADR</th><th>HS %</th></tr></thead><tbody>${rows.map((r,i)=>`<tr><td>${i+1}</td><td>${escape(r.map||'Bilinmiyor')}</td><td>${escape(describe(r))}</td><td>${format(r.kd)}</td><td>${format(r.adr)}</td><td>${format(r.hs)}</td></tr>`).join('')}</tbody></table></div></details><h3>Harita bazında</h3><div class="performance-map-grid">${M.maps(rows).map(m=>`<article><b>${escape(m.map)}</b><span>${m.count} kayıt</span><p>K/D ${format(m.kd)} · ADR ${format(m.adr)} · HS ${format(m.hs)}%</p>${m.count<3?'<small>Az veri · sonuç çıkarmak için daha fazla maç gerekli</small>':''}</article>`).join('')||'<p>Analiz edilmiş maç geldiğinde harita karşılaştırmaları burada görünecek.</p>'}</div>`;
 inspect(host);
 host.onchange=e=>{if(e.target.matches('[data-mode]')){host.dataset.mode=e.target.value;render(host,all,source);host.querySelector('[data-mode]').focus()}};
 host.onclick=e=>{const b=e.target.closest('[data-metric]');if(b){host.dataset.metric=b.dataset.metric;render(host,all,source);host.querySelector('[aria-pressed="true"]').focus({preventScroll:true})}};
 }
 window.renderPerformanceLab=(host,rows,source)=>render(host,rows,source);
 window.addEventListener('clone:steam-analysis',e=>{let host=document.getElementById('steamPerformanceLab');if(!host){host=document.createElement('section');host.id='steamPerformanceLab';host.className='performance-lab';document.querySelector('.match-tracking').before(host)}render(host,M.steam(e.detail),'Steam')});
 window.addEventListener('clone:faceit-analysis',e=>{document.getElementById('faceitPerformanceLab')?.remove();const host=document.createElement('section');host.id='faceitPerformanceLab';host.className='performance-lab';const dashboard=document.querySelector('#results .dashboard');if(dashboard)inspect(dashboard);if(dashboard)dashboard.querySelector('.performance-head').after(host);else document.getElementById('results').append(host);render(host,M.faceit(e.detail.items),'FACEIT')});
})();
