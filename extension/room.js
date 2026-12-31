const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O or 1/I, they are easy to mix up
const CODE_LENGTH = 10;

export const makeCode = () =>
  [...crypto.getRandomValues(new Uint8Array(CODE_LENGTH))].map((n) => ALPHABET[n % 32]).join('');

export const cleanCode = (text) => text.toUpperCase().replace(/[^A-Z0-9]/g, '');
export const isCode = (code) => code.length === CODE_LENGTH && [...code].every((c) => ALPHABET.includes(c));
export const showCode = (code) => (code.length > 5 ? `${code.slice(0, 5)}-${code.slice(5)}` : code);

export async function isOpen() {
  return (await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] })).length > 0;
}

export async function openRoom() {
  if (await isOpen()) return;
  const s = await chrome.storage.local.get(['code', 'voice', 'talk', 'turn', 'turnUser', 'turnPass']);
  const q = new URLSearchParams({ code: s.code, voice: s.voice ?? 90, talk: s.talk === false ? 0 : 1 });
  if (s.turn) {
    q.set('turn', s.turn);
    q.set('turnUser', s.turnUser || '');
    q.set('turnPass', s.turnPass || '');
  }
  await chrome.offscreen.createDocument({
    url: `offscreen.html?${q}`,
    reasons: ['USER_MEDIA', 'WEB_RTC'],
    justification: 'Voice chat with your partner while watching a film',
  });
  await chrome.storage.local.set({ active: true });
}

export async function closeRoom() {
  await chrome.storage.local.set({ active: false });
  if (await isOpen()) await chrome.offscreen.closeDocument();
}
