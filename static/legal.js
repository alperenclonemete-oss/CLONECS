(() => {
  // The texts exist in Turkish and English. Every other language sees the English one.
  const articles=[...document.querySelectorAll('article')],buttons=[...document.querySelectorAll('header button')];
  let saved;
  try {saved=sessionStorage.getItem('legal-language')||localStorage.getItem('clone-language')} catch {}
  saved=saved||((navigator.languages||[navigator.language]).some(code=>/^tr/i.test(code))?'tr':'en');
  const show=lang=>{
    document.documentElement.lang=lang;
    for(const a of articles)a.hidden=a.lang!==lang;
    for(const b of buttons)b.setAttribute('aria-pressed',String(b.lang===lang));
    document.title=articles.find(a=>!a.hidden).querySelector('h1').textContent+' | Vantap';
  };
  for(const b of buttons)b.addEventListener('click',()=>{
    show(b.lang);
    try {sessionStorage.setItem('legal-language',b.lang)} catch {}
  });
  show(saved==='tr'?'tr':'en');
})();
