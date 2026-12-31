// Puts a "+" on the corner of the poster under the cursor on film pages. Works outside a room too.
(() => {
  if (globalThis.__moviewatchWish) return;
  globalThis.__moviewatchWish = true;
  document.querySelector('moviewatch-wish')?.remove(); // left over from the old copy if the extension was reloaded

  // link: which film an address leads to. named: recognise posters without a link by their name.
  const SITES = [
    { host: /(^|\.)youtube\.com$/, youtube: true },
    {
      host: /(^|\.)netflix\.com$/,
      link: /\/title\/(\d+)|[?&]jbv=(\d+)|\/watch\/(\d+)/,
      // The window that opens on hover also has episode links; the card counts as one film.
      card: '.previewModal--wrapper.mini-modal, .title-card-container, .titleCard--container',
      url: (id) => `https://www.netflix.com/title/${id}`,
      search: (title) => `https://www.netflix.com/search?q=${encodeURIComponent(title)}`,
      watching: () => location.pathname.includes('/watch/'),
    },
    { host: /(^|\.)(primevideo\.com|amazon\.[a-z.]+)$/, link: /\/detail\/(?:[^/?]+\/)?([A-Z0-9]{10,})/ },
    { host: /(^|\.)disneyplus\.com$/, link: /\/browse\/(entity-[\w-]+)|\/(?:movies|series)\/[^/]+\/(\w+)/, named: true },
    { host: /(^|\.)(hbomax|max)\.com$/, link: /\/(?:movie|show|series|mini-series|standalone)s?\/(?:[^/]+\/)*([\w-]{8,})/, named: true },
    { host: /(^|\.)mubi\.com$/, link: /\/films\/([\w-]+)/, named: true },
    { host: /(^|\.)tabii\.com$/, link: /\/(?:detail|watch)\/(\d+)/, named: true },
    { host: /(^|\.)exxen\.com$/, link: /\/detay\/[^/]+\/[^/]+\/(\d+)/, named: true },
    { host: /(^|\.)crunchyroll\.com$/, link: /\/series\/(\w+)/, named: true },
    { host: /./, link: /(?!)/, named: true },
  ];
  const site = SITES.find((s) => s.host.test(location.hostname));

  // -------------------------------------------------------------- read the poster

  const contains = (r, x, y) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  const linkId = (href) => href?.match(site.link)?.slice(1).find(Boolean);
  const linksIn = (el) => (el.matches('a[href]') ? [el] : []).concat([...el.querySelectorAll('a[href]')]);

  // Names of small images such as age ratings and logos are not film titles.
  const isTitle = (t) => !!t && t.length < 150 && !/^(true|\d{1,2}\s?\+)$|\blogo/i.test(t);

  function clean(text) {
    let t = (text || '').replace(/\s+/g, ' ').trim();
    if (site.card) t = t.replace(/^Go to /, '');
    return t.replace(/ detayları$/, '');
  }

  // The posters inside a card, largest first.
  function pictures(el) {
    const list = [];
    for (const n of [el, ...[...el.querySelectorAll('*')].slice(0, 150)]) {
      const img = n.tagName === 'IMG';
      const src = img
        ? n.currentSrc || n.src
        : getComputedStyle(n).backgroundImage.match(/^url\("(https:[^"]+)"\)/)?.[1];
      if (!src || /placeholder/i.test(src)) continue;
      const r = n.getBoundingClientRect();
      if (r.width >= 90 && r.height >= 50) list.push({ src, r, area: r.width * r.height + (img ? 1 : 0), alt: img ? clean(n.alt) : '' });
    }
    return list.sort((a, b) => b.area - a.area);
  }

  function describe(el, a) {
    const pics = pictures(el);
    const title = [
      () => el.closest('[data-card-title]')?.dataset.cardTitle || el.querySelector('[data-card-title]')?.dataset.cardTitle,
      () => pics.find((p) => isTitle(p.alt))?.alt,
      () => a?.getAttribute('aria-label') || a?.title,
      () => el.getAttribute('aria-label'),
      () => el.querySelector('h1, h2, h3, .fallback-text')?.textContent,
      () => a?.innerText.trim().split('\n')[0],
    ].reduce((t, read) => t || [clean(read())].find(isTitle), '');
    if (!title) return null;
    return { title, image: pics.find((p) => p.src.startsWith('https:'))?.src || '', pics };
  }

  function urlOf(a, title) {
    const id = linkId(a?.href);
    if (id && site.url) return site.url(id);
    if (!a) return site.search?.(title) || '';
    const u = new URL(a.href);
    // Prime appends tracking data to the address; everything after the film id is dropped.
    const path = id && u.pathname.includes(id) ? u.pathname.slice(0, u.pathname.indexOf(id) + id.length) : u.pathname;
    return u.origin + (/primevideo|amazon/.test(u.hostname) ? path : u.pathname);
  }

  // Walk up from the element under the cursor; the widest box holding a single film is that film's card.
  function cardAt(el, x, y) {
    let found = null;
    const own = site.card && el.closest(site.card);
    if (own) {
      const links = linksIn(own).filter((a) => linkId(a.href));
      found = { el: own, a: links.find((a) => !a.href.includes('/watch/')) || links[0] };
    }
    for (let n = el, i = 0; !own && n && n !== document.body && i < 14; n = n.parentElement, i++) {
      const box = n.getBoundingClientRect();
      if (box.height > innerHeight * 1.3) break;
      const films = new Map();
      for (const a of linksIn(n)) {
        const id = linkId(a.href);
        if (id && !films.has(id)) films.set(id, a);
        if (films.size > 1) break;
      }
      const names = new Set();
      for (const img of n.tagName === 'IMG' ? [n] : n.querySelectorAll('img[alt]')) {
        const r = img.getBoundingClientRect();
        if (r.width >= 90 && r.height >= 50 && isTitle(clean(img.alt))) names.add(clean(img.alt));
        if (names.size > 1) break;
      }
      if (films.size > 1 || names.size > 1) break;
      const [a] = films.values();
      if (a) found = { el: n, a };
      else if (site.named && names.size && !found?.a) found = { el: n, a: null };
    }
    if (!found) return null;

    const film = describe(found.el, found.a);
    if (!film) return null;
    const box = found.el.getBoundingClientRect();
    const pic = film.pics.find((p) => contains(p.r, x, y));
    const small = box.width < 900 && box.height < 640;
    if (!pic && !small) return null;
    if (!found.a) {
      // A card without a link: the cursor must be on an image that is really poster-sized.
      if (!pic || pic.r.height < 90) return null;
      const around = el.closest('a[href]');
      if (around && new URL(around.href).hostname === location.hostname) found.a = around;
    }
    const main = pic || film.pics[0]; // the cursor may also be on the text part of an opened card
    const spot = (main && corner(main.r, found.el, y)) || corner(box, found.el, y) || { left: x, top: y - 52 };
    return { title: film.title, image: film.image, url: urlOf(found.a, film.title), el: found.el, ...spot };
  }

  // The first visible spot down the poster's left edge. The corner may be under the top menu or cropped.
  function corner(r, el, y) {
    const left = Math.max(r.left, 0);
    for (let top = Math.max(r.top, 0); top < y; top += 16) {
      const hit = document.elementsFromPoint(left + 26, top + 26).find((n) => n !== host);
      if (hit && el.contains(hit)) return { left, top };
    }
    return null;
  }

  // The film's own page: the top part of the page instead of a poster.
  function pageFilm(y) {
    if (!site.link || !linkId(location.href) || scrollY > 250 || y > innerHeight * 0.75) return null;
    const playing = [...document.querySelectorAll('video')].some((v) => v.duration > 240 && v.getBoundingClientRect().width > innerWidth * 0.6);
    if (playing) return null;
    const h1 = document.querySelector('h1');
    const title = [h1?.querySelector('img')?.alt, h1?.textContent].map(clean).find(isTitle);
    if (!title) return null;
    const image = [...document.images]
      .filter((i) => i.currentSrc.startsWith('https:') && !/\.svg|logo/i.test(i.currentSrc))
      .map((i) => ({ src: i.currentSrc, r: i.getBoundingClientRect() }))
      .filter(({ r }) => r.width > 250 && r.height > 140 && r.top < innerHeight)
      .sort((a, b) => b.r.width * b.r.height - a.r.width * a.r.height)[0]?.src;
    return { title, image: image || '', url: urlOf({ href: location.href }, title), left: 16, top: 88 };
  }

  function youtubeAt(el) {
    // The preview that plays on hover is a separate box whose link has zero height.
    const thumb = el.closest('ytd-video-preview, ytd-thumbnail, yt-thumbnail-view-model') || el.closest('a[href*="/watch?v="]');
    if (!thumb) return null;
    const a = [thumb, thumb.closest('a[href*="/watch?v="]'), ...thumb.querySelectorAll('a[href*="/watch?v="]')].find((n) => n?.href);
    const id = a?.href.match(/[?&]v=([\w-]{11})/)?.[1];
    const box = thumb.getBoundingClientRect();
    if (!id || box.width < 120 || box.height < 65) return null;
    let title = '';
    for (const b of document.querySelectorAll(`a[href*="v=${id}"]`)) {
      const text = b.querySelector('img, video') ? '' : (b.querySelector('#video-title') || b).textContent.trim();
      title = b.title || b.closest('h3')?.title || (/^[\d:.\s]*$/.test(text) ? '' : text.split('\n')[0]);
      if (title) break;
    }
    if (!title) return null;
    return {
      title: title.replace(/\s+/g, ' ').trim().slice(0, 150),
      url: `https://www.youtube.com/watch?v=${id}`,
      image: `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
      el: thumb,
      left: box.left,
      top: box.top,
    };
  }

  function filmAt(x, y) {
    const el = document.elementFromPoint(x, y);
    if (!el || document.fullscreenElement || site.watching?.()) return null;
    if (el === host) return current; // the cursor is on our button
    if (site.youtube) return youtubeAt(el);
    return cardAt(el, x, y) || pageFilm(y);
  }

  // -------------------------------------------------------------- button

  const host = document.createElement('moviewatch-wish');
  host.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;z-index:2147483646;pointer-events:none';
  const ui = host.attachShadow({ mode: 'closed' });
  ui.innerHTML = `
    <style>
      button { position: fixed; display: flex; align-items: center; height: 36px; min-width: 36px; padding: 0 9px; border: 0; border-radius: 18px;
        background: #26102b; color: #f3eaf4; box-shadow: 0 0 0 1.5px #f3eaf466, 0 4px 16px #0009; cursor: pointer; pointer-events: auto;
        font: 600 14px/1 "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif; white-space: nowrap; }
      button:hover { background: #4a2550; }
      svg { flex: none; width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 2.4; stroke-linecap: round; stroke-linejoin: round; }
      .theirs { background: #7fe0c3; color: #26102b; } .theirs:hover { background: #9af0d6; }
      .mine { background: #ffb86b; color: #26102b; } .mine:hover { background: #ffc78a; }
      .mine.theirs { background: linear-gradient(100deg, #ffb86b 50%, #7fe0c3 50%); }
      .check, .mine .plus { display: none; } .mine .check { display: block; }
      span { display: none; padding: 0 5px 0 8px; } button:hover span, .say span { display: block; }
      .mine.theirs:hover { background: #ffb86b; }
      [hidden] { display: none; }
    </style>
    <button type="button" tabindex="-1" hidden>
      <svg class="plus" viewBox="0 0 18 18" aria-hidden="true"><path d="M9 3v12M3 9h12"/></svg>
      <svg class="check" viewBox="0 0 18 18" aria-hidden="true"><path d="M3.5 9.5l4 4 7-8.5"/></svg>
      <span></span>
    </button>`;
  const button = ui.querySelector('button');
  const label = ui.querySelector('span');

  let films = new Map(); // the shared list
  let enabled = true;
  let current = null;

  function paint() {
    if (!current) return;
    const f = films.get(wishlist.idOf(current));
    button.className = `${f?.mine ? 'mine' : ''} ${f?.theirs ? 'theirs' : ''}`;
    label.textContent = f?.mine
      ? f.theirs
        ? 'You both want this'
        : 'On your list, click to remove'
      : f?.theirs
        ? 'Your partner wants this, add it too'
        : 'Add to wish list';
    button.setAttribute('aria-label', `${current.title}: ${label.textContent}`);
  }

  // Don't let the button run from the cursor while the card grows: it stays put if it is still over the card.
  function stillOn(film) {
    if (!current || !film.el || wishlist.idOf(film) !== wishlist.idOf(current)) return false;
    const r = button.getBoundingClientRect();
    const hit = document.elementsFromPoint(r.left + 18, r.top + 18).find((n) => n !== host);
    return !!hit && film.el.contains(hit);
  }

  function show(film) {
    const stay = stillOn(film);
    // The opened window may carry the episode's address instead of the show's; the one from the first card is right.
    if (current && wishlist.idOf(film) === wishlist.idOf(current)) film.url = current.url || film.url;
    current = film;
    if (!host.isConnected) document.documentElement.append(host);
    if (!stay) {
      button.style.left = `${Math.min(innerWidth - 44, Math.max(8, film.left + 8))}px`;
      button.style.top = `${Math.min(innerHeight - 44, Math.max(8, film.top + 8))}px`;
    }
    button.hidden = false;
    paint();
  }

  function hide() {
    current = null;
    button.hidden = true;
  }

  button.addEventListener('click', async () => {
    if (!current) return;
    const { title, url, image } = current;
    const id = wishlist.idOf(current);
    const op = films.get(id)?.mine ? 'drop' : 'add';
    try {
      await chrome.runtime.sendMessage({ t: 'wish', op, id, film: { title, url, image } });
    } catch {
      label.textContent = 'The extension was updated, reload the page';
    }
  });
  button.addEventListener('mousedown', (e) => e.preventDefault()); // keep focus on the page
  for (const type of ['click', 'dblclick', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'contextmenu']) {
    host.addEventListener(type, (e) => e.stopPropagation());
  }

  // -------------------------------------------------------------- follow the cursor

  let x = -1;
  let y = -1;
  let movedAt = 0;
  let timer = null;
  let missing = 0;

  function look() {
    timer = null;
    if (!chrome.runtime?.id) {
      // The extension was reloaded; this copy no longer works.
      stop.abort();
      return hide();
    }
    const film = enabled && x >= 0 ? filmAt(x, y) : null;
    if (film) {
      missing = 0;
      if (film !== current) show(film);
    } else if (current && ++missing > 1) hide();
    // A card can grow and move even while the cursor is still.
    if (current || performance.now() - movedAt < 2000) timer = setTimeout(look, 180);
  }

  const soon = () => {
    movedAt = performance.now();
    timer ??= setTimeout(look, 60);
  };
  const stop = new AbortController();
  const on = { passive: true, capture: true, signal: stop.signal };
  document.addEventListener(
    'pointermove',
    (e) => {
      if (e.pointerType === 'touch') return;
      x = e.clientX;
      y = e.clientY;
      soon();
    },
    on,
  );
  document.addEventListener(
    'scroll',
    (e) => {
      // When the cursor reaches the button, Prime closes the card and scrolls the row; keep the button under the cursor.
      if (e.target !== document && button.matches(':hover')) return;
      hide();
      soon();
    },
    on,
  );
  document.documentElement.addEventListener(
    'mouseleave',
    () => {
      x = -1;
      hide();
    },
    { passive: true, signal: stop.signal },
  );

  async function load() {
    const s = await chrome.storage.local.get(['wish', 'partnerWish', 'wishButton']);
    films = new Map(wishlist.merge(s.wish, s.partnerWish).map((f) => [f.id, f]));
    enabled = s.wishButton ?? true;
    if (enabled) paint();
    else hide();
  }
  chrome.storage.onChanged.addListener((c) => (c.wish || c.partnerWish || c.wishButton) && load());
  load();
})();
