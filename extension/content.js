// Finds the video on the page, keeps it in step with the partner's and draws the small control bar.
(() => {
  if (globalThis.__moviewatch) return;
  globalThis.__moviewatch = true;

  const now = () => performance.now() / 1000;
  const shown = (selector) => [...document.querySelectorAll(selector)].some((e) => e.getClientRects().length);

  // -------------------------------------------------------------- sites
  // key: tells whether both sides have the same content open. null means there is nothing to watch on the page.

  const SITES = [
    {
      host: /(^|\.)youtube\.com$/,
      key: () => location.pathname === '/watch' && new URLSearchParams(location.search).get('v'),
      url: (id) => `https://www.youtube.com/watch?v=${id}`,
      video: () => document.querySelector('#movie_player video'),
      ad: () => !!document.querySelector('#movie_player.ad-showing'),
    },
    {
      host: /(^|\.)netflix\.com$/,
      key: () => location.pathname.match(/\/watch\/(\d+)/)?.[1],
      url: (id) => `https://www.netflix.com/watch/${id}`,
      ad: () => shown('[data-uia="ads-info-container"], [data-uia="ads-info-count"], .watch-video--adsInfo-container'),
      seek: (t) => document.dispatchEvent(new CustomEvent('moviewatch-seek', { detail: t })),
    },
    {
      host: /(^|\.)(primevideo\.com|amazon\.[a-z.]+)$/,
      key: () => location.pathname.match(/\/detail\/(?:[^/]+\/)?([A-Z0-9]{10,})/)?.[1],
      url: () => location.origin + location.pathname,
      ad: () => shown('[class*="atvwebplayersdk-ad-timer"]'),
    },
    {
      host: /./,
      key: () => location.pathname.length > 1 && location.pathname + location.search,
      url: () => location.origin + location.pathname + location.search,
    },
  ];
  const site = SITES.find((s) => s.host.test(location.hostname));

  // Skip trailers and previews: a video longer than 4 minutes that covers a large part of the screen.
  function mainVideo() {
    const videos = [...document.querySelectorAll('video')];
    const inShadow = document.querySelector('disney-web-player')?.shadowRoot?.querySelector('video');
    if (inShadow) videos.push(inShadow);
    let best = null;
    let bestArea = innerWidth * innerHeight * 0.2;
    for (const v of videos) {
      const r = v.getBoundingClientRect();
      if (v.duration > 240 && r.width * r.height > bestArea) {
        best = v;
        bestArea = r.width * r.height;
      }
    }
    return best;
  }

  // -------------------------------------------------------------- state

  let port = null;
  let wanted = false; // we are in a room
  let duckOn = true;
  let room = null;
  let isActive = false; // is this the synced tab
  let mediaSeq = 0;

  let video = null;
  let media = null; // {key, title, url}
  let attachedAt = 0;
  let listeners = null;

  let shared = null; // the state both sides agreed on: {playing, time, rate, v, by, at}
  let frozen = false; // the shared clock stops while someone waits
  let joinUntil = 0; // until then wait for the partner's state, don't impose our own
  let forced = ''; // content pair the user chose to "Sync anyway"
  let ownSeek = null; // a seek we made ourselves; must not be taken for the user's
  let busy = null; // null | 'ad' | 'buffer'
  let stallSince = 0;
  let adEndedAt = -10;
  let needsReconcile = false;
  let partnerBusy = null;
  let partnerBusyAt = 0;
  let ignoreBusy = false; // the user didn't want to wait
  let waitUntil = 0; // if we're ahead, wait briefly
  let held = false; // we are the ones holding the video
  let strikes = 0;
  let beatAt = 0;

  const partner = () => (room?.phase === 'linked' ? room.partnerMedia : null);
  const pair = () => [media?.key, partner()?.key].sort().join(' | ');
  const sameContent = () => !!media && !!partner() && (media.key === partner().key || forced === pair());
  const synced = () => !!port && isActive && !!video && sameContent();
  const send = (m) => synced() && port.postMessage({ t: 'sync', m });

  // -------------------------------------------------------------- shared clock

  const projected = () =>
    shared.time + (shared.playing && !frozen ? (now() - shared.at) * shared.rate : 0);

  function freeze(on) {
    if (on === frozen) return;
    if (shared) {
      shared.time = projected();
      shared.at = now();
    }
    frozen = on;
  }

  const snapshot = (v) => ({
    playing: held ? shared.playing : !video.paused,
    time: video.currentTime,
    rate: video.playbackRate,
    v,
    by: room?.slot || 'a',
    at: now(),
  });

  const stateMessage = (t) => ({
    t,
    playing: shared.playing,
    time: busy === 'ad' ? projected() : video.currentTime,
    rate: shared.rate,
    v: shared.v,
    by: shared.by,
    busy,
    moving: !video.paused && !busy,
  });

  function publish() {
    shared = snapshot((shared?.v || 0) + 1);
    waitUntil = 0;
    send(stateMessage('state'));
  }

  function seek(t) {
    ownSeek = { to: t, at: now() };
    if (site.seek) site.seek(t);
    else video.currentTime = t;
  }

  function play() {
    video.play()?.catch((err) => {
      if (err.name !== 'NotAllowedError') return;
      toast('Click the page once to sync');
      document.addEventListener('pointerup', () => video && shared && reconcile(), { once: true, capture: true });
    });
  }

  // Bring the video to the shared state.
  function reconcile() {
    if (busy === 'ad') {
      needsReconcile = true;
      return;
    }
    needsReconcile = false;
    if (video.playbackRate !== shared.rate) video.playbackRate = shared.rate;
    const target = projected();
    if (Math.abs(video.currentTime - target) > 0.5) seek(target);
    if (!shared.playing) {
      held = false;
      if (!video.paused) video.pause();
    } else if (!held && video.paused) play();
  }

  // -------------------------------------------------------------- what the user does

  let evalTimer;

  function onVideoEvent(e) {
    if (e.type === 'play' && !isActive && document.visibilityState === 'visible') claimTab();
    if (site.ad?.() || now() - adEndedAt < 1) return;
    if (e.type === 'seeking' || e.type === 'seeked') {
      const ours = ownSeek && Math.abs(video.currentTime - ownSeek.to) < 3;
      if (!ours || e.type === 'seeked') ownSeek = null;
      if (ours) return;
    }
    clearTimeout(evalTimer);
    evalTimer = setTimeout(evaluate, 200);
  }

  function evaluate() {
    if (!video || !shared || joinUntil || video.ended || busy === 'ad') return;
    if (held && !video.paused) {
      // Play was pressed while waiting: stop waiting for the partner.
      held = false;
      ignoreBusy = true;
      partnerBusy = null;
      waitUntil = 0;
      return;
    }
    const playing = held ? shared.playing : !video.paused;
    const moved = Math.abs(video.currentTime - projected()) > 1.2;
    if (playing !== shared.playing || moved || video.playbackRate !== shared.rate) publish();
  }

  // -------------------------------------------------------------- what the partner sends

  const clock = (s) => {
    const h = Math.floor(s / 3600);
    const mm = String(Math.floor((s % 3600) / 60)).padStart(h ? 2 : 1, '0');
    return `${h ? `${h}:` : ''}${mm}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  };

  const newer = (m) => m.v > shared.v || (m.v === shared.v && m.by < shared.by);

  function adopt(m, lat) {
    const before = shared && { playing: shared.playing, time: projected() };
    const joining = joinUntil > 0;
    joinUntil = 0;
    waitUntil = 0;
    shared = {
      playing: !!m.playing,
      time: m.time + (m.moving ? lat : 0),
      rate: Math.min(4, Math.max(0.25, Number(m.rate) || 1)),
      v: m.v,
      by: m.by === 'a' ? 'a' : 'b',
      at: now(),
    };
    reconcile();
    if (joining || !before) toast('You’re in sync with your partner');
    else if (before.playing !== shared.playing) toast(shared.playing ? 'Your partner resumed' : 'Your partner paused');
    else if (Math.abs(before.time - shared.time) > 1.2) toast(`Your partner jumped to ${clock(shared.time)}`);
  }

  function setPartnerBusy(value) {
    if (!value) ignoreBusy = false;
    if (ignoreBusy || value === partnerBusy) return;
    partnerBusy = value;
    partnerBusyAt = now();
    if (value && shared?.playing) {
      toast(value === 'ad' ? 'Your partner has an ad, waiting' : 'Your partner’s video is loading, waiting');
    }
  }

  // The side that is ahead waits out the difference, so nobody misses a scene.
  function correctDrift(m, lat) {
    const calm = m.moving && !video.paused && !busy && !held && !ownSeek && !video.seeking;
    const ahead = calm ? video.currentTime - (m.time + lat * shared.rate) : 0;
    strikes = ahead > 0.4 ? strikes + 1 : 0;
    if (strikes < 2) return;
    strikes = 0;
    if (ahead < 8) waitUntil = now() + ahead / shared.rate;
    else {
      shared.time = m.time + lat;
      shared.at = now();
      reconcile();
    }
  }

  function onSync(m, lat) {
    if (!m || typeof m !== 'object') return;
    if (m.t === 'force') {
      if (m.pair === pair()) force(false);
      return;
    }
    if (!synced()) return;
    if (m.t === 'join') {
      // Only b asks and a decides: whoever opened the video first sets the state.
      if (now() - attachedAt >= m.age) {
        joinUntil = 0;
        shared ??= snapshot(0);
        send(stateMessage('state'));
      } else send({ t: 'you-lead' });
    } else if (m.t === 'you-lead') {
      joinUntil = 0;
      shared ??= snapshot(0);
      send(stateMessage('state'));
    } else if (m.t === 'state' || m.t === 'beat') {
      if (!Number.isFinite(m.time) || !Number.isFinite(m.v)) return;
      setPartnerBusy(m.busy === 'ad' || m.busy === 'buffer' ? m.busy : null);
      if (m.t === 'state' && joinUntil) adopt(m, lat);
      else if (!shared || joinUntil) return;
      else if (newer(m)) adopt(m, lat);
      else if (m.t === 'beat' && m.v === shared.v) correctDrift(m, lat);
    }
    tick();
  }

  function join() {
    if (!synced()) return;
    joinUntil = now() + 2.5;
    if (room.slot === 'b') send({ t: 'join', age: now() - attachedAt });
  }

  function force(tell) {
    forced = pair();
    if (tell) port.postMessage({ t: 'sync', m: { t: 'force', pair: forced } });
    join();
    render();
  }

  // -------------------------------------------------------------- watch the video

  function claimTab() {
    if (!port || !media) return;
    isActive = true;
    port.postMessage({ t: 'media', media });
    join();
  }

  function attach(v, key) {
    duck(false);
    listeners?.abort();
    clearTimeout(evalTimer);
    video = v;
    shared = null;
    frozen = held = needsReconcile = false;
    ownSeek = null;
    busy = null;
    stallSince = waitUntil = joinUntil = 0;
    if (!v) {
      if (media) port?.postMessage({ t: 'media', media: null });
      media = null;
      render();
      return;
    }
    attachedAt = now();
    const title = document.title.replace(/^\(\d+\)\s*/, '').replace(/ - YouTube$/, '');
    media = { key: `${location.hostname.replace(/^www\./, '')}:${key}`, title, url: site.url(key) };
    listeners = new AbortController();
    for (const type of ['play', 'pause', 'seeking', 'seeked', 'ratechange']) {
      v.addEventListener(type, onVideoEvent, { signal: listeners.signal });
    }
    if (document.visibilityState === 'visible') claimTab();
    render();
  }

  function tick() {
    if (!wanted) return;
    const key = site.key() || null;
    const v = key ? (site.video ? site.video() : mainVideo()) : null;
    const ready = v && v.readyState >= 1 && v.duration > 0;
    if (ready && (v !== video || !media?.key.endsWith(`:${key}`))) attach(v, key);
    else if (video && (!key || !video.isConnected)) attach(null);
    if (!video) return;

    const t = now();
    if (t > joinUntil) joinUntil = 0;
    if (!joinUntil) shared ??= snapshot(0);
    if (!shared) return;
    if (ownSeek && t - ownSeek.at > 10 && !video.seeking) ownSeek = null;

    // Are we the ones holding things up?
    const stalled = shared.playing && !video.ended && (video.readyState < 3 || video.seeking);
    stallSince = stalled ? stallSince || t : 0;
    const nextBusy = site.ad?.() ? 'ad' : stallSince && t - stallSince > 0.6 ? 'buffer' : null;
    if (nextBusy !== busy) {
      if (busy === 'ad') adEndedAt = t;
      busy = nextBusy;
      send(stateMessage('beat'));
    }
    if (needsReconcile && !busy && t - adEndedAt > 0.3) reconcile();

    // Are we waiting for the partner?
    const patience = partnerBusy === 'ad' ? 240 : 30;
    const hold =
      synced() && shared.playing && busy !== 'ad' && ((partnerBusy && t - partnerBusyAt < patience) || t < waitUntil);
    if (hold && !held) {
      held = true;
      video.pause();
    } else if (!hold && held) {
      held = false;
      if (shared.playing) play();
    }
    freeze(!!busy || held);

    if (t - beatAt > 1.5) {
      beatAt = t;
      const steady = shared.playing && !frozen && !video.paused && !video.seeking;
      if (steady && Math.abs(video.currentTime - projected()) < 1) {
        shared.time = video.currentTime;
        shared.at = t;
      }
      send(stateMessage('beat'));
    }
  }

  // -------------------------------------------------------------- lower the film while the partner talks

  let ducked = null; // {el, from: original volume, level: the last volume we set}
  let duckTimer;

  function duck(on) {
    if (on === !!ducked?.on) return;
    if (on) {
      if (!video || video.muted) return;
      // If it is lowered again while fading back up, remember the original level.
      if (ducked?.el !== video) ducked = { el: video, from: video.volume, level: video.volume };
    } else if (Math.abs(ducked.el.volume - ducked.level) > 0.02) {
      // The user changed the volume in the meantime, keep their setting.
      clearInterval(duckTimer);
      ducked = null;
      return;
    }
    ducked.on = on;
    const { el, from } = ducked;
    const start = el.volume;
    const end = on ? from * 0.35 : from;
    let step = 0;
    clearInterval(duckTimer);
    duckTimer = setInterval(() => {
      el.volume = ducked.level = start + ((end - start) * ++step) / 6;
      if (step < 6) return;
      clearInterval(duckTimer);
      if (!on) ducked = null;
    }, 35);
  }

  // -------------------------------------------------------------- control bar

  const CHAT_ICON =
    '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 2.5h9a1.5 1.5 0 0 1 1.5 1.5v5.5a1.5 1.5 0 0 1-1.5 1.5H8l-3.5 3v-3h-1A1.5 1.5 0 0 1 2 9.5V4a1.5 1.5 0 0 1 1.5-1.5z"/></svg>';
  const hostEl = document.createElement('moviewatch-bar');
  hostEl.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none;display:none';
  const ui = hostEl.attachShadow({ mode: 'closed' });
  ui.innerHTML = `
    <style>
      * { box-sizing: border-box; }
      .wrap, .dock { position: absolute; right: 16px; display: flex; flex-direction: column; align-items: flex-end; gap: 8px; }
      .wrap > *, .dock > * { pointer-events: auto; }
      .wrap { top: 16px; }
      .dock { bottom: 92px; } /* keeps the player's full screen button below it clear */
      .root { position: absolute; inset: 0;
        font: 500 14px/1.35 "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif; color: #f3eaf4; }
      .bar, .note { background: #26102bf0; box-shadow: 0 6px 24px #0007; }
      .bar { display: flex; align-items: center; gap: 10px; padding: 6px 6px 6px 14px; border-radius: 22px; transition: opacity .25s; }
      .idle .bar { opacity: 0; pointer-events: none; }
      .who { display: flex; gap: 6px; }
      .who i { width: 12px; height: 12px; border-radius: 6px 6px 3px 3px; background: #6d4a72; transition: background .15s, box-shadow .15s; }
      .who .me.here { background: #ffb86b; } .who .them.here { background: #7fe0c3; }
      .who .me.talk { box-shadow: 0 0 0 4px #ffb86b55; } .who .them.talk { box-shadow: 0 0 0 4px #7fe0c355; }
      button, a { font: inherit; color: inherit; border: 0; cursor: pointer; text-decoration: none; }
      button:focus-visible, a:focus-visible { outline: 2px solid #dce6ff; outline-offset: 2px; }
      .mic { display: grid; place-items: center; width: 32px; height: 32px; border-radius: 50%; background: #4a2550; }
      .mic:hover { background: #5d3064; }
      .mic.off { background: #a8324a; }
      .mic .slash { display: none; } .mic.off .slash { display: block; }
      .talk-to { position: relative; }
      .count { position: absolute; top: -4px; right: -4px; min-width: 18px; padding: 0 5px; border-radius: 9px;
        background: #7fe0c3; color: #26102b; font-size: 12px; font-weight: 700; line-height: 18px; text-align: center; }
      .bubble { display: grid; place-items: center; width: 48px; height: 48px; border-radius: 50%; background: #26102bf0;
        box-shadow: 0 6px 24px #0007; transition: opacity .25s; }
      .bubble:hover { background: #4a2550; }
      .bubble svg { width: 22px; height: 22px; }
      .idle .bubble:not(.new) { opacity: .45; }
      .idle .chat:not(:focus-within) { opacity: .72; }
      .chat { display: flex; flex-direction: column; width: 300px; max-width: calc(100vw - 32px); height: 340px; max-height: calc(100vh - 170px);
        border-radius: 14px; background: #26102bf2; box-shadow: 0 6px 24px #0007; overflow: hidden; transition: opacity .25s; }
      .chat header { display: flex; align-items: center; gap: 4px; padding: 8px 8px 8px 14px; font-weight: 650; }
      .chat header span { flex: 1; }
      .chat header button { display: grid; place-items: center; width: 30px; height: 30px; border-radius: 8px; background: none; }
      .chat header button:hover { background: #4a2550; }
      .log { flex: 1; display: flex; flex-direction: column; gap: 6px; padding: 4px 12px 10px; overflow-y: auto; overscroll-behavior: contain;
        scrollbar-width: thin; scrollbar-color: #6d4a72 transparent; user-select: text; }
      .log p { margin: 0; max-width: 85%; padding: 6px 11px; border-radius: 12px; overflow-wrap: anywhere; white-space: pre-wrap; }
      .log p:first-of-type { margin-top: auto; }
      .log .me-says { align-self: flex-end; background: #6b3f2c; border-bottom-right-radius: 4px; }
      .log .them-says { align-self: flex-start; background: #1f5a50; border-bottom-left-radius: 4px; }
      .log .empty { margin: auto; background: none; color: #c9b3cd; text-align: center; }
      .chat footer { display: flex; gap: 6px; padding: 8px; }
      .chat input { flex: 1; min-width: 0; padding: 8px 11px; border: 1px solid #6d4a72; border-radius: 9px; background: #1b0a1f; color: inherit; font: inherit; }
      .chat input:focus { outline: 2px solid #dce6ff; outline-offset: -1px; }
      .chat input::placeholder { color: #b79fbb; }
      .chat .send { padding: 8px 12px; border-radius: 9px; background: #dce6ff; color: #26102b; font-weight: 650; }
      .preview { max-width: 280px; padding: 9px 13px; border-radius: 12px 12px 4px 12px; background: #1f5a50; box-shadow: 0 6px 24px #0007;
        text-align: left; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden; }
      .note { max-width: 320px; padding: 12px 14px; border-radius: 14px; }
      .note p { margin: 0; overflow-wrap: anywhere; }
      .note div { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
      .note a, .note button { padding: 6px 12px; border-radius: 8px; background: #4a2550; }
      .note a { background: #dce6ff; color: #26102b; font-weight: 600; }
      .toast { padding: 8px 14px; }
      .toast.acts { cursor: pointer; background: #dce6ff; color: #26102b; }
      [hidden] { display: none !important; }
      @media (prefers-reduced-motion: reduce) { * { transition: none !important; } }
    </style>
    <div class="root idle">
    <div class="wrap">
      <div class="bar">
        <span class="who"><i class="me"></i><i class="them"></i></span>
        <span class="status"></span>
        <button class="mic talk-to" type="button" aria-label="Chat" title="Chat (Alt+Y)">${CHAT_ICON}<b class="count" hidden></b></button>
        <button class="mic mute" type="button">
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">
            <rect x="5.5" y="1.5" width="5" height="8" rx="2.5"/><path d="M3 7.5a5 5 0 0 0 10 0M8 12.5v2"/><path class="slash" d="M2 2l12 12"/>
          </svg>
        </button>
      </div>
      <div class="note toast" role="status" hidden></div>
      <div class="note differ" hidden>
        <p></p>
        <div><a>Open the same</a><button class="anyway" type="button">Sync anyway</button><button class="close" type="button">Dismiss</button></div>
      </div>
    </div>
    <div class="dock">
      <section class="chat" aria-label="Chat" hidden>
        <header>
          <span>Chat</span>
          <button class="shrink" type="button" aria-label="Minimise" title="Minimise (Esc)"><svg width="14" height="14" viewBox="0 0 14 14" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M2 11h10"/></svg></button>
          <button class="hide" type="button" aria-label="Close chat" title="Close"><svg width="14" height="14" viewBox="0 0 14 14" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M2.5 2.5l9 9M11.5 2.5l-9 9"/></svg></button>
        </header>
        <div class="log" role="log"></div>
        <footer><input maxlength="1000" autocomplete="off" aria-label="Message"><button class="send" type="button">Send</button></footer>
      </section>
      <button class="preview" type="button" hidden></button>
      <button class="bubble talk-to" type="button" aria-label="Open chat" title="Open chat (Alt+Y)" hidden>${CHAT_ICON}<b class="count" hidden></b></button>
    </div>
    </div>`;
  const $ = (s) => ui.querySelector(s);

  let toastTimer;
  let idleTimer;
  let dismissed = '';

  let toastAction = null;

  function toast(text, action = null) {
    toastAction = action;
    $('.toast').classList.toggle('acts', !!action);
    $('.toast').textContent = text;
    $('.toast').hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => ($('.toast').hidden = true), action ? 8000 : 3500);
  }
  $('.toast').addEventListener('click', () => {
    toastAction?.();
    $('.toast').hidden = true;
  });

  function wake() {
    if (!wanted) return;
    $('.root').classList.remove('idle');
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => $('.root').classList.add('idle'), 2500);
  }

  const STATUS = {
    opening: 'Connecting',
    waiting: 'Waiting for your partner',
    full: 'Room is full',
    offline: 'No internet connection',
  };

  function render() {
    const visible = wanted && !!room;
    hostEl.style.display = visible ? 'block' : 'none';
    if (!visible) return;
    const linked = room.phase === 'linked';
    $('.me').className = `me here ${room.meTalking ? 'talk' : ''}`;
    $('.them').className = `them ${linked ? 'here' : ''} ${room.partnerTalking ? 'talk' : ''}`;
    $('.status').textContent = !linked
      ? STATUS[room.phase]
      : !room.partnerTalk
        ? 'Your partner turned voice off, you can chat'
        : room.partnerMuted
          ? 'Your partner is muted'
          : synced()
            ? 'In sync'
            : 'Your partner is here';
    $('.chat input').placeholder = linked ? 'Write a message' : 'You can write once your partner is here';
    $('.mute').hidden = !room.talk;
    $('.mute').classList.toggle('off', room.muted);
    $('.mute').setAttribute('aria-label', room.muted ? 'Unmute mic' : 'Mute mic');
    $('.mute').title = `${room.muted ? 'Unmute mic' : 'Mute mic'} (Alt+M)`;

    const theirs = partner();
    const differs = !!theirs && !sameContent() && dismissed !== pair() && (isActive || !media);
    $('.differ').hidden = !differs;
    if (differs) {
      $('.differ p').textContent = `Your partner opened: ${theirs.title}`;
      $('.differ a').href = theirs.url;
      $('.anyway').hidden = !media;
    }
  }

  $('.mute').addEventListener('click', () => port?.postMessage({ t: 'mute' }));
  $('.anyway').addEventListener('click', () => force(true));
  $('.close').addEventListener('click', () => {
    dismissed = pair();
    render();
  });
  // -------------------------------------------------------------- chat
  // open: window is open, min: icon at the bottom right, closed: hidden (comes back from the top bar or with Alt+Y)

  let chatState = 'min';
  let unread = 0;
  let previewTimer;
  let focusBefore = null;
  const chatInput = $('.chat input');
  const log = $('.log');

  function showChat(state) {
    chatState = state;
    $('.chat').hidden = state !== 'open';
    $('.bubble').hidden = state !== 'min';
    if (state === 'open') {
      unread = 0;
      $('.preview').hidden = true;
      log.scrollTop = log.scrollHeight;
    }
    for (const el of ui.querySelectorAll('.count')) {
      el.hidden = !unread;
      el.textContent = unread > 9 ? '9+' : unread;
    }
    $('.bubble').classList.toggle('new', unread > 0);
  }

  function setChat(state) {
    const hadFocus = document.activeElement === hostEl;
    showChat(state);
    chrome.storage.local.set({ chat: state });
    if (state === 'open') {
      if (!hadFocus) focusBefore = document.activeElement;
      chatInput.focus({ preventScroll: true });
    } else if (hadFocus) {
      // Give the keyboard back to the player.
      ui.activeElement?.blur();
      if (focusBefore?.isConnected) focusBefore.focus({ preventScroll: true });
    }
  }

  function onChat({ entries, history }) {
    if (history) log.replaceChildren();
    log.querySelector('.empty')?.remove();
    for (const { from, text } of entries) {
      const p = document.createElement('p');
      p.className = from === 'me' ? 'me-says' : 'them-says';
      p.textContent = text;
      log.append(p);
    }
    while (log.children.length > 200) log.firstChild.remove();
    if (!log.children.length) {
      const p = document.createElement('p');
      p.className = 'empty';
      p.textContent = 'No messages yet. They are erased when you leave the room.';
      log.append(p);
    }
    log.scrollTop = log.scrollHeight;
    const last = entries.at(-1);
    if (history || last?.from !== 'them' || chatState === 'open') return;
    unread++;
    showChat(chatState);
    $('.preview').textContent = last.text;
    $('.preview').hidden = false;
    clearTimeout(previewTimer);
    previewTimer = setTimeout(() => ($('.preview').hidden = true), 7000);
  }

  function sendChat() {
    const text = chatInput.value.trim();
    if (!text) return;
    if (room?.phase !== 'linked') {
      toast('You can write once your partner is here');
      return;
    }
    port.postMessage({ t: 'chat', text });
    chatInput.value = '';
  }

  for (const el of [$('.bubble'), $('.preview')]) el.addEventListener('click', () => setChat('open'));
  $('.bar .talk-to').addEventListener('click', () => setChat(chatState === 'open' ? 'min' : 'open'));
  $('.shrink').addEventListener('click', () => setChat('min'));
  $('.hide').addEventListener('click', () => setChat('closed'));
  $('.send').addEventListener('click', () => {
    sendChat();
    chatInput.focus({ preventScroll: true });
  });

  // While typing, space must not pause the film and "f" must not toggle full screen: keys never reach the page.
  function onKey(e) {
    if (!wanted || !room) return;
    const down = e.type === 'keydown';
    if (down && e.altKey && !e.ctrlKey && !e.metaKey && e.key?.toLowerCase() === 'y') {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat) setChat(ui.activeElement === chatInput ? 'min' : 'open');
      return;
    }
    if (document.activeElement !== hostEl) return;
    e.stopImmediatePropagation();
    if (!down || e.isComposing) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      setChat(chatState === 'open' ? 'min' : chatState);
    } else if (e.key === 'Enter' && ui.activeElement === chatInput) {
      e.preventDefault();
      sendChat();
    }
  }
  for (const type of ['keydown', 'keypress', 'keyup']) window.addEventListener(type, onKey, true);

  // Keep focus on the player when a button is clicked; otherwise the next space triggers the button, not the film.
  ui.addEventListener('mousedown', (e) => {
    if (!e.target.closest('input, .log')) e.preventDefault();
  });
  // Clicking the bar or the chat must not pause the film.
  for (const type of ['click', 'dblclick', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'wheel', 'contextmenu', 'input', 'paste']) {
    hostEl.addEventListener(type, (e) => e.stopPropagation(), { passive: true });
  }
  document.addEventListener('pointermove', wake, { passive: true, capture: true });

  function mount() {
    const full = document.fullscreenElement;
    (full && full.tagName !== 'VIDEO' ? full : document.documentElement).append(hostEl);
    log.scrollTop = log.scrollHeight;
  }
  document.addEventListener('fullscreenchange', mount);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, { once: true });
  else mount();

  // -------------------------------------------------------------- room connection

  function onRoom(msg) {
    const before = room;
    const wasSynced = synced();
    room = msg.room;
    isActive = msg.active;
    if (before?.phase === 'linked' && room.phase !== 'linked') {
      toast('Your partner lost connection');
      partnerBusy = null;
    } else if (before && before.phase !== 'linked' && room.phase === 'linked') toast('Your partner joined');
    if (room.mediaSeq !== mediaSeq || (!wasSynced && synced())) {
      mediaSeq = room.mediaSeq;
      partnerBusy = null;
      ignoreBusy = false;
      join();
    }
    duck(duckOn && isActive && room.partnerTalking);
    render();
  }

  // Tell the user when the partner adds a film to the wish list.
  async function wishNews({ oldValue, newValue }) {
    if (!room || document.visibilityState !== 'visible') return;
    const { wish } = await chrome.storage.local.get('wish');
    const fresh = wishlist
      .merge(wish, newValue)
      .filter((f) => f.theirs && !(oldValue?.items[f.id]?.at >= newValue.items[f.id].at));
    if (!fresh.length) return;
    const [f] = fresh;
    const text =
      fresh.length > 1
        ? `Your partner added ${fresh.length} films to the wish list`
        : f.mine
          ? `You both want: ${f.title}`
          : `Your partner added: ${f.title}`;
    toast(text, () => chrome.runtime.sendMessage({ t: 'show-list' }));
  }

  function dropPort() {
    port?.disconnect();
    port = null;
    room = null;
    isActive = false;
    mediaSeq = 0;
    duck(false);
    render();
  }

  function connect() {
    if (port || !wanted || !chrome.runtime?.id) return;
    port = chrome.runtime.connect({ name: 'tab' });
    port.onMessage.addListener((msg) => {
      if (msg.t === 'room') onRoom(msg);
      else if (msg.t === 'sync') onSync(msg.m, msg.lat);
      else if (msg.t === 'chat') onChat(msg);
    });
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      dropPort();
      setTimeout(connect, 2000);
    });
    if (video && document.visibilityState === 'visible') claimTab();
    wake();
  }

  function setWanted(on) {
    wanted = on;
    if (on) connect();
    else {
      if (held) {
        held = false;
        video?.play()?.catch(() => {});
      }
      dropPort();
    }
  }

  async function start() {
    if (!chrome.runtime?.id) return;
    const s = await chrome.storage.local.get(['active', 'duck', 'chat']);
    showChat(s.chat || 'min');
    duckOn = s.duck ?? true;
    setWanted(!!s.active);
  }
  start();

  // When you move to another page Chrome may freeze and keep this one, which cuts the connection.
  // On the back button the page reconnects as if freshly opened; otherwise it would impose its old position on the partner.
  window.addEventListener('pagehide', (e) => {
    if (!e.persisted) return;
    wanted = false;
    dropPort();
  });
  window.addEventListener('pageshow', (e) => {
    if (!e.persisted) return;
    attach(null);
    start();
  });
  chrome.storage.onChanged.addListener((c) => {
    if (c.duck) duckOn = c.duck.newValue;
    if (c.chat && c.chat.newValue !== chatState) showChat(c.chat.newValue);
    if (c.active) setWanted(!!c.active.newValue);
    if (c.partnerWish?.newValue) wishNews(c.partnerWish);
  });
  setInterval(tick, 250);
})();
