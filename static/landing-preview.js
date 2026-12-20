(() => {
  const preview = document.querySelector('#landingPage .cl-preview');
  if (!preview) return;
  const tablist = preview.querySelector('.cl-preview-tabs');
  const tabs = [...tablist.querySelectorAll('button[data-preview]')];
  const panels = tabs.map(tab => document.getElementById('preview-' + tab.dataset.preview));
  if (!tabs.length || panels.some(panel => !panel)) return;

  tablist.setAttribute('role', 'tablist');
  tabs.forEach((tab, index) => {
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', panels[index].id);
    panels[index].setAttribute('role', 'tabpanel');
    panels[index].tabIndex = 0;
  });

  function select(index, focus = false) {
    tabs.forEach((tab, position) => {
      const active = position === index;
      tab.tabIndex = active ? 0 : -1;
      tab.setAttribute('aria-selected', String(active));
      panels[position].hidden = !active;
    });
    if (focus) tabs[index].focus();
  }

  tabs.forEach((tab, index) => tab.addEventListener('click', () => select(index)));
  tablist.addEventListener('keydown', event => {
    const index = tabs.indexOf(event.target);
    if (index < 0) return;
    const moves = {ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: tabs.length - 1};
    const next = moves[event.key];
    if (next === undefined) return;
    event.preventDefault();
    select((next + tabs.length) % tabs.length, true);
  });
  for (const button of document.querySelectorAll('[data-explore]')) {
    button.addEventListener('click',()=>{
      const target=document.getElementById(button.getAttribute('aria-controls'));
      const tools=document.getElementById('all-tools');
      tools.open=true;
      target.focus({preventScroll:true});
      target.scrollIntoView({block:'center',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
    });
  }
  // Preserve old #feature-* deep links, including keyboard and back navigation.
  function reveal(hash){
    if(!hash.startsWith('#'))return;
    const el=document.getElementById(hash.slice(1));
    if(el?.matches('#landingPage:not([hidden]) .cl-tool')){
      el.closest('details').open=true;
      el.focus({preventScroll:true});
      el.scrollIntoView({behavior:'instant',block:'center'});
      return;
    }
    if(!el?.matches('#landingPage:not([hidden]) details'))return;
    const parent=el.parentElement.closest('details');
    if(parent)parent.open=true;
    el.open=true;
    el.querySelector('summary').focus({preventScroll:true});
    el.scrollIntoView({behavior:'instant',block:'start'});
  }
  document.querySelectorAll('#landingPage a[href^="#"],.cl-public-nav a').forEach(a=>{
    a.addEventListener('click',e=>{if(!e.ctrlKey&&!e.metaKey&&!e.shiftKey)reveal(a.hash)});
  });
  window.addEventListener('hashchange',()=>reveal(location.hash));
  window.addEventListener('pageshow',()=>reveal(location.hash));
  select(0);
})();
