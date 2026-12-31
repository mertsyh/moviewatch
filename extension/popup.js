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
  if (!room) return ['Watch together', 'Enter the same code and your voices and film connect.'];
  if (room.phase === 'offline') return ['Can’t reach the meeting server', 'If you’re online, wait a moment. It retries by itself.'];
  if (room.phase === 'full') return ['Room is full', 'Two people are already in with this code. If you just left, wait a few seconds.'];
  if (room.phase !== 'linked') {
    return room.failedDials
      ? ['Your networks can’t connect', 'One of you can try mobile data or add a TURN server below.']
      : ['Waiting for your partner', `Ask them to enter with ${showCode(saved.code)}.`];
  }
  const theirs = room.partnerMedia;
  if (theirs && myMedia?.key === theirs.key) return ['Watching together', theirs.title];
  if (theirs) return ['Your partner opened', theirs.title];
  if (myMedia) return ['Your partner is here', 'They haven’t opened your video yet.'];
  return ['Your partner is here', 'Open the same film and it syncs by itself.'];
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
  $('mute').textContent = noMic ? 'No microphone' : room.muted ? 'Unmute mic' : 'Mute mic';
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

// Without microphone permission, ask in a separate tab (the permission prompt closes the popup); that tab does the rest.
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
    $('hint').textContent = 'The code has 10 characters, for example KFTRA-92QMX. Paste it exactly as your partner sent it.';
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
  $('copy').textContent = 'Copied';
  setTimeout(() => ($('copy').textContent = 'Copy'), 1500);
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
if (wished) $('list').textContent = `Wish list (${wished})`;

$('duck').addEventListener('change', () => store.set({ duck: $('duck').checked }));
for (const id of ['turn', 'turnUser', 'turnPass']) {
  $(id).addEventListener('change', () => {
    const value = $(id).value.trim();
    const bad = id === 'turn' && value && !value.split(/[\s,]+/).every((u) => /^turns?:[^\s/]+$/.test(u));
    $(id).setCustomValidity(bad ? 'The address must start with turn: or turns:' : '');
    if (bad) $(id).reportValidity();
    else store.set({ [id]: value });
  });
}

render();
if (await isOpen()) watch();
