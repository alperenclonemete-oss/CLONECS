(() => {
  const catalog = window.LineupCatalog;
  const host = document.getElementById('trainingTab');
  const esc = catalog.esc;
  const routines = {
    warmup: {name:'Maç önü', steps:[
      ['aim','İlk mermi',5,'Bot veya DM’de 30 kontrollü tekli atış yap. Her denemede ateş etmeden önce tamamen dur.','servers'],
      ['utility','İki lineup',5,'Seçtiğin haritada iki atışı üçer kez tekrarla. Dumanın kapatması gereken açıyı kontrol et.','lineups'],
      ['review','Maç hedefi',5,'Son maçta tekrarlayan bir durumu bul. Bir sonraki maç için ölçebileceğin tek bir hedef yaz.','analysis'],
    ]},
    utility: {name:'Utility', steps:[
      ['select','Atışları seç',4,'Bir giriş smoke’u, bir destek flash’ı ve bir savunma atışı seç. Başlangıç ve düşüş yerlerini incele.','lineups'],
      ['reps','İsabet tekrarı',10,'Her atışı art arda üç kez tuttur. Kaçırdığında nişan, duruş ve hareketi tek tek kontrol et.','lineups'],
      ['call','Kullanım çağrısı',6,'Atışı kimin kullanacağını ve hangi çağrıyla giriş yapılacağını bir takım arkadaşına anlat.','tactics'],
    ]},
    team: {name:'Takım provası', steps:[
      ['setup','Rolleri dağıt',5,'Beş oyuncuya görev ver. İki hat varsa her hattın hazır olduğu anı çağıracak oyuncuyu seç.','tactics'],
      ['dry','Kuru prova',10,'Önce rakipsiz prova yap. İlk temas, takas ve destek arasındaki mesafeyi ayarla.','tactics'],
      ['live','Karşı baskı',10,'Erken temas veya eksik utility senaryosunu deneyin. Ne zaman duracağınızı ve ikinci planı çalışın.','servers'],
      ['review','Takım notu',5,'Herkes bir gözlem paylaşsın. Sonraki provada değiştireceğiniz tek ayrıntıyı yazın.','analysis'],
    ]},
  };
  let accountKey='', map='mirage', routine='warmup', log={}, timer=null;
  let previewRun=0;
  const M=window.PerformanceModel;
  let samples={},identity='';
  const drills={
    adr:['ADR','DM’de durup 3–5 mermilik seriler at. Her seriden sonra nişanı sıfırla.','20 serinin en az 15’inde ilk mermiyi isabet ettir.'],
    hs:['HS %','Botlara karşı kafa hizasında tekli atış çalış. Hedef değiştirirken nişanı düşürme.','30 denemede 20 kafa vuruşu say.'],
    kd:['K/D','DM’de tek açı aç, temas sonrası sipere dön. Aynı anda iki açıya çıkma.','10 karşılaşmanın 8’inde tek açı aç.']
  };
  function syncIdentity(){
    const a=window.activeAccountData||{};
    const next=JSON.stringify([a.account_id,a.faceit_nickname,a.steam_id]);
    if(identity!==next){identity=next;samples={};host.querySelector('#dailyPlan')?.replaceChildren()}
  }
  window.addEventListener('clone:account-changed',syncIdentity);
  window.addEventListener('clone:faceit-reset',()=>{delete samples.FACEIT});
  window.addEventListener('clone:faceit-analysis',e=>{syncIdentity();samples.FACEIT=M.faceit(e.detail.items)});
  window.addEventListener('clone:steam-analysis',e=>{syncIdentity();samples.Steam=M.steam(e.detail)});
  function suggest(){
    const box=host.querySelector('#dailyPlan');
    const count=Object.entries(samples).map(([name,rows])=>name+' '+rows.length).join(' · ');
    const choice=Object.entries(samples).map(([name,rows])=>[name,M.practice(rows)]).find(([,p])=>p);
    if(!choice){
      box.innerHTML='<p>'+(count?'Yüklü kayıt sayısı · '+esc(count)+'. ':'Bu oturumda analiz kaydı yüklenmedi. ')+'Öneri için FACEIT veya Steam analizini aç. Aynı kaynaktan 10 geçerli ölçüm ve önceki beşe göre düşüş gerekli. Şu anda karşılaştırılabilir bir düşüş bulunamadı. Aşağıdaki manuel planı kullanabilirsin.</p>';
      return;
    }
    const [name,p]=choice,[metric,exercise,goal]=drills[p.key];
    const prior=Object.entries(log).filter(([k])=>k.endsWith(':'+map+':'+routine)&&k<recordKey()).sort(([a],[b])=>b.localeCompare(a))[0];
    const history=prior&&Array.isArray(prior[1]?.done)?'Önceki '+esc(plan().name)+' çalışması · '+esc(prior[0].split(':')[0])+' · '+prior[1].done.length+'/'+plan().steps.length+' görev.':'Bu harita ve programda önceki çalışma kaydı yok.';
    const list=p.sample.map((r,i)=>'<li>'+esc(r.map||'Harita yok')+' · '+esc(r.match_id||'Kayıt '+(i+1))+' · '+r[p.key].toFixed(2)+'</li>').join('');
    box.innerHTML=`<h3>${name} · ${metric}</h3><p>Önceki 5 kayıt <b>${p.previous.toFixed(2)}</b> → son 5 kayıt <b>${p.recent.toFixed(2)}</b>. Geçerli ortalamalar içinde oransal olarak en çok düşen ölçüm. Nedeni bu veriden belirlenemez.</p>
      ${name==='Steam'?'<p>Steam kayıtları eklenme sırasındadır. Modlar farklı olabilir.</p>':''}
      <details><summary>Karşılaştırılan 10 kayıt</summary><ol>${list}</ol></details>
      <p>${history} Bugünkü ilerleme aşağıdaki programda.</p>
      <form><label>Görev<textarea name="exercise" rows="2" required maxlength="180">${esc(exercise)}</textarea></label>
      <label>Hedef<textarea name="goal" rows="2" required maxlength="140">${esc(goal)}</textarea></label>
      <label>Dakika<input type="number" name="minutes" value="5" min="1" max="45" required></label>
      <button type="submit">Öneriyi başlat</button></form>`;
    box.querySelector('form').onsubmit=e=>{
      e.preventDefault();
      const f=new FormData(e.currentTarget);
      stopClock();
      timer={label:f.get('exercise')+' · '+f.get('goal'),ends:Date.now()+Number(f.get('minutes'))*60000,interval:setInterval(displayClock,250)};
      displayClock();host.querySelector('[data-clock-stop]').focus();
    };
  }
  const dateKey=()=>new Date().toLocaleDateString('sv-SE');
  const plan=()=>routines[routine];
  const newEntry=()=>({done:[],note:''});
  const recordKey=()=>[dateKey(),map,routine].join(':');
  const entry=()=>log[recordKey()]||newEntry();
  const options=(values,active)=>Object.entries(values).map(([id,label])=>
    '<option value="'+esc(id)+'"'+(active===id?' selected':'')+'>'+esc(label)+'</option>').join('');

  function read(key){
    try{return JSON.parse(localStorage.getItem(key)||'null')}catch{return null}
  }
  function restore(){
    const account=window.activeAccountData||{};
    const key=account.account_id?'clone-practice-v2:'+account.account_id:'';
    if(key===accountKey)return;
    accountKey=key;stopClock();
    const stored=key?read(key):null;
    map=catalog.maps[stored?.map]?stored.map:'mirage';
    routine=routines[stored?.routine]?stored.routine:'warmup';
    log=stored?.log&&typeof stored.log==='object'&&!Array.isArray(stored.log)?stored.log:{};
    if(!stored&&key){
      const legacy=read('clone-training-'+(account.steam_id||account.username));
      for(const id of Object.keys(catalog.maps)){
        const done=[['aim',0],['utility',1],['review',3]].filter(([,i])=>legacy?.[id+':'+i]).map(([step])=>step);
        if(done.length)log[[dateKey(),id,'warmup'].join(':')]={done,note:''};
      }
    }
  }
  function save(){
    const status=host.querySelector('#practiceStorageStatus');
    if(!accountKey){if(status)status.textContent='Kaydetmek için giriş yap.';return}
    try{
      const last=Object.fromEntries(Object.entries(log).sort(([a],[b])=>b.localeCompare(a)).slice(0,90));
      localStorage.setItem(accountKey,JSON.stringify({map,routine,log:last}));
      if(status)status.textContent='Bu cihazda kaydedildi.';
    }catch{if(status)status.textContent='Tarayıcı kayıt alanına erişilemedi.'}
  }
  function syncProgress(){
    const count=entry().done.length;
    let found=false;
    for(const c of host.querySelectorAll('[data-complete]')){
      c.closest('article').classList.toggle('is-next',!found&&!c.checked);
      found ||= !c.checked;
    }
    host.querySelector('#nextDrill').textContent=count===plan().steps.length?'Çalışma notu':'Sıradaki görev';
    host.querySelector('#practiceProgress').value=count;
    host.querySelector('#practiceCount').textContent=count+' / '+plan().steps.length;
  }
  function stopClock(){
    if(timer?.interval)clearInterval(timer.interval);
    timer=null;
  }
  function displayClock(){
    const output=host.querySelector('#practiceTimer');
    if(!output)return;
    if(!timer){output.hidden=true;return}
    const seconds=Math.max(0,Math.ceil((timer.left??(timer.ends-Date.now()))/1000));
    output.hidden=false;
    output.querySelector('strong').textContent=String(Math.floor(seconds/60)).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0');
    output.querySelector('span').textContent=seconds?timer.label:timer.label+' · Süre doldu';
    const pause=output.querySelector('[data-pause]');
    pause.hidden=!seconds;
    const label=timer.left!=null?'Devam et':'Duraklat';
    if(pause.dataset.state!==label){pause.dataset.state=label;pause.textContent=label}
    if(!seconds)clearInterval(timer.interval);
  }
  function render(){
    const selected=plan();
    const current=entry();
    const steps=selected.steps.map(([id,title,mins,copy,target])=>[
      '<article class="exercise-card"><div class="exercise-title"><h2>'+title+'</h2><span>'+mins+' dk</span></div>',
      '<p>'+copy+'</p><div class="exercise-actions"><button type="button" class="secondary" data-clock="'+id+'">Süreyi başlat</button>',
      '<button type="button" class="workspace-text-button" data-practice-go="'+target+'">'+({servers:'Sunucu seç',lineups:'Atışlara git',tactics:'Taktik seç',analysis:'Analizi aç'}[target])+'</button></div>',
      '<label class="practice-check"><input type="checkbox" data-complete="'+id+'"'+(current.done.includes(id)?' checked':'')+'>Tamamlandı</label></article>',
    ].join('')).join('');
    host.innerHTML='<div class="practice-workspace"><header class="workspace-heading"><div><h1>Antrenman</h1><p>Bir program seç, çalışmanı tamamla ve kısa bir not bırak.</p></div></header>'+
      '<div class="practice-controls"><label>Program<select id="practiceRoutine">'+options(Object.fromEntries(Object.entries(routines).map(([id,r])=>[id,r.name])),routine)+'</select></label>'+
      '<label>Harita<select id="practiceMap">'+options(catalog.maps,map)+'</select></label>'+
      '<div class="practice-meter"><span>'+selected.steps.reduce((sum,step)=>sum+step[2],0)+' dk · <b id="practiceCount"></b></span><progress id="practiceProgress" aria-label="Tamamlanan çalışmalar" max="'+selected.steps.length+'"></progress></div></div>'+
      '<section class="lab-coach"><div class="lab-steps"><strong class="eyebrow" data-no-translate>'+esc(catalog.maps[map])+'</strong><h2>Bugünkü çalışma</h2><ol>'+
      (routine==='warmup'?'<li>Steam’de bir DM sunucusu aç. Bağlanmazsa komutu CS2 konsoluna yapıştır.</li><li>AK veya M4 seç. Tam dur, kafa hizasına nişan al ve tek mermi at. İsabetlerini 30 denemede say.</li><li>CS2’de Oyna → Antrenman bölümünden seçtiğin haritayı aç. İki atışı tekrarla ve sonucu not et.</li>':
      routine==='utility'?'<li>CS2’de Oyna → Antrenman bölümünden seçtiğin haritayı aç.</li><li>Atışlara git. Önce duruşu, sonra nişanı ve bırakma şeklini kontrol et.</li><li>Her atışı üç kere tekrarla. Kaçırdığın noktayı not et.</li>':'<li>Takımınla özel antrenmana gir.</li><li>Taktik seç. Rolünü ve ilk temas noktasını ekibinle paylaş.</li><li>Önce boş haritada, sonra rakiple tekrarla.</li>')+
      '</ol><button type="button" id="nextDrill" class="button-cta">Sıradaki görev</button></div>'+
      (routine==='warmup'?'<div><label>Şehir / bölge<select id="practiceCity"><option value="">Tümü</option></select></label><div id="trainingServers" class="server-picks"></div><button class="secondary" type="button" id="reloadTraining">Listeyi yenile</button></div>':'')+'</section>'+
      '<section class="daily-practice"><button type="button" class="secondary" id="dailySuggest">Bugün ne çalışayım?</button><div id="dailyPlan" aria-live="polite"></div></section>'+
      '<aside id="practiceTimer" class="practice-timer" hidden><span></span><strong role="timer"></strong><button type="button" class="secondary" data-pause>Duraklat</button><button class="secondary" type="button" data-clock-stop>Durdur</button></aside>'+
      '<div class="exercise-grid">'+steps+'</div><section class="practice-supplement"><h2>'+esc(catalog.maps[map])+' atışları</h2><div id="practiceLineupSuggestions" class="practice-suggestions"></div></section>'+
      '<section class="practice-supplement"><label for="practiceNote">Çalışma notu</label><textarea id="practiceNote" rows="3" maxlength="500" placeholder="Bir sonraki maçta neyi tekrar edeceksin?">'+esc(current.note)+'</textarea>'+
      '<div class="exercise-actions"><button type="button" class="secondary" id="practiceSaveNote">Notu kaydet</button><span id="practiceStorageStatus" role="status"></span></div></section></div>';
    if(/^[a-z0-9]+$/.test(map))host.querySelector('.lab-steps').style.setProperty('--arena','url(/static/map-scenes/de_'+map+'.webp)');
    if(routine==='warmup')window.practiceServers(host.querySelector('#trainingServers'),map);
    syncProgress();displayClock();
    const run=++previewRun;
    catalog.ready.then(()=>{
      if(run!==previewRun||!accountKey)return;
      const rows=catalog.read().maps[map]?.lineups||[];
      const favorites=read('clonecs-nade-favorites');
      const preferred=Array.isArray(favorites)?rows.filter(row=>favorites.includes(row.id)):[];
      const picks=[...new Map([...preferred,...rows].map(row=>[row.id,row])).values()].slice(0,3);
      host.querySelector('#practiceLineupSuggestions').innerHTML=picks.length?picks.map(row=>
        '<button type="button" class="secondary" data-practice-lineup="'+esc(row.id)+'">'+catalog.icon(row.type)+esc(row.title)+'</button>').join(''):'<p>Bu haritada kayıtlı atış yok.</p>';
    });
  }
  async function navigate(tab,id){
    await window.selectMainTab(tab);
    if(tab==='servers')window.dispatchEvent(new CustomEvent('clone:servers:dm'));
    if(tab==='lineups')window.dispatchEvent(new CustomEvent('clone:nades:open',{detail:{map,id}}));
    if(tab==='tactics')window.dispatchEvent(new CustomEvent('clone:tactics:map',{detail:map}));
  }
  host.addEventListener('change',event=>{
    const control=event.target;
    if(control.id==='practiceCity'){window.practiceServers(host.querySelector('#trainingServers'),map);return}
    if(control.id==='practiceNote'){log[recordKey()]={...entry(),note:control.value};save();return}
    if(control.id==='practiceMap'||control.id==='practiceRoutine'){
      if(control.id==='practiceMap'&&catalog.maps[control.value])map=control.value;
      if(control.id==='practiceRoutine'&&routines[control.value])routine=control.value;
      stopClock();render();save();host.querySelector('#'+control.id).focus();
    }else if(control.dataset.complete){
      const current=entry(),done=new Set(current.done);
      if(control.checked)done.add(control.dataset.complete);else done.delete(control.dataset.complete);
      log[recordKey()]={...current,done:[...done]};
      syncProgress();save();
    }
  });
  host.addEventListener('click',event=>{
    const button=event.target.closest('button');
    if(!button)return;
    if(button.id==='reloadTraining'){window.practiceServers(host.querySelector('#trainingServers'),map,true);return}
    if(button.id==='nextDrill'){
      const next=host.querySelector('[data-complete]:not(:checked)')?.closest('.exercise-card')?.querySelector('[data-clock]')||host.querySelector('#practiceNote');
      next.scrollIntoView({block:'center'});next.focus({preventScroll:true});return;
    }
    if(button.id==='dailySuggest'){suggest();host.querySelector("#dailyPlan summary")?.focus({preventScroll:true});return}
    if(button.hasAttribute('data-pause')&&timer){
      if(timer.left!=null){timer.ends=Date.now()+timer.left;timer.left=null;timer.interval=setInterval(displayClock,250);button.textContent='Duraklat'}
      else {timer.left=Math.max(0,timer.ends-Date.now());clearInterval(timer.interval);button.textContent='Devam et'}
      displayClock();return;
    }
    if(button.dataset.clock){
      const step=plan().steps.find(item=>item[0]===button.dataset.clock);
      if(!step)return;
      stopClock();
      timer={label:step[1],ends:Date.now()+step[2]*60000,interval:setInterval(displayClock,250)};
      displayClock();
    }else if(button.hasAttribute('data-clock-stop')){stopClock();displayClock()}
    else if(button.dataset.practiceLineup)navigate('lineups',button.dataset.practiceLineup);
    else if(button.dataset.practiceGo){
      const target=button.dataset.practiceGo;
      const account=window.activeAccountData||{};
      navigate(target==='analysis'?(account.faceit_nickname?'faceit':account.steam_id?'steam':'settings'):target);
    }else if(button.id==='practiceSaveNote'){
      log[recordKey()]={...entry(),note:host.querySelector('#practiceNote').value.trim()};
      save();
    }
  });
  window.addEventListener('clone:account-changed',restore);
  window.loadTraining=()=>{restore();render()};
})();
