(() => {
'use strict';
const C=window.LineupCatalog,esc=C.esc,host=document.getElementById('lineupsTab'),notes=window.NadeNotes;
const $=s=>host.querySelector(s);
let map='dust2',type='smoke',team='all',clan='',floor='upper',active=null,selected=[],query='',savedOnly=false;
let floorAuto=true,step=0,visible=6,groups=[],chosen=null,visibleRows=[];
// Where the map is zoomed to, in screen pixels. `home` is what the full map goes back to.
let look={k:1,x:0,y:0},free=false,home=null,fitted='',dragged=0;
const Nav=window.VantapNav;
let favorites;try{favorites=JSON.parse(localStorage.getItem('clonecs-nade-favorites')||'[]');if(!Array.isArray(favorites))favorites=[]}catch{favorites=[]}
const types={smoke:'Smoke',flash:'Flash',molotov:'Molotof',he:'HE'};
const multiFloor=()=>['vertigo','nuke','train'].includes(map),floorName=f=>f==='lower'?'Alt kat':'Üst kat';
const radar=f=>'/static/radars/de_'+map+(multiFloor()&&f==='lower'?'_lower':'')+'_radar_psd.webp';
const langTR=()=>document.documentElement.lang==='tr';
const withPhotos=r=>Boolean(C.image(r.standImage)&&C.image(r.aimImage));
const world=r=>r.coordinateSpace==='world'&&[r.worldStart,r.viewAngles].every(a=>Array.isArray(a)&&a.length===3&&a.every(Number.isFinite));
const labels=['Pozisyon','Crosshair','Atış'];
const scrollMode=()=>matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth';
// Each radar is cropped to its playable area, in percent of the source image: x, y, width, height.
const crops={ancient:[10,5,78,89],anubis:[12.5,0,76.5,98.5],cache:[.5,14.5,96.5,73.5],dust2:[2.5,0,95.5,100],inferno:[4.5,4,93,91],mirage:[7.5,12.5,87,80.5],nuke:[4,24.5,96,53.5],overpass:[13.5,0,80.5,100],train:[0,4,100,92],vertigo:[9.5,11.5,73,76]};
const arrow='<svg class="ng-arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12H5m6-7-7 7 7 7"/></svg>';
host.innerHTML=`
 <div class="ng">
  <header class="ng-heading">
   <div class="ng-mapbox"><h1><button id="mapPicker" aria-expanded="false" aria-controls="mapMenu"></button></h1><div id="mapMenu" class="ng-maps" role="group" aria-label="Harita" hidden></div></div>
   <div id="teamFilters" role="group" aria-label="Oynadığın taraf"></div>
   <div id="typeFilters" role="group" aria-label="Bomba türü"></div>
   <button id="moreFilters" aria-expanded="false" aria-controls="ngMore"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M7 12h10M10 17h4"/></svg><span>Filtre</span></button>
   <div id="ngMore" class="ng-more" hidden>
    <input id="nadeSearch" type="search" placeholder="Lineup ara: window, CT, market…" aria-label="Lineup ara" autocomplete="off">
    <select id="proTeam" aria-label="Takım"></select>
    <button id="savedFilter"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4h12v17l-6-4-6 4z"/></svg><span>Kaydettiklerim</span></button>
   </div>
  </header>
  <div class="ng-grid">
   <section class="ng-radar">
    <div class="ng-map">
     <div id="radarViewport" dir="ltr" tabindex="0" role="region" aria-label="Radar"><div id="radarSurface"></div></div>
     <button class="ng-all" data-all hidden>${arrow}<span>Tüm lineup’lar</span></button>
     <div id="floorFilters" role="group" aria-label="Kat"></div>
     <div class="ng-zoom"><button data-zoom="1" aria-label="Yakınlaştır">+</button><button data-zoom="-1" aria-label="Uzaklaştır">−</button></div>
    </div>
    <p id="radarHint" aria-live="polite"></p>
   </section>
   <aside id="nadeCards" tabindex="-1"></aside>
  </div>
 </div>
 <dialog id="nadeLightbox" aria-labelledby="ngPhotoCaption">
  <div class="ng-top"><strong id="ngPhotoCaption"></strong><button id="closeNadeImage" aria-label="Fotoğrafı kapat">Kapat ×</button></div>
  <div class="ng-photo-frame" tabindex="0"><img alt=""></div>
  <div class="ng-photo-controls"><button data-photo-step="-1" aria-label="Önceki">←</button><button data-enlarge>2×</button><button data-photo-step="1" aria-label="Sonraki">→</button></div>
 </dialog>`;
const vp=$('#radarViewport'),surface=$('#radarSurface'),cards=$('#nadeCards'),dialog=$('#nadeLightbox');

const own=source=>['CLONE LAB','Vantap GG','Vantap'].includes(source);
function sourceLink(r){if(own(r.source))return 'Vantap';const url=typeof r.sourceUrl==='string'&&r.sourceUrl.startsWith('https://github.com/')?r.sourceUrl:'https://github.com/shimupan/lineupx';return '<a href="'+esc(url)+'" target="_blank" rel="noopener">'+esc(r.source||'LineupX')+'</a>'}
// Local wording is keyed by source record, never by title. Respect admin overrides.
const mirageNotes={
 'annotations-5e1b6aa1-c287-4bae-87b5-d4eeab48b329':['T spawn’da köşeye tam yaslan.','Şemadaki yöne dön. Kaynakta crosshair fotoğrafı yok.','Jump throw at.'],
 'annotations-53157d39-88f0-4c3e-ab3a-36d6e4225594':['Köşeye tamamen yaslan.','Kulenin en üst noktasını hedefle.','Jump throw at.'],
 'annotations-bce4337a-cef1-421e-9a7d-2a7e12bc852e':['CT spawn’daki köşeye yaslan.','Crosshair’i duvar kenarıyla üst çizginin birleştiği yere koy.','Jump throw at.'],
 'annotations-3984b4d0-b2fa-4c63-ab60-a986e1da1c36':['Haritada işaretli yere geç. Kaynak ayakta mı crouch’ta mı atıldığını yazmıyor.','Kaynakta crosshair fotoğrafı yok.','Kaynakta nasıl atılacağı yazmıyor.'],
 'annotations-51f9368a-bf5c-4834-b63e-851bdef10cbb':['İkinci Kitchen Window yeri. Kaynakta nerede durulacağı yazmıyor.','Crosshair’in yerini setpos komutuyla bul.','Kaynakta nasıl atılacağı yazmıyor.']
};
function externalCT(){
 if(map!=='mirage'||team!=='CT'||savedOnly||query||clan)return '';
 const links=[
 ['smoke','smokes/a-ramp-from-ct-spawn-98eb','CT → A Ramp','Sabit dur, sol tıkla jump throw at.'],
 ['flash','flashbangs/top-mid-from-ticket-booth-44d9','Ticket → Top Mid','Koşarken jump throw at.'],
 ['flash','flashbangs/deep-top-mid-from-catwalk-21a4','Catwalk → Deep Top Mid','B tabelasının önünde sabit dur, jump throw at.'],
 ['flash','flashbangs/window-from-jungle-281e','Jungle → Window','Sabit dur, sağ tıkla jump throw at.']
 ].filter(([t])=>type==='all'||type===t);
 return links.length?'<details class="ng-out" '+(type!=='all'?'open':'')+'><summary>Mirage · CT / CS2Tricks ('+links.length+')</summary><p>Tarifler kaynağın kendi sitesinde açılır. Bu lineup’ları oyunda denemedik, radardaki sayıya dahil değiller.</p>'+links.map(([t,u,n,h])=>'<a target="_blank" rel="noopener noreferrer" href="https://www.cs2tricks.com/nades/mirage/'+u+'">'+types[t]+' · '+n+' ↗<small>'+h+'</small></a>').join('')+'</details>':'';
}
function externalHE(){
 if(map!=='mirage'||team==='T'||type!=='he'||savedOnly||query||clan)return '';
 const links=[
   ['b-apartments-he-from-van','Van → B Apartments','Koşarken'],
   ['a-ramp-he-from-jungle','Jungle → A Ramp','Yürürken jump throw,'],
   ['a-ramp-he-from-a-site','A site → A Ramp','Yürürken'],
   ['a-site-he-from-ct-spawn','CT spawn → A site','Koşarken'],
   ['connector-he-from-a-site','A site → Connector','Yürürken']
 ];
 return '<details class="atlas-source-note ng-out" '+(type==='he'?'open':'')+'><summary>Mirage · CT için başka siteden 5 HE lineup’ı</summary>'+
 '<p>GamingTube BD pro maçlardan derledi. Fotoğraflar kendi sitelerinde açılır. Güncel oyunda denemedik, radardaki sayıya dahil değiller.</p>'+
 links.map(([slug,name,how])=>'<a href="https://gamingtubebd.net/cs2/maps/mirage/nades/#'+slug+'" target="_blank" rel="noopener noreferrer">'+name+' · '+how+' sol tık ↗</a>').join('')+'</details>';
}
function alternate(r){
 if(r.source!=='CS2-Annotations'||r.coordinateSpace!=='world')return '';
 const entry={
  'annotations-3984b4d0-b2fa-4c63-ab60-a986e1da1c36':['mirage/molotovs/a-default-from-top-connector','Top Connector → A Default','Sabit dur. Sol tıkla at.'],
  'annotations-5e1b6aa1-c287-4bae-87b5-d4eeab48b329':['dust2/smokes/xbox-from-t-spawn-corner','T spawn → Xbox','Köşeye yaslan. Durduktan sonra sol tıkla jump throw at.']
 }[r.id];
 if(!entry)return '';
 return '<aside class="vt-alt-guide"><b>'+entry[1]+'</b><small>Aynı yere düşen başka bir lineup. Crosshair’in yeri buradakiyle aynı olmayabilir.</small><span>'+entry[2]+'</span><a href="https://csnades.gg/'+entry[0]+'" target="_blank" rel="noopener noreferrer">CSNADES · Görsel rehber ↗</a></aside>';
}
const actions={j:'Jump throw at.',mj:'Sol + sağ tıkla jump throw at.',sj:'Bir adım atıp jump throw at.',rj:'Koşarak jump throw at.',l:'Sol tıkla at.',s:'Bir adım atıp bırak.',r:'Koşarak at.',w:'W’ye basarken jump throw at.',m:'Sol + sağ tıkla at.'};
const videoOf=r=>typeof r.video==='string'&&/^\/api\/lineup-videos\/[a-f0-9]{32}$/.test(r.video)?r.video:'';
// Clips recorded from the match itself: the throw, a cut 4 seconds in, then the landing.
const clipOf=r=>!videoOf(r)&&world(r)&&/^[a-f0-9]{8}$/.test(r.clip)?'/clips/'+r.id+'.mp4?v='+r.clip:'';
const posterOf=r=>'/static/lineup-posters/'+r.id+'.webp';
const clipMoments=[0,2.6,2.6];
const clipAim='Crosshair’i videodaki kareyle aynı yere koy. Bu adıma basınca video o karede durur.';
// The source left the throw out. Such a step is only shown when it has a picture of its own.
const unknown=t=>/^(Kaynakta nasıl atılacağı yazmıyor|The source does not specify the throw|Check the original throw notes)/.test(t||'');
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
 const missing='Kaynakta nasıl atılacağı yazmıyor.';
 if(!langTR())return [spawn?'Start at the marked position.':stance,aim||'Use the recorded viewing angles.',r.jumpThrow?'Jump throw':'Check the original throw notes in the in-game guide.'];
 const [reference,move]=(Object.hasOwn(notes.aim,aim)?notes.aim[aim]:aim).split('|');
 const release=actions[move]||move||(r.jumpThrow?actions.j:missing);
 return [spawn?'Haritada işaretli yere geç.':notes.stance[stance]||stance,reference||'Crosshair’i setpos komutuyla ayarla.',release];
}
function diagram(r,i){
 if(!world(r))return '';
 const target=i===2,x=target?r.tx:r.x,y=target?r.ty:r.y;
 const [pitch,yaw]=r.viewAngles;
 const grid='<path d="M-4 0h8M0-4v8" stroke="white" stroke-width=".15"/><circle r="1.7" fill="none" stroke="white" stroke-width=".24"/>';
 const pointer='<g transform="rotate('+(-yaw)+')"><path d="M0 0L18 -5V5Z" fill="#8dd9ff66"/><path d="M0 0H14m-2 -1.5L14 0l-2 1.5" stroke="#c3edff" fill="none" stroke-width=".42"/></g>';
 return `<div class="ng-sketch"><svg role="img" aria-label="${labels[i]}" viewBox="${i===0?[x-10.5,y-6,21,12].join(' '):[x-21,y-12,42,24].join(' ')}">
  <image width="100" height="100" href="${radar(target?r.targetFloor:r.startFloor)}"/>
  <g transform="translate(${x} ${y})">${i===1?pointer:grid}<circle r=".95" fill="#fff" stroke="#161617" stroke-width=".25"/></g>
  </svg><span dir="ltr" data-no-translate>${i===1?'Pitch '+pitch.toFixed(2)+'°  /  Yaw '+yaw.toFixed(2)+'°':(target?r.worldTarget:r.worldStart)?.map(v=>Math.round(v)).join('  /  ')}</span></div>`;
}
const photos=r=>[r.standImage,r.aimImage,r.landingImage].map(C.image);
function guide(r){
 const media=photos(r),video=videoOf(r),clip=clipOf(r),words=recipe(r),current=media[step];
 const cmd=world(r)?'setpos_exact '+r.worldStart.join(' ')+'; setang '+r.viewAngles.join(' '):'';
 if(clip&&r.status==='demo-extracted')words[1]=clipAim;
 const visual=clip?`<video class="ng-video" data-clip controls muted loop playsinline ${scrollMode()==='smooth'?'autoplay':''} preload="metadata" aria-label="${esc(r.title)}" poster="${esc(posterOf(r))}" src="${esc(clip)}"></video>`:video?`<video class="ng-video" controls playsinline preload="metadata" src="${esc(video)}"></video>`:current?
  `<button data-photo="${step}" aria-label="Fotoğrafı büyüt"><img src="${esc(current)}" alt="${labels[step]}"><span>⤢</span></button>`:diagram(r,step);
 const saved=favorites.includes(r.id),mates=selected.map(id=>visibleRows.find(v=>v.id===id)).filter(Boolean),teams=Object.entries(C.used(r));
 return `<div class="ng-bar"><button data-all>${arrow}<span>Tüm lineup’lar</span></button>
  <button data-favorite="${r.id}" aria-pressed="${saved}">${saved?'Kaydedildi':'Kaydet'}</button></div>
  <div class="ng-title" data-kind="${r.type}">${C.icon(r.type)}<div><h2>${esc(r.title)}</h2>${meta(r,true)}</div></div>
  <div class="ng-media">${visual}</div>
  ${mates.length>1?'<div class="ng-mates" role="group" aria-label="Buraya düşen diğer lineup’lar"><span>Aynı yere düşenler</span><div>'+mates.map((m,i)=>`<button data-mate="${m.id}" aria-pressed="${m.id===r.id}" title="${esc(m.title)}" aria-label="${i+1}. ${esc(m.title)}" data-no-translate>${i+1}</button>`).join('')+'</div></div>':''}
  <div class="ng-instructions">${words.map((t,i)=>unknown(t)&&!media[i]?'':`<button data-step="${i}" aria-pressed="${i===step}"><b>${i+1}</b><span><strong>${labels[i]}</strong><span>${esc(t||'Bilgi yok')}</span></span></button>`).join('')}</div>
  ${teams.length?'<p class="ng-teams"><span>Atan takımlar</span> <span data-no-translate>'+teams.map(([name,n])=>esc(name)+' <b>'+n+'×</b>').join(', ')+'</span></p>':''}
  ${cmd?`<details class="ng-command"><summary>Konsol komutu (setpos)</summary><p>Kendi açtığın haritada <code>sv_cheats 1</code> yaz, sonra bunu yapıştır. Seni atış yerine koyar, bombayı sen atarsın.</p><code>${esc(cmd)}</code><button data-command="${esc(cmd)}">Komutu kopyala</button><span id="copyStatus" role="status"></span></details>`:''}
  <details class="ng-credit"><summary>Kaynak</summary>
   <p>${r.status==='demo-extracted'?'<span>Demodan çıkarıldı. Güncel oyunda tekrar test edilmedi.</span>'+(Array.isArray(r.events)?'<span data-no-translate>'+esc(r.events.join(', '))+'</span>':''):`${sourceLink(r)} · ${esc(own(r.author)?'Vantap':r.author)}${own(r.source)?'':'<span>Güncel oyunda tekrar test edilmedi.</span>'}${r.source==='LineupX'?'<span>2024 fotoğraf arşivi · Noktalar yaklaşık.</span>':''}`}</p>
   ${r.workshopId&&/^\d+$/.test(r.workshopId)?'<a href="https://steamcommunity.com/sharedfiles/filedetails/?id='+r.workshopId+'" target="_blank" rel="noopener noreferrer">Oyun içi rehberi aç ↗</a>':''}
   ${r.aim&&r.source==='CS2-Annotations'?'<p data-no-translate>'+esc([r.from,r.aim].filter(Boolean).join(' · '))+'</p>':''}
   ${alternate(r)}</details>`;
}
const meta=(r,full)=>`<small class="ng-meta"><span class="ng-side" data-side="${esc(r.team)}">${esc(r.team)}</span>${full?'<span>'+types[r.type]+'</span>':''}${multiFloor()?'<span>'+floorName(r.startFloor)+'</span>':''}${!full&&(clipOf(r)||videoOf(r))?'<span data-no-translate>Video</span>':''}${full?'':teamNote(r)}</small>`;
function teamNote(r){
 if(clan)return '<span data-no-translate>'+C.used(r)[clan]+'×</span>';
 const names=Object.keys(C.used(r));
 return names.length?'<span data-no-translate>'+esc(names.slice(0,3).join(', '))+(names.length>3?' +'+(names.length-3):'')+'</span>':'';
}
function browseRows(){return selected.length?selected.map(id=>visibleRows.find(r=>r.id===id)).filter(Boolean):onFloor()}
function list(rows){
 if(!rows.length)return '<div class="ng-none"><h2>Lineup bulunamadı</h2><p>'+esc(C.error||'Bu filtreye uygun yerel kayıt yok.')+'</p><button data-reset>Filtreleri temizle</button></div>'+externalCT()+externalHE();
 const grouped=selected.length>0;
 return `<div class="ng-top"><h2>${grouped?'Buraya düşen lineup’lar':clan?'<span data-no-translate>'+esc(clan)+'</span>':'Lineup’lar'}</h2>${grouped?'':'<span>'+rows.length+'</span>'}</div>
 <div id="nadeList">${rows.slice(0,grouped?rows.length:visible).map((r,i)=>{
   const pic=C.image(r.landingImage)||C.image(r.aimImage)||(clipOf(r)?posterOf(r):''),how=recipe(r)[2];
   return `<button data-active="${r.id}" data-kind="${r.type}">${grouped?'<b class="ng-number">'+(i+1)+'</b>':'<span class="ng-icon">'+C.icon(r.type)+'</span>'}
    <span><strong>${esc(r.title)}</strong>${meta(r)}${grouped&&how&&!unknown(how)&&how.length<90?'<em>'+esc(how)+'</em>':''}</span>${pic?'<img src="'+esc(pic)+'" loading="lazy" alt="">':''}</button>`;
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
// A smoke covers 144 units around its centre and a molotov a little less. Everything else just goes off.
const spread_={smoke:144,molotov:130},units={ancient:.01953,anubis:.01871,cache:.01776,dust2:.02219,inferno:.01993,mirage:.01953,nuke:.01395,overpass:.01878,train:.02392,vertigo:.02441};
const other=f=>multiFloor()&&(f||'upper')!==floor;
const size=()=>{const [,,cw,ch]=crops[map],width=vp.clientWidth||560;return {width,height:width*ch/cw}};
const place=(x,y)=>{const [cx,cy,cw,ch]=crops[map],{width,height}=size();return [(x-cx)/cw*width,(y-cy)/ch*height]};
function setLook(k,x,y,glide){
 const {width,height}=size(),tall=vp.clientHeight||height;
 k=Math.min(5,Math.max(1,k));if(k<1.04)k=1;
 look={k,x:Math.min(0,Math.max(width-width*k,x)),y:Math.min(0,Math.max(tall-height*k,y))};
 surface.classList.toggle('is-gliding',Boolean(glide)&&scrollMode()==='smooth');
 surface.style.transform=`translate(${look.x}px,${look.y}px) scale(${k})`;
 surface.style.setProperty('--k',k);
 vp.toggleAttribute('data-zoomed',k>1);
 $('[data-zoom="-1"]').disabled=k===1;$('[data-zoom="1"]').disabled=k===5;
}
function zoomAt(k,px,py,glide){
 k=Math.min(5,Math.max(1,k));free=true;
 setLook(k,px-(px-look.x)*k/look.k,py-(py-look.y)*k/look.k,glide);
}
// Bring the landing and the throwing spots close, so they never sit on top of each other.
function fit(rows,glide){
 const {width,height}=size(),tall=vp.clientHeight||height,pts=[];free=false;
 for(const r of rows){if(!other(r.targetFloor))pts.push(place(r.tx,r.ty));if(!other(r.startFloor))pts.push(place(r.x,r.y))}
 if(!pts.length){setLook(1,0,0,glide);return}
 const xs=pts.map(p=>p[0]),ys=pts.map(p=>p[1]),x0=Math.min(...xs),x1=Math.max(...xs),y0=Math.min(...ys),y1=Math.max(...ys);
 const k=Math.min(3.4,Math.max(1,Math.min((width-110)/Math.max(1,x1-x0),(tall-120)/Math.max(1,y1-y0))));
 setLook(k,width/2-(x0+x1)/2*k,tall/2-(y0+y1)/2*k,glide);
}
function drawRadar(glide){
 const [cx,cy,cw,ch]=crops[map];
 $('.ng-map').style.setProperty('--ratio',String(cw/ch));
 // Each view decides once where the map looks. After that the fingers do.
 const key=[map,floor,chosen?.id||selected.join(),size().width,vp.clientHeight].join('|');
 if(key!==fitted){
   fitted=key;
   if(chosen||selected.length)fit(chosen?[chosen]:browseRows(),glide);
   else if(home&&home.map===map)setLook(home.k,home.x,home.y,glide);
   else setLook(1,0,0,false);
 }
 const width=size().width*look.k,height=size().height*look.k;
 const X=x=>(x-cx)/cw*width,Y=y=>(y-cy)/ch*height;
 const line=(a,b,c,d,cls)=>`<line class="${cls}" x1="${a.toFixed(1)}" y1="${b.toFixed(1)}" x2="${c.toFixed(1)}" y2="${d.toFixed(1)}"/>`;
 const at=(x,y)=>`left:${(x/width*100).toFixed(2)}%;top:${(y/height*100).toFixed(2)}%`;
 // The landing is the loudest thing on the map: the area it covers, its icon and its name.
 const landing=r=>`${spread_[r.type]?`<i class="ng-area" data-kind="${r.type}" style="${at(X(r.tx),Y(r.ty))};width:${(spread_[r.type]*2*units[map]/cw*100).toFixed(2)}%"></i>`:''}<span class="ng-goal" data-spot="target" data-kind="${r.type}" style="${at(X(r.tx),Y(r.ty))}">${C.icon(r.type)}<em>Buraya düşer</em></span>`;
 let lines='',marks='';
 groups=[];
 if(chosen){
   const r=chosen,start=!other(r.startFloor),end=!other(r.targetFloor);
   if(start&&end)lines=line(X(r.x),Y(r.y),X(r.tx),Y(r.ty),'ng-path');
   if(start)marks+=`<span class="ng-from" data-spot="start" style="${at(X(r.x),Y(r.y))}"><em>Atış yeri</em></span>`;
   if(end)marks+=landing(r);
 }else if(selected.length){
   const rows=browseRows(),best=rows[0];
   const pins=spread([{hx:X(best.tx),hy:Y(best.ty),w:40,h:40,fixed:true},...rows.map((r,i)=>({hx:X(r.x),hy:Y(r.y),w:26,h:26,r,i}))],width,height);
   for(const p of pins.slice(1)){
     lines+=line(p.hx,p.hy,pins[0].hx,pins[0].hy,'ng-path')+(Math.hypot(p.px-p.hx,p.py-p.hy)>8?line(p.px,p.py,p.hx,p.hy,'ng-lead'):'');
     marks+=`<button class="ng-start" data-pick="${p.r.id}" ${other(p.r.startFloor)?'data-other':''} style="${at(p.px,p.py)}" aria-label="${p.i+1}. ${esc(p.r.title)}" title="${esc(p.r.title)}">${p.i+1}</button>`;
   }
   marks+=landing(best);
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
     if(Math.hypot(p.px-p.hx,p.py-p.hy)>8)lines+=line(p.px,p.py,p.hx,p.hy,'ng-lead');
     marks+=`<button class="ng-pin" data-group="${p.i}" data-kind="${p.g.type}" style="${at(p.px,p.py)}" aria-label="${esc(names)}" title="${esc(names)}">${C.icon(p.g.type)}${p.g.items.length>1?'<b>'+p.g.items.length+'</b>':''}</button>`;
   }
 }
 // The picture stays in place, so zooming never makes it blink.
 let img=surface.querySelector('img');
 if(!img){surface.innerHTML='<img draggable="false" alt=""><div class="ng-marks"></div>';img=surface.querySelector('img')}
 if(img.getAttribute('src')!==radar(floor))img.src=radar(floor);
 img.alt=C.maps[map]+' radar';
 img.style.cssText=`left:${-cx/cw*100}%;top:${-cy/ch*100}%;width:${1e4/cw}%;height:${1e4/ch}%`;
 surface.querySelector('.ng-marks').innerHTML=`<svg viewBox="0 0 ${width} ${height}" aria-hidden="true">${lines}</svg>${marks}`;
 const hint=$('#radarHint');
 hint.hidden=Boolean(chosen);
 hint.textContent=chosen?'':selected.length?'Nereden atacağını seç. Numaralar listeyle aynı.':'Bombanın düşeceği yeri haritadan seç.';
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
 $('#moreFilters').toggleAttribute('data-on',Boolean(query||clan||savedOnly));
 $('.ng-map').dataset.map=map;const before=$('.ng').dataset.view;$('.ng').dataset.view=chosen?'one':selected.length?'group':'all';
 $('.ng-all').hidden=!chosen&&!selected.length;
 // A filter can close the open throw. Then the address must not point at it any more.
 if(!chosen&&!selected.length&&before&&before!=='all'&&Nav.inside('lineups').includes('/'))Nav.view('',{},true);
 drawRadar(true);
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
 clearSelection();home=null;map=id;floor=map==='train'?'lower':'upper';mapMenu(false);render();Nav.view(map,{},true);
}
const narrow=()=>$('.ng-grid').getBoundingClientRect().width<820;
function reveal(){
 cards.focus({preventScroll:true});
 if(narrow())scrollTo({top:0,behavior:'instant'});
}
const keepHome=()=>{if(!chosen&&!selected.length)home={...look,map}};
function openGroup(rows){
 keepHome();Nav.view(map+'/at/'+rows[0].id,{up:1,ids:rows.map(r=>r.id)});
 selected=rows.map(r=>r.id);render();surface.querySelector('[data-pick]')?.focus({preventScroll:true});
}
function choose(r){
 const up=chosen?Nav.state().up||0:selected.length?2:1,swapIt=Boolean(chosen);
 keepHome();
 if(!selected.includes(r.id)){floor=r.targetFloor||'upper';selected=(targetGroups(onFloor(),3).find(g=>g.items.includes(r))?.items||[r]).map(i=>i.id)}
 Nav.view(map+'/'+r.id,{up,ids:selected},swapIt);
 active=r.id;chosen=r;step=0;floor=r.startFloor||'upper';render();reveal();
}
function showAll(){
 if(chosen&&multiFloor())floor=chosen.targetFloor||'upper';
 const back=Boolean(chosen||selected.length);
 clearSelection();floorAuto=false;render();if(back&&!host.hidden)vp.focus({preventScroll:true});
}
// Back, forward, reload and shared links all come through here.
window.addEventListener('clone:route',async e=>{
 const {tab,rest,data}=e.detail;if(tab!=='lineups')return;
 await C.ready;
 // The player may have opened something while the lists were loading. That view wins.
 if(Nav.inside('lineups')!==rest)return;
 if(dialog.open)dialog.close();
 const [m,a,b]=rest.split('/'),group=a==='at',id=group?b:a;
 if(Object.hasOwn(C.maps,m)&&m!==map){home=null;map=m;floor=map==='train'?'lower':'upper'}
 const r=id&&C.read().maps[map].lineups.find(r=>r.id===id);
 if(!r){showAll();return}
 if(!visibleRows.includes(r)){resetFilters();type=r.type}
 selected=Array.isArray(data.ids)?data.ids:[id];
 active=group?null:id;step=0;floor=(group?r.targetFloor:r.startFloor)||'upper';floorAuto=false;
 render();
});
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
   drawRadar(true);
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
 if(!dialog.open){dialog.showModal();Nav.cover(()=>dialog.close())}
 dialog.querySelectorAll('[data-photo-step]').forEach(b=>b.disabled=photos(chosen).filter(Boolean).length<2);
}
function photoDelta(delta){
 for(let n=1;n<4;n++){const i=(step+n*delta+3)%3;if(photos(chosen)[i]){showPhoto(i);break}}
}
dialog.addEventListener('keydown',e=>{
 if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();photoDelta(e.key==='ArrowRight'?1:-1)}
});
dialog.addEventListener('close',()=>{Nav.uncover();if(chosen)$('[data-photo]')?.focus({preventScroll:true})});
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
$('#moreFilters').onclick=()=>{const box=$('#ngMore');box.hidden=!box.hidden;$('#moreFilters').setAttribute('aria-expanded',String(!box.hidden))};
$('#nadeSearch').oninput=e=>{query=e.target.value.trim();clearSelection();render()};
$('#proTeam').onchange=e=>{clan=e.target.value;clearSelection();render()};
host.onclick=async e=>{
 if(e.target===dialog){dialog.close();return}
 if(Date.now()-dragged<350&&e.target.closest('#radarViewport'))return;
 const b=e.target.closest('button');
 if(!b){if(selected.length&&!chosen&&e.target.closest('#radarViewport'))Nav.up(true,showAll);return}
 if(b.id==='mapPicker'){mapMenu($('#mapMenu').hidden);return}
 const a=b.dataset;
 if(a.group!==undefined){
   const rows=groups[+a.group].items;
   if(rows.length===1)choose(rows[0]);else openGroup(rows);
   return;
 }
 if(a.pick){const r=visibleRows.find(r=>r.id===a.pick);if(r)choose(r);return}
 if(a.active){const r=visibleRows.find(r=>r.id===a.active);if(r)choose(r);return}
 if(a.all!==undefined){Nav.up(true,()=>{Nav.view('',{},true);showAll()});return}
 if(a.mate){const r=visibleRows.find(r=>r.id===a.mate);if(r&&r!==chosen){choose(r);cards.querySelector('[data-mate="'+r.id+'"]')?.focus({preventScroll:true})}return}
 if(a.zoom){const {width}=size();zoomAt(look.k*(a.zoom==='1'?1.6:1/1.6),width/2,tall()/2,true);drawRadar();return}
 if(a.step!==undefined){
   selectStep(+a.step);
   const preview=$('.ng-media');
   if(preview.getBoundingClientRect().top<60)preview.scrollIntoView({block:'center',behavior:scrollMode()});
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
 await C.ready;resetFilters();const known=C.read().maps[d.map].lineups.find(r=>r.id===d.id);if(known)type=known.type;pickMap(d.map);
 const r=visibleRows.find(r=>r.id===d.id);if(r)choose(r);
});
window.addEventListener('clone:nades:saved',()=>{
 resetFilters();savedOnly=true;$('#ngMore').hidden=false;$('#moreFilters').setAttribute('aria-expanded','true');
 const first=Object.entries(C.read().maps).find(([,m])=>m.lineups.some(r=>favorites.includes(r.id)));
 pickMap(first?.[0]||map);
});
window.addEventListener('clone:lineups:changed',render);
window.addEventListener('clone:language',render);
// Two fingers zoom the map itself, not the page. One finger moves it once it is zoomed in.
let hold=null;
const tall=()=>vp.clientHeight;
const spot=(t,box)=>[t.clientX-box.left,t.clientY-box.top];
function grab(touches){
 const box=vp.getBoundingClientRect(),pts=[...touches].slice(0,2).map(t=>spot(t,box));
 const mid=pts.length>1?[(pts[0][0]+pts[1][0])/2,(pts[0][1]+pts[1][1])/2]:pts[0];
 hold=pts.length?{n:pts.length,mid,gap:pts.length>1?Math.hypot(pts[0][0]-pts[1][0],pts[0][1]-pts[1][1]):0,look:{...look},moved:hold?.moved||false}:null;
}
function pull(touches){
 const from=hold;if(!from)return false;
 const box=vp.getBoundingClientRect(),pts=[...touches].slice(0,2).map(t=>spot(t,box));
 if(pts.length!==from.n)return false;
 // A single finger scrolls the page until the player zooms in.
 if(from.n===1&&(from.look.k===1||!free&&touches[0].pointerType!=='mouse'))return false;
 const mid=from.n>1?[(pts[0][0]+pts[1][0])/2,(pts[0][1]+pts[1][1])/2]:pts[0];
 if(from.n===1&&!from.moved&&Math.hypot(mid[0]-from.mid[0],mid[1]-from.mid[1])<6)return true;
 const k=Math.min(5,Math.max(1,from.n>1?from.look.k*Math.hypot(pts[0][0]-pts[1][0],pts[0][1]-pts[1][1])/from.gap:from.look.k));
 from.moved=true;free=true;
 setLook(k,mid[0]-(from.mid[0]-from.look.x)*k/from.look.k,mid[1]-(from.mid[1]-from.look.y)*k/from.look.k);
 return true;
}
function drop(){if(hold?.moved){dragged=Date.now();drawRadar()}hold=null}
vp.addEventListener('touchstart',e=>grab(e.touches),{passive:true});
vp.addEventListener('touchmove',e=>{if(pull(e.touches)&&e.cancelable)e.preventDefault()},{passive:false});
vp.addEventListener('touchend',e=>{if(e.touches.length)grab(e.touches);else drop()});
vp.addEventListener('touchcancel',drop);
vp.addEventListener('gesturestart',e=>e.preventDefault());
vp.addEventListener('pointerdown',e=>{if(e.pointerType==='mouse'&&e.button===0&&look.k>1)grab([e])});
addEventListener('pointermove',e=>{if(hold&&e.pointerType==='mouse')pull([e])});
addEventListener('pointerup',e=>{if(e.pointerType==='mouse')drop()});
vp.addEventListener('wheel',e=>{
 if(!e.ctrlKey&&!e.metaKey)return;
 e.preventDefault();const [x,y]=spot(e,vp.getBoundingClientRect());zoomAt(look.k*Math.exp(-e.deltaY/240),x,y);
 clearTimeout(vp.settle);vp.settle=setTimeout(drawRadar,120);
},{passive:false});
if(window.ResizeObserver)new ResizeObserver(()=>{if(vp.clientWidth)drawRadar()}).observe(vp);
render();
})();
