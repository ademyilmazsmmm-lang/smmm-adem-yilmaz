"use strict";
/* Fatura Portalı — bağımlılıksız Node sunucusu.
 * Çalıştır: node server.js   →   http://127.0.0.1:3000
 * Veri: data/kasa.json (uygulama şifresiyle AES-GCM şifreli; GİB şifreleri de içinde). */
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const gib = require("./gib");
const { Depo, adTemiz, adGecerli } = require("./kasa");
const { Yansi } = require("./yansi");
const ivd = require("./ivd");
const posta = require("./mail");
const guvenlikKur = require("./guvenlik");
const sgk = require("./sgk");

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || "127.0.0.1";
const DIR = process.env.DATA_DIR || path.join(__dirname, "data");
const GUVENLI = process.env.GUVENLI === "1"; // internete açık (sunucu) kipi
const PROXY = process.env.TRUST_PROXY === "1"; // önünde HTTPS vekil sunucu (Caddy, Render vb.) var
const ITER = 250000;
const SURUM = "2027-01-02-358";

const oturumlar = new Map(); // çerez -> { rol, mid, K, M, kullanici, bitis } (anahtarlar yalnız bellekte)
const gibler = new Map(); // mükellef id -> istemci (taslak/sms/imza aynı oturumda)
const gibZaman = new Map();
async function gibBirak(id) {
  clearTimeout(gibZaman.get(id)); gibZaman.delete(id);
  const g = gibler.get(id); gibler.delete(id);
  if (g) await g.cikis().catch(() => {});
}
const gibHepsiniBirak = () => Promise.race([Promise.all([...gibler.keys()].map(gibBirak)), new Promise((ok) => setTimeout(ok, 5000))]);
const denemeler = new Map(); // ip -> { n, bitis }
const istemciIp = (req) => (PROXY && String(req.headers["x-forwarded-for"] || "").split(",")[0].trim()) || req.socket.remoteAddress || "?";
const kilitli = (ip) => { const d = denemeler.get(ip); return d && d.bitis > Date.now() ? Math.ceil((d.bitis - Date.now()) / 1000) : 0; };
function hataSay(ip) {
  const d = denemeler.get(ip) || { n: 0, bitis: 0 };
  d.n++;
  if (d.n >= 5) { d.bitis = Date.now() + Math.min(3600e3, 30e3 * Math.pow(2, d.n - 5)); } // 5. hatadan sonra artan bekleme (en çok 1 saat)
  denemeler.set(ip, d);
}
const sifreMin = 4; /* kısa şifre kabul edilir (ofis tercihi); giriş denemesi sınırı ve kasa şifrelemesi aynen sürer */

/* Hazır hizmet listesi: etiket açılır listede görünür, ad faturaya yazılır. İstisna/tevkifat bilgisi seçilince fatura tipini de belirler. */
const HAZIR_HIZMET = [
  { id: "ogr10t", etiket: "Öğrenci taşımacılığı %10 tevkifat 5/10", ad: "Öğrenci Taşımacılığı Bedeli", kdv: 10, tev: 5, kod: "614", anah: "öğrenci, ogrenci" },
  { id: "per20t", etiket: "Personel taşımacılığı %20 tevkifat 5/10", ad: "Personel Taşımacılığı Bedeli", kdv: 20, tev: 5, kod: "614", anah: "personel, servis" },
  { id: "ogr10", etiket: "Öğrenci taşımacılığı %10", ad: "Öğrenci Taşımacılığı Bedeli", kdv: 10, tev: 0, kod: "", anah: "" },
  { id: "per20", etiket: "Personel taşımacılığı %20", ad: "Personel Taşımacılığı Bedeli", kdv: 20, tev: 0, kod: "", anah: "" },
  { id: "yuk20t", etiket: "Yük taşımacılığı %20 tevkifatlı", ad: "Yük Taşımacılığı Bedeli", kdv: 20, tev: 2, kod: "624", anah: "yük, yuk, nakliye" },
  { id: "dag20t", etiket: "Dağıtım bedeli %20 tevkifatlı", ad: "Dağıtım Bedeli", kdv: 20, tev: 2, kod: "624", anah: "dağıtım, dagitim" },
  { id: "muh10", etiket: "Muhtelif ürün satışı %10", ad: "Muhtelif Ürün Satışı", kdv: 10, tev: 0, kod: "", anah: "" },
  { id: "muh20", etiket: "Muhtelif ürün satışı %20", ad: "Muhtelif Ürün Satışı", kdv: 20, tev: 0, kod: "", anah: "muhtelif, ürün" },
  { id: "yaz0i", etiket: "Yazılım bedeli %0 istisna (hizmet ihracatı)", ad: "Yazılım Bedeli", kdv: 0, tev: 0, kod: "", istisna: "302", anah: "ihracat" },
  { id: "yaz20", etiket: "Yazılım bedeli %20", ad: "Yazılım Bedeli", kdv: 20, tev: 0, kod: "", anah: "yazılım, yazilim" },
  { id: "hiz20", etiket: "Hizmet bedeli %20", ad: "Hizmet Bedeli", kdv: 20, tev: 0, kod: "", anah: "hizmet" },
  { id: "yuk20", etiket: "Yük taşımacılığı %20", ad: "Yük Taşımacılığı Bedeli", kdv: 20, tev: 0, kod: "", anah: "" }
];
/* Faaliyet paketleri: mükellef eklenirken ya da Ayarlar → Hizmetler'de seçilir; kurye ise yük taşımacılığı, servis ise personel ve öğrenci taşımacılığı hizmetleri gelir */
const PAKETLER = [
  { id: "genel", ad: "Diğer (boş liste: elle ya da geçmiş faturalardan)", hizmetler: [] },
  { id: "kurye", ad: "Kurye / nakliye (yük taşımacılığı)", hizmetler: ["yuk20t", "yuk20", "dag20t", "hiz20"] },
  { id: "servis", ad: "Servis (personel ve öğrenci taşımacılığı)", hizmetler: ["per20t", "per20", "ogr10t", "ogr10", "hiz20"] },
  { id: "yazilim", ad: "Yazılım", hizmetler: ["yaz20", "yaz0i", "hiz20"] }
];
const paketHizmet = (id) => { const p = PAKETLER.filter((x) => x.id === id)[0]; return p ? p.hizmetler.map((h) => Object.assign({}, HAZIR_HIZMET.filter((y) => y.id === h)[0])) : null; };
/* Faaliyet paketi seçilmezse (diğer mükellefler) liste boş kalır; hazır hizmetler Ayarlar → Hizmetler → "Hazır listeden ekle" ile de eklenir */
const VARSAYILAN_HIZMET = []; /* yeni mükellefin hizmet listesi boş başlar; ofis elle ya da faaliyet paketiyle doldurur, ya da geçmiş faturalardan otomatik oluşturulur */
const depo = new Depo(DIR, ITER, VARSAYILAN_HIZMET);
/* İsteğe bağlı GitHub yansısı (kalıcı diski olmayan kurulumlar için): şifreli dosyalar özel bir depoda tutulur, yerel veri yoksa oradan geri yüklenir */
let yansi = null;
if (process.env.GITHUB_DEPO && process.env.GITHUB_TOKEN) {
  yansi = new Yansi({ depo: process.env.GITHUB_DEPO, token: process.env.GITHUB_TOKEN, dal: process.env.GITHUB_DAL, dir: DIR, api: process.env.GITHUB_API, bekleme: process.env.GITHUB_BEKLEME ? Number(process.env.GITHUB_BEKLEME) : undefined });
  depo.yansi = yansi;
  yansi.baslat(() => fs.existsSync(depo.sf) || fs.existsSync(depo.eski), () => depo.yukleSistem());
  for (const sinyal of ["SIGTERM", "SIGINT"]) process.on(sinyal, () => { yansi.kapat(20000).then(() => process.exit(0), () => process.exit(0)); });
}
const mSifreMin = 4; // mükellef hesaplarının en kısa şifresi
/* Eski cihaz yedeği (v1 tek kasa) biçimi: eskiden alınmış yedekler geri yüklenip çok kullanıcılı yapıya taşınabilsin */
const kasaBicimi = (k) => k && k.v === 1 && k.iter === ITER && ["tuz", "iv", "tag", "veri"].every((a) => typeof k[a] === "string" && k[a].length < 8e6 && /^[A-Za-z0-9+/=]+$/.test(k[a]));

/* GİB şifreleri kasa içinde şifreli durur ve istemciye asla gönderilmez (yalnız "var mı" bilgisi). */
const RESIM = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const markaTemiz = (m) => {
  m = m || {};
  const r = (x) => (typeof x === "string" && x.length <= 450000 && RESIM.test(x) ? x : "");
  return { logo: r(m.logo), imza: r(m.imza) }; // ad, unvan ve web sabittir (istemcide)
};
/* Alıcı T.C. kimlik numarasını vermek istemezse, tutarı bu sınırı aşmayan e-Arşiv faturalarında kimlik alanına 11111111111 yazılır */
const KIMLIKSIZ_VKN = "11111111111", KIMLIKSIZ_LIMIT = 12000;
/* VUK 231: fatura işlemden itibaren en geç 7 gün içinde düzenlenir; daha eski tarihle fatura kesilmesine / onaylanmasına izin verilmez */
const FATURA_SURE_GUN = 7;
function tarihGunFarki(t) { // "2026-11-20" ya da "20-11-2026" → bugünden kaç gün önce (okunamazsa 0)
  const x = String(t || ""), a = /^(\d{4})-(\d{2})-(\d{2})$/.exec(x) || ((b) => b && [b[0], b[3], b[2], b[1]])(/^(\d{2})[-./](\d{2})[-./](\d{4})$/.exec(x)), y = /^(\d{4})-(\d{2})-(\d{2})$/.exec(gib.trBugunStr());
  return a && y ? Math.round((Date.UTC(+y[1], y[2] - 1, +y[3]) - Date.UTC(+a[1], a[2] - 1, +a[3])) / 864e5) : 0;
}
function gecTarihHata(t) {
  const g = tarihGunFarki(t); if (g <= FATURA_SURE_GUN) return "";
  const y = gib.trBugunStr().split("-"), d = new Date(Date.UTC(+y[0], y[1] - 1, +y[2] - FATURA_SURE_GUN)), p = (n) => String(n).padStart(2, "0");
  return "Fatura tarihi bugünden " + g + " gün önce. Fatura işlemden itibaren en geç " + FATURA_SURE_GUN + " gün içinde düzenlenmelidir; daha eski tarihle kesilemez. Bugün için en eski tarih: " + p(d.getUTCDate()) + "." + p(d.getUTCMonth() + 1) + "." + d.getUTCFullYear() + ".";
}
const HIZMET_BIRIM = ["C62", "GRM", "KGM", "TNE", "LTR", "MTR", "MTK", "MTQ", "DAY", "MON", "HUR", "PA", "BX"]; /* hizmetin varsayılan birimi (boş = Adet; konaklamada Gün) */
const hizmetTemiz = (arr) => (Array.isArray(arr) ? arr : []).slice(0, 100).map((h, i) => ({
  id: String(h.id || "h" + i).slice(0, 40), etiket: String(h.etiket || "").slice(0, 120), ad: String(h.ad || "").slice(0, 150), kdv: Number(h.kdv) >= 0 ? Number(h.kdv) : 20,
  tev: Math.min(9, Math.max(0, parseInt(h.tev, 10) || 0)), kod: String(h.kod || "").slice(0, 10), istisna: String(h.istisna || "").slice(0, 4), ozel: /^8(0[1-9]|1[0-2])$/.test(String(h.ozel || "")) ? String(h.ozel) : "", konaklama: Math.min(20, Math.max(0, Number(h.konaklama) || 0)), birim: HIZMET_BIRIM.includes(h.birim) ? h.birim : "", anah: String(h.anah || "").slice(0, 200) }));
const aliciTemiz = (arr) => (Array.isArray(arr) ? arr : []).slice(0, 2000).map((a) => ({ id: String(a.id), ad: String(a.ad || "").slice(0, 150), vkn: String(a.vkn || "").slice(0, 11), adres: String(a.adres || "").slice(0, 250), vd: String(a.vd || "").slice(0, 100), ulke: String(a.ulke || "").slice(0, 60), yurtdisi: a.yurtdisi === true || String(a.vkn || "") === "2222222222", eposta: posta.EPOSTA.test(String(a.eposta || "").trim()) ? String(a.eposta).trim().slice(0, 120) : "" }));
/* Mükellef profili: yalnız program içinde (yerel fatura kopyası, iletişim bilgisi) kullanılır; GİB'deki resmî satıcı bilgisini değiştirmez */
const profilTemiz = (p) => {
  p = p && typeof p === "object" ? p : {};
  const k = (x, n) => String(x == null ? "" : x).replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
  const mail = k(p.eposta, 120), tel = k(p.tel, 30).replace(/[^\d+()\-\s]/g, "");
  return { vd: k(p.vd, 100), adres: k(p.adres, 250), tel, eposta: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail) ? mail : "", web: k(p.web, 120), banka: k(p.banka, 250) };
};
/* Aydınlatma / onay metni sürümü: public/index.html'deki #kabul metni değişirse bu sayı da artırılır (mükelleflerden yeniden onay istenir) */
const KABUL_SURUM = "1";
/* Belgelerim: ofis yükler, mükellef görür/indirir (fatura-fiş yüklemesi bilerek yok) */
const BELGE_TURLERI = ["İmza sirküleri", "Ticaret sicil gazetesi", "Faaliyet belgesi", "Vergi levhası", "Mizan", "Sözleşme", "Kimlik / vekâletname", "Diğer"];
const BELGE_TIPLERI = [["pdf", "application/pdf", (b) => b.slice(0, 4).toString() === "%PDF"], ["jpg", "image/jpeg", (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff], ["png", "image/png", (b) => b.slice(0, 4).toString("hex") === "89504e47"],
  ["docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", (b) => b[0] === 0x50 && b[1] === 0x4b], ["xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", (b) => b[0] === 0x50 && b[1] === 0x4b],
  ["doc", "application/msword", (b) => b.slice(0, 4).toString("hex") === "d0cf11e0"], ["xls", "application/vnd.ms-excel", (b) => b.slice(0, 4).toString("hex") === "d0cf11e0"]];
const TALEP_TURLERI = ["Vergi levhası lazım", "Belge / yazı lazım", "Çalışan giriş-çıkış", "Fatura ile ilgili", "Beyanname sorusu", "Diğer"];
const OFIS_EPOSTA = String(process.env.OFIS_EPOSTA || "").trim();
/* Ofis kimliği (ekranlarda, faturada ve onay metninde görünen ad/unvan/site): her kurulum kendi ortam değişkenlerini verir.
 * OFIS_AD verilmezse eski (Adem Yılmaz) kurulumun varsayılanları kullanılır; verilirse boş bırakılan alanlar gizlenir. */
const _eski = !process.env.OFIS_AD, _e = (k, v) => { const x = process.env[k]; return x === undefined ? (_eski ? v : "") : String(x).trim(); };
const OFIS = {
  ad: _e("OFIS_AD", "Adem Yılmaz") || "Mali Müşavir", unvan: _e("OFIS_UNVAN", "Serbest Muhasebeci Mali Müşavir"), web: _e("OFIS_WEB", "smmmyilmaz.com").replace(/^https?:\/\//, "").replace(/\/+$/, ""),
  eposta: OFIS_EPOSTA || (_eski ? "adem@smmmyilmaz.com" : ""), takip: _e("TAKIP_LINK", "https://smmmyilmaz.pythonanywhere.com/giris"),
  video: _e("TANITIM_VIDEO", "https://smmmyilmaz.com/programlar/mukellef-portali-tanitim.mp4"), poster: _e("TANITIM_POSTER", "https://smmmyilmaz.com/programlar/mukellef-portali-tanitim-poster.jpg")
};
for (const k of ["takip", "video", "poster"]) if (OFIS[k] && !/^https:\/\/[^\s'"<>]+$/.test(OFIS[k])) OFIS[k] = ""; // yalnız https bağlantı
const _kok = (u) => { try { return new URL(u).origin; } catch (e) { return ""; } };
/* Güvenlik bildirimleri (yeni cihazdan giriş, art arda başarısız deneme) ve yedek sağlığı: guvenlik.js */
const guv = guvenlikKur.kur({ dir: DIR, posta, ofisEposta: OFIS.eposta, yansi, hesapRolu: (ad) => depo.hesapRolu(ad), https: (req) => GUVENLI || (PROXY && req.headers["x-forwarded-proto"] === "https") });
if (yansi) { /* GitHub yansısı: açılışta ve 6 saatte bir sağlık denetimi (veri yazılmayan günlerde de çalıştığını gösterir) */
  yansi.hazirSoz.then(() => yansi.kontrolEt()).catch(() => {});
  setInterval(() => { yansi.kontrolEt().catch(() => {}); }, 6 * 3600e3).unref();
}
setInterval(() => { try { guv.yedekDegerlendir(); } catch (e) { /* değerlendirme hatası uygulamayı durdurmaz */ } }, 30 * 60e3).unref();
/* Giriş ekranından "kullanıcı adı ve şifre talep et": giriş yapmamış kişiler ofise ad + telefon bırakır (ofis Ayarlar'da görür; e-posta kuruluysa bildirim gider).
 * Kişisel veri içerdiğinden 60 günde silinir; ofis tek tek de silebilir. Kötüye kullanıma karşı IP başına saatte 3, toplam 100 talep sınırı ve gizli alan (bot tuzağı) vardır. */
const HT_DOSYA = path.join(DIR, "hesap-talepleri.json"); let hesapTalepleri = [];
try { hesapTalepleri = JSON.parse(fs.readFileSync(HT_DOSYA, "utf8")); if (!Array.isArray(hesapTalepleri)) hesapTalepleri = []; } catch (e) { hesapTalepleri = []; }
const htKaydet = () => { try { fs.mkdirSync(DIR, { recursive: true }); fs.writeFileSync(HT_DOSYA, JSON.stringify(hesapTalepleri), { mode: 0o600 }); } catch (e) { /* diske yazılamazsa bellekte kalır */ } };
const htTemizle = () => { const sinir = Date.now() - 60 * 864e5; const n = hesapTalepleri.length; hesapTalepleri = hesapTalepleri.filter((t) => Date.parse(t.zaman) > sinir); if (hesapTalepleri.length !== n) htKaydet(); };
const htSay = new Map();
const ISVEREN_SAYFALAR = new Set(["DonemBorcGoruntuleme", "CariDonemBorc", "Mufredat", "IAIIBYEB", "IAIOTGBYEB", "IAIOTIBYEB", "IAKBYEB", "IATBYEB", "IAHBYEB", "IASBYEB", "IAKGFBYEB", "IAKU", "TesvikPotansiyel"]);
function temizMukellef(o, id) {
  const v = depo.mukellef(o, id).veri;
  return { id, ad: v.ad, vkn: v.vkn, kullanici: v.kullanici, sifreVar: !!v.gibSifre, earsiv: v.earsiv !== false, defterBeyan: v.defterBeyan === true, gizli: gizliTemiz(v.gizli), sonBeyan: v.sonBeyan || "", kdvDevir: v.kdvDevir || {}, sgk: { ad: (v.sgk && v.sgk.ad) || "", kullanici: (v.sgk && v.sgk.kullanici) || "", isyeriKod: (v.sgk && v.sgk.isyeriKod) || "", sistemVar: !!(v.sgk && v.sgk.sistemSifre), isyeriVar: !!(v.sgk && v.sgk.isyeriSifre) }, sgkEk: (v.sgkEk || []).map((x) => ({ id: x.id, ad: x.ad || "", kullanici: x.kullanici || "", isyeriKod: x.isyeriKod || "", sistemVar: !!x.sistemSifre, isyeriVar: !!x.isyeriSifre })), profil: v.profil || {}, kabul: o.rol === "ofis" ? (v.kabul || null) : undefined, kabulGerek: mGibi(o) && !(o.musteri ? depo.personelKabulSurum(o) === KABUL_SURUM : (v.kabul && v.kabul.surum === KABUL_SURUM)), aliciler: v.aliciler || [], hizmetler: v.hizmetler || [], markaVar: { logo: !!(v.marka && v.marka.logo), imza: !!(v.marka && v.marka.imza) }, // resimler büyük: ayrı uçtan (/api/marka) istenir
    hesapKullanici: o.rol === "ofis" ? depo.hesapKullanicisi(id) : undefined, sonGiris: v.sonGiris || null };
}
const mGibi = (o) => !!o && (o.rol === "mukellef" || o.musteri === true); /* mükellef yetkileri: kendi hesabı ya da çok firmalı müşteri hesabı */
const rolAd = (o) => (o && o.musteri ? "musteri" : o && o.rol);
const temiz = (o) => ({ rol: rolAd(o), kullanici: o.kullanici, mukellefler: depo.mukellefIdleri(o).map((id) => temizMukellef(o, id)) });
/* İstemciden gelen güncelleme: ofis tüm mükellefleri, mükellef yalnız kendisini düzenler. Mükellef ekleme/silme ayrı uçlardadır. */
function birlestir(o, g) {
  for (const m of g.mukellefler) {
    const id = String(m.id); if (!depo.yetkili(o, id)) continue;
    const e = depo.mukellef(o, id), v = e.veri, eskiK = v.kullanici, eskiS = v.gibSifre;
    v.ad = String(m.ad || "").slice(0, 150); v.vkn = String(m.vkn || "").slice(0, 11); v.kullanici = String(m.kullanici || "").slice(0, 60);
    if (m.gibSifre) v.gibSifre = String(m.gibSifre);
    if (m.sgk && typeof m.sgk === "object") { // SGK İşveren Sistemi bilgileri (şifreler yalnız yazıldıysa değişir)
      const e0 = v.sgk || {}, y0 = { ad: String(m.sgk.ad == null ? e0.ad || "" : m.sgk.ad).slice(0, 40), kullanici: String(m.sgk.kullanici == null ? e0.kullanici || "" : m.sgk.kullanici).replace(/\D/g, "").slice(0, 11), isyeriKod: String(m.sgk.isyeriKod == null ? e0.isyeriKod || "" : m.sgk.isyeriKod).replace(/\D/g, "").slice(0, 4), sistemSifre: m.sgk.sistemSifre ? String(m.sgk.sistemSifre).slice(0, 20) : e0.sistemSifre || "", isyeriSifre: m.sgk.isyeriSifre ? String(m.sgk.isyeriSifre).slice(0, 20) : e0.isyeriSifre || "" };
      if (JSON.stringify(y0) !== JSON.stringify(e0)) { v.sgk = y0; sgkBirak(id); }
    }
    if (Array.isArray(m.sgkEk)) { // aynı mükellefin ek SGK işyeri dosyaları (ofis, imalathane vb.); en çok 3; şifreler yalnız yazıldıysa değişir
      const eski = new Map((v.sgkEk || []).map((x) => [x.id, x])), yeni = [];
      for (const x of m.sgkEk.slice(0, 3)) {
        if (!x || typeof x !== "object") continue; const e1 = eski.get(String(x.id)) || {};
        yeni.push({ id: e1.id || crypto.randomBytes(4).toString("hex"), ad: String(x.ad == null ? e1.ad || "" : x.ad).slice(0, 40), kullanici: String(x.kullanici == null ? e1.kullanici || "" : x.kullanici).replace(/\D/g, "").slice(0, 11), isyeriKod: String(x.isyeriKod == null ? e1.isyeriKod || "" : x.isyeriKod).replace(/\D/g, "").slice(0, 4), sistemSifre: x.sistemSifre ? String(x.sistemSifre).slice(0, 20) : e1.sistemSifre || "", isyeriSifre: x.isyeriSifre ? String(x.isyeriSifre).slice(0, 20) : e1.isyeriSifre || "" });
      }
      if (JSON.stringify(yeni) !== JSON.stringify(v.sgkEk || [])) { v.sgkEk = yeni; sgkBirak(id); }
    }
    if (m.kdvDevir && typeof m.kdvDevir === "object" && !Array.isArray(m.kdvDevir)) { const kd = {}; for (const [k, x] of Object.entries(m.kdvDevir).slice(0, 48)) if (/^\d{4}-(0[1-9]|1[0-2])$/.test(k) && Number.isFinite(Number(x))) kd[k] = Math.max(0, Math.min(1e12, Math.round(Number(x) * 100) / 100)); v.kdvDevir = kd; } /* ay sonu devreden KDV (TL), tahakkuk fişinden elle girilir */
    if (!mGibi(o) && typeof m.sonBeyan === "string" && /^(\d{4}-(0[1-9]|1[0-2]))?$/.test(m.sonBeyan)) v.sonBeyan = m.sonBeyan; /* Defter-Beyan'a verisi girilen son dönem (YYYY-AA) */
    if (!mGibi(o) && m.gizli && typeof m.gizli === "object") v.gizli = gizliTemiz(m.gizli); // mükellefin ekranında gizlenecek bölümler (ofis belirler)
    if (!mGibi(o) && typeof m.defterBeyan === "boolean") v.defterBeyan = m.defterBeyan; // Defter-Beyan (şahıs 2. sınıf) kullanan mükellefte Hesap özeti açılır
    if (!mGibi(o) && typeof m.earsiv === "boolean") v.earsiv = m.earsiv; // e-Arşiv kullanmayan mükellef yalnız Vergi Dairesi bölümünü kullanır
    v.aliciler = aliciTemiz(m.aliciler); v.hizmetler = hizmetTemiz(m.hizmetler); if (m.marka) v.marka = markaTemiz(m.marka); if (m.profil) v.profil = profilTemiz(m.profil);
    depo.kaydet(id);
    if (v.kullanici !== eskiK || v.gibSifre !== eskiS) { gibBirak(id); ivdBirak(id); ivdKilit.delete(id); ivdHata.delete(id); }
  }
}
/* Parçalı güncelleme (yarış koşulu önleyici): istemci yalnız DEĞİŞEN alanları ve liste farklarını (ekle / değiştir / sil) gönderir; bunlar
   sunucudaki GÜNCEL durumun üstüne uygulanır. Böylece iki kişi aynı anda çalışırken biri diğerinin değişikliğini ya da hiç dokunmadığı
   mükellefleri ezmez. Aynı alanı aynı anda değiştirirlerse yalnız o alanda sonra gelen kalır. */
/* Mükellef ekranında gizlenebilen bölümler: yalnız bu anahtarlar kabul edilir (boş = hepsi görünür) */
const GIZLI_IZIN = {
  ana: ["borc", "sgkborc", "tebligat", "kar", "devir", "kira", "tarihler"],
  vd: ["borc", "tebligat", "trafik", "gelen", "yazi", "dilekce", "levha", "bt", "yoklama", "sicil", "arac", "pos", "haciz", "zrapor", "kdv"],
  sgk: ["isveren", "eborc", "tesvik", "ebildirge", "tescil", "rapor", "bagkur"],
  belge: ["belgeler", "talepler", "banka"],
};
function gizliTemiz(g) {
  const c = {};
  if (!g || typeof g !== "object") return c;
  for (const k of Object.keys(GIZLI_IZIN)) {
    const l = Array.isArray(g[k]) ? g[k].filter((x, i, a) => GIZLI_IZIN[k].includes(x) && a.indexOf(x) === i) : [];
    if (l.length) c[k] = l;
  }
  return c;
}
const FARK_ALANLAR = ["ad", "vkn", "kullanici", "gibSifre", "sgk", "sgkEk", "kdvDevir", "sonBeyan", "defterBeyan", "earsiv", "gizli", "marka", "profil"];
function listeFark(liste, f) {
  const sil = new Set((Array.isArray(f.sil) ? f.sil : []).map(String)), out = (Array.isArray(liste) ? liste : []).filter((x) => !sil.has(String(x.id))), idx = new Map(out.map((x, i) => [String(x.id), i]));
  for (const x of [...(Array.isArray(f.degis) ? f.degis : []), ...(Array.isArray(f.ekle) ? f.ekle : [])]) {
    if (!x || x.id == null) continue; const k = String(x.id);
    if (idx.has(k)) out[idx.get(k)] = x; else { idx.set(k, out.length); out.push(x); }
  }
  return out;
}
function birlestirFark(o, liste) {
  for (const d of liste.slice(0, 200)) {
    const id = String(d && d.id); if (!d || !depo.yetkili(o, id)) continue;
    const m = temizMukellef(o, id), a = d.alan && typeof d.alan === "object" ? d.alan : {}, f = d.fark && typeof d.fark === "object" ? d.fark : {};
    for (const k of FARK_ALANLAR) if (Object.prototype.hasOwnProperty.call(a, k)) m[k] = a[k];
    if (f.aliciler && typeof f.aliciler === "object") m.aliciler = listeFark(m.aliciler, f.aliciler);
    if (f.hizmetler && typeof f.hizmetler === "object") m.hizmetler = listeFark(m.hizmetler, f.hizmetler);
    birlestir(o, { mukellefler: [m] });
  }
}
/* Güncel kira artış oranı: web sitesinin ana sayfasında her ay güncellenen kutudan okunur (6 saat önbellek); okunamazsa kart gösterilmez */
let kiraOnbellek = { zaman: 0, oran: null };
function kiraOkuHtml(html) {
  const ay = /class="kira-oran-ay">\s*([^<]+?)\s*</.exec(html), al = (ad) => { const m = new RegExp(ad + "\\s*</span>\\s*<span class=\"kira-oran-value\">\\s*([^<]+?)\\s*<", "i").exec(html); return m ? m[1] : ""; };
  const konut = al("Konut \\(Ev\\) Kirası"), isyeri = al("İşyeri Kirası");
  return ay && konut && isyeri ? { ay: ay[1], konut, isyeri } : null;
}
/* .xlsx okuyucu (bağımlılıksız): paylaşılan metinler + sayfa hücreleri → satırlar; sayfalar art arda eklenir */
function xlsxMetin(buf) {
  const dosyalar = gib.zipDosyalari(buf), oku1 = (ad) => (dosyalar.get(ad) ? dosyalar.get(ad).toString("utf8") : "");
  const coz = (t) => String(t).replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (m, d) => String.fromCodePoint(+d)).replace(/&amp;/g, "&");
  const ortak = [...oku1("xl/sharedStrings.xml").matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((m) => coz([...m[1].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((x) => x[1]).join("")));
  const sutun = (ref) => { let n = 0; for (const c of /^[A-Z]+/.exec(ref)[0]) n = n * 26 + c.charCodeAt(0) - 64; return n - 1; };
  const sayfalar = [...dosyalar.keys()].filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/.test(k)).sort((a, b) => parseInt(a.replace(/\D/g, "")) - parseInt(b.replace(/\D/g, "")));
  const cikti = [];
  for (const ad of sayfalar) {
    for (const r of oku1(ad).matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      const hucre = [];
      for (const c of r[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const ref = /\br="([A-Z]+\d+)"/.exec(c[1]); if (!ref) continue; const tur = (/\bt="([^"]*)"/.exec(c[1]) || [])[1] || "", ic = c[2] || "", v = (/<v>([\s\S]*?)<\/v>/.exec(ic) || [])[1];
        let d = ""; if (tur === "s") d = ortak[+v] || ""; else if (tur === "inlineStr") d = coz([...ic.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((x) => x[1]).join("")); else if (v !== undefined) { d = coz(v); if (/^-?\d+(\.\d+)?[eE][+-]?\d+$/.test(d)) d = String(Number(d).toFixed(0)); }
        hucre[sutun(ref[1])] = d.replace(/[\t\r\n]+/g, " ");
      }
      if (hucre.some((x) => x)) cikti.push(Array.from(hucre, (x) => x || "").join("\t"));
    }
  }
  if (!cikti.length) throw new Error("sayfada satır bulunamadı");
  return cikti.join("\n");
}
/* TCMB döviz alış kuru: fatura tarihinden bir önceki iş günü (hafta sonu / resmî tatilde son yayımlanan gün). Kaynak: tcmb.gov.tr/kurlar/YYYYAA/GGAAYYYY.xml */
const kurOnbellek = new Map();
async function tcmbKur(para, tarih) {
  if (!/^[A-Z]{3}$/.test(para) || para === "TRY") throw new Error("Bu para birimi için kur alınamaz.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(tarih || "")) tarih = gib.trBugunStr();
  const ak = para + "|" + tarih, o0 = kurOnbellek.get(ak); if (o0 && Date.now() - o0.zaman < 6 * 3600e3) return o0.sonuc;
  if (gib.MOCK) { const sonuc = { para, kur: { USD: 34.5, EUR: 37.25, GBP: 43.1 }[para] || 0, tarih: "2026-11-12", kaynak: "TCMB döviz alış (deneme)" }; kurOnbellek.set(ak, { zaman: Date.now(), sonuc }); return sonuc; }
  const g = new Date(tarih + "T12:00:00Z"); let hata = "";
  for (let i = 0; i < 10; i++) {
    g.setUTCDate(g.getUTCDate() - 1); const Y = g.getUTCFullYear(), A = String(g.getUTCMonth() + 1).padStart(2, "0"), G = String(g.getUTCDate()).padStart(2, "0");
    if ([0, 6].includes(g.getUTCDay())) continue;
    try {
      const r = await fetch("https://www.tcmb.gov.tr/kurlar/" + Y + A + "/" + G + A + Y + ".xml", { signal: AbortSignal.timeout(15000), headers: { "user-agent": "Mozilla/5.0" } });
      if (r.status === 404) continue; if (!r.ok) { hata = "TCMB HTTP " + r.status; continue; }
      const x = await r.text(), b = new RegExp('<Currency[^>]*CurrencyCode="' + para + '"[^>]*>([\\s\\S]*?)</Currency>', "i").exec(x), f = b && /<ForexBuying>\s*([\d.,]+)\s*<\/ForexBuying>/i.exec(b[1]), birim = Number((/<Unit>\s*(\d+)/i.exec((b && b[1]) || "") || [])[1]) || 1, kur = f ? Number(f[1].replace(",", ".")) / birim : 0; /* JPY gibi 100 birim üzerinden yayımlananlar */
      if (!b) throw Object.assign(new Error("TCMB bu para birimi için kur yayımlamıyor."), { kesin: true });
      if (kur > 0) { const sonuc = { para, kur, tarih: Y + "-" + A + "-" + G, kaynak: "TCMB döviz alış" }; kurOnbellek.set(ak, { zaman: Date.now(), sonuc }); return sonuc; }
    } catch (e) { if (e && e.kesin) throw e; hata = e && e.message || "TCMB'ye ulaşılamadı"; }
  }
  throw new Error("TCMB kuru alınamadı" + (hata ? " (" + hata + ")" : "") + "; kuru elle yazın.");
}
async function kiraOrani() {
  if (Date.now() - kiraOnbellek.zaman < 6 * 3600e3) return kiraOnbellek.oran;
  kiraOnbellek.zaman = Date.now() - 5 * 3600e3 + 60e3; // hata olursa bir saat sonra yeniden dene
  try {
    const r = await fetch(process.env.KIRA_KAYNAK || "https://smmmyilmaz.com/", { signal: AbortSignal.timeout(8000), headers: { "user-agent": "fatura-portali" } });
    if (r.ok) { const o = kiraOkuHtml(await r.text()); if (o) kiraOnbellek = { zaman: Date.now(), oran: o }; }
  } catch (e) { /* site okunamadı: eski değer kalır */ }
  return kiraOnbellek.oran;
}
/* Mükellef etkinlik günlüğü (ofis görür): son 300 işlem */
function gunluk(o, mid, eylem, belge) {
  try { const v = depo.mukellef(o, mid).veri; (v.gunluk = v.gunluk || []).push({ zaman: new Date().toISOString(), kim: o.kullanici, rol: o.rol, eylem, belge: belge || "" }); if (v.gunluk.length > 300) v.gunluk.shift(); depo.kaydet(mid); } catch (e) { /* günlük zorunlu değil */ }
}

/* ---------- http ---------- */
function oku(req, sinir) {
  return new Promise((ok, no) => {
    let b = ""; req.on("data", (c) => { b += c; if (b.length > (sinir || 1e6)) { no(new Error("büyük")); req.destroy(); } });
    req.on("end", () => { try { ok(b ? JSON.parse(b) : {}); } catch (e) { no(new Error("Geçersiz JSON")); } });
  });
}
const GUV = {
  "x-content-type-options": "nosniff", "x-frame-options": "DENY", "referrer-policy": "no-referrer", "cross-origin-opener-policy": "same-origin",
  "content-security-policy": "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://earsivportal.efatura.gov.tr " + (_kok(OFIS.poster) || "'self'") + "; media-src " + (_kok(OFIS.video) || "'self'") + "; manifest-src 'self'; worker-src 'self'; font-src 'self' data:; connect-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  "permissions-policy": "camera=(), microphone=(), geolocation=()"
};
const cevap = (res, kod, nesne, baslik) => { res.writeHead(kod, Object.assign({ "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }, GUV, baslik)); res.end(JSON.stringify(nesne)); };
const cerez = (req) => { const m = /(?:^|;\s*)oturum=([a-f0-9]+)/.exec(req.headers.cookie || ""); return m && m[1]; };
function oturumBul(req) {
  const c = cerez(req), o = c && oturumlar.get(c);
  if (!o) return null;
  if (o.bitis <= Date.now()) { oturumKapat(c); return null; }
  return o;
}
function oturumAc(req, o) {
  const c = crypto.randomBytes(24).toString("hex"); o.bitis = Date.now() + 8 * 3600e3; oturumlar.set(c, o);
  const https = GUVENLI || (PROXY && req.headers["x-forwarded-proto"] === "https");
  return { "set-cookie": `oturum=${c}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800${https ? "; Secure" : ""}` };
}
function oturumKapat(c) { oturumlar.delete(c); depo.temizle(oturumlar.values()); }
setInterval(() => { for (const [c, o] of oturumlar) if (o.bitis <= Date.now()) oturumlar.delete(c); depo.temizle(oturumlar.values()); }, 60e3).unref();
const hataBilgi = (e) => (e && e.message) || "Bilinmeyen hata";
const HATA403 = /yetkiniz yok/;

/* GİB aynı kullanıcı koduyla tek oturuma izin verir: kullanılmayınca kısa süre sonra oturum bırakılır (mükellef portala girmek isteyince "başka yerde açık" demesin).
 * Normalde 3 dk (GIB_BOSTA_DK ile değişir); SMS kodu beklenirken 8 dk; iş bitince (onay/iptal/silme) 45 sn. */
const GIB_BOSTA = (Number(process.env.GIB_BOSTA_DK) > 0 ? Number(process.env.GIB_BOSTA_DK) : 3) * 60e3;
function gibKisalt(id, ms) { clearTimeout(gibZaman.get(id)); gibZaman.set(id, setTimeout(() => gibBirak(id), ms).unref()); }
function istemci(m, ms) {
  if (!gibler.has(m.id)) gibler.set(m.id, gib.istemci(m.kullanici, m.gibSifre));
  gibKisalt(m.id, ms || GIB_BOSTA);
  return gibler.get(m.id);
}
/* Dijital Vergi Dairesi oturumları (e-Arşiv'den ayrı): her bağlanışta kullanıcı doğrulama kodunu yazar; boşta kısa süre sonra kapatılır.
 * Art arda 3 başarısız girişte kullanıcı kodunu kilitlememek için 10 dk beklenir. */
const ivdler = new Map(), ivdZaman = new Map(), ivdSon = new Map(), ivdKilit = new Map(), ivdHata = new Map();
async function ivdBirak(id) { clearTimeout(ivdZaman.get(id)); ivdZaman.delete(id); const x = ivdler.get(id); ivdler.delete(id); if (x) await x.cikis().catch(() => {}); }
function ivdZamanla(id) { clearTimeout(ivdZaman.get(id)); ivdZaman.set(id, setTimeout(() => ivdBirak(id), 5 * 60e3).unref()); }
function ivdKontrol(m, tur) {
  const kilit = ivdKilit.get(m.id); if (kilit && kilit > Date.now()) throw new Error("Dijital Vergi Dairesi girişi art arda başarısız oldu; kullanıcı kodunun kilitlenmemesi için " + Math.ceil((kilit - Date.now()) / 60e3) + " dakika sonra tekrar deneyin.");
  const an = m.id + ":" + tur, son = ivdSon.get(an) || 0; if (Date.now() - son < 3e3) throw new Error("Çok sık istek: birkaç saniye bekleyin.");
  ivdSon.set(an, Date.now());
}
async function vdSorgu(m, calistir) {
  const x = ivdler.get(m.id);
  if (!x || !x.girildi) { const e = new Error("Önce Dijital Vergi Dairesi'ne bağlanın (doğrulama kodu)."); e.girisGerek = true; throw e; }
  ivdZamanla(m.id);
  try { return await calistir(x); }
  catch (e) { if (e && e.oturum) { await ivdBirak(m.id); e.girisGerek = true; } throw e; }
}
/* SGK İşveren Sistemi oturumları: her bağlanışta kullanıcı güvenlik kodunu yazar; boşta 5 dk sonra kapanır. Yalnız art arda hızlı isteklere 3 sn sınır vardır (kilitleme yok). */
const vizSes = new Map(); /* mükellef:işyeri → Vizite web servisi istemcisi (token önbellekli) */
const vizite = require("./vizite");
const sgkler = new Map(), sgkZaman = new Map(), sgkSon = new Map();
/* bir mükellefin birden çok SGK işyeri dosyası olabilir: ix 0 = ana kayıt (v.sgk), 1..3 = v.sgkEk[ix-1] */
const sgkIx = (x) => { const n = Number(x); return n >= 1 && n <= 3 ? Math.floor(n) : 0; };
const sgkKayit = (m, ix) => (ix ? (m.sgkEk || [])[ix - 1] : m.sgk) || {};
const sgkAnahtar = (id, sis, ix) => id + ":" + sis + (ix ? ":" + ix : "");
async function sgkBirak(id) { for (const a of [...vizSes.keys()].filter((k) => k.startsWith(id + ":"))) vizSes.delete(a); for (const a of [...sgkler.keys()].filter((k) => k.startsWith(id + ":isveren") || k.startsWith(id + ":ebildirge") || k.startsWith(id + ":tescil"))) { clearTimeout(sgkZaman.get(a)); sgkZaman.delete(a); const x = sgkler.get(a); sgkler.delete(a); if (x) await x.cikis().catch(() => {}); } }
function sgkZamanla(a) { clearTimeout(sgkZaman.get(a)); sgkZaman.set(a, setTimeout(async () => { sgkZaman.delete(a); const x = sgkler.get(a); sgkler.delete(a); if (x) await x.cikis().catch(() => {}); }, 5 * 60e3).unref()); }
function sgkKontrol(id, tur) {
  const an = id + ":" + tur, son = sgkSon.get(an) || 0; if (Date.now() - son < 3e3) throw new Error("Çok sık istek: birkaç saniye bekleyin."); sgkSon.set(an, Date.now());
}
const yaziSayac = new Map(); // mükellef -> son 24 saatteki borç durum yazısı talepleri
const dilekceSayac = new Map(), dilekceSmsSayac = new Map(); // mükellef -> genel amaçlı dilekçe gönderimleri (24 sa) / SMS istekleri (10 dk)
const postaSayac = new Map(); // kullanıcı -> son gönderim zamanları (saatlik sınır)
const bekleyen = new Map(); // taslak kimliği -> geçmiş kaydı taslağı (onaylanınca kalıcı olur)
/* Taslak bilgisi mükellefin şifreli kasasına da yazılır: sunucu taslak ile onay arasında yeniden başlarsa onaylanan fatura Geçmiş'e, tahsilata ve otomatik e-postaya düşmeye devam eder */
const TASLAK_SAKLA = 40 * 864e5;
function taslakYaz(m, mid, uuid, kayit) {
  bekleyen.set(uuid, kayit); const t = {}, sinir = Date.now() - TASLAK_SAKLA;
  for (const [k, x] of Object.entries(m.taslaklar || {}).slice(-199)) if (x && new Date(x.zaman).getTime() > sinir) t[k] = x;
  t[uuid] = kayit; m.taslaklar = t; try { depo.kaydet(mid); } catch (e) { console.error("taslak bilgisi saklanamadı: " + e.message); }
}
const taslakOku = (m, uuid) => { const k = bekleyen.get(uuid) || (m.taslaklar && Object.prototype.hasOwnProperty.call(m.taslaklar, uuid) ? m.taslaklar[uuid] : null); return k && k.mukellefId === m.id ? k : null; };
function taslakBirak(m, uuid) { bekleyen.delete(uuid); if (m.taslaklar && Object.prototype.hasOwnProperty.call(m.taslaklar, uuid)) { delete m.taslaklar[uuid]; return true; } return false; }
const TIPLER = ["SATIS", "TEVKIFAT", "IADE", "ISTISNA", "OZELMATRAH"];
/* Özel matrah nedenleri (GİB e-Arşiv portalı): KDV, mal bedeli üzerinden değil girilen özel matrah tutarı üzerinden hesaplanır */
const OZEL_AD = { 801: "Milli Piyango, Spor Toto vb. oyunlar", 802: "At yarışları ve müşterek bahis/talih oyunları", 803: "Profesyonel sanatçı gösterileri, konser, spor müsabakaları", 804: "Gümrük depoları ve müzayede mahallerinde satış", 805: "Altın mamul / ziynet eşyası ve sikke altın teslimi", 806: "Tütün mamulleri", 807: "Muzır neşriyat (gazete, dergi, periyodik yayın)", 808: "Gümüş mamul / ziynet eşyası ve sikke gümüş teslimi", 809: "Belediye şehiriçi yolcu taşıma bileti/kart bayi satışı", 810: "Ön ödemeli elektronik haberleşme hizmetleri", 811: "TŞOF plakası ve sürücü kursu evrakı teslimi", 812: "KDV uygulanmadan alınan ikinci el motorlu kara taşıtı / taşınmaz teslimi" };
const ISTISNA_AD = { 301: "Mal ihracatı", 302: "Hizmet ihracatı", 303: "Dış ticaret/ihracat kapsamı teslimler", 304: "Yolcu beraberi eşya", 308: "Transit ve gümrük antrepo taşımacılığı", 311: "Uluslararası taşımacılık", 201: "Diplomatik istisna", 350: "Diğer" };
const PARALAR = ["TRY", "USD", "EUR", "GBP"];
/* İstemciden gelen fatura modelini temizler/doğrular. tam=false ise (yalnız hesap önizlemesi) alıcı/tarih zorunlu değildir. */
function modelTemiz(g, tam, banka) {
  const T = gib.temizMetin;
  const yerel = gib.trBugunStr(); // Türkiye tarihi (sunucu UTC olabilir)
  const tip = String(g.tip || "SATIS");
  if (!TIPLER.includes(tip)) throw new Error("Bu fatura tipi henüz desteklenmiyor (Satış, Tevkifat, İade, İstisna, Özel matrah).");
  const para = String(g.para || "TRY");
  if (!PARALAR.includes(para)) throw new Error("Para birimi desteklenmiyor.");
  const kur = Number(g.kur);
  if (para !== "TRY" && !(kur > 0)) throw new Error("Döviz kuru (TL karşılığı) girin.");
  const alici = { unvan: T(g.aliciUnvan, 150), vkn: String(g.aliciVkn || ""), adres: T(g.aliciAdres, 250), vd: T(g.vergiDairesi, 100), ulke: T(g.aliciUlke, 60), eposta: posta.EPOSTA.test(String(g.aliciEposta || "").trim()) ? String(g.aliciEposta).trim().slice(0, 120) : "" };
  let tarih = String(g.tarih || "");
  if (tam) {
    if (!alici.unvan || !/^\d{10,11}$/.test(alici.vkn)) throw new Error("Alıcı unvanı ve 10/11 haneli VKN/TCKN gerekli.");
    if (alici.vkn === "2222222222" && !alici.ulke) throw new Error("Yurtdışı alıcıda ülke zorunludur (e-Arşiv ülke alanı boş bırakılamaz); ülkeyi yazın.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(tarih)) tarih = yerel;
    if (tarih > yerel) throw new Error("Fatura tarihi bugünden ileri olamaz.");
    const gecH = gecTarihHata(tarih); if (gecH) throw new Error(gecH);
  }
  let iade = null;
  if (tip === "IADE") {
    const no = T(g.iadeNo, 30), it = String(g.iadeTarih || "");
    if (tam) {
      if (!no) throw new Error("İade edilen faturanın numarasını yazın (örn. GIB2026000000023).");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(it)) throw new Error("İade edilen faturanın düzenlenme tarihini seçin.");
      if (it > tarih) throw new Error("İade edilen faturanın tarihi, iade faturasının tarihinden sonra olamaz.");
    }
    iade = { no, tarih: it };
  }
  if (!Array.isArray(g.kalemler) || !g.kalemler.length || g.kalemler.length > 30) throw new Error("1–30 mal/hizmet satırı gerekli.");
  const kalemler = g.kalemler.map((k, i) => {
    const q = { ad: T(k.ad, 150), aciklama: T(k.aciklama, 150), miktar: Number(k.miktar), birim: /^[A-Z0-9]{2,4}$/.test(String(k.birim)) ? String(k.birim) : "C62",
      fiyat: Number(k.fiyat), kdv: Number(k.kdv), tev: tip === "TEVKIFAT" ? Math.min(9, Math.max(0, parseInt(k.tev, 10) || 0)) : 0, kod: T(k.kod, 10), istisna: tip === "ISTISNA" ? String(k.istisna || "") : "",
      ozelNeden: tip === "OZELMATRAH" ? String(k.ozelNeden || "") : "", ozelTutar: tip === "OZELMATRAH" ? Number(k.ozelTutar) || 0 : 0,
      konaklama: tip === "SATIS" ? Math.min(20, Math.max(0, Number(k.konaklama) || 0)) : 0 };
    if (tip === "OZELMATRAH" && tam) {
      if (!OZEL_AD[q.ozelNeden]) throw new Error((i + 1) + ". satırda özel matrah nedenini seçin.");
      if (!(q.ozelTutar > 0)) throw new Error((i + 1) + ". satırda özel matrah tutarını (KDV’nin hesaplanacağı tutar) yazın.");
      if (q.ozelTutar > q.miktar * q.fiyat + 0.005) throw new Error((i + 1) + ". satırda özel matrah tutarı, mal bedelinden (miktar × birim fiyat) büyük olamaz.");
    }
    if (tip === "ISTISNA") { q.kdv = 0; if (tam && !ISTISNA_AD[q.istisna]) throw new Error((i + 1) + ". satırda KDV istisna sebebini seçin."); }
    if (tam && !q.ad) throw new Error((i + 1) + ". satırda mal/hizmet adı boş.");
    if (tip === "TEVKIFAT" && tam && (!(q.tev > 0) || !q.kod)) throw new Error((i + 1) + ". satırda tevkifat oranı ve kodu gerekli (tevkifatsız kesmek için fatura tipini “Satış” yapın).");
    return q;
  });
  const m = { alici, tip, para, kur: para === "TRY" ? 0 : kur, kdvDahil: tip === "OZELMATRAH" ? false : !!g.kdvDahil, tarih, iade, kalemler, notEk: T(g.notEk, 300), notIrsaliye: g.notIrsaliye !== false };
  m._h = gib.hesaplaFatura(m);
  if (tam && !(m._h.toplam.odenecek > 0)) throw new Error("Ödenecek tutar sıfırdan büyük olmalı.");
  if (tam && alici.vkn === KIMLIKSIZ_VKN && (m._h.toplam.toplam / 100) * (para === "TRY" ? 1 : kur) > KIMLIKSIZ_LIMIT) throw new Error("Alıcı kimlik numarası vermediğinde (11111111111) fatura tutarı " + KIMLIKSIZ_LIMIT.toLocaleString("tr-TR") + " TL ve altında olmalı; bu tutarın üzerinde alıcının T.C. kimlik / vergi numarası gerekir.");
  m.banka = String(banka || "").slice(0, 250); m.not = gib.notUret(m, m._h.toplam);
  if (tip === "OZELMATRAH") { const sb = [...new Set(kalemler.map((k) => k.ozelNeden).filter(Boolean))].map((c) => c + " - " + (OZEL_AD[c] || "")); if (sb.length) m.not = ("Özel matrah: " + sb.join("; ") + "\n" + m.not).trim(); }
  if (tip === "ISTISNA") { const sb = [...new Set(kalemler.map((k) => k.istisna).filter(Boolean))].map((c) => c + " - " + (ISTISNA_AD[c] || "")); if (sb.length) m.not = ("KDV istisnası: " + sb.join("; ") + "\n" + m.not).trim(); }
  return m;
}

/* Giriş denemesi kısıtı: IP + kullanıcı adı başına (5. hatadan sonra artan bekleme) */
const kisitBekle = (ip, ad) => Math.max(kilitli(ip), ad ? kilitli("u:" + ad) : 0);
const kisitHata = (ip, ad) => { hataSay(ip); if (ad) hataSay("u:" + ad); };
const kisitTemizle = (ip, ad) => { denemeler.delete(ip); if (ad) denemeler.delete("u:" + ad); };
const SIFRE_HATA = "Kullanıcı adı ya da şifre yanlış.";
function sifreKontrol(sifre, min) { if (!sifre || String(sifre).length < min) throw new Error("Şifre en az " + min + " karakter olmalı."); }
const ofisGerek = (o) => { if (!o || o.rol !== "ofis") throw new Error("Bu işlem için yetkiniz yok (yalnız ofis hesabı)."); };
const personelOlur = (o) => { if (!o || mGibi(o)) throw new Error("Bu işlem için yetkiniz yok (ofis ya da çalışan hesabı)."); }; /* ofis + atanmış mükellefleri için çalışan */
async function oturumBaslat(req, res, o, ip, ad) {
  kisitTemizle(ip, ad);
  if (o.rol === "mukellef") { const e = depo.mukellef(o, o.mid); e.veri.sonGiris = new Date().toISOString(); depo.kaydet(o.mid); }
  const basliklar = oturumAc(req, o);
  try { const ek = guv.girisBasarili(req, o, ip); if (ek.length) basliklar["set-cookie"] = [basliklar["set-cookie"]].concat(ek); } catch (e) { console.log("Giriş kaydı yazılamadı: " + e.message); }
  return cevap(res, 200, { ok: true }, basliklar);
}

async function api(req, res, yol) {
  if (yansi && !yansi.hazir) { /* açılışta GitHub'dan geri yükleme bitmeden hiçbir istek işlenmez (boş başlayıp veriyi ezmemek için) */
    await Promise.race([yansi.hazirSoz, new Promise((r) => setTimeout(r, 25000))]);
    if (!yansi.hazir) return cevap(res, 503, { hata: "Kayıtlı veriler yükleniyor" + (yansi.hata ? " (GitHub deposuna ulaşılamadı: " + yansi.hata + ")" : "") + ". Birkaç saniye sonra yeniden deneyin." });
  }
  if (req.method !== "GET" && !/application\/json/.test(req.headers["content-type"] || "")) return cevap(res, 415, { hata: "JSON bekleniyor." });
  const o = oturumBul(req);
  if (yol === "/api/hesap-talep" && req.method === "POST") {
    const ip = istemciIp(req), g = await oku(req, 4096), T = gib.temizMetin;
    if (g.web) return cevap(res, 200, { tamam: true }); /* bot tuzağı: gizli alan doluysa sessizce yoksay */
    const simdi = Date.now(), z = (htSay.get(ip) || []).filter((t) => simdi - t < 36e5);
    if (z.length >= 3) return cevap(res, 429, { hata: "Çok fazla talep gönderdiniz; lütfen daha sonra deneyin ya da ofisi arayın." });
    htTemizle(); if (hesapTalepleri.length >= 100) return cevap(res, 429, { hata: "Talep kutusu şu an dolu; lütfen ofisi arayın." });
    const ad = T(g.ad, 100), tel = String(g.tel || "").replace(/\D/g, ""), vkn = String(g.vkn || "").replace(/\D/g, "");
    if (ad.length < 3) return cevap(res, 400, { hata: "Adınızı ya da firma unvanınızı yazın." });
    if (!/^0?5\d{9}$/.test(tel)) return cevap(res, 400, { hata: "Cep telefonunuzu 05XX XXX XX XX biçiminde yazın." });
    if (vkn && !/^\d{10,11}$/.test(vkn)) return cevap(res, 400, { hata: "VKN/TCKN 10 ya da 11 haneli olmalı (boş bırakabilirsiniz)." });
    z.push(simdi); htSay.set(ip, z);
    const t = { id: crypto.randomBytes(5).toString("hex"), zaman: new Date().toISOString(), ad, tel: tel.length === 10 ? "0" + tel : tel, vkn, not: T(g.not, 200) };
    hesapTalepleri.push(t); htKaydet();
    if (OFIS_EPOSTA && posta.hazir()) posta.gonder({ gonderenAd: "Mükellef Portalı", to: [OFIS_EPOSTA], cc: [], konu: "Portal giriş bilgisi talebi: " + ad, metin: "Giriş ekranından kullanıcı adı ve şifre talebi geldi.\n\nAd / unvan: " + ad + "\nTelefon: " + t.tel + (vkn ? "\nVKN/TCKN: " + vkn : "") + (t.not ? "\nNot: " + t.not : "") + "\n\nPortalda Ayarlar → Hesap talepleri bölümünden de görebilirsiniz." }, DIR).catch((e) => console.log("Hesap talebi bildirimi gönderilemedi: " + e.message));
    return cevap(res, 200, { tamam: true });
  }
  if (yol === "/api/durum") return cevap(res, 200, { kurulu: depo.kurulu, eski: depo.eskiVar, giris: !!o, rol: rolAd(o), kullanici: o && o.kullanici, sahte: gib.MOCK, surum: SURUM, ofis: OFIS, sifreMin, mSifreMin, sifreOner: !!o && mGibi(o) && depo.sifreOner(o) });
  if (yol === "/api/kabul" && req.method === "POST") {
    if (!mGibi(o)) return cevap(res, 403, { hata: "Bu işlem yalnız mükellef hesabı içindir." });
    if (o.musteri) { depo.personelKabul(o, KABUL_SURUM); gunluk(o, depo.mukellefIdleri(o)[0] || "", "Aydınlatma ve onay metni kabul edildi (müşteri hesabı)"); return cevap(res, 200, { ok: true }); }
    const e = depo.mukellef(o, o.mid); e.veri.kabul = { zaman: new Date().toISOString(), surum: KABUL_SURUM }; depo.kaydet(o.mid);
    gunluk(o, o.mid, "Aydınlatma ve onay metni kabul edildi");
    return cevap(res, 200, { ok: true });
  }
  if (yol === "/api/yansi") { ofisGerek(o); return cevap(res, 200, yansi ? yansi.durum : { acik: false }); }
  if (yol === "/api/yedek-saglik") { ofisGerek(o); return cevap(res, 200, guv.yedekDegerlendir()); } /* Ana ekran uyarısı */
  if (yol === "/api/guvenlik") { ofisGerek(o); return cevap(res, 200, { kayitlar: guv.kayitListe(40), epostaAcik: guv.epostaAcik(), epostaAdres: OFIS.eposta ? OFIS.eposta.replace(/^(.).*(@.*)$/, "$1***$2") : "" }); }
  if (yol === "/api/kurulum" && req.method === "POST") {
    if (depo.kurulu || depo.eskiVar) return cevap(res, 409, { hata: "Zaten kurulu." });
    const { kullanici, sifre } = await oku(req), ad = adTemiz(kullanici);
    if (!adGecerli(ad)) return cevap(res, 400, { hata: "Kullanıcı adı 3-32 karakter olmalı (harf, rakam, nokta, tire, alt çizgi)." });
    try { sifreKontrol(sifre, sifreMin); } catch (e) { return cevap(res, 400, { hata: e.message }); }
    return oturumBaslat(req, res, await depo.ofisOlustur(ad, String(sifre)), istemciIp(req), ad);
  }
  if (yol === "/api/geriyukle" && req.method === "POST") {
    if (depo.kurulu) return cevap(res, 409, { hata: "Sunucuda kayıt zaten var." });
    const ip = istemciIp(req), g = await oku(req, 40e6), ad = adTemiz(g.kullanici), bek = kisitBekle(ip, ad);
    if (bek) return cevap(res, 429, { hata: "Çok fazla yanlış deneme; " + bek + " saniye sonra tekrar deneyin." });
    try {
      let ofis;
      if (g.paket) ofis = await depo.paketYukle(g.paket, ad, String(g.sifre || ""));
      else if (g.kasa) { // eski (v1) cihaz yedeği: yazılır, sonra çok kullanıcılı yapıya taşınır
        if (!kasaBicimi(g.kasa)) throw new Error("Yedek biçimi geçersiz.");
        const yazildi = !depo.eskiVar; if (yazildi) depo.yazDosya(depo.eski, g.kasa);
        try { ofis = await depo.eskiyiTasi(ad, String(g.sifre || "")); } catch (e) { if (yazildi) try { fs.unlinkSync(depo.eski); } catch (x) { /* yok */ } throw e; }
      } else throw new Error("Yedek biçimi geçersiz.");
      return oturumBaslat(req, res, ofis, ip, ad);
    } catch (e) { if (/biçimi|3-32/.test(e.message)) return cevap(res, 400, { hata: e.message }); kisitHata(ip, ad); return cevap(res, 401, { hata: "Şifre yanlış ya da yedek bozuk." }); }
  }
  if (yol === "/api/giris" && req.method === "POST") {
    const ip = istemciIp(req), { kullanici, sifre } = await oku(req), ad = adTemiz(kullanici), bek = kisitBekle(ip, ad);
    if (bek) return cevap(res, 429, { hata: "Çok fazla yanlış deneme; " + bek + " saniye sonra tekrar deneyin." });
    try {
      const yeni = depo.eskiVar ? await depo.eskiyiTasi(ad, String(sifre || "")) : await depo.giris(ad, String(sifre || ""));
      return oturumBaslat(req, res, yeni, ip, ad);
    } catch (e) { if (/3-32/.test(e.message)) return cevap(res, 400, { hata: e.message }); kisitHata(ip, ad); try { guv.girisBasarisiz(req, ip, ad); } catch (x) { /* kayıt hatası girişi etkilemez */ } return cevap(res, 401, { hata: SIFRE_HATA }); }
  }
  if (!o) return cevap(res, 401, { hata: "Giriş gerekli." });
  if (yol === "/api/cikis") {
    /* çıkışta GİB oturumları da kapatılır; ofis, o sırada kendi hesabıyla girmiş mükellefin (örn. SMS bekleyen) oturumuna dokunmaz */
    const kendi = cerez(req);
    const ids = depo.mukellefIdleri(o).filter((id) => o.rol === "mukellef" || ![...oturumlar].some(([c, x]) => c !== kendi && x.rol === "mukellef" && x.mid === id));
    oturumKapat(kendi);
    await Promise.race([Promise.all(ids.map((id) => Promise.all([gibBirak(id), ivdBirak(id), sgkBirak(id)]))), new Promise((ok) => setTimeout(ok, 5000))]);
    return cevap(res, 200, { ok: true });
  }
  if (yol === "/api/kasa" && req.method === "GET") { ofisGerek(o); return cevap(res, 200, { paket: depo.paket(o), zaman: new Date().toISOString() }); }
  if (yol === "/api/yedek" && req.method === "GET") {
    ofisGerek(o);
    res.writeHead(200, Object.assign({ "content-type": "application/json", "content-disposition": "attachment; filename=fatura-yedek-" + new Date().toISOString().slice(0, 10) + ".json", "cache-control": "no-store" }, GUV));
    guv.elleYedekYapildi();
    return res.end(JSON.stringify(depo.paket(o)));
  }
  if (yol === "/api/yedek/mail" && req.method === "POST") {
    ofisGerek(o);
    if (!posta.hazir()) return cevap(res, 400, { hata: "E-posta gönderimi bu sunucuda henüz kurulmadı." });
    const b = await oku(req), to = String(b.to || "").trim();
    if (!posta.EPOSTA.test(to) || to.length > 120) return cevap(res, 400, { hata: "Geçerli bir e-posta adresi yazın." });
    const sinir = (postaSayac.get(o.kullanici) || []).filter((t) => Date.now() - t < 3600e3); if (sinir.length >= 40) return cevap(res, 429, { hata: "Saatlik e-posta sınırına ulaşıldı (40). Biraz sonra tekrar deneyin." });
    const veri = Buffer.from(JSON.stringify(depo.paket(o))), gun = new Date().toISOString().slice(0, 10);
    if (veri.length > 12e6) return cevap(res, 413, { hata: "Yedek e-posta için çok büyük (" + Math.round(veri.length / 1e6) + " MB); “Tam yedeği indir” ile alın." });
    await posta.gonder({ gonderenAd: "Fatura portalı yedeği", to: [to], cc: [], yanit: "", konu: "Fatura portalı yedeği — " + gun, metin: "Fatura portalının şifreli yedeği ektedir (" + gun + ").\n\nDosya ofis şifrenizle açılır; içinde düz metin parola ya da GİB şifresi yoktur. Yeni bir sunucuya taşımak için kurulum ekranındaki “yedekten geri yükle” seçeneğiyle kullanılır.\nBu dosyayı güvenli bir yerde saklayın.", ek: { ad: "fatura-yedek-" + gun + ".json", tur: "application/json", veri } }, DIR);
    sinir.push(Date.now()); postaSayac.set(o.kullanici, sinir); guv.elleYedekYapildi();
    return cevap(res, 200, { tamam: true, to, boyut: veri.length });
  }
  if (yol === "/api/mail/durum" && req.method === "GET") return cevap(res, 200, { hazir: posta.hazir(), saglayici: posta.durum().saglayici, gonderen: o.rol === "ofis" ? posta.durum().gonderen : undefined });
  if (yol === "/api/veri" && req.method === "GET") return cevap(res, 200, temiz(o));
  if (yol === "/api/veri" && req.method === "PUT") { const g = await oku(req, 8e6); if (Array.isArray(g.degisiklikler)) { birlestirFark(o, g.degisiklikler); return cevap(res, 200, temiz(o)); } if (!Array.isArray(g.mukellefler)) return cevap(res, 400, { hata: "Geçersiz veri." }); birlestir(o, g); return cevap(res, 200, temiz(o)); }
  if (yol === "/api/sgk/form" && req.method === "GET") {
    const q = new URL(req.url, "http://x").searchParams, mid = o.rol === "mukellef" ? o.mid : q.get("mid") || "", an = sgkAnahtar(mid, "isveren", sgkIx(q.get("ix")));
    const duz = (kod, metin) => { res.writeHead(kod, Object.assign({ "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" }, GUV)); res.end(metin); };
    if (!depo.yetkili(o, mid)) return duz(403, "Bu mükellef için yetkiniz yok.");
    const x = sgkler.get(an); if (!x || !x.girdi) return duz(409, "SGK İşveren Sistemi bağlantısı kapalı; güvenlik koduyla yeniden bağlanın.");
    try {
      sgkKontrol(an, q.get("p") ? "fp" : "f"); sgkZamanla(an);
      const d = await x.formGonder(Number(q.get("i")));
      gunluk(o, mid, "SGK belgesi açıldı", d.ad);
      res.writeHead(200, Object.assign({}, GUV, { "content-type": d.tur, "content-disposition": "inline; filename*=UTF-8''" + encodeURIComponent(d.ad), "cache-control": "no-store", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:" }));
      return res.end(d.veri);
    } catch (e) { if (e && e.oturum) { clearTimeout(sgkZaman.get(an)); sgkler.delete(an); } return duz(500, "Belge alınamadı: " + e.message); }
  }
  if (yol === "/api/sgk/tescil-belge" && req.method === "GET") {
    const q = new URL(req.url, "http://x").searchParams, mid = o.rol === "mukellef" ? o.mid : q.get("mid") || "", an = sgkAnahtar(mid, "tescil", sgkIx(q.get("ix")));
    const duz = (kod, metin) => { res.writeHead(kod, Object.assign({ "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" }, GUV)); res.end(metin); };
    if (!depo.yetkili(o, mid)) return duz(403, "Bu mükellef için yetkiniz yok.");
    const x = sgkler.get(an); if (!x || !x.girdi) return duz(409, "SGK bağlantısı kapalı; güvenlik koduyla yeniden bağlanın.");
    try {
      sgkKontrol(an, q.get("p") ? "bp" : "b"); sgkZamanla(an); /* görüntüle ve paylaş ayrı sayaç: ikisine art arda dokunulabilir */
      const d = await x.tescilBelge(Number(q.get("t")), Number(q.get("i")));
      gunluk(o, mid, "SGK işe giriş/çıkış bildirgesi açıldı", d.ad);
      const html = /^text\/html/.test(d.tur);
      res.writeHead(200, Object.assign({}, GUV, { "content-type": d.tur, "content-disposition": "inline; filename*=UTF-8''" + encodeURIComponent(d.ad), "cache-control": "no-store" }, html ? { "content-security-policy": "default-src 'none'; style-src 'unsafe-inline' https://uyg.sgk.gov.tr; img-src https://uyg.sgk.gov.tr data:; font-src https://uyg.sgk.gov.tr" } : { "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:" }));
      return res.end(d.veri);
    } catch (e) { if (e && e.oturum) { clearTimeout(sgkZaman.get(an)); sgkler.delete(an); } return duz(500, "Bildirge alınamadı: " + e.message); }
  }
  if (yol === "/api/sgk/belge" && req.method === "GET") {
    const q = new URL(req.url, "http://x").searchParams, mid = o.rol === "mukellef" ? o.mid : q.get("mid") || "";
    const duz = (kod, metin) => { res.writeHead(kod, Object.assign({ "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" }, GUV)); res.end(metin); };
    if (!depo.yetkili(o, mid)) return duz(403, "Bu mükellef için yetkiniz yok.");
    const an = sgkAnahtar(mid, "ebildirge", sgkIx(q.get("ix"))), x = sgkler.get(an); if (!x || !x.girdi) return duz(409, "Önce SGK e-Bildirge'ye bağlanın (SGK sekmesi).");
    try {
      sgkKontrol(an, q.get("p") ? "bp" : "b"); sgkZamanla(an); /* görüntüle ve paylaş ayrı sayaç */
      const d = await x.bildirgeBelge(Number(q.get("n")), Number(q.get("k")), Number(q.get("j")));
      gunluk(o, mid, "SGK belgesi açıldı", d.ad);
      res.writeHead(200, Object.assign({}, GUV, { "content-type": d.tur, "content-disposition": (d.satir ? "inline" : "attachment") + "; filename*=UTF-8''" + encodeURIComponent(d.ad), "cache-control": "no-store", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:" }));
      return res.end(d.veri);
    } catch (e) { if (e && e.oturum) { clearTimeout(sgkZaman.get(an)); sgkler.delete(an); } return duz(500, "Belge alınamadı: " + e.message); }
  }
  if ((yol === "/api/vd/belge" || yol === "/api/vd/yazi" || yol === "/api/vd/levha" || yol === "/api/vd/tahakkuk" || yol === "/api/vd/yoklama" || yol === "/api/vd/dilekce-belge" || yol === "/api/vd/beyanname-belge") && req.method === "GET") {
    const q = new URL(req.url, "http://x").searchParams, mid = o.rol === "mukellef" ? o.mid : q.get("mid") || "";
    const duz = (kod, metin) => { res.writeHead(kod, Object.assign({ "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" }, GUV)); res.end(metin); };
    if (!depo.yetkili(o, mid)) return duz(403, "Bu mükellef için yetkiniz yok.");
    const x = ivdler.get(mid); if (!x || !x.girildi) return duz(409, "Önce Dijital Vergi Dairesi'ne bağlanın (Vergi D. sekmesi).");
    try {
      ivdKontrol({ id: mid }, q.get("p") ? "bp" + yol + (q.get("n") || "") + (q.get("dil") || "") : "b"); ivdZamanla(mid); /* açma ve paylaşma ayrı sayaç; toplu paylaşmada her belge ayrı sayılır */
      const n = Number(q.get("n")), yazi = yol === "/api/vd/yazi", levha = yol === "/api/vd/levha", thk = yol === "/api/vd/tahakkuk", yok = yol === "/api/vd/yoklama", dlk = yol === "/api/vd/dilekce-belge", byn = yol === "/api/vd/beyanname-belge";
      const d = levha ? await x.levhaIndir(n, q.get("dil"), (depo.mukellef(o, mid).veri.vkn || "").replace(/\D/g, "")) : yazi ? await x.yaziIndir(n) : thk ? await x.tahakkukIndir(n) : yok ? await x.yoklamaIndir(n) : dlk ? await x.dilekceBelgeIndir(n) : byn ? await x.beyannameIndir(n) : await x.belgeIndir(n);
      gunluk(o, mid, levha ? "e-Vergi levhası açıldı" : byn ? "Beyanname açıldı" : dlk ? "Dilekçe evrakı açıldı" : yazi ? "Borç durum yazısı açıldı" : thk ? "Tahakkuk fişi açıldı" : yok ? "Yoklama fişi açıldı" : "Tebligat belgesi açıldı", d.ad);
      res.writeHead(200, Object.assign({}, GUV, { "content-type": d.tur, "content-disposition": (d.satir ? "inline" : "attachment") + "; filename*=UTF-8''" + encodeURIComponent(d.ad), "cache-control": "no-store", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:" }));
      return res.end(d.veri);
    } catch (e) { if (e && e.oturum) await ivdBirak(mid); return duz(500, "Belge alınamadı: " + e.message); }
  }
  if (yol.startsWith("/api/marka") && req.method === "GET") {
    const mid = o.rol === "mukellef" ? o.mid : decodeURIComponent((req.url.split("mid=")[1] || "").split("&")[0]);
    if (!depo.yetkili(o, mid)) return cevap(res, 403, { hata: "Bu mükellef için yetkiniz yok." });
    const mr = depo.mukellef(o, mid).veri.marka || {}; return cevap(res, 200, { logo: mr.logo || "", imza: mr.imza || "" });
  }
  if (yol === "/api/sifre" && req.method === "POST") {
    const { eski, yeni } = await oku(req); sifreKontrol(yeni, mGibi(o) ? mSifreMin : sifreMin);
    const ip = istemciIp(req), kb = "s:" + o.kullanici; if (kilitli(kb)) return cevap(res, 429, { hata: "Çok fazla yanlış deneme; biraz bekleyin." });
    try { await depo.sifreDegistir(o, String(eski || ""), String(yeni)); denemeler.delete(kb); } catch (e) { hataSay(kb); return cevap(res, 401, { hata: "Mevcut şifre yanlış." }); }
    return cevap(res, 200, { ok: true });
  }
  /* ---- ofis: mükellef ve hesap yönetimi ---- */
  if (yol === "/api/personel" && req.method === "GET") { ofisGerek(o); return cevap(res, 200, { personel: depo.personelListe(o) }); }
  if (yol.startsWith("/api/personel/") && req.method === "POST") {
    ofisGerek(o); const g = await oku(req), ne = yol.slice(14);
    if (ne === "ekle") {
      try { sifreKontrol(g.sifre, sifreMin); } catch (e) { return cevap(res, 400, { hata: e.message }); }
      const id = await depo.personelEkle(o, { ad: g.ad, kullanici: g.kullanici, sifre: String(g.sifre), musteri: g.musteri === true });
      if (Array.isArray(g.mukellefler) && g.mukellefler.length) depo.personelAta(o, id, g.mukellefler);
      gunluk(o, depo.mukellefIdleri(o)[0] || "", "Çalışan hesabı açıldı", ""); return cevap(res, 200, { id, personel: depo.personelListe(o) });
    }
    const pid = String(g.pid || "");
    if (ne === "tur") { depo.personelTur(o, pid, g.musteri === true); for (const [c, x] of oturumlar) if (x.rol === "personel" && x.pid === pid) oturumKapat(c); return cevap(res, 200, { personel: depo.personelListe(o) }); }
    if (ne === "atama") { depo.personelAta(o, pid, Array.isArray(g.mukellefler) ? g.mukellefler : []); return cevap(res, 200, { personel: depo.personelListe(o) }); }
    if (ne === "sifre") { try { sifreKontrol(g.sifre, sifreMin); } catch (e) { return cevap(res, 400, { hata: e.message }); } await depo.personelSifre(o, pid, String(g.sifre)); for (const [c, x] of oturumlar) if (x.rol === "personel" && x.pid === pid) oturumKapat(c); return cevap(res, 200, { tamam: true }); }
    if (ne === "sil") { depo.personelSil(o, pid); for (const [c, x] of oturumlar) if (x.rol === "personel" && x.pid === pid) oturumKapat(c); return cevap(res, 200, { personel: depo.personelListe(o) }); }
    return cevap(res, 404, { hata: "Bulunamadı." });
  }
  if (yol === "/api/mukellef/ekle" && req.method === "POST") {
    ofisGerek(o); const g = await oku(req);
    if (!String(g.ad || "").trim()) return cevap(res, 400, { hata: "Mükellef unvanını yazın." });
    const hk = String(g.hesapKullanici || "").trim();
    if (hk) { const ad = adTemiz(hk); if (!adGecerli(ad)) return cevap(res, 400, { hata: "Giriş kullanıcı adı 3-32 karakter olmalı (harf, rakam, nokta, tire, alt çizgi)." }); if (!depo.adMusait(ad)) return cevap(res, 400, { hata: "Bu kullanıcı adı kullanılıyor." }); sifreKontrol(g.hesapSifre, mSifreMin); }
    const id = await depo.mukellefEkle(o, g);
    if (hk) await depo.hesapAyarla(o, id, hk, String(g.hesapSifre));
    const ph = g.paket && g.paket !== "genel" ? paketHizmet(String(g.paket)) : null; if (ph) { depo.mukellef(o, id).veri.hizmetler = ph; depo.kaydet(id); }
    gunluk(o, id, "Mükellef eklendi");
    return cevap(res, 200, { id, veri: temiz(o) });
  }
  if (yol === "/api/mukellef/xlsx-oku" && req.method === "POST") {
    /* .xlsx → sekmeli metin (her sayfa art arda). Yalnız okuma; dosya saklanmaz. */
    ofisGerek(o); const g = await oku(req, 5e6), mt = /^data:[^;,]*;base64,([A-Za-z0-9+/=]+)$/.exec(String(g.veri || ""));
    if (!mt) return cevap(res, 400, { hata: "Dosya okunamadı." });
    try { return cevap(res, 200, { metin: xlsxMetin(Buffer.from(mt[1], "base64")) }); } catch (e) { return cevap(res, 400, { hata: "Excel dosyası okunamadı: " + e.message }); }
  }
  if (yol === "/api/mukellef/firma-listesi" && req.method === "POST") {
    /* SGK ve GİB şifre listelerinden toplu aktarım: firma adına göre birleştirilir; VKN gerekmez (sonradan GİB'den dolar).
       Varsa aynı adlı mükellef güncellenir (yalnız dolu gelen bilgiler), yoksa eklenir. İstenirse hepsi bir çalışana atanır. Şifreler günlüğe yazılmaz. */
    ofisGerek(o); const g = await oku(req, 3e6), liste = Array.isArray(g.firmalar) ? g.firmalar.slice(0, 200) : [];
    if (!liste.length) return cevap(res, 400, { hata: "Aktarılacak firma yok." });
    const pid = String(g.personel || ""); if (pid) { try { depo.personelBul(pid); } catch (e) { return cevap(res, 400, { hata: "Seçilen çalışan bulunamadı." }); } }
    const anahtar = (t) => String(t || "").toLocaleUpperCase("tr-TR").replace(/İ/g, "I").replace(/\s+/g, " ").trim();
    const kayitli = new Map(); for (const id of depo.mukellefIdleri(o)) kayitli.set(anahtar(depo.mukellef(o, id).veri.ad), id);
    const sonuc = [], idler = [];
    const sgkTemiz = (x) => ({ ad: String(x.ad || "").slice(0, 40), kullanici: String(x.kullanici || "").replace(/\D/g, "").slice(0, 11), isyeriKod: String(x.isyeriKod || "").replace(/\D/g, "").slice(0, 4), sistemSifre: String(x.sistemSifre || "").slice(0, 20), isyeriSifre: String(x.isyeriSifre || "").slice(0, 20) });
    for (let i = 0; i < liste.length; i++) {
      const r = liste[i] || {}, ad = gib.temizMetin(r.ad, 150); if (!ad) { sonuc.push({ n: i + 1, ad: "(adsız)", durum: "hata", mesaj: "Firma adı boş." }); continue; }
      try {
        const gk = String(r.gibKullanici || "").slice(0, 60), gs = String(r.gibSifre || ""), sgk = (Array.isArray(r.sgk) ? r.sgk : []).map(sgkTemiz).filter((x) => x.kullanici && x.isyeriKod && x.sistemSifre && x.isyeriSifre).slice(0, 4);
        let id = kayitli.get(anahtar(ad)), durum = "guncellendi";
        if (!id) { id = await depo.mukellefEkle(o, { ad, vkn: "", kullanici: gk, gibSifre: gs, earsiv: r.earsiv !== false }); kayitli.set(anahtar(ad), id); durum = "eklendi"; }
        const v = depo.mukellef(o, id).veri;
        if (durum === "guncellendi") { if (gk) v.kullanici = gk; if (gs) v.gibSifre = gs; }
        if (sgk.length) { v.sgk = sgk[0]; v.sgkEk = sgk.slice(1).map((x) => Object.assign({ id: crypto.randomBytes(4).toString("hex") }, x)); sgkBirak(id); }
        depo.kaydet(id); idler.push(id);
        gunluk(o, id, durum === "eklendi" ? "Mükellef firma listesinden eklendi" : "Mükellef bilgileri firma listesinden güncellendi");
        sonuc.push({ n: i + 1, ad, durum, mesaj: (gk ? "GİB ✓ " : "GİB yok ") + "· SGK " + sgk.length + " işyeri" });
      } catch (e) { sonuc.push({ n: i + 1, ad, durum: "hata", mesaj: e.message }); }
    }
    let atanan = 0; if (pid && idler.length) { const p = depo.personelListe(o).filter((x) => x.id === pid)[0]; depo.personelAta(o, pid, [...new Set([...(p ? p.atamalar : []), ...idler])]); atanan = idler.length; }
    return cevap(res, 200, { sonuc, atanan, veri: temiz(o), personel: depo.personelListe(o) });
  }
  if (yol === "/api/mukellef/toplu" && req.method === "POST") {
    /* Excel/CSV'den toplu mükellef: her satır ayrı denenir, sonuç satır satır döner. Şifreler yalnız şifreli kasaya yazılır, günlüğe girmez. */
    ofisGerek(o); const g = await oku(req, 3e6); const satirlar = Array.isArray(g.satirlar) ? g.satirlar.slice(0, 80) : [];
    if (!satirlar.length) return cevap(res, 400, { hata: "Yüklenecek satır yok." });
    const sonuc = [], mevcutVkn = new Set(depo.mukellefIdleri(o).map((id) => String(depo.mukellef(o, id).veri.vkn || "")).filter(Boolean));
    for (let i = 0; i < satirlar.length; i++) {
      const r = satirlar[i] || {}, ad = gib.temizMetin(r.ad, 150), vkn = String(r.vkn || "").replace(/\D/g, "");
      const hata = (mesaj) => sonuc.push({ n: i + 1, ad: ad || "(adsız)", durum: "hata", mesaj });
      if (!ad) { hata("Unvan boş."); continue; }
      if (!/^\d{10,11}$/.test(vkn)) { hata("VKN/TCKN 10 ya da 11 haneli olmalı."); continue; }
      if (mevcutVkn.has(vkn)) { sonuc.push({ n: i + 1, ad, durum: "atlandi", mesaj: "Bu VKN/TCKN ile mükellef zaten kayıtlı." }); continue; }
      const hk = String(r.hesapKullanici || "").trim(), hs = String(r.hesapSifre || "");
      if (hk) { const a2 = adTemiz(hk); if (!adGecerli(a2) || !depo.adMusait(a2)) { hata("Giriş kullanıcı adı geçersiz ya da kullanılıyor."); continue; } if (hs.length < mSifreMin) { hata("Giriş şifresi en az " + mSifreMin + " karakter olmalı."); continue; } }
      try {
        const id = await depo.mukellefEkle(o, { ad, vkn, kullanici: String(r.gibKullanici || "").slice(0, 60), gibSifre: String(r.gibSifre || ""), earsiv: r.earsiv !== false });
        const v = depo.mukellef(o, id).veri, sk = { kullanici: String(r.sgkKullanici || "").replace(/\D/g, "").slice(0, 11), isyeriKod: String(r.sgkIsyeriKod || "").replace(/\D/g, "").slice(0, 4), sistemSifre: String(r.sgkSistemSifre || "").slice(0, 20), isyeriSifre: String(r.sgkIsyeriSifre || "").slice(0, 20) };
        if (sk.kullanici || sk.isyeriKod || sk.sistemSifre || sk.isyeriSifre) v.sgk = sk;
        depo.kaydet(id); mevcutVkn.add(vkn);
        let not = ""; if (hk) { try { await depo.hesapAyarla(o, id, hk, hs); } catch (e) { not = "Giriş hesabı açılamadı: " + e.message; } }
        gunluk(o, id, "Mükellef toplu yüklemeyle eklendi");
        sonuc.push({ n: i + 1, ad, durum: "eklendi", mesaj: not });
      } catch (e) { hata(e.message); }
    }
    return cevap(res, 200, { sonuc, veri: temiz(o) });
  }
  if (yol === "/api/hesap" && req.method === "POST") {
    ofisGerek(o); const g = await oku(req), mid = String(g.mid || "");
    if (g.sifre) sifreKontrol(g.sifre, mSifreMin);
    const ad = await depo.hesapAyarla(o, mid, g.kullanici, g.sifre ? String(g.sifre) : ""); gunluk(o, mid, g.sifre ? "Giriş şifresi belirlendi/sıfırlandı" : "Giriş kullanıcı adı değişti");
    return cevap(res, 200, { kullanici: ad });
  }
  if (yol === "/api/hesap/kaldir" && req.method === "POST") { ofisGerek(o); const g = await oku(req); depo.hesapKaldir(o, String(g.mid || "")); for (const [c, x] of oturumlar) if (x.rol === "mukellef" && x.mid === g.mid) oturumKapat(c); gunluk(o, String(g.mid), "Giriş hesabı kaldırıldı"); return cevap(res, 200, { ok: true }); }
  /* Duyurular: ofis yazar, tüm mükelleflerin ana ekranında kart olarak görünür (son gün geçince kendiliğinden kalkar). Kişisel veri içermez; sistem kaydında tutulur. */
  const duyuruAktif = () => { const bugun = gib.trBugunStr(); return (depo.sistem.duyurular || []).filter((d) => !d.bitis || d.bitis >= bugun); };
  if (yol === "/api/duyuru" && req.method === "GET") return cevap(res, 200, { duyurular: duyuruAktif() });
  if (yol === "/api/duyuru/ekle" && req.method === "POST") {
    ofisGerek(o); const g = await oku(req), metin = gib.temizMetin(g.metin, 400), bitis = /^\d{4}-\d{2}-\d{2}$/.test(String(g.bitis || "")) ? String(g.bitis) : "";
    if (metin.length < 3) return cevap(res, 400, { hata: "Duyuru metnini yazın." });
    const liste = duyuruAktif(); if (liste.length >= 10) return cevap(res, 400, { hata: "En çok 10 duyuru yayında olabilir; eskisini silin." });
    liste.unshift({ id: crypto.randomBytes(4).toString("hex"), zaman: new Date().toISOString(), metin, bitis }); depo.sistem.duyurular = liste; depo.sistemYaz();
    return cevap(res, 200, { duyurular: liste });
  }
  if (yol === "/api/duyuru/sil" && req.method === "POST") { ofisGerek(o); const g = await oku(req); depo.sistem.duyurular = duyuruAktif().filter((d) => d.id !== String(g.id || "")); depo.sistemYaz(); return cevap(res, 200, { duyurular: depo.sistem.duyurular }); }
  if (yol === "/api/hesap-talepleri" && req.method === "GET") { ofisGerek(o); htTemizle(); return cevap(res, 200, { talepler: hesapTalepleri.slice().reverse() }); }
  if (yol === "/api/hesap-talep/sil" && req.method === "POST") { ofisGerek(o); const g = await oku(req); hesapTalepleri = hesapTalepleri.filter((t) => t.id !== String(g.id || "")); htKaydet(); return cevap(res, 200, { talepler: hesapTalepleri.slice().reverse() }); }
  /* Mükerrer mükellef kayıtlarını birleştirir: "ana" kalır; diğerlerinin alıcı, hizmet, fatura geçmişi, talep, belge ve eksik bilgileri ana kayda eklenir, sonra diğerleri silinir. */
  if (yol === "/api/mukellef/birlestir" && req.method === "POST") {
    ofisGerek(o); const g = await oku(req), ana = String(g.ana || ""), digerler = [...new Set((Array.isArray(g.digerler) ? g.digerler : []).map(String))].filter((id) => id !== ana);
    if (!depo.yetkili(o, ana) || !digerler.length || digerler.length > 20 || digerler.some((id) => !depo.yetkili(o, id))) return cevap(res, 400, { hata: "Birleştirilecek mükellef seçimi geçersiz." });
    const A = depo.mukellef(o, ana).veri, rapor = { gecmis: 0, alici: 0, hizmet: 0, belge: 0, belgeAtlanan: 0, talep: 0, hesapKaybi: 0 };
    const benzersiz = (liste, ek, anahtar) => { const var_ = new Set(liste.map(anahtar).filter(Boolean)), idler = new Set(liste.map((x) => x.id)); let n = 0; for (const x of ek || []) { const k = anahtar(x); if (k && var_.has(k)) continue; if (!k && idler.has(x.id)) continue; if (k) var_.add(k); if (idler.has(x.id)) x.id = crypto.randomBytes(5).toString("hex"); idler.add(x.id); liste.push(x); n++; } return n; };
    for (const id of digerler) {
      const D = depo.mukellef(o, id).veri;
      for (const k of ["ad", "vkn", "kullanici", "gibSifre"]) if (!A[k] && D[k]) A[k] = D[k];
      if (!A.sgk && D.sgk) A.sgk = D.sgk;
      if (D.defterBeyan === true) A.defterBeyan = true;
      if (D.profil) A.profil = Object.assign({}, D.profil, Object.fromEntries(Object.entries(A.profil || {}).filter(([, x]) => x)));
      if (D.marka) A.marka = Object.assign({}, D.marka, Object.fromEntries(Object.entries(A.marka || {}).filter(([, x]) => x)));
      if (D.sonGiris && (!A.sonGiris || D.sonGiris > A.sonGiris)) A.sonGiris = D.sonGiris;
      if (D.kabul && !A.kabul) A.kabul = D.kabul;
      A.son = Object.assign({}, D.son || {}, A.son || {});
      rapor.alici += benzersiz((A.aliciler = A.aliciler || []), JSON.parse(JSON.stringify(D.aliciler || [])), (x) => String(x.vkn || "").trim());
      rapor.hizmet += benzersiz((A.hizmetler = A.hizmetler || []), JSON.parse(JSON.stringify(D.hizmetler || [])), (x) => String(x.ad || "").trim().toLocaleLowerCase("tr-TR"));
      const gec = JSON.parse(JSON.stringify(D.gecmis || [])); for (const k of gec) { k.mukellefId = ana; k.mukellef = { ad: A.ad, vkn: A.vkn }; }
      rapor.gecmis += benzersiz((A.gecmis = A.gecmis || []), gec, (x) => "g" + x.id); A.gecmis.sort((x, y) => String(x.zaman || "").localeCompare(String(y.zaman || ""))); while (A.gecmis.length > 2000) A.gecmis.shift();
      rapor.talep += benzersiz((A.talepler = A.talepler || []), JSON.parse(JSON.stringify(D.talepler || [])), (x) => "t" + x.id); while (A.talepler.length > 200) A.talepler.shift();
      A.gunluk = (A.gunluk || []).concat(D.gunluk || []).sort((x, y) => String(x.zaman).localeCompare(String(y.zaman))).slice(-300);
      for (const b of depo.belgeler(o, id).slice()) { try { depo.belgeEkle(o, ana, { tur: b.tur, ad: b.ad, tip: b.tip, boyut: b.boyut, veri: b.veri }); rapor.belge++; } catch (e) { rapor.belgeAtlanan++; } }
      if (depo.hesapKullanicisi(id) && !depo.hesapKullanicisi(ana)) rapor.hesapKaybi++;
    }
    depo.kaydet(ana);
    for (const p of depo.sistem.personel || []) if (p.atamalar.some((x) => digerler.includes(x)) && !p.atamalar.includes(ana)) depo.personelAta(o, p.id, p.atamalar.concat(ana));
    for (const [, k] of bekleyen) if (digerler.includes(k.mukellefId)) { k.mukellefId = ana; k.mukellef = { ad: A.ad, vkn: A.vkn }; }
    for (const id of digerler) {
      await gibBirak(id); await ivdBirak(id); await sgkBirak(id);
      for (const [c, x] of oturumlar) if (x.rol === "mukellef" && x.mid === id) oturumlar.delete(c);
      depo.mukellefSil(o, id);
    }
    depo.temizle(oturumlar.values()); gibBirak(ana);
    gunluk(o, ana, "Mükerrer mükellef kayıtları birleştirildi", digerler.length + " kayıt");
    return cevap(res, 200, { veri: temiz(o), rapor });
  }
  if (yol === "/api/mukellef/sil" && req.method === "POST") {
    ofisGerek(o); const g = await oku(req), mid = String(g.mid || "");
    await gibBirak(mid); for (const [c, x] of oturumlar) if (x.rol === "mukellef" && x.mid === mid) oturumlar.delete(c);
    for (const [u, k] of bekleyen) if (k.mukellefId === mid) bekleyen.delete(u);
    depo.mukellefSil(o, mid); depo.temizle(oturumlar.values());
    return cevap(res, 200, { veri: temiz(o) });
  }
  if (yol.startsWith("/api/etkinlik") && req.method === "GET") {
    ofisGerek(o); const mid = decodeURIComponent((req.url.split("mid=")[1] || "").split("&")[0]);
    return cevap(res, 200, { gunluk: (depo.mukellef(o, mid).veri.gunluk || []).slice().reverse().slice(0, 100) });
  }
  if (yol === "/api/hesapla" && req.method === "POST") {
    const g = await oku(req), mid0 = o.rol === "mukellef" ? o.mid : String(g.mukellefId || ""), pr0 = mid0 && depo.yetkili(o, mid0) ? depo.mukellef(o, mid0).veri.profil : null, m = modelTemiz(g, false, typeof g.banka === "string" ? g.banka : pr0 && pr0.banka);
    return cevap(res, 200, { satirlar: m._h.satirlar, toplam: m._h.toplam, not: m.not });
  }
  if (yol === "/api/hazir-hizmet" && req.method === "GET") return cevap(res, 200, { hizmetler: HAZIR_HIZMET, paketler: PAKETLER });
  if (yol === "/api/gecmis" && req.method === "GET") {
    const hepsi = []; for (const id of depo.mukellefIdleri(o)) hepsi.push(...(depo.mukellef(o, id).veri.gecmis || []));
    return cevap(res, 200, { kayitlar: hepsi.sort((a, b) => String(a.zaman).localeCompare(String(b.zaman))).reverse().slice(0, 1000) });
  }

  if (yol === "/api/kur" && req.method === "GET") { const q = new URL(req.url, "http://x").searchParams; try { return cevap(res, 200, await tcmbKur(String(q.get("para") || ""), String(q.get("tarih") || ""))); } catch (e) { return cevap(res, 502, { hata: e.message }); } }
  if (yol === "/api/kira-orani" && req.method === "GET") return cevap(res, 200, { oran: await kiraOrani() });
  if (yol === "/api/ozet" && req.method === "GET") {
    const mid = o.rol === "mukellef" ? o.mid : new URL(req.url, "http://x").searchParams.get("mid") || "";
    let bekleyenToplam = null, hesapTalep = 0; if (o.rol === "ofis") { htTemizle(); hesapTalep = hesapTalepleri.length; } if (!mGibi(o)) { bekleyenToplam = hesapTalep; for (const id of depo.mukellefIdleri(o)) bekleyenToplam += (depo.mukellef(o, id).veri.talepler || []).filter((t) => t.durum === "Bekliyor").length; }
    if (!mid) return cevap(res, 200, { son: {}, belge: null, acikTalep: null, bekleyenToplam, hesapTalep });
    if (!depo.yetkili(o, mid)) return cevap(res, 400, { hata: "Mükellef seçin." });
    const v = depo.mukellef(o, mid).veri;
    return cevap(res, 200, { son: v.son || {}, belge: depo.belgeListe(o, mid).length, acikTalep: (v.talepler || []).filter((t) => t.durum === "Bekliyor").length, bekleyenToplam, hesapTalep });
  }
  if (yol === "/api/belgeler" && req.method === "GET") {
    const mid = o.rol === "mukellef" ? o.mid : new URL(req.url, "http://x").searchParams.get("mid") || "";
    if (!mid || !depo.yetkili(o, mid)) return cevap(res, 400, { hata: "Mükellef seçin." });
    return cevap(res, 200, { belgeler: depo.belgeListe(o, mid), turler: BELGE_TURLERI });
  }
  if (yol === "/api/belge-indir" && req.method === "GET") {
    const q = new URL(req.url, "http://x").searchParams, mid = o.rol === "mukellef" ? o.mid : q.get("mid") || "";
    const duz = (kod, metin) => { res.writeHead(kod, Object.assign({ "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" }, GUV)); res.end(metin); };
    if (!mid || !depo.yetkili(o, mid)) return duz(403, "Bu mükellef için yetkiniz yok.");
    let b; try { b = depo.belgeAl(o, mid, String(q.get("id") || "")); } catch (e) { return duz(404, e.message); }
    gunluk(o, mid, "Belge indirildi", b.tur + " · " + b.ad);
    res.writeHead(200, Object.assign({}, GUV, { "content-type": b.tip, "content-disposition": "attachment; filename*=UTF-8''" + encodeURIComponent(b.ad), "cache-control": "no-store", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:" }));
    return res.end(Buffer.from(b.veri, "base64"));
  }
  if (yol === "/api/talepler" && req.method === "GET") {
    const hepsi = [];
    for (const id of depo.mukellefIdleri(o)) { const v = depo.mukellef(o, id).veri; for (const t of v.talepler || []) hepsi.push(Object.assign({ mid: id, firma: v.ad }, t)); }
    hepsi.sort((a, b) => (a.durum === "Bekliyor" ? 0 : 1) - (b.durum === "Bekliyor" ? 0 : 1) || String(b.zaman).localeCompare(String(a.zaman)));
    return cevap(res, 200, { talepler: hepsi.slice(0, 300), turler: TALEP_TURLERI });
  }

  /* ---- mükellef işlemleri (GİB): mükellef hesabı yalnız kendi kasasında çalışır ---- */
  const g = await oku(req, yol === "/api/mail" ? 8e6 : yol === "/api/belge" ? 4e6 : undefined), mid = o.rol === "mukellef" ? o.mid : String(g.mukellefId || "");
  if (!mid || !depo.yetkili(o, mid)) return cevap(res, 400, { hata: "Mükellef seçin." });
  const m = depo.mukellef(o, mid).veri;
  if (yol === "/api/belge") {
    personelOlur(o);
    const tur = BELGE_TURLERI.includes(g.tur) ? g.tur : "Diğer", ad = gib.temizMetin(g.ad, 100).replace(/[\\/:*?"<>|]+/g, "_") || "belge";
    const mt = /^data:[^;,]*;base64,([A-Za-z0-9+/=]+)$/.exec(String(g.veri || "")); if (!mt) return cevap(res, 400, { hata: "Dosya okunamadı." });
    const buf = Buffer.from(mt[1], "base64"); if (buf.length < 100) return cevap(res, 400, { hata: "Dosya boş görünüyor." }); if (buf.length > 2.5e6) return cevap(res, 400, { hata: "Dosya en çok 2,5 MB olabilir; küçültüp yeniden deneyin." });
    const uz = (ad.split(".").pop() || "").toLowerCase(), tip = BELGE_TIPLERI.filter((t) => t[0] === uz && t[2](buf))[0];
    if (!tip) return cevap(res, 400, { hata: "Yalnız PDF, JPG, PNG, Word veya Excel dosyası yüklenebilir." });
    const k = depo.belgeEkle(o, mid, { tur, ad, tip: tip[1], boyut: buf.length, veri: mt[1] });
    gunluk(o, mid, "Belge yüklendi", tur + " · " + ad);
    return cevap(res, 200, { belge: { id: k.id, tur: k.tur, ad: k.ad, tip: k.tip, boyut: k.boyut, zaman: k.zaman } });
  }
  if (yol === "/api/belge-sil") { personelOlur(o); const k = depo.belgeSil(o, mid, String(g.id || "")); gunluk(o, mid, "Belge silindi", k.tur + " · " + k.ad); return cevap(res, 200, { tamam: true }); }
  if (yol === "/api/talep") {
    if (!mGibi(o)) return cevap(res, 403, { hata: "Talebi mükellef hesabı gönderir." });
    const metin = gib.temizMetin(g.metin, 600), tur = TALEP_TURLERI.includes(g.tur) ? g.tur : "Diğer";
    if (metin.length < 3) return cevap(res, 400, { hata: "Talebinizi birkaç kelimeyle yazın." });
    const liste = (m.talepler = Array.isArray(m.talepler) ? m.talepler : []);
    if (liste.filter((t) => t.durum === "Bekliyor").length >= 10) return cevap(res, 429, { hata: "Bekleyen 10 talebiniz var; ofis yanıtlayınca yenisini gönderebilirsiniz." });
    const t = { id: crypto.randomBytes(5).toString("hex"), zaman: new Date().toISOString(), tur, metin, durum: "Bekliyor", yanit: "", yanitZaman: "" };
    liste.push(t); if (liste.length > 200) liste.shift(); depo.kaydet(mid);
    gunluk(o, mid, "Ofise talep gönderildi", tur);
    if (OFIS_EPOSTA && posta.hazir()) posta.gonder({ gonderenAd: "Mükellef Portalı", to: [OFIS_EPOSTA], cc: [], konu: "Yeni talep: " + m.ad + " — " + tur, metin: m.ad + " yeni bir talep gönderdi.\n\nTür: " + tur + "\n\n" + metin + "\n\nYanıtlamak için portalda Belge sekmesinden talepleri açın." }, DIR).catch((e) => console.log("Talep bildirimi gönderilemedi: " + e.message));
    return cevap(res, 200, { talep: t });
  }
  if (yol === "/api/talep-durum") {
    personelOlur(o);
    const t = (m.talepler || []).filter((x) => x.id === g.id)[0]; if (!t) return cevap(res, 404, { hata: "Talep bulunamadı." });
    t.durum = g.durum === "Bekliyor" ? "Bekliyor" : "Yapıldı"; t.yanit = gib.temizMetin(g.yanit, 400); t.yanitZaman = new Date().toISOString(); depo.kaydet(mid);
    gunluk(o, mid, "Talep " + t.durum.toLocaleLowerCase("tr-TR"), t.tur);
    return cevap(res, 200, { talep: t });
  }
  /* tahsilat kaydı: yalnız bu programda tutulur (GİB'e gitmez); kısmi tahsilat desteklenir */
  if (yol === "/api/tahsilat") {
    const k = (m.gecmis || []).filter((x) => x.id === g.uuid)[0]; if (!k) return cevap(res, 404, { hata: "Fatura bu programın geçmişinde bulunamadı." });
    if (/^İptal/.test(k.durum || "") || k.tip === "IADE") return cevap(res, 400, { hata: "İptal ve iade faturaları için tahsilat kaydı tutulmaz." });
    const odenecek = (k.hesap && k.hesap.odenecek) || 0; k.tahsilat = Array.isArray(k.tahsilat) ? k.tahsilat : [];
    const alinan = k.tahsilat.reduce((t, x) => t + (x.tutar || 0), 0), kalan = odenecek - alinan, para = (k.para || "TRY") === "TRY" ? "TL" : k.para;
    const tl = (n) => (n / 100).toLocaleString("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    if (g.islem === "geri") {
      if (!k.tahsilat.length) return cevap(res, 400, { hata: "Silinecek tahsilat kaydı yok." });
      const son = k.tahsilat.pop(); depo.kaydet(mid); gunluk(o, mid, "Tahsilat kaydı geri alındı", (k.belgeNo || g.uuid) + " · " + tl(son.tutar) + " " + para);
      return cevap(res, 200, { kayit: k });
    }
    if (kalan <= 0) return cevap(res, 400, { hata: "Bu faturanın tamamı zaten tahsil edilmiş." });
    const tutar = kalan; // kısmi tahsilat yok: her kayıt faturanın kalan tutarının tamamını kapatır
    const tarih = String(g.tarih || ""); if (!/^\d{4}-\d{2}-\d{2}$/.test(tarih)) return cevap(res, 400, { hata: "Tahsilat tarihini seçin." });
    if (tarih > gib.trBugunStr()) return cevap(res, 400, { hata: "Tahsilat tarihi bugünden ileri olamaz." });
    const YONTEMLER = ["Havale / EFT", "Nakit", "Kredi kartı", "Çek", "Diğer"], yontem = YONTEMLER.includes(g.yontem) ? g.yontem : "Havale / EFT";
    k.tahsilat.push({ tutar, tarih, yontem, not: gib.temizMetin(g.not, 100), zaman: new Date().toISOString(), kim: o.kullanici });
    if (k.tahsilat.length > 50) k.tahsilat.shift();
    depo.kaydet(mid); gunluk(o, mid, "Tahsilat kaydedildi", (k.belgeNo || g.uuid) + " · " + tl(tutar) + " " + para + " · " + yontem);
    return cevap(res, 200, { kayit: k });
  }
  if (m.earsiv === false && !yol.startsWith("/api/vd/") && !yol.startsWith("/api/sgk/") && yol !== "/api/tahsilat" && yol !== "/api/mail" && yol !== "/api/son") return cevap(res, 400, { hata: "Bu mükellef için e-Arşiv fatura kapalı; yalnız Vergi Dairesi bölümü kullanılabilir." });
  if (yol.startsWith("/api/sgk/")) {
    const ne = yol.slice(9), ix = sgkIx(g.ix), k = sgkKayit(m, ix), sis = g.sistem === "ebildirge" ? "ebildirge" : g.sistem === "tescil" ? "tescil" : "isveren", an = sgkAnahtar(m.id, sis, ix);
    const birak = async () => { clearTimeout(sgkZaman.get(an)); sgkZaman.delete(an); const x0 = sgkler.get(an); sgkler.delete(an); if (x0) await x0.cikis().catch(() => {}); };
    try {
      if (ne === "rapor") { /* Vizite web servisi: istirahat raporu sorgulama (yalnız okuma; güvenlik kodu gerekmez) */
        const vk = m.id + ":" + ix; let v = vizSes.get(vk); if (!v) { v = vizite.istemci(k); vizSes.set(vk, v); }
        const islem = String(g.islem || ""); let t;
        try {
          if (islem === "kimlik") t = await v.kimlik(String(g.tc || "").replace(/\D/g, ""));
          else if (islem === "acik") t = await v.acik(String(g.tarih || ""));
          else if (islem === "onayli") t = await v.onayli(String(g.tarih1 || ""), String(g.tarih2 || ""));
          else return cevap(res, 400, { hata: "Bilinmeyen işlem." });
        } catch (e) { if (e && e.giris) vizSes.delete(vk); throw e; }
        gunluk(o, mid, "SGK rapor sorgulama (" + islem + ")", islem === "kimlik" ? "T.C. ***" + String(g.tc || "").slice(-3) : "");
        return cevap(res, 200, t);
      }
      if (ne === "captcha" || ne === "giris") if (!k.kullanici || !k.isyeriKod || !k.sistemSifre || !k.isyeriSifre) return cevap(res, 400, { hata: "Önce Ayarlar'da bu mükellefin SGK İşveren Sistemi bilgilerini (kullanıcı adı, işyeri kodu, sistem şifresi, işyeri şifresi) girin." });
      if (ne === "captcha") { sgkKontrol(an, "c"); await birak(); const x = sgk.istemci(k, sis); sgkler.set(an, x); sgkZamanla(an); return cevap(res, 200, await x.captcha()); }
      if (ne === "giris") {
        sgkKontrol(an, "g"); const x = sgkler.get(an); if (!x) return cevap(res, 409, { hata: "Önce güvenlik kodu resmini isteyin.", girisGerek: true });
        try { await x.giris(g.dk); sgkZamanla(an); gunluk(o, mid, sis === "ebildirge" ? "SGK e-Bildirge bağlantısı" : sis === "tescil" ? "SGK Sigortalı Tescil (işe giriş / çıkış) bağlantısı" : "SGK İşveren Sistemi bağlantısı", ""); return cevap(res, 200, { tamam: true }); }
        catch (e) { await birak(); throw e; }
      }
      if (ne === "cikis") { if (g.sistem) await birak(); else await sgkBirak(m.id); return cevap(res, 200, { tamam: true }); }
      const x = sgkler.get(an); if (!x || !x.girdi) { const e = new Error("Önce SGK'ya bağlanın (güvenlik kodu)."); e.girisGerek = true; throw e; }
      sgkZamanla(an);
      if (ne === "tani") return cevap(res, 200, await x.tani(g.derin === true));
      if (sis === "tescil" && ne === "tescil-sayfa") { if (o.rol !== "ofis") return cevap(res, 400, { hata: "Bu geliştirme aracı yalnız ofis hesabına açıktır." }); const t = await x.tescilSayfa(String(g.yol || "")); gunluk(o, mid, "SGK Sigortalı Tescil sayfası görüntülendi", String(g.yol || "").slice(0, 80)); return cevap(res, 200, t); }
      if (sis === "tescil" && (ne === "tescil-form" || ne === "tescil-sorgu")) {
        const is = String(g.is || ""); if (!["giris", "cikis", "liste"].includes(is)) return cevap(res, 400, { hata: "Bilinmeyen işlem." });
        const alan = {}; if (g.alan && typeof g.alan === "object") for (const k of Object.keys(g.alan).slice(0, 30)) if (/^[A-Za-z0-9_.]{1,40}$/.test(k)) alan[k] = String(g.alan[k]).slice(0, 80);
        const t = ne === "tescil-form" ? await x.tescilForm(is) : await x.tescilSorgula(is, alan);
        gunluk(o, mid, "SGK işe giriş/çıkış " + (ne === "tescil-form" ? "sayfası" : "sorgusu") + " görüntülendi", is);
        return cevap(res, 200, t);
      }
      if (sis === "isveren" && ne === "tesvik") {
        if (g.islem === "form") { sgkKontrol(an, "tf"); return cevap(res, 200, await x.tesvikFormu()); }
        if (g.islem === "sorgu") {
          sgkKontrol(an, "ts");
          const d = g.alan && typeof g.alan === "object" ? g.alan : {}, tc = String(d.tcKimlikNo || "").replace(/\D/g, "");
          if (tc && !/^\d{11}$/.test(tc)) return cevap(res, 400, { hata: "T.C. kimlik numarası 11 haneli olmalı." });
          const t = await x.tesvikSorgula(d); gunluk(o, mid, "SGK potansiyel teşvik sorgusu", ""); return cevap(res, 200, t);
        }
        return cevap(res, 400, { hata: "Geçersiz işlem." });
      }
      if (sis === "isveren" && ne === "sayfa") { const ad = String(g.ad || ""); if (!ISVEREN_SAYFALAR.has(ad)) return cevap(res, 400, { hata: "Bu sayfa desteklenmiyor." }); const t = await x.isverenSayfa(ad); gunluk(o, mid, "SGK İşveren sayfası görüntülendi", ad);
        if (ad === "DonemBorcGoruntuleme" && t.borcToplam != null) { m.son = m.son || {}; (m.son.sgkBorcIx = m.son.sgkBorcIx || {})[ix] = t.borcToplam; m.son.sgkBorc = { toplam: Object.values(m.son.sgkBorcIx).reduce((a, b) => a + b, 0), zaman: new Date().toISOString() }; depo.kaydet(mid); }
        return cevap(res, 200, t); }
      if (sis === "ebildirge" && ne === "bildirge-donemler") return cevap(res, 200, await x.bildirgeDonemler());
      if (sis === "ebildirge" && ne === "bildirge-liste") { const t = await x.bildirgeListe(String(g.bas || ""), String(g.bit || "")); gunluk(o, mid, "SGK onaylı bildirge listesi görüntülendi", ""); return cevap(res, 200, t); }
    } catch (e) { if (e && e.oturum) { await birak(); e.girisGerek = true; } if (e && e.girisGerek) return cevap(res, 409, { hata: e.message, girisGerek: true }); throw e; }
    return cevap(res, 404, { hata: "Bulunamadı." });
  }
  if (!m.kullanici || (!m.gibSifre && !gib.MOCK)) return cevap(res, 400, { hata: "Bu mükellef için GİB / Dijital Vergi Dairesi kullanıcı kodu ve şifresi girilmemiş (Ayarlar)." });
  if (yol === "/api/kimlik-kopya") { /* ofis, Dijital VD / e-Arşiv girişi için kullanıcı kodu ve şifreyi (tarayıcıda elle yapıştırmak üzere) alır; her istek kayda geçer */
    ofisGerek(o); gunluk(o, mid, "GİB kullanıcı kodu / şifresi ofise gösterildi (Dijital VD girişi)", "");
    return cevap(res, 200, { kullanici: String(m.kullanici || ""), sifre: String(m.gibSifre || "") });
  }
  if (yol === "/api/taslak") {
    const x = modelTemiz(g, true, typeof g.banka === "string" ? g.banka : m.profil && m.profil.banka), uuid = crypto.randomUUID();
    const r = await istemci(m).taslak((v) => gib.faturaGovdesi(x, uuid, v));
    const satirlar = x.kalemler.map((k, i) => Object.assign({}, k, { matrah: x._h.satirlar[i].matrah, kdvTutar: x._h.satirlar[i].kdv, tevKdv: x._h.satirlar[i].tevKdv }));
    const kayit = {
      id: r.uuid, zaman: new Date().toISOString(), mukellefId: m.id, mukellef: { ad: m.ad, vkn: m.vkn }, belgeNo: (r.satir && r.satir.belgeNumarasi) || "",
      aliciUnvan: x.alici.unvan, aliciVkn: x.alici.vkn, aliciAdres: x.alici.adres, vergiDairesi: x.alici.vd, aliciUlke: x.alici.ulke || "", aliciEposta: x.alici.eposta, epostaGonder: !!g.epostaGonder && !!x.alici.eposta, tarih: x.tarih, tip: x.tip, para: x.para, kur: x.kur,
      kalemler: satirlar, hesap: x._h.toplam, not: x.not, durum: "Taslak", iade: x.iade, olusturan: o.kullanici,
      form: { alici: x.alici, tip: x.tip, para: x.para, kur: x.kur, dahil: x.kdvDahil, iade: x.iade, kalemler: x.kalemler, notEk: x.notEk, notIrsaliye: x.notIrsaliye } // "Tekrarla" için
    };
    taslakYaz(m, mid, r.uuid, kayit); gunluk(o, mid, "Taslak oluşturuldu", kayit.belgeNo + " · " + kayit.aliciUnvan);
    return cevap(res, 200, { uuid: r.uuid, mesaj: r.mesaj, hesap: x._h.toplam, kayit });
  }
  if (yol === "/api/sms") return cevap(res, 200, await istemci(m, 8 * 60e3).smsGonder());
  if (yol === "/api/imzala") {
    if (!g.uuid || !/^[A-Za-z0-9]{4,12}$/.test(String(g.kod || "").trim())) return cevap(res, 400, { hata: "SMS kodunu yazın." });
    const gecH = gecTarihHata(g.tarih); if (gecH) return cevap(res, 400, { hata: gecH + " Taslağı düzenleyip tarihi güncelleyin." });
    const r = await istemci(m).imzala(g.uuid, String(g.kod).trim(), g.oid, g.tarih);
    const kayit = taslakOku(m, g.uuid);
    if (kayit) { kayit.durum = "Onaylandı"; kayit.onayZamani = new Date().toISOString(); m.gecmis.push(kayit); if (m.gecmis.length > 2000) m.gecmis.shift(); taslakBirak(m, g.uuid); depo.kaydet(mid); }
    gunluk(o, mid, "Fatura onaylandı", (kayit && kayit.belgeNo) || g.uuid); gibKisalt(m.id, 45e3);
    return cevap(res, 200, { mesaj: r.mesaj, kayit: kayit || null });
  }
  if (yol === "/api/vd/banka-mail") { /* Banka evrakı: seçilen belgeler (levha, beyanname, tahakkuk, Belgelerim) tek e-postada, çok ekle */
    if (!posta.hazir()) return cevap(res, 400, { hata: "E-posta gönderimi bu sunucuda henüz kurulmadı (sunucu ayarlarında MAIL_ANAHTAR ve MAIL_GONDEREN gerekir)." });
    const sinir = (postaSayac.get(o.kullanici) || []).filter((t) => Date.now() - t < 3600e3); if (sinir.length >= 40) return cevap(res, 429, { hata: "Saatlik e-posta sınırına ulaşıldı (40). Biraz sonra tekrar deneyin." });
    const to = (Array.isArray(g.to) ? g.to : [g.to]).map((x) => String(x || "").trim()).filter(Boolean).slice(0, 3);
    if (!to.length || !to.every((x) => posta.EPOSTA.test(x) && x.length <= 120)) return cevap(res, 400, { hata: "Geçerli bir e-posta adresi yazın." });
    const liste = (Array.isArray(g.belgeler) ? g.belgeler : []).slice(0, 16); if (!liste.length) return cevap(res, 400, { hata: "Gönderilecek belge seçin." });
    const x = ivdler.get(mid); if (liste.some((b) => b && b.tur !== "bel") && (!x || !x.girildi)) return cevap(res, 409, { hata: "Önce Dijital Vergi Dairesi'ne bağlanın (doğrulama kodu)." });
    const vkn = String(m.vkn || "").replace(/\D/g, ""), ekler = [], hatalar = [], adlar = []; let toplam = 0;
    const dosyaAdi = (t, yedek) => (String(t || "").replace(/[çÇ]/g, "c").replace(/[ğĞ]/g, "g").replace(/[ıİ]/g, "i").replace(/[öÖ]/g, "o").replace(/[şŞ]/g, "s").replace(/[üÜ]/g, "u").replace(/[^\w.\-]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(0, 80) || yedek);
    if (x && x.girildi) ivdZamanla(mid);
    for (const b of liste) {
      const tur = String((b && b.tur) || ""), n = Number(b && b.n); let d = null;
      try {
        if (tur === "byn") d = await x.beyannameIndir(n); else if (tur === "thk") d = await x.tahakkukIndir(n);
        else if (tur === "lev") d = await x.levhaIndir(n, b.dil === "en" ? "en" : "tr", vkn);
        else if (tur === "bel") { const k = depo.belgeAl(o, mid, String(b.id || "")); d = { ad: k.ad, tur: k.tip, veri: Buffer.from(k.veri, "base64") }; }
        else throw new Error("geçersiz tür");
        if (!d || !d.veri || !d.veri.length) throw new Error("boş belge");
        const uz = d.veri.slice(0, 4).toString() === "%PDF" ? "pdf" : (String(d.ad || "").split(".").pop() || "pdf").toLowerCase();
        let ad = dosyaAdi(b.ad, "belge"); if (!new RegExp("\\." + uz + "$", "i").test(ad)) ad += "." + uz;
        toplam += d.veri.length; if (toplam > 18e6) { hatalar.push((b.ad || tur) + ": e-posta boyut sınırı aşıldı"); break; }
        ekler.push({ ad, tur: uz === "pdf" ? "application/pdf" : d.tur || "application/octet-stream", veri: d.veri }); adlar.push(String(b.baslik || ad).slice(0, 120));
      } catch (e) { if (e && e.oturum) { await ivdBirak(mid); return cevap(res, 409, { hata: "Vergi dairesi oturumu kapandı; doğrulama koduyla yeniden bağlanın.", girisGerek: true }); } hatalar.push((b && (b.baslik || b.ad)) + ": " + e.message); }
    }
    if (!ekler.length) return cevap(res, 400, { hata: "Belgeler alınamadı: " + hatalar.join(" · ").slice(0, 400) });
    const pr = m.profil || {}, kopya = pr.eposta && posta.EPOSTA.test(pr.eposta) && !to.includes(pr.eposta) ? [pr.eposta] : [];
    const metin = "Sayın yetkili,\n\n" + m.ad + " için istenen evraklar ektedir:\n" + adlar.map((a) => "• " + a).join("\n") + "\n\nİyi çalışmalar dileriz.\n" + m.ad + (pr.tel ? "\nTel: " + pr.tel : "") + (pr.eposta ? "\nE-posta: " + pr.eposta : "") + "\n\n— Bu ileti Mükellef Portalı üzerinden gönderilmiştir.";
    await posta.gonder({ gonderenAd: m.ad, to, cc: kopya, yanit: pr.eposta || "", konu: "Banka evrakları — " + m.ad, metin, ekler }, DIR);
    sinir.push(Date.now()); postaSayac.set(o.kullanici, sinir);
    gunluk(o, mid, "Banka evrakları e-postayla gönderildi", ekler.length + " belge → " + to.join(", "));
    return cevap(res, 200, { tamam: true, to, kopya, adet: ekler.length, hatalar });
  }
  if (yol === "/api/vd/belge-mail") { /* SGK E-Borcu Yoktur / borç durum yazısı / tahakkuk fişi PDF'si: sunucuda alınır ve e-postayla gönderilir */
    if (!posta.hazir()) return cevap(res, 400, { hata: "E-posta gönderimi bu sunucuda henüz kurulmadı (sunucu ayarlarında MAIL_ANAHTAR ve MAIL_GONDEREN gerekir)." });
    const sinir = (postaSayac.get(o.kullanici) || []).filter((t) => Date.now() - t < 3600e3); if (sinir.length >= 40) return cevap(res, 429, { hata: "Saatlik e-posta sınırına ulaşıldı (40). Biraz sonra tekrar deneyin." });
    const to = (Array.isArray(g.to) ? g.to : [g.to]).map((x) => String(x || "").trim()).filter(Boolean).slice(0, 3);
    if (!to.length || !to.every((x) => posta.EPOSTA.test(x) && x.length <= 120)) return cevap(res, 400, { hata: "Geçerli bir e-posta adresi yazın." });
    const tur = String(g.tur || ""), n = Number(g.n); let d;
    if (tur === "sgk") {
      const an = sgkAnahtar(mid, "isveren", sgkIx(g.ix)), x = sgkler.get(an); if (!x || !x.girdi) return cevap(res, 409, { hata: "SGK İşveren Sistemi bağlantısı kapalı; güvenlik koduyla yeniden bağlanın." });
      try { sgkKontrol(an, "f"); sgkZamanla(an); d = await x.formGonder(n); } catch (e) { if (e && e.oturum) { clearTimeout(sgkZaman.get(an)); sgkler.delete(an); } return cevap(res, 500, { hata: "Belge alınamadı: " + e.message }); }
    } else if (tur === "yazi" || tur === "thk" || tur === "teb" || tur === "dlk" || tur === "byn" || tur === "yok") {
      const x = ivdler.get(mid); if (!x || !x.girildi) return cevap(res, 409, { hata: "Önce Dijital Vergi Dairesi'ne bağlanın (Vergi D. sekmesi)." });
      try { ivdKontrol({ id: mid }, "b"); ivdZamanla(mid); d = tur === "yazi" ? await x.yaziIndir(n) : tur === "teb" ? await x.belgeIndir(n) : tur === "dlk" ? await x.dilekceBelgeIndir(n) : tur === "byn" ? await x.beyannameIndir(n) : tur === "yok" ? await x.yoklamaIndir(n) : await x.tahakkukIndir(n); } catch (e) { if (e && e.oturum) await ivdBirak(mid); return cevap(res, 500, { hata: "Belge alınamadı: " + e.message }); }
    } else return cevap(res, 400, { hata: "Geçersiz belge türü." });
    const pdfMi = !!d && !!d.veri && d.veri.slice(0, 4).toString() === "%PDF", resimMi = !!d && /^image\/(png|jpeg|gif)$/.test(String(d.tur || "")); /* tebligat ekleri resim de olabilir */
    if (!d || !d.veri || d.veri.length > 5.5e6 || !(pdfMi || ((tur === "teb" || tur === "dlk") && resimMi))) return cevap(res, 400, { hata: "Belge PDF ya da resim olarak alınamadı (ya da çok büyük); e-posta gönderilmedi." });
    const pr = m.profil || {}, ad = { sgk: "SGK borcu yoktur belgesi (E-Borcu Yoktur)", yazi: "Vergi borcu yoktur / borç durum yazısı", thk: "Tahakkuk fişi", teb: "Tebligat belgesi", dlk: "Dilekçe evrakı", byn: "Beyanname", yok: "Yoklama tutanağı" }[tur];
    const metin = "Sayın yetkili,\n\n" + m.ad + " adına alınan " + ad + " ektedir.\n\nİyi çalışmalar dileriz.\n" + m.ad + (pr.tel ? "\nTel: " + pr.tel : "") + (pr.eposta ? "\nE-posta: " + pr.eposta : "") + "\n\n— Bu ileti Mükellef Portalı üzerinden gönderilmiştir.";
    const kopya = pr.eposta && posta.EPOSTA.test(pr.eposta) && !to.includes(pr.eposta) ? [pr.eposta] : [];
    await posta.gonder({ gonderenAd: m.ad, to, cc: kopya, yanit: pr.eposta || "", konu: ad + " — " + m.ad, metin, ek: { ad: String(d.ad || "belge.pdf").replace(/[^\w.\-]+/g, "_").replace(/^_+/, "") || "belge.pdf", tur: pdfMi ? "application/pdf" : d.tur, veri: d.veri } }, DIR);
    sinir.push(Date.now()); postaSayac.set(o.kullanici, sinir);
    gunluk(o, mid, "Belge e-postayla gönderildi", ad + " → " + to.join(", "));
    return cevap(res, 200, { tamam: true, to, kopya });
  }
  if (yol === "/api/mail") {
    if (!posta.hazir()) return cevap(res, 400, { hata: "E-posta gönderimi bu sunucuda henüz kurulmadı (sunucu ayarlarında MAIL_ANAHTAR ve MAIL_GONDEREN gerekir)." });
    const sinir = (postaSayac.get(o.kullanici) || []).filter((t) => Date.now() - t < 3600e3); if (sinir.length >= 40) return cevap(res, 429, { hata: "Saatlik e-posta sınırına ulaşıldı (40). Biraz sonra tekrar deneyin." });
    let k = (m.gecmis || []).filter((x) => x.id === g.uuid)[0], gibKaydi = false;
    if (!k) { const oz = g.ozet && typeof g.ozet === "object" ? g.ozet : null; if (!oz) return cevap(res, 404, { hata: "Fatura bu programın geçmişinde bulunamadı; e-posta gönderilemedi." }); k = { aliciUnvan: gib.temizMetin(oz.alici, 120), belgeNo: gib.temizMetin(oz.belgeNo, 40), tarih: String(oz.tarih || "").replace(/^(\d{2})[-\/.](\d{2})[-\/.](\d{4})/, "$3-$2-$1").slice(0, 10) }; gibKaydi = true; }
    const to = (Array.isArray(g.to) ? g.to : [g.to]).map((x) => String(x || "").trim()).filter(Boolean).slice(0, 3);
    if (!to.length || !to.every((x) => posta.EPOSTA.test(x) && x.length <= 120)) return cevap(res, 400, { hata: "Geçerli bir e-posta adresi yazın." });
    const zipMod = g.zip === true; let veri, ekAd, ekTur = "application/pdf", ekNot = "e-Arşiv faturanız ektedir";
    const belgeAdi = String(k.belgeNo || "belge").replace(/[^\w.-]+/g, "_");
    if (zipMod) { /* XML + HTML, GİB'den alınıp ZIP'lenir */
      if (!/^[A-Za-z0-9:_=.-]{8,4000}$/.test(String(g.uuid || ""))) return cevap(res, 400, { hata: "Fatura seçilmedi." });
      const f = await istemci(m).faturaDosyalari(g.uuid, "Onaylandı"), dosyalar = [];
      if (f.xml) dosyalar.push({ ad: belgeAdi + ".xml", veri: f.xml }); if (f.html) dosyalar.push({ ad: belgeAdi + ".html", veri: f.html });
      veri = gib.zipYaz(dosyalar); ekAd = "fatura-" + belgeAdi + ".zip"; ekTur = "application/zip"; ekNot = "e-Arşiv faturanızın XML ve HTML dosyaları (ZIP içinde) ektedir";
      if (veri.length > 5.5e6) return cevap(res, 400, { hata: "Fatura dosyaları e-posta için çok büyük." });
    } else {
      const b64 = String(g.pdf || ""); if (!/^[A-Za-z0-9+/=]{100,}$/.test(b64) || b64.length > 5.5e6) return cevap(res, 400, { hata: "PDF eki geçersiz ya da çok büyük." });
      veri = Buffer.from(b64, "base64"); if (veri.slice(0, 4).toString() !== "%PDF") return cevap(res, 400, { hata: "Ek bir PDF değil." }); ekAd = "fatura-" + belgeAdi + ".pdf";
    }
    const pr = m.profil || {}, para = k.para || "TRY", tutar = k.hesap && typeof k.hesap.odenecek === "number" ? (k.hesap.odenecek / 100).toLocaleString("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " " + (para === "TRY" ? "TL" : para) : "";
    const tarih = String(k.tarih || "").split("-").reverse().join(".");
    const metin = "Sayın " + (k.aliciUnvan || "yetkili") + ",\n\n" + (k.belgeNo ? k.belgeNo + " numaralı " : "") + (tarih ? tarih + " tarihli " : "") + ekNot + (tutar ? " (toplam: " + tutar + ")" : "") + ".\n\nİyi çalışmalar dileriz.\n" + m.ad + (pr.tel ? "\nTel: " + pr.tel : "") + (pr.eposta ? "\nE-posta: " + pr.eposta : "") + "\n\n— Bu ileti e-Arşiv fatura portalı üzerinden gönderilmiştir.";
    const kopya = pr.eposta && posta.EPOSTA.test(pr.eposta) && !to.includes(pr.eposta) ? [pr.eposta] : [];
    await posta.gonder({ gonderenAd: m.ad, to, cc: kopya, yanit: pr.eposta || "", konu: "Fatura" + (k.belgeNo ? " " + k.belgeNo : "") + " — " + m.ad, metin, ek: { ad: ekAd, tur: ekTur, veri } }, DIR);
    sinir.push(Date.now()); postaSayac.set(o.kullanici, sinir);
    if (!gibKaydi) { (k.epostalar = k.epostalar || []).push({ zaman: new Date().toISOString(), to: to.join(", ") }); if (k.epostalar.length > 20) k.epostalar.shift(); depo.kaydet(mid); }
    gunluk(o, mid, zipMod ? "Fatura XML+HTML (ZIP) e-postayla gönderildi" : "Fatura e-postayla gönderildi", (k.belgeNo || g.uuid) + " → " + to.join(", "));
    return cevap(res, 200, { tamam: true, to, kopya });
  }
  if (yol === "/api/earsiv/kullanici" && req.method === "POST") { /* GİB e-Arşiv kullanıcı bilgileri: okuma ve (istemcide önizleme + onaydan sonra) kaydetme */
    ofisGerek(o);
    if (g.islem === "getir") return cevap(res, 200, { alanlar: await istemci(m).kullaniciGetir() });
    if (g.islem === "kaydet") {
      const a = g.alanlar && typeof g.alanlar === "object" ? g.alanlar : {}; if (!/^\d{10,11}$/.test(String(a.vknTckn || ""))) return cevap(res, 400, { hata: "VKN/TCKN eksik; önce GİB’den okuyun." });
      if (!String(a.unvan || "").trim() && !(String(a.ad || "").trim() && String(a.soyad || "").trim())) return cevap(res, 400, { hata: "Ünvan ya da ad ve soyad yazın." });
      const r = await istemci(m).kullaniciKaydet(a); gunluk(o, mid, "GİB e-Arşiv kullanıcı bilgileri güncellendi", ""); gibKisalt(m.id, 45e3); return cevap(res, 200, r);
    }
    return cevap(res, 400, { hata: "Geçersiz işlem." });
  }
  if (yol === "/api/sil" || yol === "/api/iptal") {
    const sil = yol === "/api/sil", neden = gib.temizMetin(g.neden, 200);
    if (!g.uuid || !/^[A-Za-z0-9:_=.-]{8,4000}$/.test(String(g.uuid))) return cevap(res, 400, { hata: "Belge seçilmedi." });
    if (!neden) return cevap(res, 400, { hata: (sil ? "Silme" : "İptal") + " nedenini yazın." });
    const r = await (sil ? istemci(m).sil(g.uuid, neden, g.tarih) : istemci(m).iptal(g.uuid, neden, g.tarih));
    if (taslakBirak(m, g.uuid)) depo.kaydet(mid);
    const k = (m.gecmis || []).filter((x) => x.id === g.uuid)[0];
    if (k && !sil) { k.durum = "İptal talebi"; k.iptalNedeni = neden; k.iptalZamani = new Date().toISOString(); depo.kaydet(mid); }
    gunluk(o, mid, sil ? "Taslak silindi" : "İptal talebi gönderildi", (k && k.belgeNo) || g.uuid); gibKisalt(m.id, 45e3);
    return cevap(res, 200, { mesaj: r.mesaj, durum: r.durum });
  }
  if (yol === "/api/son" && req.method === "POST") { /* Ana ekran özeti: istemcinin saydığı tebligat sayıları (yalnız sayılar saklanır) */
    const t = g.tebligat && typeof g.tebligat === "object" ? g.tebligat : {}, n = (v) => Math.max(0, Math.min(9999, parseInt(v, 10) || 0));
    if (g.tebligat) (m.son = m.son || {}).tebligat = { onemli: n(t.onemli), okunmadi: n(t.okunmadi), trafik: n(t.trafik), toplam: n(t.toplam), zaman: new Date().toISOString() }; depo.kaydet(mid);
    if (g.kdv && typeof g.kdv === "object" && (g.kdv.donem === "onceki" || g.kdv.donem === "cari")) { const k = g.kdv, kr = (v) => (v == null || !Number.isFinite(Number(v)) ? null : Math.max(-1e13, Math.min(1e13, Math.round(Number(v))))); (m.son = m.son || {}).kdv = m.son.kdv || {}; m.son.kdv[k.donem] = { ad: String(k.ad || "").slice(0, 40), bitti: !!k.bitti, gelir: kr(k.gelir), gider: kr(k.gider), gelirAdet: kr(k.gelirAdet), giderAdet: kr(k.giderAdet), zaman: new Date().toISOString() }; depo.kaydet(mid); }
    /* ay ay fatura toplamları (kuruş, KDV hariç): sm/sk kesilen matrah ve KDV, am/ak gelen, zm/zk Z raporu; son 14 ay saklanır */
    if (g.fatAy && typeof g.fatAy === "object" && /^20\d{2}-(0[1-9]|1[0-2])$/.test(String(g.fatAy.ay || ""))) {
      const k = g.fatAy, kr = (v) => (v == null || !Number.isFinite(Number(v)) ? null : Math.max(-1e13, Math.min(1e13, Math.round(Number(v))))), y = {}, s = (m.son = m.son || {});
      for (const a of ["sm", "sk", "sa", "am", "ak", "aa", "zm", "zk", "zf", "okunmadi", "dvAdet", "dvYok"]) y[a] = kr(k[a]); y.surum = k.surum === 2 ? 2 : 1; /* 2: döviz faturaları TL'ye çevrilmiş */
      y.dv = (Array.isArray(k.dv) ? k.dv : []).slice(0, 6).filter((x) => x && /^[A-Z]{3}$/.test(String(x.p)) && Number(x.k) > 0).map((x) => ({ p: String(x.p), t: kr(x.t), k: Math.min(1e6, Number(x.k)), g: x.g === true })); y.zd = ["var", "yok", "hata"].includes(k.zd) ? k.zd : ""; y.zo = k.zo === true; y.se = k.se === true; y.tam = k.tam === true; y.zaman = new Date().toISOString(); if (/^20\d{2}-\d{2}-\d{2}T[\d:.]{5,12}Z$/.test(String(k.gz || ""))) y.gz = k.gz; /* gider bu tarihte okunmuş; Vergi Dairesi yanıt vermediği için yenilenememiş */
      const hepsi = Object.assign({}, s.fatAy, { [k.ay]: y }); s.fatAy = Object.fromEntries(Object.keys(hepsi).sort().slice(-14).map((a) => [a, hepsi[a]])); depo.kaydet(mid);
    }
    /* elle girilen aylık Z raporu (kuruş): m KDV hariç satış, k KDV; GİB'deki kayıt gelince istemci onu kullanır */
    if (g.zEl && typeof g.zEl === "object" && /^20\d{2}-(0[1-9]|1[0-2])$/.test(String(g.zEl.ay || ""))) {
      const s = (m.son = m.son || {}), z = Object.assign({}, s.zEl), a = Number(g.zEl.m), k = Number(g.zEl.k);
      if (g.zEl.sil === true) delete z[g.zEl.ay]; else if (a > 0 && a < 1e13 && k >= 0 && k <= a) z[g.zEl.ay] = { m: Math.round(a), k: Math.round(k) }; else return cevap(res, 400, { hata: "Z raporu tutarı geçersiz." });
      s.zEl = Object.fromEntries(Object.keys(z).sort().slice(-14).map((x) => [x, z[x]])); depo.kaydet(mid); gunluk(o, mid, g.zEl.sil === true ? "Elle girilen Z raporu silindi" : "Z raporu elle girildi", g.zEl.ay);
    }
    if (g.hesapOzeti && typeof g.hesapOzeti === "object") { const h = g.hesapOzeti, kr = (v) => (Number.isFinite(Number(v)) ? Math.max(-1e13, Math.min(1e13, Math.round(Number(v) * 100) / 100)) : null), tarih = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || "")) ? String(v) : "");
      if (tarih(h.bas) && tarih(h.bit)) (m.son = m.son || {}).hesapOzeti = { bas: tarih(h.bas), bit: tarih(h.bit), gelir: kr(h.gelir), gider: kr(h.gider), kar: kr(h.kar), zaman: new Date().toISOString() }; depo.kaydet(mid); }
    if (g.geciciKar && typeof g.geciciKar === "object") { const h = g.geciciKar, ay = (v) => (/^\d{4}-(0[1-9]|1[0-2])$/.test(String(v || "")) ? String(v) : ""), kr = Number(h.tutar);
      if (ay(h.bas) && ay(h.bit) && Number.isFinite(kr)) { (m.son = m.son || {}).geciciKar = { tur: h.tur === "KGECICI" ? "KGECICI" : "GGECICI", bas: ay(h.bas), bit: ay(h.bit), tutar: Math.max(-1e13, Math.min(1e13, Math.round(kr * 100) / 100)), zaman: new Date().toISOString() }; depo.kaydet(mid); } }
    if (g.guncelKira && typeof g.guncelKira === "object") { const h = g.guncelKira, ay = (v) => (/^\d{4}-(0[1-9]|1[0-2])$/.test(String(v || "")) ? String(v) : ""), kr = (v) => (Number.isFinite(Number(v)) ? Math.max(0, Math.min(1e12, Math.round(Number(v) * 100) / 100)) : null);
      if (h.yok === true) { (m.son = m.son || {}).guncelKira = { yok: true, zaman: new Date().toISOString() }; depo.kaydet(mid); }
      else if (ay(h.bas) && ay(h.bit) && kr(h.tutar) != null) { (m.son = m.son || {}).guncelKira = { v: 2, bas: ay(h.bas), bit: ay(h.bit), ay: Math.max(1, Math.min(12, parseInt(h.ay, 10) || 1)), net: kr(h.net), tutar: kr(h.tutar), zaman: new Date().toISOString() }; depo.kaydet(mid); } }
    return cevap(res, 200, { tamam: true });
  }
  if (yol.startsWith("/api/vd/")) {
    const ne = yol.slice(8);
    try {
      if (ne === "captcha") {
        ivdKontrol(m, "c"); await ivdBirak(m.id);
        const x = ivd.istemci(m.kullanici, m.gibSifre); ivdler.set(m.id, x); ivdZamanla(m.id);
        return cevap(res, 200, await x.captcha());
      }
      if (ne === "giris") {
        ivdKontrol(m, "g"); const x = ivdler.get(m.id);
        if (!x) return cevap(res, 409, { hata: "Önce doğrulama kodu resmini isteyin.", girisGerek: true });
        try { await x.giris(g.dk); ivdHata.delete(m.id); ivdZamanla(m.id); gunluk(o, mid, "Dijital Vergi Dairesi bağlantısı", ""); return cevap(res, 200, { tamam: true }); }
        catch (e) { if (e && e.giris) { const n = (ivdHata.get(m.id) || 0) + 1; ivdHata.set(m.id, n); if (n >= 3) { ivdKilit.set(m.id, Date.now() + 10 * 60e3); ivdHata.delete(m.id); } } await ivdBirak(m.id); throw e; }
      }
      if (ne === "cikis") { await ivdBirak(m.id); return cevap(res, 200, { tamam: true }); }
      if (ne === "borc") {
        const r = await vdSorgu(m, (x) => x.borc());
        try { const t = r && r.ozetKart && r.ozetKart.toplam; if (t) { (m.son = m.son || {}).vdBorc = { toplam: Number(t.toplam) || 0, asil: Number(t.asil) || 0, gz: Number(t.gz) || 0, adet: t.adet || 0, zaman: new Date().toISOString() }; depo.kaydet(mid); } } catch (e) { /* özet kaydı isteğe bağlı */ }
        return cevap(res, 200, r);
      }
      if (ne === "tebligat") return cevap(res, 200, await vdSorgu(m, (x) => x.tebligat()));
      if (ne === "belge") {
        const al = (a) => { const v = String(g[a] || ""); if (!/^[\w.\-]{1,128}$/.test(v)) throw new Error("Geçersiz tebligat kimliği."); return v; };
        const p = { tarafId: al("tarafId"), tarafSecureId: al("tarafSecureId"), tebligId: al("tebligId"), tebligSecureId: al("tebligSecureId") };
        return cevap(res, 200, await vdSorgu(m, (x) => x.belgeListe(p)));
      }
      if (ne === "levha") { const yil = Number(g.yil), buYil = Number(gib.trBugunStr().slice(0, 4)); if (!(yil >= buYil - 3 && yil <= buYil)) return cevap(res, 400, { hata: "Yıl seçin." }); return cevap(res, 200, await vdSorgu(m, (x) => x.levhaListe(yil))); }
      if (ne === "yazilar") return cevap(res, 200, await vdSorgu(m, (x) => x.yaziListe()));
      if (ne === "haciz") { const HACIZ = { banka: "P_INTVRG_INTVD_EHACIZ_BANKA_SRG", arac: "P_INTVRG_INTVD_EHACIZ_ARAC_SRG" }; const sayfa = HACIZ[String(g.tur || "")]; if (!sayfa) return cevap(res, 400, { hata: "Bu sorgu henüz desteklenmiyor." }); if (g.derin === true && o.rol === "ofis") { const r0 = await vdSorgu(m, (x) => x.interaktifSayfa(sayfa, true)); gunluk(o, mid, "İnteraktif VD haciz sayfası görüntülendi", String(g.tur)); return cevap(res, 200, r0); } const r = await vdSorgu(m, (x) => x.hacizListe(String(g.tur))); gunluk(o, mid, "E-haciz sorgulandı", String(g.tur)); return cevap(res, 200, r); }
      if (ne === "zrapor") { if (g.derin === true) { if (o.rol !== "ofis") return cevap(res, 400, { hata: "Bu geliştirme aracı yalnız ofis hesabına açıktır." }); const r0 = await vdSorgu(m, (x) => x.interaktifSayfa("", true, "okc")); gunluk(o, mid, "İnternet VD sayfası görüntülendi", "Z raporu"); return cevap(res, 200, r0); } const r = await vdSorgu(m, (x) => x.zRapor(g.yil, g.ay, String(m.vkn || ""))); return cevap(res, 200, r); }
      if (ne === "yoklama") return cevap(res, 200, await vdSorgu(m, (x) => x.yoklamaListe()));
      if (ne === "defter") { if (o.rol !== "ofis") return cevap(res, 400, { hata: "Bu geliştirme aracı yalnız ofis hesabına açıktır." }); return cevap(res, 200, await vdSorgu(m, (x) => x.defterKesif())); }
      if (ne === "hesapozeti") return cevap(res, 200, await vdSorgu(m, (x) => x.hesapOzeti(g.yil, g.mali === false || g.mali === "0" ? false : true, g.bas ? String(g.bas) : "", g.bit ? String(g.bit) : "")));
      if (ne === "sicil") return cevap(res, 200, await vdSorgu(m, (x) => x.sicilBilgi()));
      if (ne === "kdvdevir") return cevap(res, 200, await vdSorgu(m, (x) => x.kdvDevir(g.yil, g.ay)));
      if (ne === "tahakkuk") return cevap(res, 200, await vdSorgu(m, (x) => x.tahakkukListe(String(g.tbas || ""), String(g.tbit || ""), g.ekle === true, g.sade === true)));
      if (ne === "arac") return cevap(res, 200, await vdSorgu(m, (x) => x.aracListe(g.gecmis === true)));
      if (ne === "pos") return cevap(res, 200, await vdSorgu(m, (x) => x.posListe(String(g.yil || ""), String(g.ay || ""))));
      if (ne === "telefon") {
        /* Dijital VD profilindeki onay (SMS) telefonu: mevcut numara / yeni numaraya kod / kodla güncelleme. Açık onay ister; numara günlüğe yazılmaz. */
        const tel = String(g.tel || "").replace(/\D/g, "").replace(/^(5\d{9})$/, "0$1"), kimlik = String(m.vkn || "").replace(/\D/g, "");
        if (g.islem === "bilgi") return cevap(res, 200, await vdSorgu(m, (x) => x.telefonBilgi()));
        if (g.onay !== true) return cevap(res, 400, { hata: "İşlem için onay gerekli." });
        if (g.islem === "kod") { ivdKontrol(m, "t"); return cevap(res, 200, await vdSorgu(m, (x) => x.telefonKodIste(kimlik, tel))); }
        if (g.islem === "guncelle") { ivdKontrol(m, "t"); const r = await vdSorgu(m, (x) => x.telefonGuncelle(tel, String(g.kod || "").replace(/\D/g, ""))); gunluk(o, mid, "Dijital VD onay telefonu güncellendi", ""); return cevap(res, 200, r); }
        return cevap(res, 400, { hata: "Geçersiz işlem." });
      }
      if (ne === "dilekce") { /* Dilekçelerim: gönderilen dilekçeler (tarih aralığı) */
        const t = (d) => { const q = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d || ""); if (!q) throw new Error("Tarih seçin."); return q[1] + q[2] + q[3]; };
        return cevap(res, 200, await vdSorgu(m, (x) => x.dilekcelerimListe(t(g.bas), t(g.bit))));
      }
      if (ne === "tebligat-iletisim") { /* e-Tebligat bildirim e-postası / cep telefonu: bilgi · yeni numaraya SMS kodu · güncelleme (açık onay; değerler günlüğe yazılmaz) */
        const tel = (v) => String(v || "").replace(/\D/g, "").replace(/^(5\d{9})$/, "0$1"), ep = (v) => String(v || "").trim().toLowerCase(), n = Number(g.n) || 0;
        if (g.islem === "bilgi") return cevap(res, 200, await vdSorgu(m, (x) => x.tebligatIletisim()));
        if (g.onay !== true) return cevap(res, 400, { hata: "İşlem için onay gerekli." });
        if (g.islem === "kod") {
          const t = tel(g.cep1); if (!/^05\d{9}$/.test(t)) return cevap(res, 400, { hata: "Cep telefonunu 05XX XXX XX XX biçiminde yazın." });
          const sin = (dilekceSmsSayac.get("teb:" + m.id) || []).filter((x) => Date.now() - x < 600e3); if (sin.length >= 3) return cevap(res, 429, { hata: "10 dakikada en çok 3 SMS istenebilir; biraz bekleyin." });
          const r = await vdSorgu(m, (x) => x.tebligatIletisimKodIste(n, t)); sin.push(Date.now()); dilekceSmsSayac.set("teb:" + m.id, sin); gunluk(o, mid, "e-Tebligat bildirim bilgileri için SMS kodu istendi", ""); return cevap(res, 200, r);
        }
        if (g.islem === "guncelle") {
          const p = { cep1: tel(g.cep1), cep2: g.cep2 ? tel(g.cep2) : "", ep1: ep(g.ep1), ep2: ep(g.ep2), kod: String(g.kod || "").replace(/\D/g, "") }, ok = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
          if (!/^05\d{9}$/.test(p.cep1)) return cevap(res, 400, { hata: "Cep telefonunu 05XX XXX XX XX biçiminde yazın." }); if (p.cep2 && !/^05\d{9}$/.test(p.cep2)) return cevap(res, 400, { hata: "İkinci cep telefonu geçersiz." });
          if (!ok.test(p.ep1) || p.ep1.length > 60) return cevap(res, 400, { hata: "Geçerli bir e-posta adresi yazın (en çok 60 karakter)." }); if (p.ep2 && (!ok.test(p.ep2) || p.ep2.length > 60)) return cevap(res, 400, { hata: "İkinci e-posta adresi geçersiz." });
          if (!/^\d{4,8}$/.test(p.kod)) return cevap(res, 400, { hata: "SMS kodunu yazın." });
          const r = await vdSorgu(m, (x) => x.tebligatIletisimGuncelle(n, p)); gunluk(o, mid, "e-Tebligat bildirim bilgileri güncellendi", ""); return cevap(res, 200, r);
        }
        return cevap(res, 400, { hata: "Geçersiz işlem." });
      }
      if (ne === "beyanname-tarih") { /* düzeltme: aynı dönemdeki beyannamelerin PDF'inden veriliş zamanı */
        const l = (Array.isArray(g.n) ? g.n : []).slice(0, 10).map(Number).filter((n) => Number.isInteger(n) && n >= 0);
        return cevap(res, 200, await vdSorgu(m, async (x) => { const t = {}; for (const n of l) { try { t[n] = await x.beyannameTarih(n); } catch (e) { if (e && e.oturum) throw e; t[n] = { zaman: "", hata: String(e.message || e).slice(0, 120) }; } } return { tarihler: t }; }));
      }
      if (ne === "guncel-kira") return cevap(res, 200, await vdSorgu(m, (x) => x.guncelKira(String(m.vkn || "")))); /* son muhtasar beyannamesinin 041 kira satırından net kira */
      if (ne === "gecici-kar") return cevap(res, 200, await vdSorgu(m, (x) => x.geciciKar(g.yil, String(m.vkn || "")))); /* 1. sınıf: son geçici beyannameden dönem kârı/zararı */
      if (ne === "beyanname") return cevap(res, 200, await vdSorgu(m, (x) => x.beyannameListe(String(g.tbas || ""), String(g.tbit || ""), String(m.vkn || ""), g.ekle === true))); /* İnternet VD · Mükellef Dosyası → Beyannameler */
      if (ne === "dilekce-hazirla") return cevap(res, 200, await vdSorgu(m, (x) => x.dilekceHazirla()));
      if (ne === "dilekce-sms") {
        const sin = (dilekceSmsSayac.get(m.id) || []).filter((t) => Date.now() - t < 600e3); if (sin.length >= 3) return cevap(res, 429, { hata: "10 dakikada en çok 3 SMS istenebilir; biraz bekleyin." });
        const r = await vdSorgu(m, (x) => x.dilekceSmsGonder()); sin.push(Date.now()); dilekceSmsSayac.set(m.id, sin); gunluk(o, mid, "Genel amaçlı dilekçe için SMS kodu istendi", ""); return cevap(res, 200, r);
      }
      if (ne === "dilekce-yaz") { /* resmî dilekçe: açık onay + SMS kodu; mükellef başına günde en çok 5 */
        if (g.onay !== true) return cevap(res, 400, { hata: "Gönderim için onay gerekli." });
        const metin = String(g.metin || "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim(), vdKodu = String(g.vdKodu || "").trim(), smsKod = String(g.smsKod || "").trim();
        if (metin.length < 20) return cevap(res, 400, { hata: "Dilekçe metni çok kısa (en az 20 karakter)." }); if (metin.length > 4000) return cevap(res, 400, { hata: "Dilekçe metni en çok 4000 karakter olabilir." });
        if (!/^\d{3,10}$/.test(vdKodu)) return cevap(res, 400, { hata: "Vergi dairesini seçin." }); if (!/^\d{4,8}$/.test(smsKod)) return cevap(res, 400, { hata: "SMS kodunu yazın." });
        const sin = (dilekceSayac.get(m.id) || []).filter((t) => Date.now() - t < 864e5); if (sin.length >= 5) return cevap(res, 429, { hata: "Bir mükellef için günde en çok 5 dilekçe gönderilebilir." });
        const r = await vdSorgu(m, (x) => x.genelDilekceKaydet({ metin, vdKodu, smsKod })); sin.push(Date.now()); dilekceSayac.set(m.id, sin);
        gunluk(o, mid, "Genel amaçlı dilekçe gönderildi", "vd " + vdKodu + " · " + metin.length + " karakter"); return cevap(res, 200, r);
      }
      if (ne === "dilekce-durum") return cevap(res, 200, await vdSorgu(m, (x) => x.dilekceDurum(Number(g.n))));
      if (ne === "dilekce-evrak") return cevap(res, 200, await vdSorgu(m, (x) => x.dilekceEvrakListe(Number(g.n))));
      if (ne === "mukellefiyet-iste") { /* mükellefiyet yazısı talebi (merkez); borç durum yazısıyla ortak günlük sınır */
        if (g.onay !== true) return cevap(res, 400, { hata: "Talep için onay gerekli." });
        const eposta = String(g.eposta || "").trim(); if (!posta.EPOSTA.test(eposta) || eposta.length > 60) return cevap(res, 400, { hata: "Cevabın bildirileceği geçerli bir e-posta adresi yazın (en çok 60 karakter)." });
        const sin = (yaziSayac.get(m.id) || []).filter((t) => Date.now() - t < 864e5); if (sin.length >= 3) return cevap(res, 429, { hata: "Bir mükellef için günde en çok 3 yazı talebi gönderilebilir." });
        const r = await vdSorgu(m, (x) => x.mukellefiyetYaziIste({ eposta }));
        sin.push(Date.now()); yaziSayac.set(m.id, sin);
        gunluk(o, mid, "Mükellefiyet yazısı talep edildi", "merkez");
        return cevap(res, 200, r);
      }
      if (ne === "yazi-iste") {
        /* resmî talep: yalnız açık onayla, mükellef başına günde en çok 3 talep */
        if (g.onay !== true) return cevap(res, 400, { hata: "Talep için onay gerekli." });
        const KURUMLAR = ["Kredi Garanti Fonu", "İlgili Belediye Başkanlığına", "KOSGEB'e", "Tarım ve Orman Bakanlığı'na", "Çevre, Şehircilik ve İklim Değişikliği Bakanlığına", "Emniyet Genel Müdürlüğüne", "Çalışma ve Sosyal Güvenlik Bakanlığına", "Enerji ve Tabii Kaynaklar Bakanlığına", "Diğer Kurum Kuruluşlara"];
        const kurum = String(g.kurum || ""), diger = gib.temizMetin(g.digerKurum, 100), eposta = String(g.eposta || "").trim();
        let neden = String(g.neden || "");
        if (!KURUMLAR.includes(kurum)) return cevap(res, 400, { hata: "Yazının verileceği kurumu seçin." });
        if (kurum === "Kredi Garanti Fonu") neden = "2"; // portal bu kurumda nedeni sabitler
        if (!["1", "2", "3"].includes(neden)) return cevap(res, 400, { hata: "Yazı talep nedenini seçin." });
        if (kurum === "Diğer Kurum Kuruluşlara" && diger.length < 3) return cevap(res, 400, { hata: "Kurum / kuruluş adını yazın." });
        if (!posta.EPOSTA.test(eposta) || eposta.length > 120) return cevap(res, 400, { hata: "Cevabın bildirileceği geçerli bir e-posta adresi yazın." });
        const sin = (yaziSayac.get(m.id) || []).filter((t) => Date.now() - t < 864e5); if (sin.length >= 3) return cevap(res, 429, { hata: "Bir mükellef için günde en çok 3 yazı talebi gönderilebilir." });
        const r = await vdSorgu(m, (x) => x.yaziIste({ eposta, neden, kurum, digerKurum: kurum === "Diğer Kurum Kuruluşlara" ? diger : "" }));
        sin.push(Date.now()); yaziSayac.set(m.id, sin);
        gunluk(o, mid, "Borç durum yazısı talep edildi", kurum + (diger ? " (" + diger + ")" : "") + " · neden " + neden);
        return cevap(res, 200, r);
      }
      if (ne === "gelen") {
        const t = (d) => { const q = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d || ""); if (!q) throw new Error("Tarih seçin."); return `${q[3]}/${q[2]}/${q[1]}`; };
        const bas = t(g.bas), bit = t(g.bit);
        return cevap(res, 200, await vdSorgu(m, (x) => x.gelen(bas, bit)));
      }
    } catch (e) { if (e && e.girisGerek) return cevap(res, 409, { hata: e.message, girisGerek: true }); throw e; }
    return cevap(res, 404, { hata: "Bulunamadı." });
  }
  if (yol === "/api/sorgu") {
    if (!/^\d{10,11}$/.test(String(g.vkn || ""))) return cevap(res, 400, { hata: "10 ya da 11 haneli VKN/TCKN girin." });
    return cevap(res, 200, await istemci(m).sorgula(String(g.vkn)));
  }
  if (yol === "/api/liste") {
    const t = (d) => { const q = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d || ""); if (!q) throw new Error("Tarih seçin."); return `${q[3]}/${q[2]}/${q[1]}`; };
    const liste = await istemci(m).listeAralik(t(g.bas), t(g.bit));
    if (liste.length) { /* GİB'de silinmiş ya da başka yerden onaylanmış taslaklar "onay bekliyor" sayılmasın */
      let degisti = false; for (const [u, k] of Object.entries(m.taslaklar || {})) { if (!k || k.tarih < g.bas || k.tarih > g.bit || Date.now() - new Date(k.zaman).getTime() < 36e5) continue; const b = liste.find((x) => x.ettn === u); if (!b || b.durum !== "Onaylanmadı") degisti = taslakBirak(m, u) || degisti; }
      if (degisti) depo.kaydet(mid);
    }
    for (const b of liste) { const k = taslakOku(m, b.ettn) || (m.gecmis || []).filter((x) => x.id === b.ettn)[0]; if (k && k.hesap && k.mukellefId === m.id) { b.tutar = k.hesap.odenecek; b.para = k.para || "TRY"; } } // tutar GİB listesinde yok; bu programdan açılanlar için bilinir
    return cevap(res, 200, { belgeler: liste });
  }
  if (yol === "/api/taslak-duzenle") { /* taslağı Yeni fatura formunda düzenlemek için içeriği: bu programdan açıldıysa kayıtlı form, değilse GİB'in XML'i */
    const uuid = String(g.uuid || ""); if (!/^[A-Za-z0-9:_=.-]{8,4000}$/.test(uuid)) return cevap(res, 400, { hata: "Taslak seçilmedi." });
    const k = taslakOku(m, uuid);
    if (k && k.form) return cevap(res, 200, { kaynak: "program", form: k.form, tarih: k.tarih || "", belgeNo: k.belgeNo || "", epostaGonder: !!k.epostaGonder });
    const v = await istemci(m).faturaVerisi(uuid, g.onayli ? "Onaylandı" : "Onaylanmadı"); // onayli: GİB listesindeki kesilmiş faturayı tekrarlamak için
    if (g.onayli && !(v.kalemler || []).length) return cevap(res, 400, { hata: "Faturanın satırları GİB’den okunamadı; Yeni fatura ekranından elle girin." });
    return cevap(res, 200, { kaynak: "gib", form: gib.taslakFormu(v), tarih: v.tarih || "", uyari: "Taslak GİB’den okundu (bu programdan açılmamış ya da sunucu yeniden başlamış). Açıklama, not, alıcı e-postası ve özel matrah gibi alanları kontrol edin." });
  }
  if (yol === "/api/fatura-veri") {
    if (!/^[A-Za-z0-9:_=.-]{8,4000}$/.test(String(g.uuid || ""))) return cevap(res, 400, { hata: "Fatura seçilmedi." });
    return cevap(res, 200, await istemci(m).faturaVerisi(g.uuid, g.onay));
  }
  if (yol === "/api/fatura-zip") { /* XML + HTML ZIP'i (indirme / paylaşma için, base64) */
    if (!/^[A-Za-z0-9:_=.-]{8,4000}$/.test(String(g.uuid || ""))) return cevap(res, 400, { hata: "Fatura seçilmedi." });
    const f = await istemci(m).faturaDosyalari(g.uuid, "Onaylandı"), ad = String(g.ad || "belge").replace(/[^\w.-]+/g, "_"), dosyalar = [];
    if (f.xml) dosyalar.push({ ad: ad + ".xml", veri: f.xml }); if (f.html) dosyalar.push({ ad: ad + ".html", veri: f.html });
    const z = gib.zipYaz(dosyalar); if (z.length > 8e6) return cevap(res, 400, { hata: "Fatura dosyaları çok büyük." });
    gunluk(o, mid, "Fatura XML+HTML (ZIP) alındı", ad); return cevap(res, 200, { ad: "fatura-" + ad + ".zip", zip: z.toString("base64"), xml: !!f.xml, html: !!f.html });
  }
  if (yol === "/api/gorunum") {
    if (!/^[A-Za-z0-9:_=.-]{8,4000}$/.test(String(g.uuid || ""))) return cevap(res, 400, { hata: "Fatura seçilmedi." });
    const t0 = Date.now(); let html;
    try { html = await istemci(m).faturaHtml(g.uuid, g.onay); } finally { console.log("fatura görünümü: " + (Date.now() - t0) + " ms"); } // yalnız süre (teşhis); içerik yazılmaz
    return cevap(res, 200, { html });
  }
  cevap(res, 404, { hata: "Bulunamadı." });
}

const SAYFA = path.join(__dirname, "public", "index.html");
http.createServer((req, res) => {
  const yol = req.url.split("?")[0];
  if (yol === "/saglik") { res.writeHead(200, { "content-type": "text/plain", "cache-control": "no-store" }); return res.end("ok"); } /* uyanık tutma / sağlık denetimi: veriye dokunmaz */
  if (yol.startsWith("/api/")) return api(req, res, yol).catch((e) => { console.error(e.message); cevap(res, HATA403.test(e.message) ? 403 : 500, { hata: hataBilgi(e) }); });
  const STATIK = { "/manifest.webmanifest": "application/manifest+json", "/sw.js": "text/javascript; charset=utf-8", "/html2canvas.min.js": "text/javascript; charset=utf-8", "/ikon.svg": "image/svg+xml", "/ikon-180.png": "image/png", "/ikon-192.png": "image/png", "/ikon-512.png": "image/png" };
  /* iPhone/iPad: COOP başlığı gönderilmez (ana ekran uygulamasında güvenlik başlığı sorunlarından kaçınmak için). */
  const ios = /iPhone|iPad|iPod/.test(req.headers["user-agent"] || "");
  if (ios) { const yaz = res.writeHead.bind(res); res.writeHead = (k, h) => { if (h && !Array.isArray(h)) delete h["cross-origin-opener-policy"]; return yaz(k, h); }; }
  /* iPhone (iOS 18) tam ekran ana ekran kipinde yazı alanları çalışmadı: varsayılan olarak kısayol Safari'de açılır. Denemek için adresin sonuna ?tam=1 eklenir. */
  const tam = ios && /[?&]tam=1\b/.test(req.url);
  if (yol === "/manifest.webmanifest" && ios) {
    let m = fs.readFileSync(path.join(__dirname, "public", yol), "utf8");
    m = tam ? m.replace('"start_url": "/"', '"start_url": "/?tam=1"') : m.replace('"display": "standalone"', '"display": "browser"');
    res.writeHead(200, Object.assign({ "content-type": STATIK[yol], "cache-control": "no-cache", vary: "User-Agent" }, GUV)); return res.end(m);
  }
  if (yol === "/manifest.webmanifest") { res.writeHead(200, Object.assign({ "content-type": STATIK[yol], "cache-control": "no-cache", vary: "User-Agent" }, GUV)); return fs.createReadStream(path.join(__dirname, "public", yol)).pipe(res); } // iOS'a giden "browser" sürümüyle karışmasın
  if (STATIK[yol]) { res.writeHead(200, Object.assign({ "content-type": STATIK[yol], "cache-control": yol === "/sw.js" ? "no-cache" : "public, max-age=86400" }, GUV)); return fs.createReadStream(path.join(__dirname, "public", yol)).pipe(res); }
  if (yol === "/" || yol === "/index.html") { let h = fs.readFileSync(SAYFA, "utf8");
    if (ios && !tam) h = h.replace(/<meta name="(apple-)?mobile-web-app-capable"[^>]*>\n?/g, "");
    if (tam) h = h.replace('href="/manifest.webmanifest"', 'href="/manifest.webmanifest?tam=1"');
    res.writeHead(200, Object.assign({ "content-type": "text/html; charset=utf-8", "cache-control": "no-store", vary: "User-Agent" }, GUV)); return res.end(h); }
  res.writeHead(404); res.end("Bulunamadı");
}).on("error", (e) => { console.error(e.code === "EADDRINUSE" ? "HATA: " + PORT + " numaralı kapı dolu; eski program hâlâ çalışıyor. Eski siyah pencereyi kapatın ve yeniden başlatın." : e.message); process.exit(1); }).listen(PORT, HOST, () => console.log(`Fatura Portalı ${SURUM}: http://${HOST}:${PORT}` + (gib.MOCK ? "  (SAHTE GİB — gerçek fatura kesilmez)" : "")));
