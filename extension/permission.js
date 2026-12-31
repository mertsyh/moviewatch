import { openRoom, isOpen } from './room.js';

const $ = (id) => document.getElementById(id);

async function ask() {
  $('retry').hidden = $('textOnly').hidden = true;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((t) => t.stop());
  } catch (err) {
    const missing = err.name === 'NotFoundError';
    $('title').textContent = missing ? 'No microphone found' : 'Microphone permission was denied';
    $('text').textContent = missing
      ? 'Plug in your microphone or headset, then try again.'
      : 'Click the icon to the left of the address bar, set Microphone to “Allow”, then try again.';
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
  $('title').textContent = 'You’re in the room';
  $('text').textContent = 'You can close this tab and open the film.';
}

$('retry').addEventListener('click', ask);
$('textOnly').addEventListener('click', () => enter(false));
ask();
