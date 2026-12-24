// Settings row for the Steam message after a match. Stays hidden while the bot is off.
(() => {
  const settings=document.getElementById('trackingSettings'),page=document.getElementById('settingsTab');
  const row=document.createElement('div');row.className='st-row';row.id='noticeRow';row.hidden=true;
  row.innerHTML=`<span class="st-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 5h16v11H9l-5 4z"/></svg></span>
    <div class="st-text"><h3>Steam mesajı</h3><p id="noticeStatus" role="status"></p></div>
    <div class="st-actions"><a id="noticeAdd" class="st-link" target="_blank" rel="noopener noreferrer" hidden>Botu ekle</a><button type="button" id="noticeToggle"></button></div>`;
  settings.after(row);
  const line=row.querySelector('#noticeStatus'),add=row.querySelector('#noticeAdd'),toggle=row.querySelector('#noticeToggle');
  let on=false,turn=0;
  function render(data){
    row.hidden=!data.available;
    if(!data.available)return;
    on=data.on;
    line.textContent=!on?'Maçın analiz edilince Steam’den mesaj gelsin.':data.friend?'Açık. Maçın analiz edilince Steam’den yazarız.':'Son adım: botumuzu Steam’de arkadaş ekle.';
    line.toggleAttribute('data-on',on&&data.friend);
    line.removeAttribute('data-alert');
    add.hidden=!on||data.friend;if(!add.hidden)add.href=data.bot;
    toggle.textContent=on?'Mesajı kapat':'Mesajı aç';
    toggle.classList.toggle('tc-button',!on);
  }
  async function call(options){
    const mine=++turn;
    try{const data=await api('/api/cs2/notices',options);if(mine===turn)render(data)}
    catch(error){if(mine===turn&&!row.hidden){line.textContent=error.message;line.setAttribute('data-alert','')}}
  }
  const refresh=()=>{if(window.activeAccountData?.steam_id&&!page.hidden)call()};
  toggle.addEventListener('click',async()=>{
    toggle.disabled=true;
    await call(on?{method:'DELETE'}:{method:'POST',body:JSON.stringify({lang:document.documentElement.lang.slice(0,2)||'tr'})});
    toggle.disabled=false;
  });
  new MutationObserver(refresh).observe(page,{attributes:true,attributeFilter:['hidden']});
  window.addEventListener('focus',()=>{if(on&&!add.hidden)refresh()});
  window.addEventListener('clone:account-changed',()=>{turn++;row.hidden=true;on=false;refresh()});
})();
