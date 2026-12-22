(() => {
'use strict';
const C=window.LineupCatalog,esc=C.esc,host=document.getElementById('lineupsTab'),notes=window.NadeNotes;
const $=s=>host.querySelector(s);
let map='dust2',type='all',team='all',clan='',floor='upper',active=null,selected=[],query='',savedOnly=false;
let floorAuto=true,step=0,visible=6,groups=[],chosen=null,visibleRows=[],lastFocus=null;
let favorites;try{favorites=JSON.parse(localStorage.getItem('clonecs-nade-favorites')||'[]');if(!Array.isArray(favorites))favorites=[]}catch{favorites=[]}
const types={smoke:'Smoke',flash:'Flash',molotov:'Molotof',he:'HE'};
const multiFloor=()=>['vertigo','nuke','train'].includes(map),floorName=f=>f==='lower'?'Alt kat':'Üst kat';
const radar=f=>'/static/radars/de_'+map+(multiFloor()&&f==='lower'?'_lower':'')+'_radar_psd.png';
const langTR=()=>document.documentElement.lang==='tr';
const withPhotos=r=>Boolean(C.image(r.standImage)&&C.image(r.aimImage));
const world=r=>r.coordinateSpace==='world'&&[r.worldStart,r.viewAngles].every(a=>Array.isArray(a)&&a.length===3&&a.every(Number.isFinite));
const labels=['Duruş','Nişan','Atış'];
const scrollMode=()=>matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth';
// Each radar is cropped to its playable area, in percent of the source image: x, y, width, height.
const crops={ancient:[10,5,78,89],anubis:[12.5,0,76.5,98.5],cache:[.5,14.5,96.5,73.5],dust2:[2.5,0,95.5,100],inferno:[4.5,4,93,91],mirage:[7.5,12.5,87,80.5],nuke:[4,24.5,96,53.5],overpass:[13.5,0,80.5,100],train:[0,4,100,92],vertigo:[9.5,11.5,73,76]};
host.innerHTML=`
 <div class="ng">
  <header class="ng-heading">
   <div class="ng-mapbox"><h1><button id="mapPicker" aria-expanded="false" aria-controls="mapMenu"></button></h1><div id="mapMenu" class="ng-maps" role="group" aria-label="Harita" hidden></div></div>
   <div id="teamFilters" role="group" aria-label="Oynadığın taraf"></div>
   <div id="typeFilters" role="group" aria-label="Bomba türü"></div>
   <div class="ng-search">
    <input id="nadeSearch" type="search" placeholder="Atış ara: window, CT, market…" aria-label="Atış ara">
    <button id="savedFilter" aria-pressed="false" aria-label="Kaydettiklerim" title="Kaydettiklerim"><svg viewBox="0 0 24 24"><path d="M6 4q0-1 1-1h10q1 0 1 1v17l-6-4-6 4Z"/></svg></button>
   </div>
  </header>
  <div class="ng-grid">
   <section class="ng-radar">
    <div class="ng-hint"><p id="radarHint" aria-live="polite"></p><select id="proTeam" aria-label="Takım"></select><div id="floorFilters"></div></div>
    <div id="radarViewport" dir="ltr" tabindex="0" role="region" aria-label="Radar"><div id="radarSurface"></div></div>
   </section>
   <aside id="nadeCards" tabindex="-1"></aside>
  </div>
  <p class="ng-foot">Kaynaklı topluluk arşivi. Oyun güncellemeleri atışları etkileyebilir; rekabetçi maçtan önce antrenmanda dene. Çizgi başlangıç ve hedefi bağlar, uçuş yörüngesi değildir.</p>
 </div>
 <dialog id="nadeLightbox" aria-labelledby="ngPhotoCaption">
  <div class="ng-top"><strong id="ngPhotoCaption"></strong><button id="closeNadeImage" aria-label="Fotoğrafı kapat">Kapat ×</button></div>
  <div class="ng-photo-frame" tabindex="0"><img alt=""></div>
  <div class="ng-photo-controls"><button data-photo-step="-1" aria-label="Önceki">←</button><button data-enlarge>2×</button><button data-photo-step="1" aria-label="Sonraki">→</button></div>
 </dialog>`;
const vp=$('#radarViewport'),surface=$('#radarSurface'),cards=$('#nadeCards'),dialog=$('#nadeLightbox');

const own=source=>['CLONE LAB','Vantap GG'].includes(source);
function sourceLink(r){if(own(r.source))return 'Vantap GG';const url=typeof r.sourceUrl==='string'&&r.sourceUrl.startsWith('https://github.com/')?r.sourceUrl:'https://github.com/shimupan/lineupx';return '<a href="'+esc(url)+'" target="_blank" rel="noopener">'+esc(r.source||'LineupX')+'</a>'}
// Local wording is keyed by source record, never by title. Respect admin overrides.
const mirageNotes={
 'annotations-5e1b6aa1-c287-4bae-87b5-d4eeab48b329':['T başlangıcında köşeye tam yaslan.','Şemadaki yöne dön. Kaynakta nişan fotoğrafı yok.','Zıplayarak at (jump throw).'],
 'annotations-53157d39-88f0-4c3e-ab3a-36d6e4225594':['Köşeye tamamen yaslan.','Kulenin en üst noktasını hedefle.','Zıplayarak at (jump throw).'],
 'annotations-bce4337a-cef1-421e-9a7d-2a7e12bc852e':['CT başlangıcındaki köşeye yaslan.','Duvar kenarını üst derz çizgisiyle hizala.','Zıplayarak at (jump throw).'],
 'annotations-3984b4d0-b2fa-4c63-ab60-a986e1da1c36':['İşaretli başlangıç noktasına geç. Kaynak ayakta mı çömelerek mi atıldığını belirtmiyor.','Görsel nişan referansı paylaşılmamış.','Kaynakta ayrıntılı bırakma tarifi yok.'],
 'annotations-51f9368a-bf5c-4834-b63e-851bdef10cbb':['İkinci Kitchen Window konumu. Kaynakta duruş tarifi yok.','Bu konumun nişan açısını antrenman komutunda incele.','Kaynakta ayrıntılı bırakma tarifi yok.']
};
function externalCT(){
 if(map!=='mirage'||!['all','CT'].includes(team)||savedOnly||query||clan)return '';
 const links=[
 ['smoke','smokes/a-ramp-from-ct-spawn-98eb','CT → A Ramp','Sabit dur, sol tıkla zıplayarak at.'],
 ['flash','flashbangs/top-mid-from-ticket-booth-44d9','Ticket → Top Mid','Koşarken zıplayarak at.'],
 ['flash','flashbangs/deep-top-mid-from-catwalk-21a4','Catwalk → Deep Top Mid','B tabelasının önünden sabit jump throw.'],
 ['flash','flashbangs/window-from-jungle-281e','Jungle → Window','Sabit dur, sağ tıkla zıplayarak at.']
 ].filter(([t])=>type==='all'||type===t);
 return links.length?'<details class="ng-out" '+(type!=='all'?'open':'')+'><summary>Mirage · CT / CS2Tricks ('+links.length+')</summary><p>Görsel tarifler kaynakta açılır. Bu atışları oyunda test etmedik. Radar sayısına dahil değiller.</p>'+links.map(([t,u,n,h])=>'<a target="_blank" rel="noopener noreferrer" href="https://www.cs2tricks.com/nades/mirage/'+u+'">'+types[t]+' · '+n+' ↗<small>'+h+'</small></a>').join('')+'</details>':'';
}
function externalHE(){
 if(map!=='mirage'||(team!=='CT'&&team!=='all')||!['he','all'].includes(type)||savedOnly||query||clan)return '';
 const links=[
   ['b-apartments-he-from-van','Van → B Apartments','Koşarken'],
   ['a-ramp-he-from-jungle','Jungle → A Ramp','Yürüyüp zıplayarak'],
   ['a-ramp-he-from-a-site','A alanı → A Ramp','Yürürken'],
   ['a-site-he-from-ct-spawn','CT başlangıcı → A alanı','Koşarken'],
   ['connector-he-from-a-site','A alanı → Connector','Yürürken']
 ];
 return '<details class="atlas-source-note ng-out" '+(type==='he'?'open':'')+'><summary>Mirage · CT için 5 harici HE tarifi</summary>'+
 '<p>GamingTube BD profesyonel maçlardan derledi. Duruş ve nişan görselleri kaynağın sitesinde açılır. Güncel yamada burada denenmedi. Radar sayımına dahil değil.</p>'+
 links.map(([slug,name,how])=>'<a href="https://gamingtubebd.net/cs2/maps/mirage/nades/#'+slug+'" target="_blank" rel="noopener noreferrer">'+name+' · '+how+' sol tık ↗</a>').join('')+'</details>';
}
function alternate(r){
 if(r.source!=='CS2-Annotations'||r.coordinateSpace!=='world')return '';
 const entry={
  'annotations-3984b4d0-b2fa-4c63-ab60-a986e1da1c36':['mirage/molotovs/a-default-from-top-connector','Connector üstü → A Default','Sabit dur. Sol tıkla at.'],
  'annotations-5e1b6aa1-c287-4bae-87b5-d4eeab48b329':['dust2/smokes/xbox-from-t-spawn-corner','T başlangıcı → Xbox','Köşeye yaslan. Durduktan sonra sol tıkla jump throw yap.']
 }[r.id];
 if(!entry)return '';
 return '<aside class="vt-alt-guide"><b>'+entry[1]+'</b><small>Aynı hedef için ayrı bir atış. Nişan noktası bu kayıtla eşleştirilmedi.</small><span>'+entry[2]+'</span><a href="https://csnades.gg/'+entry[0]+'" target="_blank" rel="noopener noreferrer">CSNADES · Görsel rehber ↗</a></aside>';
}
const actions={j:'Zıplayarak at (jump throw).',mj:'Sol ve sağ tuşu birlikte kullanarak orta kuvvetle jump throw yap.',sj:'Bir adım atıp jump throw yap.',rj:'Koşarak jump throw yap.',l:'Sol tıkla at.',s:'Adım atarak bırak.',r:'Koşarak at.',w:'W ile ileri hareket ederken jump throw yap.',m:'Sol ve sağ tuşu birlikte kullanarak orta kuvvetle at.'};
const videoOf=r=>typeof r.video==='string'&&/^\/api\/lineup-videos\/[a-f0-9]{32}$/.test(r.video)?r.video:'';
// Clips recorded from the match itself: the throw, a cut 4 seconds in, then the landing.
const clipOf=r=>!videoOf(r)&&world(r)&&/^[a-f0-9]{8}$/.test(r.clip)?'/clips/'+r.id+'.mp4?v='+r.clip:'';
const posterOf=r=>'/static/lineup-posters/'+r.id+'.webp';
const clipMoments=[0,2.6,2.6];
const clipAim='Nişanı videodaki kareyle eşleştir. Bu adıma basınca video o karede durur.';
function recipe(r){
 if(own(r.source)||r.coordinateSpace==='manual'||videoOf(r))return [r.from,r.aim,r.throwType];
 if(r.source==='LineupX'&&notes.photos[r.id]){
   const [a,b,c]=notes.photos[r.id].split('|');
   return langTR()?[a,b,actions[c]||c]:['Match your position to the first photo.','Use the second photo to align your crosshair.',c==='j'?'Jump throw':c==='Normal atış yap.'?'Normal throw':'The source does not specify the throw button.'];
 }
 if(!world(r))return [r.from,r.aim,r.throwType];
 const local=r.source==='CS2-Annotations'&&mirageNotes[r.id];
 if(local&&langTR())return local;
 const stance=(r.from||'').trim(),aim=(r.aim||'').trim();
 const spawn=!stance||/^setpos/i.test(stance);
 const missing='Kaynakta ayrıntılı bırakma tarifi yok.';
 if(!langTR())return [spawn?'Start at the marked position.':stance,aim||'Use the recorded viewing angles.',r.jumpThrow?'Jump throw':'Check the original throw notes in the in-game guide.'];
 const [reference,move]=(Object.hasOwn(notes.aim,aim)?notes.aim[aim]:aim).split('|');
 const release=actions[move]||move||(r.jumpThrow?actions.j:missing);
 return [spawn?'Haritadaki başlangıç noktasına geç.':notes.stance[stance]||stance,reference||'Bakış açısını antrenman komutuyla eşleştir.',release];
}
function diagram(r,i){
 if(!world(r))return '';
 const target=i===2,x=target?r.tx:r.x,y=target?r.ty:r.y;
 const [pitch,yaw]=r.viewAngles;
 const grid='<path d="M-4 0h8M0-4v8" stroke="white" stroke-width=".15"/><circle r="1.7" fill="none" stroke="white" stroke-width=".24"/>';
 const pointer='<g transform="rotate('+(-yaw)+')"><path d="M0 0L18 -5V5Z" fill="#8dd9ff66"/><path d="M0 0H14m-2 -1.5L14 0l-2 1.5" stroke="#c3edff" fill="none" stroke-width=".42"/></g>';
 return `<div class="ng-sketch"><svg role="img" aria-label="${labels[i]}" viewBox="${i===0?[x-10.5,y-6,21,12].join(' '):[x-21,y-12,42,24].join(' ')}">
  <image width="100" height="100" href="${radar(target?r.targetFloor:r.startFloor)}"/>
  <g transform="translate(${x} ${y})">${i===1?pointer:grid}<circle r=".95" fill="${target?'#d9baff':'#9cdbff'}" stroke="#111724" stroke-width=".25"/></g>
  </svg><span dir="ltr" data-no-translate>${i===1?'Pitch '+pitch.toFixed(2)+'°  /  Yaw '+yaw.toFixed(2)+'°':(target?'B':'A')+'  ·  '+(target?r.worldTarget:r.worldStart)?.map(v=>Math.round(v)).join('  /  ')}</span></div>`;
}
const photos=r=>[r.standImage,r.aimImage,r.landingImage].map(C.image);
function guide(r){
 const media=photos(r),video=videoOf(r),clip=clipOf(r),words=recipe(r),current=media[step];
 const cmd=world(r)?'setpos_exact '+r.worldStart.join(' ')+'; setang '+r.viewAngles.join(' '):'';
 if(clip&&r.status==='demo-extracted')words[1]=clipAim;
 const visual=clip?`<video class="ng-video" data-clip controls muted loop playsinline ${scrollMode()==='smooth'?'autoplay':''} preload="metadata" aria-label="${esc(r.title)}" poster="${esc(posterOf(r))}" src="${esc(clip)}"></video>`:video?`<video class="ng-video" controls playsinline preload="metadata" src="${esc(video)}"></video>`:current?
  `<button data-photo="${step}" aria-label="Fotoğrafı büyüt"><img src="${esc(current)}" alt="${labels[step]}"><span>⤢</span></button>`:diagram(r,step);
 return `<div class="ng-top"><button data-close-detail>Geri</button>
  <button data-favorite="${r.id}" aria-pressed="${favorites.includes(r.id)}">${favorites.includes(r.id)?'Kaydedildi':'Kaydet'}</button></div>
  <div class="ng-title" data-kind="${r.type}">${C.icon(r.type)}<div><h2>${esc(r.title)}</h2>${meta(r,true)}</div></div>
  ${Object.keys(C.used(r)).length?'<div class="ng-teams"><strong>Bu atışı yapan takımlar</strong><p data-no-translate>'+Object.entries(C.used(r)).map(([name,n])=>'<span>'+esc(name)+' <b>'+n+'×</b></span>').join('')+'</p></div>':''}
  <div class="ng-media">${visual}</div>
  <div class="ng-instructions">${words.map((t,i)=>`<button data-step="${i}" aria-pressed="${i===step}"><b>${i+1}</b><span><strong>${labels[i]}</strong><span>${esc(t||'Bilgi yok')}</span></span></button>`).join('')}</div>
  ${cmd?`<details class="ng-command"><summary>Yerel antrenman komutu</summary><p>Komut konumu ve bakış açısını ayarlar, bombayı atmaz. Yalnızca kendi yerel antrenmanda <code>sv_cheats 1</code> açtıktan sonra konsola yapıştır. Hareketli atışlarda kaynak talimatındaki adımları da uygula.</p><code>${esc(cmd)}</code><button data-command="${esc(cmd)}">Komutu kopyala</button><span id="copyStatus" role="status"></span></details>`:''}
  ${r.workshopId&&/^\d+$/.test(r.workshopId)?'<a href="https://steamcommunity.com/sharedfiles/filedetails/?id='+r.workshopId+'" target="_blank" rel="noopener noreferrer">Oyun içi rehberi aç ↗</a>':''}
  ${r.aim&&r.source==='CS2-Annotations'?'<details><summary>Kaynak metni</summary><p data-no-translate>'+esc([r.from,r.aim].filter(Boolean).join(' · '))+'</p></details>':''}
  <p class="ng-credit">${r.status==='demo-extracted'?'<span>Maç kaydından çıkarıldı. Güncel oyunda tekrar test edilmedi.</span>'+(Array.isArray(r.events)?'<span data-no-translate>'+esc(r.events.join(', '))+'</span>':''):`${sourceLink(r)} · ${esc(own(r.author)?'Vantap GG':r.author)}${own(r.source)?'':'<span>Güncel oyunda tekrar test edilmedi.</span>'}${r.source==='LineupX'?'<span>2024 fotoğraf arşivi · Noktalar yaklaşık.</span>':''}`}</p>
  ${alternate(r)}`;
}
const meta=(r,full)=>`<small class="ng-meta"><span class="ng-side" data-side="${esc(r.team)}">${esc(r.team)}</span>${full?'<span>'+types[r.type]+'</span>':''}${multiFloor()?'<span>'+floorName(r.startFloor)+'</span>':''}${!full&&(clipOf(r)||videoOf(r))?'<span data-no-translate>Video</span>':''}${full?'':teamNote(r)}</small>`;
function teamNote(r){
 if(clan)return '<span data-no-translate>'+C.used(r)[clan]+'×</span>';
 const names=Object.keys(C.used(r));
 return names.length?'<span data-no-translate>'+esc(names.slice(0,3).join(', '))+(names.length>3?' +'+(names.length-3):'')+'</span>':'';
}
function browseRows(){return selected.length?selected.map(id=>visibleRows.find(r=>r.id===id)).filter(Boolean):onFloor()}
function list(rows){
 if(!rows.length)return '<div class="ng-none"><h2>Atış bulunamadı</h2><p>'+esc(C.error||'Bu filtreye uygun yerel kayıt yok.')+'</p><button data-reset>Filtreleri temizle</button></div>'+externalCT()+externalHE();
 const grouped=selected.length>0;
 return `<div class="ng-top"><h2>${grouped?'Bu bölgedeki atışlar':clan?'<span data-no-translate>'+esc(clan)+'</span>':'Atışlar'}</h2>${grouped?'<button data-close-detail>Haritaya dön</button>':'<span>'+rows.length+'</span>'}</div>
 <div id="nadeList">${rows.slice(0,grouped?rows.length:visible).map((r,i)=>{
   const pic=C.image(r.landingImage)||C.image(r.aimImage)||(clipOf(r)?posterOf(r):''),how=recipe(r)[2];
   return `<button data-active="${r.id}" data-kind="${r.type}">${grouped?'<b class="ng-number">'+(i+1)+'</b>':'<span class="ng-icon">'+C.icon(r.type)+'</span>'}
    <span><strong>${esc(r.title)}</strong>${meta(r)}${grouped&&how&&how.length<90?'<em>'+esc(how)+'</em>':''}</span>${pic?'<img src="'+esc(pic)+'" loading="lazy" alt="">':''}</button>`;
 }).join('')}</div>
 ${!grouped&&visible<rows.length?'<button data-more>Devamını göster</button>':''}
 ${grouped?'':externalCT()+externalHE()}`;
}

function onFloor(){
 return visibleRows.filter(r=>!multiFloor()||(r.targetFloor||'upper')===floor);
}
// Throws that land in the same place share one pin. Different grenade types never merge.
function targetGroups(rows,reach){
 const found=[];
 for(const r of rows){
   let g=found.find(g=>g.type===r.type&&Math.hypot(g.x-r.tx,g.y-r.ty)<reach);
   if(!g){g={type:r.type,x:r.tx,y:r.ty,items:[]};found.push(g)}
   g.items.push(r);
   g.x=g.items.reduce((s,i)=>s+i.tx,0)/g.items.length;g.y=g.items.reduce((s,i)=>s+i.ty,0)/g.items.length;
 }
 // Put the pin on a real landing spot. An average can end up inside a wall.
 for(const g of found){
   const from=r=>Math.hypot(g.x-r.tx,g.y-r.ty),best=g.items.reduce((a,b)=>from(b)<from(a)?b:a);
   g.x=best.tx;g.y=best.ty;
 }
 return found;
}
// Push overlapping pins apart. hx/hy keep the real spot, so a thin line can point back to it.
function spread(pins,width,height){
 pins.forEach((p,i)=>{p.px=p.hx+Math.cos(i*2.4)*.01;p.py=p.hy+Math.sin(i*2.4)*.01});
 for(let round=0;round<400;round++){
   let moved=false;
   for(let i=0;i<pins.length;i++)for(let j=i+1;j<pins.length;j++){
     const a=pins[i],b=pins[j],dx=b.px-a.px,dy=b.py-a.py;
     const ox=(a.w+b.w)/2+3-Math.abs(dx),oy=(a.h+b.h)/2+3-Math.abs(dy);
     if(ox<=0||oy<=0)continue;
     moved=true;
     const fa=a.fixed?0:b.fixed?1:.5,fb=1-fa;
     // Always taking the shorter way can lock pins in a row, so every third round tries the other axis.
     if((ox<oy)!==(round%3===2)){const s=dx<0?-1:1;a.px-=s*ox*fa;b.px+=s*ox*(b.fixed?0:fb)}
     else{const s=dy<0?-1:1;a.py-=s*oy*fa;b.py+=s*oy*(b.fixed?0:fb)}
   }
   for(const p of pins){p.px=Math.min(width-p.w/2-2,Math.max(p.w/2+2,p.px));p.py=Math.min(height-p.h/2-2,Math.max(p.h/2+2,p.py))}
   if(!moved)break;
 }
 return pins;
}
function drawRadar(){
 const [cx,cy,cw,ch]=crops[map];
 vp.style.setProperty('--ratio',String(cw/ch));
 const width=vp.clientWidth||560,height=width*ch/cw;
 const X=x=>(x-cx)/cw*width,Y=y=>(y-cy)/ch*height;
 const line=(a,b,c,d,cls)=>`<line class="${cls}" x1="${a.toFixed(1)}" y1="${b.toFixed(1)}" x2="${c.toFixed(1)}" y2="${d.toFixed(1)}"/>`;
 const at=(x,y)=>`left:${(x/width*100).toFixed(2)}%;top:${(y/height*100).toFixed(2)}%`;
 const other=f=>multiFloor()&&(f||'upper')!==floor;
 let lines='',marks='';
 groups=[];
 if(chosen){
   const r=chosen,start=!other(r.startFloor),end=!other(r.targetFloor);
   if(start&&end)lines=line(X(r.x),Y(r.y),X(r.tx),Y(r.ty),'ng-path');
   if(start)marks+=`<span class="ng-marker" data-kind="start" style="${at(X(r.x),Y(r.y))}">A</span>`;
   if(end)marks+=`<span class="ng-marker" data-kind="target" style="${at(X(r.tx),Y(r.ty))}">B</span>`;
 }else if(selected.length){
   const rows=browseRows(),n=rows.length,tx=rows.reduce((s,r)=>s+r.tx,0)/n,ty=rows.reduce((s,r)=>s+r.ty,0)/n;
   const pins=spread([{hx:X(tx),hy:Y(ty),w:34,h:34,fixed:true},...rows.map((r,i)=>({hx:X(r.x),hy:Y(r.y),w:28,h:28,r,i}))],width,height);
   for(const p of pins.slice(1)){
     lines+=line(p.hx,p.hy,pins[0].hx,pins[0].hy,'ng-path')+(Math.hypot(p.px-p.hx,p.py-p.hy)>8?line(p.px,p.py,p.hx,p.hy,'ng-lead'):'')+`<circle cx="${p.hx.toFixed(1)}" cy="${p.hy.toFixed(1)}" r="3"/>`;
     marks+=`<button class="ng-start" data-pick="${p.r.id}" ${other(p.r.startFloor)?'data-other':''} style="${at(p.px,p.py)}" aria-label="${p.i+1}. ${esc(p.r.title)}" title="${esc(p.r.title)}">${p.i+1}</button>`;
   }
   marks+=`<span class="ng-goal" data-kind="${rows[0].type}" style="${at(pins[0].hx,pins[0].hy)}">${C.icon(rows[0].type)}</span>`;
 }else{
   // Pins may touch, so they stay where the grenade really lands. Share more only when one would drift away.
   let reach=20*cw/width,pins;
   for(let tries=0;tries<4;tries++,reach*=1.2){
     groups=targetGroups(onFloor(),reach);
     pins=spread(groups.map((g,i)=>({hx:X(g.x),hy:Y(g.y),w:19,h:19,g,i})),width,height);
     if(!pins.some(p=>Math.hypot(p.px-p.hx,p.py-p.hy)>16))break;
   }
   // Upper right pins go first, so none of them covers the number of another.
   for(const p of [...pins].sort((a,b)=>(a.py-a.px)-(b.py-b.px))){
     const names=p.g.items.map(r=>r.title).join(', ');
     if(Math.hypot(p.px-p.hx,p.py-p.hy)>8)lines+=line(p.px,p.py,p.hx,p.hy,'ng-lead')+`<circle data-kind="${p.g.type}" cx="${p.hx.toFixed(1)}" cy="${p.hy.toFixed(1)}" r="3.5"/>`;
     marks+=`<button class="ng-pin" data-group="${p.i}" data-kind="${p.g.type}" style="${at(p.px,p.py)}" aria-label="${esc(names)}" title="${esc(names)}">${C.icon(p.g.type)}${p.g.items.length>1?'<b>'+p.g.items.length+'</b>':''}</button>`;
   }
 }
 surface.innerHTML=`<img draggable="false" src="${radar(floor)}" alt="${C.maps[map]} radar" style="left:${-cx/cw*100}%;top:${-cy/ch*100}%;width:${1e4/cw}%;height:${1e4/ch}%"><svg viewBox="0 0 ${width} ${height}" aria-hidden="true">${lines}</svg>${marks}`;
 $('#radarHint').innerHTML=chosen?'<b>A</b> <span>Başlangıç</span> <b>B</b> <span>Hedef</span>':selected.length?'Nereden atacağını seç. Numaralar listeyle aynı.':'Bombanın düşeceği yeri haritadan seç.';
}
function render(){
 const maps=C.read().maps,all=maps[map].lineups;
 // Search the displayed instructions as well as source callouts, then apply the same subset everywhere.
 const fold=v=>v.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replaceAll('ı','i');
 const terms=fold(query).split(/\s+/).filter(Boolean);
 const matches=list=>!terms.length?list:list.filter(r=>{
   const text=fold([r.title,r.team,r.type,types[r.type],r.from,r.aim,...recipe(r)].join(' '));
   return terms.every(t=>text.includes(t));
 });
 const total=r=>Object.values(C.used(r)).reduce((s,n)=>s+n,0),clans={};
 for(const r of all)for(const name of Object.keys(C.used(r)))clans[name]=(clans[name]||0)+1;
 if(!clans[clan])clan='';
 const opts={type,team,clan,savedOnly,favorites};
 const priority=r=>videoOf(r)||clipOf(r)?4:withPhotos(r)?3:r.aim&&r.from?2:r.aim?1:0;
 visibleRows=C.filterRows(matches(all),opts).sort((a,b)=>clan?C.used(b)[clan]-C.used(a)[clan]:priority(b)-priority(a)||total(b)-total(a));
 chosen=visibleRows.find(r=>r.id===active)||null;
 if(!chosen){
   active=null;
   if(multiFloor()&&visibleRows.length&&!onFloor().length&&!selected.length&&floorAuto)floor=visibleRows[0].targetFloor||'upper';
 }
 floorAuto=false;
 selected=selected.filter(id=>visibleRows.some(r=>r.id===id));
 $('#mapPicker').innerHTML=`<img src="/static/map-scenes/de_${map}.webp" alt=""><span>${C.maps[map]}</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>`;
 $('#mapMenu').innerHTML=Object.entries(C.maps).map(([id,name])=>`<button data-map="${id}" aria-pressed="${map===id}"><img loading="lazy" src="/static/map-scenes/de_${id}.webp" alt=""><span>${name}</span><small>${C.filterRows(matches(maps[id].lineups),{...opts,clan:''}).length}</small></button>`).join('');
 $('#teamFilters').innerHTML=['T','CT'].map(id=>`<button data-team="${id}" aria-pressed="${id===team}">${id}</button>`).join('');
 const pick=$('#proTeam');
 pick.hidden=!Object.keys(clans).length;
 pick.innerHTML='<option value="">Tüm takımlar</option>'+Object.entries(clans).sort((a,b)=>a[0].localeCompare(b[0])).map(([name,n])=>`<option data-no-translate value="${esc(name)}">${esc(name)} (${n})</option>`).join('');
 pick.value=clan;pick.toggleAttribute('data-on',Boolean(clan));
 $('#typeFilters').innerHTML=Object.entries(types).map(([id,name])=>`<button data-type="${id}" data-kind="${id}" aria-pressed="${type===id}">${C.icon(id)}<span>${name}</span></button>`).join('');
 $('#floorFilters').innerHTML=multiFloor()?['upper','lower'].map(f=>`<button data-floor="${f}" aria-pressed="${f===floor}">${floorName(f)}</button>`).join(''):'';
 $('#savedFilter').setAttribute('aria-pressed',String(savedOnly));
 drawRadar();
 cards.innerHTML=chosen?guide(chosen):list(browseRows());
}
function mapMenu(open){$('#mapMenu').hidden=!open;$('#mapPicker').setAttribute('aria-expanded',String(open))}
function clearSelection(){
 active=null;chosen=null;selected=[];step=0;visible=6;floorAuto=true;
}
function resetFilters(){
 clearSelection();type='all';team='all';clan='';query='';$('#nadeSearch').value='';savedOnly=false;
}
function pickMap(id){
 clearSelection();map=id;floor=map==='train'?'lower':'upper';mapMenu(false);render();
}
function reveal(){
 cards.focus({preventScroll:true});
 if($('.ng-grid').getBoundingClientRect().width<820||cards.getBoundingClientRect().top<66)cards.scrollIntoView({block:'start',behavior:scrollMode()});
}
function choose(r){
 active=r.id;chosen=r;step=0;floor=r.startFloor||'upper';render();reveal();
}
function selectStep(i){
 step=i;
 cards.querySelectorAll('[data-step]').forEach(b=>b.setAttribute('aria-pressed',String(+b.dataset.step===step)));
 const clip=$('.ng-video[data-clip]');
 if(clip){
   clip.currentTime=clipMoments[i];
   if(i===1)clip.pause();else clip.play().catch(()=>{});
 }else if(!videoOf(chosen)){
   const t=document.createElement('template');t.innerHTML=guide(chosen);
   $('.ng-media').replaceChildren(...t.content.querySelector('.ng-media').childNodes);
 }
 if(multiFloor()){
   floor=(step===2?chosen.targetFloor:chosen.startFloor)||'upper';
   $('#floorFilters').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.floor===floor)));
   drawRadar();
 }
}
function showPhoto(i){
 if(!chosen)return;
 const src=photos(chosen)[i];if(!src)return;
 selectStep(i);
 const frame=$('.ng-photo-frame');
 frame.classList.remove('expanded');$('[data-enlarge]').textContent='2×';
 const img=$('#nadeLightbox img');img.src=src;img.alt=labels[i];frame.scrollTo(0,0);
 $('#ngPhotoCaption').innerHTML='<span>'+labels[i]+'</span> · '+esc(chosen.title);
 if(!dialog.open)dialog.showModal();
 dialog.querySelectorAll('[data-photo-step]').forEach(b=>b.disabled=photos(chosen).filter(Boolean).length<2);
}
function photoDelta(delta){
 for(let n=1;n<4;n++){const i=(step+n*delta+3)%3;if(photos(chosen)[i]){showPhoto(i);break}}
}
dialog.addEventListener('keydown',e=>{
 if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();photoDelta(e.key==='ArrowRight'?1:-1)}
});
dialog.addEventListener('close',()=>{if(chosen)$('[data-photo]')?.focus({preventScroll:true})});
document.addEventListener('click',e=>{if(!e.target.closest?.('.ng-mapbox'))mapMenu(false)});
$('.ng-mapbox').addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('#mapMenu').hidden){mapMenu(false);$('#mapPicker').focus()}});
// Hovering a row shows where it is on the map, and the other way round.
for(const kind of ['pointerover','focusin'])host.addEventListener(kind,e=>{
 const id=e.target.closest?.('[data-active],[data-pick]'),key=id&&(id.dataset.active||id.dataset.pick);
 for(const el of host.querySelectorAll('.is-linked'))el.classList.remove('is-linked');
 if(!key)return;
 surface.querySelector('[data-pick="'+key+'"]')?.classList.add('is-linked');
 cards.querySelector('[data-active="'+key+'"]')?.classList.add('is-linked');
 const g=groups.findIndex(g=>g.items.some(r=>r.id===key));
 if(g>=0)surface.querySelector('[data-group="'+g+'"]')?.classList.add('is-linked');
});
$('#nadeSearch').oninput=e=>{query=e.target.value.trim();clearSelection();render()};
$('#proTeam').onchange=e=>{clan=e.target.value;clearSelection();render()};
host.onclick=async e=>{
 if(e.target===dialog){dialog.close();return}
 const b=e.target.closest('button');
 if(!b){if(selected.length&&!chosen&&e.target.closest('#radarViewport')){clearSelection();render()}return}
 if(b.id==='mapPicker'){mapMenu($('#mapMenu').hidden);return}
 const a=b.dataset;
 if(a.group!==undefined){
   const rows=groups[+a.group].items;
   lastFocus=b.getAttribute('aria-label');selected=rows.map(r=>r.id);
   if(rows.length===1)choose(rows[0]);else{render();surface.querySelector('[data-pick]')?.focus({preventScroll:true})}
   return;
 }
 if(a.pick){const r=visibleRows.find(r=>r.id===a.pick);if(r)choose(r);return}
 if(a.active){const r=visibleRows.find(r=>r.id===a.active);if(!selected.length)lastFocus=null;if(r)choose(r);return}
 if(a.closeDetail!==undefined){
   const back=active&&selected.length>1;
   if(chosen&&multiFloor())floor=chosen.targetFloor||'upper';
   if(back){active=null;step=0;render();reveal();return}
   clearSelection();render();
   const pin=[...surface.querySelectorAll('button')].find(p=>p.getAttribute('aria-label')===lastFocus);
   (pin||vp).focus({preventScroll:true});vp.scrollIntoView({block:'center',behavior:scrollMode()});return;
 }
 if(a.step!==undefined){
   selectStep(+a.step);
   const preview=$('.ng-media');
   if(preview.getBoundingClientRect().top<68)preview.scrollIntoView({block:'center',behavior:scrollMode()});
   return;
 }
 if(a.photo!==undefined){showPhoto(+a.photo);return}
 if(a.photoStep){photoDelta(+a.photoStep);return}
 if(b.id==='closeNadeImage'){dialog.close();return}
 if(a.enlarge!==undefined){
   const frame=$('.ng-photo-frame'),big=frame.classList.toggle('expanded');
   frame.scrollTo((frame.scrollWidth-frame.clientWidth)/2,(frame.scrollHeight-frame.clientHeight)/2);
   b.textContent=big?'1×':'2×';return;
 }
 if(a.command){
   const status=$('#copyStatus');
   try{await navigator.clipboard.writeText(a.command);status.textContent='Kopyalandı'}catch{status.textContent='Komutu yukarıdan seçip kopyalayabilirsin.'}
   return;
 }
 if(a.more!==undefined){
   const next=cards.querySelectorAll('[data-active]').length;visible+=12;
   cards.innerHTML=list(browseRows());
   cards.querySelectorAll('[data-active]')[next]?.focus({preventScroll:true});return;
 }
 if(a.favorite){
   const id=a.favorite;favorites=favorites.includes(id)?favorites.filter(v=>v!==id):[...favorites,id];
   try{localStorage.setItem('clonecs-nade-favorites',JSON.stringify(favorites))}catch{}
   if(!savedOnly||favorites.includes(id)){
     b.setAttribute('aria-pressed',String(favorites.includes(id)));b.textContent=favorites.includes(id)?'Kaydedildi':'Kaydet';return;
   }
   clearSelection();
 }else if(a.floor){floor=a.floor;if(!active){selected=[];visible=6}}
 else if(a.map){pickMap(a.map);$('#mapPicker').focus({preventScroll:true});return}
 else{
   clearSelection();
   // A pressed filter switches off again, so no separate "all" button is needed.
   if(a.team)team=team===a.team?'all':a.team;
   if(a.type)type=type===a.type?'all':a.type;
   if(b.id==='savedFilter')savedOnly=!savedOnly;
   if(a.reset!==undefined)resetFilters();
 }
 render();
 for(const k of ['team','type','floor'])if(a[k])$('[data-'+k+'="'+a[k]+'"]')?.focus({preventScroll:true});
};
// Without its clip, a throw still has the map drawing.
host.addEventListener('error',e=>{
 if(!e.target.matches?.('.ng-video[data-clip]')||!chosen)return;
 chosen.clip='';
 const t=document.createElement('template');t.innerHTML=guide(chosen);
 $('.ng-media').replaceChildren(...t.content.querySelector('.ng-media').childNodes);
},true);
window.addEventListener('clone:nades:open',async e=>{
 const d=e.detail||{};if(!Object.hasOwn(C.maps,d.map))return;
 await C.ready;resetFilters();pickMap(d.map);
 const r=visibleRows.find(r=>r.id===d.id);if(r)choose(r);
});
window.addEventListener('clone:nades:saved',()=>{
 resetFilters();savedOnly=true;
 const first=Object.entries(C.read().maps).find(([,m])=>m.lineups.some(r=>favorites.includes(r.id)));
 pickMap(first?.[0]||map);
});
window.addEventListener('clone:lineups:changed',render);
window.addEventListener('clone:language',render);
if(window.ResizeObserver)new ResizeObserver(()=>{if(vp.clientWidth)drawRadar()}).observe(vp);
render();
})();
