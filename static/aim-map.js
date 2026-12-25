// Our own Workshop map: where to get it, how to open it, and a reminder for members who do not have it yet.
(() => {
'use strict';
const id='3862249780',page='https://steamcommunity.com/sharedfiles/filedetails/?id='+id,client='steam://url/CommunityFilePage/'+id;
const wait=3*864e5; // "Later" asks again after three days.
const key=()=>'vantap-map:'+(window.activeAccountData?.account_id||'');
const read=()=>{try{return localStorage.getItem(key())}catch{return null}};
const write=value=>{try{localStorage.setItem(key(),value)}catch{}};
const added=()=>read()==='added';

const box=document.createElement('dialog');
box.id='mapDialog';box.setAttribute('aria-labelledby','mapDialogTitle');
box.innerHTML=`<img src="/static/vantap-map/hero.webp" alt="" width="1600" height="900" decoding="async">
 <button type="button" class="md-close" data-later aria-label="Kapat"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button>
 <div class="md-copy"><h2 id="mapDialogTitle" tabindex="-1">Antrenman için map’imizi ekle</h2>
  <p>Günlük planındaki aim, prefire ve clutch çalışmaları bu map’te. Steam Atölyesi’nde ücretsiz.</p>
  <ol><li>Atölye sayfasında Abone Ol’a bas.</li><li>CS2’de Oyna → Atölye Haritaları’nı aç, vantap’ı başlat.</li><li>Oyunda E’ye bas, modunu seç.</li></ol>
  <div class="md-actions"><a class="md-main" href="${page}" target="_blank" rel="noopener">Atölyede aç</a><button type="button" data-added>Ekledim</button><button type="button" class="md-later" data-later>Sonra</button></div>
  <a class="md-client" href="${client}">Steam uygulamasında aç</a></div>`;
document.body.append(box);

let back=null;
function open(){
 if(box.open)return;
 back=document.activeElement;
 box.showModal();box.querySelector('h2').focus({preventScroll:true});
 window.VantapNav?.cover(()=>box.close());
}
box.addEventListener('close',()=>{window.VantapNav?.uncover();if(back?.isConnected)back.focus({preventScroll:true});back=null});
box.addEventListener('cancel',()=>{if(!added())write(String(Date.now()+wait))});
box.addEventListener('click',e=>{
 const b=e.target.closest('button');
 if(b?.dataset.added!==undefined){write('added');window.dispatchEvent(new Event('vantap:map'))}
 else if(b?.dataset.later===undefined&&e.target!==box)return; // Links and text.
 else if(!added())write(String(Date.now()+wait));
 box.close();
});

// Everybody who signs in is told once, and again later until they have the map.
let timer=0;
window.addEventListener('clone:account-changed',()=>{
 clearTimeout(timer);
 if(!window.activeAccountData?.account_id){if(box.open)box.close();return}
 const until=read();
 if(until==='added'||Number(until)>Date.now())return;
 timer=setTimeout(()=>{if(window.activeAccountData?.account_id&&!document.querySelector('dialog[open]')&&document.getElementById('authModal')?.hidden!==false)open()},900);
});

window.VantapMap={page,added,open,pool:['ancient','anubis','cache','dust2','inferno','mirage','nuke']};

// Front page: a mode is chosen, the picture follows.
const show=document.getElementById('vantapMap');
if(show){
 const image=show.querySelector('img'),picks=[...show.querySelectorAll('[data-shot]')];
 show.querySelector('.vm-main').href=page;
 picks.forEach(b=>b.addEventListener('click',()=>{
  picks.forEach(x=>x.setAttribute('aria-pressed',String(x===b)));
  image.src='/static/vantap-map/'+b.dataset.shot+'.webp';
 }));
}
})();
