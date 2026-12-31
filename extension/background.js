// Oda offscreen.html içinde yaşar; burası kurulum, rozet, kısayol ve istek listesi işlerini yapar.

importScripts('wishlist.js');

chrome.runtime.onStartup.addListener(() => chrome.storage.local.set({ active: false }));

chrome.runtime.onInstalled.addListener(async () => {
  await chrome.storage.local.set({ active: false });
  await inTurn(moveOldPicks);
  // Kurulumdan önce açılmış sekmeler yenilenmeden de çalışsın.
  for (const cs of chrome.runtime.getManifest().content_scripts) {
    for (const tab of await chrome.tabs.query({ url: cs.matches })) {
      chrome.scripting
        .executeScript({ target: { tabId: tab.id }, files: cs.js, world: cs.world || 'ISOLATED' })
        .catch(() => {});
    }
  }
});

const BADGE = {
  waiting: ['…', '#B8860B'],
  linked: ['2', '#1F7A5C'],
  muted: ['×', '#A8324A'],
  off: ['', '#000000'],
};

function setBadge(name) {
  const [text, color] = BADGE[name] || BADGE.off;
  chrome.action.setBadgeText({ text });
  chrome.action.setBadgeBackgroundColor({ color });
}

// ---------------------------------------------------------------- istek listesi
// Listeyi yalnızca burası yazar; işler sıraya girer ki iki sekmeden aynı anda eklenen film kaybolmasın.

let queue = Promise.resolve();
const inTurn = (job) => (queue = queue.then(job).catch((err) => console.error(err)));

const allowedHosts = chrome.runtime.getManifest().host_permissions.map((p) => p.match(/\/\/(?:\*\.)?([^/]+)/)[1]);

// Partnerden ya da sayfadan gelen film: adres yalnızca desteklenen sitelere gidebilir.
function cleanFilm(f) {
  const title = typeof f?.title === 'string' ? f.title.replace(/\s+/g, ' ').trim().slice(0, 150) : '';
  if (!title) return null;
  const https = (value) => {
    try {
      const u = new URL(value);
      return u.protocol === 'https:' && u.href.length < 1000 ? u : null;
    } catch {
      return null;
    }
  };
  const url = https(f.url);
  const known = url && allowedHosts.some((h) => url.hostname === h || url.hostname.endsWith(`.${h}`));
  return { title, url: known ? url.href : '', image: https(f.image)?.href || '', at: Number(f.at) || 0 };
}

async function editWish({ op, id, film }) {
  const { wish = wishlist.empty(), partnerWish } = await chrome.storage.local.get(['wish', 'partnerWish']);
  const theirs = partnerWish || wishlist.empty();
  if (op === 'add') {
    const f = cleanFilm(film);
    if (!f) return;
    id = wishlist.idOf(f);
    f.at = Math.max(Date.now(), (wish.gone[id] || 0) + 1, (theirs.gone[id] || 0) + 1);
    wish.items[id] = f;
  } else if (op === 'drop') delete wish.items[id]; // ben istemiyorum, partnerimin isteği kalır
  else if (op === 'remove') wish.gone[id] = Math.max(Date.now(), wish.items[id]?.at || 0, theirs.items[id]?.at || 0);
  else if (op === 'restore') delete wish.gone[id];
  await chrome.storage.local.set({ wish });
  chrome.runtime.sendMessage({ t: 'wish-out' }).catch(() => {});
}

// rows: filmler ve [kimlik, çıkarılma anı] çiftleri
async function savePartnerWish(rows) {
  const partnerWish = wishlist.empty();
  for (const row of Array.isArray(rows) ? rows.slice(0, 5000) : []) {
    if (Array.isArray(row)) {
      if (typeof row[0] === 'string' && /^(t|yt):/.test(row[0]) && row[1] > 0) partnerWish.gone[row[0].slice(0, 200)] = Number(row[1]);
      continue;
    }
    const f = cleanFilm(row);
    if (f?.at > 0) partnerWish.items[wishlist.idOf(f)] = f;
  }
  await chrome.storage.local.set({ partnerWish });
}

// 1.2 sürümündeki kartlarda "İzlerim" denenler listeye taşınır.
async function moveOldPicks() {
  const { picks, wish = wishlist.empty() } = await chrome.storage.local.get(['picks', 'wish']);
  if (!picks) return;
  const titles = await (await fetch('old-films.json')).json();
  for (const { id, title } of picks.own || []) titles[id] = title;
  for (const [id, at] of Object.entries(picks.votes || {})) {
    const f = at > 0 && cleanFilm({ title: titles[id], at });
    if (f) wish.items[wishlist.idOf(f)] ??= f;
  }
  await chrome.storage.local.set({ wish });
  await chrome.storage.local.remove(['picks', 'partnerPicks']);
}

async function openListPage() {
  const url = chrome.runtime.getURL('list.html');
  const [page] = (await chrome.runtime.getContexts({ contextTypes: ['TAB'] })).filter((c) => c.documentUrl === url);
  if (!page) return chrome.tabs.create({ url });
  await chrome.tabs.update(page.tabId, { active: true });
  await chrome.windows.update(page.windowId, { focused: true });
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg?.t === 'badge') setBadge(msg.name);
  else if (msg?.t === 'wish-in') inTurn(() => savePartnerWish(msg.rows));
  else if (msg?.t === 'show-list') openListPage();
  else if (msg?.t === 'wish') {
    inTurn(() => editWish(msg)).then(reply);
    return true; // cevap sonra gelecek
  } else if (msg?.t === 'wish-get') {
    inTurn(() => chrome.storage.local.get('wish')).then((s) => reply(s?.wish || wishlist.empty()));
    return true;
  }
});

chrome.storage.onChanged.addListener((changes) => {
  if (changes.active && !changes.active.newValue) setBadge('off');
});

chrome.commands.onCommand.addListener((command) => {
  if (command === 'toggle-mute') chrome.runtime.sendMessage({ t: 'toggle-mute' }).catch(() => {});
});
