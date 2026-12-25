// Run with Playwright installed, optionally setting BROWSER_PATH to a Chromium executable.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require('playwright');
const esports = require('./esports-fixture.cjs');
const root = path.resolve(__dirname, '../static');
const endpoint = 'http://localhost:8776';
const errors = [];
async function open(browser, mode) {
  const mobile = mode !== 'desktop';
  const page = await browser.newPage({
    viewport: mobile ? {width:mode==='small'?320:390,height:844} : {width:1400,height:880},
    reducedMotion: mode === 'reduce' ? 'reduce' : 'no-preference',
    isMobile: mobile, hasTouch: mobile, locale:'tr-TR',serviceWorkers: 'block'
  });
  page.setDefaultTimeout(5000);
  page.on('pageerror', error => {errors.push(error.message); console.error(error.message)});
  // Serve the real static files, with all provider/network calls isolated.
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== endpoint) return route.abort();
    if (url.pathname.startsWith('/api/esports/')) return route.fulfill({json:esports(url.pathname.slice(13))});
    if (url.pathname.startsWith('/api/')) return route.fulfill({json:{authenticated:false,items:[]}});
    const name = url.pathname === '/' ? 'index.html' : url.pathname.replace(/^\/static\//,'');
    if (mode==='fallback' && name.includes('vendor/')) return route.abort();
    const file = path.resolve(root,name);
    if (!file.startsWith(root+path.sep) || !fs.existsSync(file)) return route.fulfill({status:404});
    return route.fulfill({path:file});
  });
  await page.goto(endpoint);
  await page.waitForTimeout(750);
  assert(await page.locator('#cl-hero-title').isVisible());
  assert.equal(await page.locator('.vf').count(),8);
  assert.equal(await page.locator('.vf-steps button').count(),32);
  assert.equal(await page.locator('html.lenis').count(),Number(mode==='desktop'));
  assert.equal(await page.locator('.pin-spacer').count(),0);
  return page;
}


const rows=Array.from({length:30},(_,i)=>({match_id:'game'+i,map:'de_mirage',won:i<12,finished_at:i===0?null:1700000000-i*1000}));

const codes=['en','ru','de','es','fr','pt','zh','hi','ar','tr'];
// What a new visitor sees before choosing a language.
async function firstVisit(browser){
 for(const [locale,timezoneId,lang] of [['de-DE','Europe/Berlin','de'],['en-US','Europe/Istanbul','tr'],['tr-TR','Europe/Berlin','tr'],['ja-JP','Asia/Tokyo','en']]){
  const context=await browser.newContext({locale,timezoneId,serviceWorkers:'block'}),p=await context.newPage();
  await p.route('**/*',route=>{const name=new URL(route.request().url()).pathname;const file=path.resolve(root,name==='/'?'index.html':name.replace(/^\/static\//,''));return name.startsWith('/api/')?route.fulfill({json:{authenticated:false,items:[]}}):file.startsWith(root+path.sep)&&fs.existsSync(file)?route.fulfill({path:file}):route.fulfill({status:404})});
  await p.goto(endpoint);await p.waitForSelector('.language-picker select');
  assert.equal(await p.evaluate(()=>document.documentElement.lang),lang,locale+' in '+timezoneId);
  await context.close();
 }
}
async function check(browser,mode){
 const p=await open(browser,mode);
 const select=p.locator('.language-picker select');
 const change=async lang=>{await select.selectOption(lang,{force:true});await p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>resolve())))};
 const inspect=async(lang,area)=>{
  const info=await p.evaluate(()=>{
   const bad=[...document.querySelectorAll('.site-header,.auth-actions button,.cl-hero-copy,.cl-cta,.cl-preview-tabs button,.cl-preview-panels,.vf,.vf-head h3,.vf-jump a,.vf-steps button,.vt-prices article,.language-picker,.app-tab,.dashboard,.auth-dialog,.auth-dialog button')].filter(x=>x.offsetWidth>0 && x.scrollWidth>x.clientWidth+4).map(x=>x.className+' '+(x.scrollWidth-x.clientWidth));
   return {lang:document.documentElement.lang,dir:document.documentElement.dir,width:document.documentElement.scrollWidth-innerWidth,bad};
  });
  assert.equal(info.lang,lang);assert.equal(info.dir,lang==='ar'?'rtl':'ltr');
  assert(info.width<=1,mode+' '+lang+' '+area+' horizontal overflow '+info.width);
  assert.deepEqual(info.bad,[],mode+' '+lang+' '+area+' clipped '+info.bad);
 };
 assert.equal(await select.locator('option').count(),10);
 const trTitle=await p.locator('#cl-hero-title').textContent();
 const before=await p.locator('#svHere').inputValue();
 for(const lang of codes){
  await change(lang);
  await inspect(lang,'landing');
  const title=await p.locator('#cl-hero-title').textContent();
  assert.equal(title===trTitle,lang==='tr');
  assert.equal((await p.locator('#authActions [data-auth-open=login]').textContent())==='Giriş Yap',lang==='tr');
  assert.equal((await p.locator('html').getAttribute('lang')),lang);
  assert.equal(await p.evaluate(()=>localStorage.getItem('clone-language')),lang);
  assert(await select.isVisible());
  if(mode!=='desktop')assert.equal(await p.locator('.language-picker').getAttribute('data-code'),lang.toUpperCase());
  if(process.env.CL_CHECKS)await p.waitForTimeout(300);
  if(process.env.CL_CHECKS && ['de','ar','hi','zh','ru'].includes(lang))await p.screenshot({path:path.join(process.env.CL_CHECKS,'locale-'+lang+'-'+mode+'.png')});
  if(lang==='en'){
    const untranslated=await p.evaluate(()=>{const w=document.createTreeWalker(document.body,4),o=new Set();for(let n;n=w.nextNode();)if(!n.parentElement.closest('script,style,code,.language-picker,#settingsLanguage,#authLanguage')&&/[şçğüöİı]/i.test(n.data.replace(/i/ig,'')))o.add(n.data.trim());return [...o]});
    assert.deepEqual(untranslated,[]);
  }
  await p.locator('#authActions [data-auth-open=login]').click();
  assert(await p.locator('#authModal').isVisible());
  await inspect(lang,'auth');
  await p.locator('.auth-close').click();
  await p.waitForSelector('#authModal',{state:'hidden'});
 }
 const count=await p.evaluate(()=>Object.values(window.CloneLocaleText).filter(arr=>arr.length!==9||arr.some(s=>!s.trim())).length);
 assert.equal(count,0);
 await change('fr');await p.reload();await p.waitForSelector('.language-picker select');
 assert.equal(await select.inputValue(),'fr');
 await p.route('**/api/player**',route=>{
  const url=new URL(route.request().url());
  const json=url.pathname==='/api/player'?{nickname:'Harita',elo:1845,player_id:'p'}:url.pathname.endsWith('/matches')?{items:rows}:{items:rows.map(r=>({match_id:r.match_id,stats:{ADR:'75','K/D Ratio':'1.25','Headshots %':'40'}}))};
  return route.fulfill({json});
 });
 await p.evaluate(async()=>{setAccountState({authenticated:true,account_id:'q',username:'Harita'});selectMainTab('faceit');await loadProfile('Harita')});
 // The reminder about our Workshop map fits the screen in every language.
 const card=p.locator('#mapDialog');await card.waitFor();
 for(const lang of codes){
  await change(lang);await inspect(lang,'map reminder');
  assert.deepEqual(await card.evaluate(d=>[d.scrollWidth>d.clientWidth,[...d.querySelectorAll('a,button')].filter(b=>b.offsetParent&&b.scrollWidth>b.clientWidth+1).length]),[false,0],lang+' map reminder');
 }
 await card.locator('[data-added]').click();await card.waitFor({state:'hidden'});
 for(const lang of codes){
  await change(lang);await inspect(lang,'account');
  assert.equal(await p.locator('#profileMenuAccount').textContent(),'Harita');
  assert.equal(await p.locator('.profile .name').first().textContent(),'Harita');
  assert.equal(await p.locator('.season-title').first().textContent()==='Maç özeti',lang==='tr');
  assert.equal(await p.locator('.season-summary b').first().textContent(),'30');
  assert.equal(await p.locator('#svHere').inputValue(),before);
  if(lang==='en'){
    assert.match(await p.locator('#faceitPerformanceLab output').innerText(),/No date.*Win/);
    assert.match(await p.locator('.season-summary').innerText(),/40.0%/);
  }
 }
 for(const section of ['training','lineups','tactics','servers','esports','settings','steam','configs']){
   await p.evaluate(tab=>selectMainTab(tab),section);
   await p.waitForTimeout(80);
   if(section==='training')await p.locator('#practiceNote').fill('Harita');
   for(const lang of codes){
     await change(lang);
     await inspect(lang,section);
     if(section==='training')assert.equal(await p.inputValue('#practiceNote'),'Harita');
     if(section==='configs'&&lang==='en')assert.doesNotMatch(await p.locator('#configStatus').innerText(),/sıralaması|oyuncu|portre/);
   }
 }
 await p.close(); console.log('PASS',mode,codes.join(','));
}
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_PATH});
 try {await Promise.all([firstVisit(browser),...['desktop','touch','small'].map(mode=>check(browser,mode))]);assert.deepEqual(errors,[])}
 finally {await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
