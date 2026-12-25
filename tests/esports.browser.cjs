// The esports page with made-up data: bracket, hidden scores, favourites, event and match pages, calendar, ten languages.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright'),fixture=require('./esports-fixture.cjs');
const root=path.resolve(__dirname,'../static'),endpoint='http://localhost:8779',errors=[];

async function open(browser,phone){
 const p=await browser.newPage({viewport:phone?{width:360,height:780}:{width:1366,height:900},isMobile:phone,hasTouch:phone,serviceWorkers:'block',locale:'tr-TR',reducedMotion:'reduce'});
 p.setDefaultTimeout(6000);p.on('pageerror',e=>errors.push(e.message));p.down=false;p.asked=[];
 await p.route('**/*',route=>{
  const url=new URL(route.request().url());
  if(url.origin!==endpoint)return route.abort();
  if(url.pathname.startsWith('/api/esports/')){const key=url.pathname.slice(13);p.asked.push(key);return p.down?route.fulfill({status:503}):route.fulfill({json:fixture(key)})}
  if(url.pathname.startsWith('/api/'))return route.fulfill({json:{authenticated:false,items:[]}});
  const file=path.resolve(root,url.pathname==='/'?'index.html':url.pathname.replace(/^\/static\//,''));
  return file.startsWith(root+path.sep)&&fs.existsSync(file)?route.fulfill({path:file}):route.fulfill({status:404});
 });
 await p.goto(endpoint);await p.waitForTimeout(500);
 await p.evaluate(()=>{localStorage.setItem('vantap-map:q','added');setAccountState({authenticated:true,account_id:'q',username:'Test'})});
 return p;
}
async function run(browser,phone){
 const p=await open(browser,phone),mode=phone?'phone':'desktop';
 const act=sel=>phone?p.locator(sel).first().tap():p.locator(sel).first().click(),text=sel=>p.locator(sel).first().innerText();
 const settled=()=>p.waitForFunction(()=>!document.querySelector('#esportsTab .es-wait'));
 const fits=async name=>assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),mode+' '+name+' is wider than the screen');
 p.down=true;await p.evaluate(()=>selectMainTab('esports'));await settled();
 assert.equal(await p.locator('#esportsTab [data-retry]').count()>0,true,'a failed answer offers another try');
 p.down=false;await act('[data-retry]');await settled();

 // First screen
 assert.equal(await text('.es-top h2'),'TEST Major');assert.match(await text('.es-champion'),/Şampiyon\s+TEST Alpha/);
 const box=phone?'.es-levels .es-row':'.es-tile';
 assert.equal(await p.locator('.es-top '+box).count(),phone?3:4);
 if(!phone){
  const at=async id=>p.locator(`.es-tile[data-match="${id}"]`).boundingBox();
  const [one,two,last,third]=await Promise.all([11,12,13,14].map(at));
  assert(one.x===two.x&&last.x>one.x+one.width&&third.x===last.x&&third.y>last.y,'the bracket runs towards the final');
  assert(Math.abs((one.y+two.y)/2-last.y)<2,'the final sits between its two matches');
 }
 assert.equal(await p.locator('.es-list .es-row').count(),10);assert.equal(await text('.es-list .es-live'),'2. harita');
 assert.match(await text('.es-list'),/Belli değil/);assert.equal(await p.evaluate(()=>window.hacked),undefined);
 await act('[data-more=matches]');assert(await p.locator('.es-list .es-row').count()>10);
 await fits('home');

 // Hidden scores must not say who won
 await act('[data-hide]');
 assert.doesNotMatch(await text('.es-top'),/Şampiyon|Delta\s+[0-9]|Alpha\s+[0-9]/);
 assert.equal(await p.locator('.es-top [data-match="13"]').count()?/TEST/.test(await text('.es-top [data-match="13"]')):false,false,'the final keeps its teams to itself');
 await p.reload();await p.waitForTimeout(400);await p.evaluate(()=>setAccountState({authenticated:true,account_id:'q',username:'Test'}));await p.evaluate(()=>selectMainTab('esports'));await settled();
 assert.equal(await text('.es-list .es-live'),'Canlı');await act('[data-hide]');

 // Event, stage, match and the way back
 await act('.es-top h2 [data-event]');await settled();assert.equal(new URL(p.url()).hash,'#/esports/event/90');
 assert.equal(await p.locator('.es-stage '+box).count(),4);
 await act('[data-stage="20"]');await settled();assert.equal(await p.locator('.es-table li').count(),4);assert.equal(await p.locator('.es-stage .es-row').count(),2);await fits('stage');
 await act('[data-stage="21"]');await settled();await act('.es-stage [data-match="11"]');await settled();
 assert.equal(new URL(p.url()).hash,'#/esports/match/11');
 assert.equal((await text('.es-result strong')).replace(/\s/g,''),'2:1');assert.equal(await p.locator('.es-maps li').count(),3);
 assert.match(await text('.es-squads'),/TestPlayer A/);assert.match(await text('.es-squads'),/Kadro açıklanmadı/);await fits('match');
 await act('[data-follow="1"]');assert.equal(await p.locator('[data-follow="1"]').getAttribute('aria-pressed'),'true');
 await p.goBack();await settled();assert.equal(new URL(p.url()).hash,'#/esports/event/90');
 await act('[data-back]');await settled();assert.equal(await p.locator('.es-list').count(),1);
 await act('[data-mine]');assert(await p.locator('.es-list .es-row').count()<=2);assert(await p.locator('.es-list .es-fav').count()>0);await act('[data-mine]');
 await act('[data-view=past]');await settled();assert.match(await text('.es-list'),/İptal/);await act('[data-view=next]');await settled();

 // Calendar file: the names come from outside
 await act('[data-more=matches]');await act('.es-list [data-match="17"]');await settled();
 const waiting=p.waitForEvent('download');await act('[data-calendar]');
 const ics=fs.readFileSync(await (await waiting).path(),'utf8');
 assert.match(ics,/DTSTART:20300405T190000Z/);assert(!ics.includes('\nATTENDEE:'));assert.equal(await p.evaluate(()=>window.hacked),undefined);
 assert.equal(await p.locator('.es-watch').getAttribute('href'),'https://www.twitch.tv/test');

 // Every text of every view, in the languages that do not use Latin letters
 const known=/^(TEST.*|TestPlayer.*|Playoffs|Stage 1|Group A|BO\d|PandaScore|Test|bracket|FACEIT)$/i;
 for(const lang of ['ru','zh','hi','ar'])for(const [name,address] of [['home','#/esports'],['event','#/esports/event/90'],['match','#/esports/match/11'],['next','#/esports/match/17'],['empty','#/esports/event/91'],['gone','#/esports/event/5']]){
  await p.evaluate(a=>{location.hash=a},address);await settled();
  await p.locator('.language-picker select').selectOption(lang,{force:true});await p.waitForTimeout(60);
  if(name==='home')await act('[data-view=past]');
  const left=await p.evaluate(()=>{const w=document.createTreeWalker(document.querySelector('#esportsTab .es'),4),o=[];for(let n;n=w.nextNode();)if(!n.parentElement.closest('[data-no-translate],svg')&&/[A-Za-zÇĞİÖŞÜçğıöşü]{3}/.test(n.data))o.push(n.data.trim());return [...new Set(o)]});
  const bad=left.flatMap(t=>t.split(' · ')).filter(t=>/[A-Za-zÇĞİÖŞÜçğıöşü]{3}/.test(t)&&!known.test(t)&&!/^(Upper|Lower) bracket$/.test(t));
  assert.deepEqual(bad,[],`${lang} ${name} still has untranslated text`);await fits(lang+' '+name);
  if(name==='home')await act('[data-view=next]');
 }
 await p.close();console.log('PASS',mode,'esports');
}
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_PATH});
 try{await Promise.all([run(browser,false),run(browser,true)]);assert.deepEqual(errors,[])}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
