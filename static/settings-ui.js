(() => {
  const $=id=>document.getElementById(id),host=$('settingsContent');
  const esc=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const savedNades=()=>{try{const data=JSON.parse(localStorage.getItem('clonecs-nade-favorites')||'[]');return Array.isArray(data)?data:[]}catch{return []}};
  const icon=name=>document.querySelector('.app-tab[data-tab='+name+'] svg')?.outerHTML||'';
  const say=(el,text,on)=>{el.textContent=text;el.toggleAttribute('data-on',on)};
  function renderPlayerCenter(){
    const data=window.activeAccountData||{},steam=Boolean(data.steam_id),faceit=data.faceit_nickname;
    $('settingsLead').hidden=steam||Boolean(faceit);
    say($('settingsFaceitCopy'),faceit?'Bağlı · '+faceit:'Maç analizin ve antrenman planın FACEIT maçlarından çıkar.',Boolean(faceit));
    say($('settingsSteamCopy'),steam?'Bağlı · '+(data.steam_persona_name||data.steam_id):'CS2 saatin, istatistiklerin ve maç takibi için gerekir.',steam);
    $('settingsName').textContent=data.username||'';
    $('settingsLogin').textContent=data.steam_only_login?'Steam ile giriş yapıyorsun.':steam?'Steam ile veya parolanla giriş yapabilirsin.':'Kullanıcı adın ve parolanla giriş yapıyorsun.';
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
  // The picker in the page header owns the language. This one copies its list and hands the choice over.
  const language=$('settingsLanguage'),main=()=>document.querySelector('.language-picker select');
  const copyLanguages=()=>{const from=main();if(!from)return;if(!language.options.length)for(const o of from.options)language.add(o.cloneNode(true));language.value=from.value};
  language.addEventListener('change',()=>{const to=main();to.value=language.value;to.dispatchEvent(new Event('change',{bubbles:true}))});
  window.addEventListener('clone:language',copyLanguages);
  copyLanguages();
  window.renderPlayerCenter=renderPlayerCenter;
  window.getSavedServers=window.getSavedServers||(()=>{try{return JSON.parse(localStorage.getItem(`clone_lab_servers_${($('profileMenuAccount')?.textContent||'guest').toLowerCase().replace(/\s+/g,'_')}`)||'[]')}catch{return []}});
  renderPlayerCenter();
})();
