(() => {
  'use strict';
  const header = document.querySelector('.site-header');
  if (!header || header.querySelector('.language-picker')) return;
  const names = {tr:'Türkçe',en:'English',ru:'Русский',de:'Deutsch',es:'Español',fr:'Français',pt:'Português',zh:'中文',hi:'हिन्दी',ar:'العربية'};
  const locales = Object.keys(names);
  const rows = new Map(Object.entries(window.CloneLocaleText || {}));
  const key = 'clone-language';
  let lang = 'tr', col = -1;
  const originals = new WeakMap();
  const attributes = ['aria-label','aria-description','aria-valuetext','title','placeholder','alt'];
  const skipped = [
    'script','style','code','pre','textarea','[contenteditable]','[data-no-translate]',
    '#profileWidgetName','#profileMenuAccount','#profileWidgetInitials','.config-player-name',
    '.settings-player-card h2','.settings-player-initials','.profile .name','.server-card h3',
    '#settingsEmail[data-no-translate]','.steam-profile-copy h2','#configSelectedTeam','.config-team-name'
  ].join(',');
  const word = k => rows.get(k)?.[col] || k;
  const labels = {
    tr:['G','M'],en:['W','L'],ru:['В','П'],de:['S','N'],es:['V','D'],
    fr:['V','D'],pt:['V','D'],zh:['胜','负'],hi:['जीत','हार'],ar:['ف','خ']
  };
  function phrase(s) {
    if (rows.has(s)) return word(s);
    if (s.startsWith('Bağlı · ')) return word('Bağlı')+s.slice(5);
    if (s.includes(' · ')) return s.split(' · ').map(phrase).join(' · ');
    let m;
    if ((m=s.match(/^(\d+)\. (harita|tur)$/))) return word('{0}. '+m[2]).replace('{0}',m[1]);
    if ((m=s.match(/^Son (\d+) turu$/))) return word('Son {0} turu').replace('{0}',m[1]);
    if ((m=s.match(/^(.+) demosundan$/))) return word('{0} demosundan').replace('{0}',()=>m[1]);
    if ((m=s.match(/^(\d{4}-\d\d-\d\d) sıralaması$/))) return word('sıralaması')+' '+m[1];
    if ((m=s.match(/^(\d+) takım \/ (\d+) oyuncu$/))) return m[1]+' '+word('takım')+' / '+m[2]+' '+word('oyuncu');
    if ((m=s.match(/^(\d+) yerel \+ (\d+) uzak kaynaklı portre( ·)?$/)))
      return m[1]+' '+word('yerel')+' + '+m[2]+' '+word('uzak kaynaklı portre')+(m[3]||'');
    if ((m=s.match(/^([\d.]+) (oyuncu|takım) ↗$/))) return m[1]+' '+word(m[2])+' ↗';
    if ((m = s.match(/^(\d*)([GM])$/))) return m[1] + labels[lang][Number(m[2]==='M')];
    if ((m = s.match(/^Son (\d+) \/ önceki (\d+): (.*?)( yüzde puan)?$/)))
      return word('Son')+' '+m[1]+' / '+word('önceki')+' '+m[2]+': '+m[3]+(m[4]?' '+word('yüzde puan'):'');
    if ((m = s.match(/^Sonucu bilinen (\d+) maç: (\d+) galibiyet, (\d+) mağlubiyet \(%([\d.]+)\)\. (.+)$/)))
      return word('Sonucu bilinen maç')+': '+m[1]+' · '+word('Galibiyet')+': '+m[2]+' · '+word('Mağlubiyet')+': '+m[3]+' ('+m[4]+'%). '+word(m[5]);
    if ((m = s.match(/^İstatistik alınan (\d+) maç$/))) return word('İstatistik alınan')+': '+m[1];
    if ((m = s.match(/^(\d+) analiz edilmiş kayıt\. (.+) Eksik değerler ortalamaya katılmaz\.$/)))
      return word('analiz edilmiş kayıt')+': '+m[1]+'. '+word(m[2])+' '+word('Eksik değerler ortalamaya katılmaz.');
    if ((m = s.match(/^(Bölüm|Harita\/maç|Son|Kayıt|Sayfa|Adım|Bot sayacı|En düşük|En yüksek|son değer|Karşılaştırılan) ([-+\d.,%—]+)(.*)$/)))
      return word(m[1])+' '+m[2]+(m[3]?' '+word(m[3].trim()):'');
    if ((m = s.match(/^(Maç|Turnuva) (#\d+)$/))) return word(m[1])+' '+m[2];
    if ((m = s.match(/^([\d.—]+(?: \/ [\d.—]+)?) (.+)$/)) && rows.has(m[2])) return m[1]+' '+word(m[2]);
    if ((m = s.match(/^(.+?) (takım logosu|logosu|FACEIT profil fotoğrafı|profil fotoğrafı|favori takım|kaydını kaldır|kaydet|atışları|kayıt sırası grafiği|taktik çizim haritası)$/)))
      return word(m[2])+': '+m[1];
    if ((m = s.match(/^([^:]+): (.+)$/)) && rows.has(m[1])) return word(m[1])+': '+m[2];
    if ((m = s.match(/^(.+?) ([↗↘↑↓×])$/)) && rows.has(m[1])) return word(m[1])+' '+m[2];
    return s;
  }
  function translate(value) {
    if (lang==='tr') return value;
    const raw=value.trim();
    if (!raw || !/[a-zA-ZğüşöçıİĞÜŞÖÇ]/.test(raw)) return value;
    return value.replace(raw,()=>phrase(raw.replace(/\s+/g,' ')));
  }
  function localize(node,attr) {
    const current=attr ? node.getAttribute(attr) : node.data;
    if (current==null) return;
    let records=originals.get(node);
    if (!records) originals.set(node,records=Object.create(null));
    const prev=records[attr];
    const original=prev?.output===current ? prev.original : current;
    let output=translate(original);
    if (!attr && lang!=='tr' && node.parentElement.matches('.cl-preview-metrics dd')) {
      const n=Number(original.replaceAll('.','').replace(',','.'));
      if (Number.isFinite(n)) output=n.toLocaleString(lang,{numberingSystem:'latn'});
    }
    if (!attr && lang!=='tr' && node.parentElement.matches('.season-summary b') && /^%[\d.]+$/.test(original)) {
      output=(Number(original.slice(1))/100).toLocaleString(lang,{style:'percent',minimumFractionDigits:1,numberingSystem:'latn'});
    }
    records[attr]={original,output};
    if (output===current) return;
    if (attr) node.setAttribute(attr,output);
    else {
      const option=node.parentElement.closest('option');
      if (option && !option.hasAttribute('value')) option.setAttribute("value",option.value);
      node.data=output;
    }
  }
  function visit(node) {
    if (node.nodeType===3) {
      const parent=node.parentElement;
      if (!parent || parent.closest(skipped)) return;
      if (parent.id==='profileMenuFaceit' && node.data!=='FACEIT profili bağlanmadı' && !originals.has(node)) return;
      if (node.data.trim()) localize(node);
    } else if (node.nodeType===1 && !node.closest(skipped)) {
      for (const attr of attributes) if (node.hasAttribute(attr)) localize(node,attr);
    }
  }
  function scan(root) {
    visit(root);
    const walker=document.createTreeWalker(root,NodeFilter.SHOW_ELEMENT|NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) visit(walker.currentNode);
  }
  const picker=document.createElement('label');
  picker.className='language-picker';
  picker.dataset.noTranslate='';
  picker.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18M5 6h14M5 18h14"/></svg>';
  const select=document.createElement('select');
  for (const [code,name] of Object.entries(names)) {
    const item=new Option(name,code);
    item.lang=code;
    item.dir=code==='ar'?'rtl':'ltr';
    select.add(item);
  }
  picker.append(select);
  header.append(picker);
  const observe=()=>observer.observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:attributes});
  // Limit live updates to the changed nodes. A timer tick should never rescan a match table.
  const observer=new MutationObserver(changes=>{
    observer.disconnect();
    try {
      const fresh=new Set();
      for (const change of changes) {
        if (change.type==='childList') for (const node of change.addedNodes) fresh.add(node);
        else if (change.target.isConnected) visit(change.target);
      }
      for (const node of fresh) if (node.isConnected && !fresh.has(node.parentNode)) scan(node);
    } finally { observe(); }
  });
  const title=document.title;
  function apply(code) {
    observer.disconnect();
    const previous=lang;
    lang=locales.includes(code)?code:'tr';
    col=locales.indexOf(lang)-1;
    document.documentElement.lang=lang;
    document.documentElement.dir=lang==='ar'?'rtl':'ltr';
    document.title=title.replace('CS2 lineup, taktik ve maç analizi',word('CS2 lineup, taktik ve maç analizi'));
    select.value=lang;
    picker.dataset.code=lang.toUpperCase();
    select.setAttribute('aria-label',lang==='tr'?'Dil':word('Language / Dil / Язык'));
    if (lang!=='tr' || previous!=='tr') scan(document.body);
    if (lang!=='tr') observe();
    window.dispatchEvent(new CustomEvent('clone:language',{detail:lang}));
  }
  select.addEventListener('change',()=>{
    try {localStorage.setItem(key,select.value);} catch {}
    apply(select.value);
  });
  window.addEventListener('storage',e=>{if(e.key===key) apply(e.newValue);});
  let saved;
  try {saved=localStorage.getItem(key);} catch {}
  if (!saved) {
    // First visit: Turkish in Türkiye, whatever language the computer speaks, since many players keep Windows in English.
    // Elsewhere the browser decides; Turkish anywhere in its list wins.
    const home=Intl.DateTimeFormat().resolvedOptions().timeZone==='Europe/Istanbul';
    const wanted=(navigator.languages||[navigator.language]).map(code=>String(code).slice(0,2).toLowerCase());
    saved=home||wanted.includes('tr')?'tr':wanted.find(code=>locales.includes(code))||'en';
  }
  apply(saved);
})();
