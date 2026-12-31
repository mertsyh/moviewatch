// setInterval is throttled in hidden pages, but not in a worker.
setInterval(() => postMessage(0), 100);
