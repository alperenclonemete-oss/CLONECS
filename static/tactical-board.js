(()=>{
 const host=document.getElementById('tacticsTab'),E=LineupCatalog.esc;
 const entities=['P1','P2','P3','P4','P5','Smoke','Flash','Molotof'];
 let board,map='mirage',floor='',plan='',paths={},chosen='P1',progress=0,raf=0,last=0;
 const legacyKey=()=>`clone-board-${window.activeAccountData?.steam_id||window.activeAccountData?.username||'guest'}-${plan}-${map}-${floor}`;
 const key=()=>`clone-board-v2-${window.activeAccountData?.account_id||'guest'}-${plan}-${map}-${floor}`;
 const reduced=matchMedia('(prefers-reduced-motion: reduce)');
 const playLabel=()=>reduced.matches?'Sonraki adım':'Oynat';
 const stop=()=>{cancelAnimationFrame(raf);raf=0;last=0;if(board)board.querySelector('[data-play]').textContent=playLabel()};
 function load(){stop();progress=0;try{paths=JSON.parse(localStorage.getItem(key())||localStorage.getItem(legacyKey())||'{}')}catch{paths={}}if(!paths||typeof paths!=='object')paths={};for(const k of Object.keys(paths)){if(!entities.includes(k)||!Array.isArray(paths[k])){delete paths[k];continue}paths[k]=paths[k].filter(p=>Array.isArray(p)&&p.length===2&&p.every(v=>Number.isFinite(v)&&v>=0&&v<=1000)).slice(0,100)}}
 function save(){try{localStorage.setItem(key(),JSON.stringify(paths));board.querySelector('[role=status]').textContent='Bu cihazda hesabına kaydedildi.'}catch{board.querySelector('[role=status]').textContent='Kaydedilemedi; tarayıcı depolamasını kontrol et.'}}
 // Practice waypoints in 1000-unit radar coordinates. Never persist these as personal paths.
 const rehearsals={
  'mongolz-mirage-a':[
    [[687,440],[555,454],[482,460],[490,565],[500,630]],
    [[698,404],[614,447],[529,464],[488,520],[489,597]],
    [[806,599],[797,690],[720,692],[665,684],[624,714]],
    [[831,569],[813,655],[770,700],[685,690],[631,678]],
    [[761,577],[795,656],[779,702],[670,693],[568,750]]],
  'vitality-overpass-b':[
    [[840,625],[847,554],[827,488],[761,480],[699,402]],
    [[842,659],[848,594],[839,534],[793,484],[733,448]],
    [[580,512],[554,457],[564,410],[598,388],[641,363]],
    [[559,556],[566,493],[546,441],[592,405],[614,377]],
    [[852,678],[838,615],[840,520],[769,479],[680,364]]],
  'navi-inferno-banana':[
    [[524,310],[514,371],[489,371],[459,432],[442,475]],
    [[543,282],[528,350],[508,372],[475,399],[458,446]],
    [[568,262],[556,334],[547,362],[517,375],[498,382]],
    [[841,718],[835,685],[797,673],[776,657],[778,631]],
    [[759,573],[710,568],[657,564],[630,544],[646,540]]],
  'navi-anubis-water':[
    [[562,393],[560,470],[558,525],[556,577],[534,580]],
    [[565,355],[564,421],[560,487],[557,550],[566,580]],
    [[462,376],[460,429],[455,471],[460,498],[461,517]],
    [[771,296],[783,338],[804,377],[788,410],[766,428]],
    [[327,420],[288,439],[291,481],[318,498],[328,521]]],
  'mirage-b-split':[
    [[684,432],[522,421],[411,414],[400,333],[326,333]],
    [[695,399],[568,423],[439,411],[412,364],[365,338]],
    [[698,371],[634,425],[492,420],[429,394],[410,349]],
    [[490,241],[428,244],[350,249],[280,247],[228,280]],
    [[497,207],[457,244],[383,248],[314,247],[250,259]]],
  'inferno-b-execute':[
    [[436,524],[473,411],[503,381],[517,319],[479,250]],
    [[426,552],[452,452],[495,380],[520,342],[513,287]],
    [[425,579],[436,508],[458,436],[493,395],[514,345]],
    [[441,553],[446,480],[467,430],[486,390],[521,360]],
    [[434,602],[438,505],[458,456],[500,382],[497,276]]]
 };
 let guide=true,role=0;
 const canGuide=()=>!floor&&map===window.cloneTacticSelection()?.map&&rehearsals[plan];
 const sample=()=>guide&&canGuide()?rehearsals[plan][role]:null;
 const visiblePaths=()=>sample()?{['P'+(role+1)]:sample()}:paths;
 function switchLayer(useGuide){
   stop();progress=0;guide=useGuide;
   board.querySelector('[data-layer]').setAttribute('aria-pressed',String(!!sample()));
   board.querySelector('[data-layer]').textContent=sample()?'Kendi çizimim':'Rol rotasını göster';
   board.querySelector('[data-layer]').hidden=!canGuide();
   board.querySelector('.route-label').textContent=sample()?'P'+(role+1)+' · '+window.cloneTacticSelection().roles[role]:'Kendi çizimim';
   draw();
 }
 window.addEventListener('clone:role',e=>{
   if(!board)return;
   const {index,step}=e.detail;role=index;
   const current=window.cloneTacticSelection();
   if(map!==current.map||floor){map=current.map;floor='';load();mount()}
   switchLayer(true);progress=step/Math.max(1,current.steps.length-1);renderFrame();
 });
 // Rebuild SVG paths only on edits, never on animation frames.
 let markers=[];
 function draw(){
   const overlay=board.querySelector('.board-paths');
   overlay.innerHTML=entities.map((name,i)=>{
     const pts=visiblePaths()[name];
     if(!pts?.length)return '';
     const color=i<5?'#9fcfff':i===5?'#b9c4d0':i===6?'#a6c7f0':'#ff5e55';
     return `<polyline points="${pts.map(p=>p.join(',')).join(' ')}" fill="none" stroke="${color}" stroke-width="7" stroke-linejoin="round" stroke-dasharray="${i<5?'0':'12 9'}"/> ${sample()?pts.map((p,j)=>'<circle cx="'+p[0]+'" cy="'+p[1]+'" r="'+(j===pts.length-1?16:9)+'" stroke="#12161e" stroke-width="4" fill="#bba9f1"/>').join(''):''}<g data-marker="${name}"><circle r="23" fill="#111" stroke="${color}" stroke-width="4"/><text text-anchor="middle" dy="7" fill="${color}" font-size="19" font-weight="bold">${i<5?name:i===5?'S':i===6?'F':'M'}</text></g>`;
   }).join('');
   markers=[...overlay.querySelectorAll('[data-marker]')];
   renderFrame();
 }
 function renderFrame(){
   for(const marker of markers){
     const pts=visiblePaths()[marker.dataset.marker];
     const pos=progress*(pts.length-1), i=Math.floor(pos), a=pts[i], b=pts[i+1]||a;
     const x=a[0]+(b[0]-a[0])*(pos-i), y=a[1]+(b[1]-a[1])*(pos-i);
     marker.setAttribute('transform',`translate(${x},${y})`);
   }
   const percent=Math.round(progress*100);
   board.querySelector('[data-time]').value=percent;
   const output=board.querySelector('[data-percent]');
   if(output.textContent!==percent+'%')output.textContent=percent+'%';
 }
 function step(now){
   if(host.hidden||!board.isConnected||document.hidden||reduced.matches){stop();return}
   if(last)progress=Math.min(1,progress+(now-last)/8000);
   last=now;
   renderFrame();
   if(progress<1)raf=requestAnimationFrame(step);else stop();
 }
 function play(button){
   if(raf){stop();return}
   const routes=Object.values(visiblePaths()).filter(p=>p.length>1);
   if(!routes.length){board.querySelector('[role=status]').textContent='Önce en az iki rota noktası ekle.';return}
   if(progress>=1)progress=0;
   if(reduced.matches){
     // Step to the next waypoint on any route; no automatic motion.
     progress=Math.min(...routes.map(p=>(Math.floor(progress*(p.length-1)+1e-7)+1)/(p.length-1)),1);
     renderFrame();
     return;
   }
   button.textContent='Duraklat';
   raf=requestAnimationFrame(step);
 }
 function mount(){stop();document.getElementById('tacticalBoard')?.remove();board=document.createElement('section');board.id='tacticalBoard';board.className='tactical-board';board.innerHTML=`<h2>2D taktik tahtası</h2><div class="role-display"><b class="route-label"></b><button data-layer class="secondary"></button></div><p>Şematik prova rotası. Profesyonel maçtan çıkarılmış oyuncu koordinatları değildir.</p><p>Oyuncu veya bomba seç; haritaya tıklayarak başlangıç ve rota noktalarını ekle. S: smoke, F: flash, M: molotof. Rotalar senin çalışma çizimindir; oyun fiziği veya profesyonel maçın doğrulanmış hareketleri değildir.</p><div class="tool-controls"><label>Harita<select data-map>${Object.entries(LineupCatalog.maps).map(([id,n])=>`<option value="${id}" ${id===map?'selected':''}>${E(n)}</option>`).join('')}</select></label><label>Kat<select data-floor><option value="">Üst / ana</option>${['nuke','train','vertigo'].includes(map)?'<option value="_lower">Alt</option>':''}</select></label><label>Çizilecek öğe<select data-entity>${entities.map(n=>`<option ${n===chosen?'selected':''}>${n}</option>`).join('')}</select></label></div><svg class="board-map" viewBox="0 0 1000 1000" role="img" aria-label="${E(LineupCatalog.maps[map])} taktik çizim haritası"><image href="/static/radars/de_${map}${floor}_radar_psd.png" width="1000" height="1000"/><g class="board-paths"></g></svg><div class="tool-controls"><button data-play>${playLabel()}</button><button data-rewind>Başa dön</button><label>İlerleme<input data-time type="range" min="0" max="100" value="0"></label><output data-percent>0%</output><button data-undo>Son noktayı geri al</button><button data-clear>Seçili rotayı temizle</button></div><details><summary>Klavye ile nokta ekle</summary><form data-point><label>X (0–1000)<input name="x" type="number" min="0" max="1000" value="500" required></label><label>Y (0–1000)<input name="y" type="number" min="0" max="1000" value="500" required></label><button>Nokta ekle</button></form></details><p role="status">Rotalar bu cihazda saklanır. Her harita ve kat ayrı kaydedilir.</p>`;host.querySelector('#tacticReading').append(board);board.querySelector('[data-floor]').value=floor;switchLayer(guide);
 const add=p=>{if(sample())switchLayer(false);stop();progress=0;paths[chosen]=(paths[chosen]||[]);if(paths[chosen].length>=100)return;paths[chosen].push(p);save();draw()};
 board.querySelector('svg').onclick=e=>{const svg=e.currentTarget,pt=new DOMPoint(e.clientX,e.clientY).matrixTransform(svg.getScreenCTM().inverse());add([Math.max(0,Math.min(1000,pt.x)),Math.max(0,Math.min(1000,pt.y))])};
 board.querySelector('[data-point]').onsubmit=e=>{e.preventDefault();const f=new FormData(e.target);add([Number(f.get('x')),Number(f.get('y'))])};
 board.onchange=e=>{if(e.target.matches('[data-map]')){map=e.target.value;floor='';load();mount()}if(e.target.matches('[data-floor]')){floor=e.target.value;load();mount()}if(e.target.matches('[data-entity]')){chosen=e.target.value;switchLayer(false)}};
 board.querySelector('[data-time]').oninput=e=>{stop();progress=Number(e.target.value)/100;renderFrame()};
 board.onclick=e=>{
   const b=e.target.closest('button');
   if(!b)return;
   e.stopPropagation();
   if(b.hasAttribute('data-layer'))return switchLayer(!guide);
   if(b.hasAttribute('data-play'))return play(b);
   if(b.hasAttribute('data-rewind')){stop();progress=0;renderFrame()}
   if(b.hasAttribute('data-undo')||b.hasAttribute('data-clear')){
     if(sample())return switchLayer(false);
     stop();progress=0;
     if(b.hasAttribute('data-clear'))paths[chosen]=[];else paths[chosen]?.pop();
     save();draw();
   }
 };
 }
 reduced.addEventListener('change',stop);
 document.addEventListener('visibilitychange',()=>{if(document.hidden)stop()});
 window.addEventListener('pagehide',stop);
 window.addEventListener('clone:tactic-selected',e=>{role=0;guide=true;plan=e.detail.id;map=e.detail.map;floor='';load();mount()});
 new MutationObserver(()=>{if(host.hidden)stop();else{load();if(board)switchLayer(guide)}}).observe(host,{attributes:true,attributeFilter:['hidden']});
 const current=window.cloneTacticSelection();
 plan=current.id;map=current.map;load();mount();
})();
