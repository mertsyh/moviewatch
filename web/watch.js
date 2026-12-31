// Siteye gömülü YouTube oynatıcısı ve iki tarafı aynı anda tutan mantık.
// Kurallar eklentideki content.js ile aynı: ortak durum {playing, time, rate, v, by}, büyük v kazanır.

const now = () => performance.now() / 1000;
const PLAYING = 1;
const PAUSED = 2;
const BUFFERING = 3;
const UNSTARTED = -1;
const ENDED = 0;

let api = null;
function loadApi() {
  api ??= new Promise((resolve, reject) => {
    window.onYouTubeIframeAPIReady = () => resolve(window.YT);
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.onerror = () => {
      api = null;
      reject(new Error('YouTube yüklenemedi'));
    };
    document.head.append(script);
  });
  return api;
}

export function videoId(text) {
  const value = text.trim();
  if (/^[\w-]{11}$/.test(value)) return value;
  let url;
  try {
    url = new URL(/^https?:\/\//.test(value) ? value : `https://${value}`);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^(www|m|music)\./, '');
  const id =
    host === 'youtu.be'
      ? url.pathname.slice(1)
      : host === 'youtube.com'
        ? url.searchParams.get('v') || url.pathname.match(/^\/(?:shorts|live|embed)\/([^/]+)/)?.[1]
        : null;
  return /^[\w-]{11}$/.test(id || '') ? id : null;
}

export const keyOf = (id) => `youtube.com:${id}`;

const clock = (s) => {
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(h ? 2 : 1, '0');
  return `${h ? `${h}:` : ''}${mm}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
};

export function createWatch({ room, toast, onOpen }) {
  let player = null;
  let ready = false;
  let id = null;
  let pick = { v: 0, by: 'a' }; // hangi videonun açık olacağına en son kim karar verdi
  let attachedAt = 0;

  let shared = null;
  let frozen = false;
  let joinUntil = 0;
  let settleUntil = 0; // kendi verdiğimiz komut yerine oturana kadar kullanıcı hareketi arama
  let odd = 0;
  let busy = null;
  let stallSince = 0;
  let partnerBusy = null;
  let partnerBusyAt = 0;
  let ignoreBusy = false;
  let waitUntil = 0;
  let held = false;
  let heldAt = 0;
  let strikes = 0;
  let beatAt = 0;
  let forced = '';

  const st = () => player.getPlayerState();
  const time = () => player.getCurrentTime() || 0;
  const partner = () => (room.state.phase === 'linked' ? room.state.partnerMedia : null);
  const pair = () => [id && keyOf(id), partner()?.key].sort().join(' | ');
  const synced = () => !!attachedAt && !!partner() && (partner().key === keyOf(id) || forced === pair());
  const send = (m) => synced() && room.send({ t: 'sync', m });

  function announce() {
    const title = (ready && attachedAt && player.getVideoData?.()?.title) || 'YouTube videosu';
    const media = id && { key: keyOf(id), title, url: `https://www.youtube.com/watch?v=${id}`, pick };
    room.send({ t: 'media', media });
  }

  function reset() {
    attachedAt = joinUntil = settleUntil = odd = stallSince = waitUntil = strikes = 0;
    shared = busy = null;
    frozen = held = false;
  }

  async function load(nextId, nextPick) {
    id = nextId;
    pick = nextPick;
    reset();
    onOpen(id);
    announce();
    if (player) {
      if (ready) player.loadVideoById(id);
      return;
    }
    player = {}; // yüklenirken ikinci kez kurma
    let YT;
    try {
      YT = await loadApi();
    } catch {
      player = null;
      toast('YouTube yüklenemedi, internetini kontrol edip tekrar dene');
      return close();
    }
    const first = id;
    player = new YT.Player('player', {
      width: '100%',
      height: '100%',
      videoId: first,
      playerVars: { autoplay: 1, playsinline: 1, rel: 0, fs: 0, hl: 'tr' },
      events: {
        onReady() {
          ready = true;
          if (id && id !== first) player.loadVideoById(id);
          else if (!id) player.stopVideo();
        },
        onError(e) {
          const blocked = e.data === 101 || e.data === 150;
          toast(blocked ? 'Bu videonun sahibi başka sitelerde açılmasına izin vermemiş' : 'Bu video açılamadı');
          close();
        },
      },
    });
  }

  function close() {
    id = null;
    reset();
    if (ready) player.stopVideo();
    onOpen(null);
    announce();
  }

  // -------------------------------------------------------------- ortak saat

  const projected = () => shared.time + (shared.playing && !frozen ? (now() - shared.at) * shared.rate : 0);

  function freeze(on) {
    if (on === frozen) return;
    shared.time = projected();
    shared.at = now();
    frozen = on;
  }

  // Oynatıcının durumu kullanıcının ne istediğini gösteriyor mu? Yüklenirken eski istek geçerli.
  function wants() {
    if (held) return shared.playing;
    const s = st();
    if (s === PLAYING) return true;
    if (s === BUFFERING || s === UNSTARTED) return shared ? shared.playing : s === BUFFERING;
    return false;
  }

  const snapshot = (v) => ({
    playing: wants(),
    time: time(),
    rate: player.getPlaybackRate() || 1,
    v,
    by: room.state.slot || 'a',
    at: now(),
  });

  const message = (t) => ({
    t,
    playing: shared.playing,
    time: time(),
    rate: shared.rate,
    v: shared.v,
    by: shared.by,
    busy,
    moving: st() === PLAYING && now() > settleUntil,
  });

  function reconcile() {
    settleUntil = now() + 4;
    if (Math.abs((player.getPlaybackRate() || 1) - shared.rate) > 0.01) player.setPlaybackRate(shared.rate);
    const target = projected();
    if (Math.abs(time() - target) > 0.5) player.seekTo(target, true);
    if (!shared.playing) {
      held = false;
      player.pauseVideo();
    } else if (!held) player.playVideo();
  }

  // -------------------------------------------------------------- partnerden gelenler

  const newer = (m, than) => m.v > than.v || (m.v === than.v && m.by < than.by);

  function adopt(m, lat) {
    const before = shared && { playing: shared.playing, time: projected() };
    const joining = joinUntil > 0;
    joinUntil = waitUntil = odd = 0;
    shared = {
      playing: !!m.playing,
      time: m.time + (m.moving ? lat : 0),
      rate: Math.min(2, Math.max(0.25, Number(m.rate) || 1)),
      v: m.v,
      by: m.by === 'a' ? 'a' : 'b',
      at: now(),
    };
    reconcile();
    if (joining || !before) toast('Partnerinle eşitlendin');
    else if (before.playing !== shared.playing) toast(shared.playing ? 'Partnerin devam ettirdi' : 'Partnerin durdurdu');
    else if (Math.abs(before.time - shared.time) > 1.5) toast(`Partnerin ${clock(shared.time)} noktasına geçti`);
  }

  function setPartnerBusy(value) {
    if (!value) ignoreBusy = false;
    if (ignoreBusy || value === partnerBusy) return;
    partnerBusy = value;
    partnerBusyAt = now();
    if (value && shared?.playing) {
      toast(value === 'ad' ? 'Partnerinde reklam var, bekliyoruz' : 'Partnerinin videosu yükleniyor, bekliyoruz');
    }
  }

  // Öndeki taraf fark kadar bekler; böylece kimse sahne kaçırmaz.
  function correctDrift(m, lat) {
    const calm = m.moving && st() === PLAYING && !busy && !held && now() > settleUntil;
    const ahead = calm ? time() - (m.time + lat * shared.rate) : 0;
    strikes = ahead > 0.45 ? strikes + 1 : 0;
    if (strikes < 2) return;
    strikes = 0;
    if (ahead < 8) waitUntil = now() + ahead / shared.rate;
    else {
      shared.time = m.time + lat;
      shared.at = now();
      reconcile();
    }
  }

  function lead() {
    joinUntil = 0;
    shared ??= snapshot(0);
    send(message('state'));
  }

  function onSync(m, lat) {
    if (!m || typeof m !== 'object') return;
    if (m.t === 'force') {
      if (m.pair === pair()) {
        forced = m.pair;
        join();
      }
      return;
    }
    if (!synced()) return;
    if (m.t === 'join') {
      // Yalnızca b sorar, a karar verir: videoyu daha önce açmış olanın durumu geçerli.
      if (now() - attachedAt >= m.age) lead();
      else send({ t: 'you-lead' });
    } else if (m.t === 'you-lead') lead();
    else if (m.t === 'state' || m.t === 'beat') {
      if (!Number.isFinite(m.time) || !Number.isFinite(m.v)) return;
      setPartnerBusy(m.busy === 'ad' || m.busy === 'buffer' ? m.busy : null);
      if (m.t === 'state' && joinUntil) adopt(m, lat);
      else if (!shared || joinUntil) return;
      else if (newer(m, shared)) adopt(m, lat);
      else if (m.t === 'beat' && m.v === shared.v) correctDrift(m, lat);
    }
  }

  function join() {
    if (!synced()) return;
    joinUntil = now() + 2.5;
    partnerBusy = null;
    ignoreBusy = false;
    if (room.state.slot === 'b') send({ t: 'join', age: now() - attachedAt });
  }

  function onMedia(media) {
    const theirs = media?.key.match(/^(?:m\.|music\.)?youtube\.com:([\w-]{11})$/)?.[1];
    // Partner başka video seçtiyse biz de açarız. İkimiz aynı anda seçtiysek büyük v kazanır.
    if (theirs && theirs !== id && (!id || !media.pick || newer(media.pick, pick))) {
      toast('Partnerin bir video açtı');
      load(theirs, media.pick || pick);
      return;
    }
    if (!media && id && !attachedAt) return;
    join();
  }

  // -------------------------------------------------------------- oynatıcıyı izle

  function tick() {
    if (!ready || !id) return;
    const t = now();
    if (!attachedAt) {
      if (!(player.getDuration() > 0) || player.getVideoData()?.video_id !== id) return;
      attachedAt = t;
      announce();
      join();
      return;
    }
    if (joinUntil) {
      if (t < joinUntil) return;
      joinUntil = 0;
    }
    shared ??= snapshot(0);
    const s = st();

    // Biz mi bekletiyoruz?
    const stalled = shared.playing && !held && (s === BUFFERING || s === UNSTARTED);
    stallSince = stalled ? stallSince || t : 0;
    const nextBusy = stallSince && t - stallSince > 0.6 ? 'buffer' : null;
    if (nextBusy !== busy) {
      busy = nextBusy;
      send(message('beat'));
    }

    // Partneri mi bekliyoruz?
    const patience = partnerBusy === 'ad' ? 240 : 30;
    const hold = synced() && shared.playing && ((partnerBusy && t - partnerBusyAt < patience) || t < waitUntil);
    if (hold && !held) {
      held = true;
      heldAt = t;
      player.pauseVideo();
    } else if (!hold && held) {
      held = false;
      settleUntil = t + 4;
      if (shared.playing) player.playVideo();
    }
    freeze(!!busy || held);

    // Kullanıcı bir şey yaptı mı? Komutumuz oturduktan sonra üç kez üst üste farklıysa evet.
    const rate = player.getPlaybackRate() || 1;
    const off =
      wants() !== shared.playing || Math.abs(time() - projected()) > 1.5 || Math.abs(rate - shared.rate) > 0.01;
    if (t < settleUntil) {
      if (!off && s !== BUFFERING && s !== UNSTARTED) settleUntil = 0;
      odd = 0;
    } else if (held && s === PLAYING && t - heldAt > 1) {
      // Beklerken oynat'a basıldı: partneri bekleme.
      held = false;
      ignoreBusy = true;
      partnerBusy = null;
      waitUntil = 0;
    } else if (off && s !== ENDED) {
      if (++odd >= 3) {
        odd = 0;
        shared = snapshot(shared.v + 1);
        waitUntil = 0;
        send(message('state'));
      }
    } else odd = 0;

    if (t - beatAt > 1.5) {
      beatAt = t;
      if (s === PLAYING && !frozen && !odd && t > settleUntil) {
        shared.time = time();
        shared.at = t;
      }
      send(message('beat'));
    }
  }

  // -------------------------------------------------------------- partner konuşurken videoyu kıs

  let ducked = null;
  function duck(on) {
    if (!ready || on === !!ducked) return;
    if (on) {
      const from = player.getVolume();
      ducked = { from, to: Math.round(from * 0.35) };
      player.setVolume(ducked.to);
    } else {
      // Bu arada kullanıcı sesi değiştirdiyse onun ayarı kalsın.
      if (Math.abs(player.getVolume() - ducked.to) <= 1) player.setVolume(ducked.from);
      ducked = null;
    }
  }

  return {
    get id() {
      return id;
    },
    get synced() {
      return synced();
    },
    open: (nextId) =>
      load(nextId, { v: Math.max(pick.v, partner()?.pick?.v || 0) + 1, by: room.state.slot || 'a' }),
    close,
    announce,
    onMedia,
    onSync,
    tick,
    duck,
    destroy() {
      id = null;
      if (!ready) return;
      player.destroy();
      ready = false;
      player = null;
    },
  };
}
