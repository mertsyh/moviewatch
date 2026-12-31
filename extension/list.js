// The wish list page. It only reads the storage; background.js makes the changes.
const { merge, placeOf } = globalThis.wishlist;
const $ = (id) => document.getElementById(id);
const store = chrome.storage.local;
const edit = (op, more) => chrome.runtime.sendMessage({ t: 'wish', op, ...more });

const el = (tag, props = {}, ...children) => {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...children);
  return n;
};
const link = (text, href) => el('a', { textContent: text, href, target: '_blank', rel: 'noreferrer' });
const act = (text, onclick, className = '') => el('button', { type: 'button', textContent: text, onclick, className });

function tile(f) {
  const where = placeOf(f.url);
  const q = encodeURIComponent(f.title);
  const href = f.url || `https://www.google.com/search?q=${q}%20movie%20where%20to%20watch`;
  const shot = el('a', { className: 'shot', href, target: '_blank', rel: 'noreferrer', tabIndex: -1, ariaHidden: 'true' });
  shot.dataset.title = f.title;
  if (f.image) {
    const img = el('img', { alt: '', referrerPolicy: 'no-referrer', loading: 'lazy' });
    img.onload = () => img.classList.toggle('tall', img.naturalHeight > img.naturalWidth);
    img.onerror = () => {
      img.remove();
      shot.classList.add('bare');
    };
    img.src = f.image;
    shot.append(img);
  } else shot.classList.add('bare');

  const acts = el('div', { className: 'acts' });
  if (!f.mine) acts.append(act('I want it too', () => edit('add', { film: f }), 'want'));
  acts.append(link(where ? `Open on ${where}` : 'Where to watch', href));
  if (!f.id.startsWith('yt:')) acts.append(link('Trailer', `https://www.youtube.com/results?search_query=${q}%20trailer`));
  acts.append(act('Remove', () => remove(f), 'out'));
  return el('li', {}, shot, el('strong', { textContent: f.title }), acts);
}

const GROUPS = [
  ['You both want', 'me them', (f) => f.mine && f.theirs],
  ['Your partner wants', 'them', (f) => !f.mine],
  ['You want', 'me', (f) => !f.theirs],
];

function draw(films) {
  $('empty').hidden = films.length > 0;
  $('lists').replaceChildren(
    ...GROUPS.flatMap(([name, who, belongs]) => {
      const list = films.filter(belongs);
      if (!list.length) return [];
      const heads = el('span', { className: 'who' }, ...who.split(' ').map((c) => el('i', { className: c })));
      return [el('h2', {}, heads, name), el('ul', { className: 'films' }, ...list.map(tile))];
    }),
  );
}

async function refresh() {
  const { wish, partnerWish } = await store.get(['wish', 'partnerWish']);
  draw(merge(wish, partnerWish));
}

// ---------------------------------------------------------------- remove, undo, add

let undoTimer;
let removed = null;

async function remove(f) {
  await edit('remove', { id: f.id });
  removed = f.id;
  $('undo').firstElementChild.textContent = `“${f.title}” removed from ${f.theirs ? 'both your lists' : 'your list'}`;
  $('undo').hidden = false;
  clearTimeout(undoTimer);
  undoTimer = setTimeout(() => ($('undo').hidden = true), 9000);
}
$('undo').lastElementChild.addEventListener('click', () => {
  edit('restore', { id: removed });
  $('undo').hidden = true;
});

$('add').addEventListener('submit', (e) => {
  e.preventDefault();
  const title = $('name').value.trim();
  if (!title) return;
  edit('add', { film: { title } });
  $('name').value = '';
});

$('button').addEventListener('change', () => store.set({ wishButton: $('button').checked }));

// ---------------------------------------------------------------- partner

function showPartner(phase) {
  $('partner').textContent =
    phase === 'linked'
      ? 'Your partner is in the room, you see each other’s additions right away.'
      : 'Your list stays here. Your partner’s additions update when you meet in a room.';
}

let port = null;
function watchRoom() {
  if (port) return;
  port = chrome.runtime.connect({ name: 'popup' });
  port.onMessage.addListener(({ room }) => showPartner(room.phase));
  port.onDisconnect.addListener(() => {
    void chrome.runtime.lastError;
    port = null;
    showPartner('');
  });
}

chrome.storage.onChanged.addListener((c) => {
  if (c.wish || c.partnerWish) refresh();
  if (c.active?.newValue) setTimeout(watchRoom, 500);
});

$('button').checked = (await store.get('wishButton')).wishButton ?? true;
showPartner('');
await refresh();
watchRoom();
