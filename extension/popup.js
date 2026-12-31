import { makeCode, cleanCode, isCode, showCode, isOpen, openRoom, closeRoom } from './room.js';

const $ = (id) => document.getElementById(id);
const store = chrome.storage.local;
let room = null;
let myMedia = null;

const saved = await store.get(['code', 'duck', 'talk', 'turn', 'turnUser', 'turnPass']);
$('code').value = showCode(saved.code || makeCode());
$('duck').checked = saved.duck ?? true;
$('talk').checked = saved.talk ?? true;
for (const id of ['turn', 'turnUser', 'turnPass']) $(id).value = saved[id] || '';

function message() {
  if (!room) return ['Birlikte izleyin', 'İkiniz de aynı kodla girince sesiniz ve filminiz bağlanır.'];
  if (room.phase === 'offline') return ['Buluşma sunucusuna ulaşılamıyor', 'İnternetin varsa biraz bekle, kendiliğinden yeniden denenir.'];
  if (room.phase === 'full') return ['Oda dolu', 'Bu kodla iki kişi zaten içeride. Az önce çıktıysan birkaç saniye bekle.'];
  if (room.phase !== 'linked') {
    return room.failedDials
      ? ['Ağlarınız bağlanamıyor', 'Biriniz telefonun internetini denesin ya da aşağıdan TURN sunucusu eklesin.']
      : ['Partnerin bekleniyor', `O da ${showCode(saved.code)} koduyla girsin.`];
  }
  const theirs = room.partnerMedia;
  if (theirs && myMedia?.key === theirs.key) return ['Birlikte izliyorsunuz', theirs.title];
  if (theirs) return ['Partnerin şunu açtı', theirs.title];
  if (myMedia) return ['Partnerin burada', 'Senin açtığın videoyu henüz açmadı.'];
  return ['Partnerin burada', 'Aynı filmi açın, gerisi kendiliğinden eşitlenir.'];
}

function render() {
  const inside = !!room;
  const linked = room?.phase === 'linked';
  [$('headline').textContent, $('detail').textContent] = message();
  $('open').hidden = !linked || !room.partnerMedia || room.partnerMedia.key === myMedia?.key;
  $('me').className = `seat me ${inside ? 'here' : ''} ${room?.meTalking ? 'talk' : ''}`;
  $('them').className = `seat them ${linked ? 'here' : ''} ${room?.partnerTalking ? 'talk' : ''}`;
  $('entry').hidden = inside;
  $('leave').hidden = !inside;
  $('chat').hidden = !inside;
  $('mute').hidden = !inside || !room.talk;
  $('voice').hidden = !linked || !room.talk || !room.partnerTalk;
  if (!inside) return;
  $('talk').checked = room.talk;
  const noMic = room.mic === 'missing';
  $('mute').disabled = noMic;
  $('mute').classList.toggle('off', room.muted || noMic);
  $('mute').textContent = noMic ? 'Mikrofon yok' : room.muted ? 'Mikrofonu aç' : 'Mikrofonu kapat';
  if (document.activeElement !== $('voice')) $('voice').value = room.voice;
}

let port = null;
function watch() {
  port = chrome.runtime.connect({ name: 'popup' });
  port.onMessage.addListener((msg) => {
    room = msg.room;
    myMedia = msg.media;
    render();
  });
}

// Mikrofon izni yoksa ayrı sekmede sorar (izin penceresi popup'ı kapatıyor); gerisini o sekme yapar.
async function micAllowed() {
  const permission = await navigator.permissions.query({ name: 'microphone' });
  if (permission.state === 'granted') return true;
  await chrome.tabs.create({ url: 'permission.html' });
  window.close();
  return false;
}

$('entry').addEventListener('submit', async (e) => {
  e.preventDefault();
  const code = cleanCode($('code').value);
  if (!isCode(code)) {
    $('hint').textContent = 'Kod 10 karakter olmalı, örneğin KFTRA-92QMX. Partnerinin gönderdiğini olduğu gibi yapıştır.';
    $('hint').classList.add('error');
    $('code').focus();
    return;
  }
  saved.code = code;
  await store.set({ code });
  if ($('talk').checked && !(await micAllowed())) return;
  $('join').disabled = true;
  await openRoom();
  watch();
});

$('copy').addEventListener('click', async () => {
  const code = cleanCode($('code').value);
  await navigator.clipboard.writeText(showCode(code));
  if (isCode(code)) await store.set({ code });
  $('copy').textContent = 'Kopyalandı';
  setTimeout(() => ($('copy').textContent = 'Kopyala'), 1500);
});

$('leave').addEventListener('click', async () => {
  port.disconnect();
  room = null;
  await closeRoom();
  $('join').disabled = false;
  render();
});

$('mute').addEventListener('click', () => port.postMessage({ t: 'mute' }));
$('voice').addEventListener('input', () => {
  const value = Number($('voice').value);
  port.postMessage({ t: 'voice', value });
  store.set({ voice: value });
});
$('open').addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  await chrome.tabs.update(tab.id, { url: room.partnerMedia.url });
  window.close();
});
$('talk').addEventListener('change', async () => {
  const on = $('talk').checked;
  if (room && on && !(await micAllowed())) return;
  await store.set({ talk: on });
  if (room) port.postMessage({ t: 'talk', on });
});
$('chat').addEventListener('click', async () => {
  await store.set({ chat: 'open' });
  window.close();
});
$('list').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ t: 'show-list' }).catch(() => {});
  window.close();
});
const { wish, partnerWish } = await store.get(['wish', 'partnerWish']);
const wished = wishlist.merge(wish, partnerWish).length;
if (wished) $('list').textContent = `İstek listesi (${wished})`;

$('duck').addEventListener('change', () => store.set({ duck: $('duck').checked }));
for (const id of ['turn', 'turnUser', 'turnPass']) {
  $(id).addEventListener('change', () => {
    const value = $(id).value.trim();
    const bad = id === 'turn' && value && !value.split(/[\s,]+/).every((u) => /^turns?:[^\s/]+$/.test(u));
    $(id).setCustomValidity(bad ? 'Adres turn: veya turns: ile başlamalı' : '');
    if (bad) $(id).reportValidity();
    else store.set({ [id]: value });
  });
}

render();
if (await isOpen()) watch();
