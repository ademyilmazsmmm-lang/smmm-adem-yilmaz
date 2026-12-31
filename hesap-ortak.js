/* Hesaplama araçlarının ortak dosyası.
   YILLIK GÜNCELLEME: yeni yılda yalnızca aşağıdaki VERGI nesnesi değiştirilir;
   maaş, gelir vergisi, kıdem, kurumlar, gecikme zammı ve şahıs/limited araçları buradan okur. */
var VERGI = {
  yil: 2027,
  // GVK 103 (337 Seri No.lu GVGT, RG 31.12.2026): [dilim üst sınırı, oran]
  tarifeUcret: [[240000, .15], [500000, .20], [1900000, .27], [6700000, .35], [Infinity, .40]],
  tarifeDiger: [[240000, .15], [500000, .20], [1270000, .27], [6700000, .35], [Infinity, .40]],
  // Önceki yılın kazancı bu yıl beyan edilir: beyan hesabı için geçen yılın değerleri
  onceki: {
    yil: 2026,
    tarifeUcret: [[190000, .15], [400000, .20], [1500000, .27], [5300000, .35], [Infinity, .40]],
    tarifeDiger: [[190000, .15], [400000, .20], [1000000, .27], [5300000, .35], [Infinity, .40]],
    kvUretim: .24
  },
  // Asgari ücret ve SGK (tavan 7566 s. Kanunla 2026'dan itibaren asgari ücretin 9 katı)
  asgariBrut: 42966, sgkTavan: 386694,
  sgkIsci: .14, issizlikIsci: .01, sgkIsveren: .2175, issizlikIsveren: .02,
  tesvik: { yok: 0, diger: .02, imalat: .05 },
  damgaUcret: .00759,
  // Ocak – Haziran 2027 tavanı ocak ayında açıklanınca listenin başına eklenecek
  kidemTavan: [
    { yil: 2026, ad: '1 Temmuz – 31 Aralık 2026', tutar: 73729.87 },
    { yil: 2026, ad: '1 Ocak – 30 Haziran 2026', tutar: 64948.77 }
  ],
  // KVK 32: genel %25, ihracat 5 puan indirimli, sanayi sicil belgeli üretim 2027'den itibaren %12,5 (7582 s. Kanun)
  kvGenel: .25, kvIhracat: .20, kvUretim: .125,
  // Kâr payı stopajı (9286 s. CB Kararı) ve beyan sınırı
  karPayiStopaj: .15, karPayiBeyan: 500000,
  gencIstisna: 500000,
  bagkur: { indirimli: .3075, tam: .3575, yok: 0 },
  // 6183 s. K. m.51: aylık oranların yürürlük tarihleri
  gecikmeZammi: [['2022-07-21', 2.5], ['2023-11-14', 3.5], ['2024-05-21', 4.5], ['2025-11-13', 3.7], ['2026-11-27', 3.2]]
};

function tarifeDokum(m, tarife) {
  var alt = 0, toplam = 0, satir = [];
  for (var i = 0; i < tarife.length && m > alt; i++) {
    var dilim = Math.min(m, tarife[i][0]) - alt, vergi = dilim * tarife[i][1];
    satir.push({ oran: tarife[i][1], matrah: dilim, vergi: vergi });
    toplam += vergi; alt = tarife[i][0];
  }
  return { toplam: toplam, satir: satir };
}
function vergiHesapla(m, tarife) { return tarifeDokum(m, tarife).toplam; }

/* Türkçe sayı okuma: "50.000", "50.000,50" ve "50000" aynı şekilde anlaşılır. */
function sayiOku(s) {
  s = String(s == null ? '' : s).replace(/[^\d.,-]/g, '');
  if (!s) return NaN;
  if (s.indexOf(',') > -1) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  return parseFloat(s);
}
function sayi(id) { var e = document.getElementById(id); return e ? sayiOku(e.value) : NaN; }
function fNum(n) { return Number(n).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' ₺'; }
function fOran(o) { return '%' + (o * 100).toLocaleString('tr-TR', { maximumFractionDigits: 3 }); }

/* Uyarı penceresi yerine alanın altında açıklama gösterir. */
function hata(id, mesaj) {
  var e = document.getElementById(id); if (!e || (hesapSessiz && !e.value)) return;
  hataTemizle(e);
  var p = document.createElement('p');
  p.className = 'alan-hata'; p.id = id + '-hata'; p.setAttribute('role', 'alert'); p.textContent = mesaj;
  e.insertAdjacentElement('afterend', p);
  e.setAttribute('aria-invalid', 'true'); e.setAttribute('aria-describedby', p.id);
  if (!hesapSessiz) { e.focus({ preventScroll: true }); e.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
}
function hataTemizle(e) {
  var p = document.getElementById(e.id + '-hata'); if (p) p.remove();
  e.removeAttribute('aria-invalid'); e.removeAttribute('aria-describedby');
}

var hesapSessiz = false;
function gosterSonuc(id, baslik, satirlar) {
  var el = document.getElementById(id), ilk = !el.classList.contains('show');
  el.innerHTML = '<h3>' + baslik + '</h3>' + satirlar +
    '<div class="sonuc-dugme"><button type="button" class="btn-copy" onclick="kopyalaSonuc(\'' + id + '\', this)">Sonucu Kopyala</button>' +
    '<button type="button" class="btn-copy" onclick="paylasSonuc(\'' + id + '\')">WhatsApp\'ta Paylaş</button></div>';
  el.classList.add('show'); el.setAttribute('aria-live', 'polite');
  if (ilk && !hesapSessiz) el.scrollIntoView({ block: 'start', behavior: 'smooth' });
}
function sonucMetni(id) {
  var k = document.getElementById(id).cloneNode(true);
  k.querySelectorAll('.sonuc-dugme,.paylasma').forEach(function (x) { x.remove(); });
  var out = [k.querySelector('h3').textContent];
  k.querySelectorAll('.result-row').forEach(function (r) {
    out.push(Array.prototype.map.call(r.children, function (c) { return c.textContent.trim(); }).filter(Boolean).join(': '));
  });
  return out.join('\n') + '\n\n' + location.origin + location.pathname;
}
function kopyalaSonuc(id, dugme) {
  var m = sonucMetni(id), eski = dugme && dugme.textContent;
  var tamam = function () { if (dugme) { dugme.textContent = 'Kopyalandı ✓'; setTimeout(function () { dugme.textContent = eski; }, 1800); } };
  var yedek = function () {
    var a = document.createElement('textarea'); a.value = m; document.body.appendChild(a); a.select();
    try { if (document.execCommand('copy')) tamam(); } catch (e) {} a.remove();
  };
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(m).then(tamam, yedek); else yedek();
}
function paylasSonuc(id) { window.open('https://wa.me/?text=' + encodeURIComponent(sonucMetni(id)), '_blank', 'noopener'); }

/* Tutar alanlarını yazarken binlik ayırır: 50000 → 50.000 */
function binlik(e) {
  var v = e.value, son = e.selectionStart, sagda = v.slice(son).replace(/[^\d,]/g, '').length;
  var t = v.replace(/[^\d,]/g, ''), k = t.indexOf(',');
  var tam = (k < 0 ? t : t.slice(0, k)).replace(/^0+(?=\d)/, ''), ond = k < 0 ? '' : ',' + t.slice(k + 1).replace(/,/g, '').slice(0, 2);
  var y = tam.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ond;
  if (y === v) return;
  e.value = y;
  var p = y.length, n = 0; while (p > 0 && n < sagda) { p--; if (/[\d,]/.test(y[p])) n++; }
  try { e.setSelectionRange(p, p); } catch (x) {}
}
document.addEventListener('DOMContentLoaded', function () {
  document.querySelectorAll('input.para').forEach(function (e) { binlik(e); });
  document.addEventListener('input', function (ev) {
    if (ev.target.classList && ev.target.classList.contains('para')) binlik(ev.target);
    if (ev.target.id) hataTemizle(ev.target);
  }, true); // yakalama evresi: biçimleme, sonucu yenileyen dinleyicilerden önce çalışmalı
  // Sonuç bir kez gösterildikten sonra alan değiştikçe kendiliğinden yenilenir; Enter da hesaplar.
  document.querySelectorAll('.tab-content').forEach(function (tab) {
    var d = tab.querySelector('.btn-calc'), r = tab.querySelector('.result');
    if (!d || !r) return;
    var yenile = function (ev) {
      if (r.contains(ev.target) || !r.classList.contains('show')) return;
      hesapSessiz = true; try { d.click(); } finally { hesapSessiz = false; }
    };
    tab.addEventListener('input', yenile); tab.addEventListener('change', yenile);
    tab.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' && ev.target.tagName === 'INPUT') { ev.preventDefault(); d.click(); } });
  });
  // Yıl döndüğünde oranlar henüz güncellenmediyse araç bunu kendisi söyler.
  if (new Date().getFullYear() > VERGI.yil) document.querySelectorAll('.tab-content[data-yil], #karsilastir').forEach(function (t) {
    var p = document.createElement('p'); p.className = 'yil-uyari'; p.setAttribute('role', 'note');
    p.textContent = 'Bu araç şu an ' + VERGI.yil + ' oranlarıyla hesaplıyor; yeni yılın oranları ekleniyor.';
    t.insertBefore(p, t.firstChild);
  });
});
