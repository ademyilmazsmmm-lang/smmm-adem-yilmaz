# Luca Toplu e-Fatura İndirme Botu

Luca'da her firma için tek tek yaptığınız **Akıllı Entegrasyon Noktası → e-Arşiv Alış Faturaları → GİB'den Getir → Seçilenleri İndir** işlemini
tüm firmalar için sırayla otomatik yapar. İndirilen dosyaları ve fatura listelerini bilgisayarınızda firma bazında klasörlere kaydeder.

**Giriş bilgileri yalnızca bu bilgisayardaki `ayarlar.json`'da tutulur** (başka yere gönderilmez); girilirse
bot Luca'ya kendisi girer, girilmezse tarayıcıyı açar ve girişi **siz elle** yaparsınız. Sonrasındaki tekrar eden işi bot devralır.

## Lisans ve kurulum paketi

Program imzalı bir lisans dosyasıyla (`lisans.json`) çalışır; bitiş tarihinden sonra `luca_bot.py` ve arayüzdeki
"Çalıştır" düğmeleri durur, bitime 30 gün kala açılışta uyarılır. Yeni lisans: alttaki **Sürüm** yazısına tıklayın →
Hakkında → Evet → lisans dosyasını seçin. Müşavirlere dağıtılacak `setup.exe` ve lisans üretimi için
[`../setup/README.md`](../setup/README.md).

## Kurulum (tek seferlik)

> **Hiç bilgisayar bilgisi olmayan biri için adım adım rehber: `OKU-BENI-ONCE.txt`** (Python'u nasıl kuracağınız, sihirbaz ve sorun giderme). Python kurulu değilken herhangi bir .bat dosyasını çalıştırırsanız program bunu söyler, Python indirme sayfasını ve bu rehberi kendisi açar.

1. **Python kurun:** https://www.python.org/downloads/ — kurulum ekranındaki
   **"Add python.exe to PATH"** kutusunu mutlaka işaretleyin, sonra "Install Now".
2. **`kurulum.bat`** dosyasına çift tıklayın. Gerekli her şeyi kendisi kurar.

Tarayıcı olarak **Playwright'in kendi Chromium'u** kullanılır (`tarayici-indir.bat` ile bir kez inen tarayıcı).
Bulunamazsa bilgisayardaki Chrome, sonra Edge denenir.

**Neden kurulu Chrome değil:** HP Sure Click gibi güvenlik yazılımları sistemdeki Chrome ve Edge'e kanca
takıp indirilen dosyayı izole ortamda açmaya çalışıyor ve tarayıcıyı indirme anında çökertiyor.
Paketli Chromium bu kancanın dışında kalıyor. Makinenizde böyle bir yazılım yoksa `ayarlar.json`'a
`"tarayici": "chrome"` yazarak kurulu Chrome'a dönebilirsiniz.

Komutla yapmayı tercih ederseniz, bu klasörde komut istemi açıp:

```
pip install -r requirements.txt
python -m playwright install chromium
```

## Arayüz (en kolay yol): `luca-arayuz.bat`

Komut satırı kullanmadan, pencereden çalıştırmak için `luca-arayuz.bat`'a çift tıklayın
(arkada siyah pencere kalmaz: arayüz konsolsuz `pythonw` ile açılır; `.bat` bunu bulamazsa arayüz
kendisini konsolsuz yeniden başlatır. Hiçbiri olmazsa küçültülmüş bir siyah pencere kalır, onu kapatmayın).

1. **Luca Girişi › Değiştir**: Üye No, Kullanıcı Adı, Parola (ve varsa iki aşamalı giriş
   anahtarı) bir kez girilir, `ayarlar.json`'a kaydedilir. Program Luca'ya kendisi girer.
2. **Firma Listesi**: firma listesi artık Luca'dan alınır (ayrıca Excel yüklenmez, şablon indirilmez).
   Ekran sütunlarında **✓ = sorgulanır, X = sorgulanmaz** (boş = sorgulanır).
   **KDV Devri ve Ekran Seçimi** listeyi tablo olarak açar: her firmanın Devreden KDV'sini yazar,
   hangi ekranın sorgulanacağını kutucuklarla işaretlersiniz; alttan firma eklenir, ✕ ile çıkarılır.
   **Kaydet** Excel'e yazar (önce `firmalar.yedek-...xlsx` yedeği alınır; diğer sütun ve sayfalara
   dokunulmaz). Liste hiç yoksa ilk kullanımda yeni bir `firmalar.xlsx` oluşturulur.
   **Luca'dan Firma Çek** (soldaki buton) Luca'nın **Yönetici › Müşteri İşlemleri › Müşteri Listesi**
   ekranını açar, **Filtre**'de **Yıl**'ı tarih aralığının yılına (örn. 2026) getirip **Ara**'ya basar
   ve o yılın firmalarını açılış/kapanış tarihleriyle okur. Sonra `firmalar.xlsx` ile farkı gösterilir
   (yeni firmalar, güncellenecek açılış/kapanış, Luca'nın o yıl listesinde olmayan firmalar);
   **Tabloya Uygula**'ya basmadan dosyaya yazılmaz. Liste Luca'yı yansıtır: Luca'da olmayan firmalar
   çıkarılır (kutucuktan vazgeçilebilir), yeni firmalar tüm ekranlar işaretli eklenir; listede kalan
   firmaların ekran seçimleri ve Devreden KDV'si değişmez (yedek alınır). Luca'da kapanışı boş olan firmanın tablodaki kapanışı korunur, kapanış tarihi dönem sonuysa
   (31/12) firma açık sayılır. Okunan ham liste `indirilenler\luca-musteri-listesi.json`'a, ekran
   görüntüsü ve sayfa kaynağı günlük klasörün `tani` klasörüne kaydedilir. Komut satırından:
   `python luca_bot.py --firma-listesi-cek --yil 2026`.
   **Luca'dan Devir Çek** (KDV Devri penceresinde) Luca'da **Muhasebe › Beyannameler › GİB Beyanname
   Takip** ekranını açar, **Filtre**'de dönemi (kontrol edilen dönemin bir önceki ayı, örn. Eylül
   kontrolü için Ağustos), Beyanname Durum = Onaylanmış ve Beyanname = KDV1 seçip **Beyannameleri
   Listele**'ye basar, başlıktaki kutuyla hepsini seçer ve **Toplu İşlemler**'deki "beyanname ve tahakkuk
   dosyalarını indirmek için buraya" bağlantısıyla hepsini tek ZIP olarak indirir. ZIP'ten tahakkuk
   dosyaları atılır, beyanname PDF'leri `indirilenler\beyannameler\<tarih>` klasörüne çıkarılır ve
   aşağıdaki "Beyannameden Devir Al" mantığıyla devirler tabloya yazılır (Kaydet'e kadar dosyaya geçmez).
   Bu ekran Luca'da **ayrı pencerede** açılır (bot onu kendisi bulur, iş bitince kapatır). Menü yolu her
   defter türünde aynıdır ama ilk basamak firmanın modul sekmesidir: genel muhasebede **Muhasebe**,
   serbest meslekte **Ser.Mes.Defteri**, işletmede **İşletme Defteri**; bot bu sekmeyi kendisi bulur.
   Menü hiç bulunamazsa bot firmaları dener ve bulduğunu `indirilenler\beyanname-firmasi.txt`'e yazıp sonraki
   seferde ilk onu dener (`ayarlar.json`'a `"beyanname_firmasi": "FİRMA ADI"` yazılarak da verilebilir).
   Filtredeki yıl listesi seçili firmanın çalışma dönemine bağlıdır (2025 firmasında 2024/2025); bot bu yüzden
   kontrol edilen yılın dönemi açık bir firma seçer, gerekirse firmanın o yılın dönemine geçer.
   Menü yolu değişirse `ayarlar.json`'a `"beyanname_menusu": "Muhasebe > Beyannameler > GİB Beyanname
   Takip"` biçiminde yeni yol yazılabilir. Komut satırından: `python luca_bot.py --beyanname-cek
   --baslangic 01/09/2026 --bitis 30/09/2026`.
   **Beyannameden Devir Al** ile KDV1 beyannamesi PDF'leri (birden çok seçilebilir) okunur, devir
   tabloya yazılır. Kontrol edilen dönem Eylül ise **Ağustos** beyannamesinin "Sonraki Döneme
   Devreden" satırı ya da Eylül beyannamesinin "101 - Önceki Dönemden Devreden" satırı alınır (ikisi
   aynı tutardır; ana penceredeki tarih aralığı dönemi belirler). Firma, beyannamedeki unvandan ve
   dosya adındaki kısa addan bulunur; bulunamayan, dönemi tutmayan ya da okunamayan dosyalar sonuç
   listesinde gösterilir. Düzeltme beyannamesi varsa en son onaylanan alınır. Tutarlar **Kaydet**'e
   basınca dosyaya yazılır.
   Tek firma için "Sadece bu firma" kutusuna adını yazın.
3. **Tarih Aralığı** ve **Ekranlar**'ı seçip **Çalıştır**'a basın. İlerleme ve log pencerede
   canlı akar. **Durdur** (bota `durdur.istek` dosyasıyla haber verir, bot bir sonraki bekleme adımında
   görüp) o ana kadarki sonuçları kaydederek durdurur; tekrar Çalıştır'a basınca
   kaldığı yerden sürer ("Bugün bitenleri atla" işaretliyse).

**İndirme seçenekleri (sol panel › İndirme):** *Fatura (XML belge paketi) indir* ve *Excel fatura listesi indir* ayrı ayrı
açılıp kapanır. Örnek: aynı ayı iki kez sorgulayacaksanız (15 Ekim'de ve KDV beyanından önce 24 Ekim'de) ikisini de
işaretli bırakırsanız her seferinde yeni gün klasörüne hem XML hem Excel iner; ikinci sorguda yalnızca biri yetiyorsa
diğerini kapatabilirsiniz. Excel kapalıyken tutar/KDV/tevkifat Excel'den geldiği için güncellenmez, **önceki sorgudaki
değerler korunur** (sıfırlanmaz; adetler ve hatalar yine yenilenir). İkisi birden kapalı olamaz. Seçim hatırlanır;
komut satırında karşılığı `--belge-indirme-yok` ve `--excel-indirme-yok`.
4. Alttaki kutular seçili dönem için `rapor.json`'dan hesaplanır, tıklayınca firmaları listeler
   (**Excel olarak indir** listeyi .xlsx olarak kaydedip açar):
   - **Alış Tevkifat KDV**: tevkifatlı alış faturaları (KDV2). Excel'de tevkifat tutarı sütunu
     yoksa faturanın KDV'si gösterilir ve `*` ile işaretlenir.
   - **Alış SMM**: e-SMM alış makbuzları.
   - **İnteraktif Farkı**: İnteraktif V.D. ile e-Arşiv Alış'ın fatura sayısı tutmayan firmalar.
     Her firmanın altında eksik/fazla faturalar tek tek yazar: ismin ilk kelimesi, kısaltılmış fatura
     numarası (`GIB..756`: ilk 3 karakter, son 3 hane) ve tutar (listeler farklı numaralanmışsa bunu söyler).
   - **Hata / İnmeyen**: hata alan, belge paketi/Excel'i inmeyen ya da bazı faturaları kaynak
     sunucudan inmeyen firma/ekranlar (neden ve inmeyen fatura sayısıyla). **Bunları Tekrar Sorgula**
     yalnızca bu firma ve ekranları, ana penceredeki tarih aralığı için yeniden çalıştırır
     (komut satırı: `--tekrar-listesi dosya.json`, içeriği `{"firma": ["e-arsiv-alis", ...]}`).
   - **KDV Ödemesi**: Satış KDV − Alış KDV (KDV2 hariç) − Devreden KDV > 0 olan firmalar; yanında
     **KDV2 dahil** ödeme de gösterilir. Devreden KDV'yi `firmalar.xlsx`'e **"Devreden KDV"** adlı bir
     sütun açıp elle yazın; boşsa 0 sayılır. Tahmindir (diğer beyan kalemleri girmez).
   - **KDV2 (tevkif edilen KDV)** ayrı sütundadır ve alış KDV'ye karıştırılmaz. Tevkifatlı faturada
     KDV 100 TL, tevkifat 3/10 ise 70 TL hemen indirilir, 30 TL KDV2'dir; KDV2 ödendiğinde indirim
     konusu olduğundan (ödenip ödenmeyeceği bilinemez) iki sonuç verilir: **KDV2 hariç** (yalnız 70
     TL indirilir) ve **KDV2 dahil** (100 TL indirilir). Luca'nın Toplu Sorgulama Excel'inde tevkifatlı
     faturanın KDV sütunu yalnız **satıcıya ödenen kısmı** gösterir (matrah 73.150, KDV sütunu 7.315,
     oran 5/10); **tam KDV matrah × KDV oranından** (14.630) bulunur, KDV2 = tam KDV × tevkifat oranı
     (7.315). Tevkifat oranı okunamazsa (örn. boşsa) KDV'nin tamamı KDV2 sayılır ve "tahmini" yazar.
     Gerçek bir Luca dosyasında Luca muavin (191.109 / 360.04) ile kuruşuna kadar doğrulandı.

### Görünüm (açık / koyu tema), logo, sürüm

Logo **Robot Stajyer**'dir (`varliklar/logo.svg`, program `logo-48/96/256.png` dosyalarını kullanır; pencere simgesi de odur). Pencerenin altındaki satırda telif notu ve **Sürüm** yazar; sürüme tıklayınca *Hakkında* penceresi açılır. Telif satırındaki yıl kendiliğinden güncellenir. Sürüm numarası `lucabot/__init__.py` içindeki `SURUM`'dür.

Program **açık temayla** açılır. Sağ üstteki **🌙 Koyu tema / ☀ Açık tema** düğmesi temayı değiştirir ve seçimi `ayarlar.json > tema` (`acik` / `koyu`) olarak hatırlar. Çalışma sürerken tema değiştirilemez. Başlık bandı: "Dijital Stajyer — SMMM OFİSİ - DİJİTAL ASİSTAN"; sağ üstte lisans sahibi yazar.

### Otomatik ikinci tur ve özet e-postası

- **Otomatik ikinci tur:** Fatura indirme çalışması bitince, hata alan / dosyası ya da Excel'i inmeyen / bazı faturaları
  kaynaktan inmeyen ekranlar **ayrıca bir kez**, aynı Luca oturumunda yeniden sorgulanır (zaman aşımı gibi geçici hatalar çoğu
  zaman düzelir). "Ekran açılmadı" (firmada o ekran yok) tekrarlanmaz. Kullanıcı çalışmayı durdurduysa ya da Luca oturumu bozulduğu
  için çalışma yarıda kaldıysa ikinci tur yapılmaz. Kapatmak için `ayarlar.json > "otomatik_tekrar": false` ya da komut satırında
  `--otomatik-tekrar-yok`. Sonuçlar raporu ve **Hatalı / İnmeyen** sekmesini günceller.
- **Özet e-postası** (Outlook/SMTP ayarları aynı; bkz. `eposta.py`): konu satırı `[3 firmada hata]` ya da `[Sorunsuz]` ile başlar.
  Gövde şunları içerir: kaç firmanın sorunsuz / hatalı olduğu, otomatik ikinci turda kaç ekranın düzeldiği, **tekrar sorgulanması
  gereken ekranların listesi** (firma, ekran, hata nedeni), tevkifat / e-SMM / iptal uyarıları; rapor.xlsx ektedir.

### Yeni kullanıcı / yeni bilgisayar: Kurulum Sihirbazı

Programı başka bir bilgisayara ya da başka bir Luca kullanıcısı için kurarken: zip'i açın, Python'u kurun
(**"Add python.exe to PATH"** işaretli), `kurulum.bat`'ı çalıştırın, `luca-arayuz.bat` ile açın. **Luca giriş bilgileri
hiç girilmemişse sihirbaz kendiliğinden açılır**; sonradan sol paneldeki **Kurulum Sihirbazı…** düğmesiyle de açılır.

1. **Hoş geldiniz:** ortam kontrolü (Python, Playwright, openpyxl, Chromium, `kar-zarar` klasörü). Eksik bileşen varsa **Eksik bileşenleri şimdi kur** düğmesi `kurulum.bat`'ın işini pencerenin içinde yapar (`pip install -r requirements.txt`, gerekirse `playwright install chromium`); çıktısı canlı akar, bitince ortam yeniden kontrol edilir. (Python'un kendisi önceden kurulu olmalıdır; sihirbaz onu kuramaz.)
2. **Luca girişi:** üye no, kullanıcı adı, parola, isteğe bağlı doğrulama anahtarı.
3. **Defter Beyan** (isteğe bağlı): kod ve şifre (güvenlik kodunu yine siz yazarsınız).
4. **Tercihler:** indirme klasörü, özet e-postası (alıcı), otomatik ikinci tur, açık/koyu görünüm.
5. **Hazır:** özet; **Bitirince Luca'dan firma listesini çek** kutusu işaretliyse liste hemen çekilir (giriş bilgisi de böylece denenir).

Her kopya kendi `ayarlar.json`'unu, tarayıcı oturumunu ve `indirilenler` klasörünü kullanır; bu yüzden aynı bilgisayarda ikinci bir
Luca kullanıcısı için klasörü başka bir adla kopyalamanız yeterlidir. Bir kopyayı başkasına verirken içindeki `ayarlar.json`,
`indirilenler`, `.tarayici-profili` ve `kar-zarar\ayarlar.json`'u **vermeyin** (şifre ve müşteri verisi içerir).
`mail_gonder: false` özet e-postasını kapatır.

### Fatura İndirme sekmesinin alt ekranları

Sağ panelde üç alt sekme vardır:

- **Süreç**: çalışırken ilerleme çubuğu, canlı log ve altta özet kutuları (eskisi gibi).
- **Firma Durumu**: `rapor.xlsx`'teki firma satırlarının aynısı (durum, aksiyon, ekran başına fatura sayısı, matrahlar, not, son işlem).
  Satır renkleri: yeşil = tamam, turuncu = aksiyon gerekiyor, kırmızı = hata, gri = bekliyor. **Ara** kutusu tüm sütunlarda
  arar (Türkçe harf/büyük-küçük farkı yok), **Dönem** ve **Durum** kutularıyla süzülür, bir **başlığa tıklayınca** sıralanır
  (tekrar tıklayınca ters, üçüncüde kalkar; tutarlar ve tarihler sayı/tarih olarak sıralanır). Varsayılan dönem filtresi
  ana penceredeki tarih aralığıdır.
- **Hatalı / İnmeyen**: sorgulamada hata alan ya da faturaları kaynaktan inmeyen firma/ekranlar. Ekran ve Durum kutularıyla
  süzüp satırları (Ctrl / Shift ile birden çok) seçin; **Seçilenleri Tekrar Sorgula** yalnızca bunları, **Görünenlerin Hepsini
  Tekrar Sorgula** süzülmüş listenin tamamını ana penceredeki tarih aralığı için yeniden çalıştırır.

Kâr / Zarar sekmesindeki tabloda da aynı arama, Kaynak filtresi ve sıralama vardır. Üçüncü sekme
(**Luca Mükerrer / Eksik Fatura Tespiti**) şimdilik "Çalışma var" yer tutucusudur.

### Luca menü değişikliği (Kasım 2026) ve aylık GİB sorgusu

- **Menü:** Luca, e-Belge maddelerini *Akıllı Entegrasyon Noktası*'nın hemen altından alt gruplara taşıdı
  (*Akıllı Entegrasyon Noktası › GİB e-Belge › e-Arşiv Alış Faturaları*, TÜRMOB maddeleri *TÜRMOB e-Belge* altında). Bot hedef madde
  doğrudan görünmüyorsa ilgili grubu da açar (`ARA_MENU`, `lucabot/sabitler.py`); eski düz menü de çalışmaya devam eder.
- **Aylık sorgu:** Luca artık tek seferde 1 aya kadar sorguya izin veriyor. Sol paneldeki **"GİB sorgusunu aylık yap"** kutusu sorguyu 7 gün
  yerine 30 günlük parçalarla yapar (komut satırı `--parca-gun 30`, `ayarlar.json`: `gib_parca_gun`). Varsayılan 7 gündür.
- **Toplu Sorgulama** (*Akıllı Ent. Toplu Sorgulama › Alış / Satış İade Faturaları*) ekranı henüz bota bağlı değildir.

### İki Luca hesabı (ofis + işletme)

Fatura İndirme birden fazla Luca kullanıcısını tarayabilir. **Luca Giriş Bilgileri** penceresinde ofis hesabının altındaki
**"İkinci Luca hesabını da tara (işletme)"** kutusunu işaretleyip işletme hesabının Üye No / Kullanıcı Adı / Parola / Doğrulama
Anahtarı'nı girin (`ayarlar.json` içinde `ikinci_hesap`). Sonra **Çalıştır** her seferinde **önce ofis, sonra işletme** hesabını tarar:

- Her hesap **kendi giriş bilgisiyle ve ayrı tarayıcı profiliyle** girer (oturumlar karışmaz; ofisin profili eskisi gibi kalır).
- Firma listesi (`firmalar.xlsx`) ortaktır; her hesapta yalnız o hesapta Luca'nın gösterdiği firmalar taranır. Aynı adlı bir firma iki
  hesapta da varsa rapor firma adına göre birleştiği için biri diğerinin satırının üzerine yazar; bu durumda adlarını ayırın.
- Rapor (`rapor.xlsx`, `rapor.json`) ve e-posta özeti **tek ve birleşiktir**; iki hesabın sonucu birlikte gelir.
- Sol paneldeki **Luca hesabı** kutusu: *Hepsi*, *Yalnız Adem Yılmaz* (ofis), *Yalnız Ali Karaahmet* (işletme, adı "1" ile başlayanlar hariç),
  *Yalnız Adem Gürbetçi* (işletme, adı "1" ile başlayanlar) (komut satırı: `--hesap hepsi|ofis|ali|gurbetci`; eski `isletme` = işletmenin tüm firmaları). Tek bir firmayı
  denerken `--firma` yalnız bir hesapta bulunabilir; diğer hesapta firma çıkmaması hata sayılmaz.
- **Luca'dan Firma Listesini Çek** iki hesabın firmalarını birleştirir. Beyanname Takip sekmesi işletme hesabını da otomatik alır
  (`LUCA_ISLETME_*`). Kâr/Zarar, Defter Beyan ve KDV Devri (beyanname PDF) yalnız ofis hesabıyla çalışır.
- Kullanıcı Durdur'a basarsa sonraki hesaba geçilmez; bir hesabın girişi başarısız olursa diğeri yine denenir.

### Kâr / Zarar sekmesi

Pencerenin üstündeki **Kâr / Zarar** sekmesi, repodaki ayrı `kar-zarar/` programını
(`luca-bot` klasörünün yanında durmalı) arka planda çalıştırır; ayrıntı için `kar-zarar/README.md`.

- Dönem (varsayılan: Ocak başından Luca'ya işlenmiş son ay sonuna), isteğe bağlı tek firma, Luca
  kaynağı (Mizan / Hesap Planı) ve Defter Beyan kullanıcı kodu/şifresi girilir. Luca girişi
  Fatura İndirme'deki bilgilerden her çalıştırmada `kar-zarar/ayarlar.json`'a aktarılır.
  **Defter Beyan güvenlik kodunu açılan tarayıcıda siz yazarsınız.**
- Sonuç tablosu kârdan zarara sıralıdır; satıra tıklayınca özet cümle çıkar. **Excel olarak indir**
  tablonun tamamını (fatura sütunlarıyla) kaydeder; **Programın Excel Raporu** `kar-zarar` programının
  kendi raporunu açar.
- **Faturalar dahil** (tablonun üstündeki **Taranan Faturaları Dahil Et** düğmesi; yanındaki kutudan **hangi ayın** faturalarının dahil edileceğini seçersiniz, tekrar basınca çıkar): Luca'ya henüz işlenmemiş bir döneme ait indirilmiş faturalar (rapor.json'daki
  dönem, kâr/zarar döneminden sonra başlıyorsa) varsa, KDV hariç satış − alış kâra eklenip ayrıca
  gösterilir: "1–8. ay kâr X; Eylül faturaları dahil edilince Y". Faturalardan mal alışı ile gider
  ayrılamadığı için alış tek kalem sayılır; maaş, amortisman gibi yevmiye kalemleri faturada olmaz — **tahmindir**.
  Seçilen ay kâr/zarar dönemiyle çakışıyorsa aynı ay iki kez sayılmaması için eklenmez.
  Kutudaki aylar `indirilenler/rapor-donemler.json`'dan gelir: yeni aya geçildiğinde eski ayın tutarları orada saklanır
  (bu özellikten önce indirilip üzerine yazılmış aylar geri getirilemez; o ayı yeniden indirmek gerekir).
- Önceki sorgular tabloda kalır: yeni sorgu başkalarını silmez, yalnızca aynı firma + aynı dönemi günceller. Tabloda **Dönem** sütunu/filtresi vardır; toplam yalnızca görünen satırlardan (tek dönem seçiliyken) hesaplanır.
- Firma listesi her sorguda çekilmez: ilk sorguda Luca'dan okunup kaydedilir, sonra kayıttan yüklenir; "Firma listesini Luca'dan yeniden çek" kutusu işaretlenirse yenilenir.
- Fatura İndirme ve Kâr / Zarar aynı anda çalışmaz (ikisi de Luca'ya girer).

### Defter Beyan sekmesi (2. sınıf: işletme / serbest meslek defteri)

**Defter Beyan** sekmesi, Luca'daki 2. sınıf firmaların (Müşteri Listesi'nde *İşletme Defteri* / *Serbest Meslek
Defteri*) gelir ve giderlerini elle yaptığınız gibi Defter Beyan'a gönderir ve kontrol eder. Altta `kar-zarar/defter_beyan.py`
çalışır; Luca'nın kendi *Defter Beyan Sistemi* sayfası kullanılır (API Key/Secret Luca'da kayıtlıdır, program yazmaz).

Her firma için **Gelirler** ve **Giderler** sekmesinde, seçtiğiniz *evrak tarihi* aralığında (varsayılan 01/01 – geçen ayın sonu):

- **Yalnız kontrol** (varsayılan): *Gönderilmemişler* sayılır, **hiçbir şey gönderilmez**.
- **Gönder**: önce **İşlemler > Cari Bilgi Sorgula**: açılan *SORGULAMA UYARI* penceresinde **buraya** (eksik bilgili kayıtları seçer) →
  *Tamam* → "N adet cari sorgulandı." / "Sorgulanacak kayıt bulunamadı." → *Tamam*. Sorgulananlar seçili kalır; en az biri sorgulandıysa
  doğrudan **Kaydet**. Sonra gönderilmemişlerin hepsi seçilip **İşlemler > Defter Beyan Sistemine Gönder** uygulanır.
  Pencerede *Tamam* denir, **Yenile**'ye basılıp liste yeniden okunur; gönderilenler listeden düşer, **hata verenler kalır**.
  Listedeki her kaydın evrak tarihi seçilen aralıkta değilse (tarih kutusu bozulmuşsa) işlem güvenlik için durur.
  Her çalıştırmada açık onay sorulur (gönderme geri alınamayabilir; Luca'da *Defter Beyan Sisteminden Sil* vardır).

Sonuç tablosu: *Gelir kalan / Gider kalan / Sabit kıymet / Durum / Not*.

| Durum | Anlamı |
|---|---|
| Gönderilmeyen yok | Hepsi gönderildi |
| Yalnız sabit kıymet (es geçilir) | Kalanların hepsi sabit kıymet — normalde gönderilmez, bakmanız gerekmez |
| GÖNDERİLMEYEN VAR | Sabit kıymet **dışında** gönderilemeyen kayıt var |
| Hata | Firma işlenemedi (sayfa açılmadı, API bilgisi boş…) |

Hata nedenleri Luca'nın gönderim penceresinden okunur (örn. *Tutarı 0.00 olan satır girilemez*, *Bu belge türü için zorunlu
alan. Alan adı: Vergi Dairesi*, *Sabit kıymet adı boş olamaz*) ve *Not* sütununda özetlenir. **Ayrıntı** (ya da çift tıklama)
firmanın gönderilmeyen kayıtlarını listeler; sabit kıymetler işaretlidir. **Excel olarak indir** *Özet* ve *Gönderilmeyenler*
sayfalarını yazar (sabit kıymetler sarı). **Seçilenleri Yeniden Çalıştır** yalnız seçili firmalara uygulanır.

**E-posta:** Defter Beyan çalışması (kontrol de gönderme de) bitince, o çalışmadaki tüm firmaların özeti **Excel ekiyle** mail atılır
(kullanıcı Durdur'a basarsa atılmaz). Sorunlular (gönderilmeyen var, hata) ayrıntılı, sabit kıymet ayrı, gönderilmeyen olmayanlar kısa
listelenir; konu `[Sorunsuz]` ya da `[N firmada sorun]` ile başlar. Fatura özetiyle aynı mail ayarları kullanılır
(`mail_yontemi` outlook/smtp, `mail_alici`, `mail_gonder`, `mail_otomatik_gonder`, `smtp.*`).

### İki Luca hesabı: ofis ve işletme (her sekmede)

Fatura İndirme, **Kâr / Zarar**, **Defter Beyan** ve **Muavin** sekmelerinin hepsinde sol paneldeki **Luca hesabı** kutusuyla *Hepsi*, yalnız ofis ya da yalnız
işletme hesabı seçilir (komut satırında `--hesap hepsi|ofis|isletme`). *Hepsi*'nde önce ofis, sonra (Luca Giriş Bilgileri > İkinci hesap etkinse) işletme
hesabı kendi girişi ve tarayıcı profiliyle açılır; her hesabın firma listesi/sınıfları ayrı (Müşteri Listesi önbelleği `musteri-listeleri-hesap2.json`).
İki hesapta da görünen firma ilkinde işlenir. Sonuçlarda `hesap` alanı hesabın sahibinin adını taşır.
**Üç sahip her sekmede:** Adem Yılmaz (ofis hesabı), Ali Karaahmet (işletme hesabı, adı "1" ile başlamayan firmalar), Adem Gürbetçi (işletme hesabı, adı "1" ile
başlayan firmalar). Kâr/Zarar, Defter Beyan, Muavin ve e-Defter sonuç tablolarının **en sağında "Luca hesabı" sütunu ve filtresi** vardır; Beyanname Takip tablosu da
"1" ile başlayan firmaları Adem Gürbetçi olarak gösterir. Fatura İndirme'de yalnız kapsam seçicisi vardır (durum tablosunda sahip sütunu yok).
Ekranda hesapların sahiplerinin adı görünür: program klasöründeki `hesap-adlari.json` (git'e girmez) — `{"ofis": "Ad Soyad", "isletme": "Ad Soyad"}`; yoksa "Ofis" / "İşletme".

### Muavin sekmesi (fatura no + genel toplam kontrolü)

**Muavin** sekmesi şunu yanıtlar: *Fatura İndirme'nin indirdiği faturaların numarası ve genel toplam (KDV dahil) tutarı Luca
kayıtlarıyla uyuşuyor mu?* İkisi de uyuyorsa sorun yoktur. Altta `kar-zarar/muavin.py` çalışır; faturaların kaynağı
`indirilenler/rapor.json` ve ekran klasörlerindeki `liste.csv` dosyalarıdır (önce o dönemin faturalarını Fatura İndirme'den indirin).

- **1. sınıf (genel muhasebe)** firmalar: Luca'da **Muhasebe > Raporlar > Genel Raporlar > Defterler > Tüm Yazıcılar > Muavin Defter**
  tüm hesaplarla Excel indirilir (Rapor Türü *Excel Liste (xlsx)*, hesap kodu alanları boş). Menüde "Muavin Defter" iki kez geçer (*Nokta Vuruşlu Yazıcılar*: yalnız IBM/EPSON, Excel yok; *Tüm Yazıcılar*: Excel); program Rapor Türü'nde Excel olanı seçer. Alış faturaları **191**'de, satış faturaları
  **391**'de aranır. Genel toplam, numaralı satırın fişinde **100-102-309-320-120-108-321-121** hesaplarından birinde ya da
  **191/391 KDV + fişteki matrah** toplamı olarak bulunmalıdır.
- **2. sınıf (işletme / serbest meslek defteri)** firmalar: **Raporlar > Genel Raporlar > İşletme Defteri Dökümü** (Serbest Meslek Defteri modülünde aynı yerde **Serbest Meslek Dökümü**)
  (Tarih İlk / Tarih Son, Excel xlsx). Faturanın numarası **Giderler** (alış) ya da **Gelirler** (satış) tablosunun *Evrak No* sütununda,
  *Toplam* sütunu da fatura toplamıyla aynı olmalıdır.
- Sorun iki türlüdür: **numara yok** (inen fatura listesinde var, muavinde / işletme defterinde yok) ve **tutar uyuşmuyor** (numara var, genel
  toplam farklı). Her biri **tarih – fatura no – ünvan/isim – KDV – KDV dahil tutar** sırasıyla gösterilir: günlükte, **Sorunlu faturalar**
  penceresinde (seçim yoksa tüm firmalar; Panoya kopyala var) ve **Excel olarak indir**deki *Eksik (muavinde yok)* / *Tutar uyuşmuyor* sayfalarında.
- İptal/itiraz edilmiş ve KDV'si 0 olan faturalar sayılmaz (sayıları *Not* sütununda); tevkifatlı faturalarda yalnız numara kontrol edilir.
  Tolerans 0,05 TL.
- Luca'da hiçbir şey değiştirilmez; yalnız rapor Excel'i indirilir. Sonuç `kar-zarar/cikti/muavin.json` ve `muavin.xlsx`'e yazılır.
- Komut satırı: `python muavin.py --tarih 01/10/2026-31/10/2026 --firma-tam "ALFA" --tani` (`--sinif 1|2|hepsi`).
- Form alanları ve menü yolları kullanıcının ekran görüntülerinden alındı, Excel yapıları gerçek örnek dosyalarla denendi
  (muavin ve işletme defteri dökümü ayrıştırıcıları); **Luca'da uçtan uca henüz denenmemiştir**. İlk çalıştırmada günlükteki
  *Muavin formu (tanı)* satırı ve `tani/` klasörü sorun halinde gerekir.

Fatura İndirme, Kâr / Zarar, Defter Beyan, Muavin ve e-Defter aynı anda çalışmaz. **Defter Beyan Gerçek Luca'da henüz denenmemiştir**: önce tek bir firmayla
*Yalnız kontrol*, sonra *Gönder* deneyin; sorun olursa `kar-zarar/cikti/<tarih>/tani/` klasöründeki dosyalar gerekir
(komut satırı: `python defter_beyan.py --tarih 01/01/2026-30/09/2026 --firma "ALFA" --tani`).

### e-Defter sekmesi (göndermeden önce uyumsuz fiş kontrolü)

**e-Defter** sekmesi, e-Defter'i göndermeden önce Luca'nın kendi kontrolünü tüm firmalarda sizin yerinize çalıştırır
(`kar-zarar/edefter.py`). Her **1. sınıf (genel muhasebe)** firma için Luca'da **Muhasebe > Fiş İşlemleri > Düzenleme > Toplu Belge Türü ve Ödeme
Yöntemi Düzenleme** ekranı açılır (ayrı bir pencerede), *Fiş Tarihi* sekmedeki tarih aralığına ayarlanır, *E-Defter kapsamında uyumsuz olan fişleri
getir* işaretli kalır ve *E-Defter hata* listesindeki her hata kodu için **Listele**'ye basılıp açılan "E-Defter Uyumsuz Fişleri Düzenleme" listesi
okunur (tüm sayfalar; "Sayfa No/Kayıt Sayısı"nda sayfa başına kayıt en çok 1000'e çıkarılır). Hata kodları listeden okunur (Luca sürümüne göre değişir):
20041 belge türü tanımı yok · 20042 belge tür / evrak no / tarih uyumsuz · 20043 evrak no ve tarih var, belge türü boş · 20044 birden fazla belge ·
20045 birden fazla belge türü · 20046 bir fişte çok fatura (50/100 sınırı) · 20047 birden fazla ödeme yöntemi · 20048 fatura türünde birden fazla belge.
Listedeki **Durum** sütunu (Luca'nın "Evrak No boş olamaz." gibi açıklaması) fişin yanında köşeli parantezle ve Excel'de ayrı sütunda gösterilir.

- Tabloda firma başına hata kodu sütunlarında **uyumsuz fiş sayısı** görünür; **Uyumsuz fişler** düğmesi (ya da çift tıklama) fişleri listeler:
  *Fiş No – Fiş Tarihi – Evrak No – BT (belge türü) – Ödeme türü – satır sayısı* (Luca'da Fiş No ile aranır). Excel'de *Firmalar* ve *Uyumsuz fişler* sayfaları.
- Durum: **Gönderilebilir** (hiçbir kodda uyumsuz fiş yok), **UYUMSUZ FİŞ VAR**, **Kontrol tamamlanamadı** (ekran açılamadı ya da bir kodun listesi
  okunamadı: tam kontrol değildir, "gönderilebilir" denmez).
- **Fiş türü ayrımı:** Uyumsuz her fiş **fatura fişi** ya da **diğer fiş** diye işaretlenir. **191 hesabında borç** ya da **391 hesabında alacak** hareketi olan fiş
  **kesin fatura**dır; belge türü zaten **FT** olan fiş de fatura sayılır. Faturaya **program asla dokunmaz** (siz elle düzeltirsiniz). Bunların **dışındaki her fiş**
  (banka/POS mahsubu, gider, tahsilat, tediye, 601 satış…) "diğer fiş"tir ve MF + evrak no alabilir. Her fişin neden fatura sayıldığı ayrıntıda ve Excel'de *Fatura sayılma nedeni* sütununda görünür.
- **Tarama sırasında düzeltme:** sol paneldeki **"Tarama sırasında düzeltmeleri de yap"** kutusu açıkken (varsayılan) **Çalıştır** basınca, her hata kodu okunur okunmaz düzeltme de yapılır; ayrıca çalıştırmanız gerekmez. Başlarken bir kez onay istenir (silme geri alınamaz). Kutu kapalıysa program yalnız okur (*Kaydet* / *Toplu Değer Ata* / *Sil*'e basılmaz).
- **Seçilenleri Düzelt (MF)…** (taramayı yeniden yapmadan seçili firmalara düzeltme; Luca'ya yazar): tabloda firma seçip basınca önce firma ve kod bazında özet gösterilir, **onayınız** istenir. Onaydan sonra
  yalnız 20042-20045 kodlarında **diğer fişlerin** satırları seçilir; *Toplu Değer Ata*'dan **Belge Türü = MF** ve **Evrak No = Değişmez Fiş No** (iki *Aktar*) atanır, evrak tarihine dokunulmaz. Fatura fişlerinin satırları seçilmez ve değerleri değişmemiş olmalıdır; atamadan sonra liste okunup (hedef satırlarda BT=MF, evrak no dolu, evrak tarihi ve diğer satırlar aynı)
  doğrulanır, **tutmuyorsa Kaydet'e basılmaz**. Sonra *Kaydet*, ardından liste yeniden okunur: düzeltilen fişler listeden kalkmalıdır, hâlâ listeleniyorsa durur ve fiş numaralarını yazar.
  *Kaydet* Luca'da satırları tek tek kaydeder (1000 satır dakikalar sürebilir): program **"Kaydetme işlemi tamamlandı."** bildirimini bekler, pencereyi ondan önce kapatmaz;
  satır hatası olursa (örn. e-Defter verisi değiştirilemez) sayılıp raporlanır.
  **20026 detaysız fişler** (Fiş Listesi, borç = alacak = 0): düzeltme modunda fiş satırı **seçilir, alttaki *Sil* düğmesine basılır** ve fişin listeden kalktığı doğrulanır.
  Geri alınamaz: listede borç/alacağı dolu bir fiş görürse hiçbir şey silmez; seçim/silme doğrulanamazsa durur. Onay penceresi silinecek sayıyı ayrıca yazar.
  **Fiş Listesi dönemi:** Luca'da "E-Defter Ay" seçimi tarih kutularına yansımıyor (sonuç hep Ocak için geliyordu: 20021/20025/20026 hep 0 görünüyordu). Program önce
  Ay'ı, sonra hata kodunu seçer, ardından tarih kutularına ayın ilk/son gününü yazar ve Liste'den hemen önce bir kez daha yazar. Sonuç sayfasının "hangi tarihler / hangi kod
  için listelendi" ve "kayıt sayısı" bilgisini okuyup doğrular: yanlış ay ya da kod için listelenmişse sessizce 0 demez, hata yazar; Luca kayıt sayısı 0 diyorsa beklemeden 0 kabul eder.
  Satırlar başlıktan sonra dolarsa satır gelene kadar bekler.
  Komut satırı: `python edefter.py ... --duzelt`. **Gerçek Luca'da henüz denenmedi: önce tek bir firmada deneyin** (`Tanı dosyaları kaydet` işaretli).
- Varsayılan dönem geçen aydır (e-Defter aylık gönderilir). Çok fişli firmalarda bir kod için en çok 60 sayfa okunur (aşılırsa sayı "en az" olarak yazılır);
  JSON/Excel'e kod başına en çok 300 fiş yazılır (sayı her zaman tamdır).
- **Gerçek Luca'da henüz denenmemiştir.** Form ve sonuç listesinin yapısı ekran görüntülerinden alınmıştır; ilk denemede `--tani` ile bir firmayla
  çalıştırın (`python edefter.py --tarih 01/10/2026-31/10/2026 --firma-tam "FIRMA" --tani`); `tani/` klasörü ve günlük sorun halinde gerekir.
  *Fiş Listesi* ekranı (*Muhasebe > Fiş İşlemleri > Fiş Listesi*: E-Defter Ay + E-Defter Hata) de taranır: 20021 numaralandırılmamış fiş, 20025 dengesiz/pasif
  fiş, 20026 detaysız fiş. Bu ekranın **sonuç görünümü henüz görülmedi**: 'Fiş No' tablosu, "N adet ... fişiniz var" uyarısı ya da "kayıt yok" okunur;
  hiçbiri gelmezse HATA yazılır ("gönderilebilir" denmez) ve `tani/` klasörüne ekran kaydedilir. XML'de hataya neden olan karakter listesi henüz taranmaz.
  *Ödeme Türü Boş Olan* (kasa/banka hesaplarında ödeme türü girilmesi) ayrı bir kontroldür ve henüz yoktur.
  Kaynak: Luca yardım makalesi "01.02.013 Fiş İşlemleri > Toplu Belge Türü ve Ödeme Yöntemi Düzenleme".

### Beyanname Takip sekmesi

**Beyanname Takip** sekmesi, repodaki ayrı `beyanname-takip/` programını (Luca'daki mükellef listesini ve verilmiş beyannameleri
karşılaştırır; KDV, MUHSGK, geçici vergi vb. son güne yaklaşırken **verilmemişleri** Telegram/e-posta ile bildirir) buradan yönetir.
Program ayrı bir web uygulamasıdır; bu pencere kapansa da **arka planda çalışmaya devam eder** (uyarılar sürer).

- **Başlat / Durdur:** ayarlar `beyanname-takip/yerel/ayarlar.env`'ye yazılır (bilinmeyen satırlara dokunulmaz), program başlatılır.
  Sayfa şifresi ilk seferde üretilir; Luca girişi **Dijital Stajyer ayarlarından** alınır (`LUCA_OFIS_*`). Resend anahtarı boşsa
  Dijital Stajyer'in SMTP ayarları e-posta için kullanılır. İkinci Luca hesabı (işletme) için `ayarlar.env`'ye `LUCA_HESAPLAR=ofis,isletme`
  ve `LUCA_ISLETME_*` satırlarını elle ekleyin; sekme bunlara dokunmaz.
- **Tablo:** programın kendi API'sinden okunur (mükellef, beyanname, dönem, son gün, kalan gün, durum); durum ve beyanname türüne göre
  süzülür. Üstte son Luca verisi zamanı, bildirim kanalları ve CAPTCHA bekleme uyarısı görünür.
- **Şimdi Luca'dan Çek:** veriyi hemen çektirir (Telegram'a mesaj atmaz). **Tarayıcıda Aç:** mükellef ayarları, "Verilmeyecek" işaretleme,
  CAPTCHA cevabı, tanı ve önizleme gibi tam özellikler programın web sayfasındadır.
- **Dikkat:** program zamanlanmış saatlerde (09:00, 13:00, 17:00, akşam 20:30-22:30) Luca'ya kendi tarayıcısıyla girer; **aynı Luca
  kullanıcısıyla** Fatura İndirme / Kâr-Zarar / Defter Beyan çalışırken Luca oturumu düşebilir. Mümkünse programa ayrı bir Luca kullanıcısı verin.
- **Gerekli paketler:** `fastapi`, `uvicorn` (Kurulum Sihirbazı / `pip install -r requirements.txt`).
- Programın kendi ayrıntıları ve **henüz gerçek Luca'da denenmemiş** kısımları için `beyanname-takip/README.md`.

İptal/itiraz edilen faturalar tutarlara dahil edilmez. Python'da pencere kütüphanesi (tkinter)
yoksa `.bat` bunu söyler; python.org'dan kurarken "tcl/tk and IDLE" işaretli olmalı (varsayılan).

## Çalıştırma (çift tıklayarak)

| Dosya | Ne yapar |
| --- | --- |
| `luca-arayuz.bat` | **Pencereli arayüz** (yukarıya bakın) |
| `kurulum.bat` | Tek seferlik kurulum |
| `firmalari-listele.bat` | Luca'daki firma adlarını listeler (test için doğru adı öğrenmek üzere) |
| `calistir.bat` | Tarih aralığını sorar, faturaları çeker. Firma adı sorulduğunda boş bırakırsanız tüm firmalar işlenir |
| `karsilastirmali-calistir.bat` | **Her firmada iki ekranı da çalıştırır** ve raporda karşılaştırır |
| `interaktif-earsiv.bat` | İnteraktif Vergi Dairesi ekranından e-Arşiv faturalarını sorgular (GİB Servis ile, 2 kez) |
| `bagimsiz-tarayici-ile-calistir.bat` | Chrome ve Edge çöküyorsa: Playwright Chromium ile çalışır (güvenlik yazılımlarının kancası dışında kalır) |
| `edge-ile-calistir.bat` | Chrome indirme sırasında çöküyorsa Edge ile çalıştırır |
| `gece-calistir.bat` | Tüm firmalar için çalışır, iş bitince tarayıcıyı kendisi kapatır (gece bırakıp gitmek için) |
| `luca-giris.bat` | **Fatura çekme botuyla ilgisi yok:** `ayarlar.json`'daki bilgilerle Luca'ya tek tıkla otomatik giriş yapar, tarayıcıyı açık bırakır. Aynı klasörü (ya da OneDrive ile bu dosyayı) ofis ve ev bilgisayarına koyup ikisinde de kullanabilirsiniz; Chrome'u kapatınca pencere kendiliğinden kapanır |
| `gecis-rapor-birlestir.bat` | **Bir kereye mahsus:** eskiden her gün ayrı çıkan `indirilenler\GG-AA-YYYY\rapor.xlsx` dosyalarını, şimdiki tek ve sürekli `indirilenler\rapor.xlsx`'e birleştirir. Eski günlük dosyalara dokunmaz, üzerine yazmadan önce mevcut raporu yedekler |

## Ayarlar (`ayarlar.json`)

| Ayar | Anlamı |
| --- | --- |
| `sorgu_azami_dakika` | Bir GİB sorgusu için beklenecek en uzun süre (varsayılan 30) |
| `durgunluk_dakika` | İşlem Takip penceresi bu kadar süre hiç ilerlemezse sorgu takılmış sayılır (varsayılan 3) |
| `tarayici` | `chromium` / `chrome` / `edge`. HP Sure Click gibi güvenlik yazılımları Chrome ve Edge'e kanca takıp indirme anında tarayıcıyı çökertiyor; varsayılan `chromium` bu yüzden |
| `iptal_itiraz_sorgula` | Faturalar indikten sonra GİB'den iptal/itiraz durumunu da sorgula (varsayılan açık) |
| `tekrar_deneme` | İndirilemeyen fatura kalırsa sorgunun kaç kez tekrarlanacağı (varsayılan 3) |
| `ardisik_hata_siniri` | Üst üste kaç firma hata verirse çalışma durdurulur (varsayılan 5) |
| `dosya inmedi` durumu | Tarayıcı indirme sırasında çöktü; bot firmayı yeniden dener, o da olmazsa raporda `DOSYA INMEDI - tekrar calistir` yazar. Programı tekrar çalıştırmak yeterli. |
| `indirme_sekmesiz` | İndirme sırasında Luca'nın açtığı boş sekme yerine gizli çerçeve kullan (varsayılan açık); sorun çıkarırsa `false` yazın. Yine de sekme açılırsa `calisma.log`'a `TANI: indirme sirasinda ... yeni sekme acildi` satırı düşer |
| `atlanacak_firmalar` | İşlenmeyecek firma adları (nadiren gerekir). Luca adı kısaltarak gösterdiği için adın baş kısmını yazmanız yeterli |

**Hangi firmaların işleneceğini asıl `firmalar.xlsx` belirler**: listede olmayan firma zaten hiç açılmaz,
listede olup belirli ekranları X ile işaretlenen firmada da yalnızca o ekranlar atlanır. `atlanacak_firmalar`
bunun üzerine binen ayrı bir isim listesidir; `firmalar.xlsx`'e girmeyen bir firmayı ayrıca burada da
yazmanıza gerek yoktur — zaten atlanır. Kapanmış firmaların referans listesi `kapali-firmalar.md` dosyasındadır.
Firmanın Luca'daki çalışma dönemi istediğiniz tarihlerden eskiyse (Luca her firmada en son
kullanılan dönemi hatırlar) bot dönem listesinden **istenen yılın dönemini seçer** ve devam eder.
Yeni kurulan firmada `15/04/2026 - 31/12/2026`, eskisinde `01/01/2026 - 31/12/2026` olması fark etmez;
eşleştirme yıla göre yapılır. O yıla ait dönem hiç yoksa (gerçekten kapanmış firma) sorgu
çalıştırılmaz, özete `dönem dışı` yazılır.

## Tarih aralığı (7 gün sınırı)

GİB sorgusu tek seferde en fazla 7 gün kabul ettiği için bot geniş aralığı kendisi 7 günlük
parçalara böler (GİB 5000/30000 ve İnteraktif V.D. aylık sorgu kabul ettiği için onlarda 30 gün).
Siz sadece geniş aralığı verirsiniz:

```
python luca_bot.py --baslangic 01/08/2026 --bitis 15/09/2026
```

Sorgular bu aralıkta yapılır; **listeleme ve indirme ise başlangıç ayının tamamı** (01/08–31/08)
üzerinden yapılır — eylülde kesilen ağustos faturaları da yakalanır. Tarih vermezseniz içinde
bulunulan ay sorgulanır.

## Kullanım (komut satırı)

**İlk deneme — önce tek firma ile test edin:**

```
python luca_bot.py --firma "AKIN ÇOBAN"
```

**Firma listesini görmek için:**

```
python luca_bot.py --listele
```

**Tüm firmalar için:**

```
python luca_bot.py
```

**Diğer belge tipleri:**

```
python luca_bot.py --belge-tipi e-fatura-alis
python luca_bot.py --belge-tipi e-arsiv-satis
python luca_bot.py --belge-tipi e-fatura-satis
python luca_bot.py --belge-tipi e-arsiv-interaktif
```

`e-arsiv-interaktif`, **İşletme Defteri → E-Arşiv Faturaları Sorgulama** ekranını kullanır.
Diğerlerinden farkı: Akıllı Entegrasyon Noktası'ndan değil doğrudan modül menüsünden açılır,
belge indirme butonu yoktur. Akış: tarih aralığı → **İnteraktif V.D'sinden E-Arşiv Faturalarını Sorgula**
→ **GİB Servis ile Sorgula** (iki kez) → tümünü seç → **GİB'den İptal/İtiraz Sorgula** → **Excel**.

İlk 3 firmayla denemek için `--limit 3` ekleyebilirsiniz.

## Dosyalar nasıl iniyor

Dosyayı tarayıcı indirmez: bot indirme isteğini yakalar, gövdeyi kendisi alır ve diske yazar.
Sebebi, bu makinede Chrome'un indirmeyi kaydettiği anda çökmesi (`AddKeepAlive kDownloadInProgress`)
— hem Chrome hem Edge hem de Playwright Chromium'da aynı şekilde. İstek yakalandığı için tarayıcının
indirme mekanizması hiç devreye girmiyor. Yakalama olmazsa tarayıcı indirmesi yedek olarak dinleniyor.

Eski davranışa dönmek için: `python luca_bot.py --tarayici-indirsin` veya `ayarlar.json`'da
`"indirmeyi_yakala": false`.

## Çalışırken ne oluyor

Ekranda dört adım başlığı görürsünüz:

1. **LUCA GİRİŞ** — tarayıcı açılır; `ayarlar.json`'da giriş bilgileri varsa bot kendisi girer,
   yoksa siz girip firma ekranı gelince **ENTER**'a basarsınız.
2. **FİRMA LİSTESİ** — Luca'daki firmalar `firmalar.xlsx` ile süzülür (kapanmış firmalar, X ile
   işaretli ekranlar atlanır). Aynı gün yarıda kalmış bir çalışma varsa **[D]evam / [B]aştan** sorulur.
3. **FATURA SORGULAMA VE İNDİRME** — her firma için sıra ve tahmini kalan süre yazılır; her ekranın
   sonunda tek satırlık sonuç görünür:
   ```
   [3/45] AKIN COBAN  | tahmini kalan: 1 sa 20 dk
     [OK] e-Arşiv Alış Faturaları: tamam (12 fatura, 2 dosya, 1 tevkifatli, 48 sn)
     [--] e-Fatura Alış Faturaları: fatura yok (0 fatura, 21 sn)
     [!!] GİB 5000/30000: hata: LookupError (0 fatura) - menu maddesi bulunamadi
   ```
4. **RAPOR** — sonuç kutusu (kaç ekran başarılı/boş/sorunlu, toplam fatura, tevkifat, iptal),
   `rapor.xlsx` ve özet e-postası.

Arayüzde ilerleme çubuğunun altındaki **"Şu an: … — 14 sn"** satırı botun o an ne yaptığını ve o
adımda ne zamandır beklediğini gösterir; 30 sn değişmezse turuncu, 90 sn'de kırmızı olur.

**Durdurmak için Ctrl+C**: o ana kadarki sonuçlar ve rapor kaydedilir; programı yeniden
çalıştırıp **[D]evam** seçerseniz tamamlanan ekranlar tekrar açılmaz.

**Hata olursa ne olur**

| Durum | Botun davranışı |
| --- | --- |
| Bir ekranda hata | Ekran görüntüsü `hatalar/` klasörüne kaydedilir, hata rapora yazılır, firmanın **sonraki ekranına** geçilir |
| Firma seçilemedi / aynı firmada üst üste 2 ekran hata | O firma bırakılır, sıradakine geçilir |
| Tarayıcı sekmesi çöktü | Açık kalan Luca sekmesine geçilir; yoksa tarayıcı yeniden açılır ve firma **kalan ekranlarıyla** en fazla 3 kez tekrar denenir |
| Üst üste 2 firma başarısız | Luca oturumu yenilenir (giriş bilgileri varsa) |
| Üst üste `ardisik_hata_siniri` firma başarısız | Çalışma durur, rapor yazılır |
| `rapor.xlsx` Excel'de açık | Uyarı verilir, bir sonraki firmada tekrar yazılmaya çalışılır |

## Dosyalar nereye iniyor

```
indirilenler/
  rapor.xlsx                   → TEK ve SÜREKLİ TOPLU RAPOR: Firma Durumu, KDV Sonucu, KDV Ödemesi, KDV2, SMM, İnteraktif var e-Arşiv yok, İndirilen
                                  Faturalar, Dosyalar, Hatalar (her çalışmada güncellenir)
  rapor.csv                    → aynı raporun CSV hâli
  rapor.json                   → raporun ara/ham verisi (elle düzenlenmez)
  ozet.csv                     → tüm firmaların durumu; her firmadan sonra güncellenir
  kalan-firmalar.txt           → henüz işlenmemiş firmalar (kaldığı yerden devam için)
  2026-09-18/                  → o günkü çalışmanın indirdiği dosyalar ve günlüğü
    AKIN COBAN/
      e-arsiv-alis/
        liste.csv              → ekrandaki fatura listesi
        belgeler_....zip       → Seçilenleri İndir çıktısı
        liste_....xls          → Luca'nın Excel çıktısı (iptal/itiraz sorgusundan sonraki hâli)
        iptal-itiraz.csv       → sadece iptal/itiraz edilmiş faturalar (varsa)
    calisma.log                → zaman damgalı çalışma kaydı
    hatalar/                   → hata olursa ekran görüntüsü ve sayfa kaydı (Hatalar sayfasından tıklanır)
```

Bir ekranda hata olursa bot durmaz; hatayı rapora yazıp sıradaki ekrana/firmaya geçer.
`hatalar/` klasöründeki ekran görüntüsünü bana gönderirseniz o adımı düzeltirim.

## Toplu rapor (`rapor.xlsx`)

**Tek bir dosyadır** — `indirilenler/rapor.xlsx` — günlük değildir: hangi gün, hangi ay için
çalıştırırsanız çalıştırın aynı dosya güncellenir, ayrı ayrı rapor birikmez. **Her firmadan
sonra kaydedilir**. İndirilen dosyaların kendisi (Excel/zip) yine günün klasöründe kalır;
sadece özet/rapor tektir. E-postaya da bu dosya eklenir. Sayfaları:

**Dönem kuralı:** Sorgu aralığı ay sonundan sonrasına uzatılabilir (ayın faturaları sisteme geç düşebildiği için, örn. 01/10/2026-17/11/2026);
ama rapora, KDV'ye ve KDV2'ye yalnız **fatura tarihi hedef ayda (başlangıç tarihinin ayında) olan** faturalar girer. Sonraki ayın faturaları atılır
ve günlükte "dönem dışı" olarak yazılır. Ekrandaki *Eksik/Fazla* sütununda yalnız "İnteraktif'te var, e-Arşiv'de yok" faturaları, tutarı
2.000 TL ve üzeri olanlar gösterilir (`rapor.GOSTERIM_TUTAR_ALTI`). İnteraktif V.D. − e-Arşiv farkı penceresi/Excel'i de yalnız "İnteraktif'te var, e-Arşiv'de yok" faturalarını içerir (tutar kutusu varsayılan 2000).
Toplu Sorgulama'da XML yalnız **alışta GİB E-Arşiv Entegrasyonu Alış Faturaları**, **satışta GİB E-Arşiv Entegrasyon (5000/30000)** satırları için ve yalnız
*Belge Tarihi* hedef ayda olanlar için indirilir (sonraki ayın satırları işaretlenmez).

| Sayfa | İçerik |
| --- | --- |
| **Firma Durumu** | Her firma tek satır; aksiyon gerekenler en üstte ve renkli (kırmızı: hata, sarı: kontrol) |
| **KDV Sonucu** | Her firmanın satış KDV − alış KDV − önceki dönem devreden KDV sonucu, **KDV2 ayrı sütunda** ve iki sonuçla: **Alış KDV (KDV2 hariç)**, **KDV2 (Tevkif Edilen KDV)**, **Ödenecek KDV (KDV2 hariç)** / **Sonraki Döneme Devreden KDV (KDV2 hariç)** ve aynıları **KDV2 dahil** (KDV2 de indirilirse). Altında süzmeye duyarlı toplam. Önceki dönem devreden KDV `firmalar.xlsx`'teki "Devreden KDV" sütunundan gelir (girilmemişse 0 sayılır ve Not sütununda yazar). Aynı sütunlar arayüzde Firma Durumu tablosunda da vardır |
| **KDV Ödemesi** | Yalnız **ödeme çıkan** (KDV2 hariç hesapta) firmalar: satış KDV, alış KDV (KDV2 hariç), KDV2, devreden KDV, ödenecek KDV (KDV2 hariç) ve (KDV2 dahil) |
| **KDV2** | Tevkifatlı alış faturası olan firmalar: adet, tevkifat KDV tutarı (oran okunamadıysa "tahmini") ve fatura numaraları |
| **SMM** | e-SMM alış makbuzu olan firmalar: adet ve tutar |
| **İnteraktif var, e-Arşiv yok** | İnteraktif V.D.'de olup Luca e-Arşiv alışında olmayan faturalar (firma, ünvan, no, tutar; ekrandaki 2.000 TL sınırı burada yok). Tersi ("e-Arşiv'de var, İnteraktif'te yok") yazılmaz |
| **İndirilen Faturalar** | Her fatura tek satır: firma, ekran, alış/satış, karşı taraf, fatura no, tutar ve **Mutabakat** sütunu — e-Arşiv Alış ile İnteraktif V.D. listeleri fatura numarasıyla eşleştirilir (`iki ekranda da var` / `e-Arşiv'de YOK` / `İnteraktif'te YOK`) |
| **Dosyalar** | İnen her dosya; klasör sütununa tıklayınca klasör açılır |
| **Hatalar ve Uyarılar** | Sorunlu ve bekleyen ekranlar: sebebi, **ne yapmanız gerektiği** ve hata anının ekran görüntüsü (tıklayınca açılır) |

**Firma Durumu** sütunları:

| Sütun | Anlamı |
| --- | --- |
| Firma / Dönem / Durum | firma, hedef dönem, en kötü durum (hata > dosya inmedi > kaynaktan inmedi > dönem dışı > atlandı > tamam > fatura yok) |
| Aksiyon | ne yapmanız gerektiği; boşsa o firmada iş yok |
| Ekran sütunları | her ekrandan gelen fatura adedi |
| Fark / Eksik-Fazla Faturalar | İnteraktif V.D. − e-Arşiv Alış; eksik/fazla faturalar ünvanın ilk kelimesi + kısa fatura numarası (`GIB..756`) + tutarla |
| İptal/İtiraz, Tevkifatlı Alış, İnmeyen | adetler (tevkifat yalnızca alış ekranlarından, KDV2 için) |
| Alış/Satış Matrah ve KDV | iptal/itiraz hariç toplamlar; aynı faturalar iki kez sayılmaz: TÜRMOB Alış = e-Fatura Alış, İnteraktif V.D. = e-Arşiv Alış, GİB 5000/30000 = e-Arşiv Satış, TÜRMOB Satış = e-Arşiv Satış + e-Fatura Satış (TÜRMOB ekranı açılmayan firmada iki parça toplanır) |

## Hızlı mod: Akıllı Ent. Toplu Sorgulama (varsayılan ve tek yol)

Luca'nın **Akıllı Ent. Toplu Sorgulama** ekranı (Alış / Satış İade Faturaları ve Satış / Alış İade
Faturaları) tüm entegrasyonları tek seferde, **1 aya kadar** sorguluyor. Fatura indirme artık hep bu yolla yapılır; arayüzde ayrı bir kutu yoktur.
Yalnız hızlı modun kapsamadığı **E-Arşiv Sorgulama (İnteraktif V.D.)** ekranı kendi menüsünden sorgulanır. Eski "ekran ekran" yol yalnız test/teşhis içindir
(`luca_bot.py --eski-ekranlar` ya da `ayarlar.json`'da `"toplu_sorgu": false`).

Her firma için sırayla:

1. Akıllı Entegrasyon Noktası › Akıllı Ent. Toplu Sorgulama › **Alış** (sonra **Satış**) ekranı açılır.
2. **Entegrasyon Seç**: yalnızca GİB e-Arşiv / e-Fatura / 5000-30000 / e-SMM işaretlenir. **İşnet, QR ile Yüklenmiş,
   NetteCAP (Gider/Gelir), TreeWin ve BelgeApp hiç seçilmez.** TÜRMOB yalnızca o firmada TÜRMOB ekranı istenmişse
   seçilir; Luca "eksik bilgi" derse (TÜRMOB kullanıcı bilgisi yok) TÜRMOB çıkarılıp sorgu tekrarlanır ve firma
   o çalışmada bir daha TÜRMOB ile denenmez.
3. **Seçili Entegrasyonlardan Getir**: tarih aralığı en fazla 1 aylık parçalara bölünür; "Seçili entegrasyonların
   sorgulanması tamamlandı" bildirimi beklenir.
3b. **İptal/İtiraz Sorgula** (Alış ve Satış ekranlarında, aynı 1 aylık parçalarla; "iptal/itiraz sorgulama" ayarı kapalıysa atlanır).
4. **Belge Ara** ile liste yüklenir (hangi faturanın hangi entegrasyondan geldiği ve iptal/itiraz durumu için),
   **Excel** indirilir (tutarlar; aynı fatura Excel'de tekrar ediyorsa bir kez sayılır), alışta **Seçilenleri İndir**
   ile XML/zip paketi alınır — pakete **yalnızca GİB e-Arşiv alış** (Alış ekranı) ve **GİB e-Arşiv 5000/30000**
   (Satış ekranı) faturaları girer; e-Fatura, TÜRMOB ve diğerleri işaretlenmez, indirilmez (satırlar işaretlenemezse
   paket hiç indirilmez).
5. Sonuçlar eski ekranlarla aynı sütunlara yazılır (e-Arşiv Alış, e-Fatura Alış, TÜRMOB Alış … ayrı ayrı); rapor,
   e-posta ve "birleşik" fatura sayımı değişmez. Tevkifat KDV'si Excel'deki "Tevkifat Oranı"ndan (9/10 gibi) hesaplanır.

**E-Arşiv Faturaları Sorgulama** (interaktif V.D.) menüdeki yerinde durur; hızlı modda da eski yolla çalışır.
Hızlı modda e-Arşiv/e-Fatura/5000-30000/TÜRMOB/e-SMM ekranları **yalnızca** Toplu Sorgulama'dan işlenir; eski
tek tek ekranlara düşülmez. Toplu ekran açılamazsa o firmanın ilgili ekranları rapora `hata` olarak yazılır (ve
otomatik ikinci turda yeniden denenir). Seçimde yalnızca o çalışmada istenen ekranların entegrasyonları işaretlenir
(örn. listede e-Fatura X'liyse GİB e-Fatura entegrasyonu seçilmez).

> Bu özellik gerçek Luca'da henüz denenmedi: ekran öğeleri yazılarına göre bulunur. İlk gerçek çalıştırmada
> `calisma.log` içindeki `TANI: entegrasyon satirlari` satırı ve varsa hata iletisi, gerekirse ayar için yeterlidir.

## E-posta yönlendirme (firma adına göre ayrı alıcı)

Adı (Luca kısa adı) belirli bir önekle başlayan firmaların özeti ve **yalnızca onların raporu** ayrı bir
kişiye gidebilir. Program klasöründeki `mail-yonlendirme.json` (ya da `ayarlar.json` içindeki `mail_yonlendirme`):

```json
[{"ad": "Ad Soyad", "firma_on_eki": "1", "alici": "ornek@ornek.com", "ana_maildan_cikar": true}]
```

* `firma_on_eki`: bu harf/rakamla başlayan firmalar (örn. `1ALİ ŞİM`, `1BAYBARS`). Birden fazla için liste: `["1", "2"]`.
* `ana_maildan_cikar: true` (varsayılan): bu firmalar sizin ana özet e-postanızdan ve ekindeki rapordan çıkarılır;
  `false` ise ana e-posta eskisi gibi hepsini içerir.
* Bir çalışmada yalnızca bu firmalar işlendiyse ana e-posta gitmez, yalnızca ayrı alıcıya gider.
* `rapor.xlsx` (kalıcı rapor) tüm firmaları içermeye devam eder; yalnızca e-postaya giden ek süzülür.
* Adres git'e girmesin diye ayrı dosya (`mail-yonlendirme.json`) `.gitignore`'dadır.

## Sık karşılaşılan durumlar

| Durum | Ne yapmalı |
| --- | --- |
| `cdn.playwright.dev ... timed out` | Tarayıcı indirmeye çalışıyor; gerekmiyor. Güncel sürümde bot bilgisayardaki Chrome'u kullanır. Chrome yoksa google.com/chrome adresinden kurun. |
| `Python bulunamadı` | Yeni Python Install Manager kurulmuş ama Python sürümü inmemiş demektir. Komut istemine `py install` yazın, sonra `kurulum.bat`'ı tekrar çalıştırın. |
| `Firma listesi (select) bulunamadi` | Giriş tamamlanmadan ENTER'a basılmış olabilir; firma ekranı açıkken tekrar deneyin. |
| `Ogeye ulasilamadi` | Menü adı o firmada farklı olabilir (İşletme Defteri / Serbest Meslek Defteri). `hatalar/` içindeki ekran görüntüsünü paylaşın. |
| `Seçilenleri İndir butonu bulunamadi` | O firmada hiç fatura gelmemiş olabilir; `ozet.csv`'de "fatura yok" görünür. |
| Chrome indirme sırasında kapanıyor | Önce `edge-ile-calistir.bat` deneyin — çökme Chrome kurulumuna özgüyse Edge'de olmaz. |
| (devamı) | Bot tarayıcıyı kendisi yeniden açar ve firmayı tekrar dener; profil oturumu taşıdığı için genelde yeniden giriş gerekmez. Devam ederse `calistir.bat` yerine komutla `python luca_bot.py --donem-degistirme` deneyin: dönem değiştirmeyi kapatır, eski dönemdeki firmaları atlar. |
| `TargetClosedError` | Chrome penceresi kapanmış. Bot açık kalan Luca sekmesine geçip firmayı tekrar dener; hiç sekme kalmadıysa durur ve kalan firmaları `bekliyor` bırakır — yeniden çalıştırmanız yeterli. Sık oluyorsa klasörü OneDrive dışına alın (örn. `C:\luca-bot`) |
| Tarayıcı her seferinde giriş istiyor | Oturum `%LOCALAPPDATA%\luca-bot\tarayici-profili` klasöründe tutulur, silmeyin. |
| `UYARI: tarih kutulari bulunamadi` | GİB tarih penceresi tanınmamış; `hatalar/` ekran görüntüsünü paylaşın, alan adlarını düzeltirim. |

## Program yapısı (geliştirmek isteyenler için)

`luca_bot.py` yalnızca giriş kapısıdır; iş `lucabot/` klasöründeki parçalara bölünmüştür:

| Dosya | Görevi |
| --- | --- |
| `giris.py` | **Luca giriş**: otomatik giriş, iki aşamalı doğrulama, ürün seçimi, oturum yenileme |
| `gib_sorgu.py` | **Fatura sorgulama**: GİB'den Getir, İşlem Takip, Belge Ara, İnteraktif V.D., iptal/itiraz |
| `indirme.py` | **Fatura indirme**: belge paketi (zip) ve Excel |
| `fatura_analiz.py` | İnen Excel/ZIP'ten tevkifat, iptal/itiraz, matrah/KDV |
| `rapor.py`, `rapor_excel.py` | **Raporlama**: `rapor.json` / `rapor.csv` / `rapor.xlsx` |
| `tablo_gorunumu.py` | Arayüzün ortak tablo bileşeni: arama, sütun filtresi, başlığa tıklayınca sıralama |
| `kar_zarar_sekmesi.py`, `lucabot/kar_zarar_ozet.py` | Arayüzün Kâr / Zarar sekmesi; sonuç + indirilen faturalar ("faturalar dahil") hesabı |
| `lucabot/hesaplar.py` | İki Luca hesabı (ofis + işletme): giriş bilgileri, hesap seçimi, ayrı tarayıcı profili |
| `beyanname_sekmesi.py`, `lucabot/beyanname_takip.py` | Arayüzün Beyanname Takip sekmesi ve `beyanname-takip/` programını başlatma/durdurma/okuma mantığı |
| `defter_beyan_sekmesi.py` | Arayüzün Defter Beyan sekmesi (2. sınıf gönderme/kontrol); `kar-zarar/defter_beyan.py` çalışır |
| `muavin_sekmesi.py` | Arayüzün Muavin sekmesi (faturası olup muavinde olmayanlar); `kar-zarar/muavin.py` çalışır |
| `edefter_sekmesi.py` | Arayüzün e-Defter sekmesi (göndermeden önce uyumsuz fişler); `kar-zarar/edefter.py` çalışır |
| `gostergeler.py` | Arayüzün alt kutuları (tevkifat KDV, SMM, interaktif farkı, KDV ödemesi); arayüzün kendisi `luca_arayuz.py` |
| `firma_tablosu.py` | `firmalar.xlsx` şablonu, arayüzdeki Firma / Ekran Seçimi tablosunun okunup yazılması, Luca listesiyle karşılaştırma/birleştirme |
| `luca_beyanname.py` | Luca'nın GİB Beyanname Takip ekranından KDV1 PDF'lerini toplu indirme |
| `musteri_listesi.py` | Luca'nın Yönetici › Müşteri Listesi ekranından firma (açılış/kapanış dahil) okuma |
| `eposta.py` | Özet e-postası (Outlook / SMTP) |
| `beyanname.py` | KDV1 beyanname PDF'lerinden devreden KDV'yi okuma ve firmayla eşleştirme |
| `ekran_isleyici.py` | Bir firmanın bir ekranını baştan sona işleyen akış (adım adım metotlar) |
| `calisma.py` | Tüm firmaları dolaşan döngü, hata/çökme kurtarma |
| `firma_listesi.py` | `firmalar.xlsx`, atlanacak firmalar, yarıda kalan çalışma |
| `luca_ekran.py`, `luca_gezinme.py` | Buton/pencere bulma, firma ve dönem seçimi, menü |
| `tarayici.py` | Tarayıcıyı açma / yeniden açma |
| `bekleme.py` | **Dinamik bekleme** |
| `sabitler.py` | Luca'daki buton ve menü yazıları — Luca bir yazıyı değiştirirse düzeltilecek tek yer |
| `konsol.py` | Ekrandaki adım/ilerleme mesajları |

**Beklemeler:** Programda "2 saniye bekle" gibi sabit bekleme yoktur. Her bekleme bir koşula
bağlıdır (Selenium'daki `WebDriverWait` karşılığı): pencere açılana, liste yenilenip sayfa durulana,
İşlem Takip'te "sona erdi" yazana kadar. Koşul sağlanınca hemen devam edilir; site yavaşsa
koşul sağlanana kadar (bir üst sınıra kadar) beklenir. Hiçbir bekleme programı çökertmez; süre
dolarsa bir sonraki güvenli adıma geçilir ve durum günlüğe yazılır.

**Testler** (Luca'ya bağlanmaz; `testler/sahte_luca.py` Luca'yı taklit eden küçük bir sitedir):

```
python -m unittest discover -s testler        # birim, dayanıklılık ve arayüz testleri
python testler/uctan_uca.py                    # programın tamamı, sahte Luca üzerinde
```

## Notlar

- Bot Luca arayüzünü kullanır; Luca ekranlarında değişiklik olursa buton/menü adlarının güncellenmesi gerekebilir
  (hepsi `lucabot/sabitler.py` içindedir).
- Aynı anda Luca'ya başka yerden girmeyin, oturum düşebilir.
- **Programı OneDrive klasöründe tutmayın.** OneDrive indirilen dosyaları ve tarayıcı profilini
  eşitlerken kilitliyor, Chrome indirme sırasında çökebiliyor. `C:\luca-bot` gibi bir yer uygundur.
  Tarayıcı profili zaten otomatik olarak OneDrive dışına (`%LOCALAPPDATA%\luca-bot`) alınır.
- Excel'den Luca'ya yükleme ve yapay zeka ile muhasebe kaydı sonraki adımlarda eklenecek.

### Arayüz notları
- **Sekme yoklaması hata koruması:** Arayüz döngüsü her sekmeyi ayrı korur; bir sekmede hata olursa diğerleri (ve Beyanname Takip "Kontrol ediliyor…") durmaz. Hata günlükte
  bir kez gösterilir, ayrıntısı `arayuz-hata.log` dosyasına yazılır.
- **Beyanname Takip tablosu** iki Luca hesabını ayırır: **Luca hesabı** sütunu (Adem Yılmaz / Ali Karaahmet; adlar `hesap-adlari.json`'dan) ve bu sütunda filtre vardır.
- **Beyanname Takip: taranacak hesap / firmalar** (sol panel): **Toplu** (Adem Yılmaz + Ali Karaahmet + "1" ile başlayanlar), **Adem Yılmaz**, **Ali Karaahmet** ("1" ile başlayanlar
  hariç) ya da yalnız **"1" ile başlayanlar** (işletme hesabındaki, adı "1" ile başlayan firmalar; Adem Gürbetçi). Seçilmeyen hesaba Luca'da hiç girilmez.
  Ayar `ayarlar.env`'e yazılır (`LUCA_HESAPLAR`, `LUCA_FIRMA_ONEK`: `isletme:1` yalnız "1" ile başlayanlar, `isletme:!1` bunlar hariç).
- **"1" ile başlayan firmaların e-postası:** "E-posta alıcı: adı \"1\" ile başlayan firmalar" kutusu (varsayılan: `mail-yonlendirme.json`'daki "1" kuralının adresi, `MAIL_ALICI_BIR`).
  Adı "1" ile başlayan firmaların eksik listesi (ayrı e-postalar) **yalnız bu adrese** gider, ana e-posta alıcısına gitmez (Telegram'a hepsi gider). Boşsa eski davranış.
- **Beyanname Takip: Başlat = tek tarama** ("Başlat = tek tarama; bitince programı durdur", varsayılan açık): Başlat'a basınca program açılır, Luca taraması **hemen başlar** (Luca
  tarayıcı penceresi **görünür** açılır, işlemleri izlersiniz; "Tarayıcıda Aç" demenize gerek yok), tarama bitince sonuç tabloya yazılır ve **program durdurulur**. Tablo ve özet satırı
  durduktan sonra da ekranda kalır. "Tarama bitince eksik özetini e-posta/Telegram ile gönder" (varsayılan kapalı) açıksa tarama sonunda özet de gönderilir.
  Kutu kapalıysa eski gibi çalışır (Başlat yalnız programı açar, zamanlanmış uyarılar sürer). Tarama sırasında **Durdur** ile vazgeçilebilir. "Luca tarayıcısı arka planda" seçeneği kaldırıldı.
- **Beyanname Takip: tablo ve Excel:** "Tarayıcıda Aç" ve "Şimdi Luca'dan Çek" düğmeleri kaldırıldı (Başlat zaten taramayı yapıyor). **Excel'e Aktar** düğmesi tabloda **görünen** satırları
  (filtre ve sıralama uygulanmış) .xlsx olarak kaydeder. Beyanname filtresi artık Luca'da **onaylı olup ayrıca izlenmeyen** beyannameleri de içerir (örn. firmanın ayarında KDV2 kapalıysa bile Luca'da
  onaylı KDV2 varsa "KDV 2 (sorumlu sıfatıyla)" satırı **Verildi** olarak, not sütununda "ayarda izlenmiyor" yazısıyla listelenir; uyarıya / eksik hesabına girmez). Tanınmayan türler Luca'daki koduyla görünür.


- **İptal/İtiraz sorgusu iki bölümlüdür (alış ve satış ekranlarında):** Luca'nın "Seçili Entegrasyonlardan İptal/İtiraz Sorgula" penceresinde (1) e-Arşiv vb. için tarih aralığı + düğme,
  (2) GİB e-Fatura için "tarih aralığı kullanılmaz, listede seçili faturalar sorgulanır" + "buraya" bağlantısı + ayrı düğme bulunur. Program her parça için önce (1)'i (ilk düğme), sonra
  (2)'yi yapar: listeyi dönem için yeniler, "buraya" ile e-Fatura faturalarını seçer, e-Fatura bölümünün düğmesine basar. Pencerede hangi bölümlerin olduğu her çalışmada okunur
  (günlükte `TANI: iptal penceresi: ...`); yalnız bir bölüm varsa yalnız o yapılır. Önceden aynı adlı iki düğmeden **sonuncuya** basıldığı için tarih aralıklı e-Arşiv sorgusu atlanıyordu.

- **Beyannameden Devir Al:** Yüklenen KDV1 beyannamesinin **"Sonraki Döneme Devreden"** tutarı yazılır; ana penceredeki tarih aralığına bakılmaz ve soru sorulmaz.
  Ekim beyannamesi yüklenirse Ekim'den Kasım'a devreden yazılır (Kasım'ı kontrol ederken bu tutar kullanılır). Tahakkuk fişi (`..._THK_...`) dosyaları atlanır,
  yalnız beyanname (`..._BYN_...`) okunur. Luca'nın yeni PDF düzeni (2026 sonrası) ve eski düzen desteklenir.
