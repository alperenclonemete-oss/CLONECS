(() => {
  const key='clone_lab_lineup_catalog_v2';
  const maps={ancient:'Ancient',anubis:'Anubis',cache:'Cache',dust2:'Dust II',inferno:'Inferno',mirage:'Mirage',nuke:'Nuke',overpass:'Overpass',train:'Train',vertigo:'Vertigo'};
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const image=v=>typeof v==='string'&&(/^\/static\/[a-zA-Z0-9_./-]+$/.test(v)||/^data:image\/(png|jpeg|webp);base64,[a-zA-Z0-9+/=]+$/.test(v))?v:'';
  let seed=[], overrides=[];
  const valid=r=>r&&typeof r.id==='string'&&/^[a-zA-Z0-9_-]+$/.test(r.id)&&['smoke','flash','molotov','he'].includes(r.type)&&['x','y','tx','ty'].every(k=>Number.isFinite(r[k])&&r[k]>=0&&r[k]<=100);
  const rows=v=>Array.isArray(v)?v.filter(valid):[];
  function local(){try{const d=JSON.parse(localStorage.getItem(key)||'{}');return d&&d.maps&&typeof d.maps==='object'&&!Array.isArray(d.maps)?d:{maps:{}}}catch{return {maps:{}}}}
  function read(){const d=local();for(const id of Object.keys(maps)){const existing=d.maps[id]||{};const byId=new Map(seed.filter(r=>r.map===id).map(r=>[r.id,r]));for(const r of overrides){if(r.map===id){if(r.hidden)byId.delete(r.id);else byId.set(r.id,{...byId.get(r.id),...r,worldStart:null,viewAngles:null,workshopId:null,sourceUrl:null});}}for(const r of rows(existing.lineups)){const original=byId.get(r.id);if(original)byId.set(r.id,{...original,standImage:image(r.standImage)||original.standImage,aimImage:image(r.aimImage)||original.aimImage});}d.maps[id]={...existing,radar:'/static/radars/de_'+id+'_radar_psd.png',lineups:[...byId.values()]};}return d;}
  function save(map,item){if(!Object.hasOwn(maps,map)||!valid(item))throw Error('Geçersiz atış');const d=local();d.maps[map]??={lineups:[]};const saved=rows(d.maps[map].lineups);d.maps[map].lineups=[item,...saved.filter(r=>r.id!==item.id)];localStorage.setItem(key,JSON.stringify(d));window.dispatchEvent(new Event('clone:lineups:changed'));}
  function clusters(rows){const groups=[];for(const r of rows){let g=groups.find(g=>g.floor===r.startFloor&&Math.hypot(g.x-r.x,g.y-r.y)<4);if(!g){g={x:r.x,y:r.y,type:r.type,floor:r.startFloor,items:[]};groups.push(g)}if(g.type!==r.type)g.type='mixed';g.items.push(r)}return groups;}
  const filterRows=(rows,{type='all',team='all',query='',savedOnly=false,favorites=[],photosOnly=false}={})=>rows.filter(r=>(type==='all'||r.type===type)&&(team==='all'||r.team===team)&&(!savedOnly||favorites.includes(r.id))&&(!photosOnly||(image(r.standImage)&&image(r.aimImage)))&&[r.title,r.from,r.aim].join(' ').toLocaleLowerCase().includes(query.toLocaleLowerCase()));
  // Original side profiles. Ring, lever and body stay distinct at 20px.
  const pin='<circle cx="7" cy="5" r="2.4"/><path d="M9 5V2h7l3 4v7M14 2v4"/>';
  const paths={
    smoke:pin+'<path d="M7 7h10v15H7zM7 10h10M7 19h10M10 13h4m-4 3h3"/>',
    flash:pin+'<path d="M7 7h10v2H7zM8 9v11h8V9M7 20h10v2H7zM11 12h.2m2 0h.2M11 15h.2m2 0h.2M11 18h.2m2 0h.2"/>',
    molotov:'<path d="M9 6h5v5c0 2 3 2 3 5v6H6v-6c0-3 3-3 3-5zM9 9h5M6 17h11M11 6C7 3 14 1 18 2l3 4-5-1-3 1"/>',
    he:pin+'<path d="M9 6h6v2a7.5 7.5 0 1 1-6 0zM6 11h12M5 14h14"/>',
    mixed:'<path d="M3 3h6v6H3z M15 3h6v6h-6z M3 15h6v6H3z M15 15h6v6h-6z"/>'
  };
  const icon=type=>'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.6" aria-hidden="true">'+(paths[type]||paths.smoke)+'</svg>';
  window.LineupCatalog={maps,esc,image,read,save,clusters,filterRows,icon,ready:Promise.all([fetch('/api/lineups/overrides').then(r=>r.ok?r.json():{items:[]}).then(d=>{overrides=rows(d.items)}).catch(()=>{}),fetch('/static/lineup-seed.json?v=3').then(r=>{if(!r.ok)throw Error('Katalog yüklenemedi');return r.json()}).then(rows=>{seed=Array.isArray(rows)?rows.filter(valid):[];window.dispatchEvent(new Event('clone:lineups:changed'))}).catch(e=>{window.LineupCatalog.error=e.message;window.dispatchEvent(new Event('clone:lineups:changed'))})]).then(()=>window.dispatchEvent(new Event('clone:lineups:changed')))};
})();
