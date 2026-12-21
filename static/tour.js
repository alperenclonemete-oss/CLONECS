// Public demos share the landing page's ScrollTrigger lifecycle.
// Interactions take precedence: scrolling never changes a user's selected task or photo.
(() => {
  const page = document.getElementById('landingPage');
  if (!page) return;
  const find = selector => page.querySelector(selector);
  const rows = [...page.querySelectorAll('.tour-row')];
  const input = find('#tour-point');
  const graph = find('.tour-plot-inner');
  const photoButtons = [...page.querySelectorAll('.tour-switch button')];
  const frames = [...page.querySelectorAll('.tour-frames img')];
  const tasks = [...page.querySelectorAll('.tour-tasks button')];
  const hints = [...page.querySelectorAll('.tour-task-help p')];
  const clock = find('#tour-clock');
  const start = find('#tour-play');
  const ring = find('.tour-dial circle:last-child');
  const locked = new Set();

  // Reuse the labelled example from the hero. No extra match history is generated.
  const curve = find('.tour-curve');
  const lines = [...page.querySelectorAll('.vt-trace svg > path')].slice(-2);
  const coords = lines[1].getAttribute('d').match(/[\d.]+/g).map(Number);
  lines.forEach((path, index) => {
    const copy = path.cloneNode(false);
    if (!index) copy.setAttribute('fill','url(#tour-shade)');
    curve.append(copy);
  });
  const count = coords.length / 2;
  input.max = count;
  const dots = Array.from({length:count},(_,i)=>{
    const dot = document.createElement('i');
    dot.style.left = coords[2*i]/420*100+'%';
    dot.style.top = coords[2*i+1]+'%';
    graph.append(dot);
    return dot;
  });
  function cursor(position) {
    const a=Math.floor(position), b=Math.ceil(position);
    const mix=axis=>coords[2*a+axis]+(coords[2*b+axis]-coords[2*a+axis])*(position-a);
    graph.style.setProperty('--px',mix(0)/420*100+'%');
    graph.style.setProperty('--py',mix(1)+'%');
  }
  function plot(i) {
    const percent = 100 - coords[i*2+1] + '%';
    cursor(i);
    dots.forEach((d,k)=>d.classList.toggle('past',k<=i));
    input.value = i+1;
    input.setAttribute('aria-valuetext', (i+1)+' / '+count+', '+percent);
    find('#tour-index').textContent = String(i+1).padStart(2,'0')+' / '+String(count).padStart(2,'0');
    find('.tour-foot output').value = percent;
  }
  input.addEventListener('input',()=>{locked.add(0);plot(input.valueAsNumber-1)});
  input.addEventListener('pointermove',e=>{
    if(e.pointerType!=='mouse'||e.buttons||!e.movementX)return;
    const box = graph.getBoundingClientRect();
    const n = Math.round(Math.min(1,Math.max(0,(e.clientX-box.left)/box.width))*(count-1));
    if(input.valueAsNumber!==n+1){locked.add(0);plot(n)}
  });
  function select(buttons,index){
    buttons.forEach((btn,n)=>btn.setAttribute('aria-pressed',String(n===index)));
  }
  function photo(i){
    select(photoButtons,i);
    frames.forEach((frame,n)=>{
      frame.classList.toggle('is-on',i===n);
      frame.setAttribute('aria-hidden',String(i!==n));
    });
  }
  photoButtons.forEach((btn,i)=>{
    btn.addEventListener('click',()=>{locked.add(1);photo(i)});
    // During the anchor scroll a delayed compatibility click can land outside
    // the original button. Commit only a stationary single-finger tap.
    let start=null;
    btn.addEventListener('touchstart',e=>{
      start=e.touches.length===1?e.touches[0]:null;
    },{passive:true});
    btn.addEventListener('touchcancel',()=>{start=null});
    btn.addEventListener('touchend',e=>{
      const first=start,last=e.changedTouches[0];
      start=null;
      if(!first||!last||first.identifier!==last.identifier||e.touches.length||
        Math.hypot(last.clientX-first.clientX,last.clientY-first.clientY)>9)return;
      if(e.cancelable)e.preventDefault();
      btn.click();
    },{passive:false});
  });

  const total = 300000;
  let remaining = total, end = 0, tickId = 0, selected = 0;
  function drawTime(){
    const seconds = Math.ceil(remaining/1000);
    clock.textContent = [Math.floor(seconds/60),seconds%60].map(v=>String(v).padStart(2,'0')).join(':');
    ring.style.strokeDashoffset = 100-remaining/total*100;
    const action = end ? 1 : remaining>0 && remaining<total ? 2 : 0;
    [...start.children].forEach((item,i)=>item.hidden = i!==action);
  }
  function tick(){
    clearTimeout(tickId);
    if(end) remaining = Math.max(0,end-Date.now());
    if(!remaining) end=0;
    drawTime();
    if(end&&!document.hidden&&!page.hidden) tickId=setTimeout(tick,(remaining%1000||1000)+5);
  }
  function pause(){
    if(!end)return;
    remaining=Math.max(0,end-Date.now());
    end=0;
    tick();
  }
  function reset(){
    end=0;
    remaining=total;
    tick();
  }
  function task(i){
    selected=i;
    select(tasks,i);
    hints.forEach((p,n)=>p.hidden=n!==i);
    reset();
  }
  tasks.forEach((btn,i)=>btn.addEventListener('click',()=>{
    locked.add(2);
    if(i!==selected)task(i);else drawTime();
  }));
  start.addEventListener('click',()=>{
    locked.add(2);
    if(end)return pause();
    end=Date.now()+(remaining||total);
    tick();
  });
  find('#tour-reset').addEventListener('click',()=>{locked.add(2);reset()});
  document.addEventListener('visibilitychange',()=>{if(end)tick()});
  new MutationObserver(()=>{if(page.hidden)pause()}).observe(page,{attributes:true,attributeFilter:['hidden']});
  window.addEventListener('pagehide',pause);
  plot(count-1);

  window.mountVantapTour = signal => {
    const {gsap,ScrollTrigger}=window;
    const atlas = find('.atlas-grid');
    gsap.to(atlas,{yPercent:10,rotation:3,ease:'none',scrollTrigger:{
      trigger:'#guestWelcome', start:'top top', end:'center top',scrub:true
    }});
    rows.forEach((row,j)=>{
      const demo=row.querySelector('.tour-demo');
      const copy=row.querySelector('.tour-copy');
      const intro=gsap.from([copy,demo],{opacity:.2,y:28,duration:.5,stagger:.08,ease:'power2.out',
        clearProps:'opacity,transform',scrollTrigger:{trigger:row,start:'top 93%',once:true}});
      row.addEventListener('focusin',()=>intro.progress(1),{signal});
      let last=-1;
      function scrub({progress}){
        if(locked.has(j))return;
        const i=j===0 ? Math.round(progress*(count-1)) : Math.min(2,Math.floor(progress*3));
        if(i!==last){
          if(j===0)plot(i);
          if(j===1)photo(i);
          if(j===2)task(i);
          last=i;
        }
        if(j===0)cursor(progress*(count-1));
        if(j===2)ring.style.strokeDashoffset = (1-progress)*100;
      }
      const st=ScrollTrigger.create({trigger:demo,start:'top 87%',end:'center 43%',onUpdate:scrub,onRefresh:scrub});
      scrub(st);
    });
    signal.addEventListener('abort',()=>{
      if(!locked.has(0))plot(count-1);
      if(!locked.has(1))photo(0);
      if(!locked.has(2))task(0);
    },{once:true});
  };
})();
