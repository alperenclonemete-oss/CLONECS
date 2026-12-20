(() => {
 const page=document.getElementById('landingPage');
 const nav=document.querySelector('.cl-public-nav');
 if(!page||!nav)return;
 const links=[...nav.querySelectorAll('a')];
 const sections=links.map(a=>document.querySelector(a.hash));
 let pending=0;
 function update(){
   pending=0;
   if(page.hidden)return;
   const line=innerHeight*.36;
   let current=0;
   sections.forEach((s,i)=>{if(s&&s.getBoundingClientRect().top<=line)current=i});
   links.forEach((a,i)=>{
     if(i===current){if(!a.hasAttribute('aria-current'))a.setAttribute('aria-current','location')}
     else if(a.hasAttribute('aria-current'))a.removeAttribute('aria-current');
   });
 }
 function queue(){if(!pending&&!page.hidden)pending=requestAnimationFrame(update)}
 addEventListener('scroll',queue,{passive:true});
 addEventListener('resize',queue,{passive:true});
 page.addEventListener('toggle',queue,true);
 new MutationObserver(queue).observe(page,{attributes:true,attributeFilter:['hidden']});
 queue();
 const tools=document.getElementById('all-tools');
 function expanded(){
   for(const btn of page.querySelectorAll('[data-explore]')){
     const section=document.getElementById(btn.getAttribute('aria-controls'));
     btn.setAttribute('aria-expanded',String(tools.open&&!!section?.open));
   }
 }
 expanded();
 tools.addEventListener('toggle',expanded,true);
 if(!window.IntersectionObserver)return;
 const motion=matchMedia('(prefers-reduced-motion: reduce)');
 const seen=new IntersectionObserver(entries=>{
   for(const entry of entries){
     if(!entry.isIntersecting)continue;
     const el=entry.target;
     seen.unobserve(el);
     if(motion.matches||!el.animate||el.matches(':focus-within'))continue;
     el.animate([{opacity:.58,transform:'translateY(16px)'},{opacity:1,transform:'translateY(0)'}],
       {duration:440,easing:'cubic-bezier(.2,.7,.15,1)'});
   }
 },{threshold:.05});
 page.querySelectorAll('.cl-steps,.cl-try,.cl-faq,.cl-final').forEach(el=>seen.observe(el));
})();

// The nine positions read the existing sample SVG, never the signed-in player's data.
(() => {
 const input=document.getElementById('vt-trend');
 if(!input)return;
 const trace=input.parentElement, label=trace.previousElementSibling.querySelector('output');
 const line=trace.querySelector('svg>path:last-of-type');
 const positions=line.getAttribute('d').match(/[\d.]+/g).map(Number);
 const count=positions.length/2;
 const points=Array.from({length:count},(_,i)=>{
   const dot=document.createElement('i');
   dot.style.left=positions[i*2]/420*100+'%';
   dot.style.top=positions[i*2+1]+'%';
   trace.append(dot);
   return dot;
 });
 function show(){
   const index=input.valueAsNumber-1;
   const ratio=100-positions[index*2+1];
   points.forEach((dot,i)=>dot.classList.toggle('selected',index===i));
   trace.style.setProperty('--at',points[index].style.left);
   label.value=ratio+'%';
   input.setAttribute('aria-valuetext',input.value+' / '+count+', '+label.value);
 }
 input.addEventListener('input',show);
 input.addEventListener('pointermove',e=>{
   if(e.pointerType!=='mouse'||e.buttons)return;
   const r=trace.getBoundingClientRect();
   const next=1+Math.round((e.clientX-r.left)/r.width*(count-1));
   if(input.valueAsNumber!==next){input.value=next;show()}
 });
 show();
})();
