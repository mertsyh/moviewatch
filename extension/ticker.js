// Gizli sayfalarda setInterval yavaşlatılır, worker'da yavaşlatılmaz.
setInterval(() => postMessage(0), 100);
