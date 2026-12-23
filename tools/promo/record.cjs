// Records the feature videos of the home page from the real pages, one frame at a time.
//   node tools/promo/record.cjs [scene ...] [--lang tr,en] [--view desktop,phone] [--draft] [--jobs 4]
// Needs Playwright on NODE_PATH, BROWSER_PATH (Edge or Chrome) and FFMPEG_PATH.
// Writes clips/tour/<scene>-<view>-<lang>.mp4, a .webp still and the chapter times in static/tour.
const fs = require('node:fs'), path = require('node:path'), {createHash} = require('node:crypto'), {spawn} = require('node:child_process');
const {chromium} = require('playwright');
const {serve, prepare, ORIGIN} = require('./site.cjs');
const scenes = require('./scenes.cjs');

const args = process.argv.slice(2), flag = (name, or) => args.includes('--' + name) ? args[args.indexOf('--' + name) + 1] : or;
const values = ['lang', 'view', 'jobs', 'out'].map(n => args.indexOf('--' + n) + 1).filter(Boolean);
const wanted = args.filter((a, i) => !a.startsWith('--') && !values.includes(i));
const draft = args.includes('--draft'), FPS = draft ? 10 : 30, DT = 1000 / FPS;
const out = flag('out', path.resolve(__dirname, '../../clips/tour')), stills = flag('out', path.resolve(__dirname, '../../static/tour'));
// The page is laid out at `page` size and drawn at `frame` size, so a phone video is a real phone layout.
const VIEWS = {desktop: {frame: [1440, 810], page: [1440, 810]}, phone: {frame: [780, 1000], page: [390, 500]}};

const stage = ({frame: [W, H], page: [w, h]}) => `<!doctype html><meta charset="utf-8"><style>
html,body{margin:0;height:100%;overflow:hidden;background:#161617}
#cam{position:absolute;left:0;top:0;width:${W}px;height:${H}px;transform-origin:0 0}
iframe{position:absolute;left:0;top:0;border:0;width:${w}px;height:${h}px;transform-origin:0 0;transform:scale(${W / w})}
#cursor{position:absolute;left:0;top:0;width:38px;height:38px;transform-origin:3px 3px;opacity:0;pointer-events:none;filter:drop-shadow(0 3px 5px #0009)}
#ring{position:absolute;left:0;top:0;width:76px;height:76px;margin:-38px;border-radius:50%;background:#f1efe9;opacity:0;pointer-events:none}
#loop{position:absolute;inset:0;width:100%;height:100%;opacity:0;pointer-events:none}
</style><div id="cam"><iframe src="/"></iframe></div>
<div id="ring"></div><svg id="cursor" viewBox="0 0 24 24"><path d="M2.5 1.8 20 9.6l-7.4 2.2-3.3 7.1Z" fill="#fff" stroke="#10151d" stroke-width="1.5" stroke-linejoin="round"/></svg><img id="loop">`;

// Lives in the stage page and moves everything: camera, pointer, scrolling, CSS animations, clips.
function director({W, H, w, h, phone}) {
  const $ = id => document.getElementById(id), frame = document.querySelector('iframe'), k = W / w;
  const doc = () => frame.contentDocument, win = () => frame.contentWindow;
  const ease = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), mix = (a, b, t) => a + (b - a) * t;
  const seen = new WeakMap(), films = new WeakMap();
  let now = 0, pose = {x: w / 2, y: h / 2, z: 1}, cam = null, cur = {x: w * .72, y: h * .8}, move = null, scroll = null, pressed = -9, shown = 0, loop = null;
  function box(sel) {
    const all = sel.split(' | ').flatMap(s => { const [, q, n] = /^(.*?)(?:@(\d+))?$/.exec(s); const e = doc().querySelectorAll(q); return n === undefined ? [e[0]] : [e[+n]]; });
    if (all.some(e => !e)) throw Error('not on the page: ' + sel);
    const r = all.map(e => e.getBoundingClientRect());
    const l = Math.min(...r.map(b => b.left)), t = Math.min(...r.map(b => b.top)), right = Math.max(...r.map(b => b.right)), bottom = Math.max(...r.map(b => b.bottom));
    return {l, t, w: right - l, h: bottom - t};
  }
  function aim(sel, o) {
    if (!sel) return {x: w / 2, y: h / 2, z: 1};
    const b = box(sel), z = o.z || clamp(Math.min(w / b.w, h / b.h) * (o.fit || .92), 1, o.max || (phone ? 1.35 : 2.1));
    const hw = w / 2 / z, hh = h / 2 / z;
    return {z, x: clamp(o.left ? b.l - 18 + hw : b.l + b.w * (o.ax ?? .5), hw, w - hw), y: clamp(b.t + b.h * (o.ay ?? .5), hh, h - hh)};
  }
  const screen = p => [W / 2 + (p.x - pose.x) * k * pose.z, H / 2 + (p.y - pose.y) * k * pose.z];
  window.director = {
    box,
    cam(sel, o = {}) { cam = {from: {...pose}, sel, o, at: now, sec: o.sec || 1.1}; },
    point(sel, o = {}) { const b = box(sel); move = {from: {...cur}, sel, o, at: now, sec: o.sec || .7}; shown = 1; return {x: b.l + b.w * (o.ax ?? .5), y: b.t + b.h * (o.ay ?? .5)}; },
    scroll(sel, o = {}) {
      const el = o.inside ? doc().querySelector(o.inside) : doc().scrollingElement;
      const to = typeof sel === 'number' ? sel : el.scrollTop + box(sel).t - (o.top ?? (phone ? 84 : 128));
      scroll = {el, from: el.scrollTop, to: clamp(to, 0, el.scrollHeight - el.clientHeight), at: now, sec: o.sec || 1};
    },
    // Sideways, for lists that scroll within the page on a phone.
    slide(inside, sel) { const el = doc().querySelector(inside); scroll = {el, side: true, from: el.scrollLeft, to: clamp(el.scrollLeft + box(sel).l - 40, 0, el.scrollWidth - el.clientWidth), at: now, sec: .8}; },
    press() { pressed = now; },
    hide() { shown = 0; },
    loop(src, sec) { if (src) $('loop').src = src; else loop = {at: now, sec}; },
    async frame(dt) {
      now += dt / 1000;
      if (scroll) { const t = clamp((now - scroll.at) / scroll.sec, 0, 1); scroll.el.scrollTo({[scroll.side ? 'left' : 'top']: mix(scroll.from, scroll.to, ease(t)), behavior: 'instant'}); if (t === 1) scroll = null; }
      if (cam) {
        const t = clamp((now - cam.at) / cam.sec, 0, 1), e = ease(t);
        // A page change can hide the target halfway through a move. Keep the last place it had.
        const gone = cam.sel && cam.to && !box(cam.sel).w, to = cam.to = gone ? cam.to : aim(cam.sel, cam.o);
        const z = Math.exp(mix(Math.log(cam.from.z), Math.log(to.z), e));
        // Move the centre with the zoom, otherwise the picture slides sideways at the end.
        const s = Math.abs(cam.from.z - to.z) < .01 ? e : (1 / cam.from.z - 1 / z) / (1 / cam.from.z - 1 / to.z);
        const hw = w / 2 / z, hh = h / 2 / z;
        pose = {z, x: clamp(mix(cam.from.x, to.x, s), hw, w - hw), y: clamp(mix(cam.from.y, to.y, s), hh, h - hh)};
        if (t === 1) cam = null;
      }
      if (move) {
        const t = clamp((now - move.at) / move.sec, 0, 1), e = ease(t), b = box(move.sel);
        const x = b.l + b.w * (move.o.ax ?? .5), y = b.t + b.h * (move.o.ay ?? .5), bend = move.o.line ? 0 : Math.sin(Math.PI * e) * Math.min(26, Math.hypot(x - move.from.x, y - move.from.y) * .07);
        cur = {x: mix(move.from.x, x, e) + bend, y: mix(move.from.y, y, e) - bend};
        if (t === 1) move = null;
      }
      $('cam').style.transform = `translate(${W / 2 - pose.x * k * pose.z}px,${H / 2 - pose.y * k * pose.z}px) scale(${pose.z})`;
      const [x, y] = screen(cur), since = now - pressed, down = since < .3 ? Math.sin(Math.PI * since / .3) : 0;
      const old = +$('cursor').style.opacity || 0, see = phone ? 0 : old + clamp(shown - old, -.12, .12);
      $('cursor').style.opacity = see;
      $('cursor').style.transform = `translate(${x - 3}px,${y - 3}px) scale(${1 - down * .16})`;
      $('ring').style.transform = `translate(${x}px,${y}px) scale(${since < .5 ? .25 + since * 1.6 : 0})`;
      $('ring').style.opacity = since < .5 ? .5 * (1 - since / .5) : 0;
      if (loop) $('loop').style.opacity = clamp((now - loop.at) / loop.sec, 0, 1);
      for (const a of doc().getAnimations()) {
        if (!seen.has(a)) { a.pause(); seen.set(a, 0); }
        const t = seen.get(a) + dt, end = a.effect.getComputedTiming().endTime;
        seen.set(a, t);
        if (t >= end) { try { a.finish(); } catch { a.cancel(); } } else a.currentTime = t;
      }
      for (const v of doc().querySelectorAll('video')) {
        if (!v.offsetWidth) continue;
        v.controls = false; v.pause();
        if (v.readyState < 2) { v.preload = 'auto'; await new Promise(r => { v.addEventListener('loadeddata', r, {once: true}); v.load(); setTimeout(r, 4000); }); }
        const t = films.get(v) || 0; films.set(v, (t + dt / 1000) % Math.max(.1, v.duration - .05));
        await new Promise(r => { v.addEventListener('seeked', r, {once: true}); v.currentTime = t; setTimeout(r, 900); });
      }
      return [x, y];
    }
  };
}

const inPage = () => {
  if (window === top) return;
  // The recorder owns time, so smooth scrolling and playback are handed over to it.
  const into = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = function (o) {
    if (o?.behavior !== 'smooth') return into.call(this, o);
    const from = scrollY; into.call(this, {...o, behavior: 'instant'}); const to = scrollY;
    scrollTo({top: from, behavior: 'instant'}); parent.director.scroll(to, {sec: .8});
  };
  HTMLMediaElement.prototype.play = () => Promise.resolve();
  addEventListener('DOMContentLoaded', () => { const s = document.createElement('style'); s.textContent = 'html{scroll-behavior:auto!important}::-webkit-scrollbar{display:none}'; document.head.append(s); });
};

async function record(browser, name, view, lang) {
  const v = VIEWS[view], [W, H] = v.frame, [w, h] = v.page, phone = view === 'phone', id = `${name}-${view}-${lang}`, began = Date.now();
  const context = await browser.newContext({viewport: {width: W, height: H}, timezoneId: 'Europe/Istanbul', locale: lang === 'tr' ? 'tr-TR' : 'en-GB', serviceWorkers: 'block', hasTouch: phone});
  let film = null;
  try {
    await serve(context, {'/stage': stage(v)});
    await context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {}); await context.addInitScript(prepare, lang); await context.addInitScript(inPage);
    const page = await context.newPage(); page.setDefaultTimeout(15000);
    page.on('pageerror', e => console.log(id, 'PAGE ERROR', e.message));
    await page.clock.install({time: new Date()});
    await page.goto(ORIGIN + '/stage'); await page.evaluate(director, {W, H, w, h, phone});
    const app = page.frames()[1]; await app.waitForFunction(() => window.activeAccountData?.authenticated || document.getElementById('appTabs')?.hidden === false);
    const cdp = await context.newCDPSession(page);
    const shot = async () => (await cdp.send('Page.captureScreenshot', {format: 'jpeg', quality: 94, optimizeForSpeed: true})).data;
    let frames = 0, owed = 0, last = [0, 0], first = '';
    const marks = [], tap = {on: false};
    const step = async () => {
      owed += DT; const ms = Math.floor(owed); owed -= ms;
      await page.clock.runFor(ms);
      const at = await page.evaluate(dt => director.frame(dt), DT);
      if (!phone && (at[0] !== last[0] || at[1] !== last[1])) await page.mouse.move(at[0], at[1]);
      last = at;
      if (film) { const data = await shot(); first ||= data; if (!film.stdin.write(Buffer.from(data, 'base64'))) await new Promise(r => film.stdin.once('drain', r)); frames++; }
    };
    const go = {
      phone, lang, app,
      say: (fn, arg) => app.evaluate(fn, arg),
      hold: async sec => { for (let i = Math.max(1, Math.round(sec * FPS)); i--;) await step(); },
      cam: (sel, o) => page.evaluate(([s, o]) => director.cam(s, o), [sel, o]),
      scroll: (sel, o) => page.evaluate(([s, o]) => director.scroll(s, o), [sel, o]),
      slide: (inside, sel) => page.evaluate(([a, b]) => director.slide(a, b), [inside, sel]),
      hide: () => page.evaluate(() => director.hide()),
      point: async (sel, o = {}) => { await page.evaluate(([s, o]) => director.point(s, o), [sel, o]); await go.hold(o.sec || .7); },
      click: async (sel, o = {}) => {
        await go.point(sel, o); if (last[0] < 2 || last[1] < 2 || last[0] > W - 2 || last[1] > H - 2) {
          if (process.env.SHEETS) fs.writeFileSync(path.join(process.env.SHEETS, id + '-failed.jpg'), Buffer.from(await shot(), 'base64'));
          throw Error('outside the picture: ' + sel + ' ' + last.map(Math.round));
        }
        await page.evaluate(() => director.press()); await go.hold(.1);
        if (o.set !== undefined) await app.evaluate(([s, value]) => { const e = document.querySelector(s); e.value = value; e.dispatchEvent(new Event('input', {bubbles: true})); e.dispatchEvent(new Event('change', {bubbles: true})); }, [sel, o.set]);
        else await page.mouse.click(last[0], last[1]);
        await page.waitForTimeout(60); await go.hold(o.after ?? .35);
      },
      // Drag the handle of a slider from its place to a share of its width.
      drag: async (sel, to, sec, from) => {
        const at = from ?? await app.evaluate(s => { const e = document.querySelector(s); return (e.value - e.min) / (e.max - e.min); }, sel) * .96 + .02;
        await go.point(sel, {ax: at}); await page.evaluate(() => director.press()); await page.mouse.move(last[0], last[1]); await page.mouse.down();
        if (phone) for (let i = 1, n = Math.round(sec * FPS); i <= n; i++) { await page.evaluate(([s, ax]) => director.point(s, {ax, sec: .001, line: 1}), [sel, at + (to - at) * i / n]); await step(); await page.mouse.move(last[0], last[1]); }
        else { await page.evaluate(([s, ax, sec]) => director.point(s, {ax, sec, line: 1}), [sel, to, sec]); await go.hold(sec); }
        await page.mouse.up();
      },
      type: async text => { for (const c of text) { await page.keyboard.type(c); await go.hold(.09); } },
      ready: sel => app.waitForSelector(sel, {state: 'attached'}),
      mark: () => marks.push(+(frames / FPS).toFixed(2))
    };
    await page.clock.pauseAt(new Date(Date.now() + 5000));
    const scene = scenes[name]; await scene.before(go); await page.waitForTimeout(400); await go.hold(.6);
    const raw = path.join(out, id + '.raw.mp4');
    film = spawn(process.env.FFMPEG_PATH, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-', '-vf', 'scale=in_color_matrix=bt601:in_range=pc:out_color_matrix=bt709:out_range=tv,format=yuv420p', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '12', raw], {stdio: ['pipe', 'inherit', 'inherit']});
    const closed = new Promise((ok, no) => film.on('close', c => c ? no(Error('ffmpeg ' + c)) : ok()));
    await step(); await page.evaluate(src => director.loop(src), 'data:image/jpeg;base64,' + first);
    await scene.film(go);
    // The last half second fades into the first frame, so the loop has no visible seam.
    await page.evaluate(() => director.loop(null, .5)); await go.hold(.55);
    const total = +(frames / FPS).toFixed(2); film.stdin.end(); await closed;
    const file = path.join(out, id);
    // Hosting allows 5 GB of traffic a month, so the files are kept as small as the text on screen allows.
    await run(['-i', raw, '-vf', phone ? 'scale=624:800:flags=lanczos' : 'scale=1280:720:flags=lanczos', '-c:v', 'libx264', '-preset', draft ? 'veryfast' : 'veryslow', '-tune', 'animation', '-crf', phone ? '31' : '32', '-profile:v', 'high', '-g', '600', '-force_key_frames', marks.join(','), '-pix_fmt', 'yuv420p', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-movflags', '+faststart', '-an', file + '.mp4']);
    await run(['-i', raw, '-vf', phone ? 'scale=624:-2' : 'scale=1280:-2', '-frames:v', '1', '-c:v', 'libwebp', '-quality', '74', path.join(stills, id + '.webp')]);
    if (process.env.SHEETS) await run(['-i', raw, '-vf', `fps=1/1.2,scale=${phone ? 260 : 560}:-1,tile=${phone ? '7x3' : '4x5'}:padding=6`, '-frames:v', '1', '-q:v', '3', path.join(process.env.SHEETS, id + '.jpg')]);
    if (!process.env.KEEP_RAW) fs.rmSync(raw);
    console.log(id, total + ' s', Math.round(fs.statSync(file + '.mp4').size / 1024) + ' KB', 'chapters', marks.join(' '), `(${Math.round((Date.now() - began) / 1000)} s)`);
    return {name, view, times: [0, ...marks.slice(1), total]};
  } finally { if (film && film.exitCode === null) film.kill(); await context.close(); }
}
const run = list => new Promise((ok, no) => spawn(process.env.FFMPEG_PATH, ['-hide_banner', '-loglevel', 'error', '-y', ...list], {stdio: ['ignore', 'inherit', 'inherit']}).on('close', c => c ? no(Error('ffmpeg ' + c)) : ok()));

(async () => {
  fs.mkdirSync(out, {recursive: true}); fs.mkdirSync(stills, {recursive: true});
  const jobs = [];
  for (const name of wanted.length ? wanted : Object.keys(scenes)) for (const view of flag('view', 'desktop,phone').split(',')) for (const lang of flag('lang', 'tr,en').split(',')) jobs.push([name, view, lang]);
  const browser = await chromium.launch({headless: true, executablePath: process.env.BROWSER_PATH}), done = [], failed = [];
  await Promise.all(Array.from({length: +flag('jobs', 4)}, async () => { for (let job; job = jobs.shift();) try { done.push(await record(browser, ...job)); } catch (e) { failed.push(job.join('-')); console.log('FAILED', job.join('-'), e.message.split('\n')[0]); } }));
  await browser.close();
  const file = path.join(stills, 'times.json'), times = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  for (const d of done) (times[d.name] ||= {})[d.view] = d.times;
  // A new recording gets a new address, so browsers can keep the old one for good.
  for (const d of done) { const h = createHash('sha1'); for (const f of fs.readdirSync(out).filter(f => f.startsWith(d.name + '-') && /-(tr|en)\.mp4$/.test(f)).sort()) h.update(fs.readFileSync(path.join(out, f))); times[d.name].v = h.digest('hex').slice(0, 8); }
  fs.writeFileSync(file, JSON.stringify(times) + '\n');
  if (failed.length) process.exitCode = 1;
})();
