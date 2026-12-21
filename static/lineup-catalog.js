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
  // Hand-drawn vector silhouettes for the filters, compact radar pins and list.
  const lever='<path d="M12 8V4h9l5 5v8l-2-1V10l-4-3h-1v2Z"/><circle cx="10" cy="6" r="3.2" fill="none" stroke="currentColor" stroke-width="1.8"/>';
  const paths={
    smoke:lever+'<path fill-rule="evenodd" d="M9 9h13v3H9zM9 13h13v14H9zM11 17v2h9v-2zM9 28h13v2H9z"/>',
    flash:lever+'<path d="M9 9h13v4H9zM9 26h13v4H9z"/><path fill-rule="evenodd" d="M11 14h9v11h-9zM12.5 15v2h2v-2zm4 0v2h2v-2zm-4 3.5v2h2v-2zm4 0v2h2v-2zm-4 3.5v2h2v-2zm4 0v2h2v-2z"/>',
    molotov:'<path d="M13 7C5 8 8 1 1 4c5-7 8 2 13-1l3 2-1 2Z"/><path fill-rule="evenodd" d="M13 8h6v3h-1l1 5q4 2 4 5v8H9v-8q0-3 4-5l1-5h-1ZM11 22v3h10v-3Z"/>',
    he:lever+'<path d="M12 9h8v2q5 2 5 8H6q0-6 6-8Zm-6 12h19c-1 12-18 12-19 0Z"/>',
    mixed:'<path d="M4 4h10v10H4zm14 0h10v10H18zM4 18h10v10H4zm14 0h10v10H18z"/>'
  };
  const icon=type=>'<svg viewBox="0 0 32 32" fill="currentColor" aria-hidden="true">'+(paths[type]||paths.smoke)+'</svg>';
  window.LineupCatalog={maps,esc,image,read,save,clusters,filterRows,icon,ready:Promise.all([fetch('/api/lineups/overrides').then(r=>r.ok?r.json():{items:[]}).then(d=>{overrides=rows(d.items)}).catch(()=>{}),fetch('/static/lineup-seed.json?v=3').then(r=>{if(!r.ok)throw Error('Katalog yüklenemedi');return r.json()}).then(rows=>{seed=Array.isArray(rows)?rows.filter(valid):[];window.dispatchEvent(new Event('clone:lineups:changed'))}).catch(e=>{window.LineupCatalog.error=e.message;window.dispatchEvent(new Event('clone:lineups:changed'))})]).then(()=>window.dispatchEvent(new Event('clone:lineups:changed')))};
})();
