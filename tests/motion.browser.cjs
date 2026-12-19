// Run with Playwright installed, optionally setting BROWSER_PATH to a Chromium executable.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require('playwright');
const root = path.resolve(__dirname, '../static');
const endpoint = 'http://localhost:8776';
const errors = [];
async function open(browser, mode) {
  const mobile = mode === 'touch';
  const page = await browser.newPage({
    viewport: mobile ? {width:390,height:844} : {width:1400,height:880},
    reducedMotion: mode === 'reduce' ? 'reduce' : 'no-preference',
    isMobile: mobile, hasTouch: mobile, serviceWorkers: 'block'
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
  await page.waitForTimeout(750);
  assert(await page.locator('#cl-hero-title').isVisible());
  assert.equal(await page.locator('.cl-feature-card').count(),9);
  assert.equal(await page.locator('html.lenis').count(),Number(mode==='desktop'));
  assert.equal(await page.locator('.pin-spacer').count(),Number(['desktop','touch'].includes(mode)));
  return page;
}

(async()=>{
  const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_PATH});
  try {
    const p=await open(browser,'desktop');
    const hasLenis=()=>p.locator('html.lenis').count();
    assert.equal(await p.locator('.steam-login-btn').getAttribute('href'),'/api/auth/steam');
    assert.equal(await p.locator('#cl-hero-title').evaluate(el=>getComputedStyle(el).opacity),'1');
    await p.locator('#preview-tab-faceit').press('ArrowRight');
    assert(await p.locator('#preview-lineup').isVisible());
    for(const action of ['login','register']){
      await p.click('#authActions [data-auth-open="'+action+'"]');
      assert(await p.locator('#'+action+'Panel').isVisible());
      assert.equal(await hasLenis(),0);
      await p.keyboard.press('Escape');
      await p.locator('#authModal').waitFor({state:'hidden'});
      assert.equal(await hasLenis(),1);
    }
    await p.mouse.move(800,540);
    await p.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));
    await p.waitForTimeout(200);
    await p.mouse.wheel(0,460);
    await p.waitForTimeout(680);
    assert(Math.abs(await p.evaluate(()=>scrollY)-460)<6);
    await p.keyboard.press('PageDown');
    await p.waitForTimeout(520);
    assert(await p.evaluate(()=>scrollY)>500);
    await p.evaluate(()=>document.getElementById('feature-config').scrollIntoView({behavior:'instant'}));
    await p.waitForTimeout(600);
    assert.equal(await p.locator('#feature-config').evaluate(e=>getComputedStyle(e).opacity),'1');
    await p.evaluate(()=>{
      const el=document.createElement('div');
      el.id='nested-scroll';
      el.style.cssText='position:fixed;z-index:99999;top:100px;left:20px;height:120px;overflow:auto;width:200px';
      el.innerHTML='<div style="height:600px"></div>';
      document.body.append(el);
    });
    const before=await p.evaluate(()=>scrollY);
    await p.mouse.move(60,160);
    await p.mouse.wheel(0,90);
    await p.waitForTimeout(350);
    assert(await p.locator('#nested-scroll').evaluate(el=>el.scrollTop)>0);
    assert.equal(await p.evaluate(()=>scrollY),before);
    await p.evaluate(()=>{
      document.querySelector('#nested-scroll').remove();
      const pin=ScrollTrigger.getAll().find(s=>s.pin);
      window.scrollTo({top:pin.end-4,behavior:'instant'});
    });
    await p.waitForTimeout(1540);
    assert(await p.locator('#lineupGuidePanel .button-cta').isVisible());
    assert.equal(await p.locator('.guide-ready').count(),1);
    console.log('PASS guest tabs, dialogs, wheel, keyboard, nested scrolling, card reveal and smoke guide');
    await p.emulateMedia({reducedMotion:'reduce'});
    await p.locator('html.lenis').waitFor({state:'detached'});
    assert.equal(await hasLenis(),0);
    assert.equal(await p.locator('.pin-spacer').count(),0);
    await p.emulateMedia({reducedMotion:'no-preference'});
    await p.waitForTimeout(220);
    assert.equal(await p.locator('.pin-spacer').count(),1);
    await p.evaluate(()=>setAccountState({authenticated:true,account_id:'local-test',username:'Test'}));
    assert.equal(await hasLenis(),0);
    assert.equal(await p.evaluate(()=>ScrollTrigger.getAll().length),0);
    assert(await p.locator('#savedFaceitNickname').isVisible());
    await p.evaluate(()=>selectMainTab('faceit'));
    assert(await p.locator('#faceitEmpty').isVisible());
    const stats=await p.evaluate(()=>{
      showProfile({nickname:'Test',elo:1845});
      document.getElementById('results').insertAdjacentHTML('beforeend',buildDashboard({},[],{
        items:[{stats:{'K/D Ratio':'1.20',ADR:'84.7'}}]
      }));
      return [...document.querySelectorAll('[data-metric-value]')].map(e=>e.textContent);
    });
    assert.deepEqual(stats,['1845','—','1.20','84.7','—','—']);
    const numbers=await p.evaluate(async()=>{
      const root=document.getElementById('results');
      root.innerHTML='<strong data-metric-value="elo">1.845</strong><strong data-metric-value="K/D">1,20</strong><strong data-metric-value="ADR">84.7</strong><strong data-metric-value="K/D">—</strong>';
      await new Promise(r=>setTimeout(r,130));
      const elements=[...root.children];
      const frames=elements.map(e=>e.dataset.countFrame||'');
      elements[1].textContent='1,27';
      return frames;
    });
    assert.match(numbers[0],/^\d+([.]\d{3})?$/);
    assert.match(numbers[1],/^\d+,\d{2}$/);
    assert.match(numbers[2],/^\d+\.\d$/);
    assert.equal(numbers[3],'');
    await p.waitForTimeout(700);
    assert.deepEqual(await p.locator('#results strong').allTextContents(),['1.845','1,27','84.7','—']);
    assert.equal(await p.locator('[data-count-frame]').count(),0);
    await p.evaluate(()=>selectMainTab('tactics'));
    const board=p.locator('#tacticalBoard');
    await board.locator('[data-entity]').selectOption('P1');
    const svg=board.locator('svg');
    await svg.click({position:{x:50,y:50}});
    await svg.click({position:{x:165,y:120}});
    const play=board.locator('[data-play]');
    await play.click();
    await p.waitForTimeout(420);
    await play.click();
    const progress=()=>board.locator('[data-time]').evaluate(e=>Number(e.value));
    const paused=await progress();
    assert(paused>0&&paused<100);
    await p.waitForTimeout(150);
    assert.equal(paused,await progress());
    await board.locator('[data-rewind]').click();
    assert.equal(await progress(),0);
    await p.emulateMedia({reducedMotion:'reduce'});
    await board.getByText('Sonraki adım').waitFor();
    await play.click();
    assert.equal(await progress(),100);
    await p.emulateMedia({reducedMotion:'no-preference'});
    await board.getByText('Oynat').waitFor();
    await play.click();
    await p.evaluate(()=>selectMainTab('faceit'));
    assert.equal(await play.textContent(),'Oynat');
    await p.evaluate(()=>setAccountState({authenticated:false}));
    assert.equal(await hasLenis(),1);
    assert.equal(await p.locator('.pin-spacer').count(),1);
    await p.setViewportSize({width:850,height:800});
    await p.locator('html.lenis').waitFor({state:'detached'});
    await p.setViewportSize({width:1400,height:880});
    await p.locator('html.lenis').waitFor();
    assert.equal(await p.locator('.pin-spacer').count(),1);
    console.log('PASS portal cleanup, FACEIT form, number formatting and replacement, playback/pause/step, return to landing');
    for(const mode of ['touch','reduce','fallback']){
      const q=await open(browser,mode);
      if(mode!=='touch')assert.equal(await q.locator('.guide-panel-foot').evaluate(e=>getComputedStyle(e).opacity),'1');
      if(mode==='touch'){
        await q.locator('#authActions [data-auth-open=login]').tap();
        assert(await q.locator('#loginPanel').isVisible());
      }
      console.log('PASS '+mode);
      await q.close();
    }
    assert.deepEqual(errors,[]);
  }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
