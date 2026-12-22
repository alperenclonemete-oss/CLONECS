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
  assert.equal(await page.locator('.cl-feature-card').count(),3);
  assert.equal(await page.locator('#all-tools .cl-tool').count(),9);
  assert.equal(await page.locator('html.lenis').count(),Number(mode==='desktop'));
  assert.equal(await page.locator('.pin-spacer').count(),0);
  return page;
}

(async()=>{
  const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_PATH});
  try {
    const p=await open(browser,'desktop');
    const hasLenis=()=>p.locator('html.lenis').count();
    assert.equal(await p.locator('.steam-login-btn').getAttribute('href'),'/api/auth/steam');
    assert.equal(await p.locator('#cl-hero-title').evaluate(el=>getComputedStyle(el).opacity),'1');
    assert(await p.locator('.atlas-board img').evaluate(async img=>{await img.decode();return img.naturalWidth>1000}));
    const demo=p.locator('#vt-trend');
    await demo.press('Home');
    assert.equal(await p.locator('.cl-preview-trend output').textContent(),'30%');
    await demo.press('ArrowRight');
    assert.equal(await p.locator('.cl-preview-trend output').textContent(),'39%');
    await demo.press('End');
    assert.equal(await p.locator('.cl-preview-trend output').textContent(),'74%');
    assert.equal(await p.locator('.vt-trace .selected').count(),1);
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
    await p.locator('#all-tools > summary').press('Enter');
    assert.equal(await p.locator('#all-tools .cl-tool:visible').count(),9);
    assert(await p.locator('#feature-config ul').isVisible());
    await p.locator('#all-tools > summary').press('Enter');
    await p.evaluate(()=>document.getElementById('features').scrollIntoView({behavior:'instant'}));
    await p.waitForTimeout(600);
    assert.equal(await p.locator('.cl-feature-card').first().evaluate(e=>getComputedStyle(e).opacity),'1');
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
      document.getElementById('lineupFeature').scrollIntoView({block:'center',behavior:'instant'});
    });
    const throwProgress=()=>p.evaluate(()=>Number(gsap.getProperty('#lineupProgress','scaleX')));
    await p.waitForTimeout(250);
    const halfway=await throwProgress();assert(halfway>.05&&halfway<.98,'scroll position '+halfway);
    await p.waitForTimeout(450);assert(Math.abs(halfway-await throwProgress())<.02);
    await p.evaluate(()=>document.getElementById('lineupFeature').scrollIntoView({block:'end',behavior:'instant'}));
    await p.evaluate(()=>scrollBy({top:innerHeight*.22,behavior:'instant'}));
    await p.locator('#playThrow').waitFor();
    await p.locator('#playThrow').click();
    await p.waitForTimeout(650);
    console.log('replay scroll position',await throwProgress(),await p.evaluate(()=>document.getElementById('lineupFeature').getBoundingClientRect().top));
    assert(await throwProgress()<.04,'Replay should await scroll input');
    assert(await p.locator('#skipThrow').isVisible());
    assert(await p.locator('.lineup-grenade img').evaluate(e=>e.naturalWidth>0));
    await p.locator('#skipThrow').press('Enter');
    assert(await p.locator('#lineupGuidePanel a').isVisible());
    assert(await p.locator('#playThrow').evaluate(e=>e===document.activeElement));
    assert.equal(await p.locator('.guide-ready').count(),1);
    console.log('PASS guest tabs, dialogs, wheel, keyboard, nested scrolling, card reveal and smoke guide');
    await p.locator('#guestWelcome [data-auth-open=register]').click();
    assert(await p.locator('#registerPanel').isVisible());
    await p.keyboard.press('Escape');
    await p.locator('#authModal').waitFor({state:'hidden'});
    for(const id of ['faceit','lineup','training']){
      const target=id==='lineup'?'lineups':id;
      await p.locator('[data-explore='+id+']').click();
      assert(await p.locator('#feature-'+target+' ul').isVisible());
      assert(await p.locator('#feature-'+target).evaluate(el=>el===document.activeElement));
    }
    assert.equal(await p.locator('#newRoutine').count(),0);
    await p.locator('#preview-tab-lineup').click();
    await p.locator('#preview-lineup a').click();
    await p.locator('.tour-switch button').nth(1).click();
    assert(await p.locator('.tour-frames img').nth(1).evaluate(async img=>{await img.decode();return img.classList.contains('is-on')}));
    assert.equal(await p.locator('#serverAddress,#serverConnect,.manual-address,.vt-sky img').count(),0);
    assert.equal(await p.locator('#serverMode,#guestRefresh,#guestServers').count(),3);
    assert.equal(await p.locator('#access article').count(),3);
    assert.equal(await p.locator('#access button').count(),1);
    assert.equal(await p.locator('#landingPage').getByText(/Kitchen Window|Kulenin en üst/).count(),0);
    await p.locator('#tour-point').press('Home');
    assert.equal(await p.locator('.tour-foot output').innerText(),'30%');
    await p.locator('#tour-point').press('End');
    assert.equal(await p.locator('.tour-foot output').innerText(),'74%');
    await p.locator('#tour-play').click();
    await p.waitForTimeout(1200);
    await p.locator('#tour-play').click();
    assert.notEqual(await p.locator('#tour-clock').innerText(),'05:00');
    await p.locator('#tour-reset').click();
    assert.equal(await p.locator('#tour-clock').innerText(),'05:00');
    await p.locator('#faq summary').first().press('Enter');
    assert(await p.locator('#faq details p').first().isVisible());
    await p.locator('#access [data-auth-open]').press('Enter');
    assert(await p.locator('#registerPanel').isVisible());
    await p.keyboard.press('Escape');
    await p.locator('#authModal').waitFor({state:'hidden'});
    await p.evaluate(()=>{location.hash='feature-config'});
    await p.locator('#feature-config ul').waitFor({state:'visible'});
    await p.locator('#all-tools > summary').press('Enter');
    await p.evaluate(()=>history.replaceState(null,'','/'));
    console.log('PASS guest CTAs, previews, FAQ, legacy link, lineup photos, sample plot, training timer, pricing and guest server finder');
    await p.emulateMedia({reducedMotion:'reduce'});
    await p.locator('html.lenis').waitFor({state:'detached'});
    assert.equal(await hasLenis(),0);
    assert.equal(await p.locator('.pin-spacer').count(),0);
    await p.emulateMedia({reducedMotion:'no-preference'});
    await p.waitForTimeout(220);
    assert.equal(await p.locator('.pin-spacer').count(),0);
    await p.evaluate(()=>setAccountState({authenticated:true,account_id:'local-test',username:'Test'}));
    assert.equal(await hasLenis(),0);
    assert.equal(await p.evaluate(()=>ScrollTrigger.getAll().length),0);
    assert(await p.locator('#savedFaceitNickname').isVisible());
    await p.evaluate(()=>selectMainTab('faceit'));
    assert(await p.locator('#faceitEmpty').isVisible());
    const stats=await p.evaluate(()=>{
      showProfile({nickname:'Test',elo:1845});
      const items=[{stats:{'K/D Ratio':'1.20',ADR:'84.7'}}];
      document.getElementById('results').insertAdjacentHTML('beforeend',buildDashboard({},[],{items}));
      window.dispatchEvent(new CustomEvent('clone:faceit-analysis',{detail:{items,history:[]}}));
      return [...document.querySelectorAll('[data-metric-value]')].map(e=>[e.dataset.metricValue,e.textContent]);
    });
    assert.deepEqual(Object.fromEntries(stats),{elo:'1845','K/D':'1.20',ADR:'84.70','HS %':'—','K/R':'—','K/D/A':'— / — / —'});
    const numbers=await p.evaluate(async()=>{
      const root=document.getElementById('results');
      root.innerHTML='<strong data-metric-value="elo">1.845</strong><strong data-metric-value="K/D">1,20</strong><strong data-metric-value="ADR">84.7</strong><strong data-metric-value="K/D">—</strong>';
      await new Promise(r=>setTimeout(r,130));
      const elements=[...root.children];
      const frames=elements.map(e=>e.dataset.countFrame||'');
      elements[1].textContent='1,27';
      return frames;
    });
    assert.deepEqual(numbers, ['', '', '', '']);
    await p.waitForTimeout(700);
    assert.deepEqual(await p.locator('#results strong').allTextContents(),['1.845','1,27','84.7','—']);
    assert.equal(await p.locator('[data-count-frame]').count(),0);
    await p.evaluate(()=>selectMainTab('tactics'));
    await p.locator('.tc-draw > summary').click();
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
    assert.equal(await p.locator('.pin-spacer').count(),0);
    await p.setViewportSize({width:850,height:800});
    await p.locator('html.lenis').waitFor({state:'detached'});
    await p.setViewportSize({width:1400,height:880});
    await p.locator('html.lenis').waitFor();
    assert.equal(await p.locator('.pin-spacer').count(),0);
    console.log('PASS portal cleanup, FACEIT form, number formatting and replacement, playback/pause/step, return to landing');
    for(const mode of ['touch','reduce','fallback']){
      const q=await open(browser,mode);
      assert.equal(await q.locator('#landingPage [data-count-frame]').count(),0);
      assert.equal(await q.locator('.pin-spacer').count(),0);
      if(mode==='touch'){
        await q.locator('#preview-tab-lineup').tap();
        await q.locator('#preview-lineup a').tap();
        await q.locator('.tour-switch button').first().tap();
        assert(await q.locator('.tour-frames img').first().evaluate(img=>img.classList.contains('is-on')));
        await q.locator('[data-explore=training]').tap();
        await q.waitForTimeout(750);
        await q.evaluate(()=>document.getElementById('lineupFeature').scrollIntoView({block:'center',behavior:'instant'}));
        await q.waitForTimeout(260);
        const midway=await q.evaluate(()=>Number(gsap.getProperty('#lineupProgress','scaleX')));
        assert(midway>.05&&midway<.94,'touch after expanding tools '+midway);
        await q.locator('#skipThrow').tap();
        await q.locator('#playThrow').tap();
        await q.waitForTimeout(340);
        assert(Math.abs(await q.evaluate(()=>document.getElementById('lineupFeature').getBoundingClientRect().top-innerHeight*.20))<5);
        await q.locator('#skipThrow').tap();
        assert(await q.locator('#lineupGuidePanel a').isVisible());
        assert.equal(await q.locator('#try-routine').count(),0);
        await q.evaluate(()=>scrollTo({top:0,behavior:'instant'}));
      }else{
        assert(await q.locator('#lineupGuidePanel a').isVisible());
        assert.equal(await q.locator('#skipThrow').isVisible(),false);
        assert.equal(await q.locator('#lineupScene img[src]').count(),0);
      }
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
