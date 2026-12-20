(()=>{
 const M=window.PerformanceModel,escape=window.LineupCatalog.esc;
 const format=v=>v===null||v===undefined?'—':Number(v).toFixed(2);
 const labels={kd:'K/D',adr:'ADR',hs:'HS %'};
 function describe(r){
   const date=M.timestamp(r.finished_at);
   return [date?new Date(date).toLocaleDateString('tr-TR'):'Tarih yok',r.won===true?'Galibiyet':r.won===false?'Mağlubiyet':''].filter(Boolean).join(' · ');
 }
 function inspect(root,records=[],isSummary=false){
   for(const box of root.querySelectorAll('.plot-reader')){
     const svg=box.previousElementSibling,points=[...svg.querySelectorAll('[data-tip]')];
     if(!points.length)continue;
     box.innerHTML='<output aria-live="polite"></output><div class="plot-controls" dir="ltr"><button type="button" aria-label="Önceki">‹</button><input type="range" min="1"><button type="button" aria-label="Sonraki">›</button></div><button type="button" class="plot-details" aria-expanded="false">Maç detayı</button><div class="plot-pop" hidden></div>';
     const [prev,next,more]=box.querySelectorAll('button'),slider=box.querySelector('input'),pop=box.lastElementChild;
     slider.max=points.length;
     slider.setAttribute('aria-label',(svg.getAttribute('aria-label')||'Grafik')+' · kayıt seç');
     let index=-1;
     const ns='http://www.w3.org/2000/svg';
     const cursor=document.createElementNS(ns,'g');
     cursor.setAttribute('class','plot-guide');
     cursor.innerHTML='<path stroke="currentColor" stroke-dasharray="3 4"/><circle r="8" stroke="currentColor" fill="none" stroke-width="2"/>';
     svg.append(cursor);
     function show(i,open=false){
       if(i<0||i>=points.length)return;
       const p=points[i],old=points[index];
       old?.classList.remove('plot-current');p.classList.add('plot-current');
       index=i;slider.value=i+1;prev.disabled=i===0;next.disabled=i===points.length-1;
       const read=(i+1)+' / '+points.length+' · '+p.dataset.tip;
       box.firstElementChild.textContent=read;
       slider.setAttribute('aria-valuetext',read);
       const x=p.cx.baseVal.value,y=p.cy.baseVal.value;
       cursor.firstElementChild.setAttribute('d','M0 '+(-y)+'V'+(svg.viewBox.baseVal.height-y-14));
       cursor.style.transform='translate('+x+'px,'+y+'px)';
       const row=isSummary?records.find(r=>r.match_id&&String(r.match_id)===p.dataset.match):records[Number(p.dataset.row)];
       pop.replaceChildren();
       const title=document.createElement('strong');title.textContent=p.dataset.tip;pop.append(title);
       if(row){
         const fields=[['K/D',row.kd],['ADR',row.adr],['HS %',row.hs],['K',row.kills],['D',row.deaths],['A',row.assists],['Round',row.rounds],['Skor',row.score],['Mod',row.mode]];
         for(const [name,v] of fields){
           if(v==null||v==='')continue;
           const tag=document.createElement('span');tag.textContent=name+' '+v;pop.append(tag);
         }
         if(row.room){
           const link=document.createElement('a');link.href=row.room;link.target='_blank';
           link.rel='noopener noreferrer';link.textContent='FACEIT ↗';pop.append(link);
         }
       }
       pop.hidden=!open;more.setAttribute('aria-expanded',String(open));
     }
     slider.oninput=()=>show(Number(slider.value)-1,true);
     prev.onclick=()=>show(index-1,true);next.onclick=()=>show(index+1,true);
     more.onclick=()=>show(index,pop.hidden);
     box.onkeydown=e=>{if(e.key==='Escape'&&!pop.hidden){show(index);more.focus({preventScroll:true})}};
     svg.onclick=e=>{
       const matrix=svg.getScreenCTM();if(!matrix)return;
       const x=new DOMPoint(e.clientX,e.clientY).matrixTransform(matrix.inverse()).x;
       const distance=p=>Math.abs(p.cx.baseVal.value-x);
       show(points.reduce((best,p,i)=>distance(p)<distance(points[best])?i:best,0),true);
     };
     show(points.length-1);
   }
 }
 function chart(rows,key){const points=rows.map((r,i)=>({i,v:M.num(r[key])})).filter(r=>r.v!==null);if(points.length<2)return '<p class="notice">Grafik için en az iki geçerli ölçüm gerekli.</p>';
 const lo=Math.min(...points.map(p=>p.v)),hi=Math.max(...points.map(p=>p.v)),span=hi-lo||1;
 const xy=p=>[60+p.i*602/Math.max(1,rows.length-1),160-(p.v-lo)/span*120];
 return `<small class="plot-bounds">En düşük ${format(lo)} · En yüksek ${format(hi)}</small><svg class="performance-plot" viewBox="0 0 700 200" role="img" aria-label="${labels[key]} kayıt sırası grafiği"><text x="0" y="36">${format(hi)}</text><text x="0" y="165">${format(lo)}</text><path class="plot-grid" d="M60 40H680 M60 100H680 M60 160H680"/><path class="plot-line" d="${points.map((p,i)=>(i?'L':'M')+xy(p).join(',')).join(' ')}"/>${points.map(p=>{const [x,y]=xy(p);const tip='Kayıt '+(p.i+1)+' · '+(M.displayMap(rows[p.i].map)||'Bilinmiyor')+' · '+describe(rows[p.i])+' · '+labels[key]+' '+format(p.v);return `<circle data-row="${p.i}" data-tip="${escape(tip)}" cx="${x}" cy="${y}" r="5"><title>${escape(tip)}</title></circle>`}).join('')}</svg><div class="plot-reader"></div>`;
 }
 function render(host,all,source){
 const modes=source==='Steam'?[...new Set(all.map(r=>r.mode).filter(v=>typeof v==='string'&&v.trim()))]:[];
 const mode=modes.includes(host.dataset.mode)?host.dataset.mode:'';
 const rows=mode?all.filter(r=>r.mode===mode):all;
 const filter=modes.length?'<label>Maç modu <select data-mode><option value="">Tüm kayıtlar</option>'+modes.map(v=>'<option '+(mode===v?'selected':'')+' value="'+escape(v)+'">'+escape(v)+'</option>').join('')+'</select></label>':'';
 let key=host.dataset.metric||'adr';host.innerHTML=`<div class="performance-heading"><div><div class="eyebrow">${escape(source)} / PERFORMANCE LAB</div><h2>Performansını takip et</h2></div><div class="performance-switch">${Object.entries(labels).map(([k,l])=>`<button data-metric="${k}" aria-pressed="${key===k}">${l}</button>`).join('')}</div></div>${filter}<p>${rows.length} analiz edilmiş kayıt. ${source==='Steam'?'Sıra, sisteme eklenme sırasıdır; gerçek maç tarihi değildir. Farklı maç modları birlikte olabilir.':'API listesinin ters sırası gösterilir; tarihsiz kayıtlar olabilir.'} Eksik değerler ortalamaya katılmaz.</p><div class="performance-kpis">${Object.entries(labels).map(([k,l])=>{const c=M.change(rows,k);return `<article><small>${l} · maç ortalaması</small><strong>${format(M.mean(rows.map(r=>r[k])))}</strong><span>${c?`Son ${c.size} / önceki ${c.size}: ${c.delta>=0?'+':''}${format(c.delta)}${k==='hs'?' yüzde puan':''}`:'Karşılaştırma için en az 6 ölçüm gerekli'}</span></article>`}).join('')}</div><div class="performance-chart">${chart(rows,key)}</div><details><summary>Grafik değerlerini tablo olarak incele</summary><div class="performance-scroll"><table><thead><tr><th>Kayıt</th><th>Harita</th><th>Tarih / sonuç</th><th>K/D</th><th>ADR</th><th>HS %</th></tr></thead><tbody>${rows.map((r,i)=>`<tr><td>${i+1}</td><td>${escape(M.displayMap(r.map)||'Bilinmiyor')}</td><td>${escape(describe(r))}</td><td>${format(r.kd)}</td><td>${format(r.adr)}</td><td>${format(r.hs)}</td></tr>`).join('')}</tbody></table></div></details><h3>Harita bazında</h3><div class="performance-map-grid">${M.maps(rows).map(m=>`<article><b>${escape(M.displayMap(m.map))}</b><span>${m.count} kayıt</span><p>K/D ${format(m.kd)} · ADR ${format(m.adr)} · HS ${format(m.hs)}%</p>${m.count<3?'<small>Az veri · sonuç çıkarmak için daha fazla maç gerekli</small>':''}</article>`).join('')||'<p>Analiz edilmiş maç geldiğinde harita karşılaştırmaları burada görünecek.</p>'}</div>`;
 inspect(host,rows);
 host.onchange=e=>{if(e.target.matches('[data-mode]')){host.dataset.mode=e.target.value;render(host,all,source);host.querySelector('[data-mode]').focus()}};
 host.onclick=e=>{const b=e.target.closest('[data-metric]');if(b){host.dataset.metric=b.dataset.metric;render(host,all,source);host.querySelector('[aria-pressed="true"]').focus({preventScroll:true})}};
 }
 window.renderPerformanceLab=(host,rows,source)=>render(host,rows,source);
 window.addEventListener('clone:account-changed',()=>document.getElementById('steamPerformanceLab')?.remove());
 window.addEventListener('clone:steam-analysis',e=>{let host=document.getElementById('steamPerformanceLab');if(!host){host=document.createElement('section');host.id='steamPerformanceLab';host.className='performance-lab';document.querySelector('#steamTab .tracking-results').before(host)}render(host,M.steam(e.detail),'Steam')});
 window.addEventListener('clone:faceit-analysis',e=>{document.getElementById('faceitPerformanceLab')?.remove();const host=document.createElement('section');host.id='faceitPerformanceLab';host.className='performance-lab';const dashboard=document.querySelector('#results .dashboard');
 const history=new Map((e.detail.history||[]).filter(m=>m.match_id).map(m=>[String(m.match_id),m]));
 const extra=m=>{
   const score=Object.values(m?.results?.score||{});
   return {score:score.length===2&&score.every(v=>Number.isInteger(v)&&v>=0)?score.join(' : '):null,
     room:/^https:\/\/(?:www\.)?faceit\.com\//i.test(m?.faceit_url||'')?m.faceit_url:null};
 };
 const all=M.faceit(e.detail.items).map(row=>({...row,...extra(history.get(String(row.match_id)))}));
 const records=(e.detail.history||[]).map(m=>({...all.find(a=>a.match_id===m.match_id),match_id:m.match_id,...extra(m)}));
 if(dashboard)inspect(dashboard,records.concat(all),true);
 if(dashboard)dashboard.querySelector('.performance-head').after(host);else document.getElementById('results').append(host);render(host,all,'FACEIT')});
})();
