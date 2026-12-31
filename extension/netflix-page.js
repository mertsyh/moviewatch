// Netflix, video.currentTime doğrudan değiştirilince M7375 hatası verir.
// Bu dosya sayfanın kendi dünyasında çalışır ve sarmayı Netflix oynatıcısına yaptırır.
(() => {
  if (window.__moviewatchNetflix) return;
  window.__moviewatchNetflix = true;
  document.addEventListener('moviewatch-seek', (e) => {
    const api = window.netflix?.appContext?.state?.playerApp?.getAPI?.()?.videoPlayer;
    const ids = api?.getAllPlayerSessionIds?.() || [];
    const id = ids.find((s) => s.startsWith('watch')) || ids[0];
    if (id && Number.isFinite(e.detail)) api.getVideoPlayerBySessionId(id).seek(Math.round(e.detail * 1000));
  });
})();
