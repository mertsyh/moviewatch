// The connection, voice and messages between two people. Speaks the same language as offscreen.js in the extension:
// one side can use the extension and the other the site. If you change the message format, change both.
//
// Two people entering the same code each take one of the places "a" and "b"; b always calls a.

const ICE = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];
// If your networks can't connect directly, add a TURN server here:
// ICE.push({ urls: 'turn:example.com:3478', username: '...', credential: '...' });

const DIAL_TIMEOUT = 20000;
const SITES = ['youtube.com', 'netflix.com', 'primevideo.com', 'amazon.com', 'amazon.com.tr', 'disneyplus.com',
  'hbomax.com', 'max.com', 'mubi.com', 'tabii.com', 'exxen.com', 'gain.tv', 'crunchyroll.com'];

const now = () => performance.now();
const other = (slot) => (slot === 'a' ? 'b' : 'a');

// The partner's address becomes clickable, so allow known sites only.
function cleanMedia(m) {
  if (!m || typeof m !== 'object') return null;
  let url;
  try {
    url = new URL(m.url);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || !SITES.some((s) => url.hostname === s || url.hostname.endsWith(`.${s}`))) return null;
  const pick = Number.isFinite(m.pick?.v) ? { v: m.pick.v, by: m.pick.by === 'a' ? 'a' : 'b' } : null;
  return { key: String(m.key).slice(0, 300), title: String(m.title).slice(0, 120), url: url.href, pick };
}

export function createRoom({ code, talk, voice, voiceEl, on }) {
  const idOf = (slot) => `mwatch-${code}-${slot}`;
  const state = {
    phase: 'opening', // opening | waiting | linked | full | offline
    slot: null,
    talk, // is voice on
    mic: 'off', // ok | missing | off
    muted: false,
    voice,
    meTalking: false,
    partnerTalking: false,
    partnerMuted: false,
    partnerTalk: true,
    partnerMedia: null,
    failedDials: 0,
  };
  const audio = new AudioContext();
  voiceEl.volume = voice / 100;
  voiceEl.muted = !talk;

  let closed = false;
  let peer = null;
  let conn = null;
  let dialing = null;
  let call = null;
  let dialAt = 0;
  let callAt = 0;
  let claimAt = 0;
  let reconnectAt = 0;
  let askedAt = 0; // last request to the meeting server
  let fullCount = 0;
  let lastSeen = 0;
  let rtt = 0;

  function set(changes) {
    if (closed || Object.entries(changes).every(([k, v]) => state[k] === v)) return;
    Object.assign(state, changes);
    on.change(state);
  }

  // -------------------------------------------------------------- microphone

  let micStream = null;
  let micMeter = null;
  let voiceMeter = null;
  let micTurn = 0;

  function meter(stream) {
    const source = audio.createMediaStreamSource(stream);
    const analyser = audio.createAnalyser();
    analyser.fftSize = 8192; // about 170 ms; checked every 100 ms, so no sound slips through
    source.connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    let loudUntil = 0;
    return {
      talking() {
        analyser.getFloatTimeDomainData(samples);
        let sum = 0;
        for (const s of samples) sum += s * s;
        if (Math.sqrt(sum / samples.length) > 0.015) loudUntil = now() + 900;
        return now() < loudUntil;
      },
      stop: () => source.disconnect(),
    };
  }

  async function openMic() {
    const turn = ++micTurn;
    let stream = null;
    if (state.talk) {
      stream = await navigator.mediaDevices
        ?.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
        .catch(() => null);
      if (turn !== micTurn || closed) return stream?.getTracks().forEach((t) => t.stop());
    }
    const mic = stream ? 'ok' : state.talk ? 'missing' : 'off';
    // Without a microphone, send a silent track so the call connects and the partner can be heard.
    stream ??= audio.createMediaStreamDestination().stream;
    const previous = micStream;
    micStream = stream;
    micMeter?.stop();
    micMeter = meter(stream);
    const [track] = stream.getAudioTracks();
    track.enabled = !state.muted;
    await call?.peerConnection
      ?.getSenders()
      .find((s) => s.track?.kind === 'audio')
      ?.replaceTrack(track);
    previous?.getTracks().forEach((t) => t.stop());
    set({ mic });
  }

  let deviceTimer;
  const onDevices = () => {
    clearTimeout(deviceTimer);
    deviceTimer = setTimeout(openMic, 800); // switch to the new microphone when headphones are plugged in or out
  };
  navigator.mediaDevices?.addEventListener('devicechange', onDevices);

  // -------------------------------------------------------------- connection

  function claim(slot) {
    peer?.destroy();
    claimAt = 0;
    askedAt = now();
    const p = (peer = new Peer(idOf(slot), { config: { iceServers: ICE }, debug: 0 }));

    p.on('open', () => {
      if (p !== peer) return;
      set({ slot, phase: conn ? 'linked' : 'waiting' });
      dialAt = 0;
    });
    p.on('connection', (c) => {
      if (c.peer !== idOf(other(slot))) return c.close();
      c.on('open', () => link(c));
      setTimeout(() => p === peer && !c.open && !conn && set({ failedDials: state.failedDials + 1 }), DIAL_TIMEOUT);
    });
    p.on('call', (c) => {
      if (c.peer !== idOf(other(slot))) return c.close();
      c.answer(micStream);
      useCall(c);
    });
    p.on('error', (err) => {
      if (p !== peer || closed) return;
      if (err.type === 'unavailable-id') {
        if (conn) return;
        if (slot === 'a') return claim('b');
        // Both places are taken: either the room is full or the server hasn't dropped our old connection yet.
        claimAt = now() + 3000;
        if (++fullCount >= 4) set({ phase: 'full' });
      } else if (err.type === 'peer-unavailable') {
        dialing = null;
        dialAt = now() + 1000;
      } else if (!conn) {
        if (['network', 'server-error', 'socket-error', 'socket-closed'].includes(err.type)) set({ phase: 'offline' });
        if (p.destroyed) claimAt = now() + 3000;
      }
    });
  }

  function dial() {
    if (dialing) {
      // The partner is in the room but the call didn't open: the networks can't reach each other.
      dialing.close();
      set({ failedDials: state.failedDials + 1 });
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
    fullCount = 0;
    c.on('data', (msg) => conn === c && receive(msg));
    c.on('close', () => conn === c && unlink());
    set({ phase: 'linked', failedDials: 0 });
    send({ t: 'muted', on: state.muted });
    send({ t: 'talk', on: state.talk });
    on.linked();
    if (state.slot === 'b') startCall();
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

  function send(msg) {
    if (!conn?.open) return false;
    conn.send(msg);
    return true;
  }

  function receive(msg) {
    lastSeen = now();
    if (!msg || typeof msg !== 'object') return;
    const lat = rtt / 2000;
    if (msg.t === 'ping') send({ t: 'pong', at: msg.at });
    else if (msg.t === 'pong') {
      const sample = now() - msg.at;
      if (sample >= 0) rtt = rtt ? rtt * 0.7 + sample * 0.3 : sample;
    } else if (msg.t === 'muted') set({ partnerMuted: !!msg.on });
    else if (msg.t === 'talk') set({ partnerTalk: !!msg.on });
    else if (msg.t === 'media') {
      const partnerMedia = cleanMedia(msg.media);
      set({ partnerMedia });
      on.media(partnerMedia);
    } else if (msg.t === 'sync') on.sync(msg.m, lat);
    else if (msg.t === 'countdown') on.countdown(lat);
    else if (msg.t === 'chat' && typeof msg.text === 'string') on.chat(msg.text.trim().slice(0, 1000));
  }

  // -------------------------------------------------------------- clock (a worker isn't throttled in the background)

  let ticks = 0;
  const ticker = new Worker('ticker.js');
  ticker.onmessage = () => {
    set({
      meTalking: !state.muted && state.mic === 'ok' && !!micMeter?.talking(),
      partnerTalking: state.talk && !!voiceMeter?.talking(),
    });
    on.tick();
    if (++ticks % 10) return;
    const t = now();
    if (conn) {
      if (t - lastSeen > 9000) return unlink();
      send({ t: 'ping', at: t });
      if (state.slot === 'b' && !voiceEl.srcObject && t - callAt > 8000) startCall();
    } else if (claimAt) {
      if (t > claimAt) claim('a');
    } else if (peer?.open && state.slot === 'b' && t > dialAt) dial();
    else if (peer && !peer.open && !peer.disconnected && t - askedAt > 10000) {
      set({ phase: 'offline' }); // the server neither accepted nor refused; start over
      claim('a');
    }
    if (peer?.disconnected && !peer.destroyed && t > reconnectAt) {
      reconnectAt = t + 3000;
      askedAt = t;
      peer.reconnect();
    }
  };

  audio.resume();
  openMic().then(() => closed || claim('a'));

  return {
    state,
    audio,
    send,
    setMuted(muted) {
      if (!state.talk) return;
      micStream?.getAudioTracks().forEach((t) => (t.enabled = !muted));
      send({ t: 'muted', on: muted });
      set({ muted });
    },
    setTalk(value) {
      if (value === state.talk) return;
      voiceEl.muted = !value;
      set({ talk: value });
      send({ t: 'talk', on: value });
      openMic();
    },
    setVoice(value) {
      voiceEl.volume = value / 100;
      set({ voice: value });
    },
    close() {
      closed = true;
      micTurn++;
      ticker.terminate();
      clearTimeout(deviceTimer);
      navigator.mediaDevices?.removeEventListener('devicechange', onDevices);
      const c = conn;
      conn = null;
      c?.close();
      peer?.destroy();
      micStream?.getTracks().forEach((t) => t.stop());
      voiceEl.srcObject = null;
      audio.close();
    },
  };
}
