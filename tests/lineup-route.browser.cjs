// Slow network: a throw opened while the lists still load must stay open, and a reload must bring it back.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{chromium}=require('playwright');
const root=path.resolve(__dirname,'../static'),origin='http://localhost:8791';
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_PATH});
 try{
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,locale:'tr-TR',serviceWorkers:'block'});
  const p=await context.newPage();let release;const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  await p.route('**/*',async r=>{
   const u=new URL(r.request().url());
   if(u.origin!==origin)return r.abort();
   if(u.pathname==='/api/account')return r.fulfill({json:{authenticated:true,account_id:'t',username:'Test'}});
   if(u.pathname==='/api/lineups/overrides'){await new Promise(ok=>release=ok);return r.fulfill({json:{items:[]}}).catch(()=>{})}
   if(u.pathname.startsWith('/api/'))return r.fulfill({status:503,json:{detail:'off'}});
   const f=path.join(root,u.pathname==='/'?'index.html':u.pathname.replace(/^\/static\//,''));
   return fs.existsSync(f)&&fs.statSync(f).isFile()?r.fulfill({path:f}):r.fulfill({status:404});
  });
  const view=()=>p.locator('#lineupsTab .ng').getAttribute('data-view');
  await p.addInitScript(()=>{if(!sessionStorage.seen){sessionStorage.seen=1;localStorage.setItem('vantap-map:t','added')}});
  await p.goto(origin);
  await p.locator('#lineupsTab .ng-pin:has(b)').first().tap();
  await p.locator('#lineupsTab .ng[data-view=group]').waitFor();
  release();await p.waitForTimeout(400);
  assert.equal(await view(),'group','the list finished loading and closed the open landing');
  await p.waitForFunction(()=>{const y=document.querySelector('#lineupsTab [data-pick]')?.getBoundingClientRect().top,same=y===window.lastPickTop;window.lastPickTop=y;return y!==undefined&&same},null,{polling:120});
  await p.locator('[data-pick]').first().tap({force:true});
  await p.locator('#lineupsTab .ng[data-view=one]').waitFor();
  const at=await p.evaluate(()=>location.hash);
  // Coming back by a link, the reminder about our map opens over the lineup and leaves it where it was.
  await p.evaluate(()=>localStorage.removeItem('vantap-map:t'));
  release=null;await p.reload();await p.locator('#lineupsTab .ng').waitFor();
  while(!release)await p.waitForTimeout(20);
  await p.locator('#mapDialog').waitFor();release();
  await p.locator('#mapDialog .md-later').tap();await p.locator('#mapDialog').waitFor({state:'hidden'});
  await p.locator('#lineupsTab .ng[data-view=one]').waitFor();
  assert.equal(await p.evaluate(()=>location.hash),at);
  await p.locator('[data-all]:visible').first().tap();
  await p.locator('#lineupsTab .ng[data-view=all]').waitFor();
  assert.deepEqual(errors,[]);
  console.log('PASS slow lists keep the open throw, reload restores it, one tap leads back to all lineups');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exit(1)});
