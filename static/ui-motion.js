(() => {
  const loadingSelector = '#status, #configStatus, #authMessage, .loading-inline, .match-detail .muted';
  const loadingText = /(aranıyor|yükleniyor|kontrol ediliyor|hazırlanıyor|alınıyor)/i;
  function syncLoading(el) {
    const busy = loadingText.test(el.textContent || '');
    el.classList.toggle('loading', busy);
    if (el.matches('.match-detail .muted')) el.classList.toggle('loading-inline', busy);
  }

  function scan(root) {
    if (root.nodeType !== Node.ELEMENT_NODE) return;
    if (root.matches(loadingSelector)) syncLoading(root);
    root.querySelectorAll(loadingSelector).forEach(syncLoading);
  }
  const observer = new MutationObserver(records => {
    for (const record of records) {
      record.addedNodes.forEach(scan);
      const el = record.target.nodeType === Node.ELEMENT_NODE ? record.target : record.target.parentElement;
      const loading = el?.closest(loadingSelector);
      if (loading) syncLoading(loading);
    }
  });
  function start() {
    scan(document.body);
    observer.observe(document.body, {childList: true, characterData: true, subtree: true});
  }
  window.addEventListener('pagehide', () => {
    observer.disconnect();
  });
  window.addEventListener('pageshow', event => { if (event.persisted) start(); });
  start();
})();
