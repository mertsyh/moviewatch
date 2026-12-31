import { createRoom } from './room.js';
import { createWatch, videoId } from './watch.js';

// getElementById can't find the panel once it moves to the small window, so collect everything up front.
const el = Object.fromEntries([...document.querySelectorAll('[id]')].map((e) => [e.id, e]));

// ---------------------------------------------------------------- room code (same format as the extension)

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const makeCode = () => [...crypto.getRandomValues(new Uint8Array(10))].map((n) => ALPHABET[n % 32]).join('');
const cleanCode = (text) => text.toUpperCase().replace(/[^A-Z0-9]/g, '');
const isCode = (code) => code.length === 10 && [...code].every((c) => ALPHABET.includes(c));
const showCode = (code) => `${code.slice(0, 5)}-${code.slice(5)}`;

const saved = {
  get: (key) => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null; // may be disabled in a private window
    }
  },
  set: (key, value) => {
    try {
      localStorage.setItem(key, value);
    } catch {}
  },
};

const fromLink = cleanCode(location.hash);
const mine = saved.get('code') || '';
const invited = isCode(fromLink) && fromLink !== mine;
let code = isCode(fromLink) ? fromLink : isCode(mine) ? mine : makeCode();
el.code.value = showCode(code);
el.talk.checked = saved.get('talk') !== '0';

let room = null;
let watch = null;

// ---------------------------------------------------------------- notifications

let toastTimer;
function toast(text) {
  el.toast.textContent = text;
  el.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.toast.hidden = true), 4500);
}

// ---------------------------------------------------------------- screen

function headline() {
  if (!room) {
    return invited
      ? ['Let’s watch together', 'You came with an invite link. Enter the room to connect with your friend.']
      : ['Watch together', 'Enter the room and send your friend the invite link. Nothing to install.'];
  }
  const s = room.state;
  if (s.phase === 'offline') return ['Can’t reach the meeting server', 'If you’re online, wait a moment. It retries by itself.'];
  if (s.phase === 'full') return ['Room is full', 'Two people are already in with this code. If you just left, wait a few seconds.'];
  if (s.phase === 'opening') return ['Connecting', s.talk && s.mic === 'off' ? 'Allow the microphone if the browser asks.' : ''];
  if (s.phase === 'waiting') {
    return s.failedDials
      ? ['Your networks can’t connect', 'One of you can try mobile data instead of Wi-Fi.']
      : ['Waiting for your friend', 'Send the invite link, one click and they’re in.'];
  }
  return ['What’s on?', ''];
}

function statusText(s) {
  if (s.phase !== 'linked') {
    return { opening: 'Connecting', waiting: 'Waiting for your friend', full: 'Room is full', offline: 'No internet' }[s.phase];
  }
  if (!s.partnerTalk) return 'Your friend turned voice off';
  if (s.partnerMuted) return 'Your friend is muted';
  return watch.synced ? 'In sync' : 'Your friend is here';
}

function render() {
  const s = room?.state;
  const linked = s?.phase === 'linked';
  const playing = !!watch?.id;
  document.body.dataset.view = room ? 'room' : 'entry';
  document.body.classList.toggle('playing', playing);
  [el.headline.textContent, el.detail.textContent] = headline();
  el.detail.hidden = !el.detail.textContent;
  el.lobby.hidden = playing;
  el.screenBox.hidden = !playing;
  el.inviteBig.hidden = !room || linked;
  el.inviteNav.hidden = !playing || linked;
  el.change.hidden = el.full.hidden = !playing;

  el.me.className = `person me ${room ? 'here' : ''} ${s?.meTalking ? 'talk' : ''}`;
  el.them.className = `person them ${linked ? 'here' : ''} ${s?.partnerTalking ? 'talk' : ''}`;
  if (!room) return;

  const noMic = s.mic === 'missing';
  el.mic.hidden = el.micSmall.hidden = !s.talk;
  el.mic.disabled = el.micSmall.disabled = noMic;
  const label = noMic ? 'No microphone' : s.muted ? 'Unmute mic' : 'Mute mic';
  el.mic.textContent = el.micSmall.title = label;
  el.micSmall.setAttribute('aria-label', label);
  for (const b of [el.mic, el.micSmall]) b.classList.toggle('off', s.muted || noMic);
  el.voice.hidden = !linked || !s.talk || !s.partnerTalk;
  el.talkToggle.textContent = s.talk ? 'Chat only' : 'Voice on';

  const theirs = linked ? s.partnerMedia : null;
  const elsewhere = theirs && !/youtube\.com:/.test(theirs.key);
  el.theirs.hidden = !elsewhere;
  if (elsewhere) {
    el.theirs.textContent = `Your friend opened: ${theirs.title}`;
    el.theirs.href = theirs.url;
  }

  const [meDot, themDot] = el.panel.querySelectorAll('.who i');
  meDot.className = `me here ${s.meTalking ? 'talk' : ''}`;
  themDot.className = `them ${linked ? 'here' : ''} ${s.partnerTalking ? 'talk' : ''}`;
  if (!statusHold) el.status.textContent = statusText(s);
  el.message.placeholder = linked ? 'Write a message' : 'Waiting for your friend';
  el.countStart.hidden = playing;
  el.countStart.disabled = !linked;
}

// ---------------------------------------------------------------- enter and leave the room

let lastMic = null;
let ticks = 0;

function enter() {
  const typed = cleanCode(el.code.value);
  if (!isCode(typed)) {
    el.codeHint.textContent = 'The code has 10 characters, for example KFTRA-92QMX.';
    el.code.focus();
    return;
  }
  el.codeHint.textContent = '';
  code = typed;
  saved.set('code', code);
  saved.set('talk', el.talk.checked ? '1' : '0');
  history.replaceState(null, '', `#${code}`);
  let phase = 'opening';
  room = createRoom({
    code,
    talk: el.talk.checked,
    voice: Number(saved.get('voice') ?? 90),
    voiceEl: el.voiceOut,
    on: {
      change(s) {
        if (phase === 'linked' && s.phase !== 'linked') toast('Your friend lost connection');
        if (phase !== 'linked' && s.phase === 'linked') toast('Your friend joined');
        phase = s.phase;
        if (s.mic !== lastMic && s.mic === 'missing') {
          toast('Couldn’t open the microphone. Allow it from the icon in the address bar, then press “Chat only” and “Voice on”.');
        }
        lastMic = s.mic;
        watch.duck(s.partnerTalking);
        render();
      },
      linked: () => watch.announce(),
      media: (media) => watch.onMedia(media),
      sync: (m, lat) => watch.onSync(m, lat),
      chat: (text) => addMessage('them', text),
      countdown: (lat) => startCount(COUNT_MS - lat * 1000),
      tick() {
        drawCount();
        if (++ticks % 2 === 0) watch.tick();
        if (ticks % 10 === 0) render();
      },
    },
  });
  watch = createWatch({ room, toast, onOpen: () => queueMicrotask(render) });
  el.voice.value = room.state.voice;
  setSmall(matchMedia('(max-width: 900px)').matches);
  render();
}

function leave() {
  pip?.close();
  stopCount();
  watch.destroy();
  room.close();
  room = watch = null;
  clearMessages();
  if (document.fullscreenElement) document.exitFullscreen();
  render();
}

el.entry.addEventListener('submit', (e) => {
  e.preventDefault();
  enter();
});
el.leave.addEventListener('click', leave);
// Free the place in the room as soon as the tab closes; start clean when returning with the back button.
addEventListener('pagehide', () => room?.close());
addEventListener('pageshow', (e) => e.persisted && location.reload());

for (const button of [el.inviteBig, el.inviteNav]) {
  button.addEventListener('click', async () => {
    const link = `${location.origin}${location.pathname}#${code}`;
    try {
      await navigator.clipboard.writeText(link);
      toast('Invite link copied, send it to your friend');
    } catch {
      toast(link);
    }
  });
}

for (const b of [el.mic, el.micSmall]) b.addEventListener('click', () => room.setMuted(!room.state.muted));
el.talkToggle.addEventListener('click', () => {
  room.setTalk(!room.state.talk);
  saved.set('talk', room.state.talk ? '1' : '0');
  el.talk.checked = room.state.talk;
});
el.voice.addEventListener('input', () => {
  room.setVoice(Number(el.voice.value));
  saved.set('voice', el.voice.value);
});

// ---------------------------------------------------------------- video

el.open.addEventListener('submit', (e) => {
  e.preventDefault();
  const id = videoId(el.link.value);
  el.linkHint.textContent = id
    ? ''
    : /netflix|primevideo|amazon|disney|hbomax|mubi|tabii|exxen|gain/i.test(el.link.value)
      ? 'This site can’t be opened inside another page. Use the small window below.'
      : 'This isn’t a YouTube link. Paste the video’s link from the address bar.';
  if (!id) return;
  el.link.value = '';
  watch.open(id);
});
el.change.addEventListener('click', () => {
  watch.close();
  el.link.focus();
});
el.full.addEventListener('click', () => el.hall.requestFullscreen());

// ---------------------------------------------------------------- chat

let small = false; // on the page: an icon, in the small window: a single line
let unread = 0;
let previewTimer;
let statusHold = false; // in single-line mode the last message takes the place of the status text

function setSmall(value) {
  small = value;
  if (small) picker.close();
  if (!small || pip) unread = 0;
  el.panel.hidden = small && !pip;
  el.panel.classList.toggle('small', small && !!pip);
  el.bubble.hidden = !small || !!pip;
  el.unread.hidden = !unread;
  el.unread.textContent = unread > 9 ? '9+' : unread;
  el.shrink.title = small ? 'Expand' : 'Minimise';
  el.shrink.setAttribute('aria-label', el.shrink.title);
  el.float.hidden = !!pip || !canFloat;
  document.body.classList.toggle('panel-side', !small && !pip);
  if (!small) {
    el.preview.hidden = true;
    el.log.scrollTop = el.log.scrollHeight;
  }
}

function addMessage(from, text) {
  if (!text) return;
  el.log.querySelector('.empty')?.remove();
  const p = document.createElement('p');
  p.className = from === 'me' ? 'me-says' : 'them-says';
  el.log.append(p);
  chatKit.fill(p, text, toEnd);
  while (el.log.children.length > 200) el.log.firstElementChild.remove();
  el.log.scrollTop = el.log.scrollHeight;
  if (from === 'me' || !small) return;
  clearTimeout(previewTimer);
  if (pip) {
    statusHold = true;
    el.status.textContent = text;
    el.status.classList.add('message');
  } else {
    unread++;
    setSmall(true);
    el.preview.textContent = text;
    el.preview.hidden = false;
  }
  previewTimer = setTimeout(endPreview, 7000);
}

function endPreview() {
  el.preview.hidden = true;
  statusHold = false;
  el.status.classList.remove('message');
  if (room) render();
}

function clearMessages() {
  const p = document.createElement('p');
  p.className = 'empty';
  p.textContent = 'No messages yet. They are erased when you leave the room.';
  el.log.replaceChildren(p);
  unread = 0;
  clearTimeout(previewTimer);
  endPreview();
}

function sendMessage() {
  const text = el.message.value.trim();
  if (!text) return;
  if (!room.send({ t: 'chat', text })) return toast('You can write once your friend is here');
  addMessage('me', text);
  el.message.value = '';
}

const kitStyle = document.createElement('style');
kitStyle.textContent = chatKit.css;
document.head.append(kitStyle);

const toEnd = () => (el.log.scrollTop = el.log.scrollHeight);
new ResizeObserver(toEnd).observe(el.log); // the newest message stays visible when the picker or keyboard opens

const picker = chatKit.createPicker({
  input: el.message,
  button: el.smile,
  loadEmoji: async () => (await fetch('emoji.json')).json(),
  store: {
    get: async (key) => JSON.parse(saved.get(`chat:${key}`) || 'null'),
    set: async (key, value) => saved.set(`chat:${key}`, JSON.stringify(value)),
  },
});
el.panel.querySelector('footer').before(picker.box);
el.panel.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !picker.close()) return;
  e.stopImmediatePropagation(); // the first Escape closes the picker, the next one the chat
  el.message.focus();
}, true);

el.message.addEventListener('keydown', (e) => {
  if (e.isComposing) return;
  if (e.key === 'Enter') sendMessage();
  else if (e.key === 'Escape' && !pip) setSmall(true);
});
el.send.addEventListener('click', () => {
  sendMessage();
  el.message.focus();
});
for (const b of [el.bubble, el.preview]) {
  b.addEventListener('click', () => {
    setSmall(false);
    el.message.focus();
  });
}
el.shrink.addEventListener('click', () => {
  endPreview();
  setSmall(!small);
  resizePip();
});

// ---------------------------------------------------------------- the small window that floats over the film

const canFloat = 'documentPictureInPicture' in window;
const PIP = { width: 320, height: 440, smallHeight: 52 };
const FLOAT_HINT = el.floatHint.textContent;
let pip = null;

if (!canFloat) {
  el.floatBig.hidden = true;
  el.floatHint.textContent =
    'The small window that floats over the film needs Chrome or Edge on a computer. In this browser you can talk and chat by keeping the page open.';
}

function resizePip() {
  if (!pip) return;
  const frame = { w: pip.outerWidth - pip.innerWidth, h: pip.outerHeight - pip.innerHeight };
  try {
    pip.resizeTo(PIP.width + frame.w, (small ? PIP.smallHeight : PIP.height) + frame.h);
  } catch {
    // Even if the size doesn't change the content shrinks; the window can be resized by hand.
  }
}

async function float() {
  if (pip) return pip.focus();
  let w;
  try {
    w = await documentPictureInPicture.requestWindow({ width: PIP.width, height: PIP.height });
  } catch {
    return toast('Couldn’t open the small window, press the button again');
  }
  pip = w;
  const css = w.document.createElement('link');
  css.rel = 'stylesheet';
  css.href = new URL('style.css', location.href);
  w.document.head.append(css, kitStyle.cloneNode(true));
  w.document.documentElement.lang = 'en';
  w.document.title = 'Moviewatch';
  w.document.body.className = 'pip';
  w.document.body.append(el.panel);
  el.floatBig.textContent = 'Small window is open';
  el.floatHint.textContent =
    'Now open the film in another tab. Keep this tab open: closing it also ends the small window and the call.';
  setSmall(false);
  w.addEventListener('pagehide', () => {
    pip = null;
    el.dock.prepend(el.panel);
    el.floatBig.textContent = 'Open small window';
    el.floatHint.textContent = FLOAT_HINT;
    endPreview();
    setSmall(false);
  });
}
el.float.addEventListener('click', float);
el.floatBig.addEventListener('click', float);

// ---------------------------------------------------------------- start together

const COUNT_MS = 3400;
let countEnd = 0;

function startCount(ms) {
  countEnd = performance.now() + ms;
  // Sounds are scheduled ahead, so they play on time even if the tab is in the background.
  const { audio } = room;
  const start = audio.currentTime + ms / 1000;
  for (const [before, hz, length] of [[3, 620, 0.12], [2, 620, 0.12], [1, 620, 0.12], [0, 930, 0.4]]) {
    const at = Math.max(audio.currentTime, start - before);
    const tone = audio.createOscillator();
    const gain = audio.createGain();
    tone.frequency.value = hz;
    gain.gain.setValueAtTime(0.2, at);
    gain.gain.exponentialRampToValueAtTime(0.001, at + length);
    tone.connect(gain).connect(audio.destination);
    tone.start(at);
    tone.stop(at + length);
  }
  if (small && !pip) setSmall(false);
  drawCount();
}

function drawCount() {
  if (!countEnd) return;
  const left = countEnd - performance.now();
  if (left < -1800) return stopCount();
  el.count.hidden = false;
  el.count.textContent = left > 0 ? Math.min(3, Math.ceil(left / 1000)) : 'Play!';
}

function stopCount() {
  countEnd = 0;
  el.count.hidden = true;
}

el.countStart.addEventListener('click', () => {
  if (room.send({ t: 'countdown' })) startCount(COUNT_MS);
});

setSmall(false);
render();
