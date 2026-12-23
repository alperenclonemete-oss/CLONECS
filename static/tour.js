// Home page films. A film is fetched only once the visitor stops on it, plays while it is on
// screen and pauses when it is not. Files and chapter times come from tools/promo/record.cjs.
(() => {
  const page = document.getElementById('landingPage');
  if (!page) return;
  const phone = matchMedia('(max-width: 700px)'), reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const quiet = () => reduced.matches || navigator.connection?.saveData;
  let info, wait = 0;
  const facts = () => info ||= fetch('/static/tour/times.json', {cache: 'no-cache'}).then(r => r.ok ? r.json() : Promise.reject(r.status)).catch(e => { info = null; throw e; });

  const films = [...page.querySelectorAll('.vf')].map(root => {
    const image = root.querySelector('img'), video = root.querySelector('video'), toggle = root.querySelector('.vf-toggle');
    const steps = [...root.querySelectorAll('.vf-steps button')];
    // held: the visitor paused it. asked: the visitor pressed play or a step.
    const film = {root, video, seen: 0, held: false, asked: false, times: null, name: ''};
    let tick = 0;

    const label = () => { toggle.setAttribute('aria-label', root.classList.contains('is-playing') ? 'Videoyu durdur' : 'Videoyu oynat'); };
    function draw() {
      const at = video.currentTime, t = film.times; if (!t) return;
      let now = 0; steps.forEach((s, i) => { if (at >= t[i]) now = i; });
      steps.forEach((s, i) => {
        if (i === now) s.setAttribute('aria-current', 'step'); else s.removeAttribute('aria-current');
        s.style.setProperty('--at', Math.min(1, Math.max(0, (at - t[i]) / (t[i + 1] - t[i]))));
      });
    }
    function loop() { draw(); tick = video.paused ? 0 : requestAnimationFrame(loop); }

    // The picture follows the language and the screen; a new choice throws away the loaded film.
    film.dress = () => {
      const name = root.dataset.film + (phone.matches ? '-phone-' : '-desktop-') + (document.documentElement.lang === 'tr' ? 'tr' : 'en');
      if (name === film.name) return;
      film.name = name; film.times = null;
      image.src = '/static/tour/' + name + '.webp?v=26';
      root.classList.remove('is-live', 'is-stuck');
      if (video.hasAttribute('src')) { video.removeAttribute('src'); video.load(); }
      steps.forEach((s, i) => { s.style.removeProperty('--at'); if (i) s.removeAttribute('aria-current'); else s.setAttribute('aria-current', 'step'); });
    };
    film.play = async at => {
      const name = film.name;
      try {
        const all = await facts(); if (name !== film.name) return;
        film.times = all[root.dataset.film][phone.matches ? 'phone' : 'desktop'];
        if (!video.hasAttribute('src')) video.src = '/tour/' + name + '.mp4?v=' + all[root.dataset.film].v;
        if (at !== undefined) { video.currentTime = film.times[at] + .02; draw(); }
        await video.play();
        // It may have been scrolled away or paused while loading.
        if (film.held || (!film.asked && film !== best())) video.pause();
      } catch (e) { if (e?.name === 'NotAllowedError') film.held = true; }
    };
    video.addEventListener('playing', () => { root.classList.add('is-live', 'is-playing'); label(); if (!tick) loop(); });
    video.addEventListener('pause', () => { root.classList.remove('is-playing'); label(); });
    // Over the daily limit or offline: the still picture and the text stay.
    video.addEventListener('error', () => { if (video.hasAttribute('src')) { root.classList.remove('is-live', 'is-playing'); root.classList.add('is-stuck'); film.held = true; } });
    toggle.addEventListener('click', () => { if (video.paused) { film.held = false; film.asked = true; others(film); film.play(); } else { film.held = true; film.asked = false; video.pause(); } });
    steps.forEach((s, i) => s.addEventListener('click', () => {
      // No film to jump in: still show which line was chosen.
      if (root.classList.contains('is-stuck')) { steps.forEach(x => x.removeAttribute('aria-current')); s.setAttribute('aria-current', 'step'); return; }
      film.held = false; film.asked = true; others(film); film.play(i);
    }));
    label();
    return film;
  });
  const others = one => films.forEach(f => { if (f !== one) { f.asked = false; f.video.pause(); } });
  const best = () => {
    if (document.hidden || page.hidden) return null;
    const top = films.reduce((a, b) => b.seen > a.seen ? b : a);
    return top.seen >= .45 ? top : null;
  };
  function settle() {
    const top = best();
    films.forEach(f => { if (f !== top && (!f.asked || !f.seen || document.hidden)) { f.asked = false; f.video.pause(); } });
    if (top && top.video.paused && !top.held && !quiet() && !films.some(f => f.asked && f !== top)) top.play();
  }
  // A quick scroll past a film should not cost the visitor, or the site, a download.
  const soon = () => { clearTimeout(wait); wait = setTimeout(settle, 220); };
  const eye = new IntersectionObserver(list => {
    for (const x of list) { const f = films.find(f => f.root === x.target.closest('.vf')); f.seen = Math.max(x.intersectionRatio, x.rootBounds ? x.intersectionRect.height / x.rootBounds.height : 0); }
    soon();
  }, {threshold: [0, .15, .3, .45, .6, .8, 1]});
  films.forEach(f => { f.dress(); eye.observe(f.root.querySelector('.vf-screen')); });

  const redress = () => { films.forEach(f => f.dress()); soon(); };
  phone.addEventListener('change', redress);
  reduced.addEventListener('change', () => { if (reduced.matches) films.forEach(f => f.video.pause()); });
  window.addEventListener('clone:language', redress);
  document.addEventListener('visibilitychange', soon);

  window.mountVantapTour = () => {
    const {gsap} = window;
    gsap.to(page.querySelector('.atlas-grid'), {yPercent: 10, rotation: 3, ease: 'none', scrollTrigger: {trigger: '#guestWelcome', start: 'top top', end: 'center top', scrub: true}});
    films.forEach(f => gsap.from(f.root.querySelector('.vf-screen'), {scale: .93, ease: 'none', scrollTrigger: {trigger: f.root, start: 'top bottom', end: 'top 45%', scrub: true}}));
  };
})();
