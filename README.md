# LinkedIn Medya İndirici

LinkedIn akışındaki **görselleri ve videoları** profesyonel bir yan panel üzerinden indirmenizi, gönderileri **Word (.docx)** olarak dışa aktarmanızı ve indirme geçmişinizi tarih bilgisiyle takip etmenizi sağlayan bir Chrome eklentisidir (Manifest V3).

## Özellikler

- **Açılır pencere (popup):** O an görüntülediğiniz gönderiyi gösterir — kullanıcı adı, kısa paylaşım metni ve içeriğin küçük görseli. Alt kısımda "İndir" ve "Word'e aktar" butonları yer alır.
- **Sağ panel:** Popup'a tıklayınca tarayıcının sağında açılır. Gönderiler kartlar halinde, her gönderinin medyaları (görsel/video) alt alta listelenir.
- **İndir / İndirildi:** Her medyanın sağında bir buton bulunur. İndirildiğinde buton yeşil "İndirildi" rozetine dönüşür ve indirilme tarihi görünür.
- **Belge (PDF) indirme:** Bir gönderide LinkedIn'in **belge/sunum carousel'i** varsa, satırdaki **"PDF indir"** ile indirebilirsiniz. Eklenti, belge görüntüleyicideki **orijinal PDF bağlantısını** (LinkedIn'in "Download document" dosyası) bulup doğrudan indirir; bulunamazsa belgenin sayfa görüntülerini sırayla yakalayıp **tek bir PDF'e** birleştirir.
- **Toplu indirme:** Bir gönderide birden çok medya varsa, her satırdaki **onay kutusu** ile istediklerinizi seçip (veya "Tümünü seç") tek tıkla **toplu** indirebilirsiniz.
- **Word'e (.docx) aktarma:** Her gönderi kartının başlığındaki **"Word"** butonu (ve popup'taki "Word'e aktar" butonu) gönderiyi markalı, **Arial** ile biçimlenmiş okunaklı bir Word belgesi olarak indirir. Gönderi metni; başlık, numaralı başlıklar ("1.", "2." …) ve madde imleri ("-", "•") korunarak biçimlendirilir. Belge ayrıca miracozturk.com logosu/bağlantısı, gönderi sahibi, görseller (gömülü) ve kaynak bağlantısını içerir.
- **Korumalı (blob) video indirme:** Tarayıcıda oynayan ancak `blob:` olarak görünen videolar için akış yakalama yöntemi. Sayfanın yüklediği gerçek `.mp4`/HLS (`.m3u8`) akışı tespit edilerek indirilir.
- **Geçmiş:** Panelin sağ üstündeki "Geçmiş" butonu, daha önce indirdiğiniz tüm içerikleri (görsel, video ve Word belgeleri dahil) tarih bilgisiyle listeler. Her kayıttan klasörü açabilir veya kaydı geçmişten kaldırabilirsiniz.
- **Canlı güncelleme:** Akışta aşağı indikçe yeni medya bulunduğunda, üstteki **Yenile** düğmesi dolu maviye döner, kaç yeni öğe olduğunu gösteren bir **"+N" rozeti** ve ince bir vurgu çizgisiyle dikkat çeker. Dokununca yeni içerik yüklenir.

## Kurulum (geliştirici modu)

1. Bu klasörü bilgisayarınıza çıkartın (zip'ten açın).
2. Chrome'da adres çubuğuna `chrome://extensions` yazın.
3. Sağ üstteki **Geliştirici modu**'nu açın.
4. **Paketlenmemiş öğe yükle** (Load unpacked) butonuna tıklayın.
5. Açılan pencerede bu klasörü (`linkedin-media-downloader`) seçin.
6. LinkedIn'e gidin, akışta bir gönderiye gelin ve araç çubuğundaki eklenti simgesine tıklayın.

> Edge için: `edge://extensions` adresinden aynı adımlar geçerlidir.

## İndirilen dosyalar nereye gider?

Tüm medya ve Word belgeleri, tarayıcınızın **İndirilenler** klasörü altındaki **`LinkedIn-Medya/`** alt klasörüne kaydedilir.

## Word'e (.docx) aktarma hakkında

- Belge tamamen tarayıcı içinde, yerel olarak oluşturulur (sunucuya veri gönderilmez). Görseller eklentinin host izinleriyle indirilip belgeye gömülür.
- **Profesyonel tasarım:** Tüm metinler **Arial** yazı tipindedir. Belgede üstte markalı başlık (sola hizalı, kırpılmış logo + miracozturk.com), ince vurgu çizgisi, gönderi sahibi ve ünvanı, paylaşım metni, gömülü görseller ("Görsel N" başlıklarıyla) ve en altta kaynak bağlantısı bulunur.
- İçinde çok görsel olan gönderiler için **sağ paneli** kullanmanız önerilir; popup penceresi odağını kaybedince kapanabileceği için uzun işlemler yarıda kalabilir.

## Korumalı / blob video indirme nasıl çalışır?

LinkedIn videoları genellikle MSE (Media Source Extensions) ile oynatılır; bu yüzden `<video>` etiketi yalnızca bir `blob:` adresi gösterir. Eklenti, sayfanın arka planda istediği **gerçek akış adreslerini** (`webRequest` izniyle, yalnızca gözlemleyerek) yakalar ve videoyu yeniden oluşturur:

1. **HLS (`.m3u8`) / DASH (`.mpd`) manifesti:** Manifest yakalanır, en yüksek kaliteli temsil seçilir, **başlatma (init) segmenti + tüm medya segmentleri** indirilip tek bir oynatılabilir `.mp4` dosyasında birleştirilir (HLS'de AES-128 şifreli segmentler tarayıcının kripto API'siyle çözülür). Bu yöntem videoyu **baştan sona oynatmaya gerek kalmadan** tam olarak indirir.
2. **Doğrudan ilerlemeli `.mp4`:** Oynatıcı tek parça ilerlemeli bir dosya kullanıyorsa o dosya doğrudan indirilir.
3. **Yedek (parça birleştirme):** Manifest yakalanamazsa, oynatma sırasında yüklenen medya parçaları sıralı biçimde birleştirilir. Bunun eksiksiz olması için videoyu **baştan sona kesintisiz oynatmak** gerekir.
4. **Gerçek DRM (Widevine vb.):** Şifreli/DRM korumalı akışlar tasarımı gereği indirilemez; eklenti bu durumu dürüstçe bildirir.

> Önemli: Manifestin yakalanabilmesi için, eklentiyi yeniden yükledikten **sonra** videoyu sayfada oynatın (manifest oynatma başında bir kez istenir). Doğru video için, indir'e basmadan önce ilgili videoyu birkaç saniye oynatmanız yeterlidir.

## Notlar ve sınırlamalar

- **LinkedIn arayüzü değişebilir:** Eklenti, LinkedIn'in HTML yapısına (CSS sınıf adları) dayanır. LinkedIn arayüzünü güncellediğinde seçicilerin (`content.js` içindeki) güncellenmesi gerekebilir.
- **Görsel yakalama:** Görseller, gönderi içindeki medya kapsayıcılarından toplanır; avatar/tepki/emoji gibi arayüz görselleri elenir. Tembel (lazy) yüklenen görseller için `data-delayed-url`/`srcset` gibi öznitelikler de değerlendirilir.
- **Belge (PDF):** Belge görüntüleyici ayrı bir çerçevede (iframe) çalıştığı için eklenti bu çerçeveye de dahil edilir ve oradaki orijinal PDF bağlantısı ile tüm sayfa adreslerini okur. Orijinal PDF bağlantısı bulunursa **metni seçilebilen gerçek PDF** indirilir. Bulunamazsa PDF, sayfa görüntülerinden birleştirilir (bu durumda metin seçilemez) ve nadiren tüm sayfaların yüklenmesi için belgede gezinmek gerekebilir.
- **Sorumluluk:** İçerik indirirken/dışa aktarırken LinkedIn Kullanım Koşulları'na ve içeriklerin telif/fikri mülkiyet haklarına uymak kullanıcının sorumluluğundadır. Bu araç yalnızca erişiminiz olan içerikleri yerel olarak kaydetmek içindir.

## Dosya yapısı

```
linkedin-media-downloader/
├── manifest.json            # MV3 yapılandırması (downloads, storage, sidePanel, webRequest…)
├── content.js               # Sayfadan gönderi/medya çıkaran betik
├── background.js            # İndirme + geçmiş + video akışı yakalama (webRequest)
├── popup.html/.css/.js      # Açılır pencere (anlık içerik + hızlı işlemler)
├── sidepanel.html/.css/.js  # Sağ panel (akış + geçmiş + Word/video işlemleri)
├── docx-export.js           # Gönderiyi markalı .docx olarak üreten paylaşılan modül
├── pdf-build.js             # Belge sayfalarını tek PDF'e birleştiren istemci tarafı PDF yazıcı
├── theme.css                # Ortak tasarım sistemi
├── icons.js                 # SVG simge seti
├── assets/logo.png          # Word belgesindeki marka logosu
├── vendor/jszip.min.js      # .docx (OOXML) paketleme için JSZip
└── icons/                   # Eklenti simgeleri (16/48/128)
```
