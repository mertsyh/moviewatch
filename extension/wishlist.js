// İstek listesinin kuralları. Film sayfaları, popup, liste sayfası ve background.js ortak kullanır.
//
// Depoda iki liste durur: wish = benimki, partnerWish = partnerimden gelen son kopya.
//   items: { id: {title, url, image, at} }   istenen filmler, at = eklendiği an
//   gone:  { id: an }                        listeden çıkarılanlar; bu andan önce eklenmiş olanlar iki tarafta da görünmez
globalThis.wishlist = (() => {
  const empty = () => ({ items: {}, gone: {} });

  // Aynı film Netflix'te "INCEPTION", Prime'da "Inception (Türkçe Dublaj)" yazsa da tek film sayılsın.
  const fold = (title) =>
    title
      .toLocaleLowerCase('tr')
      .replace(/[[(][^\])]*(dublaj|altyaz|sesli|dubbed|subtitle|\bov\b|\bomu\b|4k|uhd)[^\])]*[\])]/g, ' ')
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .replace(/ı/g, 'i')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();

  // YouTube'da farklı videolar aynı adı taşıyabildiği için orada video kimliği geçerli.
  function idOf({ title, url }) {
    const video = url?.match(/youtube\.com\/watch\?v=([\w-]{11})/)?.[1];
    return video ? `yt:${video}` : `t:${fold(title) || title}`;
  }

  // İki listeyi birleştirir, en yeni en başta. mine / theirs: kim istiyor.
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
    [/(^|\.)netflix\.com$/, 'Netflix’te'],
    [/(^|\.)(primevideo\.com|amazon\.[a-z.]+)$/, 'Prime Video’da'],
    [/(^|\.)youtube\.com$/, 'YouTube’da'],
    [/(^|\.)disneyplus\.com$/, 'Disney+’ta'],
    [/(^|\.)(hbomax|max)\.com$/, 'HBO Max’te'],
    [/(^|\.)mubi\.com$/, 'MUBI’de'],
    [/(^|\.)tabii\.com$/, 'tabii’de'],
    [/(^|\.)exxen\.com$/, 'Exxen’de'],
    [/(^|\.)gain\.tv$/, 'GAİN’de'],
    [/(^|\.)crunchyroll\.com$/, 'Crunchyroll’da'],
  ];
  // "Netflix’te", "Prime Video’da"...
  const placeOf = (url) => (url && PLATFORMS.find(([host]) => host.test(new URL(url).hostname))?.[1]) || '';

  return { empty, idOf, merge, placeOf };
})();
