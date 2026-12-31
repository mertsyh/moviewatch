// Oda: iki kişi arasındaki bağlantı, mikrofon ve ses burada.
//
// Aynı koda giren iki kişi "a" ve "b" yerlerinden birini alır. b her zaman a'yı arar;
// bağlantı koparsa b tekrar arar. Üçüncü biri giremez, çünkü iki yer de doludur.

const query = new URLSearchParams(location.search);
const code = query.get('code');
const idOf = (slot) => `mwatch-${code}-${slot}`;
const other = (slot) => (slot === 'a' ? 'b' : 'a');

const iceServers = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];
if (query.get('turn')) {
  iceServers.push({
    urls: query.get('turn').split(/[\s,]+/).filter(Boolean),
    username: query.get('turnUser'),
    credential: query.get('turnPass'),
  });
}

const room = {
  phase: 'opening', // opening | waiting | linked | full | offline
  slot: null,
  talk: query.get('talk') !== '0', // sesli konuşma açık mı; kapalıysa yalnızca yazışılır
  mic: 'ok', // ok | missing | off
  muted: false,
  voice: Number(query.get('voice')),
  meTalking: false,
  partnerTalking: false,
  partnerMuted: false,
  partnerTalk: true,
  partnerMedia: null,
  mediaSeq: 0, // partnerin videosu her (yeniden) açıldığında artar
  failedDials: 0,
};

const voiceEl = document.getElementById('voice');
voiceEl.volume = room.voice / 100;
voiceEl.muted = !room.talk;

// ---------------------------------------------------------------- sekmeler ve popup

const tabs = new Map(); // port -> media
const popups = new Set();
let activeTab = null; // eşitlenen sekme

function publishRoom() {
  for (const port of tabs.keys()) port.postMessage({ t: 'room', room, active: port === activeTab });
  const media = tabs.get(activeTab) || null;
  for (const port of popups) port.postMessage({ t: 'room', room, media });
  const badge = room.muted && room.talk ? 'muted' : room.phase === 'linked' ? 'linked' : 'waiting';
  if (badge !== publishRoom.badge) {
    publishRoom.badge = badge;
    chrome.runtime.sendMessage({ t: 'badge', name: badge }).catch(() => {});
  }
}

function set(changes) {
  if (Object.entries(changes).every(([k, v]) => room[k] === v)) return;
  Object.assign(room, changes);
  publishRoom();
}

function setTabMedia(port, media) {
  tabs.set(port, media);
  if (media) activeTab = port;
  else if (activeTab === port) activeTab = null;
  else return;
  sendMyMedia();
  publishRoom();
}

const sendMyMedia = () => toPartner({ t: 'media', media: tabs.get(activeTab) || null });

function setMuted(muted) {
  if (!room.talk) return;
  micStream?.getAudioTracks().forEach((t) => (t.enabled = !muted));
  toPartner({ t: 'muted', on: muted });
  set({ muted });
}

function setTalk(talk) {
  if (talk === room.talk) return;
  voiceEl.muted = !talk;
  set({ talk });
  toPartner({ t: 'talk', on: talk });
  openMic();
}

// Yazışma yalnızca bu odanın belleğinde durur; odadan çıkınca silinir.
const chat = [];

function addChat(from, text) {
  const clean = typeof text === 'string' ? text.trim().slice(0, 1000) : '';
  if (!clean) return;
  const entry = { from, text: clean };
  chat.push(entry);
  if (chat.length > 200) chat.shift();
  for (const port of tabs.keys()) port.postMessage({ t: 'chat', entries: [entry] });
  if (from === 'me') toPartner({ t: 'chat', text: clean });
}

// İstek listesi: her değişiklikte bütün liste gider; biri çevrimdışıyken eklenenler de böylece ulaşır.
// PeerJS 16 KB'tan büyük mesajı göndermediği için liste parçalara bölünür.
async function sendWish() {
  if (!conn) return;
  const wish = await chrome.runtime.sendMessage({ t: 'wish-get' }).catch(() => null);
  if (!wish) return;
  let part = [];
  let size = 0;
  let first = true;
  const flush = (last) => {
    toPartner({ t: 'wish', first, last, rows: part });
    part = [];
    size = 0;
    first = false;
  };
  for (const row of [...Object.values(wish.items), ...Object.entries(wish.gone)]) {
    const bytes = new TextEncoder().encode(JSON.stringify(row)).length + 1;
    if (size + bytes > 12000) flush(false);
    part.push(row);
    size += bytes;
  }
  flush(true);
}

let wishRows = null; // partnerden gelmekte olan liste

function onWish({ first, last, rows }) {
  if (first) wishRows = [];
  if (!wishRows || !Array.isArray(rows) || wishRows.length > 5000) return;
  wishRows.push(...rows);
  if (!last) return;
  chrome.runtime.sendMessage({ t: 'wish-in', rows: wishRows }).catch(() => {});
  wishRows = null;
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name === 'popup') {
    popups.add(port);
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      popups.delete(port);
    });
  } else {
    tabs.set(port, null);
    port.postMessage({ t: 'chat', entries: chat, history: true });
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError; // okunmazsa Chrome "Hatalar" sayfasına yazıyor
      tabs.delete(port); // önce sil: kapanmış porta mesaj atmak hata verir
      if (activeTab !== port) return;
      activeTab = null;
      sendMyMedia();
      publishRoom();
    });
  }
  port.onMessage.addListener((msg) => {
    if (msg.t === 'media') setTabMedia(port, msg.media);
    else if (msg.t === 'sync' && port === activeTab) toPartner(msg);
    else if (msg.t === 'mute') setMuted(!room.muted);
    else if (msg.t === 'talk') setTalk(msg.on);
    else if (msg.t === 'chat' && conn?.open) addChat('me', msg.text);
    else if (msg.t === 'voice') {
      voiceEl.volume = msg.value / 100;
      set({ voice: msg.value });
    }
  });
  publishRoom();
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.t === 'toggle-mute') setMuted(!room.muted);
  else if (msg?.t === 'wish-out') sendWish();
  else if (msg?.t === 'talk') setTalk(msg.on);
});

// ---------------------------------------------------------------- mikrofon

const audio = new AudioContext();
let micStream = null;
let micMeter = null;
let voiceMeter = null;

function meter(stream) {
  const source = audio.createMediaStreamSource(stream);
  const analyser = audio.createAnalyser();
  analyser.fftSize = 8192; // yaklaşık 170 ms; 100 ms'de bir bakıldığı için arada ses kaçmaz
  source.connect(analyser);
  const samples = new Float32Array(analyser.fftSize);
  let loudUntil = 0;
  return {
    talking() {
      analyser.getFloatTimeDomainData(samples);
      let sum = 0;
      for (const s of samples) sum += s * s;
      if (Math.sqrt(sum / samples.length) > 0.015) loudUntil = performance.now() + 900;
      return performance.now() < loudUntil;
    },
    stop: () => source.disconnect(),
  };
}

let micTurn = 0;

async function openMic() {
  const turn = ++micTurn;
  let stream = null;
  if (room.talk) {
    stream = await navigator.mediaDevices
      .getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
      .catch(() => null);
    if (turn !== micTurn) return stream?.getTracks().forEach((t) => t.stop()); // bu arada ayar değişti
  }
  const mic = stream ? 'ok' : room.talk ? 'missing' : 'off';
  // Mikrofon yoksa sessiz bir hat gönder ki bağlantı kurulsun ve partner duyulabilsin.
  stream ??= audio.createMediaStreamDestination().stream;
  const previous = micStream;
  micStream = stream;
  micMeter?.stop();
  micMeter = meter(stream);
  const [track] = stream.getAudioTracks();
  track.enabled = !room.muted;
  await call?.peerConnection
    ?.getSenders()
    .find((s) => s.track?.kind === 'audio')
    ?.replaceTrack(track);
  previous?.getTracks().forEach((t) => t.stop());
  set({ mic });
}

// Kulaklık takılıp çıkarılınca yeni varsayılan mikrofona geç.
let deviceTimer;
navigator.mediaDevices.addEventListener('devicechange', () => {
  clearTimeout(deviceTimer);
  deviceTimer = setTimeout(openMic, 800);
});

// ---------------------------------------------------------------- bağlantı

let peer = null;
let conn = null; // açık veri kanalı
let dialing = null; // henüz açılmamış arama
let call = null;
let dialAt = 0;
let callAt = 0;
let claimAt = 0;
let reconnectAt = 0;
let askedAt = 0; // buluşma sunucusuna son başvuru
let lastSeen = 0;
let rtt = 0;

const now = () => performance.now();

function claim(slot) {
  peer?.destroy();
  claimAt = 0;
  askedAt = now();
  const p = (peer = new Peer(idOf(slot), { config: { iceServers }, debug: 0 }));

  p.on('open', () => {
    if (p !== peer) return;
    set({ slot, phase: conn ? 'linked' : 'waiting' });
    dialAt = 0;
  });

  p.on('connection', (c) => {
    if (c.peer !== idOf(other(slot))) return c.close();
    c.on('open', () => link(c));
    setTimeout(() => p === peer && !c.open && !conn && set({ failedDials: room.failedDials + 1 }), DIAL_TIMEOUT);
  });

  p.on('call', (c) => {
    if (c.peer !== idOf(other(slot))) return c.close();
    c.answer(micStream);
    useCall(c);
  });

  p.on('error', (err) => {
    if (p !== peer) return;
    if (err.type === 'unavailable-id') {
      if (conn) return;
      if (slot === 'a') return claim('b');
      // İki yer de dolu: ya oda dolu ya da eski bağlantımız sunucudan henüz düşmedi.
      claimAt = now() + 3000;
      if (++claim.fullCount >= 4) set({ phase: 'full' });
    } else if (err.type === 'peer-unavailable') {
      dialing = null;
      dialAt = now() + 1000;
    } else if (!conn) {
      if (['network', 'server-error', 'socket-error', 'socket-closed'].includes(err.type)) set({ phase: 'offline' });
      if (p.destroyed) claimAt = now() + 3000;
    }
  });
}
claim.fullCount = 0;

// Partner odada ama arama bu sürede açılmadıysa ağlar birbirine ulaşamıyor demektir.
const DIAL_TIMEOUT = 20000;

function dial() {
  if (dialing) {
    dialing.close();
    set({ failedDials: room.failedDials + 1 });
  }
  dialAt = now() + DIAL_TIMEOUT;
  const c = (dialing = peer.connect(idOf('a'), { reliable: true, serialization: 'json' }));
  c?.on('open', () => link(c));
}

function link(c) {
  if (conn && conn !== c) {
    const old = conn;
    conn = null;
    old.close();
  }
  conn = c;
  dialing = null;
  lastSeen = now();
  claim.fullCount = 0;
  c.on('data', (msg) => conn === c && fromPartner(msg));
  c.on('close', () => conn === c && unlink());
  set({ phase: 'linked', failedDials: 0 });
  toPartner({ t: 'muted', on: room.muted });
  toPartner({ t: 'talk', on: room.talk });
  sendMyMedia();
  sendWish();
  if (room.slot === 'b') startCall();
}

function unlink() {
  const c = conn;
  conn = null;
  c?.close();
  call?.close();
  call = null;
  voiceMeter?.stop();
  voiceMeter = null;
  voiceEl.srcObject = null;
  dialAt = now() + 500;
  set({ phase: 'waiting', partnerMedia: null, partnerTalking: false, partnerMuted: false, partnerTalk: true });
}

function startCall() {
  callAt = now();
  useCall(peer.call(idOf('a'), micStream));
}

function useCall(c) {
  if (!c) return;
  if (call && call !== c) call.close();
  call = c;
  c.on('stream', (stream) => {
    if (call !== c) return;
    voiceEl.srcObject = stream;
    voiceEl.play().catch(() => {});
    voiceMeter?.stop();
    voiceMeter = meter(stream);
  });
  c.on('close', () => {
    if (call === c) call = null;
  });
}

function toPartner(msg) {
  if (conn?.open) conn.send(msg);
}

function fromPartner(msg) {
  lastSeen = now();
  if (!msg || typeof msg !== 'object') return;
  if (msg.t === 'ping') toPartner({ t: 'pong', at: msg.at });
  else if (msg.t === 'pong') {
    const sample = now() - msg.at;
    if (sample >= 0) rtt = rtt ? rtt * 0.7 + sample * 0.3 : sample;
  } else if (msg.t === 'muted') set({ partnerMuted: !!msg.on });
  else if (msg.t === 'talk') set({ partnerTalk: !!msg.on });
  else if (msg.t === 'chat') addChat('them', msg.text);
  else if (msg.t === 'wish') onWish(msg);
  else if (msg.t === 'media') set({ partnerMedia: cleanMedia(msg.media), mediaSeq: room.mediaSeq + 1 });
  else if (msg.t === 'sync') activeTab?.postMessage({ t: 'sync', m: msg.m, lat: rtt / 2000 });
}

// Partnerden gelen adres tıklanabilir oluyor; yalnızca desteklenen sitelere izin ver.
// (chrome.runtime.getManifest offscreen sayfalarında yok, o yüzden dosyadan okunuyor.)
let allowedSites = [];

async function loadAllowedSites() {
  const manifest = await (await fetch('manifest.json')).json();
  allowedSites = manifest.host_permissions.map((p) => p.match(/^(\w+):\/\/(?:\*\.)?([^/]+)/).slice(1));
}

function cleanMedia(m) {
  if (!m || typeof m !== 'object') return null;
  let url;
  try {
    url = new URL(m.url);
  } catch {
    return null;
  }
  const ok = allowedSites.some(
    ([scheme, host]) =>
      url.protocol === `${scheme}:` && (url.hostname === host || url.hostname.endsWith(`.${host}`)),
  );
  return ok ? { key: String(m.key).slice(0, 300), title: String(m.title).slice(0, 120), url: url.href } : null;
}

// ---------------------------------------------------------------- saat

let ticks = 0;

function tick() {
  set({
    meTalking: !room.muted && room.mic === 'ok' && !!micMeter?.talking(),
    partnerTalking: room.talk && !!voiceMeter?.talking(),
  });
  if (++ticks % 10) return;

  // Saniyede bir: bağlantıyı ayakta tut.
  const t = now();
  if (conn) {
    if (t - lastSeen > 9000) return unlink();
    toPartner({ t: 'ping', at: t });
    if (room.slot === 'b' && !voiceEl.srcObject && t - callAt > 8000) startCall();
  } else if (claimAt) {
    if (t > claimAt) claim('a');
  } else if (peer?.open && room.slot === 'b' && t > dialAt) {
    dial();
  } else if (peer && !peer.open && !peer.disconnected && t - askedAt > 10000) {
    set({ phase: 'offline' }); // sunucu ne kabul etti ne reddetti; baştan dene
    claim('a');
  }
  if (peer?.disconnected && !peer.destroyed && t > reconnectAt) {
    reconnectAt = t + 3000;
    askedAt = t;
    peer.reconnect();
  }
}

(async () => {
  await Promise.all([openMic(), loadAllowedSites()]);
  audio.resume();
  claim('a');
  new Worker('ticker.js').onmessage = tick;
})();
