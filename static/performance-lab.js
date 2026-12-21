(()=>{
 const M=window.PerformanceModel,escape=window.LineupCatalog.esc;
 const format=v=>v===null||v===undefined?'—':Number(v).toFixed(2);
 const labels={kd:'K/D',adr:'ADR',hs:'HS %'};
 function describe(r){
   const date=M.timestamp(r.finished_at);
   return [date?new Date(date).toLocaleDateString('tr-TR'):'Tarih yok',r.won===true?'Galibiyet':r.won===false?'Mağlubiyet':''].filter(Boolean).join(' · ');
 }
 function renderSelection(root,row){
   const side=root.querySelector('.arena-selection');
   if(!side||!row)return;
   root.dataset.selected=String(row.match_id??'');
   const metric=(label,value)=>'<div><dt>'+label+'</dt><dd>'+escape(value??'—')+'</dd></div>';
   const result=row.won===true?'Galibiyet':row.won===false?'Mağlubiyet':'Sonuç bilinmiyor';
   const date=M.timestamp(row.finished_at);
   side.innerHTML=`<div class="arena-match-title">
       ${matchScene(row.map)}
       <div><strong>${escape(M.displayMap(row.map)||'Bilinmiyor')}</strong><span>${date?new Date(date).toLocaleDateString('tr-TR'):'Tarih yok'}</span></div>
       <div><strong dir="ltr">${escape(row.score||'—')}</strong><span>${result}</span></div>
     </div>
     <dl>${metric('K/D',format(row.kd))}${metric('ADR',format(row.adr))}${metric('HS %',row.hs==null?'—':format(row.hs)+'%')}
     ${metric('K',row.kills)}${metric('D',row.deaths)}${metric('A',row.assists)}</dl>
     ${row.room?'<a href="'+escape(row.room)+'" target="_blank" rel="noopener noreferrer">FACEIT’te aç ↗</a>':''}`;
 }
 // Only the plot stretches to fit the panel. Keep the markers circular on narrow screens.
 const markerSize=typeof ResizeObserver==='function'?new ResizeObserver(entries=>{
   for(const {target,contentRect:{width,height}} of entries){
     if(!width||!height)continue;
     const view=target.viewBox.baseVal;
     target.style.setProperty('--marker-ratio',String(height*view.width/(width*view.height)));
   }
 }):null;
 function inspect(root,records=[],isSummary=false,selected){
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
     if(svg.matches('.performance-plot')&&svg.isConnected)markerSize?.observe(svg);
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
       renderSelection(root,row);
       pop.replaceChildren();
       const title=document.createElement('strong');title.textContent=p.dataset.tip;pop.append(title);
       if(row){
         const fields=[['K/D',row.kd],['ADR',row.adr],['HS %',row.hs],['K',row.kills],['D',row.deaths],['A',row.assists],['K/R',row.kr],['Round',row.rounds],['Damage',row.damage],['MVP',row.mvps],['HS',row.heads],['Skor',row.score],['Mod',row.mode]];
         for(const [name,v] of fields){
           if(root.id==='faceitPerformanceLab'&&['K/D','ADR','HS %','K','D','A','Skor'].includes(name))continue;
           if(v==null||v==='')continue;
           const tag=document.createElement('span');const label=document.createElement('span');label.textContent=name;tag.append(label,' '+v);pop.append(tag);
         }
         if(row.room&&root.id!=='faceitPerformanceLab'){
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
     const retained=selected?points.findIndex(p=>String(records[Number(p.dataset.row)]?.match_id)===selected):-1;
     show(retained>=0?retained:points.length-1);
   }
 }
 function chart(rows,key){
   const points=rows.map((r,i)=>({i,v:M.num(r[key])})).filter(p=>p.v!==null);
   if(points.length<2)return '<p class="notice">Grafik için en az iki geçerli ölçüm gerekli.</p>';
   const lo=Math.min(...points.map(p=>p.v)),hi=Math.max(...points.map(p=>p.v));
   const pad=hi===lo?Math.max(.1,Math.abs(hi)*.08):(hi-lo)*.11;
   const min=Math.max(0,lo-pad),max=key==='hs'?Math.min(100,hi+pad):hi+pad,span=max-min||1;
   const xy=p=>[12+p.i*676/(rows.length-1),196-(p.v-min)/span*184];
   const lines=[];
   for(const p of points){
     if(!lines.length||lines.at(-1).at(-1).i!==p.i-1)lines.push([]);
     lines.at(-1).push(p);
   }
   const uid='arenaFill'+(++gradientId);
   const paths=lines.map(series=>{
     const line=series.map((p,i)=>(i?'L':'M')+xy(p).join(',')).join(' ');
     return `<path d="${line}V200H${xy(series[0])[0]}Z" fill="url(#${uid})"/><path class="plot-line" d="${line}" vector-effect="non-scaling-stroke"/>`;
   }).join('');
   const grid=[12,58,104,150,196].map(y=>'<path class="plot-grid" d="M12 '+y+'H688"/>').join('');
   const dots=points.map(p=>{
     const [x,y]=xy(p),r=rows[p.i];
     const tip='Kayıt '+(p.i+1)+' · '+(M.displayMap(r.map)||'Bilinmiyor')+' · '+describe(r)+' · '+(faceitLabels[key]||labels[key])+' '+format(p.v);
     return `<circle data-row="${p.i}" data-tip="${escape(tip)}" cx="${x}" cy="${y}" r="5"><title>${escape(tip)}</title></circle>`;
   }).join('');
   return `<div class="arena-axis" aria-hidden="true"><span>${format(max)}</span><span>${format((min+max)/2)}</span><span>${format(min)}</span></div>
     <svg class="performance-plot" viewBox="0 0 700 210" preserveAspectRatio="none" role="img" aria-label="${(faceitLabels[key]||labels[key])} kayıt sırası grafiği">
       <defs><linearGradient id="${uid}" x2="0" y2="1"><stop stop-color="#85beff" stop-opacity=".37"/><stop offset="1" stop-color="#78a9d9" stop-opacity="0"/></linearGradient></defs>
       ${grid}${paths}${dots}
     </svg><div class="plot-reader"></div>`;
 }
 let gradientId=0;
 const faceitLabels={kd:'K/D',adr:'ADR',hs:'HS %',kr:'K/R',kills:'K'};
 function spark(rows,key){
   const values=rows.map(r=>M.num(r[key]));
   const valid=values.filter(v=>v!==null);
   if(valid.length<2)return '';
   const min=Math.min(...valid),span=Math.max(...valid)-min;
   const path=values.map((v,i)=>v===null?'':((i&&values[i-1]!==null)?'L':'M')+(2+i*116/(rows.length-1))+','+(span?29-(v-min)/span*25:16)).join(' ');
   return '<svg viewBox="0 0 120 34" preserveAspectRatio="none" aria-hidden="true"><path vector-effect="non-scaling-stroke" d="'+path+'"/></svg>';
 }
 function renderFaceit(host,all){
   let key=host.dataset.metric||'adr',limit=Number(host.dataset.limit)||30;
   const average=k=>M.mean(all.map(r=>r[k]));
   const kda=['kills','deaths','assists'].map(k=>average(k)?.toFixed(0)??'—').join(' / ');
   const tabs=Object.entries(faceitLabels).map(([k,name])=>{
     const delta=M.change(all,k);
     const value=k==='kills'?kda:format(average(k))+(k==='hs'&&average(k)!=null?'%':'');
     const caption=k==='kills'?'K/D/A':name;
     const text=delta?'Son '+delta.size+' / önceki '+delta.size+': '+(delta.delta>=0?'+':'')+format(delta.delta)+(k==='hs'?' yüzde puan':''):'Karşılaştırma için en az 6 ölçüm gerekli';
     return `<article><button type="button" data-metric="${k}" aria-pressed="${k===key}">
       <small>${caption}</small><strong data-metric-value="${caption}">${value}</strong>
       ${spark(all,k)}<span>${k==='kills'?'K · ':''}${text}</span></button></article>`;
   }).join('');
   host.innerHTML=`<section class="arena-headline"><h2>Maç ortalamaları</h2><span>${all.length} kayıt</span></section>
     <div class="performance-kpis">${tabs}</div>
     <section class="arena-main"><div class="arena-chart-heading">
       <h2><span>Performans</span> <b></b></h2>
       <div class="arena-range" aria-label="Son maçlar"><span>Son maçlar</span>${[10,20,30].filter(n=>all.length>n-10).map(n=>'<button type="button" data-limit="'+n+'">'+Math.min(n,all.length)+'</button>').join('')}</div>
     </div>
     <div class="arena-workbench"><div class="performance-chart"></div><aside class="arena-selection"></aside></div>
     <details class="arena-data"><summary>Grafik değerlerini tablo olarak incele</summary>
       <p>${all.length} analiz edilmiş kayıt. API listesinin ters sırası gösterilir; tarihsiz kayıtlar olabilir. Eksik değerler ortalamaya katılmaz.</p>
       <div class="performance-scroll" tabindex="0"><table><thead><tr><th>Kayıt</th><th>Harita</th><th>Tarih / sonuç</th><th>K/D</th><th>ADR</th><th>HS %</th><th>K/R</th><th>K/D/A</th></tr></thead><tbody></tbody></table></div>
     </details></section>`;
   const plot=host.querySelector('.performance-chart');
   function paint(){
     const rows=all.slice(-limit);
     const selected=host.dataset.selected;
     host.dataset.metric=key;host.dataset.limit=limit;
     host.querySelectorAll('[data-metric]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.metric===key)));
     host.querySelectorAll('[data-limit]').forEach(b=>b.setAttribute('aria-pressed',String(Math.min(+b.dataset.limit,all.length)===rows.length)));
     host.querySelector('.arena-chart-heading b').textContent=key==='kills'?'Kills':faceitLabels[key];
     host.querySelector('tbody').innerHTML=rows.map((r,i)=>`<tr><td>${i+1}</td><td>${escape(M.displayMap(r.map)||'Bilinmiyor')}</td><td>${escape(describe(r))}</td><td>${format(r.kd)}</td><td>${format(r.adr)}</td><td>${format(r.hs)}</td><td>${format(r.kr)}</td><td>${[r.kills,r.deaths,r.assists].map(v=>M.num(v)??'—').join(' / ')}</td></tr>`).join('');
     const oldPlot=plot.querySelector('.performance-plot');
     if(oldPlot)markerSize?.unobserve(oldPlot);
     plot.innerHTML=chart(rows,key);
     const side=host.querySelector('.arena-selection');
     side.hidden=!plot.querySelector('svg');
     side.replaceChildren();
     inspect(host,rows,false,selected);
   }
   paint();
   host.onclick=e=>{
     const b=e.target.closest('button[data-metric],button[data-limit]');
     if(!b)return;
     if(b.dataset.metric)key=b.dataset.metric;
     if(b.dataset.limit)limit=Number(b.dataset.limit);
     paint();
   };
 }
 function render(host,all,source){
 if(source==='FACEIT')return renderFaceit(host,all);
 const modes=source==='Steam'?[...new Set(all.map(r=>r.mode).filter(v=>typeof v==='string'&&v.trim()))]:[];
 const mode=modes.includes(host.dataset.mode)?host.dataset.mode:'';
 const rows=mode?all.filter(r=>r.mode===mode):all;
 const filter=modes.length?'<label>Maç modu <select data-mode><option value="">Tüm kayıtlar</option>'+modes.map(v=>'<option '+(mode===v?'selected':'')+' value="'+escape(v)+'">'+escape(v)+'</option>').join('')+'</select></label>':'';
 let key=host.dataset.metric||'adr';host.innerHTML=`<div class="performance-heading"><div><div class="eyebrow">${escape(source)} / PERFORMANCE LAB</div><h2>Performansını takip et</h2></div><div class="performance-switch">${Object.entries(labels).map(([k,l])=>`<button data-metric="${k}" aria-pressed="${key===k}">${l}</button>`).join('')}</div></div>${filter}<p>${rows.length} analiz edilmiş kayıt. ${source==='Steam'?'Sıra, sisteme eklenme sırasıdır; gerçek maç tarihi değildir. Farklı maç modları birlikte olabilir.':'API listesinin ters sırası gösterilir; tarihsiz kayıtlar olabilir.'} Eksik değerler ortalamaya katılmaz.</p><div class="performance-kpis">${Object.entries(labels).map(([k,l])=>{const c=M.change(rows,k);return `<article><small>${l} · maç ortalaması</small><strong>${format(M.mean(rows.map(r=>r[k])))}</strong><span>${c?`Son ${c.size} / önceki ${c.size}: ${c.delta>=0?'+':''}${format(c.delta)}${k==='hs'?' yüzde puan':''}`:'Karşılaştırma için en az 6 ölçüm gerekli'}</span></article>`}).join('')}</div><div class="performance-chart">${chart(rows,key)}</div><details><summary>Grafik değerlerini tablo olarak incele</summary><div class="performance-scroll"><table><thead><tr><th>Kayıt</th><th>Harita</th><th>Tarih / sonuç</th><th>K/D</th><th>ADR</th><th>HS %</th></tr></thead><tbody>${rows.map((r,i)=>`<tr><td>${i+1}</td><td>${escape(M.displayMap(r.map)||'Bilinmiyor')}</td><td>${escape(describe(r))}</td><td>${format(r.kd)}</td><td>${format(r.adr)}</td><td>${format(r.hs)}</td></tr>`).join('')}</tbody></table></div></details><h3>Harita bazında</h3><div class="performance-map-grid">${M.maps(rows).map(m=>`<article><b>${escape(M.displayMap(m.map))}</b><span>${m.count} kayıt</span><p>K/D ${format(m.kd)} · ADR ${format(m.adr)} · HS ${format(m.hs)}%</p>${m.count<3?'<small>Az veri · sonuç çıkarmak için daha fazla maç gerekli</small>':''}</article>`).join('')||'<p>Analiz edilmiş maç geldiğinde harita karşılaştırmaları burada görünecek.</p>'}</div>`;
 inspect(host,rows);
 host.onchange=e=>{if(e.target.matches('[data-mode]')){host.dataset.mode=e.target.value;render(host,all,source);host.querySelector('[data-mode]').focus()}};
 host.onclick=e=>{const b=e.target.closest('button[data-metric]');if(b){host.dataset.metric=b.dataset.metric;render(host,all,source);host.querySelector('[aria-pressed="true"]').focus({preventScroll:true})}};
 }
 window.renderPerformanceLab=(host,rows,source)=>render(host,rows,source);
 window.addEventListener('clone:account-changed',()=>document.getElementById('steamPerformanceLab')?.remove());
 window.addEventListener('clone:steam-analysis',e=>{let host=document.getElementById('steamPerformanceLab');if(!host){host=document.createElement('section');host.id='steamPerformanceLab';host.className='performance-lab';document.querySelector('#steamTab .tracking-results').before(host)}render(host,M.steam(e.detail),'Steam')});
 window.addEventListener('clone:faceit-analysis',e=>{
 const host=document.getElementById('faceitPerformanceLab'),dashboard=host?.closest('.dashboard');
 if(!dashboard)return;
 const history=new Map((e.detail.history||[]).filter(m=>m.match_id).map(m=>[String(m.match_id),m]));
 const extra=m=>{
   return {score:M.playerScore(m,e.detail.playerId),
     room:/^https:\/\/(?:www\.)?faceit\.com\//i.test(m?.faceit_url||'')?m.faceit_url:null};
 };
 const all=M.faceit(e.detail.items).map(row=>({...row,...extra(history.get(String(row.match_id)))}));
 const records=(e.detail.history||[]).map(m=>({...all.find(a=>a.match_id===m.match_id),match_id:m.match_id,...extra(m)}));
 if(dashboard)inspect(dashboard,records.concat(all),true);
 render(host,all,'FACEIT')});
})();
