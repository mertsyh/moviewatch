import { createRoom } from './room.js';
import { createWatch, videoId } from './watch.js';

// Panel küçük pencereye taşındığında getElementById onu bulamaz; bu yüzden baştan topluyoruz.
const el = Object.fromEntries([...document.querySelectorAll('[id]')].map((e) => [e.id, e]));

// ---------------------------------------------------------------- oda kodu (eklentidekiyle aynı biçim)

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
      return null; // gizli pencerede kapalı olabilir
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

// ---------------------------------------------------------------- bildirim

let toastTimer;
function toast(text) {
  el.toast.textContent = text;
  el.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.toast.hidden = true), 4500);
}

// ---------------------------------------------------------------- ekran

function headline() {
  if (!room) {
    return invited
      ? ['Birlikte izleyelim', 'Davet linkiyle geldin. Odaya girince partnerinle bağlanacaksın.']
      : ['Birlikte izleyin', 'Odaya gir, davet linkini partnerine gönder. Kurulum gerekmez.'];
  }
  const s = room.state;
  if (s.phase === 'offline') return ['Buluşma sunucusuna ulaşılamıyor', 'İnternetin varsa biraz bekle, kendiliğinden yeniden denenir.'];
  if (s.phase === 'full') return ['Oda dolu', 'Bu kodla iki kişi zaten içeride. Az önce çıktıysan birkaç saniye bekle.'];
  if (s.phase === 'opening') return ['Bağlanıyor', s.talk && s.mic === 'off' ? 'Tarayıcı mikrofon izni isterse izin ver.' : ''];
  if (s.phase === 'waiting') {
    return s.failedDials
      ? ['Ağlarınız bağlanamıyor', 'Biriniz Wi-Fi yerine telefonunun internetini denesin.']
      : ['Partnerin bekleniyor', 'Davet linkini gönder, tıklayıp girsin.'];
  }
  return ['Ne izliyoruz?', ''];
}

function statusText(s) {
  if (s.phase !== 'linked') {
    return { opening: 'Bağlanıyor', waiting: 'Partnerin bekleniyor', full: 'Oda dolu', offline: 'İnternet yok' }[s.phase];
  }
  if (!s.partnerTalk) return 'Partnerin sesi kapattı';
  if (s.partnerMuted) return 'Partnerinin mikrofonu kapalı';
  return watch.synced ? 'Eşitlendi' : 'Partnerin burada';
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

  el.me.className = `seat me ${room ? 'here' : ''} ${s?.meTalking ? 'talk' : ''}`;
  el.them.className = `seat them ${linked ? 'here' : ''} ${s?.partnerTalking ? 'talk' : ''}`;
  if (!room) return;

  const noMic = s.mic === 'missing';
  el.mic.hidden = el.micSmall.hidden = !s.talk;
  el.mic.disabled = el.micSmall.disabled = noMic;
  const label = noMic ? 'Mikrofon yok' : s.muted ? 'Mikrofonu aç' : 'Mikrofonu kapat';
  el.mic.textContent = el.micSmall.title = label;
  el.micSmall.setAttribute('aria-label', label);
  for (const b of [el.mic, el.micSmall]) b.classList.toggle('off', s.muted || noMic);
  el.voice.hidden = !linked || !s.talk || !s.partnerTalk;
  el.talkToggle.textContent = s.talk ? 'Yalnızca yazış' : 'Sesli konuş';

  const theirs = linked ? s.partnerMedia : null;
  const elsewhere = theirs && !/youtube\.com:/.test(theirs.key);
  el.theirs.hidden = !elsewhere;
  if (elsewhere) {
    el.theirs.textContent = `Partnerin şunu açtı: ${theirs.title}`;
    el.theirs.href = theirs.url;
  }

  const [meDot, themDot] = el.panel.querySelectorAll('.who i');
  meDot.className = `me here ${s.meTalking ? 'talk' : ''}`;
  themDot.className = `them ${linked ? 'here' : ''} ${s.partnerTalking ? 'talk' : ''}`;
  if (!statusHold) el.status.textContent = statusText(s);
  el.message.placeholder = linked ? 'Mesaj yaz' : 'Partnerin gelince yazabilirsin';
  el.countStart.hidden = playing;
  el.countStart.disabled = !linked;
}

// ---------------------------------------------------------------- odaya gir, çık

let lastMic = null;
let ticks = 0;

function enter() {
  const typed = cleanCode(el.code.value);
  if (!isCode(typed)) {
    el.codeHint.textContent = 'Kod 10 karakter olmalı, örneğin KFTRA-92QMX.';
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
        if (phase === 'linked' && s.phase !== 'linked') toast('Partnerinin bağlantısı koptu');
        if (phase !== 'linked' && s.phase === 'linked') toast('Partnerin geldi');
        phase = s.phase;
        if (s.mic !== lastMic && s.mic === 'missing') {
          toast('Mikrofon açılamadı. Adres çubuğundaki simgeden izin ver, sonra “Yalnızca yazış” ve “Sesli konuş”a bas.');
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
// Sekme kapanınca oda yeri hemen boşalsın; geri tuşuyla dönülürse sayfa temiz açılsın.
addEventListener('pagehide', () => room?.close());
addEventListener('pageshow', (e) => e.persisted && location.reload());

for (const button of [el.inviteBig, el.inviteNav]) {
  button.addEventListener('click', async () => {
    const link = `${location.origin}${location.pathname}#${code}`;
    try {
      await navigator.clipboard.writeText(link);
      toast('Davet linki kopyalandı, partnerine gönder');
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
      ? 'Bu site başka sayfanın içinde açılmaya izin vermiyor. Aşağıdaki küçük pencereyi kullan.'
      : 'Bu bir YouTube linki değil. Videonun adres çubuğundaki linkini yapıştır.';
  if (!id) return;
  el.link.value = '';
  watch.open(id);
});
el.change.addEventListener('click', () => {
  watch.close();
  el.link.focus();
});
el.full.addEventListener('click', () => el.hall.requestFullscreen());

// ---------------------------------------------------------------- yazışma

let small = false; // sayfada: simge, küçük pencerede: tek satır
let unread = 0;
let previewTimer;
let statusHold = false; // tek satırdayken son mesaj durum yazısının yerinde görünür

function setSmall(value) {
  small = value;
  if (!small || pip) unread = 0;
  el.panel.hidden = small && !pip;
  el.panel.classList.toggle('small', small && !!pip);
  el.bubble.hidden = !small || !!pip;
  el.unread.hidden = !unread;
  el.unread.textContent = unread > 9 ? '9+' : unread;
  el.shrink.title = small ? 'Büyüt' : 'Küçült';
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
  p.textContent = text;
  el.log.append(p);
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
  p.textContent = 'Henüz mesaj yok. Yazdıkların odadan çıkınca silinir.';
  el.log.replaceChildren(p);
  unread = 0;
  clearTimeout(previewTimer);
  endPreview();
}

function sendMessage() {
  const text = el.message.value.trim();
  if (!text) return;
  if (!room.send({ t: 'chat', text })) return toast('Partnerin gelince yazabilirsin');
  addMessage('me', text);
  el.message.value = '';
}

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

// ---------------------------------------------------------------- filmin üstünde duran küçük pencere

const canFloat = 'documentPictureInPicture' in window;
const PIP = { width: 320, height: 440, smallHeight: 52 };
const FLOAT_HINT = el.floatHint.textContent;
let pip = null;

if (!canFloat) {
  el.floatBig.hidden = true;
  el.floatHint.textContent =
    'Filmin üstünde duran küçük pencere bilgisayarda Chrome veya Edge ile açılır. Bu tarayıcıda sayfayı açık tutarak konuşup yazışabilirsiniz.';
}

function resizePip() {
  if (!pip) return;
  const frame = { w: pip.outerWidth - pip.innerWidth, h: pip.outerHeight - pip.innerHeight };
  try {
    pip.resizeTo(PIP.width + frame.w, (small ? PIP.smallHeight : PIP.height) + frame.h);
  } catch {
    // Boyut değişmese de içerik küçülür; pencere kenarından elle ayarlanabilir.
  }
}

async function float() {
  if (pip) return pip.focus();
  let w;
  try {
    w = await documentPictureInPicture.requestWindow({ width: PIP.width, height: PIP.height });
  } catch {
    return toast('Küçük pencere açılamadı, düğmeye tekrar bas');
  }
  pip = w;
  const css = w.document.createElement('link');
  css.rel = 'stylesheet';
  css.href = new URL('style.css', location.href);
  w.document.head.append(css);
  w.document.documentElement.lang = 'tr';
  w.document.title = 'Moviewatch';
  w.document.body.className = 'pip';
  w.document.body.append(el.panel);
  el.floatBig.textContent = 'Küçük pencere açık';
  el.floatHint.textContent =
    'Şimdi filmi başka sekmede aç. Bu sekmeyi kapatma: kapatırsan küçük pencere ve konuşma da kapanır.';
  setSmall(false);
  w.addEventListener('pagehide', () => {
    pip = null;
    el.dock.prepend(el.panel);
    el.floatBig.textContent = 'Küçük pencereyi aç';
    el.floatHint.textContent = FLOAT_HINT;
    endPreview();
    setSmall(false);
  });
}
el.float.addEventListener('click', float);
el.floatBig.addEventListener('click', float);

// ---------------------------------------------------------------- birlikte başlat

const COUNT_MS = 3400;
let countEnd = 0;

function startCount(ms) {
  countEnd = performance.now() + ms;
  // Sesler önceden planlanır; sekme arka planda olsa da tam zamanında çalar.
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
  el.count.textContent = left > 0 ? Math.min(3, Math.ceil(left / 1000)) : 'Oynat!';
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
