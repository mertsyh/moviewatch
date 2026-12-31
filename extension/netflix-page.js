// Netflix throws error M7375 when video.currentTime is changed directly.
// This file runs in the page's own world and has the Netflix player do the seeking.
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
