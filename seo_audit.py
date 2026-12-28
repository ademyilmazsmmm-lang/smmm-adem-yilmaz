#!/usr/bin/env python3
"""SEO denetimi: her gece tüm sayfaları kontrol eder, seo_report.csv'yi günceller, gerekirse mail atar.

Mail kuralı:
  - ACİL ve yeni bir sorun çıkarsa aynı gün mail gider (aynı sorun için ertesi gün tekrar gitmez).
  - Her pazartesi kısa haftalık özet gider; açık kalan sorunlar burada hatırlatılır.
Önceki gecenin raporu (seo_report.csv) karşılaştırma tabanıdır; ayrıca durum dosyası tutulmaz.
Sayfalarda hiçbir şeyi değiştirmez. Yalnızca standart kütüphane kullanır.

Kullanım: python3 seo_audit.py [--canli] [--mail] [--ozet] [--klasor YOL]
  --canli : yayındaki siteyi de kontrol eder     --mail : gerekiyorsa mail gönderir (yoksa ekrana yazar)
  --ozet  : günü beklemeden haftalık özeti üretir
"""
import argparse
import csv
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from html.parser import HTMLParser
from urllib.parse import quote, unquote, urljoin, urlsplit

ALAN = "smmmyilmaz.com"
SITE = f"https://{ALAN}/"
RAPOR = "seo_report.csv"
SUTUNLAR = ["file", "title", "meta_description", "h1", "missing_alt", "internal_links", "word_count",
            "canonical", "durum", "acil", "dikkat", "oneri", "son_degisiklik"]
ATLA_KLASOR = {".git", ".github", "node_modules", "fatura-portal"}   # fatura-portal ayrı bir uygulamadır
AZ_BAGLANTI_NORMAL = {"index.html", "gizlilik-politikasi.html"}
SITE_SATIRI = "(site geneli)"
BUGUN = datetime.now(timezone(timedelta(hours=3))).date()


class Sayfa(HTMLParser):
    def __init__(self, metin):
        super().__init__(convert_charrefs=True)
        self.title, self.desc, self.canon, self.robots = "", "", [], ""
        self.h1, self.ld, self.linkler, self.dosyalar, self.idler, self.yazi = [], [], [], [], set(), []
        self.alt_yok, self.yenile, self._ic = 0, "", []
        self.feed(metin)
        self.close()
        self.title, self.h1 = _tek(self.title), [_tek(x) for x in self.h1]
        self.metin = _tek(" ".join(self.yazi))

    def handle_starttag(self, tag, attrs):
        a = {k: (v or "") for k, v in attrs}
        if a.get("id"):
            self.idler.add(a["id"])
        if tag == "a":
            if a.get("name"):
                self.idler.add(a["name"])
            if a.get("href"):
                self.linkler.append(a["href"].strip())
        elif tag == "meta":
            ad = a.get("name", "").lower()
            if ad == "description":
                self.desc = _tek(a.get("content", ""))
            elif ad == "robots":
                self.robots = a.get("content", "").lower()
            elif a.get("http-equiv", "").lower() == "refresh":
                m = re.search(r"url=(.+)", a.get("content", ""), re.I)
                self.yenile = m.group(1).strip("'\" ") if m else ""
        elif tag == "link":
            rel = a.get("rel", "").lower().split()
            if "canonical" in rel:
                self.canon.append(a.get("href", ""))
            elif {"stylesheet", "icon", "manifest"} & set(rel) and a.get("href"):
                self.dosyalar.append(a["href"])
        elif tag == "img":
            if "alt" not in a:
                self.alt_yok += 1
            if a.get("src"):
                self.dosyalar.append(a["src"])
        elif tag == "script" and a.get("src"):
            self.dosyalar.append(a["src"])
        if tag == "h1":
            self.h1.append("")
        if tag in ("script", "style", "title", "h1", "svg", "template"):
            self._ic.append(tag)
            if tag == "script" and "ld+json" in a.get("type", ""):
                self._ic[-1] = "ld"
                self.ld.append("")

    def handle_endtag(self, tag):
        if self._ic and (self._ic[-1] == tag or (tag == "script" and self._ic[-1] == "ld")):
            self._ic.pop()

    def handle_data(self, d):
        ic = self._ic[-1] if self._ic else ""
        if ic == "ld":
            self.ld[-1] += d
        elif ic == "title" and "svg" not in self._ic:
            self.title += d
        elif ic not in ("script", "style", "svg", "template"):
            if "h1" in self._ic:
                self.h1[-1] += d
            self.yazi.append(d)


def _tek(s):
    return re.sub(r"\s+", " ", s).strip()


def _sade(s):
    return re.sub(r"[\W_]+", "", re.sub(r"<[^>]+>", " ", s)).casefold()


def adres(f):
    return SITE if f == "index.html" else SITE + (f[:-10] if f.endswith("/index.html") else f)


def ld_dugumleri(d):
    if isinstance(d, list):
        for x in d:
            yield from ld_dugumleri(x)
    elif isinstance(d, dict):
        yield d
        for v in d.values():
            if isinstance(v, (dict, list)):
                yield from ld_dugumleri(v)


def coz(kaynak, href):
    """Site içi bağlantıyı (dosya, bölüm) ikilisine çevirir; site dışıysa None, dosya yoksa ('', yol)."""
    u = urlsplit(urljoin(SITE + kaynak, href))
    if u.scheme not in ("http", "https") or u.netloc.lower() not in (ALAN, "www." + ALAN):
        return None
    yol = unquote(u.path).lstrip("/")
    adaylar = ["index.html"] if not yol else [yol, yol + ".html", yol.rstrip("/") + "/index.html"]
    for a in adaylar:
        if os.path.isfile(a):
            return a, unquote(u.fragment)
    return "", yol


def depo_denetimi():
    sayfalar = {}
    for kok, klasorler, dosyalar in os.walk("."):
        klasorler[:] = sorted(k for k in klasorler if k not in ATLA_KLASOR)
        for d in sorted(dosyalar):
            if d.endswith(".html") and not d.startswith("hatirlatma"):
                f = os.path.relpath(os.path.join(kok, d), ".").replace(os.sep, "/")
                with open(f, encoding="utf-8", errors="replace") as fh:
                    sayfalar[f] = Sayfa(fh.read())
    acil, dikkat, oneri = defaultdict(list), defaultdict(list), defaultdict(list)
    durum = {f: "yonlendirme" if s.yenile else "kapali" if "noindex" in s.robots else "acik" for f, s in sayfalar.items()}
    acik = [f for f in sayfalar if durum[f] == "acik"]

    with open("sitemap.xml", encoding="utf-8") as fh:
        harita = {unquote(x.strip()) for x in re.findall(r"<loc>([^<]+)</loc>", fh.read())}
    for x in sorted(harita - {adres(f) for f in acik}):
        acil[SITE_SATIRI].append(f"Site haritasında açılmayan veya aramaya kapalı adres var: {x}")

    if os.path.isfile("robots.txt"):
        with open("robots.txt", encoding="utf-8") as fh:
            if re.search(r"^\s*disallow:\s*/\s*$", fh.read(), re.I | re.M):
                acil[SITE_SATIRI].append("robots.txt siteyi arama motorlarına kapatıyor")
    else:
        dikkat[SITE_SATIRI].append("robots.txt dosyası yok")

    gelen, ayni = defaultdict(set), defaultdict(lambda: defaultdict(list))
    for f, s in sayfalar.items():
        if s.yenile:
            r = coz(f, s.yenile)
            if r and not r[0]:
                acil[f].append(f"Yönlendirme çalışmıyor, hedef sayfa yok: {s.yenile}")
            elif r and durum.get(r[0]) == "yonlendirme":
                dikkat[f].append(f"İki kez yönleniyor, doğrudan son sayfaya gitmeli: {s.yenile}")
            continue
        for h in dict.fromkeys(s.linkler):
            if h.startswith(("#", "mailto:", "tel:", "javascript:", "data:")):
                if h.startswith("#") and len(h) > 1 and unquote(h[1:]) not in s.idler | {"top"}:
                    dikkat[f].append(f"Sayfa içi bağlantı boşa gidiyor: {h}")
                continue
            r = coz(f, h)
            if r is None:
                continue
            hedef, bolum = r
            if not hedef:
                acil[f].append(f"Kırık bağlantı: /{bolum}")
            elif hedef in sayfalar:
                if durum[hedef] == "yonlendirme":
                    dikkat[f].append(f"Bağlantı eski adrese gidiyor: {hedef}")
                elif bolum and bolum not in sayfalar[hedef].idler:
                    dikkat[f].append(f"Bağlantıdaki bölüm bulunamadı: {hedef}#{bolum}")
                if hedef != f and durum[f] == "acik":
                    gelen[hedef].add(f)
        for h in dict.fromkeys(s.dosyalar):
            if h.startswith("data:"):
                continue
            r = coz(f, h)
            if r and not r[0]:
                acil[f].append(f"Resim veya dosya bulunamadı: /{r[1]}")
            elif r and r[0].lower().endswith((".png", ".jpg", ".jpeg", ".webp", ".gif")) and os.path.getsize(r[0]) > 600_000:
                dikkat[f].append(f"Resim çok büyük, sayfayı yavaşlatır: {r[0]} ({os.path.getsize(r[0]) // 1024} KB)")

    for f in acik:
        s = sayfalar[f]
        if not s.title:
            acil[f].append("Sayfa başlığı yok")
        if len(s.h1) != 1:
            acil[f].append(f"Ana başlık (H1) sayısı 1 olmalı, {len(s.h1)} tane var")
        elif not s.h1[0]:
            acil[f].append("Ana başlık (H1) boş")
        if len(s.canon) != 1 or unquote(s.canon[0]) != adres(f):
            acil[f].append(f"Asıl adres (canonical) yanlış: {', '.join(s.canon) or 'yok'}")
        if adres(f) not in harita:
            acil[f].append("Sayfa site haritasında yok")
        sorular = []
        for x in s.ld:
            try:
                sorular += [n for n in ld_dugumleri(json.loads(x)) if n.get("@type") == "Question"]
            except ValueError:
                acil[f].append("Google'a verilen yapısal veri bozuk (JSON-LD)")
        gorunen = _sade(s.metin)
        gizli = [_tek(str(q.get("name", ""))) for q in sorular if _sade(str(q.get("name", ""))) not in gorunen]
        if gizli:
            dikkat[f].append(f"Google'a bildirilen {len(gizli)} soru sayfada görünmüyor: {' / '.join(gizli)}")
        if not s.desc:
            dikkat[f].append("Arama açıklaması yok")
        if s.alt_yok:
            dikkat[f].append(f"{s.alt_yok} resmin açıklaması (alt) yok")
        if len(gelen[f]) < 2 and f not in AZ_BAGLANTI_NORMAL:
            dikkat[f].append(f"Sayfaya site içinden yalnızca {len(gelen[f])} sayfa bağlantı veriyor")
        yillar = [int(y) for y in re.findall(r"\b(20[2-9]\d)\b", s.title)]
        if yillar and max(yillar) < BUGUN.year:
            dikkat[f].append(f"Başlıkta eski yıl var: {s.title}")
        if len(s.title) > 60:
            oneri[f].append(f"Başlık {len(s.title)} karakter, Google kesebilir")
        if s.desc and not 70 <= len(s.desc) <= 160:
            oneri[f].append(f"Açıklama {len(s.desc)} karakter, ideali 70-160")
        if s.title:
            ayni["başlık"][s.title].append(f)
        if s.desc:
            ayni["açıklama"][s.desc].append(f)
    for tur, grup in ayni.items():
        for fs in grup.values():
            for f in fs if len(fs) > 1 else []:
                (acil if tur == "başlık" else dikkat)[f].append(f"Aynı {tur} başka sayfada da var: {', '.join(x for x in fs if x != f)}")
    return sayfalar, durum, acil, dikkat, oneri


# ---------- yayındaki site ----------

class _Yonlenme(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k):
        return None


def getir(url, izle=True, deneme=3):
    """(kod, içerik, son adres). Geçici ağ hatalarında tekrar dener; ulaşılamazsa kod 0."""
    ac = urllib.request.build_opener(*([] if izle else [_Yonlenme]))
    for i in range(deneme):
        try:
            with ac.open(urllib.request.Request(url, headers={"User-Agent": "site-denetimi/1.0", "Cache-Control": "no-cache"}), timeout=15) as r:
                return r.status, r.read(), r.geturl()
        except urllib.error.HTTPError as e:
            if e.code < 500 and e.code != 429:
                return e.code, b"", e.headers.get("Location", "")
            kod = e.code
        except (OSError, ValueError):
            kod = 0
        if i < deneme - 1:
            time.sleep(3 * (i + 1))
    return kod, b"", ""


def canli_denetim(acik, acil, dikkat, bekle=100):
    def bak(f):
        kod, icerik, _ = getir(quote(adres(f), safe=":/") + f"?denetim={int(time.time())}")
        return f, kod, icerik

    def depodaki(f, taze):
        if taze:
            r = subprocess.run(["git", "show", f"origin/main:{f}"], capture_output=True)
            if r.returncode == 0:
                return r.stdout
        with open(f, "rb") as fh:
            return fh.read()

    with ThreadPoolExecutor(8) as h:
        sonuc = list(h.map(bak, acik))
        bozuk = [f for f, k, _ in sonuc if k != 200]
        farkli = [f for f, k, i in sonuc if k == 200 and i != depodaki(f, False)]
        if bozuk or farkli:                       # yayın o anda yenileniyor olabilir: bekle, bir kez daha bak
            time.sleep(bekle)
            subprocess.run(["git", "fetch", "-q", "origin", "main"], capture_output=True)
            sonuc = list(h.map(bak, bozuk + farkli))
            bozuk = [(f, k) for f, k, _ in sonuc if k != 200]
            farkli = [f for f, k, i in sonuc if k == 200 and i != depodaki(f, True)]
    if len(bozuk) > 10:
        acil[SITE_SATIRI].append(f"Sitede {len(bozuk)} sayfa açılmıyor (kod {bozuk[0][1] or 'yanıt yok'})")
    else:
        for f, k in bozuk:
            acil[f].append(f"Sayfa yayında açılmıyor (kod {k or 'yanıt yok'})")
    if farkli:
        dikkat[SITE_SATIRI].append(f"{len(farkli)} sayfanın son hâli yayına çıkmamış: {', '.join(farkli[:5])}")
    for u in (f"http://{ALAN}/", f"https://www.{ALAN}/"):
        kod, _, yer = getir(u, izle=False)
        if kod not in (301, 308) or not yer.startswith(SITE):
            dikkat[SITE_SATIRI].append(f"{u} adresi {SITE} adresine kalıcı yönlenmiyor (kod {kod or 'yanıt yok'})")
    for u in ("robots.txt", "sitemap.xml"):
        kod = getir(SITE + u)[0]
        if kod != 200:
            acil[SITE_SATIRI].append(f"{u} açılmıyor (kod {kod or 'yanıt yok'})")
    kod = getir(SITE + "olmayan-sayfa-denetimi")[0]
    if kod != 404:
        dikkat[SITE_SATIRI].append(f"Olmayan sayfa 404 yerine {kod or 'yanıt yok'} veriyor")


# ---------- rapor ve mail ----------

def onceki_rapor():
    try:
        with open(RAPOR, encoding="utf-8", newline="") as fh:
            return {re.sub(r"^\./", "", r["file"]): r for r in csv.DictReader(fh)}
    except (OSError, KeyError):
        return {}


def karsilastir(onceki, sayfalar, durum, acil):
    """Önceki geceden bu yana değişenleri bulur. {dosya: 'YYYY-AA-GG başlık, H1'} döner."""
    degisen = {}
    for f, r in onceki.items():
        if r.get("durum") == "acik" and durum.get(f) != "acik":
            acil[f if f in sayfalar else SITE_SATIRI].append(
                "Sayfa aramalardan çıkarıldı (" + ("eski adres olarak yönlendirildi" if durum.get(f) == "yonlendirme" else "noindex")
                + ")" if f in sayfalar else f"Sayfa silinmiş, yönlendirmesi de yok: {f}")
        s = sayfalar.get(f)
        if s and durum[f] == "acik":
            yeni = {"title": s.title, "meta_description": s.desc, "h1": s.h1[0] if s.h1 else ""}
            ad = {"title": "başlık", "meta_description": "açıklama", "h1": "ana başlık (H1)"}
            fark = [ad[k] for k in yeni if _tek(r.get(k) or "") != yeni[k]]
            degisen[f] = f"{BUGUN} {', '.join(fark)}" if fark else (r.get("son_degisiklik") or "")
    return degisen


def rapor_yaz(sayfalar, durum, acil, dikkat, oneri, degisen):
    with open(RAPOR, "w", newline="", encoding="utf-8") as fh:
        w = csv.DictWriter(fh, fieldnames=SUTUNLAR, lineterminator="\n")
        w.writeheader()
        for f in [SITE_SATIRI] + sorted(sayfalar):
            s = sayfalar.get(f)
            w.writerow({
                "file": f, "title": s.title if s else "", "meta_description": s.desc if s else "",
                "h1": s.h1[0] if s and s.h1 else "", "missing_alt": s.alt_yok if s else "",
                "internal_links": sum(1 for h in s.linkler if coz(f, h)) if s else "",
                "word_count": len(s.metin.split()) if s else "", "canonical": ", ".join(s.canon) if s else "",
                "durum": durum.get(f, ""), "acil": " | ".join(acil[f]), "dikkat": " | ".join(dikkat[f]),
                "oneri": " | ".join(oneri[f]), "son_degisiklik": degisen.get(f, "")})


def listele(d, en_fazla=20):
    sirali = [f for f in sorted(d, key=lambda x: (x != SITE_SATIRI, x)) if d[f]]
    satir = ["\n".join([f if f == SITE_SATIRI else adres(f)] + [f"  - {m}" for m in d[f]]) for f in sirali[:en_fazla]]
    fazla = len(sirali) - en_fazla
    return "\n".join(satir) + (f"\n… ve {fazla} sayfa daha" if fazla > 0 else "")


def mail_hazirla(acik, acil, dikkat, degisen, onceki, ozet):
    """(konu, gövde) ya da gönderilecek bir şey yoksa None."""
    yeni = {}
    for f, ms in acil.items():
        eski = set(((onceki.get(f) or {}).get("acil") or "").split(" | "))
        kalan = [m for m in ms if m not in eski]
        if kalan:
            yeni[f] = kalan
    na, nd = sum(map(len, acil.values())), sum(map(len, dikkat.values()))
    if not yeni and not ozet:
        return None
    b = []
    if yeni and not ozet:
        n = sum(map(len, yeni.values()))
        konu = f"SEO denetimi: {n} acil sorun"
        b += [f"Sitede aramaları etkileyebilecek {n} yeni sorun bulundu.", "", listele(yeni)]
    else:
        konu = "SEO denetimi: " + (f"{na} acil sorun" if na else f"{nd} konuya bakılmalı" if nd else "her şey yolunda")
        b += [f"Haftalık özet. {len(acik)} sayfa kontrol edildi.", ""]
        b += ["ACİL", listele(acil), ""] if na else ["Acil sorun yok.", ""]
        if nd:
            b += ["BAKILMALI (acil değil)", listele(dikkat), ""]
        sinir = str(BUGUN - timedelta(days=7))
        son = [f"- {adres(f)}\n  {d[11:]} değişti ({d[8:10]}.{d[5:7]}.{d[:4]})" for f, d in sorted(degisen.items()) if d[:10] > sinir]
        if son:
            b += ["BU HAFTA DEĞİŞENLER (bilgi)", "\n".join(son[:25]), ""]
    if na or nd:
        b += ["", "Düzeltmek için bu maili Claude'a yapıştırmanız yeterli."]
    return konu, re.sub(r"\n{3,}", "\n\n", "\n".join(b)).strip() + "\n"


def gonder(konu, govde):
    from email.message import EmailMessage
    from email.utils import formataddr
    from hatirlatici import smtp_gonder
    msg = EmailMessage()
    msg["From"] = formataddr(("SEO DENETİMİ", os.environ.get("MAIL_FROM") or os.environ["SMTP_USER"]))
    msg["To"], msg["Subject"] = os.environ["MAIL_TO"], konu
    msg.set_content(govde)
    smtp_gonder(msg)


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--canli", action="store_true")
    p.add_argument("--mail", action="store_true")
    p.add_argument("--ozet", action="store_true")
    p.add_argument("--klasor", default=".")
    a = p.parse_args()
    os.chdir(a.klasor)
    onceki = onceki_rapor()
    sayfalar, durum, acil, dikkat, oneri = depo_denetimi()
    acik = [f for f in sayfalar if durum[f] == "acik"]
    degisen = karsilastir(onceki, sayfalar, durum, acil)
    if a.canli:
        canli_denetim(acik, acil, dikkat)
    mail = mail_hazirla(acik, acil, dikkat, degisen, onceki, a.ozet or BUGUN.weekday() == 0)
    say = [sum(map(len, d.values())) for d in (acil, dikkat, oneri)]
    print(f"{len(sayfalar)} sayfa, {len(acik)} tanesi aramaya açık · acil {say[0]} · bakılmalı {say[1]} · öneri {say[2]}")
    for baslik, d in (("ACİL", acil), ("BAKILMALI", dikkat)):
        if any(d.values()):
            print(f"\n{baslik}\n{listele(d, 100)}")
    if mail and a.mail:
        gonder(*mail)
        print("\nMail gönderildi.")
    elif mail:
        print(f"\n--- MAİL (gönderilmedi) ---\nKonu: {mail[0]}\n\n{mail[1]}")
    else:
        print("\nYeni acil sorun yok, mail gerekmiyor.")
    rapor_yaz(sayfalar, durum, acil, dikkat, oneri, degisen)   # mailden sonra: mail gitmezse sorun ertesi gece yeniden "yeni" sayılır


if __name__ == "__main__":
    sys.exit(main())
