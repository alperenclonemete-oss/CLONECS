// Run with Playwright installed, optionally setting BROWSER_PATH to a Chromium executable.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require('playwright');
const esports=require('./esports-fixture.cjs');
const root = path.resolve(__dirname, '../static');
const endpoint = 'http://localhost:8776';
const errors = [];
async function open(browser, mode) {
  const mobile = mode === 'touch';
  const page = await browser.newPage({
    viewport: mobile ? {width:390,height:844} : {width:1400,height:880},
    reducedMotion: mode === 'reduce' ? 'reduce' : 'no-preference',
    isMobile: mobile, hasTouch: mobile, locale:'tr-TR',serviceWorkers: 'block'
  });
  page.setDefaultTimeout(5000);
  page.on('pageerror', error => {errors.push(error.message); console.error(error.message)});
  // Serve the real static files, with all provider/network calls isolated.
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== endpoint) return route.abort();
    if (url.pathname.startsWith('/api/')) return route.fulfill({json:{authenticated:false,items:[]}});
    const name = url.pathname === '/' ? 'index.html' : url.pathname.replace(/^\/static\//,'');
    if (mode==='fallback' && name.includes('vendor/')) return route.abort();
    const file = path.resolve(root,name);
    if (!file.startsWith(root+path.sep) || !fs.existsSync(file)) return route.fulfill({status:404});
    return route.fulfill({path:file});
  });
  await page.goto(endpoint);
  if(mobile){ // A tapped button keeps its colours on a touch screen.
    await page.evaluate(()=>document.body.insertAdjacentHTML('beforeend','<div class="ng" id="probe" style="position:fixed;inset:0 auto auto 0;z-index:99999"><button type="button">x</button></div>'));
    await page.locator('#probe button').hover();
    assert.notEqual(await page.locator('#probe button').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(255, 255, 255)');
    await page.evaluate(()=>document.querySelector('#probe').remove());
  }
  await page.waitForTimeout(750);
  assert(await page.locator('#cl-hero-title').isVisible());
  assert.equal(await page.locator('.vf').count(),8);
  assert.equal(await page.locator('.vf-steps button').count(),32);
  assert.equal(await page.locator('html.lenis').count(),Number(mode==='desktop'));
  assert.equal(await page.locator('.pin-spacer').count(),0);
  return page;
}


const rows=Array.from({length:30},(_,i)=>({match_id:'game'+i,map:'de_mirage',won:i<12,finished_at:i===0?null:1700000000-i*1000}));
const server=(n,city,country,players,more)=>({address:'1.1.1.'+n+':27015',provider:'warmup',group:'dm',style:'',map:'mirage',city,country,players,capacity:20,...more});
const servers=[server(1,'New York','US',12),server(2,'Frankfurt','DE',19),server(3,'Frankfurt','DE',8),server(4,'Frankfurt','DE',20),server(5,'Istanbul','TR',0),
 server(6,'Istanbul','TR',3,{map:'nuke',style:'MultiCFG'}),server(7,'','DE',5,{group:'retake'}),server(8,'Frankfurt','DE',7),server(9,'Frankfurt','DE',6)];
// Phones: nothing may be wider than the screen and no button or badge may break inside a word.
const phone=()=>{
  const wide=document.documentElement.scrollWidth-document.documentElement.clientWidth,broken=[];
  for(const e of document.querySelectorAll('button,.ng-side,.ng-meta span')){
    if(!e.offsetWidth)continue;
    const walk=document.createTreeWalker(e,NodeFilter.SHOW_TEXT);
    for(let n;n=walk.nextNode();)for(const m of n.data.matchAll(/[^\s/\u002d–→·]+/g)){
      const r=document.createRange();r.setStart(n,m.index);r.setEnd(n,m.index+m[0].length);
      if(new Set([...r.getClientRects()].filter(x=>x.width>1).map(x=>Math.round(x.top))).size>1)broken.push(m[0]);
    }
  }
  return {wide,broken:[...new Set(broken)]};
};
async function run(browser,mode){
  const p=await open(browser,mode),touch=mode==='touch';
  const shot=async name=>{
    const width=await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
    assert(width<=1,mode+' overflow '+name+' '+width);
    if(process.env.CL_CHECKS)await p.screenshot({path:path.join(process.env.CL_CHECKS,name+'-'+mode+'.png')});
  };
  const tab=async name=>p.evaluate(t=>selectMainTab(t),name);
  const act=async sel=>touch?p.locator(sel).first().tap():p.locator(sel).first().click();
  const text=sel=>p.locator(sel).first().innerText();
  let retries=0,offline=false;
  await p.route('**/api/**',async route=>{
    const u=new URL(route.request().url()),url=u.pathname;
    const json=data=>route.fulfill({json:data});
    if(url==='/api/player')return json({nickname:'Test',elo:1845,player_id:'p'});
    if(url.endsWith('/player/p/matches'))return json({items:rows});
    if(url.endsWith('/match-stats')){
      await new Promise(r=>setTimeout(r,450));
      return json({items:[{match_id:'unrelated',stats:{ADR:'900'}},...rows.map((r,i)=>({match_id:r.match_id,stats:{ADR:i<5?'50':'80','K/D Ratio':'1.25','Headshots %':'40'}}))]});
    }
    if(url==='/api/servers'){
      if(offline)return route.fulfill({status:503});
      if(u.searchParams.get('retry')==='xplay')retries++;
      const provider=(id,count)=>({id,name:id,url:'https://example.org',count,status:count?'updated':'unavailable',error:count?'':'Erişim engellendi (403)',checkedAt:1700000000,updatedAt:count?1700000000:null});
      return json({servers,providers:[provider('warmup',9),provider('xplay',0)]});
    }
    if(url.startsWith('/api/esports/'))return json(esports(url.slice(13)));
    return json({items:[],authenticated:false});
  });
  // Our Workshop map: the front page shows its modes, and every member is told about it until they have it.
  await act('#vantapMap [data-shot=hold]');
  assert.match(await p.locator('#vantapMap img').getAttribute('src'),/hold\.webp$/);assert.equal(await p.locator('#vantapMap [aria-pressed=true]').count(),1);
  for(const name of await p.locator('#vantapMap [data-shot]').evaluateAll(n=>n.map(b=>b.dataset.shot)))assert(fs.existsSync(path.join(root,'vantap-map',name+'.webp')),name);
  const sign=id=>p.evaluate(id=>setAccountState(id?{authenticated:true,account_id:id,username:'Test'}:{authenticated:false}),id),card=p.locator('#mapDialog');
  const quiet=async()=>{await p.waitForTimeout(1200);assert.equal(await card.isVisible(),false)};
  await sign('later');await card.waitFor();
  assert.match(await card.locator('.md-main').getAttribute('href'),/^https:\/\/steamcommunity\.com\/sharedfiles\/filedetails\/\?id=3862249780$/);
  assert(await card.evaluate(d=>d.scrollWidth<=d.clientWidth&&d.getBoundingClientRect().bottom<=innerHeight));
  await p.keyboard.press('Escape');await card.waitFor({state:'hidden'});await sign('');await sign('later');await quiet();
  await p.evaluate(()=>localStorage.setItem('vantap-map:later',String(Date.now()-1)));await sign('');await sign('later');await card.waitFor();
  const before=await p.evaluate(()=>location.hash);await p.goBack();await card.waitFor({state:'hidden'});assert.equal(await p.evaluate(()=>location.hash),before);
  await sign('');await quiet();
  await sign('q');await card.waitFor();await act('#mapDialog [data-added]');await card.waitFor({state:'hidden'});await sign('');await sign('q');await quiet();
  const config=await p.evaluate(()=>mergeProConfigItems([{name:'x',dpi:800,sensitivity:'1,25',edpi:500}],[{name:'x',dpi:600}])[0]);
  assert.equal(config.edpi,1000);assert.equal(config.dpi,800);
  await tab('training');await p.locator('[data-connect]').waitFor();
  assert.equal(await p.locator('.tr-plain [data-topic]').count(),6);
  await tab('faceit');
  await p.evaluate(()=>{document.getElementById('faceitEmpty').hidden=true;window.job=loadProfile('Test')});
  await p.locator('#dashboardLoading').waitFor({state:'attached'});
  assert.equal(await p.locator('.season-summary').count(),0);
  await p.evaluate(()=>window.job);
  assert.deepEqual(await p.locator('.season-summary b').allTextContents(),['30','12G','18M','%40.0']);
  assert.equal(await p.locator('[data-count-frame]').count(),0);
  assert.equal(await text('#faceitPerformanceLab .performance-kpis article:nth-child(2) strong'),'75.00');
  assert.match(await text('#faceitPerformanceLab output'),/Tarih yok.*Galibiyet/);
  if(touch)await act('#faceitPerformanceLab svg.performance-plot');
  else await p.locator('#faceitPerformanceLab input[type=range]').press('ArrowLeft');
  assert.doesNotMatch(await text('#faceitPerformanceLab output'),/Tarih yok/);
  const pop='#faceitPerformanceLab .plot-pop';
  assert(await p.locator(pop).isVisible());
  const shown=await text(pop);
  await act('#faceitPerformanceLab .plot-controls button');
  assert.notEqual(await text(pop),shown);
  await p.locator('#faceitPerformanceLab input[type=range]').press('Escape');
  assert(await p.locator(pop).isHidden());
  await p.locator('#faceitPerformanceLab .performance-chart').scrollIntoViewIfNeeded();
  await p.waitForTimeout(300);
  assert.equal(await p.locator('#results .dashboard').evaluate(e=>getComputedStyle(e).opacity),'1');
  assert.equal(await p.locator('.faceit-trends').evaluate(t=>getComputedStyle(t).gridTemplateColumns.split(' ').length),touch?1:2);
  await act('#faceitPerformanceLab [data-limit="10"]');
  assert.equal(await p.locator('#faceitPerformanceLab .performance-plot [data-row]').count(),10);
  assert.equal(await p.locator('#faceitPerformanceLab tbody tr').count(),10);
  await p.locator('#faceitPerformanceLab input[type=range]').press('ArrowLeft');
  const selected=await p.locator('#faceitPerformanceLab').getAttribute('data-selected');
  assert(selected);
  await act('#faceitPerformanceLab button[data-metric="kd"]');
  assert.match(await text('#faceitPerformanceLab output'),/K\/D 1\.25/);
  assert.equal(await p.locator('#faceitPerformanceLab').getAttribute('data-selected'),selected);
  await act('#faceitPerformanceLab [data-limit="30"]');
  assert.equal(await p.locator('#faceitPerformanceLab tbody tr').count(),30);
  await shot('analysis');
  const timing=await p.evaluate(()=>{
    const root=document.createElement('section');
    const rows=Array.from({length:30},(_,i)=>({map:'mirage',adr:80-i,kd:1,hs:50}));
    const ms=[];
    for(let i=0;i<25;i++){
      const start=performance.now();renderPerformanceLab(root,rows,'FACEIT');ms.push(performance.now()-start);
    }
    return ms.sort((a,b)=>a-b)[12];
  });
  console.log(mode,'30-row detached render median ms',timing);
  await p.evaluate(()=>{
    const tmp=document.createElement('section');tmp.id='modeTest';document.getElementById('results').append(tmp);
    renderPerformanceLab(tmp,PerformanceModel.steam({matches:['premier','casual','premier'].map((mode,i)=>({status:'complete',result:{mode,adr:i}}))}),'Steam');
  });
  await p.selectOption('#modeTest [data-mode]','premier');
  assert.match(await text('#modeTest'),/2 analiz edilmiş kayıt/);
  assert.match(await text('#modeTest'),/gerçek maç tarihi değildir/);
  await p.evaluate(()=>document.getElementById('modeTest').remove());
  await tab('steam');
  await p.evaluate(()=>window.dispatchEvent(new CustomEvent('clone:steam-analysis',{detail:{matches:['de_inferno','de_cache'].map((map,i)=>({status:'complete',result:{map,adr:75+i,kd:1,kills:15+i,deaths:15+i,assists:4,rounds:24}}))}})));
  assert.match(await text('#steamTab #steamPerformanceLab output'),/Inferno/);
  await act('#steamTab #steamPerformanceLab .plot-controls button');
  assert.match(await text('#steamTab #steamPerformanceLab .plot-pop'),/Cache.*76/);
  await act('#steamTab #steamPerformanceLab .plot-controls button:last-child');
  assert.match(await text('#steamTab #steamPerformanceLab .plot-pop'),/Inferno.*75/);
  const steam=p.locator('#steamPerformanceLab');
  assert.equal(await steam.locator('[data-open-demo]').getAttribute('data-open-demo'),'0');
  await act('#steamPerformanceLab button[data-metric="kd"]');
  assert.match(await text('#steamPerformanceLab output'),/Inferno.*K\/D 1\.00/);
  assert.equal(await steam.locator('.cs-maps article').count(),2);
  await act('#steamPerformanceLab button[data-metric="adr"]');
  await act('#steamPerformanceLab .plot-controls button');
  assert.equal(await steam.locator('[data-open-demo]').getAttribute('data-open-demo'),'1');
  assert(await steam.locator('.performance-kpis article:last-child button').evaluate(button=>{
    const value=button.querySelector('strong').getBoundingClientRect();
    const spark=button.querySelector('svg').getBoundingClientRect();
    return value.bottom<=spark.top||value.right<=spark.left||spark.right<=value.left;
  }));
  await p.evaluate(()=>window.dispatchEvent(new CustomEvent('clone:steam-analysis',{detail:{matches:[
    {status:'failed'},{status:'complete',result:{map:'de_mirage',kills:11,rounds:10,headshots:8,adr:116.3,
      mistakes:{status:'available',eligible_deaths:4,traded_deaths:1,flashes_thrown:15,flashes_without_enemy_blind:12}}}
  ]}})));
  assert.deepEqual(await steam.locator('.cs-ratios b').allTextContents(),['8 / 11','1 / 4','12 / 15']);
  assert.equal(await steam.locator('.performance-plot').count(),0);
  assert.equal(await text('#steamPerformanceLab [data-metric="kr"] strong'),'1.10');
  await p.evaluate(()=>window.dispatchEvent(new CustomEvent('clone:steam-analysis',{detail:{matches:[]}})));
  assert.equal(await steam.count(),0);
  // The plan follows the weakest topic and the hardest map; the player can overrule both.
  const topic=(key,you,lobby,place)=>({key,you,lobby,place,places:[place,null,place,place,place,place]});
  await p.route('**/api/training',r=>r.fulfill({json:{source:'faceit',matches:30,compared:6,topics:[topic('flash',2.4,5.1,8.1),topic('adr',84,77,3.8)],maps:[{map:'inferno',played:7,won:2}]}}));
  await p.evaluate(()=>setAccountState({authenticated:true,account_id:'q',username:'Test',faceit_nickname:'Test'}));
  await tab('training');await p.locator('.tr-chart').waitFor();
  assert.match(await text('.tr .tc-map'),/Inferno/);assert.match(await text('.tr-record'),/2 \/ 7/);
  assert.deepEqual(await p.locator('[data-topic]').evaluateAll(n=>n.map(b=>[b.dataset.topic,b.getAttribute('aria-pressed')])),[['flash','true'],['adr','false']]);
  assert.match(await text('[data-topic=flash]'),/Sen 2\.4[\s\S]*Lobi 5\.1/);
  await act('[data-minutes="20"]');assert.equal(await text('.tr-clock'),'5:00');assert.equal(await text('[data-timer]'),'Süreyi başlat');
  // Drills live in our own map: the way through its menu, a picture that exists, and the reminder on demand.
  assert.match((await p.locator('.tr-way').innerText()).replace(/\s+/g,' '),/^E Antrenman (Rutin|Counter-strafe|Refleks)$/);
  assert(await p.locator('.tr-hall img').evaluate(async i=>{await i.decode();return i.naturalWidth>900}));
  await act('[data-get-map]');await card.waitFor();await act('#mapDialog [data-added]');await card.waitFor({state:'hidden'});
  assert.equal(await text('[data-get-map]'),'Map nasıl açılır?');
  await act('[data-timer]');await p.waitForTimeout(1100);assert.match(await text('.tr-clock'),/4:5\d/);
  await act('[data-timer]');const paused=await text('.tr-clock');
  await p.waitForTimeout(1050);assert.equal(await text('.tr-clock'),paused);
  await act('[data-finish]');assert.equal(await p.locator('.tr-plan li[data-done]').count(),1);assert.match(await text('.tr-week .ng-top'),/5 dk/);
  await act('[data-topic=adr]');assert.equal(await p.locator('[data-step=focus-adr][data-open]').count(),1);
  // The warm-up routine asks for no count, the topic of the day always does.
  await p.fill('[data-result]','999');await p.locator('[data-result]').press('Tab');assert.equal(await p.inputValue('[data-result]'),await p.locator('[data-result]').getAttribute('max'));
  await act('[data-topic=flash]');await act('[data-open-step=throws]');
  assert.equal(await p.locator('[data-throw]').count(),3);assert(await p.locator('.tr-throws [data-kind=flash]').count()>1);
  await act('[data-learned]');const learned=await p.locator('[data-learned]').first().getAttribute('data-learned');
  assert(await p.evaluate(id=>JSON.parse(localStorage.getItem('clone-practice-v3:q')).throws[id],learned));
  await shot('training');
  await act('[data-throw]');await p.locator('#nadeCards [data-favorite="'+learned+'"]').waitFor();await tab('training');
  await act('.tr .tc-map');await act('#practiceMaps [data-map="mirage"]');assert.match(await text('.tr .tc-map'),/Mirage/);
  await p.fill('#practiceNote','Test');
  await tab('configs');
  const badges=await p.locator('#configTeamsGrid .config-team-logo img').evaluateAll(async imgs=>{
    await Promise.all(imgs.map(i=>{i.loading='eager';return i.decode()}));
    return imgs.map(i=>{
      const card=i.closest('button').getBoundingClientRect(),box=i.parentElement.getBoundingClientRect(),r=i.getBoundingClientRect();
      return [Math.abs(card.x+card.width/2-r.x-r.width/2),Math.abs(box.y+box.height/2-r.y-r.height/2)];
    });
  });
  assert.equal(badges.length,await p.locator('#configTeamsGrid [data-config-team]').count());
  assert(badges.length>0&&badges.flat().every(v=>v<1),'Pro Settings team badges must be centered');
  await p.fill('#configSearch','donk');
  await act('#configTeamsGrid [data-config-player="donk"]');
  await act('[data-bg="nuke"]');await act('[data-zoom="4"]');
  assert.equal(await p.locator('.pc-stage[data-scene="nuke"][data-mag="4"] .pc-sight').count(),1);
  assert.match(await text('.pc-code code'),/^CS[A-Za-z0-9]{44}$/);
  await act('#configBackPlayers');assert.equal(await p.inputValue('#configSearch'),'donk');
  await p.fill('#configSearch','');await act('[data-config-team="BIG"]');
  await act('#configPlayersGrid [data-config-player="JDC"]');
  assert.equal(await p.locator('.pc-stage .pc-sight').count(),1);
  assert.equal(await p.locator('[data-copy-crosshair]').count(),0);
  await act('#configBackPlayers');assert.equal(await text('#configSelectedTeam'),'BIG');
  await act('#configBackTeams');
  // The browser's back button takes the same steps, and never leaves the page.
  await act('[data-config-team="Spirit"]');await act('#configPlayersGrid [data-config-player="donk"]');
  assert.equal(await p.evaluate(()=>location.hash),'#/configs/player/donk');
  await p.goBack();await p.locator('#configPlayersView').waitFor();assert.equal(await text('#configSelectedTeam'),'Spirit');
  await p.goForward();await p.locator('.pc-code code').waitFor();
  await p.goBack();await p.goBack();await p.locator('#configTeamsView').waitFor();assert.equal(await p.evaluate(()=>location.hash),'#/configs');
  await p.evaluate(()=>{const team=proTeams.find(t=>t.players.some(v=>v.toLowerCase()==='donk'));renderConfigPlayer('donk',team.name)});
  const values=await p.locator('.config-metric b').allTextContents();
  for(const v of ['800','1.25','1000'])assert(values.includes(v),JSON.stringify(values.slice(0,5)));
  // Tactics are real rounds: the players move, a grenade jumps to its throw, a player shows a whole path.
  await tab('tactics');await p.locator('.tc-player').first().waitFor({state:'attached'});
  assert.equal(await p.locator('.tc-player').count(),10);
  assert(await p.locator('.tc-list [data-tactic]').count()>=5);
  const clock=()=>text('.tc-clock'),spot=()=>p.locator('.tc-player[data-player="0"]').getAttribute('transform');
  await p.locator('.tc-title h2').evaluate(n=>{n.dataset.old=''});await act('.tc-list [data-tactic]:nth-of-type(2)');await p.locator('.tc-title h2:not([data-old])').waitFor();
  const from=await spot();
  if(mode==='reduce'){
    // Nothing moves by itself; each press goes to the next landing.
    await p.locator('[data-toggle]',{hasText:'Sonraki adım'}).waitFor();
    await p.waitForTimeout(300);assert.equal(await spot(),from);
    await act('[data-toggle]');assert.notEqual(await spot(),from);
  }else{
    await p.locator('[data-toggle]',{hasText:'Duraklat'}).waitFor();
    await p.waitForTimeout(700);assert.notEqual(await spot(),from);
    await act('[data-toggle]');const held=await spot();await p.waitForTimeout(200);assert.equal(await spot(),held);
  }
  await act('.tc-players [data-focus="0"]');
  assert.equal(await p.locator('.tc-trail[data-whole]').count(),1);assert.equal(await p.locator('.tc-player[data-dim]').count(),9);
  await act('.tc-players [data-focus="0"]');assert.equal(await p.locator('.tc-player[data-dim]').count(),0);
  const thrown=await text('.tc-nades li:last-child time');
  await act('.tc-nades li:last-child [data-nade]');if(mode!=='reduce')await act('[data-toggle]');
  const secs=v=>{const [m,s]=v.replace('C4 ','').split(':').map(Number);return m*60+s};
  assert(Math.abs(secs(await clock())-secs(thrown))<=(mode==='reduce'?8:3),await clock()+' '+thrown);
  await act('#tacticsTab .tc-map');await act('#tacticMaps [data-map="nuke"]');
  assert.match(await text('.tc-empty'),/henüz taktik yok/);
  await act('#tacticsTab .tc-map');await act('#tacticMaps [data-map="mirage"]');await p.locator('.tc-player').first().waitFor({state:'attached'});
  await act('.tc-sides [data-side-pick=CT]');assert.deepEqual([...new Set(await p.locator('.tc-list .ng-side').allTextContents())],['CT']);
  await act('.tc-sides [data-side-pick=CT]');
  await p.locator('.tc-learn').first().waitFor();const linked=await p.locator('.tc-learn').first().getAttribute('data-lineup');
  await act('.tc-learn');await p.locator('#nadeCards [data-favorite="'+linked+'"]').waitFor();
  await tab('tactics');
  await shot('tactics');
  await tab('lineups');
  await p.evaluate(async()=>{await LineupCatalog.ready;window.dispatchEvent(new CustomEvent('clone:nades:open',{detail:{map:'mirage',id:'annotations-53157d39-88f0-4c3e-ab3a-36d6e4225594'}}))});
  assert.match(await text('#nadeCards'),/Kulenin/);
  // Phones hide the filters while a throw is open.
  const leave=async()=>{if(touch){await act('#lineupsTab [data-all]:visible');await p.locator('.ng[data-view=all]').waitFor()}};
  await leave();await act('#typeFilters [data-type=he]');
  assert.equal(await p.locator('#nadeCards .atlas-source-note a').count(),5);
  await act('#typeFilters [data-type=he]');
  await act('#mapPicker');assert.equal(await p.locator('.ng-maps button:visible').count(),10);await p.keyboard.press('Escape');assert.equal(await p.locator('.ng-maps button:visible').count(),0);
  await act('#moreFilters');await p.fill('#nadeSearch','kule');
  assert.match(await text('#nadeList'),/Market Door Smoke/);
  await p.fill('#nadeSearch','');
  // Landing pins may touch, but every centre stays clickable and close to the real spot. Then a shared pin opens numbered start points that match the list.
  const boxes=await p.locator('#radarSurface [data-group]').evaluateAll(n=>n.map(e=>e.getBoundingClientRect()).map(r=>[r.left+r.width/2,r.top+r.height/2]));
  assert(boxes.length>5);
  boxes.forEach((a,i)=>boxes.slice(i+1).forEach(b=>assert(Math.max(Math.abs(a[0]-b[0]),Math.abs(a[1]-b[1]))>=18,'pins cover each other')));
  const drift=await p.locator('#radarSurface .ng-lead').evaluateAll(n=>n.map(l=>Math.hypot(l.x1.baseVal.value-l.x2.baseVal.value,l.y1.baseVal.value-l.y2.baseVal.value)));
  assert(drift.every(d=>d<30),'a pin left its landing spot');
  await act('#radarSurface .ng-pin:has(b)');
  const starts=await p.locator('#radarSurface [data-pick]').count();
  assert(starts>1);assert.equal(await p.locator('#nadeList [data-active]').count(),starts);
  // The browser's back button leaves one step at a time: throw, landing spot, whole map.
  await act('#nadeList [data-active]');await p.locator('.ng[data-view=one]').waitFor();
  assert.equal(await p.locator('#radarSurface .ng-goal').count(),1);assert.equal(await p.locator('#radarSurface .ng-from').count(),1);
  await p.goBack();await p.locator('.ng[data-view=group]').waitFor();
  await p.goBack();await p.locator('.ng[data-view=all]').waitFor();
  await act('#radarSurface .ng-pin:has(b)');await act('#nadeList [data-active]');
  await act('#lineupsTab [data-all]:visible');await p.locator('.ng[data-view=all]').waitFor();assert(await p.locator('#radarSurface [data-group]').count()>5);
  assert.match(await p.evaluate(()=>location.hash),/^#\/lineups(\/mirage)?$/);
  // Pointing at the map name must not shrink the scene behind it.
  await p.locator('#mapPicker').hover();
  assert(await p.locator('#mapPicker img').evaluate(e=>Math.abs(e.offsetWidth-document.documentElement.clientWidth)<2));
  // The map zooms by itself and the pins keep their size.
  const pinSize=()=>p.locator('.ng-pin').first().evaluate(e=>Math.round(e.getBoundingClientRect().width));await p.waitForTimeout(450);const small=await pinSize();
  await act('[data-zoom="1"]');await p.waitForTimeout(450);assert.equal(await pinSize(),small);
  assert(await p.locator('#radarSurface').evaluate(e=>e.getBoundingClientRect().width>e.parentElement.clientWidth*1.5));
  await act('[data-zoom="-1"]');await p.waitForTimeout(450);
  // One menu narrows the map to a tournament team, and the guide names the teams.
  const everyone=await p.locator('#nadeCards .ng-top>span').innerText();
  await p.selectOption('#proTeam','FURIA');
  assert(+await p.locator('#nadeCards .ng-top>span').last().innerText()<+everyone);
  await act('#nadeList [data-active]');assert.match(await text('.ng-teams'),/FURIA/);
  await act('#lineupsTab [data-all]:visible');await p.locator('.ng[data-view=all]').waitFor();await p.selectOption('#proTeam','');
  assert.equal(await p.locator('#nadeCards .ng-top>span').innerText(),everyone);
  // Throws with a clip come first in the list, so open one that still shows photos.
  await p.evaluate(()=>{const r=LineupCatalog.read().maps.mirage.lineups.find(i=>!i.clip&&i.aimImage&&i.landingImage);
    window.dispatchEvent(new CustomEvent('clone:nades:open',{detail:{map:'mirage',id:r.id}}))});
  assert.equal(await p.locator('#nadeCards .ng-instructions button').count(),3);
  await act('#nadeCards .ng-instructions [data-step="1"]');
  await act('#nadeCards [data-photo]');
  assert.match(await p.locator('#nadeLightbox img').getAttribute('src'),/aimingPosition/);
  await p.keyboard.press('ArrowRight');
  assert.match(await p.locator('#nadeLightbox img').getAttribute('src'),/landingPosition/);
  await act('#nadeLightbox [data-enlarge]');
  assert(await p.locator('.ng-photo-frame').evaluate(f=>f.scrollWidth>f.clientWidth));
  await act('#closeNadeImage');
  await act('#nadeCards [data-favorite]');
  await leave();await act('#savedFilter');
  assert.equal(await p.locator('#nadeList [data-active]').count(),1);
  await p.evaluate(()=>{const r=LineupCatalog.read().maps.vertigo.lineups.find(i=>i.startFloor!==i.targetFloor);
    window.dispatchEvent(new CustomEvent('clone:nades:open',{detail:{map:r.map,id:r.id}}))});
  await act('.ng-instructions [data-step="2"]');
  assert.equal(await p.locator('#radarSurface [data-spot=target]').count(),1);
  assert.equal(await p.locator('#radarSurface [data-spot=start]').count(),0);
  await act('.ng-instructions [data-step="1"]');
  assert.match(await text('.ng-sketch'),/Pitch.*Yaw/);
  await shot('lineups');
  // Nearest first, at most three per place, no full servers, empty ones last.
  await tab('servers');await p.locator('.server-row').first().waitFor();
  const order=()=>p.locator('.server-row').evaluateAll(n=>n.map(x=>+x.dataset.address.split(/[.:]/)[3]));
  await p.selectOption('#svHere','Istanbul');assert.deepEqual(await order(),[6,3,8,9,1,5]);
  assert.match(await text('.server-row'),/İstanbul[\s\S]*Nuke · MultiCFG[\s\S]*3 \/ 20[\s\S]*~5 ms/);
  await p.selectOption('#svHere','New York');assert.equal((await order())[0],1);
  await p.selectOption('#svHere','Istanbul');
  // One real ping corrects the whole place.
  await act('[data-address^="1.1.1.3:"] [data-edit]');await p.fill('.sv-ping input','190');await act('.sv-ping button');
  assert.deepEqual(await order(),[6,1,3,8,9,5]);assert.equal(await p.locator('.sv-ping[data-real]').count(),3);
  await p.selectOption('#svPlace','Frankfurt');assert.deepEqual(await order(),[3,8,9,2]);
  await act('.server-row [data-save]');await act('#serverSaved');assert.deepEqual(await order(),[3]);
  await act('[data-mode=retake]');await p.selectOption('#svPlace','');assert.deepEqual(await order(),[7]);assert.match(await text('.server-row'),/Almanya/);
  await act('#serversTab .tc-map');await act('#serverMaps [data-map=nuke]');assert.equal(await p.locator('.server-row').count(),0);
  await act('[data-mode=dm]');assert.deepEqual(await order(),[6]);
  await act('#serversTab .tc-map');await act('#serverMaps [data-map=""]');await shot('servers');
  await act('.sv-sources summary');assert.match(await text('#serverProviders'),/403/);
  await act('#serverProviders [data-retry]');await p.waitForTimeout(150);assert.equal(retries,1);
  offline=true;await act('#serverRefresh');await p.waitForTimeout(150);
  assert.match(await text('#serverStatus'),/güncellenemedi/);
  await tab('esports');await p.locator('.es-list .es-row').first().waitFor();
  await shot('esports');
  await tab('training');assert.equal(await p.inputValue('#practiceNote'),'Test');
  await tab('faceit');
  await p.route('**/match-stats?*',r=>r.fulfill({status:503,json:{detail:'down'}}));
  await p.evaluate(()=>loadProfile('Test'));
  assert.equal(await text('#analysisState'),'Eksik veri');
  assert.equal(await p.locator('.dashboard .notice').filter({hasText:'Maç ölçümleri alınamadı'}).count(),1);
  assert.equal(await p.locator('.season-summary b').first().innerText(),'30');
  await p.route('**/matches?*',r=>r.fulfill({status:503,json:{detail:'down'}}));
  await p.evaluate(()=>loadProfile('Test'));
  assert.equal(await p.locator('.season-summary b').first().innerText(),'—');
  await p.route('**/api/player?*',r=>r.fulfill({status:503,json:{detail:'Profil alınamadı'}}));
  await p.evaluate(()=>loadProfile('Test'));
  assert.equal(await p.locator('#results .loading-card').count(),0);
  if(touch)for(const width of [390,340]){
    await p.setViewportSize({width,height:800});
    for(const name of ['faceit','steam','lineups','servers','configs','training','tactics','esports','settings']){
      await tab(name);await p.waitForTimeout(150);
      assert.deepEqual(await p.evaluate(phone),{wide:0,broken:[]},name+' '+width);
      if(name==='lineups')for(const map of ['overpass','ancient']){
        await act('#mapPicker');await act('#lineupsTab [data-map="'+map+'"]');await p.waitForTimeout(150);
        assert.deepEqual(await p.evaluate(phone),{wide:0,broken:[]},map+' '+width);
      }
    }
  }
  await p.evaluate(()=>setAccountState({authenticated:false}));
  await p.close();
  console.log('PASS',mode,'stats, chart, training, config, roles, HE links, server filters/retry/error, privacy');
}
// Each mode has a browser of its own: pages of one browser share the front window, and the others slow down.
const launch=async mode=>{const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_PATH});try{await run(browser,mode)}finally{await browser.close()}};
Promise.all(['desktop','touch','reduce'].map(launch)).then(()=>assert.deepEqual(errors,[])).catch(e=>{console.error(e);process.exitCode=1});
