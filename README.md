<p align="center">
  <img src="docs/hero.svg" width="100%" alt="Moviewatch: aynı film, aynı saniye, iki ayrı ev.">
</p>

Moviewatch, uzaktaki iki kişinin aynı filmi birlikte izlemesi için bir Chrome eklentisi ve web sitesidir. Biriniz durdurunca öbürünüzde de durur. İzlerken konuşur, yazışır, sıradaki filmi ortak listeden seçersiniz. Üyelik yok, ikinizin de aynı oda kodunu girmesi yeter.

<p align="center">
  <a href="#kurulum">Kurulum</a> ·
  <a href="#kullanım">Kullanım</a> ·
  <a href="#web-sürümü">Web sürümü</a> ·
  <a href="#eşitleme-nasıl-çalışıyor">Nasıl çalışıyor</a> ·
  <a href="#gizlilik">Gizlilik</a>
</p>

<img src="docs/sync.svg" width="100%" alt="Yan yana iki oynatıcı: soldaki durdurunca sağdaki de duruyor, sağdaki 48:20'ye sarınca soldaki de oraya geçiyor.">

## Neler yapıyor

- **Eşitleme:** Oynatma, durdurma, sarma ve hız iki tarafta birden değişir. Birinizde reklam çıkarsa ya da video yüklenirse öbürü bekler.
- **Sesli konuşma:** Ses doğrudan birbirinize gider. Partnerin konuşurken filmin sesi kısılır, susunca geri açılır.
- **Yazışma:** Film sayfasının sağ altında açılır. İstersen mikrofonu hiç açmadan yalnızca yazışabilirsin.
- **İstek listesi:** Film sitelerinde bir afişin üzerine gelip <kbd>+</kbd> düğmesine basınca film listeye girer. Odada buluştuğunuzda listeleriniz birleşir.

Eklenti şu sitelerde çalışır: YouTube, Netflix, Prime Video, Disney+, HBO Max, MUBI, tabii, Exxen, GAİN ve Crunchyroll. Ücretli sitelerde ikinizin de filmi açabilen bir hesabı olmalı.

## Kurulum

İkiniz de yapacaksınız, bir dakika sürer. Chrome 116 veya üstü gerekir.

1. Bu sayfada **Code → Download ZIP** ile projeyi indir ve kalıcı bir klasöre çıkar. Eklenti oradan çalıştığı için klasörü sonradan silme.
2. Chrome'da `chrome://extensions` adresini aç.
3. Sağ üstten **Geliştirici modu**'nu aç.
4. **Paketlenmemiş öğe yükle**'ye bas ve projenin içindeki `extension` klasörünü seç.
5. Yapboz simgesinden Moviewatch'ı araç çubuğuna sabitle.

**Güncellemek için** yeni dosyaları eskilerin üstüne yaz, `chrome://extensions` sayfasında Moviewatch'ın yenile simgesine bas ve film sekmesini yenile. Eklentiyi kaldırıp yeniden kurma, istek listen silinir. İkinizde de aynı sürüm olmalı.

## Kullanım

<img src="docs/eklenti.png" align="right" width="290" alt="Eklenti penceresi: iki kişi de koltuğunda, Metropolis'i birlikte izliyorlar.">

1. Biriniz Moviewatch simgesine basıp kodu kopyalasın ve öbürüne göndersin.
2. Öbürü kodu kendi Moviewatch penceresine yapıştırsın.
3. İkiniz de **Odaya gir**'e basın. İlk seferde mikrofon izni sorulur.
4. Aynı filmi açın, gerisi kendiliğinden eşitlenir.

Kod kaydedilir. Sonraki sefer yalnızca **Odaya gir**'e basmanız yeter.

| Kısayol | Ne yapar |
| --- | --- |
| <kbd>Alt</kbd> + <kbd>M</kbd> | Mikrofonu açar, kapatır |
| <kbd>Alt</kbd> + <kbd>Y</kbd> | Yazışmayı açar |

Kulaklık kullanırsanız filmin sesi mikrofona karışmaz.

<br clear="right">

### İstek listesi

<img src="docs/istek-listesi.png" width="100%" alt="İstek listesi sayfası: ikinizin de istediği ve yalnızca partnerinin istediği filmler ayrı gruplarda.">

Listeye film eklemek için odada olman gerekmez, tarayıcıyı kapatınca da silinmez. Afişteki düğmenin rengi filmi kimin eklediğini gösterir: mor listede yok, turuncu sen ekledin, yeşil partnerin ekledi.

## Web sürümü

<img src="docs/oda.gif" width="100%" alt="Web sürümünün ekran kaydı: odaya giriliyor, partner gelip koltuğa oturuyor, yazışılıyor ve 3, 2, 1 geri sayımı başlıyor.">

`web/` klasörü aynı odanın kurulum istemeyen hâlidir. Davet linkini gönderirsin, partnerin tıklayıp girer. Biriniz eklentide, öbürünüz sitede olabilir.

- **YouTube** videoları sayfanın içinde açılır ve eşitlenir.
- **Netflix, Prime gibi siteler** başka sayfaya gömülmeye izin vermez. Bunlar için filmin üstünde duran küçük bir pencere açılır: konuşur, yazışır, **Birlikte başlat** ile 3'ten geri sayıp aynı anda oynatırsınız. Küçük pencere bilgisayarda Chrome veya Edge ister.

Derleme adımı yok, dosyaları sunman yeter:

```bash
python -m http.server 8000 -d web
```

Sonra `http://localhost:8000` adresini aç. Partnerinin girebilmesi için klasörü HTTPS veren bir statik sunucuya koy. Tarayıcılar HTTPS olmayan sitelere mikrofon izni vermez.

## Eşitleme nasıl çalışıyor

```mermaid
flowchart LR
  A["Sen"] <-->|"ses, yazışma, eşitleme (WebRTC)"| B["Partnerin"]
  A -.->|"yalnızca buluşmak için"| P(["PeerJS sunucusu"])
  B -.-> P
```

İki taraf ortak bir durum üzerinde anlaşır: oynuyor mu, kaçıncı saniye, hangi hız. Bir şeye bastığında durumun sürüm numarası artar ve karşıya gider, büyük numara kazanır. Aynı anda basarsanız kimin kararının geçeceği bellidir, iki video birbiriyle çekişmez.

- **Gecikme:** Gidiş dönüş süresi ölçülür, yarısı film saatine eklenir.
- **Kayma:** Konumlar 1,5 saniyede bir karşılaştırılır. Fark üst üste iki kez yaklaşık 0,4 saniyeyi geçerse öndeki taraf fark kadar bekler, böylece kimse sahne kaçırmaz.
- **Reklam ve yükleme:** Öbür taraf reklamda 4 dakikaya, yüklemede 30 saniyeye kadar bekler. Beklemek istemezsen oynat'a bas.
- **Kopma:** 9 saniye yanıt gelmezse bağlantı kopmuş sayılır ve kendiliğinden yeniden kurulur.

### Bağlantı kurulamıyorsa

Bazı ağlar iki bilgisayarın doğrudan bağlanmasını engeller. Önce biriniz telefonunun internetini denesin. Olmazsa eklenti penceresindeki **Bağlantı kurulamıyorsa** bölümüne bir TURN sunucusunun bilgilerini girin, birinizin girmesi yeter. Web sürümünde TURN ayarı `web/room.js` dosyasının başındadır.

## Gizlilik

- Ses ve mesajlar WebRTC ile şifreli gider. TURN sunucusu eklemediysen arada başka sunucu yoktur.
- PeerJS'in ortak sunucusu yalnızca iki tarafı buluşturur, Google ve Cloudflare'ın STUN sunucuları ağ adresinizi bulmaya yarar.
- Yazışma hiçbir yere kaydedilmez, odadan çıkınca silinir.
- İstek listesi tarayıcında durur ve yalnızca partnerine gönderilir.
- Odada iki yer vardır. İkiniz içerideyken kodu bilen üçüncü biri giremez.

## Klasörler

```
extension/     Chrome eklentisi (Manifest V3)
  content.js     sayfadaki videoyu bulur ve eşitler
  offscreen.js   oda: bağlantı, mikrofon, ses
  background.js  rozet, kısayol, istek listesi
  wish.js        afişlerdeki + düğmesi
web/           kurulumsuz web sürümü
  watch.js       YouTube oynatıcısı ve eşitleme
  room.js        oda; offscreen.js ile aynı dili konuşur
docs/          bu sayfadaki görseller
```

Paket yöneticisi ve derleme adımı yok, hepsi düz JavaScript. Mesaj biçimini değiştirirsen `extension/offscreen.js` ile `web/room.js` dosyalarını birlikte güncelle.

## Kullanılanlar

[PeerJS](https://peerjs.com) (MIT) ve [Bricolage Grotesque](https://github.com/ateliertriay/bricolage) (OFL). Lisans metinleri `vendor/` klasörlerinde.
