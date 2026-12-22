(()=>{
 if('serviceWorker' in navigator&&window.isSecureContext)navigator.serviceWorker.register('/sw.js',{scope:'/'}).catch(()=>{});
 let pending;const button=document.createElement('button');button.type='button';button.className='pwa-install';button.textContent='Uygulamayı yükle';const hint=document.createElement('p');hint.setAttribute('role','status');hint.hidden=true;
 const box=document.getElementById('settingsApp');box.append(button,hint);
 window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();pending=e});
 button.onclick=async()=>{if(pending){await pending.prompt();await pending.userChoice;pending=null}else{hint.hidden=false;hint.textContent=/iPhone|iPad/.test(navigator.userAgent)||navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1?'Safari’de Paylaş’a, sonra “Ana Ekrana Ekle”ye bas.':'Tarayıcının menüsünden “Uygulamayı yükle”yi veya “Ana ekrana ekle”yi seç.'}};
 window.addEventListener('appinstalled',()=>{button.hidden=true;hint.hidden=false;hint.textContent='Vantap GG yüklendi.'});
 if(matchMedia('(display-mode: standalone)').matches)box.hidden=true;
})();
