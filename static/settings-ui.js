(() => {
  const $=id=>document.getElementById(id),host=$('settingsContent');
  const esc=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const savedNades=()=>{try{const data=JSON.parse(localStorage.getItem('clonecs-nade-favorites')||'[]');return Array.isArray(data)?data:[]}catch{return []}};
  const icon=name=>document.querySelector(name==='steam'?'.steam-icon':'.app-tab[data-tab='+name+'] svg')?.outerHTML||'';
  const say=(el,text,on)=>{el.textContent=text;el.toggleAttribute('data-on',on)};
  function renderPlayerCenter(){
    const data=window.activeAccountData||{},steam=Boolean(data.steam_id),faceit=data.faceit_nickname;
    $('settingsLead').hidden=steam||Boolean(faceit);
    say($('settingsFaceitCopy'),faceit?'Bağlı · '+faceit:'Maç analizin ve antrenman planın FACEIT maçlarından çıkar.',Boolean(faceit));
    say($('settingsSteamCopy'),steam?'Bağlı · '+(data.steam_persona_name||data.steam_id):'CS2 saatin, istatistiklerin ve maç takibi için gerekir.',steam);
    $('settingsName').textContent=data.username||'';
    $('settingsLogin').textContent=data.steam_only_login?'Steam ile giriş yapıyorsun.':steam?'Steam ile veya parolanla giriş yapabilirsin.':data.email?'E-postan veya kullanıcı adınla giriş yapıyorsun.':'Kullanıcı adın ve parolanla giriş yapıyorsun.';
    const photo=/^https:\/\//i.test(data.steam_avatar_url||'');
    $('settingsAvatar').innerHTML=photo?'<img src="'+esc(data.steam_avatar_url)+'" alt="" data-img-error="hide">':esc((data.username||'VG').slice(0,2).toUpperCase());
    $('settingsSaved').innerHTML=[
      ['lineups','Lineup’lar',savedNades().length],
      ['configs','Pro configler',(window.getFavoriteConfigs?.()||[]).length],
      ['servers','Sunucular',(window.getSavedServers?.()||[]).length]
    ].map(([tab,title,count])=>'<button type="button" class="st-saved" data-saved="'+tab+'"><span class="st-icon" aria-hidden="true">'+icon(tab)+'</span><span>'+title+'</span><b data-no-translate>'+count+'</b></button>').join('');
  }
  $('settingsSaved').addEventListener('click',async event=>{
    const tab=event.target.closest('[data-saved]')?.dataset.saved;if(!tab)return;
    await window.selectMainTab?.(tab);
    if(tab==='lineups')window.dispatchEvent(new CustomEvent('clone:nades:saved'));
    if(tab==='servers')window.dispatchEvent(new CustomEvent('clone:servers:saved'));
    if(tab==='configs'){await window.refreshFavoriteConfigs?.();window.setConfigView?.('favorites');window.renderFavoriteConfigs?.()}
  });
  for(const el of host.querySelectorAll('[data-logo]'))el.innerHTML=icon(el.dataset.logo);
  // The picker in the page header owns the language. These copy its list and hand the choice over.
  const pickers=[$('settingsLanguage'),$('authLanguage')],main=()=>document.querySelector('.language-picker select');
  const copyLanguages=()=>{const from=main();if(!from)return;for(const p of pickers){if(!p.options.length)for(const o of from.options)p.add(o.cloneNode(true));p.value=from.value}};
  for(const p of pickers)p.addEventListener('change',()=>{const to=main();to.value=p.value;to.dispatchEvent(new Event('change',{bubbles:true}))});
  window.addEventListener('clone:language',copyLanguages);
  copyLanguages();
  window.renderPlayerCenter=renderPlayerCenter;

  // Plus. The row appears once there is something to buy or to manage.
  let planOf='';
  const day=at=>new Date(at*1000).toLocaleDateString(document.documentElement.lang||'tr',{day:'numeric',month:'long',year:'numeric'});
  const planTexts={active:'Aylık abonelik. Yenilenme:',ending:'İptal edildi. Açık kalacağı son gün:',gift:'Hediye üyelik. Son gün:',unpaid:'Kartından ödeme alınamadı. Kartını güncelle. Kapanma:'};
  const planButton=(act,text)=>'<button type="button" data-plan="'+act+'">'+text+'</button>';
  function paintPlan({open,subscription:s}){
    window.vantapPlan={open,plus:Boolean(s)||!open};
    $('planRow').hidden=!open&&!s;$('planForm').hidden=true;
    if(!open&&!s)return;
    $('planName').textContent=s?'Plus':'Ücretsiz plan';
    const kind=!s?'':s.gift?'gift':s.status==='past_due'?'unpaid':s.ends_at?'ending':'active';
    $('planCopy').toggleAttribute('data-alert',kind==='unpaid');
    $('planCopy').innerHTML=s?'<span>'+planTexts[kind]+'</span> <span data-no-translate>'+day(kind==='active'?s.renews_at:s.ends_at||s.open_until)+'</span>':'Plus ile haftalık rapor ve antrenman takvimi açılır.';
    $('planActions').innerHTML=!s||kind==='gift'?(open?'<a class="st-link" href="/plus">Plus’a geç</a>':''):
      planButton('portal',kind==='unpaid'?'Kartı güncelle':'Kart ve faturalar')+(kind==='ending'?planButton('resume','Devam ettir'):planButton('cancel','İptal et'));
  }
  async function planCall(path,method){
    const answer=await fetch('/api/billing'+path,{method}),data=await answer.json().catch(()=>({}));
    if(!answer.ok)throw Error(data.detail||'Ödeme sistemine şu an ulaşılamıyor. Biraz sonra tekrar dene.');
    return data;
  }
  const planNote=(text,type='')=>{const p=$('securityMessage');p.textContent=text;p.className='profile-message'+(type?' '+type:'')};
  async function loadPlan(){
    const id=window.activeAccountData?.account_id||'';
    if(!id){planOf='';$('planRow').hidden=true;return}
    if(id===planOf)return;
    planOf=id;
    try{const data=await planCall('','GET');if(planOf===id)paintPlan(data)}catch{planOf=''}
  }
  async function planChange(act,button,done){
    button.disabled=true;planNote('');
    try{paintPlan(await planCall('/'+act,'POST'));planNote(done,'success')}
    catch(error){planNote(error.message,'error')}
    finally{button.disabled=false}
  }
  $('planRow').addEventListener('click',async event=>{
    const button=event.target.closest('[data-plan]');if(!button)return;
    if(button.dataset.plan==='cancel'){
      $('planWarning').textContent='Bir daha ücret alınmaz. Plus, ödediğin dönemin sonuna kadar açık kalır.';
      $('planForm').hidden=!$('planForm').hidden;if(!$('planForm').hidden)$('planForm').querySelector('button').focus();
    }else if(button.dataset.plan==='resume')planChange('resume',button,'Aboneliğin devam ediyor.');
    else{
      button.disabled=true;
      try{location.href=(await planCall('/portal','POST')).url}
      catch(error){planNote(error.message,'error');button.disabled=false}
    }
  });
  $('planForm').addEventListener('submit',event=>{event.preventDefault();planChange('cancel',event.currentTarget.querySelector('button'),'Aboneliğin iptal edildi.')});
  window.addEventListener('clone:account-changed',loadPlan);
  // A visitor sees the price in their own money.
  if($('plusLink')&&!$('plusLink').hidden)fetch('/api/billing/price').then(r=>r.ok?r.json():null).then(p=>{if(p)$('plusPrice').textContent=p.text}).catch(()=>{});
  window.getSavedServers=window.getSavedServers||(()=>{try{return JSON.parse(localStorage.getItem(`clone_lab_servers_${($('profileMenuAccount')?.textContent||'guest').toLowerCase().replace(/\s+/g,'_')}`)||'[]')}catch{return []}});
  renderPlayerCenter();
})();
