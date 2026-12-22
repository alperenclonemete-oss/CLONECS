// Run with Playwright installed, optionally setting BROWSER_PATH to a Chromium executable.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require('playwright');
const root = path.resolve(__dirname, '../static');
const endpoint = 'http://localhost:8776';
const errors = [];
const asked = [];
// Films need byte ranges, otherwise the browser cannot jump to a step.
function film(route, name) {
  const file = path.resolve(__dirname, '../clips/tour', path.basename(name));
  asked.push(path.basename(name));
  if (film.empty) return route.fulfill({status:503});
  const body = fs.readFileSync(file), m = /bytes=(\d+)-(\d*)/.exec(route.request().headers().range || '');
  const from = m ? +m[1] : 0, to = m && m[2] ? +m[2] : body.length - 1;
  return route.fulfill({status: m ? 206 : 200, contentType: 'video/mp4', body: body.subarray(from, to + 1),
    headers: {'accept-ranges': 'bytes', ...(m ? {'content-range': `bytes ${from}-${to}/${body.length}`} : {})}});
}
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
    if (url.pathname.startsWith('/tour/')) return film(route, url.pathname);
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
    assert.equal(asked.length,0,'No film may load before the visitor reaches one');
    await p.mouse.move(800,540);
    await p.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));
    await p.waitForTimeout(200);
    await p.mouse.wheel(0,460);
    await p.waitForTimeout(680);
    assert(Math.abs(await p.evaluate(()=>scrollY)-460)<6);
    await p.keyboard.press('PageDown');
    await p.waitForTimeout(520);
    assert(await p.evaluate(()=>scrollY)>500);
    const film1=p.locator('#feature-lineups'),film2=p.locator('#feature-tactics');
    const playing=x=>x.locator('video').evaluate(v=>!v.paused&&v.readyState>1);
    await film1.locator('.vf-screen').evaluate(e=>e.scrollIntoView({behavior:'instant',block:'center'}));
    await p.locator('#feature-lineups.is-playing').waitFor();
    await film2.locator('.vf-screen').evaluate(e=>e.scrollIntoView({behavior:'instant',block:'center'}));
    await p.locator('#feature-tactics.is-playing').waitFor();
    assert.equal(await playing(film1),false);assert.equal(await playing(film2),true);
    assert.deepEqual([...new Set(asked)],['lineups-desktop-tr.mp4','tactics-desktop-tr.mp4']);
    await film2.locator('.vf-steps button').nth(2).click();
    await p.waitForFunction(()=>document.querySelectorAll('#feature-tactics .vf-steps button')[2].getAttribute('aria-current')==='step');
    const third=await film2.locator('video').evaluate(async v=>[v.currentTime,(await fetch('/static/tour/times.json').then(r=>r.json())).tactics.desktop]);
    assert(third[0]>=third[1][2]&&third[0]<third[1][3],'step 3 '+third);
    assert.equal(await film2.locator('[aria-current]').count(),1);
    await film2.locator('.vf-toggle').click();
    await p.waitForTimeout(300);assert.equal(await playing(film2),false);
    assert.equal(await film2.locator('.vf-toggle').getAttribute('aria-label'),'Videoyu oynat');
    await p.evaluate(()=>scrollBy({top:60,behavior:'instant'}));
    await p.waitForTimeout(500);assert.equal(await playing(film2),false,'A paused film stays paused');
    await film2.locator('.vf-toggle').click();
    await p.locator('#feature-tactics.is-playing').waitFor();
    await p.evaluate(()=>scrollTo({top:0,behavior:'instant'}));
    await p.waitForTimeout(400);assert.equal(await playing(film2),false);
    console.log('PASS films load late, play one at a time, jump to a step and pause');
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
    for(const id of ['faceit','lineups','training']){
      await p.locator('.vf-jump a[href="#feature-'+id+'"]').click();
      assert(await p.locator('#feature-'+id).evaluate(el=>el===document.activeElement&&Math.abs(el.getBoundingClientRect().top)<200));
    }
    assert.equal(await p.locator('#newRoutine').count(),0);
    await p.locator('#preview-tab-lineup').click();
    await p.locator('#preview-lineup a').click();
    assert(await p.locator('#feature-lineups').evaluate(el=>el===document.activeElement));
    assert.equal(await p.locator('#serverAddress,#serverConnect,.manual-address,.vt-sky img').count(),0);
    assert.equal(await p.locator('#serverMode,#guestRefresh,#guestServers').count(),3);
    assert.equal(await p.locator('#access article').count(),3);
    assert.equal(await p.locator('#access button').count(),1);
    assert.equal(await p.locator('#landingPage').getByText(/Kitchen Window|Kulenin en üst/).count(),0);
    film.empty=true;
    const servers=p.locator('#feature-servers');
    await servers.locator('.vf-screen').evaluate(e=>e.scrollIntoView({behavior:'instant',block:'center'}));
    await p.locator('#feature-servers.is-stuck').waitFor();
    assert.equal(await servers.locator('.vf-toggle').isVisible(),false);
    assert(await servers.locator('img').evaluate(async i=>{await i.decode();return i.naturalWidth>1000}),'The still picture stays when films run out');
    film.empty=false;
    await p.locator('#faq summary').first().press('Enter');
    assert(await p.locator('#faq details p').first().isVisible());
    await p.locator('#access [data-auth-open]').press('Enter');
    assert(await p.locator('#registerPanel').isVisible());
    await p.keyboard.press('Escape');
    await p.locator('#authModal').waitFor({state:'hidden'});
    await p.evaluate(()=>{location.hash='feature-config'});
    await p.waitForFunction(()=>document.activeElement.id==='feature-config');
    await p.evaluate(()=>history.replaceState(null,'','/'));
    console.log('PASS guest CTAs, previews, FAQ, old links, still pictures, pricing and guest server finder');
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
        asked.length=0;
        await q.locator('#feature-lineups .vf-screen').evaluate(e=>e.scrollIntoView({behavior:'instant',block:'center'}));
        await q.locator('#feature-lineups.is-playing').waitFor();
        assert.deepEqual([...new Set(asked)],['lineups-phone-tr.mp4']);
        await q.locator('#feature-lineups .vf-steps button').nth(3).tap();
        await q.waitForFunction(()=>document.querySelectorAll('#feature-lineups .vf-steps button')[3].getAttribute('aria-current')==='step');
        assert.equal(await q.locator('#feature-lineups .vf-steps span').evaluateAll(l=>l.filter(e=>getComputedStyle(e).opacity!=='0').length)<=2,true);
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
        if(mode==='reduce'){
          asked.length=0;
          const f=q.locator('#feature-faceit');
          await f.locator('.vf-screen').evaluate(e=>e.scrollIntoView({behavior:'instant',block:'center'}));
          await q.waitForTimeout(600);assert.equal(asked.length,0,'No film starts by itself with reduced motion');
          await f.locator('.vf-toggle').click();
          await q.locator('#feature-faceit.is-playing').waitFor();
        }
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
