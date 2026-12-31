// Emoji for the chat. The extension and the web version use the same file: keep both copies identical.
globalThis.chatKit = (() => {
  // How many emoji the message has if it has nothing else.
  let emojiOnly;
  try {
    emojiOnly = new RegExp('^(?:\\p{RGI_Emoji}\\s*)+$', 'v');
  } catch {
    emojiOnly = /^(?:\p{Extended_Pictographic}[\ufe0f\u200d\u{1f3fb}-\u{1f3ff}]*\s*)+$/u; // older browsers
  }
  const letters = (text) => [...new Intl.Segmenter().segment(text.replace(/\s/g, ''))].length;
  const countEmoji = (text) => (emojiOnly.test(text) ? letters(text) : 0);

  // Fills a message element. settled is called when an image changes its height.
  function fill(p, text, settled = () => {}) {
    p.textContent = text;
    const count = countEmoji(text);
    if (!count || count > 3) return;
    p.classList.add('jumbo');
    if (count > 1 || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    // A single emoji comes alive if Google has an animated version of it.
    // Not lazy: Chrome counts lazy images as the page's own, and film sites block those from other addresses.
    const img = new Image();
    img.alt = text;
    img.referrerPolicy = 'no-referrer';
    img.onload = () => {
      p.replaceChildren(img);
      settled();
    };
    img.src = `https://fonts.gstatic.com/s/e/notoemoji/latest/${[...text].map((c) => c.codePointAt(0).toString(16)).join('_')}/512.webp`;
  }

  const el = (tag, props = {}, ...children) => {
    const n = Object.assign(document.createElement(tag), props);
    n.append(...children);
    return n;
  };

  // loadEmoji() -> emoji.json, store: {get(key), set(key, value)}, both async
  function createPicker({ input, button, loadEmoji, store }) {
    const find = el('input', { type: 'search', autocomplete: 'off', spellcheck: false, maxLength: 60, placeholder: 'Search emoji' });
    const body = el('div', { className: 'found' });
    const box = el('section', { className: 'picker', hidden: true }, find, body);
    find.setAttribute('aria-label', 'Search emoji');
    box.setAttribute('aria-label', 'Emoji');

    let emoji = null;
    let recent = [];
    let timer;

    const note = (text) => body.replaceChildren(el('p', { className: 'hint', textContent: text }));

    function insert(ch) {
      input.setRangeText(ch, input.selectionStart, input.selectionEnd, 'end');
      recent = [ch, ...recent.filter((c) => c !== ch)].slice(0, 16);
      store.set('recentEmoji', recent);
    }
    const key = ([ch, name]) => el('button', { type: 'button', textContent: ch, title: name, onclick: () => insert(ch) });
    const group = (name, list) => [el('h3', { textContent: name }), el('div', { className: 'keys' }, ...list.map(key))];

    async function show() {
      body.scrollTop = 0;
      if (!emoji) {
        note('Loading');
        emoji = await loadEmoji().catch(() => null);
        recent = (await store.get('recentEmoji')) || [];
        if (!emoji) return note('Emoji couldn’t be loaded. Reload the page.');
      }
      const q = find.value.trim().toLowerCase();
      if (!q) {
        const names = new Map(emoji.flatMap(([, list]) => list));
        body.replaceChildren(
          ...(recent.length ? group('Recent', recent.map((ch) => [ch, names.get(ch) || ch])) : []),
          ...emoji.flatMap(([name, list]) => group(name, list)),
        );
        return;
      }
      // Words that start with the query first, names before keywords.
      const score = ([, name, words]) =>
        name.startsWith(q) ? 0 : ` ${name}`.includes(` ${q}`) ? 1 : ` ${words}`.includes(` ${q}`) ? 2 : 9;
      const hits = emoji
        .flatMap(([, list]) => list)
        .map((e) => [score(e), e])
        .filter(([s]) => s < 9)
        .sort((a, b) => a[0] - b[0])
        .slice(0, 80);
      if (hits.length) body.replaceChildren(el('div', { className: 'keys' }, ...hits.map(([, e]) => key(e))));
      else note(`No emoji for “${find.value.trim()}”`);
    }

    function open() {
      box.hidden = false;
      button.setAttribute('aria-expanded', 'true');
      show();
    }

    function close() {
      if (box.hidden) return false;
      clearTimeout(timer);
      box.hidden = true;
      find.value = '';
      button.setAttribute('aria-expanded', 'false');
      return true;
    }

    find.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(show, 60);
    });
    // Picking an emoji must not take the focus away from the message.
    box.addEventListener('mousedown', (e) => !e.target.closest('input') && e.preventDefault());
    button.addEventListener('click', () => close() || open());
    button.setAttribute('aria-expanded', 'false');

    return { box, close };
  }

  // Colours come from the page: --raise --line --soft
  const css = `
    .picker { flex: none; display: flex; flex-direction: column; height: 260px; max-height: 62%; margin-bottom: 8px; border-top: 1px solid var(--line); }
    .picker input { flex: none; margin: 10px 10px 0; padding: 7px 10px; border: 1px solid var(--line); border-radius: 8px; background: none; color: inherit; font: inherit; min-width: 0; }
    .picker input::-webkit-search-cancel-button { display: none; }
    .found { flex: 1; min-height: 0; margin-top: 8px; padding: 0 10px 10px; overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin; scrollbar-color: var(--line) transparent; }
    .found h3 { margin: 10px 0 4px; font-size: 12px; font-weight: 600; color: var(--soft); }
    .found h3:first-child { margin-top: 2px; }
    .found .hint { margin: 0; padding: 8px 0; color: var(--soft); }
    .keys { display: grid; grid-template-columns: repeat(auto-fill, minmax(34px, 1fr)); content-visibility: auto; contain-intrinsic-size: auto 400px; }
    .keys button { display: grid; place-items: center; height: 34px; padding: 0; border-radius: 7px; background: none; font: 21px/1 "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif; }
    .keys button:hover { background: var(--raise); }
    .log .jumbo { padding: 2px 0; background: none; font: 44px/1.15 "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif; }
    .log .jumbo img { display: block; width: 84px; height: 84px; }
  `;

  return { fill, createPicker, css };
})();
