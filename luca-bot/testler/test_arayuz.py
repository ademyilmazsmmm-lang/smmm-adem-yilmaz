# -*- coding: utf-8 -*-
"""Arayuz (luca_arayuz.py) testleri: gercek bot yerine ciktisini taklit eden bir betik calisir.

Ekran gerekir (Linux'ta: xvfb-run -a python -m unittest testler.test_arayuz);
tkinter ya da ekran yoksa testler atlanir.
"""

import json
import os
import sys
import tempfile
import textwrap
import time
import unittest
from unittest import mock
from pathlib import Path

KOK = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(KOK))

try:
    import tkinter as tk
    _kok = tk.Tk()
    _kok.destroy()
    TK_VAR = True
except Exception:  # tkinter yok ya da ekran yok
    TK_VAR = False

SAHTE_BOT = textwrap.dedent('''
    import sys, time
    print("ARGS " + " ".join(sys.argv[1:]), flush=True)
    print("Luca'da 2 firma bulundu", flush=True)
    try:
        for i, ad in enumerate(["BIRLIK TIC", "YILDIZ OTO"], 1):
            print(f"[{i}/2] {ad}  | tahmini kalan: {3 - i} dk", flush=True)
            print("  [OK] e-Arşiv Alış Faturaları: tamam (3 fatura)", flush=True)
            print("    UYARI: ornek uyari", flush=True)
            time.sleep(float(sys.argv[-1]) if sys.argv[-1].replace(".", "").isdigit() else 0.2)
    except KeyboardInterrupt:
        print("Durduruldu. O ana kadarki sonuclar kaydedildi", flush=True)
        sys.exit(130)
    print("son satir (yeni satir yok)", end="", flush=True)
''')


# --firma-listesi-cek ile cagrilinca Luca'dan musteri listesi cekmis gibi JSON yazar
SAHTE_LISTE_BOTU = textwrap.dedent('''
    import json, os, sys
    from pathlib import Path
    print("ARGS " + " ".join(sys.argv[1:]), flush=True)
    kok = Path(json.loads(Path(os.environ["LUCA_BOT_AYAR"]).read_text(encoding="utf-8"))["indirme_klasoru"])
    firmalar = [
        {"ad": "BIRLIK TICARET", "unvan": "BIRLIK TİCARET", "vkn": "1", "acilis": "01/01/2020", "kapanis": "31/03/2026"},
        {"ad": "YENI FIRMA LTD", "unvan": "YENİ FİRMA", "vkn": "2", "acilis": "01/06/2026", "kapanis": ""},
    ]
    (kok / "luca-musteri-listesi.json").write_text(
        json.dumps({"yil": 2026, "alinma": "x", "firmalar": firmalar}), encoding="utf-8")
    print("[OK] 2026 yilinda 2 firma okundu", flush=True)
''')


# --beyanname-cek ile cagrilinca PDF'leri indirmis gibi dosya + JSON yazar
SAHTE_BEYANNAME_BOTU = textwrap.dedent('''
    import json, os, sys
    from pathlib import Path
    print("ARGS " + " ".join(sys.argv[1:]), flush=True)
    kok = Path(json.loads(Path(os.environ["LUCA_BOT_AYAR"]).read_text(encoding="utf-8"))["indirme_klasoru"])
    (kok / "beyannameler").mkdir()
    yollar = []
    for ad in ("CAGRI DENE_1_KDV1_2026-08_1.pdf", "BIRLIK TICARET_2_KDV1_2026-08_1.pdf"):
        (kok / "beyannameler" / ad).write_bytes(b"%PDF-1.4")
        yollar.append(str(kok / "beyannameler" / ad))
    (kok / "luca-beyannameler.json").write_text(json.dumps({"dosyalar": yollar + [str(kok / "yok.pdf")]}))
    print("[OK] 2 beyanname PDF'i alindi", flush=True)
''')

# kar-zarar/kar_zarar.py yerine: ilerleme satirlari basar, cikti/kar-zarar.json yazar
SAHTE_KAR_ZARAR = textwrap.dedent('''
    import json, os, sys
    from pathlib import Path
    print("ARGS " + " ".join(sys.argv[1:]), flush=True)
    ayar = json.loads(Path(os.environ["LUCA_BOT_AYAR"]).read_text(encoding="utf-8"))
    print("AYAR " + json.dumps({k: ayar.get(k) for k in ("parola", "defterbeyan_kullanici", "luca_kaynagi")}), flush=True)
    firmalar = [
        {"firma": "BIRLIK TIC", "kaynak": "Luca (Mizan)", "kar": 100000.0, "satis": 200000.0, "mal_alis": 40000.0, "gider": 60000.0},
        {"firma": "YILDIZ OTO", "kaynak": "Defter Beyan", "kar": -3000.0, "satis": 1.0, "mal_alis": 1.0, "gider": 1.0},
        {"firma": "HATALI LTD", "kaynak": "Luca (Mizan)", "kar": None, "hata": "HATA: mizan inmedi"},
    ]
    cikti = Path(__file__).resolve().parent / "cikti"
    cikti.mkdir(exist_ok=True)
    for i in range(1, 4):
        print(f"[{i}/3] {firmalar[i - 1]['firma']}  (Luca mizan)", flush=True)
        (cikti / "kar-zarar.json").write_text(json.dumps({
            "donem": sys.argv[sys.argv.index("--tarih") + 1], "alinma": "x", "firmalar": firmalar[:i]}), encoding="utf-8")
    print("[OK] 2 firmanin kar/zarar tahmini hazir", flush=True)
''')


SAHTE_DEFTER_BEYAN = textwrap.dedent('''
    import json, sys
    from datetime import datetime
    from pathlib import Path
    print("ARGS " + " ".join(sys.argv[1:]), flush=True)
    islem = sys.argv[sys.argv.index("--islem") + 1]
    kayit = {"zaman": datetime.now().isoformat(timespec="seconds"), "islem": islem}
    firmalar = [
        dict(kayit, firma="ALFA", donem="01/01/2026-30/09/2026", durum="tamam", hata="",
             gelir={"gonderilmemis": 2, "gonderim": {"sonuc": "basarili", "gonderilen": 2, "kalan": 0}},
             gider={"gonderilmemis": 1, "gonderim": {"sonuc": "basarili", "gonderilen": 1, "kalan": 0}}),
        dict(kayit, firma="BETA", donem="01/01/2026-30/09/2026", durum="yalnız sabit kıymet", hata="",
             gelir={"gonderilmemis": 0},
             gider={"gonderilmemis": 3, "gonderim": {"sonuc": "kismi", "gonderilen": 2, "kalan": 1, "kalan_sabit": 1,
                    "hatalar": [{"satir": 3, "mesaj": "Sabit kıymet adı boş olamaz. - 0"}],
                    "hata_ozeti": {"Sabit kıymet adı boş olamaz.": 1},
                    "kalan_kayitlar": [{"evrak_no": "G3", "tarih": "03/02/2026", "kategori": "Sabit Kıymet",
                                        "belge_turu": "Amortisman", "aciklama": "Bilgisayar", "tutar": 25000.0,
                                        "sabit_kiymet": True}]}}),
        dict(kayit, firma="GAMA", donem="01/01/2026-30/09/2026", durum="gönderilmemiş var", hata="",
             gelir={"gonderilmemis": 1, "gonderim": {"sonuc": "kismi", "gonderilen": 0, "kalan": 1, "kalan_sabit": 0,
                    "hata_ozeti": {"Tutarı 0.00 olan satır girilemez.": 1},
                    "kalan_kayitlar": [{"evrak_no": "L1", "tarih": "05/03/2026", "kategori": "Satışlar",
                                        "belge_turu": "Fatura", "aciklama": "x", "tutar": 0.0, "sabit_kiymet": False}]}},
             gider={"gonderilmemis": 0}),
        dict(kayit, firma="DELTA", donem="01/01/2026-30/09/2026", durum="hata", hata="Gelirler: Liste okunamadı",
             gelir={}, gider={}),
    ]
    cikti = Path(__file__).resolve().parent / "cikti"
    cikti.mkdir(exist_ok=True)
    for i, f in enumerate(firmalar, 1):
        print(f"[{i}/{len(firmalar)}] {f['firma']}  (Defter Beyan {islem})", flush=True)
        (cikti / "defter-beyan.json").write_text(json.dumps({
            "donem": "01/01/2026-30/09/2026", "firmalar": firmalar[:i]}), encoding="utf-8")
    print("[OK] 4 firma", flush=True)
''')


SAHTE_MUAVIN = textwrap.dedent('''
    import json, sys
    from pathlib import Path
    print("ARGS " + " ".join(sys.argv[1:]), flush=True)
    donem = sys.argv[sys.argv.index("--tarih") + 1]
    bos = lambda: {"fatura": 0, "eslesen": 0, "satir": 0, "eksik": [], "tutar_farki": [], "iptal": 0, "kdvsiz": 0}
    f = lambda no, tarih, toplam, kdv, unvan="SATICI A.S.": {"no": no, "tarih": tarih, "unvan": unvan, "toplam": toplam, "kdv": kdv}
    firmalar = [
        {"firma": "ALFA", "donem": donem, "hata": "", "durum": "tamam", "kaynak": "isletme",
         "yon": {"alis": dict(bos(), fatura=3, eslesen=3), "satis": dict(bos(), fatura=1, eslesen=1)}},
        {"firma": "BETA", "donem": donem, "hata": "", "durum": "fark var", "kaynak": "muavin",
         "yon": {"alis": dict(bos(), fatura=4, eslesen=1, iptal=1,
                              eksik=[f("AAA2026000000002", "06/10/2026", 1234.5, 205.75),
                                     f("AAA2026000000009", "08/10/2026", 600.0, 100.0, "DIGER LTD")],
                              tutar_farki=[dict(f("AAA2026000000007", "09/10/2026", 1200.0, 200.0, "UCUNCU A.S."),
                                                kayit=[900.0], fis="44")]),
                 "satis": dict(bos(), fatura=2, eslesen=2)}},
        {"firma": "GAMA", "donem": donem, "hata": "Muavin Defter menüsü açılamadı", "durum": "hata", "yon": {}},
    ]
    cikti = Path(__file__).resolve().parent / "cikti"
    cikti.mkdir(exist_ok=True)
    for i, fk in enumerate(firmalar, 1):
        print(f"[{i}/{len(firmalar)}] {fk['firma']}  (Luca muavin 191/391)", flush=True)
        (cikti / "muavin.json").write_text(json.dumps({"donem": donem, "firmalar": firmalar[:i]}), encoding="utf-8")
    print("[OK] 3 firma", flush=True)
''')


SAHTE_EDEFTER = textwrap.dedent('''
    import json, sys
    from pathlib import Path
    print("ARGS " + " ".join(sys.argv[1:]), flush=True)
    donem = sys.argv[sys.argv.index("--tarih") + 1]
    h = lambda kod, adet, **ek: dict({"kod": kod, "ad": "x", "fis_sayisi": adet, "satir_sayisi": adet * 3, "kesildi": False,
                                      "mesaj": "", "hata": "", "fisler": [
        {"fis_no": "0%d" % (1020 + i), "tarih": "0%d/10/2026" % (i + 1), "degismeyen": "9%d" % i, "satir": 3,
         "evrak": ["8958%d" % i], "bt": "MF", "odeme": "", "tutar": 288.0, "hesap": "102.04", "aciklama": "x"}
        for i in range(adet)]}, **ek)
    kodlar = ["20041", "20042", "20044", "20045", "20046", "20047", "20048"]
    temiz = [h(k, 0) for k in kodlar]
    firmalar = [
        {"firma": "ALFA", "donem": donem, "hata": "", "durum": "tamam", "hatalar": temiz},
        {"firma": "BETA", "donem": donem, "hata": "", "durum": "sorun var",
         "hatalar": [h("20041", 5)] + temiz[1:5] + [h("20047", 1)] + [h("20048", 0, hata="liste açılmadı")]},
        {"firma": "GAMA", "donem": donem, "hata": "Toplu Belge Türü ve Ödeme Yöntemi Düzenleme ekranı açılamadı", "durum": "hata", "hatalar": []},
    ]
    cikti = Path(__file__).resolve().parent / "cikti"
    cikti.mkdir(exist_ok=True)
    for i, f in enumerate(firmalar, 1):
        print(f"[{i}/{len(firmalar)}] {f['firma']}  (e-Defter kontrolü)", flush=True)
        (cikti / "edefter.json").write_text(json.dumps({"donem": donem, "firmalar": firmalar[:i]}), encoding="utf-8")
    from openpyxl import Workbook
    wb = Workbook(); wb.active.title = "Firmalar"; wb.create_sheet("Uyumsuz fişler"); wb.save(str(cikti / "edefter.xlsx"))
    print("[OK] 3 firma", flush=True)
''')


class ArayuzZemini(unittest.TestCase):
    """Ortak kurulum (sahte ayarlar, rapor.json, sahte bot); kendi testi yok."""

    def setUp(self):
        from openpyxl import Workbook
        import luca_arayuz
        self.mod = luca_arayuz
        self.d = Path(tempfile.mkdtemp(prefix="arayuz-test-"))
        wb = Workbook()
        wb.active.append(["Kısa Adı", "Devreden KDV"])
        wb.active.append(["BIRLIK TICARET", 200])
        wb.save(self.d / "firmalar.xlsx")
        (self.d / "indir").mkdir()
        donem = "01/09/2026-30/09/2026"
        (self.d / "indir" / "rapor.json").write_text(json.dumps({
            "BIRLIK TIC": {"donem": donem, "sayilar": {"esmm-alis": 1}, "matrah": {"esmm-alis": 1500},
                           "tevkifat": {"e-fatura-alis": 2}, "tevkifat_kdv": {"e-fatura-alis": 700},
                           "kdv": {"e-fatura-satis": 1000, "e-fatura-alis": 1000}},
        }), encoding="utf-8")
        self.ayar = self.d / "ayarlar.json"
        self.ayar.write_text(json.dumps({
            "uye_no": "1", "kullanici_adi": "deneme", "parola": "x", "baska_ayar": 42,
            "indirme_klasoru": str(self.d / "indir"), "firma_listesi": str(self.d / "firmalar.xlsx"),
            "baslangic_tarihi": "01/09/2026", "bitis_tarihi": "30/09/2026"}), encoding="utf-8")
        os.environ["LUCA_BOT_AYAR"] = str(self.ayar)
        os.environ["LUCA_TEST_LISANS_ATLA"] = "1"  # lisans testleri bunu kendileri kaldirir
        self.bot = self.d / "sahte_bot.py"
        self.bot.write_text(SAHTE_BOT, encoding="utf-8")
        self.kok = tk.Tk()
        self.app = luca_arayuz.Arayuz(self.kok)
        self.app.BOT = self.bot

    def tearDown(self):
        from lucabot.ortak import DURDUR_DOSYASI
        try:
            DURDUR_DOSYASI.unlink()  # sahte bot dosyayi tuketmez
        except OSError:
            pass
        if self.app.surec:
            self.app.surec.kill()
            self.app.surec.wait()
            self.app.surec.stdout.close()
        self.kok.after_cancel(self.app.dongu_id)
        self.kok.after_cancel(self.app.acilis_id)
        self.kok.destroy()
        os.environ.pop("LUCA_BOT_AYAR", None)
        os.environ.pop("LUCA_TEST_LISANS_ATLA", None)

    def _bekle(self, kosul, saniye=20):
        son = time.time() + saniye
        while time.time() < son:
            self.kok.update()
            if kosul():
                return True
            time.sleep(0.05)
        return False


@unittest.skipUnless(TK_VAR, "tkinter ya da ekran yok")
class ArayuzTestleri(ArayuzZemini):
    def test_kutular_rapordan_doluyor(self):
        k = self.app.kutu
        self.assertEqual(k["tevkifat"].deger.cget("text"), "700,00 TL")
        self.assertEqual(k["smm"].deger.cget("text"), "1.500,00 TL")
        self.assertEqual(k["fark"].deger.cget("text"), "0 firma")
        self.assertEqual(k["kdv"].deger.cget("text"), "1 firma")  # 1000 - 300 - 200 devreden (alis KDV 1000 = 300 + 700 KDV2)
        kdv = self.app.gostergeler["kdv"][0]
        self.assertEqual((kdv["alis"], kdv["kdv2"], kdv["odeme"], kdv["odeme_kdv2"]), (300, 700, 500, 0))

    def test_detay_penceresi_acilir(self):
        once = len(self.kok.winfo_children())
        self.app.detay("kdv")
        self.kok.update()
        self.assertEqual(len(self.kok.winfo_children()), once + 1)

    def test_aylik_gib_sorgusu_komuta_girer(self):
        self.assertNotIn("--parca-gun", self.app.komut())
        self.app.v_aylik.set(True)
        k = self.app.komut()
        self.assertEqual(k[k.index("--parca-gun") + 1], "30")

    def test_hesap_secenekleri_sahip_adlariyla_ve_her_sekmede_komuta_girer(self):
        """Luca hesabi kutusu hesap sahibi adlariyla gelir; Kar/Zarar, Defter Beyan ve Muavin komutuna --hesap girer."""
        secenekler = dict(self.mod.HESAP_SECENEKLERI)
        o, i = self.mod.hesaplar.gorunen_ad("ofis"), self.mod.hesaplar.gorunen_ad("isletme")
        g = self.mod.hesaplar.gorunen_ad("gurbetci")
        self.assertEqual(set(secenekler.values()), {"hepsi", "ofis", "ali", "gurbetci"})          # Adem Yilmaz / Ali Karaahmet / Adem Gurbetci
        self.assertEqual(g, "Adem Gürbetçi")
        for ad in (o, i, g):
            self.assertIn(ad, "".join(secenekler))
        for sekme in (self.app.kz, self.app.db, self.app.mv, self.app.ed):
            if sekme.klasor is None:
                continue
            self.assertEqual(sekme._hesap_arg(), ["--hesap", "hepsi"])
            for kod in ("ali", "gurbetci", "ofis"):
                sekme.v_hesap.set([a for a, d in self.mod.HESAP_SECENEKLERI if d == kod][0])
                self.assertEqual(sekme._hesap_arg(), ["--hesap", kod])
        k = self.app.mv.komut() if self.app.mv.klasor else []
        if k:
            self.assertEqual(k[k.index("--hesap") + 1], "ofis")

    def test_sonuc_tablolarinda_luca_hesabi_sutunu_ve_filtresi_uc_sahibi_ayirir(self):
        """Kar/Zarar, Defter Beyan, Muavin ve e-Defter tablolari: "Luca hesabı" sutunu (Adem Yılmaz / Ali Karaahmet / Adem Gürbetçi) + filtre."""
        for sekme in (self.app.kz, self.app.db, self.app.mv, self.app.ed):
            if sekme.klasor is None:
                continue
            self.assertEqual(sekme.tablo.sutunlar[-1], "Luca hesabı", sekme.__class__.__name__)
            self.assertIn("Luca hesabı", sekme.tablo.filtre_adlari, sekme.__class__.__name__)
            self.assertEqual(sekme.tablo.sutunlar.index("Luca hesabı"), len(sekme.tablo.sutunlar) - 1)

    def test_hizli_mod_tek_yol_secenek_yok(self):
        """Hizli mod varsayilan ve tek yol: arayuzde kutu ve komutta --toplu / --eski-ekranlar yok."""
        self.assertFalse(hasattr(self.app, "v_toplu"))
        komut = self.app.komut()
        self.assertNotIn("--toplu", komut)
        self.assertNotIn("--eski-ekranlar", komut)

    def test_luca_hesabi_secimi_komuta_girer_ve_ozet_iki_hesabi_gosterir(self):
        etiket = {d: a for a, d in self.mod.HESAP_SECENEKLERI}
        self.assertNotIn("--hesap", self.app.komut())                        # varsayilan: hepsi
        self.app.v_hesap.set(etiket["ali"])
        k = self.app.komut()
        self.assertEqual(k[k.index("--hesap") + 1], "ali")
        self.app.v_hesap.set(etiket["gurbetci"])
        k = self.app.komut()
        self.assertEqual(k[k.index("--hesap") + 1], "gurbetci")
        self.app.v_hesap.set(etiket["ofis"])
        k = self.app.komut()
        self.assertEqual(k[k.index("--hesap") + 1], "ofis")
        self.app.ayarlar["ikinci_hesap"] = {"etkin": True, "ad": "isletme", "uye_no": "2", "kullanici_adi": "isl", "parola": "q"}
        self.app._giris_ozetini_yaz()
        self.assertIn(f"{self.mod.hesaplar.gorunen_ad('isletme')}: isl", self.app.giris_ozeti.cget("text"))

    def test_komut(self):
        komut = self.app.komut()
        self.assertIn("--hepsi", komut)
        self.assertIn("--bitince-kapat", komut)
        self.assertEqual(komut[komut.index("--baslangic") + 1], "01/09/2026")
        self.app.v_ekran["e-arsiv-satis"].set(False)
        self.app.v_devam.set(False)
        self.app.v_firma.set("BIRLIK")
        komut = self.app.komut()
        self.assertNotIn("--hepsi", komut)
        self.assertEqual(komut.count("--belge-tipi"), 9)
        self.assertIn("--bastan", komut)
        self.assertEqual(komut[komut.index("--firma") + 1], "BIRLIK")
        self.app.v_bit.set("31/08/2026")
        with self.assertRaises(ValueError):
            self.app.komut()
        self.app.v_bit.set("30-09")
        with self.assertRaises(ValueError):
            self.app.komut()

    def test_calistir_canli_log_ve_bitis(self):
        self.app.calistir()
        self.assertIsNotNone(self.app.surec)
        self.assertTrue(self._bekle(lambda: self.app.surec is None))
        log = self.app.log_metni()
        self.assertIn("--bitince-kapat", log)
        self.assertIn("[OK] e-Arşiv Alış Faturaları", log)
        self.assertIn("son satir (yeni satir yok)", log)
        self.assertIn("Tamamlandı", self.app.ilerleme_etiketi.cget("text"))
        self.assertEqual(self.app.durum_etiketi.cget("text").strip(), "Tamamlandı")
        self.assertEqual(str(self.app.calistir_dugmesi.cget("state")), "normal")
        # ayarlar kaydedildi, arayuzun bilmedigi anahtarlar korundu
        ayar = json.loads(self.ayar.read_text(encoding="utf-8"))
        self.assertEqual(ayar["baska_ayar"], 42)
        self.assertEqual(len(ayar["arayuz_ekranlar"]), 10)
        # renklendirme: [OK] satiri yesil etiketli
        self.assertTrue(self.app.log.tag_ranges("ok"))
        self.assertTrue(self.app.log.tag_ranges("firma"))

    def test_ilerleme_satiri(self):
        self.app._satir("[13/93] BIRLIK TIC  | tahmini kalan: 2 sa 10 dk")
        self.assertIn("BIRLIK TIC", self.app.ilerleme_etiketi.cget("text"))
        self.assertIn("13 / 93", self.app.ilerleme_etiketi.cget("text"))
        self.assertEqual(self.app.kalan_etiketi.cget("text"), "Tahmini kalan: 2 sa 10 dk")
        self.assertAlmostEqual(float(self.app.ilerleme.cget("value")), 12 * 100 / 93, places=3)

    def test_su_an_gostergesi(self):
        self.app.surec = object()  # calisiyor gibi
        try:
            self.app._satir("    GİB'den Getir aciliyor (01/09/2026 - 07/09/2026)")
            self.app._satir("================")  # ayirici cizgiler "su an" yazisi olmaz
            metin, an = self.app.son_islem
            self.assertIn("GİB'den Getir aciliyor", metin)
            self.app.son_islem = (metin, an - self.mod.UZUN_BEKLEME * 3)
            self.app._son_islemi_goster()
            yazi = self.app.son_islem_etiketi.cget("text")
            self.assertTrue(yazi.startswith("Şu an: GİB'den Getir aciliyor"), yazi)
            self.assertEqual(self.app.son_islem_etiketi.cget("fg"), self.mod.KIRMIZI)
        finally:
            self.app.surec = None
        self.app._son_islemi_goster()
        self.assertEqual(self.app.son_islem_etiketi.cget("text"), "")

    def test_durdur_sonuclari_kaydederek_durdurur(self):
        self.bot.write_text(SAHTE_BOT.replace('float(sys.argv[-1]) if sys.argv[-1].replace(".", "").isdigit() else 0.2', "30"),
                            encoding="utf-8")
        self.app.calistir()
        self.assertTrue(self._bekle(lambda: "[1/2]" in self.app.log_metni()))
        self.app.durdur()
        self.assertTrue(self._bekle(lambda: self.app.surec is None))
        self.assertIn("Durduruldu. O ana kadarki sonuclar kaydedildi", self.app.log_metni())
        self.assertEqual(self.app.durum_etiketi.cget("text").strip(), "Durduruldu")

    def test_durdur_dosyasi_yazilir_ve_eskisi_silinir(self):
        from lucabot.ortak import DURDUR_DOSYASI
        self.addCleanup(lambda: DURDUR_DOSYASI.exists() and DURDUR_DOSYASI.unlink())
        DURDUR_DOSYASI.write_text("kalinti")  # onceki calismadan kalmis istek
        self.bot.write_text(SAHTE_BOT.replace('float(sys.argv[-1]) if sys.argv[-1].replace(".", "").isdigit() else 0.2', "30"),
                            encoding="utf-8")
        self.app.calistir()
        self.assertFalse(DURDUR_DOSYASI.exists())  # yeni calisma kalintiyla durmasin
        self.assertTrue(self._bekle(lambda: "[1/2]" in self.app.log_metni()))
        self.app.durdur()
        self.assertTrue(DURDUR_DOSYASI.exists())   # bot bunu gorup duracak
        self.assertTrue(self._bekle(lambda: self.app.surec is None))

    def test_konsolsuz_yeniden_baslatma(self):
        """Konsollu python.exe ile acilan arayuz pythonw ile yeniden baslar (arkada siyah pencere kalmaz)."""
        import types
        from unittest import mock
        self.assertFalse(self.mod.konsolsuz_yeniden_baslat())  # Windows disi: dokunmaz
        d = Path(tempfile.mkdtemp())
        (d / "python.exe").write_text("")
        (d / "pythonw.exe").write_text("")

        def dene(konsol, calisti=True, exe="python.exe"):
            sahte_ctypes = types.SimpleNamespace(windll=types.SimpleNamespace(
                kernel32=types.SimpleNamespace(GetConsoleWindow=lambda: konsol)))
            with mock.patch.dict(sys.modules, {"ctypes": sahte_ctypes}), \
                    mock.patch.object(sys, "platform", "win32"), \
                    mock.patch.object(sys, "executable", str(d / exe)), \
                    mock.patch("subprocess.Popen") as popen, mock.patch("time.sleep"):
                popen.return_value.poll.return_value = None if calisti else 1
                sonuc = self.mod.konsolsuz_yeniden_baslat()
                return sonuc, popen
        sonuc, popen = dene(konsol=123)
        self.assertTrue(sonuc)
        self.assertTrue(popen.call_args[0][0][0].endswith("pythonw.exe"))
        self.assertFalse(dene(konsol=0)[0])                    # zaten konsolsuz: yeniden baslatmaz
        self.assertFalse(dene(konsol=123, calisti=False)[0])   # yeni surec dustuyse bu surecte acilir
        self.assertFalse(dene(konsol=123, exe="pythonw.exe")[0])
        (d / "pythonw.exe").unlink()
        self.assertFalse(dene(konsol=123)[0])                  # pythonw yoksa eski yontem

    def test_firma_ekran_penceresi_kaydeder(self):
        from lucabot import firma_tablosu
        from lucabot.firma_listesi import firma_listesini_oku
        firma_tablosu.sablon_olustur(self.d / "firmalar.xlsx", ["BIRLIK TICARET", "KAYA INSAAT"])
        fp = self.app.firma_ekran_penceresi()
        self.kok.update()
        self.assertEqual(len(fp.satirlar), 2)
        fp.v_ara.set("kaya")
        self.kok.update()
        self.assertEqual([s["ad"] for s in fp.gorunen()], ["KAYA INSAAT"])
        fp._sutunu_cevir("gib-5000")           # yalnizca gorunen (KAYA) firmada kapanir
        fp.v_ara.set("")
        fp._satiri_cevir(fp.satirlar[0])       # BIRLIK: tum ekranlar kapanir
        fp.satirlar[0]["secim"]["e-arsiv-alis"].set(True)
        fp.satirlar[0]["dev"].set("1.250,50")
        fp.kaydet()
        okunan = firma_listesini_oku(self.d / "firmalar.xlsx")
        self.assertEqual(okunan["KAYA INSAAT"][1], {"gib-5000"})
        self.assertEqual(len(okunan["BIRLIK TICARET"][1]), 9)
        self.assertNotIn("e-arsiv-alis", okunan["BIRLIK TICARET"][1])
        from lucabot.firma_listesi import devreden_kdvleri
        self.assertEqual(devreden_kdvleri(self.d / "firmalar.xlsx"), {"BIRLIK TICARET": 1250.5})
        # kaydedince kutular yenilenir: 1000 - 300 - 1250,50 devreden < 0, odeme cikmaz
        self.assertEqual(self.app.gostergeler["kdv"], [])

    def test_luca_dan_firma_listesi_cekilir_ve_uygulanir(self):
        from lucabot import firma_tablosu, musteri_listesi
        from lucabot.firma_listesi import firma_listesini_oku
        from tkinter import messagebox
        from datetime import date
        firma_tablosu.sablon_olustur(self.d / "firmalar.xlsx", ["BIRLIK TICARET"])
        self.bot.write_text(SAHTE_LISTE_BOTU, encoding="utf-8")
        sorular = []
        eski, messagebox.askyesno = messagebox.askyesno, lambda *a, **k: sorular.append(a) or True
        try:
            self.app.firma_listesi_cek()
        finally:
            messagebox.askyesno = eski
        self.assertIn("2026", sorular[0][1])
        self.assertEqual(str(self.app.luca_liste_dugmesi.cget("state")), "disabled")
        self.assertTrue(self._bekle(lambda: self.app.surec is None))
        self.assertIn("--firma-listesi-cek --yil 2026", self.app.log_metni())
        self.assertEqual(str(self.app.luca_liste_dugmesi.cget("state")), "normal")
        pencere = self.app.luca_penceresi
        self.assertIsNotNone(pencere)
        self.kok.update()
        self.assertEqual(len(pencere.plan["yeni"]), 1)
        self.assertEqual(len(pencere.agac.get_children()), 2)   # yeni + guncellenecek
        pencere.uygula()
        okunan = firma_listesini_oku(self.d / "firmalar.xlsx")
        self.assertEqual(okunan["BIRLIK TICARET"][0], date(2026, 3, 31))
        self.assertIn("YENI FIRMA LTD", okunan)
        self.assertEqual(self.app.mod, "calisma")

    def test_luca_dan_devir_cekilir_ve_beyannameden_alinir(self):
        from lucabot import firma_tablosu
        from tkinter import messagebox
        firma_tablosu.sablon_olustur(self.d / "firmalar.xlsx", ["BIRLIK TICARET", "CAGRI DENE"])
        self.bot.write_text(SAHTE_BEYANNAME_BOTU, encoding="utf-8")
        fp = self.app.firma_ekran_penceresi()
        alinan = []
        fp.beyannameden_al = lambda yollar=None: alinan.append([Path(y).name for y in yollar])
        eski, messagebox.askyesno = messagebox.askyesno, lambda *a, **k: True
        try:
            self.app.beyanname_cek(fp)
        finally:
            messagebox.askyesno = eski
        self.assertTrue(self._bekle(lambda: self.app.surec is None))
        self.assertIn("--beyanname-cek", self.app.log_metni())
        # yalniz var olan dosyalar iletilir
        self.assertEqual(alinan, [["CAGRI DENE_1_KDV1_2026-08_1.pdf", "BIRLIK TICARET_2_KDV1_2026-08_1.pdf"]])
        self.assertEqual(self.app.mod, "calisma")
        fp.w.destroy()

    @staticmethod
    def _agac(pencere):
        """Pencerenin icindeki ilk Treeview (ic ice cercevelerde aranir)."""
        from tkinter import ttk
        bekleyen = [pencere]
        while bekleyen:
            w = bekleyen.pop(0)
            if isinstance(w, ttk.Treeview):
                return w
            bekleyen += w.winfo_children()

    def _rapora_yaz(self, kayitlar):
        (self.d / "indir" / "rapor.json").write_text(json.dumps(kayitlar), encoding="utf-8")
        self.app.gostergeleri_yenile()

    def test_fark_penceresi_eksik_faturalari_gosterir(self):
        donem = "01/09/2026-30/09/2026"
        self._rapora_yaz({"ALEV SEZEN": {
            "donem": donem, "sayilar": {"e-arsiv-alis": 2, "e-arsiv-interaktif": 3},
            "faturalar": {
                "e-arsiv-alis": [["TURKCELL", "AAA2026000000001", 100.0], ["SHELL", "AAA2026000000002", 50.0]],
                "e-arsiv-interaktif": [["TURKCELL", "AAA2026000000001", 100.0], ["SHELL", "AAA2026000000002", 50.0],
                                       ["VODAFONE", "AAA2026000000007", 3200.5]]}}})
        w = self.app.detay("fark")
        self.kok.update()
        agac = self._agac(w)
        satirlar = [agac.item(i, "values") for i in agac.get_children()]
        self.assertEqual(satirlar[0][0], "ALEV SEZEN")
        self.assertIn("VODAFONE", satirlar[1][0])
        self.assertIn("AAA..007", satirlar[1][0])
        self.assertEqual(satirlar[1][1], "3.200,50 TL")  # tutar kendi sutununda
        self.assertIn("eksik", satirlar[1][4])
        # sutunlar sigacak genislikte (sayi sutunu kesilmesin)
        self.assertGreaterEqual(int(agac.column("İnteraktif", "width")), 90)
        w.destroy()

    def test_fark_penceresi_tutar_esigi_firma_arama_ve_excel(self):
        import openpyxl
        from unittest import mock
        donem = "01/09/2026-30/09/2026"
        self._rapora_yaz({
            "ADEM": {"donem": donem, "sayilar": {"e-arsiv-alis": 0, "e-arsiv-interaktif": 3},
                     "faturalar": {"e-arsiv-alis": [], "e-arsiv-interaktif": [
                         ["IAR", "IPA2026000000057", 101942.10], ["IGDAS", "N092026000000133", 17.0],
                         ["UZUN", "SLD2026000000465", 6879.32]]}},
            "AKIN COBAN": {"donem": donem, "sayilar": {"e-arsiv-alis": 0, "e-arsiv-interaktif": 1},
                           "faturalar": {"e-arsiv-alis": [], "e-arsiv-interaktif": [["KUCUK", "K12026000000001", 250.0]]}}})
        w = self.app.detay("fark")
        self.kok.update()
        agac = w.agac

        def metinler():
            return [agac.item(i, "values")[0] for i in agac.get_children()]
        ust = [c for c in w.winfo_children() if isinstance(c, tk.Frame)][0]
        giris = [c for c in ust.winfo_children() if isinstance(c, tk.Entry)]
        ara, esik = giris[0], giris[1]
        self.assertEqual(esik.get(), "2000")            # varsayilan: 2.000 TL ve ustu
        self.assertFalse(any("IGDAS" in m for m in metinler()))
        esik.delete(0, "end")
        self.kok.update()
        self.assertTrue(any("IGDAS" in m for m in metinler()))
        esik.insert(0, "1000")  # 1000 TL altini gizle
        self.kok.update()
        m = metinler()
        self.assertFalse(any("IGDAS" in x for x in m))
        self.assertTrue(any("IAR" in x for x in m) and any("UZUN" in x for x in m))
        self.assertNotIn("AKIN COBAN", m)  # tum faturalari esik altinda: firma da gizlenir
        esik.delete(0, "end")
        ara.insert(0, "akin")  # Turkce harf / buyuk-kucuk fark etmez
        self.kok.update()
        self.assertEqual([x for x in metinler() if not x.startswith("      ") and not x.startswith("Toplam")],
                         ["AKIN COBAN"])
        ara.delete(0, "end")
        esik.insert(0, "1.000")
        # Excel: esikle ayni, tutar sayi
        yol = str(self.d / "fark.xlsx")
        with mock.patch.object(self.mod.filedialog, "asksaveasfilename", return_value=yol), \
                mock.patch.object(self.mod, "dosya_ac"):
            w.excele_indir()
        ws = openpyxl.load_workbook(yol)["Faturalar"]
        satirlar = [[c.value for c in r] for r in ws.iter_rows(min_row=2)]
        veri = [r for r in satirlar if r[0] in ("ADEM", "AKIN COBAN")]
        self.assertEqual(sorted((r[0], r[3], r[5]) for r in veri), [("ADEM", "IAR", 101942.10), ("ADEM", "UZUN", 6879.32)])
        w.destroy()

    def test_hata_kutusu_ve_tekrar_sorgula(self):
        from tkinter import messagebox
        donem = "01/09/2026-30/09/2026"
        self._rapora_yaz({
            "ALEV SEZEN": {"donem": donem, "durumlar": {"e-arsiv-alis": "tamam"}, "inmeyen": {"e-arsiv-alis": 2}},
            "METIN BALT": {"donem": donem, "durumlar": {"e-arsiv-satis": "hata: LookupError",
                                                       "gib-5000": "tamam"}}})
        self.assertIn("2 ekran", self.app.kutu["hata"].deger.cget("text"))
        w = self.app.detay("hata")
        self.kok.update()
        eski, messagebox.askyesno = messagebox.askyesno, lambda *a, **k: True
        try:
            self.app.tekrar_sorgula(self.app.gostergeler["hata"], w)
        finally:
            messagebox.askyesno = eski
        self.assertTrue(self._bekle(lambda: self.app.surec is None))
        istek = json.loads((self.d / "indir" / "tekrar-listesi.json").read_text(encoding="utf-8"))
        self.assertEqual(istek, {"ALEV SEZEN": ["e-arsiv-alis"], "METIN BALT": ["e-arsiv-satis"]})
        log = self.app.log_metni()
        self.assertIn("--tekrar-listesi", log)
        self.assertIn("--baslangic 01/09/2026 --bitis 30/09/2026", log)
        self.assertNotIn("--belge-tipi", log)

    def test_luca_listesi_cekilemezse_hata_gosterilir(self):
        from tkinter import messagebox
        self.bot.write_text("import sys\nprint('HATA: Filtre penceresi kullanilamadi')\nsys.exit(1)\n",
                            encoding="utf-8")
        eski, messagebox.askyesno = messagebox.askyesno, lambda *a, **k: True
        try:
            self.app.firma_listesi_cek()
        finally:
            messagebox.askyesno = eski
        self.assertTrue(self._bekle(lambda: self.app.surec is None))
        self.assertIsNone(self.app.luca_penceresi)
        self.assertIn("alınamadı", self.app.ilerleme_etiketi.cget("text"))

    def test_beyannameden_devir_varsayilan_beyannamenin_sonraki_doneme_devredeni_doneme_bagli_degil(self):
        from lucabot import beyanname, firma_tablosu
        from testler.test_birim import ORNEK_BEYANNAME
        firma_tablosu.sablon_olustur(self.d / "firmalar.xlsx", ["CAGRI DENE"])
        fp = self.app.firma_ekran_penceresi()
        eski, beyanname.oku = beyanname.oku, lambda yol: beyanname.cozumle(ORNEK_BEYANNAME, yol)
        try:
            once = len(self.kok.winfo_children())
            # soru sorulmaz (pencere acilmaz); tur verilmezse yuklenen beyannamenin "Sonraki Doneme Devreden"i yazilir
            sonuc = fp.beyannameden_al(["CAGRI_DENE_1_KDV1_01082026-31082026.pdf"])
            self.assertEqual(fp.satirlar[0]["dev"].get(), "34.027,69")
            self.assertEqual(sonuc[0][2:4], ("Yazıldı", "Sonraki Döneme Devreden"))
            sonuc = fp.beyannameden_al(["CAGRI_DENE_1_KDV1_01082026-31082026.pdf"], tur="onceki")
            self.assertEqual(fp.satirlar[0]["dev"].get(), "27.972,22")
            self.assertEqual(sonuc[0][2:4], ("Yazıldı", "Önceki Dönemden Devreden (101)"))
        finally:
            beyanname.oku = eski
        for w in self.kok.winfo_children()[once:]:
            w.destroy()

    def test_beyannameden_devir_alinir(self):
        from lucabot import beyanname, firma_tablosu
        from lucabot.firma_listesi import devreden_kdvleri
        from testler.test_birim import ORNEK_BEYANNAME
        firma_tablosu.sablon_olustur(self.d / "firmalar.xlsx", ["BIRLIK TICARET", "CAGRI DENE"])
        fp = self.app.firma_ekran_penceresi()

        def sahte_oku(yol):
            if "bozuk" in yol:
                raise beyanname.BeyannameDegil("KDV1 beyannamesi değil")
            if "tahakkuk" in yol:
                raise beyanname.TahakkukFisi("tahakkuk fişi")
            return beyanname.cozumle(ORNEK_BEYANNAME, yol)

        eski, beyanname.oku = beyanname.oku, sahte_oku
        try:
            once = len(self.kok.winfo_children())
            sonuc = fp.beyannameden_al(["CAGRI_DENE_1_KDV1_01082026-31082026.pdf", "bozuk.pdf", "tahakkuk.pdf"], tur="sonraki")
        finally:
            beyanname.oku = eski
        self.kok.update()
        self.assertEqual(len(self.kok.winfo_children()), once + 1)  # sonuc penceresi
        self.assertEqual(fp.satirlar[1]["dev"].get(), "34.027,69")   # eylul: agustosun sonraki devri
        self.assertEqual(fp.satirlar[0]["dev"].get(), "")
        self.assertEqual([r[2] for r in sonuc], ["Yazıldı", "Okunamadı", "Atlandı"])      # tahakkuk fisi hata sayilmaz
        fp.kaydet()
        self.assertEqual(devreden_kdvleri(self.d / "firmalar.xlsx")["CAGRI DENE"], 34027.69)

    def test_arayuzden_firma_eklenir_ve_silinir(self):
        from lucabot import firma_tablosu
        from lucabot.firma_listesi import devreden_kdvleri, firma_listesini_oku
        firma_tablosu.sablon_olustur(self.d / "firmalar.xlsx", ["BIRLIK TICARET", "KAYA INSAAT"])
        fp = self.app.firma_ekran_penceresi()
        fp.v_yeni.set("  YENI   FIRMA ")
        fp.firma_ekle()
        fp.v_yeni.set("yeni firma")       # ayni firma ikinci kez eklenmez
        uyari = []
        eski = self.mod.messagebox.showinfo
        self.mod.messagebox.showinfo = lambda *a, **k: uyari.append(a)
        eski_soru = self.mod.messagebox.askyesno
        self.mod.messagebox.askyesno = lambda *a, **k: True
        try:
            fp.firma_ekle()
            yeni = fp.satirlar[-1]
            yeni["dev"].set("750")
            yeni["secim"]["turmob-alis"].set(False)
            fp.firma_sil(fp.satirlar[1])  # KAYA
        finally:
            self.mod.messagebox.showinfo = eski
            self.mod.messagebox.askyesno = eski_soru
        self.assertTrue(uyari)
        self.assertEqual(fp.bilgi.cget("text"), "2 firma")
        fp.kaydet()
        okunan = firma_listesini_oku(self.d / "firmalar.xlsx")
        self.assertEqual(set(okunan), {"BIRLIK TICARET", "YENI FIRMA"})
        self.assertEqual(okunan["YENI FIRMA"][1], {"turmob-alis"})
        self.assertEqual(devreden_kdvleri(self.d / "firmalar.xlsx"), {"YENI FIRMA": 750.0})

    def test_liste_yoksa_olusturulur(self):
        self.app.v_liste.set("")
        hedef = self.mod.KOK / "firmalar.xlsx"
        if hedef.exists():
            self.skipTest("program klasorunde gercek firmalar.xlsx var")
        eski = self.mod.messagebox.askyesno
        self.mod.messagebox.askyesno = lambda *a, **k: True
        try:
            fp = self.app.firma_ekran_penceresi()
        finally:
            self.mod.messagebox.askyesno = eski
            self.addCleanup(lambda: hedef.unlink(missing_ok=True))
        # rapor.json'daki firma hazir gelir, sablonun ornek satiri gelmez
        self.assertEqual([s["ad"] for s in fp.satirlar], ["BIRLIK TIC"])
        self.assertEqual(self.app.v_liste.get(), "firmalar.xlsx")
        self.assertEqual(json.loads(self.ayar.read_text(encoding="utf-8"))["firma_listesi"], "firmalar.xlsx")

    def test_liste_excel_olarak_iner(self):
        from openpyxl import load_workbook
        yol = self.d / "liste.xlsx"
        self.mod.liste_excel_yaz(yol, "Alış Tevkifat KDV — firmalar", "01/09/2026-30/09/2026",
                                 ("Firma", "Fatura", "Tevkifat KDV"),
                                 [("A", 2, "1.234,50 TL *"), ("B", 1, "100,00 TL")],
                                 ("Toplam", 3, "1.334,50 TL"), ["not"])
        ws = load_workbook(yol).active
        self.assertEqual(ws["A4"].value, "Firma")
        self.assertEqual(ws["C5"].value, 1234.5)
        self.assertEqual(ws["C7"].value, 1334.5)

    def test_giris_bilgisi_yoksa_calismaz(self):
        self.app.ayarlar["parola"] = ""
        import luca_arayuz
        uyari = []
        eski = luca_arayuz.messagebox.showwarning
        luca_arayuz.messagebox.showwarning = lambda *a, **k: uyari.append(a)
        try:
            self.app.calistir()
        finally:
            luca_arayuz.messagebox.showwarning = eski
        self.assertIsNone(self.app.surec)
        self.assertTrue(uyari)


@unittest.skipUnless(TK_VAR, "tkinter ya da ekran yok")
class KarZararSekmesiTestleri(ArayuzZemini):
    """Kâr / Zarar sekmesi: kar-zarar/kar_zarar.py yerine sahte program calisir."""

    def setUp(self):
        import kar_zarar_sekmesi
        self.kz_klasor = Path(tempfile.mkdtemp(prefix="kz-test-"))
        (self.kz_klasor / "kar_zarar.py").write_text(SAHTE_KAR_ZARAR, encoding="utf-8")
        (self.kz_klasor / "ayarlar.ornek.json").write_text(json.dumps({"luca_kaynagi": "mizan"}), encoding="utf-8")
        self._eski = kar_zarar_sekmesi.ADAYLAR
        kar_zarar_sekmesi.ADAYLAR = (self.kz_klasor,)
        super().setUp()
        self.kz = self.app.kz

    def tearDown(self):
        import kar_zarar_sekmesi
        if self.kz.surec:
            self.kz.surec.kill()
            self.kz.surec.wait()
            self.kz.surec.stdout.close()
        kar_zarar_sekmesi.ADAYLAR = self._eski
        super().tearDown()

    def _bilgi_sustur(self):
        """showinfo modal pencere acip testi bekletir; cagrilari toplar."""
        import luca_arayuz
        import kar_zarar_sekmesi
        self.bilgi = []
        for mod in (luca_arayuz, kar_zarar_sekmesi):
            eski = mod.messagebox.showinfo
            mod.messagebox.showinfo = lambda *a, **k: self.bilgi.append(a)
            self.addCleanup(setattr, mod.messagebox, "showinfo", eski)

    def test_sekme_gecisi(self):
        self.app.sekme_sec("kz")
        self.kok.update()
        self.assertTrue(self.kz.govde.winfo_ismapped())
        self.assertFalse(self.app.fatura_govde.winfo_ismapped())
        self.app.sekme_sec("fatura")
        self.kok.update()
        self.assertTrue(self.app.fatura_govde.winfo_ismapped())

    def test_calistir_tablo_ve_faturalar_dahil(self):
        self.app.sekme_sec("kz")
        self.kz.v_bas.set("01/01/2026")
        self.kz.v_bit.set("31/08/2026")
        self.kz.v_db_kod.set("dbkod")
        self.kz.v_kaynak.set("Hesap Planı Listesi")
        # Eylul faturalari: satis 1500 - alis (500 e-fatura + 1500 e-SMM) => -500
        rapor = self.d / "indir" / "rapor.json"
        veri = json.loads(rapor.read_text(encoding="utf-8"))
        veri["BIRLIK TIC"]["matrah"].update({"e-arsiv-satis": 1500, "e-fatura-alis": 500})
        rapor.write_text(json.dumps(veri), encoding="utf-8")
        # gecmis donem kaydi: Ekim faturalari (satis 5000, alis yok) -> kutuda iki ay olur
        (self.d / "indir" / "rapor-donemler.json").write_text(json.dumps({"01/10/2026-31/10/2026": {
            "BIRLIK TIC": {"firma": "BIRLIK TIC", "donem": "01/10/2026-31/10/2026",
                           "matrah": {"e-arsiv-satis": 5000}, "durumlar": {"e-arsiv-satis": "tamam"}}}}),
            encoding="utf-8")
        self.assertFalse(self.kz.v_fatura.get())  # baslangicta faturalar hesaba katilmaz
        self.kz.calistir()
        self.assertIsNotNone(self.kz.surec)
        self._bilgi_sustur()
        self.app.calistir()  # fatura calismasi basindan engellenir
        self.assertIsNone(self.app.surec)
        self.assertTrue(self._bekle(lambda: self.kz.surec is None))
        log = self.kz.log_metni()
        self.assertIn("--tarih 01/01/2026-31/08/2026", log)
        self.assertIn('"defterbeyan_kullanici": "dbkod"', log)
        self.assertIn('"luca_kaynagi": "hesap-plani"', log)
        self.assertIn('"parola": "x"', log)  # luca-bot girisi kar-zarar ayarina aktarildi
        satirlar = [self.kz.agac.item(i)["values"] for i in self.kz.agac.get_children()]
        self.assertEqual([s[0] for s in satirlar], ["BIRLIK TIC", "YILDIZ OTO", "HATALI LTD"])
        self.assertEqual(satirlar[0][4], "—")  # dugmeye basilmadan faturalar dahil degil
        self.assertEqual(list(self.kz.fatura_kutusu.cget("values")),
                         ["Eylül 2026 · 1 firma", "Ekim 2026 · 1 firma"])
        self.assertEqual(self.kz.v_fatura_donem.get(), "Ekim 2026 · 1 firma")  # en yeni ay varsayilan
        self.kz.v_fatura_donem.set("Eylül 2026 · 1 firma")  # kullanici ayi kendisi secer
        self.kz.fatura_kutusu.event_generate("<<ComboboxSelected>>")
        self.kok.update()
        self.kz.fatura_dugmesi.invoke()
        self.assertEqual(self.kz.fatura_dugmesi.cget("text"), "Faturaları Hariç Tut")
        satirlar = [self.kz.agac.item(i)["values"] for i in self.kz.agac.get_children()]
        self.assertIn("100.000,00 TL kâr", satirlar[0][2])
        self.assertIn("-500,00 TL", satirlar[0][3])  # fatura farki (satis - alis)
        self.assertIn("99.500,00 TL kâr", satirlar[0][4])  # faturalar dahil
        self.assertIn("faturalar dahil edilince 96.500,00 TL kâr", self.kz.ozet_etiketi.cget("text"))
        # basliklar: 1-8. ay kar/zarar, 9. ay farki, 1-9. ay (faturalar dahil); Kaynak sutunu yok
        basliklar = [self.kz.agac.heading(c)["text"] for c in self.kz.agac["columns"]]
        self.assertEqual(basliklar, ["Firma", "Dönem", "1-8. Ay Kâr / Zarar", "9. Ay Farkı",
                                     "1-9. Ay (faturalar dahil)", "Not", "Luca hesabı"])
        self.assertNotIn("Kaynak", self.kz.tablo.sutunlar)
        self.assertIn("Dahil edilen: Eylül 2026", self.kz.fatura_etiketi.cget("text"))
        self.assertIn("zarar", satirlar[1][2])
        self.assertEqual(satirlar[1][4], "—")
        self.assertIn("mizan inmedi", satirlar[2][5])
        self.kz.v_fatura.set(True)
        self.kz.v_fatura_donem.set("Ekim 2026 · 1 firma")
        self.kz.fatura_kutusu.event_generate("<<ComboboxSelected>>")
        self.kok.update()
        satirlar = [self.kz.agac.item(i)["values"] for i in self.kz.agac.get_children()]
        self.assertIn("100.000,00 TL kâr", satirlar[0][2])
        self.assertIn("105.000,00 TL kâr", satirlar[0][4])  # Ekim: +5000
        self.kz.fatura_dugmesi.invoke()  # tekrar basinca faturalar cikarilir
        self.assertEqual(self.kz.fatura_dugmesi.cget("text"), "Taranan Faturaları Dahil Et")
        satirlar = [self.kz.agac.item(i)["values"] for i in self.kz.agac.get_children()]
        self.assertEqual(satirlar[0][4], "—")
        self.assertIn("hesaba katılmıyor", self.kz.fatura_etiketi.cget("text"))
        self.kz.agac.selection_set("0")
        self.kok.update()
        self.assertIn("BIRLIK TIC", self.kz.ozet_etiketi.cget("text"))

    def test_hatalilari_ve_secilenleri_tekrar_sorgula(self):
        from unittest import mock
        import kar_zarar_sekmesi
        cikti = self.kz.cikti_klasoru()
        cikti.mkdir(parents=True, exist_ok=True)
        (cikti / "kar-zarar.json").write_text(json.dumps({"donem": "01/01/2026-31/08/2026", "firmalar": [
            {"firma": "BIRLIK TIC", "donem": "01/01/2026-31/08/2026", "kaynak": "Luca (Mizan)", "kar": 100.0},
            {"firma": "ADEM", "donem": "01/01/2026-31/08/2026", "kaynak": "Defter Beyan",
             "hata": "Mükellef seçim kutusu açılmadı"},
            {"firma": "ŞENOL ÇETİN, SMMM", "donem": "01/01/2026-31/08/2026", "kaynak": "Luca (Mizan)",
             "hata": "Mizan Excel'inde hesap satırı bulunamadı"}]}), encoding="utf-8")
        self.kz.sonucu_yukle()
        self.kz.v_bas.set("01/01/2026")
        self.kz.v_bit.set("31/08/2026")
        self.kz.v_firma.set("BIRLIK")  # Firma kutusu dolu olsa da tekrar sorguda kullanilmaz
        komutlar = []
        with mock.patch.object(kar_zarar_sekmesi.messagebox, "askyesno", return_value=True), \
                mock.patch.object(self.kz, "_baslat", side_effect=komutlar.append):
            self.kz.hatalilari_sorgula(False)           # gorunen sonucsuz satirlarin hepsi
            tablo = self.kz.tablo
            tablo.agac.selection_set(["0"])             # yalniz secilen (BIRLIK TIC: sonuclu satir da secilebilir)
            self.kz.hatalilari_sorgula(True)
        hatali = komutlar[0]
        self.assertEqual([hatali[i + 1] for i, a in enumerate(hatali) if a == "--firma-tam"],
                         ["ADEM", "ŞENOL ÇETİN, SMMM"])
        self.assertNotIn("--firma", hatali)
        self.assertNotIn("--listeyi-yenile", hatali)
        self.assertIn("--tarih", hatali)
        sec = komutlar[1]
        self.assertEqual([sec[i + 1] for i, a in enumerate(sec) if a == "--firma-tam"], ["BIRLIK TIC"])

    def test_guncelle_dugmesi_indirilen_faturalari_yeniden_okur(self):
        cikti = self.kz.cikti_klasoru()
        cikti.mkdir(parents=True, exist_ok=True)
        (cikti / "kar-zarar.json").write_text(json.dumps({"donem": "01/01/2026-31/08/2026", "firmalar": [
            {"firma": "BIRLIK TIC", "donem": "01/01/2026-31/08/2026", "kaynak": "Luca (Mizan)", "kar": 100.0}]}),
            encoding="utf-8")
        self.kz.sonucu_yukle()
        self.kz.v_fatura.set(True)
        self.kz.sonucu_goster()
        satir = lambda: [self.kz.agac.item(i)["values"] for i in self.kz.agac.get_children()][0]
        self.assertIn("1.400,00 TL zarar", satir()[4])  # 100 - e-SMM alisi 1500
        # Fatura Indirme sekmesinde tekrar sorgu yapildi: Eylul'e 5000 TL satis eklendi
        yol = self.d / "indir" / "rapor.json"
        veri = json.loads(yol.read_text(encoding="utf-8"))
        veri["BIRLIK TIC"]["matrah"]["e-arsiv-satis"] = 5000
        yol.write_text(json.dumps(veri), encoding="utf-8")
        self.assertIn("1.400,00 TL zarar", satir()[4])  # kendiliginden degismez
        self.kz.guncelle()
        self.assertIn("3.600,00 TL kâr", satir()[4])
        self.assertIn("Güncellendi", self.kz.durum_yazisi.cget("text"))

    def test_sonucsuz_satir_yoksa_hatalilari_sorgulamaz(self):
        from unittest import mock
        import kar_zarar_sekmesi
        self._bilgi_sustur()
        cikti = self.kz.cikti_klasoru()
        cikti.mkdir(parents=True, exist_ok=True)
        (cikti / "kar-zarar.json").write_text(json.dumps({"donem": "01/01/2026-31/08/2026", "firmalar": [
            {"firma": "BIRLIK TIC", "donem": "01/01/2026-31/08/2026", "kar": 100.0}]}), encoding="utf-8")
        self.kz.sonucu_yukle()
        with mock.patch.object(self.kz, "_baslat") as b:
            self.kz.hatalilari_sorgula(False)
            self.kz.hatalilari_sorgula(True)  # secim de yok
        b.assert_not_called()
        self.assertEqual(len(self.bilgi), 2)

    def test_eski_sorgular_tabloda_kalir_toplam_gorunenden(self):
        cikti = self.kz.cikti_klasoru()
        cikti.mkdir(parents=True, exist_ok=True)
        (cikti / "kar-zarar.json").write_text(json.dumps({"donem": "01/01/2026-31/08/2026", "firmalar": [
            {"firma": "ESKI FIRMA", "donem": "01/01/2026-31/07/2026", "kaynak": "Luca (Mizan)", "kar": 500.0},
            {"firma": "BIRLIK TIC", "donem": "01/01/2026-31/08/2026", "kaynak": "Luca (Mizan)", "kar": 100.0},
            {"firma": "YILDIZ OTO", "donem": "01/01/2026-31/08/2026", "kaynak": "Defter Beyan", "kar": -30.0,
             "son_hata": "HATA: oturum"}]}), encoding="utf-8")
        self.kz.sonucu_yukle()
        t = self.kz.tablo
        self.assertEqual(len(t.satirlar), 3)                       # eski sorgunun firmasi da duruyor
        self.assertEqual(t.filtre_degiskenleri["Dönem"].get(), "01/01/2026-31/08/2026")  # son sorgu secili
        self.assertEqual([t.satirlar[i][0] for i in t.gorunen_indeksler()], ["BIRLIK TIC", "YILDIZ OTO"])
        self.assertIn("Toplam (2 firma): dönem 70,00 TL kâr", self.kz.ozet_etiketi.cget("text"))
        yildiz = next(s for s in t.satirlar if s[0] == "YILDIZ OTO")
        self.assertIn("Son sorguda hata: HATA: oturum", yildiz[5])
        t.filtre_ayarla("Dönem", "Tümü")                           # iki donem birlikte: toplanmaz
        self.assertIn("Birden fazla dönem", self.kz.ozet_etiketi.cget("text"))
        t.filtre_ayarla("Dönem", "01/01/2026-31/07/2026")
        self.assertIn("Toplam (1 firma): dönem 500,00 TL kâr", self.kz.ozet_etiketi.cget("text"))

    def test_fatura_calismasi_surerken_kar_zarar_baslamaz(self):
        self.app.calistir()
        self.assertIsNotNone(self.app.surec)
        self._bilgi_sustur()
        self.kz.calistir()
        self.assertIsNone(self.kz.surec)
        self.assertTrue(self.bilgi)

    def test_tema_varsayilan_acik_ve_degisir(self):
        import luca_arayuz
        self.assertEqual(luca_arayuz.TEMA, "acik")
        self.assertEqual(luca_arayuz.ZEMIN, luca_arayuz.TEMALAR["acik"]["ZEMIN"])
        eski_kz = self.app.kz
        self.app.v_bas.set("02/09/2026")  # ekrandaki degerler tema degisince kaybolmaz
        self.app.tema_degistir()
        self.assertEqual(luca_arayuz.TEMA, "koyu")
        self.assertEqual(json.loads(self.ayar.read_text(encoding="utf-8"))["tema"], "koyu")
        self.assertEqual(self.app.v_bas.get(), "02/09/2026")
        self.assertIsNot(self.app.kz, eski_kz)                       # arayuz yeniden kuruldu
        self.assertEqual(self.kok.cget("bg"), luca_arayuz.TEMALAR["koyu"]["ZEMIN"])
        self.app.sekme_sec("kz")
        self.kok.update()
        self.assertTrue(self.app.kz.govde.winfo_ismapped())
        self.app.tema_degistir()                                      # geri
        self.assertEqual(luca_arayuz.TEMA, "acik")
        self.assertEqual(self.kok.cget("bg"), luca_arayuz.TEMALAR["acik"]["ZEMIN"])

    def test_tema_calisirken_degismez(self):
        import luca_arayuz
        self.app.calistir()
        self.assertIsNotNone(self.app.surec)
        bilgi = []
        eski = luca_arayuz.messagebox.showinfo
        luca_arayuz.messagebox.showinfo = lambda *a, **k: bilgi.append(a)
        try:
            self.app.tema_degistir()
        finally:
            luca_arayuz.messagebox.showinfo = eski
        self.assertEqual(luca_arayuz.TEMA, "acik")
        self.assertTrue(bilgi)

    def test_baslik_metinleri(self):
        import luca_arayuz
        from lucabot import SURUM
        yazilar = []

        def tara(w):
            for c in w.winfo_children():
                try:
                    yazilar.append(c.cget("text"))
                except Exception:
                    pass
                tara(c)
        tara(self.kok)
        for beklenen in ("Dijital Stajyer", "SMMM OFİSİ - DİJİTAL ASİSTAN", "smmmyilmaz.com", luca_arayuz.telif(), f"Sürüm {SURUM}", "Fatura İndirme", "Kâr / Zarar", "Muavin",
                         "Luca · e-Fatura / e-Arşiv · Kâr / Zarar"):
            self.assertIn(beklenen, yazilar)
        self.assertEqual(self.kok.title(), "Dijital Stajyer")
        self.assertNotIn("Lisans sahibi", " ".join(yazilar))
        from datetime import date
        self.assertEqual(luca_arayuz.telif(), f"© {date.today().year} Adem Yılmaz — Serbest Muhasebeci Mali Müşavir"
                                              " · Tüm Hakları Saklıdır.")
        self.assertRegex(SURUM, r"^\d+\.\d+\.\d+$")

    def test_logo_png_yuklenir_ve_hakkinda(self):
        import luca_arayuz
        resim = luca_arayuz.logo_resmi(48)
        self.assertIsNotNone(resim)
        self.assertEqual((resim.width(), resim.height()), (48, 48))
        self.assertIsNotNone(luca_arayuz.logo_resmi(256))
        bilgi = []
        with mock.patch.object(luca_arayuz.messagebox, "askyesno",
                               side_effect=lambda *a, **k: bilgi.append(a) or False):
            self.app.hakkinda()
        self.assertIn("Sürüm", bilgi[0][1])
        self.assertIn("Tüm Hakları Saklıdır", bilgi[0][1])
        self.assertIn("Lisans:", bilgi[0][1])

    def test_lisans_gecersizse_calisma_baslamaz(self):
        import luca_arayuz
        sorular = []
        with mock.patch.dict(os.environ, {"LUCA_TEST_LISANS_ATLA": "0"}), \
                mock.patch.object(luca_arayuz.lisans, "durum", return_value={
                    "gecerli": False, "mesaj": "Lisans süresi 31.12.2026 tarihinde doldu.", "uyari": "",
                    "sahip": "", "bitis": None}), \
                mock.patch.object(luca_arayuz.messagebox, "askyesno",
                                  side_effect=lambda *a, **k: sorular.append(a[1]) or False), \
                mock.patch.object(luca_arayuz.subprocess, "Popen") as popen:
            self.assertFalse(self.app._giris_tamam_mi())
            self.app.calistir()
        self.assertTrue(sorular and "doldu" in sorular[0] and "lisans.json" in sorular[0])
        popen.assert_not_called()
        self.assertIsNone(self.app.surec)

    def test_acilista_lisans_bitmek_uzereyse_uyarir_gecerliyse_sessiz(self):
        import luca_arayuz
        bilgi = []
        d = {"gecerli": True, "mesaj": "", "uyari": "Lisansınızın bitmesine 12 gün kaldı", "sahip": "X",
             "bitis": None}
        with mock.patch.dict(os.environ, {"LUCA_TEST_LISANS_ATLA": "0"}), \
                mock.patch.object(luca_arayuz.lisans, "durum", return_value=d), \
                mock.patch.object(luca_arayuz.messagebox, "showinfo",
                                  side_effect=lambda *a, **k: bilgi.append(a[1])):
            self.app._acilis_kontrolleri()
            self.assertEqual(len(bilgi), 1)
            self.assertIn("12 gün", bilgi[0])
            d["uyari"] = ""
            self.app._acilis_kontrolleri()
        self.assertEqual(len(bilgi), 1)

    def test_firma_listesi_yenile_secenegi(self):
        self.assertNotIn("--listeyi-yenile", self.kz.komut())  # varsayilan: kayitli liste
        self.assertIn("Kayıtlı liste yok", self.kz.liste_bilgisi.cget("text"))
        cikti = self.kz.cikti_klasoru()
        cikti.mkdir(parents=True, exist_ok=True)
        (cikti / "musteri-listeleri.json").write_text(json.dumps({"yil": 2026, "alinma": "2026-10-05T10:00:00",
            "siniflar": {"1.Sınıf": [{"ad": "A"}, {"ad": "B"}], "İşletme Defteri": [{"ad": "B"}]}}), encoding="utf-8")
        self.kz.liste_bilgisi_yaz()
        self.assertIn("05/10/2026 tarihinde alındı, 2 firma", self.kz.liste_bilgisi.cget("text"))
        self.kz.v_yenile.set(True)
        self.assertIn("--listeyi-yenile", self.kz.komut())
        self.kz.liste_bilgisi_yaz()
        self.assertIn("yeniden okunur", self.kz.liste_bilgisi.cget("text"))

    def test_varsayilan_donem(self):
        import kar_zarar_sekmesi
        from datetime import date
        self.assertEqual(kar_zarar_sekmesi.varsayilan_donem(date(2026, 10, 5)), ("01/01/2026", "31/08/2026"))
        self.assertEqual(kar_zarar_sekmesi.varsayilan_donem(date(2027, 1, 10)), ("01/01/2026", "30/11/2026"))


@unittest.skipUnless(TK_VAR, "tkinter ya da ekran yok")
class TablolarVeSekmelerTestleri(ArayuzZemini):
    """Fatura Indirme alt sekmeleri (Surec / Firma Durumu / Hatali), siralama-filtre ve yer tutucu sekme."""

    def setUp(self):
        super().setUp()
        donem = "01/09/2026-30/09/2026"
        (self.d / "indir" / "rapor.json").write_text(json.dumps({
            "BIRLIK TIC": {"firma": "BIRLIK TIC", "donem": donem,
                           "durumlar": {"e-arsiv-alis": "tamam", "e-arsiv-satis": "tamam"},
                           "sayilar": {"e-arsiv-alis": 12, "e-arsiv-satis": 3},
                           "matrah": {"e-arsiv-satis": 15000, "e-arsiv-alis": 2500},
                           "kdv": {"e-arsiv-satis": 1000, "e-arsiv-alis": 300}},
            "YILDIZ OTO": {"firma": "YILDIZ OTO", "donem": donem,
                           "durumlar": {"e-arsiv-alis": "hata: zaman asimi", "e-fatura-alis": "tamam"},
                           "sayilar": {"e-arsiv-alis": 0, "e-fatura-alis": 40}, "inmeyen": {"e-fatura-alis": 2},
                           "notlar": {"e-arsiv-alis": "zaman asimi"}},
            "ZEYTIN LTD": {"firma": "ZEYTIN LTD", "donem": donem,
                           "durumlar": {"e-fatura-satis": "excel inmedi"}, "sayilar": {"e-fatura-satis": 7}},
            "ESKI AS": {"firma": "ESKI AS", "donem": "01/08/2026-31/08/2026", "durumlar": {"e-arsiv-alis": "tamam"},
                        "sayilar": {"e-arsiv-alis": 5}},
        }), encoding="utf-8")
        self.app.gostergeleri_yenile()

    def test_firma_durumu_tablosu_rapordaki_verilerle_dolu(self):
        t = self.app.durum_tablosu
        self.assertEqual(t.sutunlar[:4], ["Firma", "Dönem", "Durum", "Aksiyon"])
        # varsayilan Donem filtresi ana penceredeki ay (Eylul): Agustos'a ait ESKI AS gorunmez
        gorunen = [t.satirlar[i][0] for i in t.gorunen_indeksler()]
        self.assertEqual(sorted(gorunen), ["BIRLIK TIC", "YILDIZ OTO", "ZEYTIN LTD"])
        t.filtre_ayarla("Dönem", "Tümü")
        self.assertEqual(len(t.gorunen_indeksler()), 4)
        self.assertIn("4 / 4", t.sayac.cget("text"))
        etiket = {t.satirlar[i][0]: t.satir_etiketleri[i] for i in range(4)}
        self.assertEqual(etiket["BIRLIK TIC"], "tamam")
        self.assertEqual(etiket["YILDIZ OTO"], "hata")

    def test_sol_panelde_calistir_her_boyutta_gorunur_sigmazsa_kaydirilir(self):
        """Pencere kisa / yazi tipi buyukken de Çalıştır-Durdur gorunur; ayarlar sigmazsa kaydirma cubugu cikar."""
        for yukseklik in (900, 720, 560):
            self.kok.geometry(f"1020x{yukseklik}")
            self.kok.update()
            sinir = self.kok.winfo_rooty() + self.kok.winfo_height()
            for w in (self.app.calistir_dugmesi, self.app.durdur_dugmesi):
                self.assertTrue(w.winfo_ismapped(), yukseklik)
                self.assertLessEqual(w.winfo_rooty() + w.winfo_height(), sinir, (yukseklik, w))
        # 560 px'te ayarlar sigmaz: kaydirma cubugu var ve en alttaki indirme kutusuna kaydirarak ulasilir
        self.assertTrue(self.app.sol_kaydirma.winfo_ismapped())
        self.app.sol_tuval.yview_moveto(1.0)
        self.kok.update()
        tuval = self.app.sol_tuval
        kutu = self.app.indirme_kutulari
        self.assertLessEqual(kutu.winfo_rooty() + kutu.winfo_height(), tuval.winfo_rooty() + tuval.winfo_height() + 2)
        self.kok.geometry("1020x1400")  # bol yer: kaydirma cubugu kaybolur
        self.kok.update()
        self.assertFalse(self.app.sol_kaydirma.winfo_ismapped())

    def test_indirme_secenekleri_komuta_ve_ayara_yansir(self):
        from tkinter import messagebox
        self.assertFalse({"--belge-indirme-yok", "--excel-indirme-yok"} & set(self.app.komut()))  # varsayilan: ikisi de
        self.app.v_excel_indir.set(False)  # ikinci sorgu: yalniz XML
        k = self.app.komut()
        self.assertIn("--excel-indirme-yok", k)
        self.assertNotIn("--belge-indirme-yok", k)
        self.app.v_excel_indir.set(True)
        self.app.v_belge_indir.set(False)  # yalniz Excel
        k = self.app.komut()
        self.assertIn("--belge-indirme-yok", k)
        self.assertNotIn("--excel-indirme-yok", k)
        self.app.v_excel_indir.set(False)  # ikisi de kapali: calisma anlamsiz
        with self.assertRaises(ValueError):
            self.app.komut()
        self.app.v_excel_indir.set(True)
        self.app.v_belge_indir.set(False)
        with mock.patch.object(messagebox, "showwarning"), mock.patch.object(self.app, "_baslat") as baslat, \
                mock.patch.object(self.app, "_giris_tamam_mi", return_value=True):
            self.app.calistir()
        baslat.assert_called_once()
        ayar = json.loads(self.ayar.read_text(encoding="utf-8"))
        self.assertEqual((ayar["arayuz_belge_indir"], ayar["arayuz_excel_indir"]), (False, True))  # sonraki acilista hatirlanir

    def test_firma_durumunda_kdv_sonucu_sutunlari(self):
        t = self.app.durum_tablosu
        i = t.sutunlar.index("Satış KDV")
        self.assertEqual(t.sutunlar[i + 1:i + 7], [
            "Önceki Dönem Devreden KDV", "Ödenecek KDV (KDV2 hariç)", "Sonraki Döneme Devreden KDV (KDV2 hariç)",
            "KDV2 (Tevkif Edilen KDV)", "Ödenecek KDV (KDV2 dahil)", "Sonraki Döneme Devreden KDV (KDV2 dahil)"])
        satir = {s[0]: s for s in t.satirlar}["BIRLIK TIC"]
        # satis KDV 1.000 - alis KDV 300 - firmalar.xlsx'teki devreden 200 = 500 odenecek (tevkifat yok: KDV2 bos, iki sonuc ayni)
        self.assertEqual(satir[i + 1:i + 7], ("200,00", "500,00", "", "", "500,00", ""))
        # devreden KDV'si listede olmayan firma: tutar yildizli (0 sayildi), okunamayan firmada bos
        zeytin = {s[0]: s for s in t.satirlar}["ZEYTIN LTD"]
        self.assertEqual(zeytin[i + 1], "")
        self.assertNotIn("*", "".join(str(x) for x in satir))
        # devreden daha buyukse sonraki doneme devreden gorunur
        self.app._devreden_kdv = {"BIRLIK TICARET": 1500}
        k = self.mod.rapor._tamamla(dict(json.loads(self.app.rapor_yolu().read_text(encoding="utf-8"))["BIRLIK TIC"]))
        s2 = self.mod.durum_satiri(k, {"BIRLIK TICARET": 1500})
        self.assertEqual(s2[i + 1:i + 4], ["1.500,00", "", "800,00"])
        s3 = self.mod.durum_satiri(k, {})
        self.assertEqual(s3[i + 1:i + 4], ["", "700,00 *", ""])
        # tevkifatli fatura: alis KDV 300 = 200 hemen indirilen + 100 KDV2 (ayri sutun); KDV2 haric 1.000-200 = 800,
        # KDV2 dahil 1.000-300 = 700
        tevk = dict(k, tevkifat_kdv={"e-arsiv-alis": 100}, tevkifat_kdv_tahmini={"e-arsiv-alis": True})
        s4 = self.mod.durum_satiri(tevk, {})
        self.assertEqual(s4[i + 1:i + 7], ["", "800,00 *", "", "100,00 (tahmini)", "700,00 *", ""])

    def test_firma_sutunu_sabit_secim_ve_kaydirma_birlikte(self):
        t = self.app.durum_tablosu
        self.assertIsNotNone(t.sabit_agac)
        self.assertEqual(list(t.sabit_agac["columns"]), ["Firma"])
        self.assertNotIn("Firma", list(t.agac["columns"]))
        t.filtre_ayarla("Dönem", "Tümü")
        self.assertEqual(t.sabit_agac.get_children(), t.agac.get_children())
        self.kok.update()
        ilk = t.sabit_agac.get_children()[1]
        t.sabit_agac.selection_set(ilk)  # soldaki (sabit) tabloda secim
        self.kok.update()
        self.assertEqual(t.agac.selection(), (ilk,))
        self.assertEqual(t.secili_indeksler(), [int(ilk)])
        t.agac.selection_set(t.agac.get_children()[2])  # sagdakinde secim soldakine de yansir
        self.kok.update()
        self.assertEqual(t.sabit_agac.selection(), t.agac.selection())
        self.assertEqual(t.sabit_agac.item(ilk)["values"][0], t.satirlar[int(ilk)][0])
        t.sirala(0)  # sabit sutunun basligiyla siralama
        self.assertTrue(t.sabit_agac.heading("Firma")["text"].endswith("▲"))

    def test_arama_filtre_ve_siralama(self):
        t = self.app.durum_tablosu
        t.filtre_ayarla("Dönem", "Tümü")
        t.arama_degiskeni.set("yildiz")  # Turkce harf/buyuk-kucuk fark etmez
        self.assertEqual([t.satirlar[i][0] for i in t.gorunen_indeksler()], ["YILDIZ OTO"])
        t.arama_degiskeni.set("")
        t.filtre_ayarla("Durum", "tamam")
        self.assertTrue(all(t.satirlar[i][2] == "tamam" for i in t.gorunen_indeksler()))
        t.temizle()
        t.filtre_ayarla("Dönem", "Tümü")
        t.sirala(0)  # Firma artan
        self.assertEqual([t.satirlar[i][0] for i in t.gorunen_indeksler()],
                         ["BIRLIK TIC", "ESKI AS", "YILDIZ OTO", "ZEYTIN LTD"])
        t.sirala(0)  # azalan
        self.assertEqual([t.satirlar[i][0] for i in t.gorunen_indeksler()][0], "ZEYTIN LTD")
        t.sirala(0)  # siralama kalkar
        self.assertIsNone(t.siralama)

    def test_siralama_anahtari_sayi_tutar_tarih(self):
        from tablo_gorunumu import siralama_anahtari as a
        self.assertLess(a("9"), a("12"))                       # sayisal, metin degil
        self.assertLess(a("1.234,50 TL"), a("10.000,00 TL"))   # Turk bicimli tutar
        self.assertLess(a("-3.000,00 TL zarar"), a("100,00 TL kâr"))
        self.assertLess(a("30/08/2026"), a("01/09/2026"))
        self.assertLess(a("12"), a("abc"))                     # sayilar metinden once
        self.assertLess(a("zeytin"), a(""))                    # bos degerler sonda

    def test_hatali_sekmesi_ve_tekrar_sorgu(self):
        t = self.app.hata_tablosu
        firmalar = sorted(t.satirlar[i][0] for i in range(len(t.satirlar)))
        self.assertEqual(firmalar, ["YILDIZ OTO", "YILDIZ OTO", "ZEYTIN LTD"])  # hata + inmeyen + excel inmedi
        self.assertIn("3 ekranda sorun var", self.app.hata_bilgisi.cget("text"))
        istekler = []
        self.app.tekrar_sorgula = lambda liste, pencere=None: istekler.append(liste)
        # hicbiri secili degil: uyari, sorgu yok
        import luca_arayuz
        bilgi = []
        eski = luca_arayuz.messagebox.showinfo
        luca_arayuz.messagebox.showinfo = lambda *a, **k: bilgi.append(a)
        try:
            self.app._hatalilari_sorgula(False)
        finally:
            luca_arayuz.messagebox.showinfo = eski
        self.assertTrue(bilgi)
        self.assertEqual(istekler, [])
        t.filtre_ayarla("Durum", "Excel inmedi")                 # gorunenlerin hepsi
        self.app._hatalilari_sorgula(True)
        self.assertEqual([(x["firma"], x["ekran"]) for x in istekler[0]], [("ZEYTIN LTD", "e-fatura-satis")])
        t.temizle()
        t.agac.selection_set([str(i) for i in t.gorunen_indeksler()[:2]])   # secilenler
        self.app._hatalilari_sorgula(False)
        self.assertEqual(len(istekler[1]), 2)

    def test_alt_sekmeler_ve_muavin_sekmesi_acilir(self):
        for ad in ("durum", "hata", "surec"):
            self.app.alt_sekme_sec(ad)
            self.kok.update()
            self.assertTrue(self.app.alt_cerceveler[ad].winfo_ismapped())
            self.assertEqual([c for k, c in self.app.alt_cerceveler.items() if c.winfo_ismapped()],
                             [self.app.alt_cerceveler[ad]])
        self.app.sekme_sec("muavin")
        self.kok.update()
        self.assertTrue(self.app.mv.govde.winfo_ismapped())
        self.assertFalse(self.app.fatura_govde.winfo_ismapped())


@unittest.skipUnless(TK_VAR, "tkinter ya da ekran yok")
class KurulumSihirbaziTestleri(ArayuzZemini):
    def _doldur(self, w, **alanlar):
        for k, v in alanlar.items():
            w.v[k].set(v)

    def test_giris_bilgisi_yoksa_sihirbaz_kendiliginden_acilir(self):
        ayar = json.loads(self.ayar.read_text(encoding="utf-8"))
        ayar.pop("parola")
        self.ayar.write_text(json.dumps(ayar), encoding="utf-8")
        import luca_arayuz
        kok2 = tk.Tk()
        try:
            app2 = luca_arayuz.Arayuz(kok2)
            self.assertTrue(self._bekle_kok(kok2, lambda: getattr(app2, "sihirbaz", None) is not None))
            self.assertTrue(app2.sihirbaz.w.winfo_exists())
            kok2.after_cancel(app2.dongu_id)
            kok2.after_cancel(app2.acilis_id)
        finally:
            kok2.destroy()

    def _bekle_kok(self, kok, kosul, saniye=5):
        son = time.time() + saniye
        while time.time() < son:
            kok.update()
            if kosul():
                return True
            time.sleep(0.05)
        return False

    def test_giris_bilgisi_varsa_sihirbaz_acilmaz(self):
        self.kok.update()
        time.sleep(0.6)
        self.kok.update()
        self.assertIsNone(getattr(self.app, "sihirbaz", None))

    def test_adimlar_dogrulanir_ve_ayarlar_kaydedilir(self):
        import luca_arayuz
        self.app.ayarlar.update(uye_no="", kullanici_adi="", parola="")
        self.app.sihirbazi_ac()
        w = self.app.sihirbaz
        self.kok.update()
        self.assertEqual(w.adim, 0)
        self.assertTrue(w.ortam)                                  # ortam durum satirlari gosterildi
        w.ileri()                                                  # hos -> luca (zorunlu paketler kurulu: sorun yok)
        self.assertEqual(w.adim, 1)
        w.ileri()                                                  # bos alan: ilerlemez
        self.assertEqual(w.adim, 1)
        self.assertIn("Üye No boş olamaz", w.hata_etiketi.cget("text"))
        self._doldur(w, uye_no="77", kullanici_adi="ayse", parola="gizli", dogrulama_anahtari="")
        w.ileri()
        self.assertEqual(w.adim, 2)                                # defter beyan (istege bagli)
        self._doldur(w, defterbeyan_kullanici="dbk", defterbeyan_sifre="dbs")
        w.ileri()
        self.assertEqual(w.adim, 3)
        self._doldur(w, mail_alici="yanlis", mail_gonder=True)
        w.ileri()
        self.assertEqual(w.adim, 3)
        self.assertIn("E-posta adresi geçersiz", w.hata_etiketi.cget("text"))
        self._doldur(w, mail_alici="a@b.com", otomatik_tekrar=False, liste_cek=False)
        w.ileri()
        self.assertEqual(w.adim, 4)
        w.geri()
        self.assertEqual(w.adim, 3)
        w.ileri()
        w.ileri()                                                  # Bitir
        kayitli = json.loads(self.ayar.read_text(encoding="utf-8"))
        self.assertEqual((kayitli["uye_no"], kayitli["kullanici_adi"], kayitli["parola"]), ("77", "ayse", "gizli"))
        self.assertEqual((kayitli["defterbeyan_kullanici"], kayitli["mail_alici"]), ("dbk", "a@b.com"))
        self.assertEqual((kayitli["otomatik_tekrar"], kayitli["kurulum_tamam"], kayitli["baska_ayar"]),
                         (False, True, 42))                        # eski ayarlar korunur
        self.assertEqual(self.app.kz.v_db_kod.get(), "dbk")
        self.assertIn("ayse", self.app.giris_ozeti.cget("text"))
        self.kok.update()
        self.assertFalse(w.w.winfo_exists())
        self.assertEqual(luca_arayuz.TEMA, "acik")

    def test_bitirince_firma_listesi_cekilir_ve_tema_degisir(self):
        import luca_arayuz
        cagrilar = []
        self.app.firma_listesi_cek = lambda: cagrilar.append(1)
        self.app.sihirbazi_ac()
        w = self.app.sihirbaz
        self._doldur(w, uye_no="1", kullanici_adi="x", parola="y", tema="koyu", liste_cek=True)
        w.adim = 4
        w.ileri()                                                  # Bitir
        self.assertEqual(luca_arayuz.TEMA, "koyu")                 # arayuz yeniden kuruldu
        self.assertTrue(self._bekle(lambda: cagrilar == [1], 3))   # firma listesi sihirbazdan sonra cekilir
        luca_arayuz.tema_uygula("acik")

    def test_sihirbazdan_eksik_bilesenler_kurulur(self):
        """'Eksik bilesenleri kur': komutlar arka planda calisir, cikti gorunur, bitince ortam yeniden kontrol edilir."""
        from lucabot import kurulum
        sahte = [("Deneme adımı", [sys.executable, "-c", "print('merhaba kurulum')"]),
                 ("Başarısız adım", [sys.executable, "-c", "import sys; print('bozuk'); sys.exit(3)"])]
        eski = kurulum.kurulum_komutlari
        kurulum.kurulum_komutlari = lambda *a, **k: sahte
        self.addCleanup(setattr, kurulum, "kurulum_komutlari", eski)
        self.app.sihirbazi_ac()
        w = self.app.sihirbaz
        self.kok.update()
        self.assertEqual(str(w.kur_dugmesi.cget("state")), "normal")
        w.eksikleri_kur()
        self.assertTrue(w.kuruluyor())
        self.assertEqual(str(w.ileri_dugmesi.cget("state")), "disabled")      # kurulum sirasinda ilerlenmez
        self.assertTrue(self._bekle(lambda: not w.kuruluyor() and str(w.ileri_dugmesi.cget("state")) == "normal", 20))
        log = w.kur_logu.get("1.0", "end")
        self.assertIn(">>> Deneme adımı", log)
        self.assertIn("merhaba kurulum", log)
        self.assertIn("[HATA] komut 3 koduyla bitti", log)
        self.assertIn("Kurulum tamamlanamadı", w.kur_bilgisi.cget("text"))     # bir adim basarisiz: kullaniciya soylenir

    def test_ayni_anda_tek_sihirbaz(self):
        self.app.sihirbazi_ac()
        ilk = self.app.sihirbaz
        self.app.sihirbazi_ac()
        self.assertIs(self.app.sihirbaz, ilk)


@unittest.skipUnless(TK_VAR, "tkinter ya da ekran yok")
class DefterBeyanSekmesiTestleri(ArayuzZemini):
    """Defter Beyan sekmesi: kar-zarar/defter_beyan.py yerine sahte program calisir."""

    def setUp(self):
        import kar_zarar_sekmesi
        self.kz_klasor = Path(tempfile.mkdtemp(prefix="db-test-"))
        (self.kz_klasor / "kar_zarar.py").write_text("print('x')", encoding="utf-8")
        (self.kz_klasor / "defter_beyan.py").write_text(SAHTE_DEFTER_BEYAN, encoding="utf-8")
        self._eski = kar_zarar_sekmesi.ADAYLAR
        kar_zarar_sekmesi.ADAYLAR = (self.kz_klasor,)
        super().setUp()
        self.db = self.app.db

    def tearDown(self):
        import kar_zarar_sekmesi
        if self.db.surec:
            self.db.surec.kill()
            self.db.surec.wait()
            self.db.surec.stdout.close()
        kar_zarar_sekmesi.ADAYLAR = self._eski
        super().tearDown()

    def _soru(self, cevap):
        import defter_beyan_sekmesi
        self.sorular = []
        eski = defter_beyan_sekmesi.messagebox.askyesno
        defter_beyan_sekmesi.messagebox.askyesno = lambda *a, **k: self.sorular.append(a) or cevap
        self.addCleanup(setattr, defter_beyan_sekmesi.messagebox, "askyesno", eski)

    def test_sekme_ve_varsayilan_donem(self):
        self.app.sekme_sec("db")
        self.kok.update()
        self.assertTrue(self.db.govde.winfo_ismapped())
        self.assertFalse(self.app.fatura_govde.winfo_ismapped())
        self.assertRegex(self.db.v_bas.get(), r"^01/01/\d{4}$")
        self.assertIn("kontrol", self.db._islem())     # varsayilan islem yalniz kontrol

    def test_kontrol_onaysiz_baslar_ve_tablo_dolar(self):
        self._soru(True)
        self.db.v_bas.set("01/01/2026")
        self.db.v_bit.set("30/09/2026")
        self.db.calistir()
        self.assertIsNotNone(self.db.surec)
        self.assertEqual(self.sorular, [])             # kontrol icin onay istenmez
        self.assertTrue(self._bekle(lambda: self.db.surec is None))
        log = self.db.log_metni()
        self.assertIn("--islem kontrol", log)
        self.assertIn("--tarih 01/01/2026-30/09/2026", log)
        satirlar = {self.db.agac.item(i)["values"][0]: self.db.agac.item(i)["values"]
                    for i in self.db.agac.get_children()}
        self.assertEqual(satirlar["ALFA"][6], "Gönderilmeyen yok")
        self.assertEqual(satirlar["BETA"][6], "Yalnız sabit kıymet (es geçilir)")
        self.assertEqual(str(satirlar["BETA"][5]), "1")
        self.assertEqual(satirlar["GAMA"][6], "GÖNDERİLMEYEN VAR")
        self.assertIn("Tutarı 0.00", satirlar["GAMA"][7])
        self.assertEqual(satirlar["DELTA"][6], "Hata")
        self.assertIn("Gönderilmeyen yok: 1", self.db.ozet_etiketi.cget("text"))

    def test_gonder_onay_ister_ve_hayir_baslatmaz(self):
        self._soru(False)
        self.db.v_islem.set("Gönder (Cari Sorgula → Kaydet → Gönder)")
        self.db.calistir()
        self.assertIsNone(self.db.surec)
        self.assertEqual(len(self.sorular), 1)
        self.assertIn("GÖNDERİLECEK", self.sorular[0][1])

    def test_gonder_onaylaninca_komut(self):
        self._soru(True)
        self.db.v_islem.set("Gönder (Cari Sorgula → Kaydet → Gönder)")
        self.db.v_firma.set("ALFA")
        self.db.calistir()
        self.assertIsNotNone(self.db.surec)
        self.assertTrue(self._bekle(lambda: self.db.surec is None))
        self.assertIn("--islem gonder", self.db.log_metni())
        self.assertIn("--firma ALFA", self.db.log_metni())

    def test_kar_zarar_calisirken_baslamaz(self):
        self.app.surec = mock.MagicMock()
        import defter_beyan_sekmesi
        bilgi = []
        eski = defter_beyan_sekmesi.messagebox.showinfo
        defter_beyan_sekmesi.messagebox.showinfo = lambda *a, **k: bilgi.append(a)
        self.addCleanup(setattr, defter_beyan_sekmesi.messagebox, "showinfo", eski)
        self.addCleanup(setattr, self.app, "surec", None)
        self.assertTrue(self.db._baska_calisiyor())
        self.assertTrue(bilgi)

    def _mail_yakala(self):
        """eposta.gonder_ozel'i taklit eder: konu, govde ve ekin sayfa adlarini toplar."""
        from lucabot import eposta
        from openpyxl import load_workbook
        self.postalar = []

        def sahte(ayarlar, konu, govde, ek_yolu=None, log_yaz=None):
            sayfalar = load_workbook(ek_yolu).sheetnames if ek_yolu and Path(ek_yolu).exists() else None
            self.postalar.append({"konu": konu, "govde": govde, "ek": ek_yolu, "sayfalar": sayfalar})
            if log_yaz:
                log_yaz("Ozet e-postasi gonderildi: deneme@x")
            return True
        eski = eposta.gonder_ozel
        eposta.gonder_ozel = sahte
        self.addCleanup(setattr, eposta, "gonder_ozel", eski)

    def test_kontrolde_ve_gonderide_mail_gider(self):
        self._mail_yakala()
        self._soru(True)
        for islem in ("Yalnız kontrol (hiçbir şey gönderilmez)", "Gönder (Cari Sorgula → Kaydet → Gönder)"):
            self.postalar.clear()
            self.db.v_islem.set(islem)
            self.db.calistir()
            self.assertTrue(self._bekle(lambda: self.db.surec is None))
            self.assertTrue(self._bekle(lambda: len(self.postalar) == 1), islem)
            p = self.postalar[0]
            self.assertIn("2 firmada sorun", p["konu"])           # GAMA (gonderilmeyen var) + DELTA (hata)
            self.assertIn("GÖNDERİLMEYEN VAR (1 firma)", p["govde"])
            self.assertIn("GAMA: kalan Gelir 1", p["govde"])
            self.assertIn("1× Tutarı 0.00 olan satır girilemez.", p["govde"])
            self.assertIn("YALNIZ SABİT KIYMET KALDI (1 firma", p["govde"])
            self.assertIn("HATA (1 firma)", p["govde"])
            self.assertIn("GÖNDERİLMEYEN YOK (1 firma): ALFA", p["govde"])
            self.assertEqual(p["sayfalar"], ["Özet", "Gönderilmeyenler"])
            self.assertTrue(self._bekle(lambda: "Ozet e-postasi gonderildi" in self.db.log_metni()))

    def test_durdurulunca_mail_gitmez(self):
        self._mail_yakala()
        self._soru(True)
        self.db.calistir()
        self.db.durdurma_istendi = True
        self.assertTrue(self._bekle(lambda: self.db.surec is None))
        self.kok.update()
        import time as _t
        _t.sleep(0.5)
        self.assertEqual(self.postalar, [])

    def test_mail_metni_hepsi_tamamsa_sorunsuz(self):
        from defter_beyan_sekmesi import mail_metni
        f = [{"firma": "A", "durum": "tamam", "gelir": {"gonderilmemis": 0}, "gider": {"gonderilmemis": 0}},
             {"firma": "B", "durum": "tamam", "gelir": {"gonderilmemis": 2, "gonderim": {"gonderilen": 2, "kalan": 0}}, "gider": {}}]
        konu, govde = mail_metni(f, "01/01/2026-30/09/2026", "gonder", zaman="03/11/2026 10:00")
        self.assertEqual(konu, "[Sorunsuz] Defter Beyan gönderme - 01/01/2026 – 30/09/2026")
        self.assertIn("Gönderilen kayıt: 2".replace("Gönderilen kayıt", "Defter Beyan'a gönderilen kayıt"), govde)
        self.assertIn("GÖNDERİLMEYEN YOK (2 firma): A, B", govde)

    def test_ayrinti_ve_excel(self):
        self._soru(True)
        self.db.calistir()
        self.assertTrue(self._bekle(lambda: self.db.surec is None))
        from openpyxl import load_workbook
        yol = self.d / "db.xlsx"
        self.db._excel_yaz_db(str(yol))
        wb = load_workbook(yol)
        ozet = [[h.value for h in r] for r in wb["Özet"].iter_rows(min_row=4)]
        self.assertEqual([r[0] for r in ozet], ["ALFA", "BETA", "GAMA", "DELTA"])
        gonderilmeyen = [[h.value for h in r] for r in wb["Gönderilmeyenler"].iter_rows(min_row=2)]
        self.assertEqual([(r[0], r[2], r[8]) for r in gonderilmeyen], [("BETA", "G3", "EVET"), ("GAMA", "L1", None)])
        # ayrinti penceresi: secili firma (BETA) icin sabit kiymet vurgulanir
        beta = [i for i in self.db.agac.get_children() if self.db.agac.item(i)["values"][0] == "BETA"][0]
        self.db.agac.selection_set(beta)
        pencereler = []
        eski = tk.Toplevel
        self.addCleanup(setattr, tk, "Toplevel", eski)
        tk.Toplevel = lambda *a, **k: pencereler.append(eski(*a, **k)) or pencereler[-1]
        self.db.ayrinti()
        metin = [w for w in pencereler[0].winfo_children() if isinstance(w, tk.Text)][0].get("1.0", "end")
        self.assertIn("SABİT KIYMET", metin)
        self.assertIn("Bilgisayar", metin)
        pencereler[0].destroy()


@unittest.skipUnless(TK_VAR, "tkinter ya da ekran yok")
class MuavinSekmesiTestleri(ArayuzZemini):
    """Muavin sekmesi: kar-zarar/muavin.py yerine sahte program calisir."""

    def setUp(self):
        import kar_zarar_sekmesi
        self.kz_klasor = Path(tempfile.mkdtemp(prefix="mv-test-"))
        (self.kz_klasor / "kar_zarar.py").write_text("print('x')", encoding="utf-8")
        (self.kz_klasor / "muavin.py").write_text(SAHTE_MUAVIN, encoding="utf-8")
        self._eski = kar_zarar_sekmesi.ADAYLAR
        kar_zarar_sekmesi.ADAYLAR = (self.kz_klasor,)
        super().setUp()
        self.mv = self.app.mv

    def tearDown(self):
        import kar_zarar_sekmesi
        if self.mv.surec:
            self.mv.surec.kill()
            self.mv.surec.wait()
            self.mv.surec.stdout.close()
        kar_zarar_sekmesi.ADAYLAR = self._eski
        super().tearDown()

    def _bilgi_yakala(self):
        import muavin_sekmesi
        self.bilgiler = []
        eski = muavin_sekmesi.messagebox.showinfo
        muavin_sekmesi.messagebox.showinfo = lambda *a, **k: self.bilgiler.append(a)
        self.addCleanup(setattr, muavin_sekmesi.messagebox, "showinfo", eski)

    def _calistir(self):
        self.mv.v_bas.set("01/10/2026")
        self.mv.v_bit.set("31/10/2026")
        self.mv.calistir()
        self.assertIsNotNone(self.mv.surec)
        self.assertTrue(self._bekle(lambda: self.mv.surec is None))

    def test_sekme_ve_varsayilan_donem(self):
        self.app.sekme_sec("muavin")
        self.kok.update()
        self.assertTrue(self.mv.govde.winfo_ismapped())
        self.assertFalse(self.app.fatura_govde.winfo_ismapped())
        self.assertRegex(self.mv.v_bas.get(), r"^01/\d{2}/\d{4}$")          # gecen ayin ilk gunu

    def test_komut_tarih_fatura_klasoru_ve_firma(self):
        self.mv.v_bas.set("01/10/2026")
        self.mv.v_bit.set("31/10/2026")
        self.mv.v_firma.set("ALFA")
        komut = self.mv.komut()
        self.assertEqual(Path(komut[komut.index("-u") + 1]).name, "muavin.py")
        self.assertEqual(komut[komut.index("--tarih") + 1], "01/10/2026-31/10/2026")
        self.assertEqual(Path(komut[komut.index("--fatura-klasoru") + 1]), self.mod.indirme_koku(self.app.ayarlar))
        self.assertEqual(komut[komut.index("--firma") + 1], "ALFA")
        self.assertEqual(self.mv.komut(["A", "B"]).count("--firma-tam"), 2)
        self.mv.v_bit.set("01/09/2026")
        with self.assertRaises(ValueError):
            self.mv.komut()

    def test_calisir_tablo_ve_eksik_faturalar_no_ve_tutarla_gorunur(self):
        self._calistir()
        log = self.mv.log_metni()
        self.assertIn("--tarih 01/10/2026-31/10/2026", log)
        satirlar = {self.mv.agac.item(i)["values"][0]: [str(x) for x in self.mv.agac.item(i)["values"]]
                    for i in self.mv.agac.get_children()}
        self.assertEqual(satirlar["ALFA"][8], "Fatura no ve toplam uyuşuyor")
        self.assertEqual(satirlar["ALFA"][2], "İşletme defteri")
        self.assertEqual(satirlar["BETA"][8], "SORUNLU FATURA VAR")
        self.assertEqual(satirlar["BETA"][4], "3")                       # alis sorun: 2 eksik + 1 tutar uyusmuyor
        self.assertIn("3.034,50 TL", satirlar["BETA"][7])                # sorunlu tutar toplami (KDV dahil)
        self.assertIn("2 numara yok; 1 tutar uyuşmuyor", satirlar["BETA"][9])
        self.assertEqual(satirlar["GAMA"][8], "Hata")
        self.assertIn("menüsü açılamadı", satirlar["GAMA"][9])
        self.assertIn("1 firmada 3 sorunlu fatura var", self.mv.ozet_etiketi.cget("text"))
        self.assertIn("1 firmada hata", self.mv.ozet_etiketi.cget("text"))

    def test_ayrinti_secim_yoksa_tum_eksikleri_listeler(self):
        self._calistir()
        pencereler = []
        eski = tk.Toplevel
        self.addCleanup(setattr, tk, "Toplevel", eski)
        tk.Toplevel = lambda *a, **k: pencereler.append(eski(*a, **k)) or pencereler[-1]
        self.mv.ayrinti()
        metin = [w for w in pencereler[0].winfo_children() if isinstance(w, tk.Text)][0].get("1.0", "end")
        for parca in ("BETA", "AAA2026000000002", "06/10/2026", "1.234,50 TL", "205,75 TL", "AAA2026000000009", "600,00 TL",
                      "DIGER LTD", "AAA2026000000007", "UCUNCU A.S.", "(kayıtta: 900,00 TL; fiş 44)",
                      "Fatura no var ama genel toplam tutarı uyuşmuyor", "Toplam: 3 sorunlu fatura (3.034,50 TL)",
                      "Muavin Defter menüsü açılamadı"):
            self.assertIn(parca, metin)
        pencereler[0].destroy()

    def test_excel_eksik_sayfasinda_no_ve_tutar(self):
        self._calistir()
        from openpyxl import load_workbook
        yol = self.d / "mv.xlsx"
        self.mv._excel_yaz_mv(str(yol))
        wb = load_workbook(yol)
        self.assertEqual(wb.sheetnames, ["Özet", "Eksik (muavinde yok)", "Tutar uyuşmuyor"])
        eksik = [[h.value for h in r] for r in wb["Eksik (muavinde yok)"].iter_rows(min_row=2)]
        self.assertEqual([(r[0], r[1], r[2], r[3], r[5], r[6]) for r in eksik],        # tarih - fatura no - unvan - KDV - tutar
                         [("BETA", "Alış", "06/10/2026", "AAA2026000000002", 205.75, 1234.5),
                          ("BETA", "Alış", "08/10/2026", "AAA2026000000009", 100.0, 600.0)])
        fark = [[h.value for h in r] for r in wb["Tutar uyuşmuyor"].iter_rows(min_row=2)]
        self.assertEqual([(r[3], r[6], r[7], r[8]) for r in fark], [("AAA2026000000007", 1200.0, "900.00", "44")])
        ozet = [[h.value for h in r] for r in wb["Özet"].iter_rows(min_row=4)]
        self.assertEqual([r[0] for r in ozet], ["ALFA", "BETA", "GAMA"])

    def test_baska_calisma_varken_baslamaz(self):
        self._bilgi_yakala()
        self.app.surec = mock.MagicMock()
        self.addCleanup(setattr, self.app, "surec", None)
        self.assertTrue(self.mv._baska_calisiyor())
        self.assertTrue(self.bilgiler)

    def test_muavin_calisirken_fatura_kar_zarar_ve_defter_beyan_baslamaz(self):
        self._bilgi_yakala()
        import defter_beyan_sekmesi
        db_bilgi = []
        eski = defter_beyan_sekmesi.messagebox.showinfo
        defter_beyan_sekmesi.messagebox.showinfo = lambda *a, **k: db_bilgi.append(a)
        self.addCleanup(setattr, defter_beyan_sekmesi.messagebox, "showinfo", eski)
        self.mv.surec = mock.MagicMock()
        self.addCleanup(setattr, self.mv, "surec", None)
        self.assertTrue(self.app.db._baska_calisiyor())
        self.assertTrue(db_bilgi)
        self.assertTrue(self.mv.calisiyor())


@unittest.skipUnless(TK_VAR, "tkinter ya da ekran yok")
class EdefterSekmesiTestleri(ArayuzZemini):
    """e-Defter sekmesi: kar-zarar/edefter.py yerine sahte program calisir."""

    def setUp(self):
        import kar_zarar_sekmesi
        self.kz_klasor = Path(tempfile.mkdtemp(prefix="ed-test-"))
        (self.kz_klasor / "kar_zarar.py").write_text("print('x')", encoding="utf-8")
        (self.kz_klasor / "edefter.py").write_text(SAHTE_EDEFTER, encoding="utf-8")
        self._eski = kar_zarar_sekmesi.ADAYLAR
        kar_zarar_sekmesi.ADAYLAR = (self.kz_klasor,)
        super().setUp()
        self.ed = self.app.ed
        self.ed.v_duzelt.set(False)          # varsayilan ACIK (tarama sirasinda duzeltme); testler cogunlukla yalniz-okuma yolunu dener

    def tearDown(self):
        import kar_zarar_sekmesi
        if self.ed.surec:
            self.ed.surec.kill()
            self.ed.surec.wait()
            self.ed.surec.stdout.close()
        kar_zarar_sekmesi.ADAYLAR = self._eski
        super().tearDown()

    def _bilgi_yakala(self):
        import edefter_sekmesi
        self.bilgiler = []
        eski = edefter_sekmesi.messagebox.showinfo
        edefter_sekmesi.messagebox.showinfo = lambda *a, **k: self.bilgiler.append(a)
        self.addCleanup(setattr, edefter_sekmesi.messagebox, "showinfo", eski)

    def _calistir(self):
        self.ed.v_bas.set("01/10/2026")
        self.ed.v_bit.set("31/10/2026")
        self.ed.calistir()
        self.assertIsNotNone(self.ed.surec)
        self.assertTrue(self._bekle(lambda: self.ed.surec is None))

    def test_sekme_ve_varsayilan_donem(self):
        self.assertIn("edefter", self.app.sekme_dugmeleri)
        self.assertEqual(self.app.sekme_dugmeleri["edefter"].cget("text"), "e-Defter")
        self.app.sekme_sec("edefter")
        self.kok.update()
        self.assertTrue(self.ed.govde.winfo_ismapped())
        self.assertFalse(self.app.mv.govde.winfo_ismapped())
        self.assertRegex(self.ed.v_bas.get(), r"^01/\d{2}/\d{4}$")          # gecen ayin ilk gunu

    def test_calistir_dugmesi_sol_panel_uzun_olsa_da_gorunur(self):
        self.app.sekme_sec("edefter")
        self.kok.update()
        d = self.ed.calistir_dugmesi
        panel = d.master.master                                     # Calistir + Durdur cercevesi -> sol panel
        self.assertTrue(d.winfo_ismapped())
        self.assertLessEqual(d.winfo_y() + d.winfo_height() + d.master.winfo_y(), panel.winfo_height() + 2)   # panelin icinde, tasmamis
        self.assertLess(self.ed.durdur_dugmesi.winfo_rooty(), self.kok.winfo_rooty() + self.kok.winfo_height())

    def test_komut_tarih_hesap_ve_firma(self):
        self.ed.v_bas.set("01/10/2026")
        self.ed.v_bit.set("31/10/2026")
        self.ed.v_firma.set("ALFA")
        komut = self.ed.komut()
        self.assertEqual(Path(komut[komut.index("-u") + 1]).name, "edefter.py")
        self.assertEqual(komut[komut.index("--tarih") + 1], "01/10/2026-31/10/2026")
        self.assertEqual(komut[komut.index("--hesap") + 1], "hepsi")
        self.assertEqual(komut[komut.index("--firma") + 1], "ALFA")
        self.assertEqual(self.ed.komut(["A", "B"]).count("--firma-tam"), 2)
        self.assertNotIn("--tani", self.ed.komut())
        self.ed.v_tani.set(True)
        self.assertIn("--tani", self.ed.komut())
        self.ed.v_tani.set(False)
        self.ed.v_bit.set("01/09/2026")
        with self.assertRaises(ValueError):
            self.ed.komut()

    def test_calisir_tablo_kod_sayilari_ve_ozet(self):
        self._calistir()
        self.assertIn("--tarih 01/10/2026-31/10/2026", self.ed.log_metni())
        sutunlar = list(self.ed.tablo.sutunlar)
        self.assertEqual(sutunlar[:4], ["Firma", "Dönem", "Durum", "Uyumsuz fiş"])
        self.assertEqual(sutunlar[4:14], ["20021", "20025", "20026", "20041", "20042", "20044", "20045", "20046", "20047", "20048"])
        satirlar = {self.ed.agac.item(i)["values"][0]: [str(x) for x in self.ed.agac.item(i)["values"]]
                    for i in self.ed.agac.get_children()}
        self.assertEqual(satirlar["ALFA"][2], "Gönderilebilir (uyumsuz fiş yok)")
        self.assertEqual(satirlar["BETA"][2], "UYUMSUZ FİŞ VAR")
        self.assertEqual(satirlar["BETA"][3], "6")                                   # 5 + 1
        self.assertEqual((satirlar["BETA"][7], satirlar["BETA"][12], satirlar["BETA"][13]), ("5", "1", "?"))   # 20041, 20047, 20048 taranamadi
        self.assertIn("20048: liste açılmadı", satirlar["BETA"][14])
        self.assertEqual(satirlar["GAMA"][2], "Kontrol tamamlanamadı")
        self.assertIn("ekranı açılamadı", satirlar["GAMA"][14])
        ozet = self.ed.ozet_etiketi.cget("text")
        self.assertIn("1 firmada 6 uyumsuz fiş var", ozet)
        self.assertIn("1 firma e-Defter'e gönderilebilir", ozet)
        self.assertIn("1 firmada kontrol tamamlanamadı", ozet)

    def test_ayrinti_secim_yoksa_tum_uyumsuz_fisleri_listeler(self):
        self._calistir()
        pencereler = []
        eski = tk.Toplevel
        self.addCleanup(setattr, tk, "Toplevel", eski)
        tk.Toplevel = lambda *a, **k: pencereler.append(eski(*a, **k)) or pencereler[-1]
        self.ed.ayrinti()
        metin = [w for w in pencereler[0].winfo_children() if isinstance(w, tk.Text)][0].get("1.0", "end")
        for parca in ("BETA", "20041 Belge türü tanımı yok: 5 fiş", "01020", "01024", "evrak 89580", "BT MF", "3 satır",
                      "20047 Birden fazla ödeme yöntemi: 1 fiş", "20048 Belge türü fatura olan birden fazla belge: TARANAMADI",
                      "liste açılmadı", "GAMA", "ekranı açılamadı", "ALFA", "e-Defter kapsamında uyumsuz fiş yok",
                      "Toplam: 6 uyumsuz fiş (3 firma)"):
            self.assertIn(parca, metin)
        pencereler[0].destroy()

    def test_duzelt_onay_ister_yalniz_duzeltilebilir_firmalari_ve_duzelt_bayragiyla_calistirir(self):
        import edefter_sekmesi
        self._bilgi_yakala()
        self._calistir()
        beta = [i for i, f in enumerate(self.ed.ham) if f["firma"] == "BETA"][0]
        self.ed.tablo.secili_indeksler = lambda: [beta]
        self.ed.duzelt()                                       # BETA'da yalniz 20041 var (duzeltme kodu degil): duzeltilecek fis yok
        self.assertTrue(any("Düzeltilecek fiş yok" in str(b) for b in self.bilgiler))
        self.ed.ham[beta]["hatalar"].append({"kod": "20042", "ad": "x", "fis_sayisi": 3, "diger_fis": 2, "fatura_fisi": 1, "hata": ""})
        self.assertEqual(self.ed.duzeltilebilir(self.ed.ham[beta]), {"20042": 2})
        sorular, baslatilan = [], []
        self.ed._baslat = lambda komut: baslatilan.append(komut)
        self.ed.a._giris_tamam_mi = lambda: True
        eski = edefter_sekmesi.messagebox.askyesno
        self.addCleanup(setattr, edefter_sekmesi.messagebox, "askyesno", eski)
        edefter_sekmesi.messagebox.askyesno = lambda baslik, ileti, **k: sorular.append(ileti) or False
        self.ed.duzelt()                                       # kullanici Hayir dedi: calismaz
        self.assertEqual(baslatilan, [])
        self.assertIn("BETA: 20042: 2 fiş", sorular[0])
        self.assertIn("Belge Türü = MF", sorular[0])
        self.assertIn("DOKUNULMAZ", sorular[0])
        self.assertNotIn("detaysız fiş SİLİNECEK", sorular[0])          # bu firmada 20026 yok: silme uyarisi cikmaz
        edefter_sekmesi.messagebox.askyesno = lambda *a, **k: True
        self.ed.duzelt()
        self.assertEqual(len(baslatilan), 1)
        komut = baslatilan[0]
        self.assertIn("--duzelt", komut)
        self.assertEqual(komut[komut.index("--firma-tam") + 1], "BETA")
        self.assertNotIn("--hata-kodu", komut)                  # tum kodlar taranir: sonuc tablosu tutarli kalir
        self.assertNotIn("--duzelt", self.ed.komut(["BETA"]))   # normal calistirma Luca'ya yazmaz
        # duzeltme kutusu (varsayilan ACIK): Calistir ayri duzeltme calistirmasi gerektirmeden --duzelt ile baslar, once onay ister
        self.ed.v_duzelt.set(True)
        self.assertIn("--duzelt", self.ed.komut(["BETA"]))
        self.assertEqual(self.ed.komut(["BETA"]).count("--duzelt"), 1)
        # detaysiz fis (20026) varsa onay metni SILINECEGINI acikca yazar
        self.ed.ham[beta]["hatalar"].append({"kod": "20026", "ad": "x", "fis_sayisi": 1, "hata": ""})
        self.assertEqual(self.ed.duzeltilebilir(self.ed.ham[beta]), {"20042": 2, "20026": 1})
        sorular.clear()
        edefter_sekmesi.messagebox.askyesno = lambda baslik, ileti, **k: sorular.append(ileti) or False
        self.ed.duzelt()
        self.assertIn("20026: 1 detaysız fiş SİLİNECEK", sorular[0])
        self.assertIn("geri alınamaz", sorular[0])

    def test_calistir_duzeltme_acikken_once_onay_ister_hayirda_baslamaz_evette_duzelt_ile_baslar(self):
        import edefter_sekmesi
        yeni_ed = self.ed
        baslatilan, sorular = [], []
        yeni_ed._baslat = lambda komut: baslatilan.append(komut)
        yeni_ed.a._giris_tamam_mi = lambda: True
        yeni_ed.v_bas.set("01/10/2026")
        yeni_ed.v_bit.set("31/10/2026")
        yeni_ed.v_duzelt.set(True)
        eski = edefter_sekmesi.messagebox.askyesno
        self.addCleanup(setattr, edefter_sekmesi.messagebox, "askyesno", eski)
        edefter_sekmesi.messagebox.askyesno = lambda baslik, ileti, **k: sorular.append(ileti) or False
        yeni_ed.calistir()
        self.assertEqual(baslatilan, [])                                   # Hayir: baslamadi
        self.assertIn("Belge Türü = MF", sorular[0])
        self.assertIn("SİLİNİR (geri alınamaz", sorular[0])
        self.assertIn("191 borç / 391 alacak", sorular[0])
        edefter_sekmesi.messagebox.askyesno = lambda *a, **k: True
        yeni_ed.calistir()
        self.assertEqual(len(baslatilan), 1)
        self.assertIn("--duzelt", baslatilan[0])
        yeni_ed.v_duzelt.set(False)                                         # kutu kapali: onay sorulmaz, yalniz okunur
        edefter_sekmesi.messagebox.askyesno = lambda *a, **k: self.fail("onay sorulmamali")
        yeni_ed.calistir()
        self.assertNotIn("--duzelt", baslatilan[1])

    def test_excel_indir_programin_yazdigi_dosyayi_kopyalar(self):
        import edefter_sekmesi
        self._calistir()
        hedef = self.d / "kontrol.xlsx"
        eski_dialog = edefter_sekmesi.filedialog.asksaveasfilename
        edefter_sekmesi.filedialog.asksaveasfilename = lambda *a, **k: str(hedef)
        self.addCleanup(setattr, edefter_sekmesi.filedialog, "asksaveasfilename", eski_dialog)
        acilan = []
        self.ed.ui.dosya_ac = lambda yol: acilan.append(yol)
        self.ed.excele_indir()
        from openpyxl import load_workbook
        self.assertEqual(load_workbook(hedef).sheetnames, ["Firmalar", "Uyumsuz fişler"])
        self.assertEqual(acilan, [str(hedef)])

    def test_baska_calisma_varken_baslamaz_ve_e_defter_calisirken_digerleri_baslamaz(self):
        self._bilgi_yakala()
        self.app.surec = mock.MagicMock()
        self.addCleanup(setattr, self.app, "surec", None)
        self.assertTrue(self.ed._baska_calisiyor())
        self.assertTrue(self.bilgiler)
        self.app.surec = None
        import muavin_sekmesi
        mv_bilgi = []
        eski = muavin_sekmesi.messagebox.showinfo
        muavin_sekmesi.messagebox.showinfo = lambda *a, **k: mv_bilgi.append(a)
        self.addCleanup(setattr, muavin_sekmesi.messagebox, "showinfo", eski)
        self.ed.surec = mock.MagicMock()
        self.addCleanup(setattr, self.ed, "surec", None)
        self.assertTrue(self.app.mv._baska_calisiyor())
        self.assertTrue(mv_bilgi)
        self.assertTrue(self.ed.calisiyor())



@unittest.skipUnless(TK_VAR, "tkinter ya da ekran yok")
class BeyannameSekmesiTestleri(ArayuzZemini):
    """Beyanname Takip sekmesi: repodaki gercek beyanname-takip/ programi (ornek veri modunda) arka planda baslatilip durdurulur."""

    def setUp(self):
        import shutil
        import socket
        from lucabot import beyanname_takip as bt
        kaynak = bt.klasor()
        self.bt_klasor = Path(tempfile.mkdtemp(prefix="bt-test-")) / "beyanname-takip"
        shutil.copytree(kaynak, self.bt_klasor, ignore=shutil.ignore_patterns("__pycache__", ".pytest_cache", "veri", "ayarlar.env", "*.log"))
        self._eski = bt.ADAYLAR
        bt.ADAYLAR = (self.bt_klasor,)
        with socket.socket() as so:
            so.bind(("127.0.0.1", 0))
            self.port = so.getsockname()[1]
        super().setUp()
        self.bt = self.app.bt

    def tearDown(self):
        from lucabot import beyanname_takip as bt
        try:
            bt.durdur(self.bt_klasor, bekleme_sn=3)
        except Exception:
            pass
        bt.ADAYLAR = self._eski
        super().tearDown()

    def _kutular(self):
        import defter_beyan_sekmesi
        import beyanname_sekmesi
        self.sorular = []
        for mod in (beyanname_sekmesi,):
            for ad, deger in (("askyesno", True),):
                eski = getattr(mod.messagebox, ad)
                setattr(mod.messagebox, ad, lambda *a, **k: self.sorular.append(a) or deger)
                self.addCleanup(setattr, mod.messagebox, ad, eski)
        self.hatalar = []
        eski = beyanname_sekmesi.messagebox.showerror
        beyanname_sekmesi.messagebox.showerror = lambda *a, **k: self.hatalar.append(a)
        self.addCleanup(setattr, beyanname_sekmesi.messagebox, "showerror", eski)

    def test_sekme_ve_ayarlar_kaydedilir(self):
        from lucabot import beyanname_takip as bt
        self._kutular()
        self.app.sekme_sec("bt")
        self.kok.update()
        self.assertTrue(self.bt.govde.winfo_ismapped())
        self.assertFalse(self.app.fatura_govde.winfo_ismapped())
        self.assertEqual(self.bt.v["PORT"].get(), "8765")
        self.assertGreaterEqual(len(self.bt.v["WEB_SIFRE"].get()), 8)        # sayfa sifresi uretilir
        self.bt.v["MAIL_ALICI"].set("ben@x.com")
        self.assertTrue(self.bt.kaydet())
        e = bt.env_oku(bt.env_yolu(self.bt_klasor))
        self.assertEqual((e["MAIL_ALICI"], e["LUCA_OFIS_KULLANICI"], e["LUCA_OFIS_PAROLA"]), ("ben@x.com", "deneme", "x"))
        self.bt.v["PORT"].set("80")
        self.assertFalse(self.bt.kaydet())                                    # gecersiz port: hata kutusu
        self.assertTrue(self.hatalar)

    def test_baslat_tablo_dolar_ve_durdur(self):
        from lucabot import beyanname_takip as bt
        self._kutular()
        self.bt.v["PORT"].set(str(self.port))
        self.bt.kaydet(sessiz=True)
        bt.env_yaz(bt.env_yolu(self.bt_klasor), {"TOPLAYICI": "ornek", "ZAMANLAYICI": "0"})      # gercek Luca'ya girme: ornek veri
        self.app.sekme_sec("bt")
        self.bt.v_tek_sefer.set(False)                                       # surekli calisma kipi: Baslat yalniz programi acar
        self.bt.baslat()
        self.assertTrue(self._bekle(lambda: self.bt.calisiyor_mu, 40))
        self.assertEqual(str(self.bt.durdur_dugmesi.cget("state")), "normal")
        self.assertIn("Çalışıyor", self.bt.durum_etiketi.cget("text"))
        self.bt.simdi_cek()                                                   # ornek toplayici: veri hemen gelir
        self.assertTrue(self._bekle(lambda: len(self.bt.tablo.satirlar) > 0, 30), self.bt.veri_etiketi.cget("text"))
        self.assertIn("madde", self.bt.veri_etiketi.cget("text"))
        satir = self.bt.tablo.satirlar[0]
        self.assertEqual(len(satir), 8)
        self.assertEqual(self.bt.tablo.filtre_adlari, ["Luca hesabı", "Dönem", "Durum", "Beyanname"])      # donem de filtrelenebilir
        self.assertIn(satir[6], ("Verildi", "EKSİK", "Eksik (ayar onaysız)", "SGK e-Bildirge eksik", "Muaf"))
        self.assertEqual(bt.kontrol_oku(self.bt_klasor)["port"], self.port)
        self.assertTrue(bt.saglikli_mi(self.port))
        self.bt.durdur()
        self.assertTrue(self._bekle(lambda: not self.bt.calisiyor_mu, 30))
        self.assertFalse(bt.saglikli_mi(self.port))
        self.assertEqual(str(self.bt.baslat_dugmesi.cget("state")), "normal")

    def test_baslat_tek_tarama_programi_acar_tarar_tabloyu_doldurur_ve_durdurur(self):
        from lucabot import beyanname_takip as bt
        self._kutular()
        self.bt.v["PORT"].set(str(self.port))
        self.bt.kaydet(sessiz=True)
        bt.env_yaz(bt.env_yolu(self.bt_klasor), {"TOPLAYICI": "ornek", "ZAMANLAYICI": "0"})      # gercek Luca'ya girme: ornek veri
        self.app.sekme_sec("bt")
        self.assertTrue(self.bt.v_tek_sefer.get())
        self.bt.baslat()                                                       # tek tarama: ac, tara, bitince durdur
        self.assertTrue(self._bekle(lambda: "Tarama bitti" in (self.bt._mesaj or ("",))[0] or
                                    self.bt.mesaj_etiketi.cget("text").startswith("Tarama bitti"), 60), self.bt.mesaj_etiketi.cget("text"))
        self.assertTrue(self._bekle(lambda: len(self.bt.tablo.satirlar) > 0, 20))                 # tablo program durmadan once dolduruldu
        self.assertTrue(self._bekle(lambda: not self.bt.calisiyor_mu and not bt.saglikli_mi(self.port), 30))
        self.assertIn("program durduruldu", self.bt.veri_etiketi.cget("text") + self.bt.mesaj_etiketi.cget("text"))
        self.assertGreater(len(self.bt.tablo.satirlar), 0)                      # durunca tablo silinmez
        self.assertEqual(str(self.bt.baslat_dugmesi.cget("state")), "normal")

    def _veri(self, maddeler):
        return {"durum": {"veri": {"zaman": "2026-11-24T02:11:00"}, "kanallar": ["Telegram"]}, "maddeler": maddeler}

    def test_onayli_ama_izlenmeyen_beyannameler_tabloda_ve_filtrede_gorunur(self):
        izlenen = {"ad": "ALFA", "hesap": "isletme", "tur": "KDV1", "tur_ad": "KDV", "etiket": "Ekim 2026", "son_gun": "2026-11-26", "kalan": 2,
                   "durum": "eksik"}
        ek = {"ad": "BETA", "hesap": "ofis", "tur": "KDV2", "tur_ad": "KDV 2 (sorumlu sıfatıyla)", "etiket": "Ekim 2026", "son_gun": "", "kalan": None,
              "durum": "verildi", "ek": True}
        self.bt._veriyi_yaz("ok", self._veri([ek, izlenen]))
        self.assertEqual([s[0] for s in self.bt.tablo.satirlar], ["ALFA", "BETA"])                     # izlenmeyenler en sonda
        beta = self.bt.tablo.satirlar[1]
        self.assertEqual((beta[1], beta[2], beta[6]), ("Adem Yılmaz", "KDV 2 (sorumlu sıfatıyla)", "Verildi"))
        self.assertIn("ayarda izlenmiyor", beta[7])
        self.assertIn("KDV 2 (sorumlu sıfatıyla)", self.bt.tablo.filtre_kutulari["Beyanname"].cget("values"))      # filtrede KDV2 var
        self.assertIn("1 madde, 1 verilmemiş  (+1 izlenmeyen onaylı beyanname)", self.bt.veri_etiketi.cget("text"))
        self.assertEqual(self.bt.tablo.satir_etiketleri[1], "tamam")

    def test_excel_aktar_gorunen_satirlari_yazar_ve_gereksiz_dugmeler_yok(self):
        import beyanname_sekmesi as bs
        from openpyxl import load_workbook
        self.bt._veriyi_yaz("ok", self._veri([
            {"ad": "ALFA", "hesap": "isletme", "tur": "KDV1", "tur_ad": "KDV", "etiket": "Ekim 2026", "son_gun": "2026-11-26", "kalan": 2, "durum": "eksik"},
            {"ad": "BETA", "hesap": "ofis", "tur": "KDV1", "tur_ad": "KDV", "etiket": "Ekim 2026", "son_gun": "2026-11-26", "kalan": 2, "durum": "verildi"}]))
        self.bt.tablo.filtre_ayarla("Durum", "EKSİK")                                                  # yalniz gorunenler aktarilir
        hedef = self.d / "bt.xlsx"
        eski_dosya, eski_ac = bs.filedialog.asksaveasfilename, self.bt.ui.dosya_ac
        self.addCleanup(setattr, bs.filedialog, "asksaveasfilename", eski_dosya)
        bs.filedialog.asksaveasfilename = lambda *a, **k: str(hedef)
        acilan = []
        self.bt.ui.dosya_ac = lambda yol: acilan.append(yol)
        self.bt.excele_aktar()
        satirlar = list(load_workbook(hedef).active.iter_rows(values_only=True))
        self.assertEqual(satirlar[0][:3], ("Mükellef", "Luca hesabı", "Beyanname"))
        self.assertEqual([s[0] for s in satirlar[1:]], ["ALFA"])
        self.assertEqual(satirlar[1][1], "Ali Karaahmet")
        self.assertEqual(acilan, [str(hedef)])
        # "Tarayicida Ac" / "Simdi Luca'dan Cek" dugmeleri kaldirildi; Excel dugmesi var
        def dugmeler(w):
            for c in w.winfo_children():
                if isinstance(c, tk.Button):
                    yield c.cget("text")
                yield from dugmeler(c)
        yazilar = set(dugmeler(self.bt.govde))
        self.assertIn("Excel'e Aktar", yazilar)
        self.assertNotIn("Tarayıcıda Aç", yazilar)
        self.assertNotIn("Şimdi Luca'dan Çek", yazilar)

    def test_kapsam_secici_ofis_isletme_ve_bir_ile_baslayanlar(self):
        etiketler = [e for _, e in self.bt.kapsam_secenekleri]
        self.assertTrue(etiketler)
        self.assertEqual(str(self.bt.kapsam_kutusu.cget("state")), "readonly")
        for kod, etiket in self.bt.kapsam_secenekleri:                       # secilen etiket formda koda cevrilir
            self.bt.v_kapsam.set(etiket)
            self.assertEqual(self.bt._form()["KAPSAM"], kod)

    def _tek_tarama_calistir(self, durumlar, ozet=False):
        """_tek_tarama'yi sahte program API'siyle calistirir: (cagrilar, durumlar kuyrugu)."""
        import beyanname_sekmesi as bs
        cagrilar, kuyruk = [], list(durumlar)
        asil = {ad: getattr(bs.bt, ad) for ad in ("durum_oku", "simdi_cek", "rapor_gonder", "veri_oku", "durdur")}
        asil_uyku = bs.time.sleep
        self.addCleanup(lambda: [setattr(bs.bt, ad, f) for ad, f in asil.items()])
        self.addCleanup(setattr, bs.time, "sleep", asil_uyku)
        bs.bt.durum_oku = lambda *a, **k: kuyruk.pop(0) if len(kuyruk) > 1 else kuyruk[0]
        bs.bt.simdi_cek = lambda *a, **k: cagrilar.append("cek") or True
        bs.bt.rapor_gonder = lambda *a, **k: cagrilar.append("rapor") or True
        bs.bt.veri_oku = lambda *a, **k: {"durum": {"veri": {"zaman": "2026-11-23T10:00:00"}},
                                          "maddeler": [{"durum": "eksik"}, {"durum": "verildi"}, {"durum": "eksik"}]}
        bs.bt.durdur = lambda k: (cagrilar.append("durdur"), (True, "Program durduruldu"))[1]
        bs.time.sleep = lambda s: None
        self.bt._iptal.clear()
        self.bt._tek_tarama(8765, "x", ozet)
        return cagrilar

    def test_tek_tarama_veriyi_ceker_tabloya_yazar_ozeti_saklar_ve_programi_durdurur(self):
        onceki = {"son_toplama": {"zaman": "T0"}}
        bitti = {"son_toplama": {"zaman": "T1", "ok": True, "mukellef": 3, "beyanname": 4}}
        cagrilar = self._tek_tarama_calistir([onceki, onceki, bitti])
        self.assertEqual(cagrilar, ["cek", "durdur"])                         # e-posta ozeti istenmedi: yalniz veri cekildi
        self.assertEqual(self.bt._veri_sonuc[0], "ok")                        # tabloya yazilacak son veri program durmadan okundu
        self.assertIn("Tarama bitti: 3 mükellef, 4 beyanname okundu", self.bt._mesaj[0])
        self.assertIn("program durduruldu", self.bt._mesaj[0])
        self.assertFalse(self.bt._mesaj[1])
        self.assertIn("3 madde, 2 verilmemiş", self.bt._kalici_veri_metni)     # program durunca da gorunur
        self.bt.calisiyor_mu = False
        self.bt._durumu_yaz()
        self.assertIn("2 verilmemiş", self.bt.veri_etiketi.cget("text"))

    def test_tek_tarama_ozet_istenirse_rapor_gonderir_hata_olursa_bildirir(self):
        onceki = {"son_toplama": {"zaman": "T0"}, "son_rapor": {"zaman": "R0"}}
        bitti = {"son_toplama": {"zaman": "T1", "ok": True, "mukellef": 1, "beyanname": 1}, "rapor_suruyor": False,
                 "son_rapor": {"zaman": "R1", "ok": True, "mesaj": "2 e-posta gönderildi"}}
        self.assertEqual(self._tek_tarama_calistir([onceki, bitti], ozet=True), ["rapor", "durdur"])
        self.assertIn("2 e-posta gönderildi", self.bt._mesaj[0])
        hata = {"son_toplama": {"zaman": "T2", "ok": False, "hata": "RuntimeError: giriş"}}
        self._tek_tarama_calistir([onceki, hata])
        self.assertTrue(self.bt._mesaj[1])
        self.assertIn("TAMAMLANAMADI", self.bt._mesaj[0])
        self.assertIn("giriş", self.bt._mesaj[0])

    def test_arka_plan_secenegi_yok_ve_yeni_alanlar_var(self):
        self.assertFalse(hasattr(self.bt, "v_arka_plan"))
        self.assertTrue(self.bt.v_tek_sefer.get())                           # varsayilan: tek tarama, bitince dur
        self.assertFalse(self.bt.v_ozet.get())
        self.assertIn("MAIL_ALICI_BIR", self.bt.v)
        f = self.bt._form()
        self.assertTrue(f["TEK_SEFER"] and not f["OZET_GONDER"] and "ARKA_PLAN" not in f)

    def test_program_zaten_calisiyorsa_baslat_arayuzu_ona_baglar_pencere_acmaz(self):
        import beyanname_sekmesi as bs
        acilan = []
        eski_bilgi, eski_saglik = bs.messagebox.showinfo, bs.bt.saglikli_mi
        self.addCleanup(setattr, bs.messagebox, "showinfo", eski_bilgi)
        self.addCleanup(setattr, bs.bt, "saglikli_mi", eski_saglik)
        bs.messagebox.showinfo = lambda *a, **k: acilan.append(a)
        bs.bt.saglikli_mi = lambda *a, **k: True                        # port dolu: program zaten yanit veriyor
        self.bt.kaydet = lambda sessiz=False: True
        self.bt.calisiyor_mu = False
        self.bt.baslat()
        self.assertTrue(self.bt.calisiyor_mu)                           # durum "Calisiyor"a gecti ("Kontrol ediliyor" / "Port dolu" yok)
        self.assertIn("Çalışıyor", self.bt.durum_etiketi.cget("text"))
        self.assertEqual(str(self.bt.durdur_dugmesi.cget("state")), "normal")
        self.assertEqual(acilan, [])

    def test_satir_uretimi(self):
        import beyanname_sekmesi as bs
        s = bs.satir_uret({"ad": "ALFA", "tur_ad": "KDV", "etiket": "Eylül 2026", "son_gun": "2026-10-28", "kalan": -2,
                           "durum": "eksik", "kapanis_donemi": True})
        self.assertEqual(s[:2], ("ALFA", "Adem Yılmaz"))                      # hesap yok: programin varsayilani ofis
        self.assertEqual(s[2:7], ("KDV", "Eylül 2026", "28/10/2026", "2 gün geçti", "EKSİK"))
        self.assertIn("kapanış", s[7])
        self.assertEqual(bs.satir_uret({"ad": "BETA", "hesap": "isletme"})[1], "Ali Karaahmet")      # iki Luca hesabi ayirt edilir
        self.assertEqual(bs.satir_uret({"ad": "BETA", "hesap": "ofis"})[1], "Adem Yılmaz")
        self.assertEqual(bs.satir_uret({"ad": "1BURHANETT", "hesap": "isletme"})[1], "Adem Gürbetçi")      # isletmede "1" ile baslayan: ucuncu sahip
        self.assertEqual(bs.kalan_yazisi(0), "BUGÜN")


@unittest.skipUnless(TK_VAR, "tkinter ya da ekran yok")
class ArayuzDongusuDayaniklilik(ArayuzZemini):
    """Bir sekmenin yoklamasi hata verse de ana dongu durmaz, sonraki sekmeler (Beyanname Takip) guncellenmeye devam eder."""

    def test_bir_sekme_hata_verse_digerleri_calisir_ve_dongu_yeniden_kurulur(self):
        cagrilar = []
        self.app.bt.tikla = lambda: cagrilar.append("bt")
        self.app.mv.tikla = lambda: cagrilar.append("mv")

        def bozuk():
            raise RuntimeError("deneme hatasi")
        self.app.ed.tikla = bozuk                                       # e-Defter, Beyanname'den ONCE yoklanir
        self.app.kok.after_cancel(self.app.dongu_id) if getattr(self.app, "dongu_id", None) else None
        self.app._dongu()
        self.assertIn("bt", cagrilar)                                   # bozuk sekmeden sonraki sekme yine yoklandi
        self.assertIn("mv", cagrilar)
        self.assertTrue(self.app.dongu_id)                              # dongu yeniden kuruldu
        self.assertIn("'ed' sekmesi güncellenemedi", self.app.log.get("1.0", "end"))
        self.app._dongu()                                               # ayni hata gunlukte tekrarlanmaz
        self.assertEqual(self.app.log.get("1.0", "end").count("'ed' sekmesi güncellenemedi"), 1)
        self.app.kok.after_cancel(self.app.dongu_id)


if __name__ == "__main__":
    unittest.main()
