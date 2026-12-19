(() => {
  const selector = '[data-metric-value], .performance-kpis strong, .season-summary b, .metric strong, .metric-value, .config-metric b';
  const loadingSelector = '#status, #configStatus, #authMessage, .loading-inline, .match-detail .muted';
  const loadingText = /(aranıyor|yükleniyor|kontrol ediliyor|hazırlanıyor|alınıyor)/i;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const running = new Map();
  const seen = new WeakMap();

  function finish(el) {
    running.get(el)?.kill();
    running.delete(el);
    el.removeAttribute('data-count-frame');
    el.style.removeProperty('--count-ink');
  }

  function animateCounter(el) {
    if (el.childElementCount || el.closest('#landingPage')) return;
    const text = el.textContent.trim();
    if (seen.get(el) === text) return;
    seen.set(el, text);
    if (running.has(el)) finish(el);
    if (!window.gsap || reduced.matches || document.hidden || !el.getClientRects().length) return;

    // Preserve the formatting supplied by the renderer. Never interpolate a K/D/A tuple or missing data.
    const elo = el.dataset.metricValue === 'elo';
    const formatted = elo && /^\d{1,3}([., ])\d{3}$/.test(text);
    const input = formatted ? text.replace(/[., ]/, '') : text;
    const parts = /^([%+]?)(-?\d+)(?:([.,])(\d{1,2}))?([%GM]?)$/.exec(input);
    if (!parts || (elo && parts[3])) return;
    const [, prefix, integer, separator, fraction = '', suffix] = parts;
    const end = Number(integer + '.' + fraction);
    if (!Number.isFinite(end) || !end || Math.abs(end) > 1000000) return;
    const counter = {value: 0};
    const group = formatted && text.match(/[., ]/)[0];
    el.style.setProperty('--count-ink', getComputedStyle(el).color);
    running.set(el, gsap.to(counter, {
      value: end, duration: .48, ease: 'power2.out',
      onUpdate() {
        if (!el.isConnected || el.textContent.trim() !== text) return finish(el);
        let frame = counter.value.toFixed(fraction.length);
        if (separator) frame = frame.replace('.', separator);
        if (group) frame = frame.replace(/(\d)(\d{3})$/, '$1' + group + '$2');
        el.dataset.countFrame = prefix + frame + suffix;
      },
      onComplete: () => finish(el)
    }));
  }

  function syncLoading(el) {
    const busy = loadingText.test(el.textContent || '');
    el.classList.toggle('loading', busy);
    if (el.matches('.match-detail .muted')) el.classList.toggle('loading-inline', busy);
  }

  function scan(root) {
    if (root.nodeType !== Node.ELEMENT_NODE) return;
    if (root.matches(selector)) animateCounter(root);
    root.querySelectorAll(selector).forEach(animateCounter);
    if (root.matches(loadingSelector)) syncLoading(root);
    root.querySelectorAll(loadingSelector).forEach(syncLoading);
  }
  const observer = new MutationObserver(records => {
    for (const record of records) {
      record.addedNodes.forEach(scan);
      const el = record.target.nodeType === Node.ELEMENT_NODE ? record.target : record.target.parentElement;
      const counter = el?.closest(selector);
      if (counter) animateCounter(counter);
      const loading = el?.closest(loadingSelector);
      if (loading) syncLoading(loading);
    }
  });
  const stop = () => running.forEach((_, el) => finish(el));
  function start() {
    scan(document.body);
    observer.observe(document.body, {childList: true, characterData: true, subtree: true});
    reduced.addEventListener('change', stop);
    document.addEventListener('visibilitychange', stop);
  }
  window.addEventListener('pagehide', () => {
    observer.disconnect();
    reduced.removeEventListener('change', stop);
    document.removeEventListener('visibilitychange', stop);
    stop();
  });
  window.addEventListener('pageshow', event => { if (event.persisted) start(); });
  start();
})();
