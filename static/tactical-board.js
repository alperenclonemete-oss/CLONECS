(()=>{
 const host=document.getElementById('tacticsTab'),E=LineupCatalog.esc;
 const entities=['P1','P2','P3','P4','P5','Smoke','Flash','Molotof'];
 let board,map='dust2',floor='',paths={},chosen='P1',progress=0,raf=0,last=0;
 const account=()=>window.activeAccountData?.account_id||'guest';
 const key=()=>`clone-board-v2-${account()}-cizim-${map}-${floor}`;
 // Drawings made under the plans this page had before stay readable.
 const older=()=>['mongolz-mirage-a','mirage-b-split','vitality-overpass-b','navi-inferno-banana','inferno-b-execute','navi-anubis-water'].flatMap(p=>[`clone-board-v2-${account()}-${p}-${map}-${floor}`,`clone-board-${window.activeAccountData?.steam_id||window.activeAccountData?.username||'guest'}-${p}-${map}-${floor}`]);
 const stored=()=>[key(),...older()].map(k=>localStorage.getItem(k)).find(v=>v&&v!=='{}')||'{}';
 const reduced=matchMedia('(prefers-reduced-motion: reduce)');
 const playLabel=()=>reduced.matches?'Sonraki adım':'Oynat';
 const stop=()=>{cancelAnimationFrame(raf);raf=0;last=0;if(board)board.querySelector('[data-play]').textContent=playLabel()};
 function load(){stop();progress=0;try{paths=JSON.parse(stored())}catch{paths={}}if(!paths||typeof paths!=='object')paths={};for(const k of Object.keys(paths)){if(!entities.includes(k)||!Array.isArray(paths[k])){delete paths[k];continue}paths[k]=paths[k].filter(p=>Array.isArray(p)&&p.length===2&&p.every(v=>Number.isFinite(v)&&v>=0&&v<=1000)).slice(0,100)}}
 function save(){try{localStorage.setItem(key(),JSON.stringify(paths));board.querySelector('[role=status]').textContent='Bu cihazda hesabına kaydedildi.'}catch{board.querySelector('[role=status]').textContent='Kaydedilemedi; tarayıcı depolamasını kontrol et.'}}
 // Rebuild SVG paths only on edits, never on animation frames.
 let markers=[];
 function draw(){
   const overlay=board.querySelector('.board-paths');
   overlay.innerHTML=entities.map((name,i)=>{
     const pts=paths[name];
     if(!pts?.length)return '';
     const color=i<5?'#9fcfff':i===5?'#b9c4d0':i===6?'#a6c7f0':'#ff5e55';
     return `<polyline points="${pts.map(p=>p.join(',')).join(' ')}" fill="none" stroke="${color}" stroke-width="7" stroke-linejoin="round" stroke-dasharray="${i<5?'0':'12 9'}"/><g data-marker="${name}"><circle r="23" fill="#111" stroke="${color}" stroke-width="4"/><text text-anchor="middle" dy="7" fill="${color}" font-size="19" font-weight="bold">${i<5?name:i===5?'S':i===6?'F':'M'}</text></g>`;
   }).join('');
   markers=[...overlay.querySelectorAll('[data-marker]')];
   renderFrame();
 }
 function renderFrame(){
   for(const marker of markers){
     const pts=paths[marker.dataset.marker];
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
   const routes=Object.values(paths).filter(p=>p.length>1);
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
 function mount(){stop();document.getElementById('tacticalBoard')?.remove();board=document.createElement('section');board.id='tacticalBoard';board.className='tactical-board';board.innerHTML=`<p>Oyuncu veya bomba seç; haritaya tıklayarak başlangıç ve rota noktalarını ekle. S: smoke, F: flash, M: molotof. Rotalar senin çalışma çizimindir; oyun fiziği veya profesyonel maçın doğrulanmış hareketleri değildir.</p><div class="tool-controls"><label>Harita<select data-map>${Object.entries(LineupCatalog.maps).map(([id,n])=>`<option value="${id}" ${id===map?'selected':''}>${E(n)}</option>`).join('')}</select></label><label>Kat<select data-floor><option value="">Üst / ana</option>${['nuke','train','vertigo'].includes(map)?'<option value="_lower">Alt</option>':''}</select></label><label>Çizilecek öğe<select data-entity>${entities.map(n=>`<option ${n===chosen?'selected':''}>${n}</option>`).join('')}</select></label></div><svg class="board-map" viewBox="0 0 1000 1000" role="img" aria-label="${E(LineupCatalog.maps[map])} taktik çizim haritası"><image href="/static/radars/de_${map}${floor}_radar_psd.webp" width="1000" height="1000"/><g class="board-paths"></g></svg><div class="tool-controls"><button data-play>${playLabel()}</button><button data-rewind>Başa dön</button><label>İlerleme<input data-time type="range" min="0" max="100" value="0"></label><output data-percent>0%</output><button data-undo>Son noktayı geri al</button><button data-clear>Seçili rotayı temizle</button></div><details><summary>Klavye ile nokta ekle</summary><form data-point><label>X (0–1000)<input name="x" type="number" min="0" max="1000" value="500" required></label><label>Y (0–1000)<input name="y" type="number" min="0" max="1000" value="500" required></label><button>Nokta ekle</button></form></details><p role="status">Rotalar bu cihazda saklanır. Her harita ve kat ayrı kaydedilir.</p>`;host.querySelector('#tacticDraw').append(board);board.querySelector('[data-floor]').value=floor;draw();
 const add=p=>{stop();progress=0;paths[chosen]=(paths[chosen]||[]);if(paths[chosen].length>=100)return;paths[chosen].push(p);save();draw()};
 board.querySelector('svg').onclick=e=>{const svg=e.currentTarget,pt=new DOMPoint(e.clientX,e.clientY).matrixTransform(svg.getScreenCTM().inverse());add([Math.max(0,Math.min(1000,pt.x)),Math.max(0,Math.min(1000,pt.y))])};
 board.querySelector('[data-point]').onsubmit=e=>{e.preventDefault();const f=new FormData(e.target);add([Number(f.get('x')),Number(f.get('y'))])};
 board.onchange=e=>{if(e.target.matches('[data-map]')){map=e.target.value;floor='';load();mount()}if(e.target.matches('[data-floor]')){floor=e.target.value;load();mount()}if(e.target.matches('[data-entity]')){chosen=e.target.value}};
 board.querySelector('[data-time]').oninput=e=>{stop();progress=Number(e.target.value)/100;renderFrame()};
 board.onclick=e=>{
   const b=e.target.closest('button');
   if(!b)return;
   e.stopPropagation();
   if(b.hasAttribute('data-play'))return play(b);
   if(b.hasAttribute('data-rewind')){stop();progress=0;renderFrame()}
   if(b.hasAttribute('data-undo')||b.hasAttribute('data-clear')){
     stop();progress=0;
     if(b.hasAttribute('data-clear'))paths[chosen]=[];else paths[chosen]?.pop();
     save();draw();
   }
 };
 }
 reduced.addEventListener('change',stop);
 document.addEventListener('visibilitychange',()=>{if(document.hidden)stop()});
 window.addEventListener('pagehide',stop);
 window.addEventListener('clone:tactic-selected',e=>{if(map===e.detail.map)return;map=e.detail.map;floor='';load();mount()});
 new MutationObserver(()=>{if(host.hidden)stop();else{load();if(board)draw()}}).observe(host,{attributes:true,attributeFilter:['hidden']});
 map=window.cloneTacticSelection().map;load();mount();
})();
