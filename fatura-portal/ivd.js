/* Dijital Vergi Dairesi (dijital.gib.gov.tr) istemcisi: borç durumu, e-Tebligat, gelen (alıcı) e-Arşiv faturaları.
 *
 * Giriş yarı otomatiktir: portalın "Doğrulama Kodu" resmi alınır (captcha), kullanıcı kodu yazar, sonra kayıtlı kullanıcı kodu/şifre ile giriş yapılır.
 * DİKKAT: GİB'in resmî bir API'si yoktur; adresler portalın herkese açık arayüz kodundan okunmuştur ve değişebilir. Bu yüzden her yanıtın
 * "şekli" (anahtarlar ve türler, değerler maskeli) tanı için ayrıca üretilir. Giriş başarısızsa sunucu tarafında bekleme uygulanır (kod kilitlenmesin). */
"use strict";
const crypto = require("crypto");
const sgkYardim = require("./sgk.js");
const { fisDevir, pdfMetni, geciciKarOku, muhtasarKiraOku } = require("./pdfmetin.js");

const MOCK = process.env.GIB_MOCK === "1";
const GW = "https://dijital.gib.gov.tr/apigateway";

/* değerleri maskeleyip yalnız yapıyı gösterir (paylaşılabilir tanı): metin -> <metin n>, sayı -> <sayı>, tarih benzeri -> <tarih> */
function sekil(v, d = 0) {
  if (v === null || v === undefined) return null;
  if (Array.isArray(v)) return d > 4 ? "[...]" : v.length ? ["(" + v.length + " öğe)", sekil(v[0], d + 1)] : [];
  if (typeof v === "object") { if (d > 4) return "{...}"; const o = {}; for (const k of Object.keys(v).slice(0, 40)) o[k] = sekil(v[k], d + 1); return o; }
  if (typeof v === "number") return "<sayı>";
  if (typeof v === "boolean") return "<doğru/yanlış>";
  const t = String(v);
  if (/^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}|^\d{4}-\d{2}-\d{2}/.test(t)) return "<tarih>";
  if (/^-?[\d.,]+$/.test(t)) return "<sayı-metin>";
  return "<metin " + t.length + ">";
}
/* yanıttaki nesne dizilerini düz kayıtlara çevirir (arayüz, anahtarları bilmeden gösterebilsin) */
function kayitlar(veri) {
  const out = [];
  const duz = (o) => { const r = {}; for (const [k, v] of Object.entries(o || {})) { if (v === null || v === undefined || v === "") continue; if (Array.isArray(v)) { if (v.length && typeof v[0] !== "object") r[k] = v.join(", ").slice(0, 200); } else if (typeof v === "object") { for (const [k2, v2] of Object.entries(v)) if (v2 !== null && v2 !== undefined && v2 !== "" && typeof v2 !== "object") r[k + "." + k2] = v2; } else r[k] = v; } return r; };
  const gez = (v, d) => {
    if (d > 4 || v === null || v === undefined) return;
    if (Array.isArray(v)) { if (v.length && typeof v[0] === "object") v.slice(0, 500).forEach((x) => out.push(duz(x))); else v.slice(0, 500).forEach((x) => out.push({ değer: x })); return; }
    if (typeof v === "object") { let dizi = false; for (const x of Object.values(v)) if (Array.isArray(x) && x.length) { dizi = true; gez(x, d + 1); } if (!dizi) { const f = duz(v); if (Object.keys(f).length) out.push(f); } }
  };
  gez(veri, 0);
  return out.slice(0, 500);
}

/* GİB tarihleri Türkiye saatine göre ister; sunucu UTC olabilir (gece yarısından sonra bir gün geride kalır) */
const trTarih = (gunOnce) => { const d = new Date(Date.now() - (gunOnce || 0) * 864e5); return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Istanbul", year: "numeric", month: "2-digit", day: "2-digit" }).format(d); }; // YYYY-MM-DD
const trTarih8 = (gunOnce) => trTarih(gunOnce).replace(/-/g, "");

const sayiya = (v) => { const n = Number(String(v === null || v === undefined ? "" : v).replace(",", ".")); return Number.isFinite(n) ? n : 0; };
const yuvarla = (n) => Math.round(n * 100) / 100;
/* borç özeti + borç satırları -> arayüzün çizdiği yapı: { ozetKart: { gecmis, gecmemis, toplam: { toplam, asil, gz, adet }, zaman }, kayitlar } */
function borcDuzenle(ozet, liste) {
  const bugun = trTarih();
  const tarih = (t) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(t || "")) || /^(\d{2})[./](\d{2})[./](\d{4})/.exec(String(t || "")); if (!m) return ""; return m[1].length === 4 ? m[1] + "-" + m[2] + "-" + m[3] : m[3] + "-" + m[2] + "-" + m[1]; };
  const satirlar = ((liste && liste.borclar) || []).map((b) => {
    const v = tarih(b.vadeTarihi), gecmis = !!v && v < bugun;
    const r = { vergiTuru: b.vergiTuru || b.vergiAdi || "", donem: b.donem, vadeTarihi: b.vadeTarihi, durum: v ? (gecmis ? "Vadesi geçmiş" : "Vadesi gelmemiş") : "", asilBorc: sayiya(b.asilBorc), gecikmeZammi: sayiya(b.gecikmeZammi), toplam: sayiya(b.toplam), belgeNo: b.belgeNo, vdAdi: b.vdAdi };
    Object.defineProperty(r, "_gecmis", { value: gecmis, enumerable: false });
    return r;
  }).sort((a, b) => (tarih(a.vadeTarihi) || "9").localeCompare(tarih(b.vadeTarihi) || "9"));
  const kart = (adet, toplam, gz, vab) => ({ toplam: yuvarla(toplam), asil: yuvarla(vab), gz: yuvarla(gz), adet });
  const ob = (ozet && ozet.ozetBilgi) || [];
  const bul = (re, ters) => ob.find((x) => { const t = String(x.tipAciklama || "").toLocaleLowerCase("tr-TR"); return re.test(t) && !(ters && ters.test(t)); });
  const gG = bul(/geçmiş/, /geçmemiş/), gM = bul(/geçmemiş/), gT = bul(/toplam/);
  const topla = (x) => x ? { toplam: sayiya(x.toplam), gz: sayiya(x.toplamGzSum), vab: sayiya(x.toplamVabSum) } : null;
  const g1 = topla(gG), g2 = topla(gM), g3 = topla(gT);
  const hesap = (f) => satirlar.filter(f).reduce((a, r) => ({ toplam: a.toplam + r.toplam, gz: a.gz + r.gecikmeZammi, vab: a.vab + r.asilBorc }), { toplam: 0, gz: 0, vab: 0 });
  const h1 = hesap((r) => r._gecmis), h2 = hesap((r) => !r._gecmis);
  const A = g1 || h1, B = g2 || h2;
  const T = g3 || { toplam: A.toplam + B.toplam, gz: A.gz + B.gz, vab: A.vab + B.vab };
  return { ozetKart: { gecmis: kart(satirlar.filter((r) => r._gecmis).length, A.toplam, A.gz, A.vab), gecmemis: kart(satirlar.filter((r) => !r._gecmis).length, B.toplam, B.gz, B.vab), toplam: kart(satirlar.length, T.toplam, T.gz, T.vab), zaman: (ozet && ozet.hesaplamaZamani) || "" }, kayitlar: satirlar.map((r) => Object.assign({}, r, { _gecmis: r._gecmis })) };
}

/* Yıllık gelir vergisi beyannamesinde "Verilen Ek": Bilanço / Gelir Tablosu (bilanço esası: mizan) ya da Hesap Özeti (işletme hesabı: mizan yok) */
function bynEk(metin) {
  const t = String(metin || "").replace(/\s+/g, " ").toLocaleUpperCase("tr-TR").replace(/İ/g, "I"), tur = (x) => (/HESAP\s*[ÖO]ZET[İI]?/.test(x) ? "hesapozeti" : /B[İI]LAN[ÇC]O|GEL[İI]R\s*TABLOSU/.test(x) ? "bilanco" : "");
  const i = t.search(/VER[İI]LEN\s*EK/); if (i >= 0) { const w = t.slice(i, i + 500), r = tur(w); if (r) return r; }
  return tur(t);
}
/* Beyanname PDF metninden veriliş (onay / kabul) zamanı: "ONAY ZAMANI : 26.10.2026 14:23:11" gibi; etiket bulunamazsa metindeki en geç tarih-saat */
function bynVerilis(metin) {
  const t = String(metin || "").replace(/\s+/g, " "), iso = (g, a, y, s, d, sn) => y + "-" + a + "-" + g + (s ? " " + s + ":" + (d || "00") + ":" + (sn || "00") : "");
  const et = /(onay|kabul|g[öo]nderi[lm]\w*|veril[iı][şs]|tahakkuk)\s*(zaman[ıi]|tarih[iı]?)\s*[:\-]?\s*(\d{2})[./](\d{2})[./](\d{4})(?:[^\d]{1,4}(\d{2})[:.](\d{2})(?:[:.](\d{2}))?)?/i.exec(t);
  if (et) return { zaman: iso(et[3], et[4], et[5], et[6], et[7], et[8]), kaynak: "etiket" };
  const ts = [...t.matchAll(/(\d{2})[./](\d{2})[./](\d{4})[^\d]{1,4}(\d{2}):(\d{2})(?::(\d{2}))?/g)].map((m) => iso(m[1], m[2], m[3], m[4], m[5], m[6])).sort();
  if (ts.length) return { zaman: ts[ts.length - 1], kaynak: "tarih-saat" };
  return { zaman: "", kaynak: "" };
}
const LIMIT = (e) => /istek\s*limit|limiti\s*a[şs]/i.test(String((e && e.message) || e || ""));
/* GİB girişi kabul edip servislere izin vermeyebilir ("Servis isteği atmak için yetkiniz bulunmamaktadır"): bu "kayıt yok" DEĞİLDİR, sonuç boş sayılmaz */
const YETKISIZ = /yetki(niz|si|li)?\s+(bulunm|yok|de[ğg]il)/i;
const bekle = (ms) => new Promise((r) => setTimeout(r, ms));
class Ivd {
  /* GİB "Servis İstek Limiti": yalnız çok istekli liste sorgularında (tahakkuk) art arda hızlı istekleri seyrelt */
  async arala(ms) { const bos = ms - (Date.now() - (this._sonIstek || 0)); this._sonIstek = Date.now() + Math.max(0, bos); if (bos > 0) await bekle(bos); }
  constructor(kullanici, sifre) { this.k = kullanici; this.s = sifre; this.token = null; this.cid = null; }
  get girildi() { return !!this.token; }
  async istek(yontem, url, govde, bearer, ek) {
    const baslik = { accept: "application/json, text/plain, */*", "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36", origin: "https://dijital.gib.gov.tr", referer: "https://dijital.gib.gov.tr/portal/" };
    const form = typeof FormData !== "undefined" && govde instanceof FormData;
    if (govde !== undefined && !form) baslik["content-type"] = "application/json";
    if (bearer && this.token) baslik.authorization = "Bearer " + this.token;
    if (ek) Object.assign(baslik, ek);
    let r;
    try { r = await fetch(url, { method: yontem, headers: baslik, body: govde === undefined ? undefined : form ? govde : JSON.stringify(govde), signal: AbortSignal.timeout(25000) }); }
    catch (e) { throw new Error(e && (e.name === "TimeoutError" || e.name === "AbortError") ? "Dijital Vergi Dairesi 25 saniyede yanıt vermedi (zaman aşımı)." : "Dijital Vergi Dairesi'ne ulaşılamadı: " + e.message); }
    const t = await r.text(); let y = null; try { y = JSON.parse(t); } catch (e) { /* JSON değil */ }
    if (r.status === 401 || r.status === 403) { this.token = null; const e = new Error("Dijital Vergi Dairesi oturumu kapandı; doğrulama koduyla yeniden bağlanın."); e.oturum = true; throw e; }
    if (y && YETKISIZ.test(this.mesajMetni(y))) {
      if (!this.yetkiYazildi) { this.yetkiYazildi = true; console.log("Dijital VD yetki reddi: " + new URL(url).pathname + " · giriş yanıtı alanları: " + (this.girisAlan || "-")); }
      const e = new Error("GİB girişi kabul etti ama bu kullanıcıya bilgi vermedi: “" + String(this.mesajMetni(y)).slice(0, 120) + "” Aynı kullanıcı kodu ve şifreyle dijital.gib.gov.tr’ye girip kontrol edin; orada uyarı, onay ya da şifre değiştirme isteği olabilir."); e.yetki = true; throw e;
    }
    if (!r.ok || y === null) {
      const msj = y ? this.mesajMetni(y) : "";
      if (/hesaplan/i.test(msj)) { const e = new Error(msj); e.hesap = true; throw e; }
      if (/bulunmamaktad[ıi]r|bulunamad[ıi]|kay[ıi]t yok/i.test(msj)) { const e = new Error(msj); e.bos = true; throw e; }
      throw new Error("Dijital Vergi Dairesi " + (msj ? "hatası: " + msj : "beklenmeyen yanıt verdi (HTTP " + r.status + ", " + (/^\s*</.test(t) ? "HTML sayfa" : "JSON değil") + ")") + ".");
    }
    return y;
  }
  mesajMetni(y) {
    const l = (y && (y.messages || y.mesajlar)) || [];
    const m = (Array.isArray(l) ? l : []).map((x) => (x && (x.text || x.message)) || (typeof x === "string" ? x : "")).filter(Boolean).join(" | ");
    return m || (y && (y.errorMessage || y.message || y.error || y.hata)) || "";
  }
  /* doğrulama kodu resmi: { resim (data URI), cid } */
  async captcha() {
    const y = await this.istek("GET", GW + "/captcha/getnewcaptcha");
    if (!y || !y.captchaImgBase64 || !y.cid) throw new Error("Dijital Vergi Dairesi doğrulama kodu resmini vermedi.");
    this.cid = y.cid;
    return { resim: /^data:/.test(y.captchaImgBase64) ? y.captchaImgBase64 : "data:image/png;base64," + y.captchaImgBase64 };
  }
  async giris(dk) {
    if (!this.cid) throw new Error("Önce doğrulama kodu resmini isteyin.");
    const cid = this.cid; this.cid = null; // kod tek kullanımlık
    const y = await this.istek("POST", GW + "/auth/tdvd/login", { userid: this.k, sifre: this.s, dk: String(dk || "").trim(), imageId: cid });
    if (!y || !y.token) {
      const m = this.mesajMetni(y);
      const e = new Error("Dijital Vergi Dairesi girişi başarısız" + (m ? ": " + String(m).slice(0, 200) : " (kod/şifre kabul edilmedi ya da ek doğrulama istendi)") + ".");
      e.giris = true; e.anahtarlar = y && typeof y === "object" ? Object.keys(y).slice(0, 15) : []; throw e;
    }
    this.token = y.token; this.yetkiYazildi = false;
    this.girisAlan = Object.keys(y).slice(0, 25).map((k) => k + (typeof y[k] === "boolean" ? "=" + y[k] : y[k] == null ? "=boş" : "")).join(", "); /* yalnız alan adları ve evet/hayır değerleri; kimlik, şifre, jeton yazılmaz */
  }
  async cikis() {
    const t = this.token; this.token = null; this.cid = null; if (!t) return;
    try { await this.istek("POST", GW + "/auth/tdvd/logout", {}, true); } catch (e) { /* önemli değil */ }
  }
  /* tablo bileşeninin gövdesi */
  tablo(veri, sayfaBoyu, sira) { return { meta: { pagination: { pageNo: 1, pageSize: sayfaBoyu || 100 }, sortFieldName: sira && sira.alan, sortType: sira && sira.yon, filters: [] }, data: veri || {} }; }
  /* portal "borcunuz hesaplanıyor" uyarısı verebilir; kendi arayüzü de birkaç kez yeniden dener */
  async borc() {
    const hesapUyari = (y) => /hesaplan/i.test(this.mesajMetni(y) || "");
    let ozet = null;
    for (let n = 0; n < 6; n++) {
      try { ozet = await this.istek("POST", GW + "/payment/api/debtinformation-homepage-summary/false", { meta: { filters: [], pagination: { pageNo: 1, pageSize: 50 } } }, true); if (!hesapUyari(ozet)) break; }
      catch (e) { if (!e.hesap) throw e; if (n === 5) throw new Error("GİB borç tutarını hâlâ hesaplıyor; bir dakika sonra tekrar Sorgula'ya basın."); }
      await new Promise((r) => setTimeout(r, 3500));
    }
    let liste = null, listeHata = "";
    try { liste = await this.istek("POST", GW + "/payment/api/debtinformation/1", this.tablo({}, 100, { alan: "vdAdi", yon: "ASC" }), true); }
    catch (e) { if (e.oturum) throw e; listeHata = e.message; }
    const o = ozet && (ozet.data || ozet);
    return Object.assign(borcDuzenle(o, liste && (liste.data || liste)), { sekil: { ozet: sekil(ozet), liste: liste ? sekil(liste) : listeHata } });
  }
  async tebligat() {
    let say = null; try { say = await this.istek("GET", GW + "/etebligat/etebligat/tebligat-sayilari", undefined, true); } catch (e) { if (e.oturum) throw e; }
    const liste = await this.istek("POST", GW + "/etebligat/etebligat/tebligat-listele", this.tablo({}, 100, { alan: "tebligTarihi", yon: "DESC" }), true);
    const dizi = liste && liste.data && Array.isArray(liste.data.tebligatDtoList) ? liste.data.tebligatDtoList : null;
    const toplam = liste && liste.data && liste.data.count;
    const sy = say ? kayitlar(say.data || say)[0] || null : null;
    return { kayitlar: dizi ? kayitlar(dizi) : kayitlar(liste), say: sy, toplam, sekil: { sayilar: sekil(say), liste: dizi ? sekil(dizi) : sekil(liste) } };
  }
  /* tebligat belgesi: önce belge/ek listesi, sonra seçilen belgenin dosyası (portalın "Görüntüle" akışı) */
  async belgeListe(p) {
    const y = await this.istek("POST", GW + "/etebligat/etebligat/belge-ek-listele", { tebligId: p.tebligId, tebligSecureId: p.tebligSecureId }, true);
    const d = y && (y.tebligBelge || y.ekler ? y : y.data) || {};
    const hepsi = []; if (d.tebligBelge) hepsi.push(Object.assign({}, d.tebligBelge, { ek: false })); (d.ekler || []).forEach((e) => hepsi.push(Object.assign({}, e, { ek: true })));
    this.belgeler = hepsi.map((b) => ({ id: b.id, secureId: b.secureId, belgeTip: b.belgeTip, uzanti: b.uzanti, adi: b.adi, tarafId: p.tarafId, tarafSecureId: p.tarafSecureId }));
    return { belgeler: hepsi.map((b, n) => ({ n, ad: b.adi || "Belge", uzanti: b.uzanti || "", ek: b.ek })), sekil: sekil(y) };
  }
  async belgeIndir(n) {
    const b = (this.belgeler || [])[n]; if (!b) throw new Error("Belge bulunamadı; tebligatı yeniden açın.");
    const y = await this.istek("POST", GW + "/etebligat/etebligat/belge-getir", { data: { id: b.id, secureId: b.secureId, belgeTip: b.belgeTip, tarafId: b.tarafId, tarafSecureId: b.tarafSecureId, uzanti: b.uzanti, belgeAdi: b.adi } }, true);
    return this.dosyaCek(y, b.adi, b.uzanti);
  }
  /* GİB'in verdiği reportLink'ten dosyayı indirir; yalnız *.gib.gov.tr adreslerine gider, yalnız PDF/resim satır içi açılır */
  async dosyaCek(y, adi, uzanti) {
    const baglanti = y && (y.reportLink || (y.data && y.data.reportLink)); if (!baglanti) throw new Error("GİB belge bağlantısı vermedi.");
    const url = /^https?:\/\//i.test(baglanti) ? baglanti : "https://dijital.gib.gov.tr" + (baglanti.startsWith("/") ? "" : "/") + baglanti;
    let u; try { u = new URL(url); } catch (e) { throw new Error("GİB belge bağlantısı geçersiz."); }
    if (u.protocol !== "https:" || !/(^|\.)gib\.gov\.tr$/i.test(u.hostname)) throw new Error("GİB belge bağlantısı beklenmeyen bir adrese işaret ediyor; açılmadı.");
    let r = await fetch(u, { signal: AbortSignal.timeout(30000), redirect: "follow" });
    if ((r.status === 401 || r.status === 403) && this.token) r = await fetch(u, { headers: { authorization: "Bearer " + this.token }, signal: AbortSignal.timeout(30000), redirect: "follow" });
    if (!r.ok) throw new Error("Belge indirilemedi (HTTP " + r.status + ").");
    const veri = Buffer.from(await r.arrayBuffer()); if (veri.length > 25e6) throw new Error("Belge çok büyük.");
    const ut = (r.headers.get("content-type") || "").toLowerCase(), uz = String(uzanti || "").toLowerCase().replace(/^\./, "");
    const pdf = /pdf/.test(ut) || uz === "pdf" || veri.slice(0, 4).toString() === "%PDF";
    const resim = !pdf && (/^image\/(png|jpe?g|gif)/.test(ut) ? ut.split(";")[0] : { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif" }[uz]);
    const ad = String(adi || "belge").replace(/[\\/:*?"<>|\r\n]+/g, " ").trim(); const adUz = uz && !ad.toLowerCase().endsWith("." + uz) ? ad + "." + uz : ad;
    return { veri, tur: pdf ? "application/pdf" : resim || "application/octet-stream", satir: !!(pdf || resim), ad: adUz };
  }
  /* e-Vergi Levhası: yıla göre liste, onay koduyla Türkçe/İngilizce PDF */
  async levhaListe(yil) {
    const y = await this.istek("POST", GW + "/api/eVergi-levhasi/eVergi-levhasi-listele", this.tablo({ donem: String(yil) }, 50), true);
    const dizi = (y && (Array.isArray(y.data) ? y.data : y.data && Array.isArray(y.data.data) ? y.data.data : [])) || [];
    this.levhalar = dizi.map((d) => ({ vergiDairesi: d.vergiDairesi || "", vergiTuru: d.vergiTuru || "", onayKodu: d.onayKodu || "", onayZamani: d.onayZamani || "" }));
    return { yil: Number(yil), levhalar: this.levhalar.map((d, n) => Object.assign({ n }, d)), sekil: sekil(y) };
  }
  async levhaIndir(n, dil, vkn) {
    const l = (this.levhalar || [])[n]; if (!l || !l.onayKodu) throw new Error("Vergi levhası bulunamadı; listeyi yenileyin.");
    const y = await this.istek("POST", GW + "/api/eVergi-levhasi/eVergi-levhasi-dogrula-pdf-diger", { data: { dogrulanacakTcknVkn: String(vkn || ""), dogrulanacakOnayKodu: l.onayKodu, belgeDili: dil === "en" ? "en" : "tr" } }, true);
    return this.dosyaCek(y, "e-vergi-levhasi-" + l.onayKodu + (dil === "en" ? "-en" : ""), "pdf");
  }
  /* Borç durum yazısı ("borcu yoktur" yazısı): portalda resmî bir talep (dilekçe) olarak verilir, vergi dairesi cevaplayınca PDF görüntülenir */
  async yaziListe() {
    const y = await this.istek("POST", GW + "/api/dilekce/dilekceSorgula", this.tablo({ body: { baslangicTarihi: trTarih8(89), bitisTarihi: trTarih8(0) } }, 50, { alan: "talepZamani", yon: "DESC" }), true);
    const dizi = (y && (y.mukellefiyetGonderilmisDilekcelerListeDTOList || (y.data && y.data.mukellefiyetGonderilmisDilekcelerListeDTOList))) || [];
    this.yazilar = dizi.map((d) => ({ id: d.dilekceId, secureId: d.secureId, ad: d.ad, talep: d.talepZamani, cevap: d.cevapZamani, durum: d.durum, eposta: d.eposta }));
    return { yazilar: this.yazilar.map((d, n) => ({ n, ad: d.ad, talep: d.talep, cevap: d.cevap, durum: d.durum, eposta: d.eposta })), sekil: sekil(y) };
  }
  async yaziIste(p) {
    const y = await this.istek("POST", GW + "/api/dilekce/dilekceKaydet", { eposta: p.eposta, baslangicTarihi: null, bitisTarihi: trTarih8(0), talepNedeni: p.neden, verilecekKurum: p.kurum, digerKurum: p.digerKurum || "", yazininHazirlanacagiTarih: "0" }, true);
    const mesajlar = (y && y.messages) || [], basari = mesajlar.some((m) => m && m.type === "SUCCESS");
    if (!basari) throw new Error("Talep alınmadı" + (this.mesajMetni(y) ? ": " + String(this.mesajMetni(y)).slice(0, 200) : " (GİB başarı yanıtı vermedi)") + ".");
    return { tamam: true, mesaj: mesajlar.filter((m) => m && m.text).map((m) => m.text).join(" ") || "Talebiniz işleme alındı.", sekil: sekil(y) };
  }
  /* ---- e-Tebligat bildirim bilgileri (e-posta ve cep telefonu): okuma, yeni numaraya SMS kodu, güncelleme ----
   * Portal: GET /etebligat/gercek-tuzel-aktivasyon-sorgula (kayıtlı bilgiler), GET /sms/send-sms-with-no?tcknVkn=&telNo=&islemTuru=10,
   * POST /etebligat/gercek-iletisim-guncelle { cepTelefonu, cepTelefonu2, eposta, eposta2, smsKod, type:"UPDATE" }; başarıda data.guncelleme === "1" */
  async tebligatIletisim() {
    const m = (v) => (v === undefined || v === null ? "" : String(v)), bul = [];
    const tara = (d, de) => { if (!d || de > 7 || bul.length > 10) return; if (Array.isArray(d)) { d.forEach((x) => tara(x, de + 1)); return; } if (typeof d !== "object") return; if ("cepTelefonu" in d || "eposta" in d) { bul.push(d); return; } Object.values(d).forEach((x) => tara(x, de + 1)); };
    let y = null; for (const yol of ["/gercek-tuzel-aktivasyon-sorgula", "/aktivasyon-sorgula"]) { try { y = await this.istek("GET", GW + "/etebligat/etebligat" + yol, undefined, true); tara(y, 0); if (bul.length) break; } catch (e) { if (e.oturum) throw e; if (yol === "/aktivasyon-sorgula") throw e; } }
    this.tebIletisim = bul.map((d) => ({ tckn: m(d.tckn), vkn: m(d.vkn), unvan: m(d.unvan || d.adSoyad), cep1: m(d.cepTelefonu), cep2: m(d.cepTelefonu2), ep1: m(d.eposta), ep2: m(d.eposta2) }));
    return { kayitlar: this.tebIletisim.map((d, n) => Object.assign({ n, guncellenebilir: !!d.tckn }, d)), sekil: sekil(y) };
  }
  async tebligatIletisimKodIste(n, tel) {
    const k = (this.tebIletisim || [])[n]; if (!k) throw new Error("Kayıt bulunamadı; bilgileri yeniden okuyun.");
    const kimlik = k.vkn || k.tckn; if (!/^\d{10,11}$/.test(String(kimlik))) throw new Error("Mükellefin VKN/TCKN bilgisi eksik.");
    if (!/^05\d{9}$/.test(String(tel))) throw new Error("Cep telefonunu 05XX XXX XX XX biçiminde yazın.");
    const y = await this.istek("GET", GW + "/api/sms/send-sms-with-no?tcknVkn=" + kimlik + "&telNo=" + String(tel).slice(1) + "&islemTuru=10", undefined, true);
    const hata = ((y && y.messages) || []).find((x) => x && x.type === "ERROR"); if (hata) throw new Error("SMS gönderilemedi: " + String(hata.text || hata.code || "").slice(0, 200));
    return { tamam: true, mesaj: this.mesajMetni(y) || "Onay kodu yeni numaraya gönderildi.", sekil: sekil(y) };
  }
  async tebligatIletisimGuncelle(n, p) {
    const k = (this.tebIletisim || [])[n]; if (!k) throw new Error("Kayıt bulunamadı; bilgileri yeniden okuyun."); if (!k.tckn) throw new Error("Tüzel kişi (şirket) kayıtları bu ekrandan güncellenemez.");
    const bicim = (t) => (t && /^0/.test(k.cep1 || "0") ? t : String(t || "").replace(/^0/, "")); /* portal numarayı kayıtlı biçimde (başında 0 olsun/olmasın) tutar */
    const y = await this.istek("POST", GW + "/etebligat/etebligat/gercek-iletisim-guncelle", { cepTelefonu: bicim(p.cep1), cepTelefonu2: p.cep2 ? bicim(p.cep2) : "", eposta: p.ep1, eposta2: p.ep2 || "", smsKod: p.kod, type: "UPDATE" }, true);
    const d = (y && y.data) || {}, hata = ((y && y.messages) || []).filter((x) => x && x.type === "ERROR").map((x) => x.text).join(" ");
    if (String(d.guncelleme) !== "1") throw new Error("Bilgiler güncellenmedi" + (hata ? ": " + hata.slice(0, 200) : " (GİB onay vermedi; SMS kodunu kontrol edin)") + ".");
    Object.assign(k, { cep1: p.cep1, cep2: p.cep2 || "", ep1: p.ep1, ep2: p.ep2 || "" });
    return { tamam: true, mesaj: this.mesajMetni(y) || "e-Tebligat bildirim bilgileriniz güncellendi.", sekil: sekil(y) };
  }
  /* ---- Beyannameler (İnternet Vergi Dairesi · Mükellef Dosyası → Beyannameler) ----
   * Portal akışı: /intvrg_server/dispatch komutu beyannameIslemleri_beyannameSorgulaSorgu, jp { vkn:{vkn}, basDonem:{ay,yil}, bitDonem:{ay,yil} };
   * yanıt data.beyanname.beyanname[] { beyanname_turu, donem "YYYYAAYYYYAA", aciklama, kaynak, beyoid }.
   * PDF: /intvrg_server/goruntuleme?cmd=IMAJ&subcmd=BEYANNAMEGORUNTULE&beyannameOid=…&USERID=&inline=true&goruntuTip=1&token=… */
  async intvrgOturum() {
    const o = this.intvrgOt; if (o && Date.now() - o.zaman < 4 * 60e3) return o;
    let gr; try { gr = await this.sideGiris("intvrg"); } catch (e) { if (e.oturum || e.yetki) throw e; throw new Error("İnternet Vergi Dairesi bağlantısı kurulamadı: " + String(e.message).slice(0, 120)); }
    const hedef = gr.y.redirectUrl, u = new URL(hedef), token = u.searchParams.get("token") || ""; if (!token) throw new Error("İnternet Vergi Dairesi oturum anahtarı vermedi.");
    await this.gibGit(hedef);
    return (this.intvrgOt = { hedef, origin: u.origin, token, zaman: Date.now() });
  }
  async intvrgCagir(cmd, jp) {
    const o = await this.intvrgOturum();
    const r = await this.gibGit(o.origin + "/intvrg_server/dispatch", "cmd=" + cmd + "&callid=" + Date.now().toString(36) + "-1&token=" + encodeURIComponent(o.token) + "&jp=" + encodeURIComponent(JSON.stringify(jp)), o.hedef);
    let j; try { j = JSON.parse(r.metin); } catch (e) { this.intvrgOt = null; throw new Error("İnternet Vergi Dairesi beklenmeyen bir yanıt verdi."); }
    if (j && j.error && String(j.error) !== "0") { const m = ((j.messages || []).map((x) => x && x.text).filter(Boolean).join(" ")).slice(0, 200); this.intvrgOt = null; throw new Error(m || "İnternet Vergi Dairesi hatası."); }
    return j;
  }
  async beyannameListe(bas, bit, vknIpucu, ekle) { /* ekle: önceki listeye eklenir, n numaraları çakışmaz (banka evrakı gibi birden çok aralık için) */
    const ay = (t) => /^\d{4}-(0[1-9]|1[0-2])$/.test(t || ""); if (!ay(bas) || !ay(bit)) throw new Error("Başlangıç ve bitiş ayını seçin."); if (bas > bit) throw new Error("Bitiş ayı başlangıçtan önce olamaz.");
    const [by, bm] = bas.split("-"), [ey, em] = bit.split("-"), m = (v) => (v === undefined || v === null ? "" : String(v));
    const anah = bas + "|" + bit;
    if (!ekle) this._bynOnbellek = new Map();
    const onb = ekle && this._bynOnbellek && this._bynOnbellek.get(anah); if (onb && Date.now() - onb.zaman < 15 * 60e3) return onb.sonuc;
    let od = this._oturumBilgi && Date.now() - this._oturumBilgi.zaman < 30 * 60e3 ? this._oturumBilgi.od : null;
    if (!od) { const oz = await this.intvrgCagir("userSessionService_getUserSessionInfo", { token: (await this.intvrgOturum()).token, rfDataInfo: [] }); od = (oz && oz.data && typeof oz.data === "object" ? oz.data : oz) || {}; this._oturumBilgi = { od, zaman: Date.now() }; }
    const adaylar = [...new Set([m(vknIpucu), m(od.KTCKN), m(od.GMSITCKIMLIKNO), m(od.GMSIVERGINO)].map((x) => x.replace(/\D/g, "")).filter((x) => /^\d{10,11}$/.test(x)))];
    if (!adaylar.length) throw new Error("Mükellefin T.C. / vergi kimlik numarası bulunamadı.");
    let dizi = null, sonHata = null;
    for (const vkn of adaylar) {
      try { const j = await this.intvrgCagir("beyannameIslemleri_beyannameSorgulaSorgu", { vkn: { vkn }, basDonem: { ay: bm, yil: by }, bitDonem: { ay: em, yil: ey } }); const b = j && j.data && j.data.beyanname && j.data.beyanname.beyanname; if (Array.isArray(b)) { dizi = b; if (b.length) break; } else if (dizi === null) dizi = []; }
      catch (e) { if (e.oturum || LIMIT(e)) throw e; sonHata = e; }
    }
    if (dizi === null) throw sonHata || new Error("Beyanname bilgisi alınamadı.");
    const donem = (d) => { const q = /^(\d{4})(\d{2})(\d{4})(\d{2})$/.exec(String(d || "")); return q ? { bas: q[1] + "-" + q[2], bit: q[3] + "-" + q[4] } : { bas: "", bit: "" }; };
    const yeni = dizi.map((b) => Object.assign({ oid: m(b.beyoid), tur: m(b.beyanname_turu), aciklama: m(b.aciklama), kaynak: m(b.kaynak) }, donem(b.donem))), taban = ekle ? (this.beyannameler || []).length : 0;
    this.beyannameler = ekle ? (this.beyannameler || []).concat(yeni) : yeni;
    const sonuc = { beyannameler: yeni.map((b, i) => ({ n: taban + i, tur: b.tur, bas: b.bas, bit: b.bit, aciklama: b.aciklama, kaynak: b.kaynak, sira: b.oid })), sekil: "" };
    if (this._bynOnbellek) this._bynOnbellek.set(anah, { zaman: Date.now(), sonuc });
    return sonuc;
  }
  async beyannameIndir(n) {
    const b = (this.beyannameler || [])[n]; if (!b || !b.oid) throw new Error("Beyanname bulunamadı; listeyi yenileyin.");
    const o = await this.intvrgOturum();
    const r = await this.gibGit(o.origin + "/intvrg_server/goruntuleme?cmd=IMAJ&subcmd=BEYANNAMEGORUNTULE&beyannameOid=" + encodeURIComponent(b.oid) + "&USERID=&inline=true&goruntuTip=1&token=" + encodeURIComponent(o.token), null, o.hedef);
    if (!r.veri || r.veri.slice(0, 4).toString() !== "%PDF") { this.intvrgOt = null; throw new Error("Beyanname PDF olarak alınamadı" + (r.metin ? " (" + String(r.metin).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) + ")" : "") + "."); }
    return { veri: r.veri, tur: "application/pdf", satir: true, ad: "beyanname-" + b.tur + "-" + (b.bas || "") + ".pdf" };
  }
  /* aynı dönemde birden çok beyanname (düzeltme): PDF içindeki veriliş zamanı (oid başına önbellekli) */
  async beyannameTarih(n) {
    const b = (this.beyannameler || [])[n]; if (!b) throw new Error("Beyanname bulunamadı; listeyi yenileyin.");
    this.bynTarih = this.bynTarih || new Map(); if (this.bynTarih.has(b.oid)) return this.bynTarih.get(b.oid);
    const d = await this.beyannameIndir(n); let r = { zaman: "", kaynak: "", ek: "" }; try { const mt = pdfMetni(d.veri); r = Object.assign(bynVerilis(mt), { ek: bynEk(mt) }); } catch (e) { /* metin çıkarılamadı */ }
    this.bynTarih.set(b.oid, r); return r;
  }  /* 1. sınıf (bilanço esaslı) mükellef: en son verilen geçici vergi beyannamesinin PDF'inden "Dönem Kârı / Zararı" (yıl başından o döneme kadar birikmiş).
   * Önce bu yıl, hiç geçici beyanname yoksa (yıl başı) geçen yıl bakılır. Aynı dönemde düzeltme varsa onay zamanı en geç olan okunur. */
  async geciciKar(yil, vkn) {
    const buYil = +trTarih().slice(0, 4), yillar = /^20\d{2}$/.test(String(yil || "")) ? [+yil] : [buYil, buYil - 1];
    for (const y of yillar) {
      const l = await this.beyannameListe(y + "-01", y + "-12", vkn, true);
      const gec = l.beyannameler.filter((b) => /^[GK]GECICI/i.test(b.tur) && /^\d{4}-\d{2}$/.test(b.bit));
      if (!gec.length) continue;
      const enSon = gec.map((b) => b.bit).sort().pop(), aday = gec.filter((b) => b.bit === enSon); let secim = aday[aday.length - 1];
      if (aday.length > 1) { let en = ""; for (const b of aday) { let z = ""; try { z = (await this.beyannameTarih(b.n)).zaman || ""; } catch (e) { if (e && e.oturum) throw e; } if (z >= en) { en = z; secim = b; } } }
      const d = await this.beyannameIndir(secim.n); let r = null; try { r = geciciKarOku(d.veri); } catch (e) { /* metin çıkarılamadı */ }
      return { yil: y, tur: /^K/i.test(secim.tur) ? "KGECICI" : "GGECICI", bas: secim.bas, bit: secim.bit, tutar: r ? r.tutar : null, etiket: r ? r.etiket : "", n: secim.n, hata: r ? "" : "Beyanname PDF'inde dönem kârı/zararı satırı okunamadı." };
    }
    return { yok: true };
  }  /* Güncel kira: en son verilen muhtasar beyannamesinin (MUHSGK) 041 kira satırından net kira = gayrisafi - stopaj. 3 aylık beyannamede aylığa bölünür.
   * 041 satırı olmayan dönem (o dönem kira ödenmemiş) atlanıp bir önceki beyannameye bakılır (en çok 3 PDF). */
  async guncelKira(vkn) {
    const buYil = +trTarih().slice(0, 4); let bakilan = 0, tani = "";
    const ayFark = (bas, bit) => { const a = /^(\d{4})-(\d{2})$/.exec(bas || ""), c = /^(\d{4})-(\d{2})$/.exec(bit || ""); return a && c ? Math.max(1, Math.min(12, (+c[1] - +a[1]) * 12 + (+c[2] - +a[2]) + 1)) : 1; };
    for (const y of [buYil, buYil - 1]) {
      const l = await this.beyannameListe(y + "-01", y + "-12", vkn, true);
      const donemler = [...new Set(l.beyannameler.filter((b) => /^MUHSGK/i.test(b.tur) && /^\d{4}-\d{2}$/.test(b.bit)).map((b) => b.bit))].sort().reverse();
      for (const bit of donemler) {
        if (bakilan >= 3) return tani ? { belirsiz: true, tani } : { yok: true };
        const aday = l.beyannameler.filter((b) => /^MUHSGK/i.test(b.tur) && b.bit === bit); let secim = aday[aday.length - 1];
        if (aday.length > 1) { let en = ""; for (const b of aday) { let z = ""; try { z = (await this.beyannameTarih(b.n)).zaman || ""; } catch (e) { if (e && e.oturum) throw e; } if (z >= en) { en = z; secim = b; } } }
        bakilan++; if (bakilan > 1) await this.arala(900);
        const d = await this.beyannameIndir(secim.n); let r = null; try { r = muhtasarKiraOku(d.veri); } catch (e) { /* metin çıkarılamadı */ }
        if (r && r.net != null) { const ay = ayFark(secim.bas, secim.bit); return { bas: secim.bas, bit: secim.bit, ay, brut: r.brut, stopaj: r.stopaj, net: r.net, tutar: Math.round((r.net / ay) * 100) / 100, n: secim.n }; }
        if (r && r.belirsiz) tani = r.tani || "okunamadı"; /* tablo güvenle okunamadı: yanlış tutar göstermek yerine geriye bakılır, bulunamazsa belirsiz döner */
      }
    }
    return tani ? { belirsiz: true, tani } : { yok: true };
  }



  /* ---- Dilekçelerim (Gönderilen Dilekçeler): liste, durum, ilgili evrak (üst yazı / ek) ve evrak PDF'i ----
   * Portalın kendi çağrıları: /dilekcelerim/dilekcelerimListele, dilekceDurumSorgula, dilekceIlgiliEvrakUstyaziEkListe, dilekceGoruntule. bas/bit "YYYYMMDD" */
  async dilekcelerimListe(bas, bit) {
    const y = await this.istek("POST", GW + "/api/dilekcelerim/dilekcelerimListele", this.tablo({ body: { basTarih: bas, bitTarih: bit } }, 100, { alan: "kayitZamani", yon: "DESC" }), true);
    const dizi = (y && (y.dilekcelerimListeleDTOList || (y.data && y.data.dilekcelerimListeleDTOList))) || [];
    this.dilekceler = dizi.map((d) => ({ oid: d.oid, secureId: d.secureId, konu: d.konu || "", sayi: d.sayi, zaman: d.kayitZamani || "", birim: d.ilgiliBirim || "" }));
    return { dilekceler: this.dilekceler.map((d, n) => ({ n, konu: d.konu, sayi: d.sayi, zaman: d.zaman, birim: d.birim })), sekil: sekil(y) };
  }
  async dilekceDurum(n) {
    const d = (this.dilekceler || [])[n]; if (!d) throw new Error("Dilekçe bulunamadı; listeyi yenileyin.");
    const y = await this.istek("POST", GW + "/api/dilekcelerim/dilekceDurumSorgula", { evrakOid: d.oid, secureId: d.secureId, dilekceTuru: "" }, true);
    const dizi = (y && (y.durumListesi || (y.data && y.data.durumListesi))) || [];
    return { durumlar: dizi.map((x) => String((x && x.durumAciklama) || "")).filter(Boolean), sekil: sekil(y) };
  }
  async dilekceEvrakListe(n) {
    const d = (this.dilekceler || [])[n]; if (!d) throw new Error("Dilekçe bulunamadı; listeyi yenileyin.");
    const y = await this.istek("POST", GW + "/api/dilekcelerim/dilekceIlgiliEvrakUstyaziEkListe", this.tablo({ body: { evrakOid: d.oid, secureId: d.secureId } }, 50, { alan: "tur", yon: "ASC" }), true);
    const dizi = (y && (y.dilekcelerimEvrakUstyaziEkListe || (y.data && y.data.dilekcelerimEvrakUstyaziEkListe))) || [];
    this.dilekceEvrak = dizi.map((e) => ({ dokumanOid: e.dokumanOid, secureId: e.secureId, isDokuman: e.isDokuman, adi: e.adi || "evrak", uzanti: e.uzanti || "", tur: e.tur === 1 ? "Ek" : "Üst yazı" }));
    return { belgeler: this.dilekceEvrak.map((e, k) => ({ n: k, ad: e.adi, tur: e.tur, uzanti: String(e.uzanti || "").replace(/^\./, "") })), sekil: sekil(y) };
  }
  async dilekceBelgeIndir(k) {
    const e = (this.dilekceEvrak || [])[k]; if (!e) throw new Error("Evrak bulunamadı; dilekçenin evraklarını yeniden açın.");
    const y = await this.istek("POST", GW + "/api/dilekcelerim/dilekceGoruntule", { data: { dokumanOid: e.dokumanOid, secureId: e.secureId, dokuman: e.isDokuman, filename: e.adi, extension: e.uzanti } }, true);
    return this.dosyaCek(y, e.adi, e.uzanti);
  }
  /* ---- Genel Amaçlı Dilekçe (dilekçe yaz): kayıtlı adres + bağlı vergi daireleri, SMS kodu, çok parçalı (multipart) kayıt ----
   * Portal: GET /adres-bilgileri/sicilden-adres-bilgisi-getir?adresTur=, GET /sicil-bilgileri/bagli-ve-izi-olan-vergi-daireleri, GET /sms/send-sms?islemTuru=2,
   * POST /genelAmacliDilekce/dilekceKaydet (metin, kayitliAdres, smsKod, vdKodu; başarıda evrakOid) */
  async dilekceHazirla() {
    let adres = "", adresNo = "";
    for (const tur of [1, 3, 2]) { /* ikametgâh, kanuni/iş merkezi, iş yeri */
      try { const y = await this.istek("GET", GW + "/api/adres-bilgileri/sicilden-adres-bilgisi-getir?adresTur=" + tur, undefined, true); const a = y && (y.adres || (y.data && y.data.adres)); if (a) { adres = String(a); adresNo = String((y && (y.adresNo || (y.data && y.data.adresNo))) || ""); break; } }
      catch (e) { if (e.oturum) throw e; }
    }
    if (!adres) throw new Error("Sicildeki kayıtlı adres alınamadı; dilekçe bu adres olmadan yazılamıyor.");
    const v = await this.istek("GET", GW + "/api/sicil-bilgileri/bagli-ve-izi-olan-vergi-daireleri", undefined, true);
    const dizi = (v && (v.vdBilgisi || (v.data && v.data.vdBilgisi))) || [];
    const vdler = dizi.map((d) => ({ kod: String(d.vdKodu || ""), ad: String(d.vdAdi || "") })).filter((d) => d.kod);
    if (!vdler.length) throw new Error("Bağlı vergi dairesi bulunamadı.");
    this.dilekceHazir = { adres, adresNo, vdler };
    return { adres, vdler };
  }
  async dilekceSmsGonder() {
    const y = await this.istek("GET", GW + "/api/sms/send-sms?islemTuru=2", undefined, true);
    const hata = ((y && y.messages) || []).find((m) => m && m.type === "ERROR");
    if (hata) throw new Error("SMS gönderilemedi: " + String(hata.text || hata.code || "").slice(0, 200));
    return { tamam: true, mesaj: this.mesajMetni(y) || "Doğrulama kodu, vergi dairesinde kayıtlı cep telefonuna gönderildi." };
  }
  async genelDilekceKaydet(p) {
    const h = this.dilekceHazir; if (!h) throw new Error("Önce dilekçe formunu açın (kayıtlı adres okunmadı).");
    if (!h.vdler.some((d) => d.kod === p.vdKodu)) throw new Error("Vergi dairesi seçimi geçersiz.");
    const fd = new FormData(); fd.append("metin", p.metin); fd.append("kayitliAdres", h.adres); fd.append("smsKod", p.smsKod); fd.append("vdKodu", p.vdKodu);
    const y = await this.istek("POST", GW + "/api/genelAmacliDilekce/dilekceKaydet", fd, true);
    const evrak = y && (y.evrakOid || (y.data && y.data.evrakOid)), msj = ((y && y.messages) || []).filter((m) => m && m.text).map((m) => m.text).join(" ");
    if (!evrak) throw new Error("Dilekçe kaydedilmedi" + (msj || this.mesajMetni(y) ? ": " + String(msj || this.mesajMetni(y)).slice(0, 220) : " (GİB başarı yanıtı vermedi; SMS kodunu kontrol edin)") + ".");
    return { tamam: true, evrakOid: String(evrak), mesaj: msj || "Dilekçeniz kaydedildi." };
  }
  /* Mükellefiyet yazısı talebi (merkez): portalın "Mükellefiyet Yazısı Talebi" ekranı /mukellefiyet/mukellefiyetdilekceKaydetMerkez'e { eposta, kurumKodu: "TDVD", subeNo: "" } gönderir;
   * talep, borç durum yazılarıyla aynı listede (Mükellefiyet / Borç Durum Yazılarım) izlenir ve aynı PDF servisiyle indirilir */
  async mukellefiyetYaziIste(p) {
    const y = await this.istek("POST", GW + "/api/mukellefiyet/mukellefiyetdilekceKaydetMerkez", { eposta: String(p.eposta || "").toLowerCase(), kurumKodu: "TDVD", subeNo: "" }, true, { "page-name": "mukellefiyet-yazisi-talebi", "ui-client": "fe" });
    const mesajlar = (y && y.messages) || [], basari = mesajlar.some((m) => m && m.type === "SUCCESS");
    if (!basari) { const bilgi = mesajlar.filter((m) => m && m.text).map((m) => m.text).join(" "); throw new Error("Talep alınmadı" + (bilgi || this.mesajMetni(y) ? ": " + String(bilgi || this.mesajMetni(y)).slice(0, 200) : " (GİB başarı yanıtı vermedi)") + "."); }
    return { tamam: true, mesaj: mesajlar.filter((m) => m && m.text).map((m) => m.text).join(" ") || "Mükellefiyet yazısı talebiniz işleme alındı.", sekil: sekil(y) };
  }
  async yaziIndir(n) {
    const d = (this.yazilar || [])[n]; if (!d) throw new Error("Yazı bulunamadı; listeyi yenileyin.");
    if (d.durum !== 1) throw new Error("Bu talep henüz cevaplanmadı; cevaplanınca PDF açılabilir.");
    const y = await this.istek("POST", GW + "/api/dilekce/dilekceGoruntulePdf", { data: { dilekceOid: d.id, secureId: d.secureId } }, true);
    return this.dosyaCek(y, d.ad || "borc-durum-yazisi", "pdf");
  }
  /* gelen e-Arşiv: portal en çok 7 günlük aralık kabul eder ve en erken 2 ay önceki ayın başına bakar; aralık dilimlenip birleştirilir.
   * bas/bit "GG/AA/YYYY" */
  async gelen(bas, bit) {
    const par = (t) => { const [g, a, y] = t.split("/").map(Number); return Date.UTC(y, a - 1, g); };
    const yaz = (ms) => { const d = new Date(ms); return String(d.getUTCDate()).padStart(2, "0") + "/" + String(d.getUTCMonth() + 1).padStart(2, "0") + "/" + d.getUTCFullYear(); };
    let bs = par(bas); const bt = par(bit); if (!(bt >= bs)) throw new Error("Bitiş tarihi başlangıçtan önce olamaz.");
    const simdi = new Date(), enEski = Date.UTC(simdi.getUTCFullYear(), simdi.getUTCMonth() - 2, 1);
    let uyari = ""; if (bs < enEski) { bs = enEski; uyari = "Portal en erken " + yaz(enEski) + " tarihine kadar bakıyor; başlangıç buna çekildi."; }
    if (bt < bs) throw new Error("Seçilen aralık portalın sorgulayabildiği dönemin (son 2–3 ay) dışında.");
    const dilimler = []; for (let b = bs; b <= bt; b += 7 * 864e5) dilimler.push([b, Math.min(b + 6 * 864e5, bt)]);
    const sonuc = new Array(dilimler.length); let ilkSekil = null; const hatalar = [];
    for (let i = 0; i < dilimler.length; i += 4) { // 4'erli paralel; kaydı olmayan dilim hata değil, boş sayılır
      await Promise.all(dilimler.slice(i, i + 4).map(async ([b, e], j) => {
        try {
          const y = await this.istek("POST", GW + "/eislemler/earsiv/alici-list", this.tablo({ duzenlenmeTarihiBas: yaz(b), duzenlenmeTarihiSon: yaz(e) }, 500, { alan: "faturaNo", yon: "DESC" }), true);
          if (!ilkSekil) ilkSekil = sekil(y);
          const dizi = (y && (y.resultListDenormalized || (y.data && y.data.resultListDenormalized))) || null;
          const mj = y && this.mesajMetni(y); if (!dizi && mj && /bulunmamaktad[ıi]r/i.test(mj)) { sonuc[i + j] = []; return; }
          sonuc[i + j] = dizi ? kayitlar(dizi) : [];
        } catch (er) { if (er.bos) { sonuc[i + j] = []; return; } if (er.oturum || er.yetki) throw er; sonuc[i + j] = []; hatalar.push(yaz(b) + ": " + er.message); }
      }));
    }
    if (hatalar.length === dilimler.length) throw new Error(hatalar[0].replace(/^[\d\/]+: /, ""));
    if (hatalar.length) uyari = (uyari ? uyari + " " : "") + hatalar.length + " dilim alınamadı (" + hatalar[0] + ").";
    const hepsi = [].concat(...sonuc).sort((a, b) => String(b.duzenlenmeTarihi || "").localeCompare(String(a.duzenlenmeTarihi || "")));
    return { kayitlar: hepsi.slice(0, 500), sekil: ilkSekil, uyari, aralik: yaz(bs) + " – " + yaz(bt) };
  }
  /* ---- Tahakkuk Bilgilerim: vergi dairesi + ay aralığı; her fiş için tahakkuk PDF'i ----
   * Portalın tarih biçimi kod okumasından kesin anlaşılamadığı için kabul edilen ilk biçim kullanılır ve hatırlanır. bas/bit "YYYY-AA" */
  async tahakkukListe(bas, bit, ekle, sade) {
    const ay = (t) => /^\d{4}-(0[1-9]|1[0-2])$/.test(t || "");
    if (!ay(bas) || !ay(bit)) throw new Error("Başlangıç ve bitiş ayını seçin.");
    if (bas > bit) throw new Error("Bitiş ayı başlangıçtan önce olamaz.");
    const anah = bas + "|" + bit;
    if (!ekle) this._thkOnbellek = new Map(); /* liste yeniden başlıyor: önceki n numaraları geçersiz */
    const onb = ekle && this._thkOnbellek && this._thkOnbellek.get(anah); if (onb && Date.now() - onb.zaman < 15 * 60e3) return onb.sonuc; /* aynı aralık tekrar istenirse GİB'e gidilmez */
    let vdler = this._vdListe && Date.now() - this._vdListe.zaman < 30 * 60e3 ? this._vdListe.l : null;
    if (!vdler) {
      await this.arala(900); const vy = await this.istek("POST", GW + "/api/sicil-bilgileri/tahakkuka-gore-vergi-daireleri-list", {}, true);
      vdler = ((vy && ((vy.data && vy.data.vdArr) || vy.vdArr)) || []).map((d) => ({ kod: d.vdKodu, ad: d.vdAdi })).filter((d) => d.kod);
      if (!vdler.length) throw new Error("Tahakkuk kaydı olan vergi dairesi bulunamadı.");
      this._vdListe = { l: vdler, zaman: Date.now() };
    }
    const [by, bm] = bas.split("-"), [ey, em] = bit.split("-"), son1 = new Date(Date.UTC(+ey, +em, 0)).getUTCDate();
    /* Portalın ay seçicisinin gönderdiği biçim koddan kesin anlaşılamıyor; yanlış biçimde GİB hata vermeden BOŞ liste dönebiliyor.
     * Bu yüzden boş sonuç "bu biçim olmadı" sayılır ve sıradaki denenir; ilk dolu sonuç veren biçim hatırlanır. */
    const bicimler = [[by + bm, ey + em], [by + bm + "01", ey + em + "01"], [by + bm + "01", ey + em + String(son1).padStart(2, "0")], [by + "-" + bm + "-01", ey + "-" + em + "-" + String(son1).padStart(2, "0")], [bm + "." + by, em + "." + ey], ["01/" + bm + "/" + by, String(son1).padStart(2, "0") + "/" + em + "/" + ey], ["01." + bm + "." + by, String(son1).padStart(2, "0") + "." + em + "." + ey], [by + "-" + bm, ey + "-" + em], [by + "-" + bm + "-01T00:00:00", ey + "-" + em + "-" + String(son1).padStart(2, "0") + "T00:00:00"], [new Date(Date.UTC(+by, +bm - 1, 1) - 3 * 36e5).toISOString(), new Date(Date.UTC(+ey, +em - 1, 1) - 3 * 36e5).toISOString()], [by + "-" + bm + "-01T00:00:00.000Z", ey + "-" + em + "-01T00:00:00.000Z"], [bm + by, em + ey], [bm + "/" + by, em + "/" + ey], [by + "/" + bm, ey + "/" + em]];
    const sirala = this.tahakkukBicim != null ? (sade ? [bicimler[this.tahakkukBicim]] : [bicimler[this.tahakkukBicim]].concat(bicimler.filter((_, i) => i !== this.tahakkukBicim))) : bicimler; /* sade: biçim bilinen bir yılda boş sonuç gelirse diğer biçimleri denemek GİB istek sınırını zorlar */
    let son = null, sonHata = null, hepsi = null, bosGeldi = false; const deneme = [];
    for (const b of sirala) {
      const topla = [], yanitlar = [];
      try {
        for (const vd of vdler) {
          await this.arala(900);
          const y = await this.istek("POST", GW + "/api/tahakkuklarim/tahakkuk-sorgula", this.tablo({ vdKodu: vd.kod, baslangicTarihi: b[0], bitisTarihi: b[1] }, 200, { alan: "kabulTarihi", yon: "DESC" }), true);
          yanitlar.push(y); const dizi = y && (Array.isArray(y.tahakkukList) ? y.tahakkukList : y.data && Array.isArray(y.data.tahakkukList) ? y.data.tahakkukList : null);
          if (!dizi) throw new Error("Tahakkuk listesi alınamadı (" + (this.mesajMetni(y) || "beklenmeyen yanıt") + ").");
          for (const d of dizi) topla.push(d);
        }
        son = yanitlar[yanitlar.length - 1]; deneme.push(b[0] + ".." + b[1] + " → " + topla.length);
        if (topla.length) { hepsi = topla; this.tahakkukBicim = bicimler.indexOf(b); break; }
        bosGeldi = true; // bu biçimle hiç kayıt gelmedi: ya dönemde tahakkuk yok ya da biçim yanlış
      } catch (e) { if (e.oturum) throw e; if (LIMIT(e)) throw e; /* GİB istek sınırı: başka biçim denemek sınırı daha da zorlar; çağıran bekleyip yeniden dener */ deneme.push(b[0] + ".." + b[1] + " → hata: " + String(e.message).slice(0, 80)); if (e.bos) { bosGeldi = true; continue; } sonHata = e; }
    }
    this.sonDeneme = deneme;
    if (hepsi === null) { if (bosGeldi) hepsi = []; else throw sonHata || new Error("Tahakkuk sorgusu kabul edilmedi."); }
    const taban = ekle ? (this.tahakkuklar || []).length : 0; this.tahakkuklar = ekle ? (this.tahakkuklar || []).concat(hepsi) : hepsi;
    const kayit = hepsi.map((d, i) => ({ n: taban + i, vdAdi: d.vdAdi || "", vergiKodu: d.vergiKodu || "", vergiDonem: d.vergiDonem || "", kabulTarihi: d.kabulTarihi || "", fisNo: d.fisNo || "" }));
    const sonuc = { kayitlar: kayit, sekil: sekil(son), deneme, vdler: vdler.length };
    if (this._thkOnbellek) this._thkOnbellek.set(anah, { zaman: Date.now(), sonuc });
    return sonuc;
  }
  /* Önceki ayın KDV tahakkuk fişinden "devreden KDV"yi okur: KDV beyannamesi dönemi izleyen ay verildiği için kabul tarihi dönemden en çok 3 ay sonradır */
  async kdvDevir(yil, ay) {
    yil = String(yil || ""); ay = String(ay || "").padStart(2, "0");
    if (!/^20\d{2}$/.test(yil) || !/^(0[1-9]|1[0-2])$/.test(ay)) throw new Error("Yıl ve ay seçin.");
    const simdi = trTarih().slice(0, 7), s3 = new Date(Date.UTC(+yil, +ay - 1 + 3, 1)), son = s3.getUTCFullYear() + "-" + String(s3.getUTCMonth() + 1).padStart(2, "0");
    const l = await this.tahakkukListe(yil + "-" + ay, son < simdi ? son : simdi);
    /* GİB vergi dönemi: "202609202609" (başlangıç+bitiş YYYYAA), "202609", "2026-09-01T…" ya da "09/2026" gelebilir */
    const donemAyi = (t) => { const x = String(t || ""), d = /^(\d{4})(0[1-9]|1[0-2])(?:\d{6})?$/.exec(x); if (d) return d[1] + "-" + d[2]; const m = /(\d{4})-(\d{2})/.exec(String(t || "")) || /(\d{2})[./](\d{4})/.exec(String(t || "")); return m ? (m[1].length === 4 ? m[1] + "-" + m[2] : m[2] + "-" + m[1]) : ""; };
    /* KDV kaydı: vergi kodu 0015 ya da adında KDV / katma değer; dönem eşleşmezse (GİB biçimi farklıysa) kabul/düzenleme tarihi dönemi izleyen ayda olan KDV fişi alınır */
    const kdv = l.kayitlar.filter((k) => (/\b0015\b|KDV|katma/i.test(k.vergiKodu)) && !/tevkifat\s*iade/i.test(k.vergiKodu)), tam = kdv.filter((k) => donemAyi(k.vergiDonem) === yil + "-" + ay);
    const sonAy = new Date(Date.UTC(+yil, +ay, 1)), sonAyAnahtar = sonAy.getUTCFullYear() + "-" + String(sonAy.getUTCMonth() + 1).padStart(2, "0");
    const duzenleme = (k) => String(k.kabulTarihi || "").slice(0, 7) || (/^\d{8}/.test(k.fisNo || "") ? k.fisNo.slice(0, 4) + "-" + k.fisNo.slice(4, 6) : ""); /* kabul tarihi gelmezse fiş numarası YYYYAAGG ile başlar */
    const yedek = kdv.filter((k) => !donemAyi(k.vergiDonem) && duzenleme(k) === sonAyAnahtar);
    /* aynı dönem için düzeltme beyannameleri verilmişse her biri ayrı fiş çıkar; hepsi okunup devirleri toplanır */
    const secilen = (tam.length ? tam : yedek).sort((a, b) => String(a.kabulTarihi || a.fisNo).localeCompare(String(b.kabulTarihi || b.fisNo))).slice(0, 8), secim = secilen[0];
    if (!secim) throw new Error(ay + "/" + yil + " dönemi için KDV tahakkuk fişi bulunamadı (beyanname verilmemiş ya da fiş henüz düşmemiş olabilir).");
    const fisler = []; let toplam = 0, okunan = 0;
    for (const k of secilen) {
      try { const pdf = await this.tahakkukIndir(k.n), r = fisDevir(pdf.veri || pdf.buf || Buffer.alloc(0)); fisler.push({ fisNo: k.fisNo, tarih: duzenleme(k), yontem: r.yontem, tutar: r.tutar, satirlar: r.satirlar, metin: r.metin.replace(/\s+/g, " ").trim().slice(0, 500) }); if (r.tutar != null) { toplam += r.tutar; okunan++; } }
      catch (e) { if (e.oturum) throw e; fisler.push({ fisNo: k.fisNo, tarih: duzenleme(k), yontem: "", tutar: null, satirlar: [], hata: String(e.message || e).slice(0, 120) }); }
    }
    return { donem: yil + "-" + ay, fisNo: secim.fisNo, fisler, tutar: okunan ? Math.round(toplam * 100) / 100 : null, okunan, adet: fisler.length };
  }
  async tahakkukIndir(n) {
    const d = (this.tahakkuklar || [])[n]; if (!d) throw new Error("Tahakkuk bulunamadı; listeyi yenileyin.");
    const y = await this.istek("POST", GW + "/api/tahakkuklarim/tahakkuk-goruntule", { data: { secureId: d.secureId, orgoid: d.orgOid, thkFisNo: d.fisNo } }, true);
    return this.dosyaCek(y, "tahakkuk-" + String(d.fisNo || n + 1), "pdf");
  }
  /* ---- e-Yoklama tutanakları (vergi dairesi yoklama fişi): liste + PDF ---- */
  async yoklamaListe() {
    /* Portalın liste bileşeni gövdeyi kendisi kurar; "istek formatı hatalı" gelirse sıradaki biçim denenir, çalışan hatırlanır */
    const govdeler = [() => this.tablo({}, 100, { alan: "vdKoduText", yon: "ASC" }), () => this.tablo({}, 100), () => ({ meta: { pagination: { pageNo: 1, pageSize: 100 }, filters: [] } }), () => this.tablo({}, 100, { alan: "tarih", yon: "DESC" }), () => ({ data: {} }), () => ({})];
    const sira = govdeler.map((_, i) => i); if (this.yoklamaBicim != null) sira.sort((x, z) => (x === this.yoklamaBicim ? -1 : z === this.yoklamaBicim ? 1 : 0));
    let y = null, sonHata = null; const deneme = [];
    for (const i of sira) {
      try { y = await this.istek("POST", GW + "/api/yoklamalar/get-yoklama-list", govdeler[i](), true); this.yoklamaBicim = i; sonHata = null; break; }
      catch (e) { if (e.oturum) throw e; deneme.push(i + ": " + String(e.message).slice(0, 60)); sonHata = e; if (!/format|hatal/i.test(e.message || "")) break; }
    }
    if (sonHata) { sonHata.message += " [denenen biçimler: " + deneme.join(" | ") + "]"; throw sonHata; }
    const dizi = (y && (Array.isArray(y.yoklamaList) ? y.yoklamaList : y.data && Array.isArray(y.data.yoklamaList) ? y.data.yoklamaList : [])) || [];
    this.yoklamalar = dizi.slice(0, 100).map((d) => ({ yoklamaTuru: d.yoklamaTuruText || "", baslama: d.baslamaTarihi || "", tarih: d.tarih || "", vd: d.vdKoduText || "", kod: d.ykodu || "", secureId: d.secureId || "" }));
    return { kayitlar: this.yoklamalar.map((d, n) => ({ n, yoklamaTuru: d.yoklamaTuru, baslama: d.baslama, tarih: d.tarih, vd: d.vd, kod: d.kod })), sekil: sekil(y) };
  }
  async yoklamaIndir(n) {
    const d = (this.yoklamalar || [])[n]; if (!d) throw new Error("Yoklama bulunamadı; listeyi yenileyin.");
    const y = await this.istek("POST", GW + "/api/yoklamalar/get-yoklama-pdf", { data: { yoklamaKodu: d.kod, secureId: d.secureId } }, true);
    return this.dosyaCek(y, "yoklama-" + String(d.kod || n + 1), "pdf");
  }
  /* ---- Sicil Bilgilerim: kimlik/ünvan, merkez ve şubeler (adres, faaliyet/NACE kodları, mükellefiyet açılış-kapanış) ---- */
  /* GİB liste servisleri "istek formatı hatalı" derse sıradaki gövde biçimi denenir (hangisinin işlediği hatırlanmaz; her çağrıda sırayla) */
  async denemeli(yontem, url, govdeler) {
    let son = null; const log = [];
    for (let i = 0; i < govdeler.length; i++) {
      try { return await this.istek(yontem, GW + url, govdeler[i], true); }
      catch (e) { if (e.oturum) throw e; son = e; log.push(i + ": " + String(e.message).slice(0, 70)); if (!/format|hatal/i.test(e.message || "")) break; }
    }
    son.message += (log.length > 1 ? " [denenen biçimler: " + log.join(" | ") + "]" : ""); throw son;
  }
  async sicilBilgi() {
    const al = (y) => (y && y.data && typeof y.data === "object" && !Array.isArray(y.data) ? y.data : y) || {}, m = (v) => (v === undefined || v === null ? "" : String(v)), uyari = [];
    let k = {}; try { k = al(await this.istek("GET", GW + "/api/sicil-bilgileri/kisisel-bilgiler", undefined, true, { "page-name": "sicil-bilgilerim", "ui-client": "fe" })); } catch (e) { if (e.oturum) throw e; uyari.push("Kimlik bilgileri: " + String(e.message).slice(0, 120)); }
    let tel = "", eposta = ""; try { const il = al(await this.istek("GET", GW + "/api/sicil-bilgileri/get-iletisim-bilgileri", undefined, true)); tel = m(il.talepOnayGsmNo || il.gsmNo || il.telefon); eposta = m(il.ePosta || il.eposta || il.ePostaAdresi || il.email || il.epostaAdresi); } catch (e) { if (e.oturum) throw e; }
    let ly = {}; try { ly = await this.denemeli("POST", "/api/sube-bilgileri/mukellef-sube-listesi", [this.tablo({}, 50, { alan: "isyeriNitelikText", yon: "ASC" }), this.tablo({}, 50), { meta: { pagination: { pageNo: 1, pageSize: 50 }, filters: [] } }, { data: {} }, {}]); }
    catch (e) { if (e.oturum) throw e; uyari.push("İş yeri / şube listesi: " + String(e.message).slice(0, 160)); }
    const dizi = (ly && (Array.isArray(ly.subeBilgiDTO) ? ly.subeBilgiDTO : ly.data && Array.isArray(ly.data.subeBilgiDTO) ? ly.data.subeBilgiDTO : [])) || [], liste = dizi.slice(0, 8), subeler = [];
    const vkn = m(k.vkn) || m((ly && ly.vkn) || "");
    for (const sb of liste) {
      const sube = { ad: m(sb.subeAdi), no: m(sb.subeNumarasi), tur: m(sb.isYeriTuruText), nitelik: m(sb.isyeriNitelikText), vd: m(sb.vdUzunAdi), durum: m(sb.birimFaal), adresMetni: m(sb.adres), isBas: m(sb.iseBaslamaTarihi), bitisTuru: m(sb.islemTuruBitTurText), adresler: [], faaliyet: [], vergiler: [], hata: "" };
      const hata = (ad, e) => { sube.hata += (sube.hata ? " · " : "") + ad + ": " + String(e.message).slice(0, 160); };
      try {
        const veri = { vergiNo: vkn, subeNo: sb.subeNumarasi, mukellefiyet: 1, adresBilgi: 1, secureId: sb.secureId };
        const dy = al(await this.denemeli("POST", "/api/sube-bilgileri/get-sube-bilgisi", [{ data: veri }, veri]));
        sube.adresler = (Array.isArray(dy.isyeriAdresList) ? dy.isyeriAdresList : []).map((a) => ({ tip: m(a.adresTipText), adres: m(a.adresAciklama) })).filter((a) => a.adres);
        if (!sube.vd) sube.vd = m(dy.vergiDairesi || dy.vdUzunAdi);
      } catch (e) { if (e.oturum) throw e; hata("adres", e); }
      try {
        const fy = await this.denemeli("POST", "/api/faaliyet-bilgileri/get-faaliyet-bilgileri", [this.tablo({ subeOid: sb.oid }, 100, { alan: "faaliyetKod", yon: "ASC" }), this.tablo({ subeOid: sb.oid }, 100), { data: { subeOid: sb.oid } }]), fl = (fy && (Array.isArray(fy.dataList) ? fy.dataList : fy.data && Array.isArray(fy.data.dataList) ? fy.data.dataList : [])) || [];
        sube.faaliyet = fl.slice(0, 30).map((f) => ({ kod: m(f.faaliyetKod), ad: m(f.faaliyetAd), bas: m(f.basTar || f.baslamaTarihi), bit: m(f.bitTar || f.bitisTarihi) }));
      } catch (e) { if (e.oturum) throw e; hata("faaliyet", e); }
      try {
        const vy = await this.denemeli("POST", "/api/sube-bilgileri/get-vergi-turleri", [this.tablo({ subeNo: sb.subeNumarasi, secureId: sb.secureId }, 100, { alan: "vergiAdi", yon: "ASC" }), this.tablo({ subeNo: sb.subeNumarasi, secureId: sb.secureId }, 100), { data: { subeNo: sb.subeNumarasi, secureId: sb.secureId } }]), vl = (vy && (Array.isArray(vy.dataList) ? vy.dataList : vy.data && Array.isArray(vy.data.dataList) ? vy.data.dataList : [])) || [];
        sube.vergiler = vl.slice(0, 40).map((v) => ({ ad: m(v.vergiAdi), donem: m(v.donem), bas: m(v.baslamaTarihi), bit: m(v.bitisTarihi), terk: m(v.terkNedeni) }));
      } catch (e) { if (e.oturum) throw e; hata("vergi türleri", e); }
      subeler.push(sube);
    }
    /* şube listesi / adres alınamadıysa (ör. kayıtlı adres yok) adres istemeyen uçlardan merkez bilgisi ve faaliyet (NACE) kodları okunur */
    if (!subeler.length) {
      const yedek = { ad: "MERKEZ", no: "", tur: "Merkez", nitelik: "Merkez", vd: "", durum: "", adresler: [], faaliyet: [], vergiler: [], hata: "" };
      try { const my = al(await this.istek("GET", GW + "/api/sube-bilgileri/merkez-bilgisi-getir", undefined, true)); yedek.vd = m(my.vergiDairesi || my.vdUzunAdi || my.vdAdi); yedek.durum = m(my.birimFaal || my.durum); yedek.ad = m(my.subeAdi) || "MERKEZ"; yedek.no = m(my.subeNumarasi || my.subeNo); } catch (e) { if (e.oturum) throw e; yedek.hata += "merkez: " + String(e.message).slice(0, 120); }
      try { const fy = await this.istek("GET", GW + "/api/faaliyet-bilgileri/merkez-faaliyet-bilgisi", undefined, true), fl = (fy && (Array.isArray(fy.faaliyetKodlari) ? fy.faaliyetKodlari : fy.data && Array.isArray(fy.data.faaliyetKodlari) ? fy.data.faaliyetKodlari : [])) || []; yedek.faaliyet = fl.slice(0, 30).map((f) => ({ kod: m(f.faaliyetKod), ad: m(f.faaliyetAd), bas: m(f.basTar || f.baslamaTarihi), bit: m(f.bitTar || f.bitisTarihi) })); } catch (e) { if (e.oturum) throw e; yedek.hata += (yedek.hata ? " · " : "") + "faaliyet: " + String(e.message).slice(0, 120); }
      if (yedek.faaliyet.length || yedek.vd) subeler.push(yedek); else if (!Object.keys(k).length) { const tum = uyari.concat(yedek.hata ? ["yedek okuma: " + yedek.hata] : []).join(" · "); throw new Error((tum || "Sicil bilgisi alınamadı.") + (/Adres bulunamad/i.test(tum) ? " — GİB bu mükellefin sicilinde kayıtlı adres bulamıyor; Dijital VD’deki Sicil Bilgilerim ekranı da aynı hatayı verir olabilir. Başka bir mükellefle deneyin." : "")); }
    }
    return { kisi: { unvan: m(k.adSoyadUnvan), vkn: m(k.vkn), tckn: m(k.tckn), tur: m(k.sirketTuru), mukellefTuru: m(k.mukellefTuru), dogum: m(k.dogumTarihi), ikametgah: m(k.ikametgahAdres), isYeri: m(k.isYeriAdres), ticaretSicil: m(k.ticaretSicilNo), tel, eposta }, subeler, toplamSube: dizi.length, uyari: uyari.join(" · "), sekil: sekil({ kisi: k, liste: ly }) };
  }
  /* Defter-Beyan portalı (portal.defterbeyan.gov.tr) Dijital VD'den otomatik girişle açılır; giriş uçları ve sicil sayfasının servis adresleri keşfedilir (yalnız okuma) */
  async defterKesif() {
    const maske = (t) => String(t || "").replace(/eyJ[\w-]{10,}(\.[\w-]+)*/g, "<jwt>").replace(/(token|jeton|sid|session[a-z]*|ticket|code|state)=[^&"'\s;<>]+/gi, "$1=<jeton>").replace(/\b[0-9a-f]{32,}\b/gi, "<jeton>"), cikti = [];
    const adSadece = (adr) => { try { const x = new URL(adr); return x.origin + x.pathname + (x.search ? " ?" + [...x.searchParams.keys()].join("&") : ""); } catch (e) { return maske(adr).slice(0, 120); } };
    const yol = "/auth/login/dbs/dbs-login";
    try {
      const y = await this.istek("GET", GW + yol, undefined, true), hedef = y && (y.redirectUrl || y.url || (y.data && (y.data.redirectUrl || y.data.url)));
      if (!hedef) return { ...this.defterBos(), betikOzet: "[Defter-Beyan keşif]\n" + yol + " → yönlendirme adresi yok: " + maske(JSON.stringify(y)).slice(0, 200) };
      cikti.push("giriş: " + yol + " → " + adSadece(hedef));
      let r; try { r = await this.gibGit(hedef); } catch (e) { cikti.push("açılamadı: " + String(e.message).slice(0, 160)); return { ...this.defterBos(), betikOzet: "[Defter-Beyan keşif]\n" + cikti.join("\n") }; }
      const html = r.metin, betikler = [...html.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)].map((m) => m[1]), baslik = (/<title>([\s\S]*?)<\/title>/i.exec(html) || [])[1] || "";
      cikti.push("sayfa: " + adSadece(r.url) + " · HTTP " + r.durum + " · yönlendirme: " + (maske((r.yon || []).join(" ; ")) || "-") + " · başlık: " + baslik.replace(/\s+/g, " ").trim().slice(0, 80) + " · " + html.length + " bayt");
      cikti.push("betikler: " + betikler.slice(0, 14).map((x) => maske(x)).join(" | "));
      const rs = new Set(), host = new Set(), bag = []; let incelenen = 0;
      const kaynaklar = [html].concat([]);
      for (const b of betikler.filter((x) => !/jquery|polyfill|google|analytics/i.test(x)).slice(0, 8)) {
        try { const g = await this.gibGit(new URL(b, r.url).href); kaynaklar.push(g.metin.slice(0, 2500000)); incelenen++; } catch (e) { /* atla */ }
      }
      for (const js of kaynaklar) {
        for (const m of js.matchAll(/["'`](\/?rs\/[\w./-]{3,80})["'`]/g)) if (rs.size < 100) rs.add(m[1]); for (const m of js.matchAll(/["'`]([\w./-]{0,40}\/(?:login|auth|giris|oturum|ticket|sso|token|dbs)[\w./-]{0,40})["'`]/gi)) if (rs.size < 100 && /\//.test(m[1])) rs.add(m[1]);
        for (const m of js.matchAll(/["'`](https?:\/\/[\w.-]*defterbeyan\.gov\.tr[\w./:-]{0,60})["'`]/gi)) if (host.size < 12) host.add(m[1]);
        for (const m of js.matchAll(/LOGIN_WITH_TOKEN(?!:)|loginWithToken\b(?!")|HESAP_OZETI_INDEX/g)) if (bag.length < 6) bag.push(maske(js.slice(Math.max(0, m.index - 700), m.index + 900).replace(/\s+/g, " ")));
      }
      cikti.push("sunucu adresleri: " + ([...host].join(" | ") || "-"));
      cikti.push("/rs/ servisleri (" + incelenen + " betik): " + ([...rs].join(" | ") || "-"));
      if (bag.length) cikti.push("giriş/jeton geçen yerler:\n   " + bag.join("\n   ---\n   "));
      cikti.push("metin: " + maske(html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<[^>]+>/gi, " ").replace(/\s+/g, " ")).slice(0, 300));
    } catch (e) { if (e.oturum) throw e; cikti.push(yol + " → " + String(e.message).slice(0, 160)); }
    return { ...this.defterBos(), betikOzet: "[Defter-Beyan keşif]\n" + cikti.join("\n") };
  }
  defterBos() { return { uyari: "", ciftler: [], borc: null, isyeri: null, dugmeler: [], adres: "Defter-Beyan keşfi", baslik: "", metin: "", formlar: [], alanlar: [], tablolar: [], baglantilar: [], yonlendirme: [], satirlar: [], tabloHam: "", ham: "" }; }
  /* ---- E-Haciz: banka hesaplarına / araçlara uygulanan elektronik hacizler (İVD "ehacizSorgulamaService") ---- */
  async hacizListe(tur) {
    const secim = tur === "arac" ? "2" : tur === "banka" ? "1" : ""; if (!secim) throw new Error("Haciz türü seçin.");
    const sayfa = secim === "2" ? "P_INTVRG_INTVD_EHACIZ_ARAC_SRG" : "P_INTVRG_INTVD_EHACIZ_BANKA_SRG";
    let gr; try { gr = await this.sideGiris("ivd"); } catch (e) { if (e.oturum || e.yetki) throw e; throw new Error("İnteraktif Vergi Dairesi bağlantısı kurulamadı: " + String(e.message).slice(0, 120)); }
    const hedef = gr.y.redirectUrl, u = new URL(hedef), token = u.searchParams.get("token") || "";
    await this.gibGit(hedef);
    const hataMetni = (j) => ((j && j.messages) || []).map((x) => x && x.text).filter(Boolean).join(" ").slice(0, 200);
    const cagir = async (cmd, jp, sf) => {
      const r = await this.gibGit(u.origin + "/tvd_server/dispatch", "cmd=" + cmd + "&callid=" + Date.now().toString(36) + "-1&pageName=" + encodeURIComponent(sf || sayfa) + "&token=" + encodeURIComponent(token) + "&jp=" + encodeURIComponent(JSON.stringify(jp)), hedef);
      let j; try { j = JSON.parse(r.metin); } catch (e) { throw new Error("İnteraktif Vergi Dairesi beklenmeyen bir yanıt verdi."); }
      if (j && j.error && String(j.error) !== "0") throw new Error(hataMetni(j) || "İnteraktif Vergi Dairesi hatası.");
      return j;
    };
    const dizi = (j) => (Array.isArray(j) ? j : j && Array.isArray(j.data) ? j.data : j && j.data && typeof j.data === "object" && Array.isArray(j.data.array1) ? j.data.array1 : null);
    await cagir("userSessionService_getUserSessionInfo", { token, rfDataInfo: [] });
    const j = await cagir("ehacizSorgulamaService_EhacizSorgulamaSonuc", { secim }), liste = dizi(j);
    if (!liste) throw new Error("Haciz listesi beklenmeyen biçimde geldi" + (j === null ? " (boş yanıt)" : " — yanıt: " + String(JSON.stringify(j)).replace(/\s+/g, " ").slice(0, 200)) + ".");
    const m = (v) => (v === undefined || v === null ? "" : String(v));
    /* GİB tutarları kuruş cinsinden tam sayı gönderir (19288714 = 192.887,14); sayfa da getDecimalFormatted ile 100'e böler. Ondalıklı/biçimli gelenler olduğu gibi okunur */
    const tutarCoz = (v) => { const t = m(v).trim(); if (/^-?\d+$/.test(t)) return Number(t) / 100; return Number(t.replace(/\./g, "").replace(",", ".")) || 0; };
    const trTL = (n) => n.toLocaleString("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const sade = (o) => { const r = {}; for (const [k, v] of Object.entries(o || {})) if (v !== null && typeof v !== "object" && String(v) !== "") r[k] = /tutar/i.test(k) && /^-?\d+$/.test(String(v).trim()) ? trTL(Number(String(v).trim()) / 100) : String(v); return r; };
    const satirlar = [], vdAd = {};
    for (const r of liste.slice(0, 20)) {
      const kay = sade(r), vdkod = m(r.vdkod), hbno = m(r.hbno || r.hacizBildiriNo), ozet = { vdkod, no: hbno, tutar: tutarCoz(r.htutar || r.hacizBildTutar || "0"), borcDurum: m(r.borcDurum), alanlar: kay, ust: [], alt: [] };
      if (vdkod && !(vdkod in vdAd)) { vdAd[vdkod] = ""; try { const v = await cagir("ehacizSorgulamaService_vdBilgileriGetir", { vdkod }); const d = (v && v.data && !Array.isArray(v.data) ? v.data : v) || {}; vdAd[vdkod] = m(d.vdadi || d.vdAdi || d.vdAd || d.vdadiuzun); } catch (e) { if (e.oturum) throw e; } }
      if (satirlar.length < 6 && vdkod && hbno) { try { const dj = await cagir("ehacizSorgulamaService_EhacizSorgulamaSonucDetay", { vdkod, hbno, secim }), d = (dj && dj.data && !Array.isArray(dj.data) ? dj.data : dj) || {}; ozet.ust = (Array.isArray(d.array1) ? d.array1 : []).slice(0, 20).map(sade); ozet.alt = (Array.isArray(d.array2) ? d.array2 : []).slice(0, 20).map(sade); } catch (e) { if (e.oturum) throw e; ozet.detayHata = String(e.message).slice(0, 100); } }
      satirlar.push(ozet);
    }
    return { tur, satirlar, vdAdlari: vdAd, toplam: liste.length };
  }
  /* ---- Defter-Beyan: hesap özeti (gelir / gider / kâr). Dijital VD'den bilet ile girilir, ardından backend-p.defterbeyan.gov.tr/rs servisleri çağrılır ---- */
  async dbsCagri(yol, govde, jeton, cerez) {
    const baslik = { accept: "*/*", "content-type": "application/json; charset=UTF-8", origin: "https://portal.defterbeyan.gov.tr", referer: "https://portal.defterbeyan.gov.tr/", "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36", "accept-language": "tr-TR,tr;q=0.9" };
    if (jeton) baslik.token = jeton; if (cerez) baslik.cookie = cerez;
    let r; try { r = await fetch("https://backend-p.defterbeyan.gov.tr/rs/" + yol, { method: "POST", headers: baslik, body: typeof govde === "string" ? govde : JSON.stringify(govde || {}), signal: AbortSignal.timeout(25000) }); }
    catch (e) { throw new Error(e && (e.name === "TimeoutError" || e.name === "AbortError") ? "Defter-Beyan 25 saniyede yanıt vermedi." : "Defter-Beyan'a ulaşılamadı: " + e.message); }
    const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch (e) { /* JSON değil */ }
    const sc = typeof r.headers.getSetCookie === "function" ? r.headers.getSetCookie() : [], yeniCerez = sc.map((x) => x.split(";")[0]).filter((x) => /^JSESSIONID=/.test(x))[0] || cerez || "";
    return { durum: r.status, json: j, ham: t.slice(0, 300), jeton: r.headers.get("token") || (j && (j.token || (j.resultContainer && j.resultContainer.token))) || "", cerez: yeniCerez };
  }
  async dbsGiris() {
    if (this.dbs && Date.now() - this.dbs.zaman < 8 * 60e3) return this.dbs;
    const y = await this.istek("GET", GW + "/auth/login/dbs/dbs-login", undefined, true), hedef = y && y.redirectUrl; if (!hedef) throw new Error("Defter-Beyan giriş adresi alınamadı" + (this.mesajMetni(y) ? ": " + this.mesajMetni(y) : "") + ".");
    const t = new URL(hedef).searchParams.get("t") || ""; if (!t) throw new Error("Defter-Beyan giriş bileti alınamadı.");
    const deneme = [], biciler = [{ govde: t }, { govde: { token: t } }, { govde: { t } }, { govde: { ticket: t } }, { govde: {}, jeton: t }, { govde: { loginToken: t } }, { govde: { dbsToken: t } }, { govde: { tokenId: t } }, { govde: { code: t } }, { govde: { kod: t } }, { govde: { bilet: t } }, { govde: { jwt: t } }, { govde: { token: t }, jeton: t }];
    for (const b of biciler) {
      try {
        const r = await this.dbsCagri("external/auth/loginWithToken", b.govde, b.jeton || "", "");
        /* başarı: yanıtta jeton başlığı VEYA {status:200, resultContainer:"Geçiş yapıldı."}; jeton yoksa oturum çerezi ile devam edilir */
        const gecis = r.durum === 200 && r.json && Number(r.json.status) === 200 && /ge[çc]i[şs]\s*yap[ıi]ld[ıi]/i.test(String(r.json.resultContainer || ""));
        if (r.jeton || gecis) { this.dbs = { jeton: r.jeton || "", cerez: r.cerez, zaman: Date.now() }; return this.dbs; }
        deneme.push((typeof b.govde === "string" ? "ham bilet" : Object.keys(b.govde).join(",")) + (b.jeton ? "+başlık" : "") + " → HTTP " + r.durum + " " + String(r.json ? JSON.stringify(r.json) : r.ham).replace(/eyJ[\w.-]+/g, "<jwt>").slice(0, 120));
      } catch (e) { deneme.push(String(e.message).slice(0, 100)); }
    }
    throw new Error("Defter-Beyan girişi kabul edilmedi — bu mükellef Defter-Beyan kullanmıyor olabilir (hesap özeti yalnız şahıs 2. sınıf defter beyan mükellefleri içindir) (" + deneme.length + " biçim denendi; hepsi: " + (deneme[0] || "").replace(/^.*?→\s*/, "") + ")");
  }
  async hesapOzeti(yil, mali, bas, bit) {
    const tarih = (t) => /^\d{4}-\d{2}-\d{2}$/.test(String(t || "")) && !isNaN(Date.parse(t));
    if (bas || bit) { if (!tarih(bas) || !tarih(bit)) throw new Error("Başlangıç ve bitiş tarihini seçin."); if (bas > bit) throw new Error("Bitiş tarihi başlangıçtan önce olamaz."); yil = Number(String(bas).slice(0, 4)); }
    else { yil = Number(yil); if (!(yil >= 2018 && yil <= 2100)) throw new Error("Yıl seçin."); bas = yil + "-01-01"; bit = yil + "-12-31"; }
    if (Number(String(bas).slice(0, 4)) < 2018) throw new Error("Başlangıç tarihi 2018’den önce olamaz.");
    let o = await this.dbsGiris();
    const govde = { attributes: { isMali: mali !== false && mali !== "0" && mali !== 0, baslangicTarihi: bas + " 00:00:00", bitisTarihi: bit + " 23:59:59", tip: "s" }, pagingContext: { page: 1, orderBy: "id", orderType: "ASC" } };
    let r = await this.dbsCagri("hesapozeti/index", govde, o.jeton, o.cerez);
    if (r.durum === 401 || r.durum === 403) { this.dbs = null; o = await this.dbsGiris(); r = await this.dbsCagri("hesapozeti/index", govde, o.jeton, o.cerez); }
    if (r.jeton) this.dbs = { jeton: r.jeton, cerez: r.cerez || o.cerez, zaman: Date.now() };
    const j = r.json || {}, c = j.resultContainer;
    if (!c) { const msg = [j.errorCode, j.errorMessage, j.statusMessage, j.message, (j.errors || []).map && (j.errors || []).map((x) => x && (x.message || x.defaultMessage || JSON.stringify(x))).join("; ")].filter(Boolean).join(" · "); throw new Error("Hesap özeti alınamadı (HTTP " + r.durum + ")" + (msg ? ": " + String(msg).slice(0, 200) : "") + "."); }
    const n = (v) => Number(v) || 0, gelirHasilat = n(c.gelirHasilat), gelirDiger = n(c.gelirDiger), giderDiger = n(c.giderDiger), amortisman = n(c.amortismanGiderleri);
    /* Cevaptaki bilinmeyen tutar alanları: adı "gider…" ile başlayanlar giderlere, "gelir…" ile başlayanlar gelirlere eklenir (örn. giderEmtia = mal alışı); diğerleri ham liste olarak gösterilir */
    const bilinen = new Set(["unvan", "gelirHasilat", "gelirDiger", "giderDiger", "amortismanGiderleri", "kar", "id", "yil", "donem"]), ek = [], ekGider = [], ekGelir = [];
    const AD = { giderEmtia: "Gider — emtia (mal alışı)" }, KEL = { donem: "dönem", basi: "başı", sonu: "sonu", emtia: "emtia", stok: "stok", mal: "mal", alis: "alış", alisi: "alışı", amortisman: "amortisman", giderleri: "giderleri", gideri: "gideri", diger: "diğer", isletme: "işletme" };
    const GIDER_RE = /^gider|amortisman|donemi?bas/i; /* dönem başı emtia ve amortisman da gider sayılır */
    const etiket = (k, on) => AD[k] || on + " — " + k.replace(/([a-zçğıöşü])([A-ZÇĞİÖŞÜ])/g, "$1 $2").split(/[\s_]+/).filter((w, i) => !(i === 0 && w.toLowerCase() === on.toLowerCase())).map((w) => KEL[w.toLowerCase()] || w.toLowerCase()).join(" ");
    const topla = (o, on, d) => { for (const k of Object.keys(o || {}).slice(0, 60)) { const v = o[k], ad = on ? on + "." + k : k; if (!d && bilinen.has(k)) continue; if (v && typeof v === "object" && !Array.isArray(v)) { if (d < 2) topla(v, ad, d + 1); } else if ((typeof v === "number" || (typeof v === "string" && /^-?\d+([.,]\d+)?$/.test(v.trim()))) && Number(String(v).replace(",", ".")) !== 0 && !/(^|\.)(id|yil|ay|donem|tip|versiyon|sira)$/i.test(ad)) { const x = { ad, tutar: Number(String(v).replace(",", ".")) }; if (!d && GIDER_RE.test(k)) ekGider.push(Object.assign(x, { etiket: etiket(k, "Gider") })); else if (!d && /^gelir/i.test(k)) ekGelir.push(Object.assign(x, { etiket: etiket(k, "Gelir") })); else ek.push(x); } } };
    topla(c, "", 0);
    const toplam = (l) => l.reduce((t, x) => t + x.tutar, 0);
    const toplamGelir = gelirHasilat + gelirDiger + toplam(ekGelir), toplamGider = giderDiger + amortisman + toplam(ekGider), kar = n(c.kar);
    return { yil, bas, bit, mali: govde.attributes.isMali, unvan: String(c.unvan || ""), gelirHasilat, gelirDiger, giderDiger, amortisman, ekGelir, ekGider, toplamGelir, toplamGider, kar, ek: ek.slice(0, 40), uyusmuyor: Math.abs(toplamGelir - toplamGider - kar) > 0.5, sekil: sekil(c) };
  }
  /* ---- Z raporu: yeni nesil ÖKC aylık satış raporu bildirimleri (İnternet VD "ÖKC Bildirim Görüntüleme") ---- */
  async zRapor(yil, ay, vknIpucu) {
    yil = String(yil || ""); ay = String(ay || "").padStart(2, "0");
    if (!/^20\d{2}$/.test(yil) || !/^(0[1-9]|1[0-2])$/.test(ay)) throw new Error("Yıl ve ay seçin.");
    let gr; try { gr = await this.sideGiris("okc"); } catch (e) { if (e.oturum || e.yetki) throw e; throw new Error("Z raporu için İnternet Vergi Dairesi bağlantısı kurulamadı: " + String(e.message).slice(0, 120)); }
    const hedef = gr.y.redirectUrl, u = new URL(hedef), token = u.searchParams.get("token") || "", m = (v) => (v === undefined || v === null ? "" : String(v)), sayi = (v) => Number(String(v || "0").replace(",", ".")) || 0, adet = (v) => parseInt(v, 10) || 0;
    await this.gibGit(hedef);
    const hataMetni = (j) => ((j && j.messages) || []).map((x) => x && x.text).filter(Boolean).join(" ").slice(0, 200);
    const cagir = async (cmd, jp) => {
      const r = await this.gibGit(u.origin + "/intvrg_server/dispatch", "cmd=" + cmd + "&callid=" + Date.now().toString(36) + "-1&token=" + encodeURIComponent(token) + "&jp=" + encodeURIComponent(JSON.stringify(jp)), hedef);
      let j; try { j = JSON.parse(r.metin); } catch (e) { throw new Error("İnternet Vergi Dairesi beklenmeyen bir yanıt verdi."); }
      if (j && j.error && String(j.error) !== "0") throw new Error(hataMetni(j) || "İnternet Vergi Dairesi hatası.");
      return j;
    };
    const oz = await cagir("userSessionService_getUserSessionInfo", { token, rfDataInfo: [] }), od = (oz && oz.data && typeof oz.data === "object" ? oz.data : oz) || {};
    const adaylar = [...new Set([m(vknIpucu), m(od.KTCKN), m(od.GMSITCKIMLIKNO), m(od.GMSIVERGINO)].map((x) => x.replace(/\D/g, "")).filter((x) => /^\d{10,11}$/.test(x)))];
    if (!adaylar.length) throw new Error("Mükellefin T.C. / vergi kimlik numarası bulunamadı.");
    let veri = null, sonHata = null;
    for (const vkn of adaylar) {
      try { const j = await cagir("OKCIslemleriService_goruntule", { vkn, donemAy: ay, donemYil: yil, goruntuleTip: "1", okcTip: "2" }); const d = j && j.data; if (d && Array.isArray(d.donemOKCBildirimleri)) { veri = d.donemOKCBildirimleri; if (veri.length) break; } }
      catch (e) { sonHata = e; }
    }
    if (!veri) throw sonHata || new Error("Z raporu bilgisi alınamadı.");
    const satir = (d, a, t, n) => ({ ad: a, tutar: sayi(d[t]), adet: n ? adet(d[n]) : null });
    const bildirimler = veri.map((b) => {
      const d = b.detayBilgi || {}, oran = [0, 1, 8, 10, 18, 20].map((o) => ({ oran: o, tutar: sayi(d["satisKdv" + o]) }));
      return { yontem: m(b.bildirimYontem), tarih: m(b.bildirimTarih), raporNo: m(d.aylikSatisRaporNo), kdvSatis: oran, toplamSatis: oran.reduce((t, x) => t + x.tutar, 0), kdvToplam: sayi(d.kdvToplam),
        belge: [satir(d, "ÖKC fişleri", "okcfistutartutar", "okcfistutaradet"), satir(d, "Faturalar", "faturatutartutar", "faturatutaradet"), satir(d, "Serbest meslek makbuzu", "smmtutartutar", "smmtutaradet"), satir(d, "Müstahsil makbuzu", "muhtasiltutartutar", "muhtasiltutaradet"), satir(d, "Giriş / yolcu bileti", "gybilettutartutar", "gybilettutaradet"), satir(d, "Gider pusulası", "gpusulatutartutar", "gpusulatutaradet")],
        odeme: [satir(d, "Nakit", "nakitodemetutar", "nakitodemeadet"), satir(d, "Banka / kredi kartı", "bkkartodemetutar", "bkkartodemeadet"), satir(d, "Yemek kartı / çeki", "yemekkcodemetutar", "yemekkcodemeadet"), satir(d, "Diğer ödeme", "digerodemetutar", "digerodemeadet")],
        bilgi: [satir(d, "Fatura bilgi fişi", "faturabfistutar", "faturabfisadet"), satir(d, "Yemek kartı / çeki bilgi fişi", "yemekkcbfistutar", "yemekkcbfisadet"), satir(d, "Avans", "avansbfistutar", "avansbfisadet"), satir(d, "Fatura tahsilatı", "faturatahsilatbfistutar", "faturatahsilatbfisadet"), satir(d, "Otopark girişi", "otoparkbfistutar", "otoparkbfisadet"), satir(d, "Cari hesap tahsilatı", "carihesapbfistutar", "carihesapbfisadet"), satir(d, "Diğer bilgi fişi", "digerbfistutar", "digerbfisadet")] };
    });
    return { yil: Number(yil), ay, bildirimler };
  }
  /* ---- Araçlarım (Araç Bilgilerim): mevcut ya da geçmiş araçlar ---- */
  async aracListe(gecmis) {
    const y = await this.istek("POST", GW + "/api/aracBilgilerim/list", this.tablo({ sorgulamaTuru: gecmis ? "2" : "1" }, 100, { alan: "tescilTarihi", yon: "DESC" }), true);
    const dizi = (y && (Array.isArray(y.data) ? y.data : y.data && Array.isArray(y.data.data) ? y.data.data : [])) || [];
    const uyari = ((y && y.messages) || []).filter((m) => m && m.text).map((m) => m.text).join(" ");
    const al = ["plaka", "ozelPlaka", "tescilTarihi", "marka", "model", "tip", "cinsAd", "motorGucu", "silindirHacmi", "koltukSayisi", "tescilDurumu"];
    return { araclar: dizi.slice(0, 100).map((a) => { const r = {}; for (const k of al) if (a && a[k] !== undefined && a[k] !== null && a[k] !== "") r[k] = String(a[k]); return r; }), uyari, sekil: sekil(y) };
  }
  /* ---- POS İşlem Bilgilerim: banka ve ödeme kuruluşu POS tahsilatları (KDV dahil), ay bazında ---- */
  async posListe(yil, ay) {
    if (!/^\d{4}$/.test(String(yil)) || !/^(0?[1-9]|1[0-2])$/.test(String(ay))) throw new Error("Yıl ve ay seçin.");
    const govde = this.tablo({ yil: String(yil), ay: String(ay).padStart(2, "0") }, 200, { alan: "tutar", yon: "DESC" });
    const getir = async (yol) => {
      try { const y = await this.istek("POST", GW + "/mali-bilgiler/pos-islem/" + yol, govde, true); const d = (y && (Array.isArray(y.dataList) ? y.dataList : y.data && Array.isArray(y.data.dataList) ? y.data.dataList : [])) || []; return { satir: d.map((x) => ({ vkn: x.vkn || "", unvan: x.unvan || "", uyeIsyeriNo: x.uyeIsyeriNo || "", tutar: sayiya(x.tutar) })), y }; }
      catch (e) { if (e.oturum) throw e; if (e.bos) return { satir: [], y: null }; throw e; }
    };
    const [b, o] = await Promise.all([getir("banka-bilgileri"), getir("odeme-kurulus-bilgileri")]);
    const top = (l) => yuvarla(l.reduce((t, x) => t + x.tutar, 0));
    return { yil: Number(yil), ay: String(ay).padStart(2, "0"), banka: b.satir, odeme: o.satir, bankaToplam: top(b.satir), odemeToplam: top(o.satir), toplam: yuvarla(top(b.satir) + top(o.satir)), sekil: sekil(b.y || o.y) };
  }
  /* ---- İnteraktif Vergi Dairesi (ivd.gib.gov.tr) sayfaları: Dijital VD'den tek kullanımlık jetonla geçilir (portalın "İnteraktif VD" düğmesi).
   * Haciz sorguları bu sistemdedir (örn. page=P_INTVRG_INTVD_EHACIZ_BANKA_SRG). Yalnız okuma; adres/jeton günlüğe ya da arayüze yazılmaz. */
  async gibGit(url0, govde, ref) {
    const jar = (this.ivdCerez = this.ivdCerez || new Map()), yon = [];
    let url = url0;
    for (let n = 0; n < 6; n++) {
      let u; try { u = new URL(url); } catch (e) { throw new Error("İnteraktif Vergi Dairesi adresi geçersiz."); }
      if (u.protocol !== "https:" || !/(^|\.)(gib|defterbeyan)\.gov\.tr$/i.test(u.hostname)) throw new Error("İnteraktif Vergi Dairesi beklenmeyen bir adrese yönlendirdi (" + String(u.hostname).slice(0, 60) + "); durduruldu.");
      const h = { "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36", accept: "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8", "accept-language": "tr-TR,tr;q=0.9", referer: ref || "https://dijital.gib.gov.tr/" };
      if (govde != null && n === 0) { h["content-type"] = "application/x-www-form-urlencoded; charset=UTF-8"; h["x-requested-with"] = "XMLHttpRequest"; h.origin = u.origin; }
      const c = jar.get(u.hostname); if (c && c.size) h.cookie = [...c].map(([a, d]) => a + "=" + d).join("; ");
      let r; try { r = await fetch(u, { method: govde != null && n === 0 ? "POST" : "GET", body: govde != null && n === 0 ? govde : undefined, headers: h, redirect: "manual", signal: AbortSignal.timeout(25000) }); } catch (e) { throw new Error(e && (e.name === "TimeoutError" || e.name === "AbortError") ? "İnteraktif Vergi Dairesi 25 saniyede yanıt vermedi." : "İnteraktif Vergi Dairesi'ne ulaşılamadı: " + e.message); }
      for (const sc of (typeof r.headers.getSetCookie === "function" ? r.headers.getSetCookie() : [])) { const kv = sc.split(";")[0].trim(), i = kv.indexOf("="); if (i > 0) { let m = jar.get(u.hostname); if (!m) jar.set(u.hostname, (m = new Map())); m.set(kv.slice(0, i), kv.slice(i + 1)); } }
      if ([301, 302, 303, 307, 308].includes(r.status)) { yon.push(r.status + " " + u.pathname + " -> " + (r.headers.get("location") || "").replace(/token=[^&\s]+/gi, "token=<jeton>")); url = new URL(r.headers.get("location") || "/", u).href; continue; }
      const veri = Buffer.from(await r.arrayBuffer());
      return { url: u.href, durum: r.status, tur: r.headers.get("content-type") || "", metin: veri.toString("utf8"), veri, yon };
    }
    throw new Error("İnteraktif Vergi Dairesi çok fazla yönlendirme yaptı.");
  }
  /* SIDE sunucusuna (intvrg_server/dispatch ya da tvd_server/dispatch) menü tanımlarını sordurur: Z raporu / haciz gibi sayfaların gerçek adlarını ve komutlarını bulmak için (yalnız okuma) */
  /* Z raporu (yeni nesil ÖKC) Dijital VD'de ayrı bir girişle açılır (/tdvd/yeniNesilOkc-login); diğerleri intvrg / interaktif */
  async sideGiris(sistem) {
    const yollar = sistem === "ivd" ? ["/auth/tdvd/interaktif-login"] : sistem === "okc" ? ["/auth/tdvd/yeniNesilOkc-login", "/auth/tdvd/intvrg-login"] : sistem === "intvrg" ? ["/auth/tdvd/intvrg-login"] : ["/auth/tdvd/interaktif-login"]; let son = null;
    for (const yol of yollar) { try { const y = await this.istek("GET", GW + yol, undefined, true); if (y && y.redirectUrl) return { y, yol }; son = new Error("bağlantı adresi alınamadı" + (this.mesajMetni(y) ? ": " + this.mesajMetni(y) : "")); } catch (e) { if (e.oturum) throw e; son = e; } }
    throw son || new Error("bağlantı adresi alınamadı");
  }
  async sideKesif(sistem, ara, html) {
    const intvrg = sistem === "intvrg" || sistem === "okc", maske = (t) => String(t || "").replace(/(token|jeton|sid|session[a-z]*)=[^&"'\s;<>]+/gi, "$1=<jeton>").replace(/\b[0-9a-f]{32,}\b/gi, "<jeton>"), gunluk = [];
    let gr; try { gr = await this.sideGiris(sistem); } catch (e) { if (e.oturum) throw e; return "SIDE keşif: " + String(e.message).slice(0, 120) + ".\n\n"; } const y = gr.y, hedef = y.redirectUrl;
    const u = new URL(hedef), token = u.searchParams.get("token") || ""; await this.gibGit(hedef);
    /* sayfa önce userSessionService_getUserSessionInfo ile oturumu başlatır; menü/BF tanımları side-dispatch, iş servisleri server/dispatch adresindedir */
    const uyg = intvrg ? "/intvrg_server/dispatch" : "/tvd_server/dispatch"; 
    /* adresler ve komut adları sayfanın kendi ayarlarından okunur (SideModuleMap / SideDefaults); bulunamazsa bilinen değerler */
    let ayar = String(html || ""); const kok0 = u.origin + new URL(hedef).pathname.replace(/[^/]*$/, "");
    if (!/SideModuleMap/.test(ayar)) { for (const ad of ["js/cs/wt-script-1.jsp", "js/cs/wt-script-2.jsp"]) { try { const r = await this.gibGit(kok0 + ad + "?isAuthorized=true&lang=tr", undefined, hedef); ayar += "\n" + r.metin; } catch (e) { /* yok */ } } }
    const prod = (/prod\s*:\s*\{([\s\S]*?)\}\s*,?\s*\}\s*;/.exec(ayar) || [])[1] || "", yerel0 = /(\w+)\s*:\s*\{\s*side\s*:\s*"([^"]*)"\s*,\s*app\s*:\s*"([^"]*)"[^}]*isLocalModule\s*:\s*true/.exec(prod);
    const yerel = yerel0 || (() => { const x = /"(\w+)"\s*:\s*\{\s*"app"\s*:\s*"([^"]*)"\s*,\s*"side"\s*:\s*"([^"]*)"[^}]*"isLocalModule"\s*:\s*true/.exec(ayar); return x ? [null, x[1], x[3], x[2]] : null; })();
    const mutlak = (yol, taban) => { try { return new URL(String(yol).trim(), taban).pathname; } catch (e) { return ""; } };
    const sayfaYolu = new URL(hedef).pathname, uygA = (yerel && mutlak(yerel[3], u.origin + sayfaYolu)) || uyg, sideA = (yerel && mutlak(yerel[2], u.origin + sayfaYolu)) || (intvrg ? "/intvrg_side/side-dispatch" : "/tvd_side/side-dispatch");
    const oturumKomut = (/\['sn-getUserSessionInfo'\]\s*=\s*'([^']+)'/.exec(ayar) || [])[1] || "userSessionService_getUserSessionInfo", jetonAdi = (/\['param-token-key'\]\s*=\s*'([^']+)'/.exec(ayar) || [])[1] || "token";
    const yollar = [sideA, uygA]; const modller = [...prod.matchAll(/(\w+)\s*:\s*\{\s*side\s*:\s*"([^"]*)"\s*,\s*app\s*:\s*"([^"]*)"/g)].map((x) => x[1] + "(" + x[2].trim() + "," + x[3].trim() + ")").join(" ");
    gunluk.push("adresler: side=" + sideA + " app=" + uygA + " oturum=" + oturumKomut + " jeton=" + jetonAdi + (yerel ? " (sayfa ayarından)" : " (varsayılan)") + (modller ? " modüller: " + modller : ""));
    let oturumOzet = "", userid = "";
    try {
      const r0 = await this.gibGit(u.origin + uygA, "cmd=" + oturumKomut + "&callid=" + Date.now().toString(36) + "&" + jetonAdi + "=" + encodeURIComponent(token) + "&jp=" + encodeURIComponent(JSON.stringify({ token, rfDataInfo: [] })), hedef);
      let j0 = null; try { j0 = JSON.parse(r0.metin); } catch (e) { /* JSON değil */ }
      if (j0 && typeof j0 === "object") { const d0 = j0.data && typeof j0.data === "object" ? j0.data : j0; userid = String(d0.userid || d0.userId || d0.csapUserId || d0.kullaniciKodu || ""); oturumOzet = "HTTP " + r0.durum + " alanlar: " + Object.keys(d0).slice(0, 25).join(",") + (j0.error ? " · hata: " + maske(JSON.stringify(j0.messages || "")).slice(0, 120) : ""); }
      else oturumOzet = "HTTP " + r0.durum + " " + maske(r0.metin.replace(/\s+/g, " ")).slice(0, 160);
    } catch (e) { oturumOzet = String(e.message).slice(0, 120); }
    gunluk.push("oturum başlatma → " + oturumOzet + (userid ? " (userid var)" : " (userid yok)"));
    const kalip = ara || /ÖKC|OKC|Z\s*Rapor|Satış|Haciz|Yoklama/i, bulunan = [];
    const tumu = [], tumTara = (d, derin) => { if (!d || derin > 7 || tumu.length > 120) return; if (Array.isArray(d)) { d.forEach((x) => tumTara(x, derin + 1)); return; } if (typeof d !== "object") return; const m = [d.text, d.title].find((x) => typeof x === "string"); if (m || d.page) tumu.push((d.id || d.defId || "").toString().slice(0, 14) + " | " + String(m || "").slice(0, 60) + " | " + (d.page || "") + (Array.isArray(d.children) && d.children.length ? " | alt:" + d.children.length : "")); Object.values(d).forEach((x) => tumTara(x, derin + 1)); };
    const tara = (d, derin) => { if (!d || derin > 6 || bulunan.length > 60) return; if (Array.isArray(d)) { d.forEach((x) => tara(x, derin + 1)); return; } if (typeof d !== "object") return; const m = [d.text, d.title, d.label, d.name].find((x) => typeof x === "string"); if ((d.page || d.pageName) && m && kalip.test(m + " " + (d.page || d.pageName))) bulunan.push((d.defId || d.id || "") + " | " + m + " | " + (d.page || d.pageName)); Object.values(d).forEach((x) => tara(x, derin + 1)); };
    dis: for (const yol of yollar) for (const cmd of ["SIDE.GET_ALL_MENU_DEFINITIONS3", "SIDE.GET_ALL_MENU_DEFINITIONS2"]) for (const rn of ["", "menuDefRoot", "tdvd"]) {
      const govde = "cmd=" + cmd + "&callid=" + Date.now().toString(36) + "&" + jetonAdi + "=" + encodeURIComponent(token) + "&jp=" + encodeURIComponent(JSON.stringify({ csapUserId: userid, rn, isTest: false, lang: "tr" }));
      try {
        const r = await this.gibGit(u.origin + yol, govde, hedef.replace(/token=[^&]*/, "token=" + token)), ozet = maske(r.metin.replace(/\s+/g, " ")).slice(0, 260);
        let j = null; try { j = JSON.parse(r.metin); } catch (e) { /* JSON değil */ }
        if (j) { tara(j, 0); if (!tumu.length) tumTara(j, 0); gunluk.push(yol + " " + cmd + " rn=" + (rn || "-") + " → HTTP " + r.durum + " JSON " + r.metin.length + " bayt" + (bulunan.length ? "" : " · " + ozet.slice(0, 60))); if (bulunan.length) break dis; } else gunluk.push(yol + " " + cmd + " rn=" + (rn || "-") + " → HTTP " + r.durum + " " + ozet);
      } catch (e) { gunluk.push(yol + " " + cmd + " → " + String(e.message).slice(0, 100)); }
      if (bulunan.length) break dis;
    }
    /* 2. aşama: sayfa tanımı (BF) "<modül>.<sayfa>" adıyla side-dispatch'ten istenir; tanımın içindeki servis (komut) adları sorgunun nasıl yapıldığını gösterir */
    const modAd = (yerel && yerel[1]) || "iv", haciz = intvrg ? [] : ["P_INTVRG_INTVD_EHACIZ_BANKA_SRG", "P_INTVRG_INTVD_EHACIZ_ARAC_SRG"], bf = [];
    const menuSf = [...new Set(tumu.map((x) => x.split(" | ")[2]).filter((x) => x && /^P_/.test(x) && !/YABANCI/.test(x)))].slice(0, 14), okcSf = [...new Set(bulunan.map((x) => x.split(" | ")[2]).filter(Boolean))].slice(0, 4);
    const bfCoz = (metin) => { let j = null; try { j = JSON.parse(metin); } catch (e) { /* düz metin */ } const sc = String((j && j.data && j.data.bfscript) || metin || ""); if (j && j.error) return { hata: maske(JSON.stringify(j.messages || j.error)).slice(0, 200), sc: "" }; return { sc }; };
    const tamYaz = intvrg ? ["E_INTVRG_INNER_MENU", "P_INTVRG_MAIN_SORGULAMALAR"] : [];
    for (const sf of haciz.concat(okcSf, tamYaz, menuSf.filter((x) => !tamYaz.includes(x)))) {
      const ayrinti = haciz.includes(sf) || okcSf.includes(sf), tam = tamYaz.includes(sf); let sonuc = "";
      for (const ek of ["", "&module=" + encodeURIComponent(modAd) + "&pageName=" + encodeURIComponent(sf)]) {
        try {
          const jp = { userid, bfnames: [modAd + "." + sf], loadedList: [], params: {}, resourceBundleLang: "tr" };
          const r = await this.gibGit(u.origin + yollar[0], "cmd=SIDE.GET_EAGER_BF_DEFS&callid=" + Date.now().toString(36) + "&" + jetonAdi + "=" + encodeURIComponent(token) + ek + "&jp=" + encodeURIComponent(JSON.stringify(jp)), hedef), c = bfCoz(r.metin);
          if (c.hata) { sonuc = "hata: " + c.hata; continue; }
          if (!c.sc) { sonuc = "boş (" + r.metin.length + " bayt)"; continue; }
          const tek = (re, n) => [...new Set([...c.sc.matchAll(re)].map((m) => m[1]))].slice(0, n);
          const srv = tek(/CSCaller\.call\(\s*["']([^"']{3,100})["']/g, 12).concat(tek(/["'](?:sn|serviceName)["']\s*[:=]\s*["']([^"']{3,100})["']/g, 8)), sf2 = tek(/\b(P_[A-Z0-9_]{6,70})\b/g, 12), hid = tek(/\b(H[0-9a-f]{12})\b/g, 8), okc = tek(/([^"']{0,40}(?:OKC|ÖKC|ZRAPOR)[^"']{0,40})/gi, 6);
          sonuc = c.sc.length + " bayt · servis: " + (srv.join(", ") || "-") + " · sayfa: " + (sf2.join(", ") || "-") + (hid.length ? " · menü: " + hid.join(", ") : "") + (okc.length ? " · ÖKC: " + okc.join(" | ") : "");
          const adlar2 = tek(/["']([a-z][A-Za-z0-9]{2,40}_[a-zA-Z][A-Za-z0-9]{2,60})["']/g, 30); if (adlar2.length) sonuc += " · tırnaklı adlar: " + adlar2.join(", ");
          if (tam) sonuc += "\n      TAM METİN: " + maske(c.sc.replace(/\s+/g, " ")).slice(0, 5200);
          if (ayrinti) { const k0 = c.sc.indexOf("BFEngine.register(\"" + sf + "\""), onc = c.sc.slice(Math.max(0, (k0 < 0 ? c.sc.length : k0) - 3200), k0 < 0 ? c.sc.length : k0 + 40); sonuc += "\n      SAYFA KODU (kayıt öncesi): " + maske(onc.replace(/\s+/g, " ")); }
          if (ayrinti) { const o = [...c.sc.matchAll(/CSCaller\.call\(/g)].slice(0, 3).map((m) => maske(c.sc.slice(Math.max(0, m.index - 150), m.index + 650).replace(/\s+/g, " "))); if (o.length) sonuc += "\n      örnek çağrılar:\n      " + o.join("\n      ---\n      "); }
          break;
        } catch (e) { sonuc = String(e.message).slice(0, 100); }
      }
      bf.push(modAd + "." + sf + " → " + sonuc);
    }
    const kod = [];
    /* 3. aşama: sayfanın konsolundan öğrenilen servis adları uygulama adresinden doğrudan denenir (yalnız okuma; kişisel sayılar maskelenir) */
    const servisler = [];
    if (intvrg) {
      const maskeK = (t) => maske(String(t || "").replace(/\s+/g, " ")).replace(/\b\d{10,11}\b/g, "<no>");
      for (const [cmd, jp] of [["menuService_getMenuJSON", {}], ["intVrgMenuService_anaMenuYukle", {}], ["OKCIslemleriService_goruntule", {}]]) {
        try {
          const r = await this.gibGit(u.origin + uygA, "cmd=" + cmd + "&callid=" + Date.now().toString(36) + "&" + jetonAdi + "=" + encodeURIComponent(token) + "&jp=" + encodeURIComponent(JSON.stringify(jp)), hedef), t = maskeK(r.metin);
          const okc = [...t.matchAll(/OKC|ÖKC/gi)].slice(0, 4).map((m) => t.slice(Math.max(0, m.index - 150), m.index + 300));
          servisler.push(cmd + " jp=" + JSON.stringify(jp) + " → HTTP " + r.durum + " " + r.metin.length + " bayt\n   " + t.slice(0, 700) + (okc.length ? "\n   ÖKC geçen yerler:\n   " + okc.join("\n   ---\n   ") : ""));
        } catch (e) { servisler.push(cmd + " → " + String(e.message).slice(0, 100)); }
      }
    }
    return "[SIDE keşif] giriş: " + gr.yol + "\n" + (bulunan.length ? "Menüde bulunan sayfalar (kod | ad | sayfa):\n" + [...new Set(bulunan)].join("\n") + "\n\n" : "") + (tumu.length ? "Menü kayıtları (kod | ad | sayfa):\n" + [...new Set(tumu)].join("\n") + "\n\n" : "") + "Denemeler:\n" + gunluk.slice(0, 16).join("\n") + (bf.length ? "\nSayfa tanımı:\n" + bf.join("\n") : "") + (servisler.length ? "\nServis denemeleri:\n" + servisler.join("\n") : "") + "\n\n";
  }
  async interaktifSayfa(sayfa, derin, sistem) {
    const intvrg = sistem === "intvrg" || sistem === "okc"; /* İnternet Vergi Dairesi (intvrg.gib.gov.tr): ÖKC / Z raporu bu sistemdedir */
    if (!(intvrg && !sayfa) && !/^[A-Z0-9_]{5,80}$/.test(String(sayfa))) throw new Error("Geçersiz sayfa.");
    let gr; try { gr = await this.sideGiris(sistem); } catch (e) { if (e.oturum) throw e; throw new Error("İnteraktif Vergi Dairesi " + e.message + "."); }
    const y = gr.y, hedef = y.redirectUrl;
    const r = await this.gibGit(sayfa ? hedef + (hedef.includes("?") ? "&" : "?") + "page=" + sayfa : hedef);
    const maske = (t) => String(t || "").replace(/(token|jeton|sid|session[a-z]*)=[^&"'\s;<>]+/gi, "$1=<jeton>").replace(/\b[0-9a-f]{32,}\b/gi, "<jeton>");
    const { sade, formlar, tablolar, hamMaskeli, formCoz } = sgkYardim, html = r.metin, ham = html.replace(/<style[\s\S]*?<\/style>/gi, "");
    const betikler = [...html.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)].map((m) => maske(m[1])).slice(0, 12), cerceveler = [...html.matchAll(/<i?frame\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)].map((m) => maske(m[1])).slice(0, 6);
    let betikOzet = "";
    if (derin) {
      const satir = [...html.matchAll(/<script\b(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1].replace(/\s+/g, " ").trim()).filter((x) => x.length > 20).slice(0, 4);
      if (satir.length) betikOzet += "[sayfadaki betikler]\n" + satir.map((x) => x.slice(0, 1200)).join("\n---\n") + "\n\n";
      /* gömülü betiklerin tamamından: kayıtlı sayfa (BF) adları, servis (komut) adları ve ÖKC / Z raporu / haciz geçen yerler */
      const tumBetik = [...html.matchAll(/<script\b(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]).join("\n"), tek = (re, n) => [...new Set([...tumBetik.matchAll(re)].map((m) => m[1]))].slice(0, n);
      const bfAd = tek(/BFEngine\.register\(\s*["']([^"']+)["']/g, 90), servis = tek(/CSCaller\.call\(\s*["']([^"']{3,100})["']/g, 90).concat(tek(/["'](?:sn|serviceName)["']\s*[:=]\s*["']([^"']{3,100})["']/g, 60)), sfAd = tek(/\b(P_[A-Z0-9_]{6,70})\b/g, 90);
      const okcBag = [...tumBetik.matchAll(/OKC|ÖKC|ZRAPOR|Z_RAPOR|EHACIZ/gi)].slice(0, 6).map((m) => tumBetik.slice(Math.max(0, m.index - 200), m.index + 400).replace(/\s+/g, " "));
      betikOzet += "[gömülü betik özeti: " + tumBetik.length + " bayt]\nsayfa/BF adları: " + (bfAd.join(" | ") || "-") + "\nservisler: " + (servis.join(" | ") || "-") + "\nP_ adları: " + (sfAd.join(" | ") || "-") + (okcBag.length ? "\nÖKC/haciz geçen yerler:\n" + okcBag.join("\n---\n") : "") + "\n\n";
      try { betikOzet += await this.sideKesif(sistem, undefined, html); } catch (e) { betikOzet += "[SIDE keşif] hata: " + String(e.message).slice(0, 160) + "\n\n"; } /* sayfa tek sayfalık uygulama (initSide): arka plan adreslerini bulmak için betiklerden uç/adres kalıpları ve sayfa adının geçtiği yerler çıkarılır (yalnız okuma) */
      const taban = new URL(r.url), parca = [];
      for (const b of [...html.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)].map((m) => m[1]).filter((b) => !/jquery/i.test(b)).slice(0, 8)) {
        try {
          const g = await this.gibGit(new URL(b, taban).href), js = g.metin.slice(0, 900000), ad = b.replace(/\?.*$/, "");
          const uc = [...new Set([...js.matchAll(/["'`]([\w./-]*(?:\.jsp|\.do|\.action|\/rest\/|\/api\/|dispatch|\/service)[\w./?=&%-]*)["'`]/g)].map((m) => m[1]).filter((x) => x.length > 4 && x.length < 120))].slice(0, 40);
          const bag = [...js.matchAll(sayfa ? new RegExp(String(sayfa).replace(/_[A-Z]+$/, "").slice(0, 28), "g") : /Aylık\s*Satış|Satış\s*Rapor|YNOKC|YN_OKC|OKCBildirim|DonemSorgula|Dönem\s*Sorgula|Z\s*Rapor|ZRAPOR/gi)].slice(0, 5).map((m) => js.slice(Math.max(0, m.index - 150), m.index + 350).replace(/\s+/g, " "));
          const ajax = [...js.matchAll(/(?:\$\.ajax|\$\.post|XMLHttpRequest|fetch)\s*\(?[^;]{0,160}/g)].slice(0, 4).map((m) => m[0].replace(/\s+/g, " "));
          const bagla = (kalip, n, boy) => [...js.matchAll(kalip)].slice(0, n).map((m) => js.slice(Math.max(0, m.index - 120), m.index + boy).replace(/\s+/g, " "));
          const yan = /side-common|side-bc|lib_tv|side-user/.test(ad) ? [["çağrı", bagla(/this\.call=function\(cmd,callParams,config\)/g, 1, 3200)], ["initSide", bagla(/function\s+initSide|initSide\s*=/g, 2, 1500)], ["sayfa-adları", [...new Set([...js.matchAll(/P_INTVRG[A-Z0-9_]{4,60}/g)].map((m) => m[0]))].slice(0, 60)], ["cmd", [...new Set([...js.matchAll(/["']?cmd["']?\s*[:=]\s*["']([^"']{3,70})["']/g)].map((m) => m[1]))].slice(0, 50)], ["haciz", bagla(/EHACIZ|e-?haciz/gi, 3, 500)], ["GIBIntra", bagla(/GIBIntraServiceCall\s*[:=]\s*function|libTvdGIBIntraUtil\s*=\s*\{/g, 3, 1800)]] : /wt-script-1/.test(ad) ? [["içerik", [js.replace(/\s+/g, " ").slice(0, 3800)]]] : [];
          parca.push("# " + ad + " (" + g.metin.length + " bayt)" + yan.filter((x) => x[1].length).map((x) => "\n[" + x[0] + "] " + x[1].join(" ... ")).join("") + "\nuçlar: " + (uc.join(" | ") || "-") + (ajax.length ? "\najax: " + ajax.join(" || ") : "") + (bag.length ? "\nsayfa adı geçen yer: " + bag.join(" ... ") : ""));
        } catch (e) { parca.push("# " + b + " okunamadı: " + e.message); }
      }
      betikOzet = maske(betikOzet + parca.join("\n\n")).slice(0, 36000);
    }
    return { betikOzet, uyari: "", ciftler: [], borc: null, isyeri: null, dugmeler: [], adres: maske(r.url.replace(/^https:\/\/[^/]+/, "")) + " (HTTP " + r.durum + ")", baslik: sade((/<title>([\s\S]*?)<\/title>/i.exec(html) || [])[1] || ""), metin: sade(html).slice(0, 1500),
      formlar: formCoz(html).map((f) => ({ eylem: maske(f.eylem), yontem: f.yontem, gizli: Object.keys(f.gizli), secimler: f.secimler })), alanlar: formlar(html), tablolar: tablolar(html),
      baglantilar: cerceveler.map((c) => ({ tur: "çerçeve", metin: "", href: c })).concat(betikler.map((b) => ({ tur: "betik", metin: "", href: b }))), yonlendirme: r.yon, satirlar: [], tabloHam: "", ham: maske(hamMaskeli(ham.slice(Math.max(0, ham.search(/<body/i)), undefined), 4500)) };
  }
  /* ---- Onay SMS telefonu (profil → telefon güncelle): mevcut numara, yeni numaraya kod, kodla güncelleme ---- */
  async telefonBilgi() {
    const y = await this.istek("GET", GW + "/api/sms/get-iletisim-bilgileri", undefined, true);
    const t = String((y && (y.telefon || (y.data && y.data.telefon))) || "").replace(/\D/g, "");
    return { telefon: t, sekil: sekil(y) };
  }
  async telefonKodIste(kimlik, tel) {
    if (!/^\d{10,11}$/.test(String(kimlik))) throw new Error("Mükellefin VKN/TCKN bilgisi eksik.");
    if (!/^05\d{9}$/.test(String(tel))) throw new Error("Cep telefonunu 05XX XXX XX XX biçiminde yazın.");
    const y = await this.istek("GET", GW + "/api/sms/send-sms-with-no?tcknVkn=" + kimlik + "&telNo=" + String(tel).slice(1) + "&islemTuru=7", undefined, true); /* portal numarayı başında 0 olmadan (5XX XXX XX XX, 10 hane) bekler */
    return { tamam: true, mesaj: this.mesajMetni(y) || "Onay kodu yeni numaraya gönderildi.", sekil: sekil(y) };
  }
  async telefonGuncelle(tel, kod) {
    if (!/^05\d{9}$/.test(String(tel))) throw new Error("Cep telefonunu 05XX XXX XX XX biçiminde yazın.");
    if (!/^\d{6}$/.test(String(kod || ""))) throw new Error("6 haneli SMS kodunu yazın.");
    /* profildeki numara 10 haneli (başında 0 yok) tutulur; önce 10 haneli denenir, “uzunluğu geçersiz” denirse 11 haneli (0'lı) gönderilir */
    let y = null, m = [], hata = "";
    for (const no of [String(tel).slice(1), String(tel)]) {
      y = await this.istek("POST", GW + "/auth/login/user/change-phone-number", { smsKod: String(kod), telNo: no }, true);
      m = ((y && y.messages) || []).filter((x) => x && x.text); hata = m.filter((x) => x.type === "ERROR").map((x) => x.text).join(" ");
      if (!hata || !/uzunlu|ge[çc]ersiz/i.test(hata)) break;
    }
    if (hata) throw new Error(hata.slice(0, 200));
    return { tamam: true, mesaj: m.map((x) => x.text).join(" ") || "Telefon numarası güncellendi.", sekil: sekil(y) };
  }
}

/* deneme kipi: gerçek GİB'e gitmez. Doğrulama kodu her zaman "7K3PQ2". */
class SahteIvd {
  constructor(k) { this.k = k; this.token = null; this.cid = null; }
  get girildi() { return !!this.token; }
  async cikis() { this.token = null; this.cid = null; }
  async captcha() {
    this.cid = "sahte";
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="50"><rect width="160" height="50" fill="#eef"/><text x="14" y="36" font-size="30" font-family="monospace" fill="#223">7K3PQ2</text></svg>';
    return { resim: "data:image/svg+xml;base64," + Buffer.from(svg).toString("base64") };
  }
  async giris(dk) {
    if (!this.cid) throw new Error("Önce doğrulama kodu resmini isteyin.");
    this.cid = null;
    if (String(dk || "").trim().toUpperCase() !== "7K3PQ2") { const e = new Error("Dijital Vergi Dairesi girişi başarısız: Doğrulama kodu hatalı."); e.giris = true; throw e; }
    this.token = "sahte-token";
  }
  async borc() {
    const liste = { borclar: [
      { vergiTuru: "0032 GELİR GEÇİCİ VERGİ", donem: "2026/04-2026/06", vadeTarihi: "2026-08-17T00:00:00", asilBorc: 26556.75, gecikmeZammi: 2096.28, toplam: 28653.03, belgeNo: "2026081401OFa0000313", vdAdi: "ÖRNEK" },
      { vergiTuru: "0015 KDV", donem: "2026/09", vadeTarihi: "2027-12-26T00:00:00", asilBorc: 35850, gecikmeZammi: 0, toplam: 35850, belgeNo: "2026102601KDV0000001", vdAdi: "ÖRNEK" }
    ] };
    const ozet = { ozetBilgi: [{ tip: "1", tipAciklama: "Vadesi Geçmiş", toplam: "28653.03", toplamGzSum: "2096.28", toplamVabSum: "26556.75" }, { tip: "2", tipAciklama: "Vadesi Geçmemiş", toplam: "35850.00", toplamGzSum: "0.00", toplamVabSum: "35850.00" }, { tip: "3", tipAciklama: "Toplam", toplam: "64503.03", toplamGzSum: "2096.28", toplamVabSum: "62406.75" }], hesaplamaZamani: "2026-10-21T03:40:00" };
    return Object.assign(borcDuzenle(ozet, liste), { sekil: sekil({ ozet, liste }) });
  }
  async tebligat() {
    const d = [
      { belgeTuruAciklama: "ODEME EMRI", belgeNo: "2026091366OEY0001088", tarafId: "T1", tarafSecureId: "S1", tebligId: "B1", tebligSecureId: "C1", altKurum: "ÜMRANİYE VERGİ DAİRESİ MÜDÜRLÜĞÜ", kurumAciklama: "VERGİ DAİRESİ", gonderimZamani: "18/09/2026 16:44:48", tebligZamani: "2026-09-18T16:44:48", gerceklesenOtomatikOkunmaZamani: "2026-09-23T16:46:00" },
      { belgeTuruAciklama: "BILGI ISTEME YAZISI", belgeNo: "2026101577BIY0000077", tarafId: "T1", tarafSecureId: "S1", tebligId: "B1", tebligSecureId: "C1", altKurum: "ÜMRANİYE VERGİ DAİRESİ MÜDÜRLÜĞÜ", kurumAciklama: "VERGİ DAİRESİ", gonderimZamani: "15/10/2026 10:00:00", tebligZamani: "2026-10-15T10:00:00" },
      { belgeTuruAciklama: "TAHAKKUK BILDIRIMI", belgeNo: "2026082866TBY0000012", tarafId: "T1", tarafSecureId: "S1", tebligId: "B1", tebligSecureId: "C1", altKurum: "ÜMRANİYE VERGİ DAİRESİ MÜDÜRLÜĞÜ", kurumAciklama: "VERGİ DAİRESİ", gonderimZamani: "28/08/2026 09:00:00", tebligZamani: "2026-08-28T09:00:00", mukellefOkumaZamani: "2026-08-29T08:00:00" },
      { belgeTuruAciklama: "IHBARNAME", belgeNo: "2026071213AZL0000000", tarafId: "T1", tarafSecureId: "S1", tebligId: "B1", tebligSecureId: "C1", altKurum: "ÜMRANİYE VERGİ DAİRESİ", kurumAciklama: "VERGİ DAİRESİ", gonderimZamani: "12/07/2026 10:00:00", tebligZamani: "2026-07-12T10:00:00" },
      { belgeTuruAciklama: "VDK Belgesi", belgeNo: "29.09.2026/E.21692", tarafId: "T1", tarafSecureId: "S1", tebligId: "B1", tebligSecureId: "C1", altKurum: "İSTANBUL SEKTÖREL-1", kurumAciklama: "VERGİ DENETİM KURULU", gonderimZamani: "29/09/2026 14:00:00", tebligZamani: "2026-09-29T14:00:00" },
      { belgeTuruAciklama: "KEYS-YAZI", belgeNo: "2026081977OER1115704", tarafId: "T1", tarafSecureId: "S1", tebligId: "B1", tebligSecureId: "C1", altKurum: "ÜMRANİYE VERGİ DAİRESİ", kurumAciklama: "GELİR İDARESİ BAŞKANLIĞI", gonderimZamani: "19/08/2026 15:40:00", tebligZamani: "2026-08-19T15:40:00", mukellefOkumaZamani: "2026-08-19T16:00:00" },
      { belgeTuruAciklama: "İdari Para Cezası Karar Tutanağı", belgeNo: "TA-02222222", tarafId: "T1", tarafSecureId: "S1", tebligId: "B1", tebligSecureId: "C1", altKurum: "Trafik Denetleme", kurumAciklama: "Emniyet Genel Müdürlüğü", gonderimZamani: "21/10/2026 09:36:00", tebligZamani: "2026-10-21T09:36:00" },
      { belgeTuruAciklama: "Trafik İdari Para Cezası Karar Tutanağı", belgeNo: "TA-01510510", tarafId: "T1", tarafSecureId: "S1", tebligId: "B1", tebligSecureId: "C1", altKurum: "Jandarma Genel Komutanlığı", kurumAciklama: "JANDARMA GENEL KOMUTANLIĞI", gonderimZamani: "08/04/2026 09:36:00", tebligZamani: "2026-04-08T09:36:00" }
    ];
    return { kayitlar: kayitlar(d), say: { digerKurumOkunmamisTebligatSayisi: 2, digerKurumOkunmusTebligatSayisi: 1, digerKurumArsivlenmisTebligatSayisi: 0 }, toplam: 3, sekil: sekil(d) };
  }
  async belgeListe() { this.belgeler = [{ adi: "Ödeme emri" }]; return { belgeler: [{ n: 0, ad: "Ödeme emri", uzanti: "pdf", ek: false }, { n: 1, ad: "Ek: hesap dökümü", uzanti: "pdf", ek: true }], sekil: {} }; }
  async belgeIndir(n) {
    if (!(n >= 0 && n < 2)) throw new Error("Belge bulunamadı; tebligatı yeniden açın.");
    const pdf = "%PDF-1.1\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 120]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n4 0 obj<</Length 44>>stream\nBT /F1 18 Tf 20 60 Td (ORNEK TEBLIGAT) Tj ET\nendstream endobj\n5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R/Size 6>>\n%%EOF";
    return { veri: Buffer.from(pdf), tur: "application/pdf", satir: true, ad: "tebligat.pdf" };
  }
  async yaziListe() { const d = this.yazilar = this.yazilar || [{ ad: "Borç Durum Yazısı", talep: "2026-10-20T10:15:00", cevap: "2026-10-20T11:02:00", durum: 1, eposta: "ornek@ornek.com" }]; return { yazilar: d.map((x, n) => Object.assign({ n }, x)), sekil: {} }; }
  async tebligatIletisim() { this.tebIletisim = this.tebIletisim || [{ tckn: "12345678901", vkn: "1111111111", unvan: "ÖRNEK MÜKELLEF", cep1: "05320000000", cep2: "", ep1: "ornek@ornek.com", ep2: "" }]; return { kayitlar: this.tebIletisim.map((d, n) => Object.assign({ n, guncellenebilir: !!d.tckn }, d)), sekil: "" }; }
  async tebligatIletisimKodIste(n, tel) { if (!(this.tebIletisim || [])[n]) throw new Error("Kayıt bulunamadı."); if (!/^05\d{9}$/.test(String(tel))) throw new Error("Cep telefonunu 05XX XXX XX XX biçiminde yazın."); this.bekleyenTebTel = tel; return { tamam: true, mesaj: "Onay kodu yeni numaraya gönderildi.", sekil: "" }; }
  async tebligatIletisimGuncelle(n, p) { const k = (this.tebIletisim || [])[n]; if (!k) throw new Error("Kayıt bulunamadı."); if (p.kod !== "123456") throw new Error("Bilgiler güncellenmedi: SMS kodu hatalı."); Object.assign(k, { cep1: p.cep1, cep2: p.cep2 || "", ep1: p.ep1, ep2: p.ep2 || "" }); return { tamam: true, mesaj: "e-Tebligat bildirim bilgileriniz güncellendi.", sekil: "" }; }
  async beyannameListe(bas, bit, vkn, ekle) { const taban0 = ekle ? (this.beyannameler || []).length : 0, eski = ekle ? (this.beyannameler || []) : []; const yeniB = [{ oid: "B1", tur: "KDV1_45", bas: "2026-09", bit: "2026-09", aciklama: "", kaynak: "internet" }, { oid: "B2", tur: "MUHSGK_21", bas: "2026-09", bit: "2026-09", aciklama: "", kaynak: "internet" }, { oid: "B3", tur: "KDV1_45", bas: "2026-03", bit: "2026-03", aciklama: "SEHVEN BİLDİRİLMİŞTİR.", kaynak: "internet" }, { oid: "B4", tur: "GGECICI_24", bas: "2026-04", bit: "2026-06", aciklama: "", kaynak: "internet" }, { oid: "B4b", tur: "GGECICI_24", bas: "2026-04", bit: "2026-06", aciklama: "", kaynak: "internet" }, { oid: "B5", tur: "GELIR_1", bas: "2025-01", bit: "2025-12", aciklama: "", kaynak: "internet" }, { oid: "B6", tur: "GELIR_1", bas: "2024-01", bit: "2024-12", aciklama: "", kaynak: "internet" }].filter((b) => b.bas >= bas.slice(0, 7) && b.bit <= bit.slice(0, 7)); this.beyannameler = eski.concat(yeniB); return { beyannameler: yeniB.map((b, i) => Object.assign({ n: taban0 + i, sira: b.oid }, b)), sekil: "" }; }
  async beyannameIndir(n) { const b = (this.beyannameler || [])[n]; if (!b) throw new Error("Beyanname bulunamadı; listeyi yenileyin."); const pdf = "%PDF-1.1\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 120]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n4 0 obj<</Length 44>>stream\nBT /F1 10 Tf 20 60 Td (ORNEK BEYANNAME ONAY ZAMANI : " + (n % 2 ? "15.08.2026 10:00:00" : "10.08.2026 09:00:00") + " VERILEN EK : " + (b.oid === "B6" ? "Hesap Ozeti" : "Bilanco") + (/^GGECICI/.test(b.tur) ? " Zarar Toplami 0,00 Kar Toplami 15.432,10 Donem Kari 15.432,10" : "") + (/^MUHSGK/.test(b.tur) ? " DONEM TIPI Aylik MATRAH VE VERGI BILDIRIMI 022 2.290,00 458,00 041 18.750,00 3.750,00 Toplam 21.040,00 4.208,00" : "") + ") Tj ET\nendstream endobj\n5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF"; return { veri: Buffer.from(pdf), tur: "application/pdf", satir: true, ad: "beyanname-" + b.tur + ".pdf" }; }
  async geciciKar(yil, vkn) { await this.beyannameListe("2026-01", "2026-12", vkn, true); const l = (this.beyannameler || []).map((b, n) => Object.assign({ n }, b)).filter((b) => /^GGECICI/.test(b.tur)), b = l[l.length - 1]; if (!b) return { yok: true }; const d = await this.beyannameIndir(b.n), r = geciciKarOku(d.veri); return { yil: 2026, tur: "GGECICI", bas: b.bas, bit: b.bit, tutar: r ? r.tutar : null, etiket: r ? r.etiket : "", n: b.n, hata: r ? "" : "Beyanname PDF'inde dönem kârı/zararı satırı okunamadı." }; }
  async guncelKira(vkn) { await this.beyannameListe("2026-01", "2026-12", vkn, true); const b = (this.beyannameler || []).map((x, n) => Object.assign({ n }, x)).filter((x) => /^MUHSGK/.test(x.tur)).pop(); if (!b) return { yok: true }; const d = await this.beyannameIndir(b.n), r = muhtasarKiraOku(d.veri); if (!r || r.net == null) return r && r.belirsiz ? { belirsiz: true, tani: r.tani } : { yok: true }; const ay = Math.max(1, (+b.bit.slice(0, 4) - +b.bas.slice(0, 4)) * 12 + (+b.bit.slice(5) - +b.bas.slice(5)) + 1); return { bas: b.bas, bit: b.bit, ay, brut: r.brut, stopaj: r.stopaj, net: r.net, tutar: Math.round((r.net / ay) * 100) / 100, n: b.n }; }
  async dilekceHazirla() { this.dilekceHazir = { adres: "ÖRNEK MAH. DENEME SK. NO:1 ÜMRANİYE/İSTANBUL", adresNo: "1", vdler: [{ kod: "034255", ad: "Ümraniye Vergi Dairesi" }, { kod: "034001", ad: "Kadıköy Vergi Dairesi" }] }; return { adres: this.dilekceHazir.adres, vdler: this.dilekceHazir.vdler }; }
  async dilekceSmsGonder() { return { tamam: true, mesaj: "Doğrulama kodu telefona gönderildi." }; }
  async genelDilekceKaydet(p) { if (!this.dilekceHazir) throw new Error("Önce dilekçe formunu açın."); if (p.smsKod !== "123456") throw new Error("Dilekçe kaydedilmedi: SMS kodu hatalı."); this.dilekceler = this.dilekceler || []; this.dilekceler.unshift({ oid: "D" + Date.now(), secureId: "s", konu: "Genel Amaçlı Dilekçe", sayi: 1, zaman: new Date().toISOString().slice(0, 19).replace("T", " "), birim: (this.dilekceHazir.vdler.find((d) => d.kod === p.vdKodu) || {}).ad || "" }); this.sonDilekce = p; return { tamam: true, evrakOid: "E1", mesaj: "Dilekçeniz kaydedildi." }; }
  async dilekcelerimListe() { this.dilekceler = this.dilekceler && this.dilekceler.length ? this.dilekceler : [{ oid: "D1", secureId: "s1", konu: "Genel Amaçlı Dilekçe", sayi: 1, zaman: "2026-10-28 11:20", birim: "Ümraniye Vergi Dairesi" }, { oid: "D2", secureId: "s2", konu: "Borç Durum Yazısı", sayi: 1, zaman: "2026-10-20 10:15", birim: "Ümraniye Vergi Dairesi" }]; return { dilekceler: this.dilekceler.map((d, n) => ({ n, konu: d.konu, sayi: d.sayi, zaman: d.zaman, birim: d.birim })), sekil: {} }; }
  async dilekceDurum(n) { if (!(this.dilekceler || [])[n]) throw new Error("Dilekçe bulunamadı; listeyi yenileyin."); return { durumlar: ["Dilekçeniz alınmıştır.", "Vergi dairesinde işleme alındı."], sekil: {} }; }
  async dilekceEvrakListe(n) { if (!(this.dilekceler || [])[n]) throw new Error("Dilekçe bulunamadı; listeyi yenileyin."); this.dilekceEvrak = [{ adi: "Üst yazı", uzanti: "pdf", tur: "Üst yazı" }, { adi: "Ek-1", uzanti: "pdf", tur: "Ek" }]; return { belgeler: this.dilekceEvrak.map((e, k) => ({ n: k, ad: e.adi, tur: e.tur, uzanti: e.uzanti })), sekil: {} }; }
  async dilekceBelgeIndir(k) { const e = (this.dilekceEvrak || [])[k]; if (!e) throw new Error("Evrak bulunamadı."); const pdf = "%PDF-1.1\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 120]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n4 0 obj<</Length 44>>stream\nBT /F1 18 Tf 20 60 Td (ORNEK DILEKCE EVRAKI) Tj ET\nendstream endobj\n5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF"; return { veri: Buffer.from(pdf), tur: "application/pdf", satir: true, ad: e.adi + ".pdf" }; }
  async mukellefiyetYaziIste(p) { this.yazilar = this.yazilar || []; this.yazilar.unshift({ ad: "Mükellefiyet Yazısı", talep: new Date().toISOString().slice(0, 19), cevap: new Date().toISOString().slice(0, 19), durum: 1, eposta: p.eposta }); return { tamam: true, mesaj: "Mükellefiyet yazısı talebiniz işleme alındı.", sekil: {} }; }
  async yaziIste(p) { this.yazilar = this.yazilar || []; this.yazilar.unshift({ ad: "Borç Durum Yazısı", talep: new Date().toISOString().slice(0, 19), cevap: "", durum: 9, eposta: p.eposta }); this.sonIste = p; return { tamam: true, mesaj: "Talebiniz işleme alındı.", sekil: {} }; }
  async yaziIndir(n) {
    const d = (this.yazilar || [])[n]; if (!d) throw new Error("Yazı bulunamadı; listeyi yenileyin."); if (d.durum !== 1) throw new Error("Bu talep henüz cevaplanmadı; cevaplanınca PDF açılabilir.");
    const pdf = "%PDF-1.1\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 120]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n4 0 obj<</Length 44>>stream\nBT /F1 18 Tf 20 60 Td (ORNEK BORC DURUM YAZISI) Tj ET\nendstream endobj\n5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R/Size 6>>\n%%EOF";
    return { veri: Buffer.from(pdf), tur: "application/pdf", satir: true, ad: "borc-durum-yazisi.pdf" };
  }
  async levhaListe(yil) { this.levhalar = [{ vergiDairesi: "ÖRNEK VERGİ DAİRESİ MÜDÜRLÜĞÜ", vergiTuru: "Gelir Vergisi", onayKodu: "OLD00001", onayZamani: "10.01." + yil + " 09:00" }, { vergiDairesi: "ÖRNEK VERGİ DAİRESİ MÜDÜRLÜĞÜ", vergiTuru: "Gelir Vergisi", onayKodu: "ABC12345", onayZamani: "01.02." + yil + " 10:15" }, { vergiDairesi: "ÖRNEK VERGİ DAİRESİ MÜDÜRLÜĞÜ", vergiTuru: "Gelir Vergisi", onayKodu: "OLD00002", onayZamani: "20.01." + yil + " 11:30" }, { vergiDairesi: "ÖRNEK VERGİ DAİRESİ MÜDÜRLÜĞÜ", vergiTuru: "KDV", onayKodu: "XYZ98765", onayZamani: "01.02." + yil + " 10:16" }]; return { yil: Number(yil), levhalar: this.levhalar.map((d, n) => Object.assign({ n }, d)), sekil: {} }; }
  async levhaIndir(n, dil) {
    if (!(this.levhalar || [])[n]) throw new Error("Vergi levhası bulunamadı; listeyi yenileyin.");
    const pdf = "%PDF-1.1\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 120]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n4 0 obj<</Length 44>>stream\nBT /F1 18 Tf 20 60 Td (ORNEK VERGI LEVHASI " + (dil === "en" ? "EN" : "TR") + ") Tj ET\nendstream endobj\n5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R/Size 6>>\n%%EOF";
    return { veri: Buffer.from(pdf), tur: "application/pdf", satir: true, ad: "e-vergi-levhasi.pdf" };
  }
  async gelen() { const d = [{ unvan: "ÖRNEK TEDARİKÇİ A.Ş.", faturaNo: "ABC2026000000012", duzenlenmeTarihi: "12.10.2026", toplamTutar: 11800, odenecekTutar: 11800, vergilerTutari: 1800, paraBirimi: "TRY" }]; return { kayitlar: kayitlar(d), sekil: sekil(d) }; }
  async interaktifSayfa(sayfa, derin) { if (sayfa && !/^[A-Z0-9_]{5,80}$/.test(String(sayfa))) throw new Error("Geçersiz sayfa."); return { betikOzet: derin ? "# js/cs/side-common.js (123 bayt)\nuçlar: ornek.jsp" : "", uyari: "", ciftler: [], borc: null, isyeri: null, dugmeler: [], adres: "/tvd_side/index.jsp?token=<jeton> (HTTP 200)", baslik: "Örnek haciz sorgusu", metin: "Örnek içerik: kayıt bulunamadı.", formlar: [], alanlar: [], tablolar: [], baglantilar: [], yonlendirme: [], satirlar: [], tabloHam: "", ham: "<html>örnek</html>" }; }
  async beyannameTarih(n) { const d = await this.beyannameIndir(n); let r = { zaman: "", kaynak: "", ek: "" }; try { const mt = pdfMetni(d.veri); r = Object.assign(bynVerilis(mt), { ek: bynEk(mt) }); } catch (e) { /* yok */ } return r; }
  ornekPdf(metin) { return { veri: Buffer.from("%PDF-1.1\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 120]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n4 0 obj<</Length 44>>stream\nBT /F1 16 Tf 20 60 Td (" + metin + ") Tj ET\nendstream endobj\n5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R/Size 6>>\n%%EOF"), tur: "application/pdf", satir: true, ad: String(metin).toLowerCase().replace(/[^a-z0-9]+/g, "-") + ".pdf" }; }
  async tahakkukListe(bas, bit, ekle, sade) { if (!bas || !bit) throw new Error("Başlangıç ve bitiş ayını seçin."); const taban0 = ekle ? (this.tahakkuklar || []).length : 0, eski = ekle ? (this.tahakkuklar || []) : []; const yeniT = [{ vdAdi: "ÖRNEK VERGİ DAİRESİ", vergiKodu: "0015 - KDV", vergiDonem: "2026-09-01T00:00:00", kabulTarihi: "2026-10-26T10:12:00", fisNo: "2026102601KDV0001" }, { vdAdi: "ÖRNEK VERGİ DAİRESİ", vergiKodu: "0003 - MUHTASAR", vergiDonem: "2026-09-01T00:00:00", kabulTarihi: "2026-10-26T10:05:00", fisNo: "2026102601MUH0002" }, { vdAdi: "ÖRNEK VERGİ DAİRESİ", vergiKodu: "0034 - GEÇİCİ VERGİ", vergiDonem: "2026-06-01T00:00:00", kabulTarihi: "2026-08-17T10:12:00", fisNo: "2026081701GEC0003" }, { vdAdi: "ÖRNEK VERGİ DAİRESİ", vergiKodu: "0021 - GELİR VERGİSİ", vergiDonem: "2025-12-01T00:00:00", kabulTarihi: "2026-03-25T10:12:00", fisNo: "2026032501GV0004" }].filter((d) => d.vergiDonem.slice(0, 7) >= bas && d.vergiDonem.slice(0, 7) <= bit); this.tahakkuklar = eski.concat(yeniT); return { kayitlar: yeniT.map((d, i) => Object.assign({ n: taban0 + i }, d)), sekil: {} }; }
  async kdvDevir(yil, ay) { if (!yil || !ay) throw new Error("Yıl ve ay seçin."); return { donem: yil + "-" + String(ay).padStart(2, "0"), fisNo: "2026102601KDV0001", fisler: [{ fisNo: "2026102601KDV0001", tarih: "2026-10", yontem: "tablo", tutar: 2000, satirlar: [] }, { fisNo: "2026102701KDV0002", tarih: "2026-10", yontem: "tablo", tutar: 1000.5, satirlar: [] }, { fisNo: "2026102801KDV0003", tarih: "2026-10", yontem: "tablo", tutar: 200, satirlar: [] }], okunan: 3, adet: 3, tutar: 3200.5, metin: "KATMA DEĞER VERGİSİ TAHAKKUK FİŞİ … Sonraki Döneme Devreden KDV 3.200,50" }; }
  async tahakkukIndir(n) { if (!(this.tahakkuklar || [])[n]) throw new Error("Tahakkuk bulunamadı; listeyi yenileyin."); return this.ornekPdf("ORNEK TAHAKKUK " + (n + 1)); }
  async defterKesif() { return { betikOzet: "[Defter-Beyan keşif]\n/auth/tdvd/edefter-login → https://portal.defterbeyan.gov.tr/ · HTTP 200", uyari: "", ciftler: [], borc: null, isyeri: null, dugmeler: [], adres: "Defter-Beyan keşfi", baslik: "", metin: "", formlar: [], alanlar: [], tablolar: [], baglantilar: [], yonlendirme: [], satirlar: [], tabloHam: "", ham: "" }; }
  async hacizListe(tur) { if (tur !== "banka" && tur !== "arac") throw new Error("Haciz türü seçin."); return { tur, satirlar: tur === "banka" ? [{ vdkod: "034123", no: "2026/12345", tutar: 12500.5, borcDurum: "BORCVAR", alanlar: { vdkod: "034123", hbno: "2026/12345", htutar: "12500,50", borcDurum: "BORCVAR" }, ust: [{ vergiTuru: "KDV", donem: "2026/08", tutar: "9000,00" }], alt: [{ bankaadi: "ÖRNEK BANKA", bloketutar: "12500,50", kaldirmatarihi: "" }] }] : [], vdAdlari: { "034123": "ÜMRANİYE VERGİ DAİRESİ" }, toplam: tur === "banka" ? 1 : 0 }; }
  async hesapOzeti(yil, mali, bas, bit) { if (!yil && !bas) throw new Error("Yıl seçin."); const y = Number(yil || String(bas).slice(0, 4)); return { yil: y, bas: bas || y + "-01-01", bit: bit || y + "-12-31", mali: mali !== false, unvan: "ÖRNEK MÜKELLEF", gelirHasilat: 2865865, gelirDiger: 19267.9, giderDiger: 1769305.94, amortisman: 0, toplamGelir: 2885132.9, toplamGider: 1769305.94, kar: 1115826.96, sekil: {} }; }
  async zRapor(yil, ay) { if (!yil || !ay) throw new Error("Yıl ve ay seçin."); const z = (a, t, n) => ({ ad: a, tutar: t, adet: n }); return { yil: Number(yil), ay: String(ay).padStart(2, "0"), bildirimler: [{ yontem: "Özel Entegratör", tarih: "05/10/2026 - 07:31", raporNo: "260900", kdvSatis: [0, 1, 8, 10, 18].map((o) => ({ oran: o, tutar: 0 })).concat([{ oran: 20, tutar: 56830 }]), toplamSatis: 56830, kdvToplam: 9471.67, belge: [z("ÖKC fişleri", 56830, 0), z("Faturalar", 0, 0)], odeme: [z("Nakit", 5288, 0), z("Banka / kredi kartı", 51542, 0), z("Yemek kartı / çeki", 0, 0)], bilgi: [z("Fatura bilgi fişi", 0, 0)] }] }; }
  async sicilBilgi() { return { kisi: { unvan: "ÖRNEK MÜKELLEF", vkn: "1111111111", tckn: "", tur: "GERCEK", mukellefTuru: "Gelir Vergisi", dogum: "01/01/1980", ikametgah: "ATATÜRK MAH. ÖRNEK SK. NO:3 ÜMRANİYE/İSTANBUL", isYeri: "ÖRNEK SANAYİ SİTESİ A BLOK NO:5 ÜMRANİYE/İSTANBUL", ticaretSicil: "", tel: "05320000000", eposta: "ornek@ornek.com" }, subeler: [{ ad: "MERKEZ", no: "0", tur: "Merkez", nitelik: "İş yeri", vd: "ÜMRANİYE VERGİ DAİRESİ", durum: "Faal", adresMetni: "ÖRNEK SANAYİ SİTESİ A BLOK NO:5", isBas: "20150201", bitisTuru: "", adresler: [{ tip: "İş yeri adresi", adres: "ÖRNEK SANAYİ SİTESİ A BLOK NO:5 ÜMRANİYE/İSTANBUL" }], faaliyet: [{ kod: "49.41.01", ad: "Şehirlerarası eşya taşımacılığı", bas: "01/02/2015", bit: "" }], vergiler: [{ ad: "0015 - KDV", donem: "Aylık", bas: "01/02/2015", bit: "", terk: "" }, { ad: "0003 - Gelir Vergisi (Ticari)", donem: "Yıllık", bas: "01/02/2015", bit: "31/12/2019", terk: "İşi bırakma" }], hata: "" }], toplamSube: 1, sekil: {} }; }
  async yoklamaListe() { this.yoklamalar = [{ yoklamaTuru: "Yoklama", baslama: "2026-09-14", tarih: "2026-09-14", vd: "ÖRNEK VERGİ DAİRESİ", kod: "YKL2026000123", secureId: "x" }]; return { kayitlar: this.yoklamalar.map((d, n) => Object.assign({ n }, d)), sekil: {} }; }
  async yoklamaIndir(n) { if (!(this.yoklamalar || [])[n]) throw new Error("Yoklama bulunamadı; listeyi yenileyin."); return this.ornekPdf("ORNEK YOKLAMA FISI"); }
  async aracListe(gecmis) { return { araclar: gecmis ? [{ plaka: "34 ABC 123", marka: "FORD", model: "2012", tip: "TRANSIT", cinsAd: "KAMYONET", tescilDurumu: "Satıldı" }] : [{ plaka: "34 XYZ 789", ozelPlaka: "-", tescilTarihi: "2021-03-04", marka: "RENAULT", model: "2020", tip: "CLIO", cinsAd: "OTOMOBİL", motorGucu: "66", silindirHacmi: "999", koltukSayisi: "5", tescilDurumu: "Tescilli" }], uyari: "", sekil: {} }; }
  async posListe(yil, ay) { if (!yil || !ay) throw new Error("Yıl ve ay seçin."); return { yil: Number(yil), ay: String(ay).padStart(2, "0"), banka: [{ vkn: "1234567890", unvan: "ÖRNEK BANKA A.Ş.", uyeIsyeriNo: "000123", tutar: 85200.5 }], odeme: [{ vkn: "9876543210", unvan: "ÖRNEK ÖDEME KURULUŞU", uyeIsyeriNo: "77", tutar: 12000 }], bankaToplam: 85200.5, odemeToplam: 12000, toplam: 97200.5, sekil: {} }; }
  async telefonBilgi() { return { telefon: this.tel || "05320000000", sekil: {} }; }
  async telefonKodIste(kimlik, tel) { if (!/^05\d{9}$/.test(String(tel))) throw new Error("Cep telefonunu 05XX XXX XX XX biçiminde yazın."); this.bekleyenTel = tel; return { tamam: true, mesaj: "Onay kodu yeni numaraya gönderildi.", sekil: {} }; }
  async telefonGuncelle(tel, kod) { if (String(kod) !== "123456" || this.bekleyenTel !== tel) throw new Error("Dijital Vergi Dairesi hatası: SMS kodu hatalı."); this.tel = tel; return { tamam: true, mesaj: "Telefon numarası güncellendi.", sekil: {} }; }
}

module.exports = { istemci: (k, s) => (MOCK ? new SahteIvd(k) : new Ivd(k, s)), sekil, kayitlar, bynVerilis, bynEk };
