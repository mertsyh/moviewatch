// The rules of the wish list. Shared by film pages, the popup, the list page and background.js.
//
// Storage holds two lists: wish = mine, partnerWish = the last copy from my partner.
//   items: { id: {title, url, image, at} }   wanted films, at = when it was added
//   gone:  { id: time }                      removed films; anything added before that time is hidden on both sides
globalThis.wishlist = (() => {
  const empty = () => ({ items: {}, gone: {} });

  // "INCEPTION" on Netflix and "Inception (Türkçe Dublaj)" on Prime should count as one film.
  const fold = (title) =>
    title
      .toLocaleLowerCase('tr')
      .replace(/[[(][^\])]*(dublaj|altyaz|sesli|dubbed|subtitle|\bov\b|\bomu\b|4k|uhd)[^\])]*[\])]/g, ' ')
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .replace(/ı/g, 'i')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();

  // Different YouTube videos can share a title, so the video id is used there.
  function idOf({ title, url }) {
    const video = url?.match(/youtube\.com\/watch\?v=([\w-]{11})/)?.[1];
    return video ? `yt:${video}` : `t:${fold(title) || title}`;
  }

  // Merges the two lists, newest first. mine / theirs: who wants it.
  function merge(mine, theirs) {
    mine ||= empty();
    theirs ||= empty();
    const films = new Map();
    for (const [who, list] of [['mine', mine], ['theirs', theirs]]) {
      for (const [id, f] of Object.entries(list.items)) {
        if (f.at <= Math.max(mine.gone[id] || 0, theirs.gone[id] || 0)) continue;
        const film = films.get(id) || { id, title: f.title, url: '', image: '', at: 0, mine: false, theirs: false };
        film[who] = true;
        film.url ||= f.url;
        film.image ||= f.image;
        film.at = Math.max(film.at, f.at);
        films.set(id, film);
      }
    }
    return [...films.values()].sort((a, b) => b.at - a.at);
  }

  const PLATFORMS = [
    [/(^|\.)netflix\.com$/, 'Netflix'],
    [/(^|\.)(primevideo\.com|amazon\.[a-z.]+)$/, 'Prime Video'],
    [/(^|\.)youtube\.com$/, 'YouTube'],
    [/(^|\.)disneyplus\.com$/, 'Disney+'],
    [/(^|\.)(hbomax|max)\.com$/, 'HBO Max'],
    [/(^|\.)mubi\.com$/, 'MUBI'],
    [/(^|\.)tabii\.com$/, 'tabii'],
    [/(^|\.)exxen\.com$/, 'Exxen'],
    [/(^|\.)gain\.tv$/, 'GAİN'],
    [/(^|\.)crunchyroll\.com$/, 'Crunchyroll'],
  ];
  // "Netflix", "Prime Video"...
  const placeOf = (url) => (url && PLATFORMS.find(([host]) => host.test(new URL(url).hostname))?.[1]) || '';

  return { empty, idOf, merge, placeOf };
})();
