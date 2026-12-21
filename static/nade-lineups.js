(() => {
'use strict';
const C=window.LineupCatalog,esc=C.esc,host=document.getElementById('lineupsTab'),notes=window.NadeNotes;
const $=s=>host.querySelector(s);
let map='mirage',type='all',team='all',floor='upper',active=null,selected=[],query='',savedOnly=false,photosOnly=false,zoom=1;
let floorAuto=true,groupBy='start',step=0,visible=8,groups=[],chosen=null,visibleRows=[],lastFocus=null;
let favorites;try{favorites=JSON.parse(localStorage.getItem('clonecs-nade-favorites')||'[]');if(!Array.isArray(favorites))favorites=[]}catch{favorites=[]}
const types={smoke:'Smoke',flash:'Flash',molotov:'Molotof',he:'HE'};
const multiFloor=()=>['vertigo','nuke','train'].includes(map),floorName=f=>f==='lower'?'Alt kat':'Üst kat';
const radar=f=>'/static/radars/de_'+map+(multiFloor()&&f==='lower'?'_lower':'')+'_radar_psd.png';
const langTR=()=>document.documentElement.lang==='tr';
const withPhotos=r=>Boolean(C.image(r.standImage)&&C.image(r.aimImage));
const world=r=>r.coordinateSpace==='world'&&[r.worldStart,r.viewAngles].every(a=>Array.isArray(a)&&a.length===3&&a.every(Number.isFinite));
const labels=['Duruş','Nişan','Atış'];
const scrollMode=()=>matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth';
host.innerHTML=`
 <div class="ng">
  <header class="ng-heading"><h1>Nade <span>Lineups</span></h1>
    <div class="ng-search">
     <input id="nadeSearch" type="search" placeholder="Atış ara: window, CT, market…" aria-label="Atış ara">
     <button id="photoFilter" aria-pressed="false"><svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="2"/><path d="m4 18 5-4 3 2 4-5 5 5"/></svg>Fotoğraflı</button>
     <button id="savedFilter" aria-pressed="false"><svg viewBox="0 0 24 24"><path d="M6 4q0-1 1-1h10q1 0 1 1v17l-6-4-6 4Z"/></svg>Kaydettiklerim</button>
    </div>
  </header>
  <div class="ng-maps" role="group" aria-label="Harita"></div>
  <label class="ng-select">Harita<select id="atlasMapSelect">${Object.entries(C.maps).map(([id,name])=>'<option value="'+id+'">'+name+'</option>').join('')}</select></label>
  <div class="ng-filters"><div id="teamFilters" role="group" aria-label="Oynadığın taraf"></div><div id="typeFilters" role="group" aria-label="Bomba türü"></div></div>
  <div class="ng-grid">
   <section class="ng-radar">
    <div class="ng-top"><h2 id="radarName"></h2>
      <div class="ng-zoom"><button data-zoom="-1" aria-label="Uzaklaştır">−</button><button data-zoom="0" aria-label="Yakınlaştırmayı sıfırla">1×</button><button data-zoom="1" aria-label="Yakınlaştır">+</button></div>
    </div>
    <div class="ng-switch"><div><button data-by="start">Başlangıç</button><button data-by="end">Hedef</button></div><div id="floorFilters"></div></div>
    <div id="radarViewport" dir="ltr" tabindex="0" role="region" aria-label="Radar"><div id="radarSurface"></div></div>
    <p class="ng-caption">Simge: başlangıç · Halka: hedef bölgesi · Çizgi: bağlantı, uçuş yörüngesi değil</p>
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
function route(r){
 if(!r)return '';
 const start=!multiFloor()||r.startFloor===floor,end=!multiFloor()||r.targetFloor===floor;
 return '<svg class="ng-route '+r.type+'" viewBox="0 0 100 100">'+(start&&end?'<path d="M'+r.x+' '+r.y+' L'+r.tx+' '+r.ty+'"/>':'')+(end?'<circle cx="'+r.tx+'" cy="'+r.ty+'" r="2.2"/>':'')+(start?'<circle class="exact-start" cx="'+r.x+'" cy="'+r.y+'" r=".65"/>':'')+'</svg>';
}
// Local wording is keyed by source record, never by title. Respect admin overrides.
const mirageNotes={
 'annotations-5e1b6aa1-c287-4bae-87b5-d4eeab48b329':['T başlangıcında köşeye tam yaslan.','Şemadaki yöne dön. Kaynakta nişan fotoğrafı yok.','Zıplayarak at (jump throw).'],
 'annotations-53157d39-88f0-4c3e-ab3a-36d6e4225594':['Köşeye tamamen yaslan.','Kulenin en üst noktasını hedefle.','Zıplayarak at (jump throw).'],
 'annotations-bce4337a-cef1-421e-9a7d-2a7e12bc852e':['CT başlangıcındaki köşeye yaslan.','Duvar kenarını üst derz çizgisiyle hizala.','Zıplayarak at (jump throw).'],
 'annotations-3984b4d0-b2fa-4c63-ab60-a986e1da1c36':['İşaretli başlangıç noktasına geç. Kaynak ayakta mı çömelerek mi atıldığını belirtmiyor.','Görsel nişan referansı paylaşılmamış.','Kaynakta ayrıntılı bırakma tarifi yok.'],
 'annotations-51f9368a-bf5c-4834-b63e-851bdef10cbb':['İkinci Kitchen Window konumu. Kaynakta duruş tarifi yok.','Bu konumun nişan açısını antrenman komutunda incele.','Kaynakta ayrıntılı bırakma tarifi yok.']
};
function externalCT(){
 if(map!=='mirage'||!['all','CT'].includes(team)||savedOnly||photosOnly||query)return '';
 const links=[
 ['smoke','smokes/a-ramp-from-ct-spawn-98eb','CT → A Ramp','Sabit dur, sol tıkla zıplayarak at.'],
 ['flash','flashbangs/top-mid-from-ticket-booth-44d9','Ticket → Top Mid','Koşarken zıplayarak at.'],
 ['flash','flashbangs/deep-top-mid-from-catwalk-21a4','Catwalk → Deep Top Mid','B tabelasının önünden sabit jump throw.'],
 ['flash','flashbangs/window-from-jungle-281e','Jungle → Window','Sabit dur, sağ tıkla zıplayarak at.']
 ].filter(([t])=>type==='all'||type===t);
 return links.length?'<details class="ng-out" '+(type!=='all'?'open':'')+'><summary>Mirage · CT / CS2Tricks ('+links.length+')</summary><p>Görsel tarifler kaynakta açılır. Bu atışları oyunda test etmedik. Radar sayısına dahil değiller.</p>'+links.map(([t,u,n,h])=>'<a target="_blank" rel="noopener noreferrer" href="https://www.cs2tricks.com/nades/mirage/'+u+'">'+types[t]+' · '+n+' ↗<small>'+h+'</small></a>').join('')+'</details>':'';
}
function externalHE(){
 if(map!=='mirage'||(team!=='CT'&&team!=='all')||!['he','all'].includes(type)||savedOnly||photosOnly||query)return '';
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
 const media=photos(r),video=videoOf(r),words=recipe(r),current=media[step];
 const cmd=world(r)?'setpos_exact '+r.worldStart.join(' ')+'; setang '+r.viewAngles.join(' '):'';
 const nav=labels.map((label,i)=>`<button data-step="${i}" aria-pressed="${i===step}"><b>0${i+1}</b><span>${label}</span></button>`).join('');
 const visual=video?`<video class="ng-video" controls playsinline preload="metadata" src="${esc(video)}"></video>`:current?
  `<button data-photo="${step}" aria-label="Fotoğrafı büyüt"><img src="${esc(current)}" alt="${labels[step]}"><span>⤢</span></button>`:diagram(r,step);
 return `<div class="ng-top"><button data-close-detail>← <span>Haritaya dön</span></button>
  <button data-favorite="${r.id}" aria-pressed="${favorites.includes(r.id)}">${favorites.includes(r.id)?'Kaydedildi':'Kaydet'}</button></div>
  <div class="ng-title" data-kind="${r.type}">${C.icon(r.type)}<div><small>${esc(r.team)} · ${types[r.type]}</small><h2>${esc(r.title)}</h2></div></div>
  ${multiFloor()?'<div class="ng-floors">'+[r.startFloor,r.targetFloor].map((f,i)=>'<button data-floor="'+(f==='lower'?'lower':'upper')+'"><span>'+(i?'Hedef':'Başlangıç')+'</span> · '+floorName(f)+'</button>').join('')+'</div>':''}
  <div class="ng-steps">${nav}</div>
  <div class="ng-media">${visual}</div>
  <div class="ng-instructions">${words.map((t,i)=>`<button data-step="${i}" aria-pressed="${i===step}"><b>0${i+1}</b><span><strong>${labels[i]}</strong><span>${esc(t||'Bilgi yok')}</span></span></button>`).join('')}</div>
  ${cmd?`<details class="ng-command"><summary>Yerel antrenman komutu</summary><p>Komut konumu ve bakış açısını ayarlar, bombayı atmaz. Yalnızca kendi yerel antrenmanda <code>sv_cheats 1</code> açtıktan sonra konsola yapıştır. Hareketli atışlarda kaynak talimatındaki adımları da uygula.</p><code>${esc(cmd)}</code><button data-command="${esc(cmd)}">Komutu kopyala</button><span id="copyStatus" role="status"></span></details>`:''}
  ${world(r)&&!withPhotos(r)?'<p>Şema · Oyun koordinatları</p>':''}
  ${r.source==='LineupX'?'<p>2024 fotoğraf arşivi · Noktalar yaklaşık.</p>':''}
  ${r.workshopId&&/^\d+$/.test(r.workshopId)?'<a href="https://steamcommunity.com/sharedfiles/filedetails/?id='+r.workshopId+'" target="_blank" rel="noopener noreferrer">Oyun içi rehberi aç ↗</a>':''}
  ${!own(r.source)?'<p>Güncel oyunda tekrar test edilmedi.</p>':''}
  ${r.aim&&r.source==='CS2-Annotations'?'<details><summary>Kaynak metni</summary><p data-no-translate>'+esc([r.from,r.aim].filter(Boolean).join(' · '))+'</p></details>':''}
  <p class="ng-credit">${sourceLink(r)} · ${esc(own(r.author)?'Vantap GG':r.author)}</p>
  ${alternate(r)}`;
}
function browseRows(){return selected.length?visibleRows.filter(r=>selected.includes(r.id)):onFloor()}
function list(rows){
 const first=rows[0];
 if(!first)return '<div class="ng-none"><h2>Atış bulunamadı</h2><p>'+esc(C.error||'Bu filtreye uygun yerel kayıt yok.')+'</p><button data-reset>Filtreleri temizle</button></div>'+externalCT()+externalHE();
 return `<div class="ng-top"><h2>${selected.length?'Bu bölgedeki atışlar':'Atışlar'}</h2>${selected.length?'<button data-close-detail>Haritaya dön</button>':'<span>'+rows.length+'</span>'}</div>
 <div id="nadeList">${rows.slice(0,visible).map((r,i)=>{
   const pic=C.image(r.landingImage)||C.image(r.aimImage);
   const sub=recipe(r)[2];
   return `<button data-active="${r.id}" data-kind="${r.type}" class="${!i&&pic?'ng-featured':''}">
    ${pic?'<img src="'+esc(pic)+'" loading="lazy" alt="">':''}
    <span class="ng-icon">${C.icon(r.type)}</span>
    <span><small>${esc(r.team)} · ${types[r.type]}${multiFloor()?' · '+floorName(r.startFloor):''}</small>
    <strong>${esc(r.title)}</strong>${!i&&pic?'<span>'+esc(sub)+'</span>':''}</span><b>›</b></button>`;
 }).join('')}</div>
 ${visible<rows.length?'<button data-more>Devamını göster</button>':''}
 ${!selected.length?externalCT()+externalHE():''}`;
}

function onFloor(){
 return visibleRows.filter(r=>!multiFloor()||((groupBy==='start'?r.startFloor:r.targetFloor)||'upper')===floor);
}
function centerMap(){
 const rail=$('.ng-maps'),button=$('[data-map="'+map+'"]');
 if(!button||rail.scrollWidth<=rail.clientWidth)return;
 const rect=button.getBoundingClientRect(),box=rail.getBoundingClientRect();
 rail.scrollLeft+=rect.left+rect.width/2-box.left-box.width/2;
}
function drawRadar(){
 const rows=onFloor();
 const clustered=[];
 const size=Math.max(270,vp.clientWidth||560)*zoom;
 const minD=100*(size<440?34:39)/size;
 for(const r of rows){
   const x=groupBy==='start'?r.x:r.tx,y=groupBy==='start'?r.y:r.ty;
   let g=clustered.find(c=>Math.max(Math.abs(c.x-x),Math.abs(c.y-y))<minD);
   if(!g){g={x,y,type:r.type,items:[]};clustered.push(g)}
   if(g.type!==r.type)g.type='mixed';
   g.items.push(r);
 }
 groups=clustered;
 surface.style.width=zoom*100+'%';
 const pin=(x,y,label,kind)=>`<span class="ng-marker" style="left:${x}%;top:${y}%" data-kind="${kind}">${label}</span>`;
 let marks;
 if(chosen){
   marks=route(chosen)+(!multiFloor()||chosen.startFloor===floor?pin(chosen.x,chosen.y,'A','start'):'')+(!multiFloor()||chosen.targetFloor===floor?pin(chosen.tx,chosen.ty,'B','target'):'');
 }else{
   marks=groups.map((g,i)=>`<button class="ng-pin" data-group="${i}" data-kind="${g.type}" style="left:${g.x}%;top:${g.y}%" aria-pressed="${g.items.some(r=>selected.includes(r.id))}" aria-label="${esc(g.items.map(r=>r.title).join(', '))}" title="${esc(g.items.map(r=>r.title).join(' / '))}">${C.icon(g.type)}${g.items.length>1?'<b>'+g.items.length+'</b>':''}</button>`).join('');
 }
 surface.innerHTML=`<img draggable="false" src="${radar(floor)}" alt="${C.maps[map]} radar">${marks}`;
 $('#radarName').textContent=C.maps[map]+' · '+rows.length;
 $('[data-zoom="0"]').textContent=zoom+'×';
 $('[data-zoom="-1"]').disabled=zoom===1;$('[data-zoom="1"]').disabled=zoom===3;
 $('.ng-caption').innerHTML=chosen?'<b>A</b> <span>Başlangıç</span> · <b>B</b> <span>Hedef</span> · <span>Çizgi uçuş yörüngesi değildir.</span>':'<span>Haritadaki simgeye dokun. Aynı bölgedeki atışları sayı rozetiyle görebilirsin.</span>';
}
function render(){
 const maps=C.read().maps,all=maps[map].lineups;
 // Search the displayed instructions as well as source callouts. Apply the
 // same subset to map counts, team/type buttons, pins and the result list.
 const fold=v=>v.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replaceAll('ı','i');
 const terms=fold(query).split(/\s+/).filter(Boolean);
 const matches=list=>!terms.length?list:list.filter(r=>{
   const text=fold([r.title,r.team,r.type,types[r.type],r.from,r.aim,...recipe(r)].join(' '));
   return terms.every(t=>text.includes(t));
 });
 const subset=matches(all);
 const opts={type,team,savedOnly,favorites,photosOnly};
 const priority=r=>videoOf(r)?4:withPhotos(r)?3:r.aim&&r.from?2:r.aim?1:0;
 const filtered=opts=>C.filterRows(subset,opts);
 visibleRows=filtered(opts).sort((a,b)=>priority(b)-priority(a));
 chosen=visibleRows.find(r=>r.id===active)||null;
 if(!chosen){
   active=null;
   if(multiFloor()&&visibleRows.length&&!onFloor().length&&!selected.length&&floorAuto){
     const first=visibleRows[0];floor=(groupBy==='start'?first.startFloor:first.targetFloor)||'upper';
   }
 }
 floorAuto=false;
 selected=selected.filter(id=>visibleRows.some(r=>r.id===id));
 $('#atlasMapSelect').value=map;
 $('.ng-maps').innerHTML=Object.entries(C.maps).map(([id,name])=>`<button data-map="${id}" aria-pressed="${map===id}"><img loading="lazy" src="/static/map-scenes/de_${id}.webp" alt=""><span>${name}</span><small>${C.filterRows(id===map?subset:matches(maps[id].lineups),opts).length}</small></button>`).join('');
 centerMap();
 $('#teamFilters').innerHTML=[['all','İki taraf'],['T','T'],['CT','CT']].map(([id,name])=>`<button data-team="${id}" aria-pressed="${id===team}"><span>${name}</span><small>${filtered({...opts,team:id}).length}</small></button>`).join('');
 $('#typeFilters').innerHTML=[['all','Tümü'],...Object.entries(types)].map(([id,name])=>`<button data-type="${id}" data-kind="${id}" aria-pressed="${type===id}">${C.icon(id==='all'?'mixed':id)}<span>${name}</span><small>${filtered({...opts,type:id}).length}</small></button>`).join('');
 $('#floorFilters').innerHTML=multiFloor()?['upper','lower'].map(f=>`<button data-floor="${f}" aria-pressed="${f===floor}">${floorName(f)}</button>`).join(''):'';
 for(const b of host.querySelectorAll('[data-by]'))b.setAttribute('aria-pressed',String(groupBy===b.dataset.by));
 $('#photoFilter').setAttribute('aria-pressed',String(photosOnly));
 $('#savedFilter').setAttribute('aria-pressed',String(savedOnly));
 drawRadar();
 cards.innerHTML=chosen?guide(chosen):list(browseRows());
}
function clearSelection(){
 active=null;chosen=null;selected=[];step=0;visible=8;floorAuto=true;
}
function resetFilters(){
 clearSelection();type='all';team='all';query='';$('#nadeSearch').value='';savedOnly=false;photosOnly=false;groupBy='start';
}
function pickMap(id){
 clearSelection();map=id;floor=map==='train'?'lower':'upper';zoom=1;vp.scrollTo(0,0);render();
}
function reveal(){
 cards.focus({preventScroll:true});
 if($('.ng-grid').getBoundingClientRect().width<820||cards.getBoundingClientRect().top<66)cards.scrollIntoView({block:'start',behavior:scrollMode()});
}
function choose(r){
 active=r.id;chosen=r;step=0;floor=r.startFloor||'upper';zoom=1;render();reveal();
}
function selectStep(i){
 step=i;
 cards.querySelectorAll('[data-step]').forEach(b=>b.setAttribute('aria-pressed',String(+b.dataset.step===step)));
 if(!videoOf(chosen)){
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
$('#atlasMapSelect').onchange=e=>pickMap(e.target.value);
$('#nadeSearch').oninput=e=>{query=e.target.value.trim();clearSelection();render()};
host.onclick=async e=>{
 if(e.target===dialog){dialog.close();return}
 const b=e.target.closest('button');if(!b)return;
 const a=b.dataset;
 if(a.group!==undefined){
   const rows=groups[+a.group].items;
   lastFocus=b.getAttribute('aria-label');selected=rows.map(r=>r.id);visible=8;
   if(rows.length===1)choose(rows[0]);else{render();reveal()}
   return;
 }
 if(a.active){const r=visibleRows.find(r=>r.id===a.active);if(!selected.length)lastFocus=null;if(r)choose(r);return}
 if(a.closeDetail!==undefined){
   const back=active&&selected.length>1;
   if(chosen&&multiFloor())floor=(groupBy==='start'?chosen.startFloor:chosen.targetFloor)||'upper';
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
   const next=cards.querySelectorAll('[data-active]').length;visible+=8;
   cards.innerHTML=list(browseRows());
   cards.querySelectorAll('[data-active]')[next]?.focus({preventScroll:true});return;
 }
 if(a.zoom!==undefined){
   const x=(vp.scrollLeft+vp.clientWidth/2)/surface.offsetWidth,y=(vp.scrollTop+vp.clientHeight/2)/surface.offsetHeight;
   zoom=a.zoom==='0'?1:Math.min(3,Math.max(1,zoom+Number(a.zoom)*.5));drawRadar();
   vp.scrollTo(surface.offsetWidth*x-vp.clientWidth/2,surface.offsetHeight*y-vp.clientHeight/2);return;
 }
 if(a.favorite){
   const id=a.favorite;favorites=favorites.includes(id)?favorites.filter(v=>v!==id):[...favorites,id];
   try{localStorage.setItem('clonecs-nade-favorites',JSON.stringify(favorites))}catch{}
   if(!savedOnly||favorites.includes(id)){
     b.setAttribute('aria-pressed',String(favorites.includes(id)));b.textContent=favorites.includes(id)?'Kaydedildi':'Kaydet';return;
   }
   clearSelection();
 }else if(a.floor){floor=a.floor;if(!active){selected=[];visible=8}}
 else if(a.map){pickMap(a.map);$('[data-map="'+map+'"]').focus({preventScroll:true});return}
 else{
   clearSelection();
   if(a.by)groupBy=a.by;
   if(a.team)team=a.team;
   if(a.type)type=a.type;
   if(b.id==='photoFilter')photosOnly=!photosOnly;
   if(b.id==='savedFilter')savedOnly=!savedOnly;
   if(a.reset!==undefined)resetFilters();
 }
 render();
 for(const k of ['team','type','floor'])if(a[k])$('[data-'+k+'="'+a[k]+'"]')?.focus({preventScroll:true});
};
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
if(window.ResizeObserver)new ResizeObserver(()=>{if(vp.clientWidth){drawRadar();centerMap()}}).observe(vp);
render();
})();
