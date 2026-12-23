// The browser's back button walks through the app, and a reload opens the same view again.
(() => {
'use strict';
const tabs=document.getElementById('appTabs'),sub=document.getElementById('groupNav');
const groups={faceit:['faceit','steam'],configs:['configs','esports']};
const names={faceit:'FACEIT',steam:'Steam',configs:'Pro Config',esports:'E-spor'};
const known=['faceit','steam','lineups','servers','training','tactics','esports','settings','configs'];
const spots=new Map();
let started=false,moving=false,at=0,tab='',layer=null;
const group=name=>Object.keys(groups).find(g=>groups[g].includes(name))||name;
function read(){
 const m=location.hash.match(/^#\/([a-z]+)(?:\/([\w/.-]*))?$/);
 return m&&known.includes(m[1])?{tab:m[1],rest:m[2]||''}:null;
}
function write(rest,data={},replace=false){
 if(moving)return;
 spots.set(at,scrollY);
 const fresh=!started||replace;
 if(!fresh)at++;
 started=true;
 history[fresh?'replaceState':'pushState']({...data,at},'','#/'+tab+(rest?'/'+rest:''));
}
function paint(){
 for(const b of tabs.querySelectorAll('.app-tab'))b.setAttribute('aria-selected',String(b.dataset.tab===group(tab)));
 const list=groups[group(tab)];
 sub.hidden=!list;
 sub.innerHTML=list?list.map(t=>`<button type="button" data-sub="${t}" aria-pressed="${t===tab}">${names[t]}</button>`).join(''):'';
}
window.VantapNav={
 // Called by selectMainTab. Opening the tab that is already open adds nothing.
 tab(next){
  const same=started&&next===tab;tab=next;paint();
  if(same||moving)return;
  write('');send({tab,rest:''});
 },
 // A view inside the current tab. `up` says how many steps lead back to the tab's first screen.
 view(rest,data,replace){write(rest,data,replace)},
 up(steps,otherwise){
  const n=steps===true?history.state?.up||0:steps;
  if(started&&n&&at>=n)history.go(-n);else otherwise();
 },
 state:()=>history.state||{},
 inside:name=>{const r=read();return started&&r?.tab===name?r.rest:''},
 // Something that covers the page, like a photo. Back closes it and leaves the page alone.
 cover(close){write(read()?.rest||'',{...history.state,cover:true});layer=close},
 uncover(){if(!layer)return;layer=null;if(history.state?.cover)history.back()},
 // First screen after signing in: whatever the address asks for, otherwise the given tab.
 open(first){
  const r=read();if(!r)return window.selectMainTab(first);
  started=true;tab=r.tab;at=Number(history.state?.at)||0;
  const done=window.selectMainTab(r.tab);send(r);return done;
 }
};
function send(r){
 moving=true;
 try{window.dispatchEvent(new CustomEvent('clone:route',{detail:{...r,data:history.state||{}}}))}finally{moving=false}
}
history.scrollRestoration='manual';
window.addEventListener('popstate',()=>{
 const r=read();
 if(!started||!r)return;
 const next=Number(history.state?.at)||0;
 if(layer&&next<at){at=next;const close=layer;layer=null;close();return}
 at=next;
 if(r.tab!==tab){moving=true;try{window.selectMainTab(r.tab)}finally{moving=false}}
 send(r);
 const y=spots.get(at)||0;
 scrollTo({top:y,behavior:'instant'});requestAnimationFrame(()=>scrollTo({top:y,behavior:'instant'}));
});
window.addEventListener('clone:account-changed',()=>{
 if(!started||!tabs.hidden)return;
 started=false;at=0;tab='';spots.clear();sub.hidden=true;history.replaceState(null,'',location.pathname);
});
sub.addEventListener('click',e=>{const b=e.target.closest('[data-sub]');if(b)window.selectMainTab(b.dataset.sub)});
})();
