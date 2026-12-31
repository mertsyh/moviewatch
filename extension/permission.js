import { openRoom, isOpen } from './room.js';

const $ = (id) => document.getElementById(id);

async function ask() {
  $('retry').hidden = $('textOnly').hidden = true;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((t) => t.stop());
  } catch (err) {
    const missing = err.name === 'NotFoundError';
    $('title').textContent = missing ? 'Mikrofon bulunamadı' : 'Mikrofon izni verilmedi';
    $('text').textContent = missing
      ? 'Mikrofonunu veya kulaklığını tak, sonra tekrar dene.'
      : 'Adres çubuğunun solundaki simgeye tıkla, Mikrofon’u “İzin ver” yap, sonra tekrar dene.';
    $('retry').hidden = $('textOnly').hidden = false;
    return;
  }
  await enter(true);
}

async function enter(talk) {
  await chrome.storage.local.set({ talk });
  if (await isOpen()) await chrome.runtime.sendMessage({ t: 'talk', on: talk }).catch(() => {});
  else await openRoom();
  $('retry').hidden = $('textOnly').hidden = true;
  $('title').textContent = 'Odaya girdin';
  $('text').textContent = 'Bu sekmeyi kapatıp filmi açabilirsin.';
}

$('retry').addEventListener('click', ask);
$('textOnly').addEventListener('click', () => enter(false));
ask();
