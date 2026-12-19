// Only the public landing page owns these effects. The portal uses native scrolling.
(() => {
  const page = document.getElementById('landingPage');
  const modal = document.getElementById('authModal');
  const {gsap, ScrollTrigger, Lenis} = window;
  if (!page || !gsap || !ScrollTrigger) return;
  gsap.registerPlugin(ScrollTrigger);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const desktop = matchMedia('(min-width: 980px) and (hover: hover) and (pointer: fine)');
  let context, controller, disposeWheel, suspended = false, introduced = false;

  function wheelScroll() {
    // Use the GSAP clock only while a wheel gesture is settling.
    let ticking = false;
    function sleep() {
      if (ticking) gsap.ticker.remove(tick);
      ticking = false;
    }
    function tick(seconds) {
      lenis.raf(seconds * 1000);
      if (!lenis.isScrolling) sleep();
    }
    const lenis = new Lenis({
      autoRaf: false, lerp: 0.18, syncTouch: false, smoothKeyboard: false,
      allowNestedScroll: true, stopInertiaOnNavigate: true,
      prevent: el => el.matches('input,select,textarea,[contenteditable],dialog,[role="dialog"]'),
      virtualScroll: ({event, deltaY}) => {
        if (event.type !== 'wheel' || !deltaY || event.ctrlKey || event.shiftKey || event.defaultPrevented) return false;
        // Rebase after idle so the first frame cannot inherit a long time delta.
        if (!ticking) lenis.raf(gsap.ticker.time * 1000);
        return true;
      }
    });
    gsap.ticker.lagSmoothing(0);
    const off = lenis.on('scroll', ScrollTrigger.update);
    // Wait until Lenis has accepted the gesture before starting the ticker.
    const wake = () => {
      if (ticking || lenis.isScrolling !== 'smooth') return;
      ticking = true;
      gsap.ticker.add(tick);
    };
    window.addEventListener('wheel', wake, {passive: true});
    const interrupt = () => { if (ticking) { lenis.reset(); sleep(); } };
    window.addEventListener('keydown', interrupt, true);
    window.addEventListener('pointerdown', interrupt, true);
    return () => {
      window.removeEventListener('wheel', wake);
      window.removeEventListener('keydown', interrupt, true);
      window.removeEventListener('pointerdown', interrupt, true);
      sleep();
      off();
      lenis.destroy();
      gsap.ticker.lagSmoothing(500, 33);
    };
  }

  function mount() {
    controller = new AbortController();
    const {signal} = controller;
    page.classList.add('has-motion');
    context = gsap.context(() => {
      const distance = desktop.matches ? 18 : 10;
      if (!introduced && scrollY < 60 && !location.hash) {
        gsap.timeline({defaults: {duration: .48, ease: 'power2.out', clearProps: 'opacity,transform'}})
          .from('#cl-hero-title', {opacity: 0, y: distance})
          .from('.cl-preview', {opacity: 0, y: distance, duration: .55}, .09);
      }
      introduced = true;
      page.querySelectorAll('.cl-feature-card').forEach(card => {
        const tween = gsap.from(card, {
          y: distance, opacity: 0, duration: .38, ease: 'power2.out',
          clearProps: 'opacity,transform',
          scrollTrigger: {trigger: card, start: 'top 94%', once: true}
        });
        card.addEventListener('focusin', () => tween.progress(1), {signal});
      });
      if (typeof mountLineupMotion === 'function') mountLineupMotion(signal);
    }, page);
    // Details expand in normal flow. Recompute starts without pinning any section.
    let pending;
    function refresh(){
      cancelAnimationFrame(pending);
      pending=requestAnimationFrame(()=>ScrollTrigger.refresh());
    }
    page.addEventListener('toggle',refresh,{capture:true,signal});
    signal.addEventListener('abort',()=>cancelAnimationFrame(pending),{once:true});
    ScrollTrigger.refresh();
  }

  function sync() {
    const active = !suspended && !page.hidden && !reduced.matches;
    if (active && !context) mount();
    const smooth = active && Lenis && desktop.matches && !document.hidden && (!modal || modal.hidden);
    if (!smooth && disposeWheel) { disposeWheel(); disposeWheel = null; }
    if (smooth && !disposeWheel) disposeWheel = wheelScroll();
    if (!active && context) {
      controller.abort();
      context.revert();
      context = null;
      page.classList.remove('has-motion');
    }
  }
  const observer = new MutationObserver(sync);
  function start() {
    suspended = false;
    for (const node of [page, modal]) if (node) observer.observe(node, {attributes:true, attributeFilter:['hidden']});
    reduced.addEventListener('change', sync);
    desktop.addEventListener('change', sync);
    document.addEventListener('visibilitychange', sync);
    sync();
  }
  window.addEventListener('pagehide', () => {
    suspended = true;
    observer.disconnect();
    reduced.removeEventListener('change', sync);
    desktop.removeEventListener('change', sync);
    document.removeEventListener('visibilitychange', sync);
    sync();
  });
  window.addEventListener('pageshow', event => { if (event.persisted) start(); });
  start();
})();
