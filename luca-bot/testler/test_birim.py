# -*- coding: utf-8 -*-
"""Tarayici gerektirmeyen birim testleri.

    python -m unittest discover -s testler -v
"""

import json
import sys
import tempfile
import unittest
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from lucabot import eposta, rapor, rapor_excel  # noqa: E402
from lucabot.calisma import ozetle  # noqa: E402
from lucabot.fatura_analiz import (excelden_sonuca_isle, excelden_tablo,  # noqa: E402
                                   fatura_kimligi, tevkifatli_satirlar,
                                   tutar_cozumle, zipten_tevkifatlilar)
from lucabot.firma_listesi import (bugun_tamamlananlar, firma_listesini_oku,  # noqa: E402
                                   firmalari_suz, listede_bul)
from lucabot.ortak import (ekran_tamamlanmis_mi, hedef_ay_araligi,  # noqa: E402
                           sure_yaz, tarih_araliklari, tarih_cozumle, yeni_sonuc)


def _xlsx(yol, satirlar):
    from openpyxl import Workbook
    wb = Workbook()
    for s in satirlar:
        wb.active.append(s)
    wb.save(yol)
    return yol


class TarihTestleri(unittest.TestCase):
    def test_yedi_gunluk_parcalar(self):
        araliklar = tarih_araliklari(date(2026, 8, 1), date(2026, 8, 31))
        self.assertEqual(araliklar[0], ("01/08/2026", "08/08/2026"))
        self.assertEqual(araliklar[-1][1], "31/08/2026")
        # her parca bir oncekinin bitisinden baslar
        for (_, bit), (bas, _) in zip(araliklar, araliklar[1:]):
            self.assertEqual(bit, bas)

    def test_tek_gun(self):
        self.assertEqual(tarih_araliklari(date(2026, 8, 1), date(2026, 8, 1)),
                         [("01/08/2026", "01/08/2026")])

    def test_ters_aralik_hata(self):
        with self.assertRaises(ValueError):
            tarih_araliklari(date(2026, 8, 2), date(2026, 8, 1))

    def test_hedef_ay_tamami(self):
        # kisa sorgu araliginda da listeleme ayin tamami olmali
        self.assertEqual(hedef_ay_araligi(date(2026, 8, 1), date(2026, 8, 2)),
                         (date(2026, 8, 1), date(2026, 8, 31)))
        self.assertEqual(hedef_ay_araligi(date(2028, 2, 1), date(2028, 3, 15))[1], date(2028, 2, 29))

    def test_tarih_cozumle(self):
        self.assertEqual(tarih_cozumle(" 05/08/2026 "), date(2026, 8, 5))

    def test_sure_yaz(self):
        self.assertEqual(sure_yaz(75), "1 dk 15 sn")
        self.assertEqual(sure_yaz(4000), "1 sa 6 dk")


class TutarVeFaturaTestleri(unittest.TestCase):
    def test_tutar(self):
        self.assertEqual(tutar_cozumle("1.234,56"), 1234.56)
        self.assertEqual(tutar_cozumle("1234,5 TL"), 1234.5)
        self.assertEqual(tutar_cozumle(1234.5), 1234.5)
        self.assertEqual(tutar_cozumle(""), 0.0)
        self.assertEqual(tutar_cozumle("-"), 0.0)

    def test_fatura_kimligi(self):
        satir = ["05/08/2026", "TURKCELL ILETISIM A.S.", "TCL2026000000123", "1.200,00"]
        self.assertEqual(fatura_kimligi(satir), ("TURKCELL", "TCL2026000000123"))
        self.assertIsNone(fatura_kimligi(["05/08/2026", "numarasiz satir", "12"]))

    def test_tevkifat_sadece_alis(self):
        satirlar = [["X", "TEVKİFATLI"], ["Y", "SATIS"]]
        self.assertEqual(len(tevkifatli_satirlar(satirlar, "e-arsiv-alis")), 1)
        self.assertEqual(tevkifatli_satirlar(satirlar, "e-arsiv-satis"), [])

    def test_zipten_tevkifat(self):
        import zipfile
        with tempfile.TemporaryDirectory() as d:
            yol = Path(d) / "b.zip"
            with zipfile.ZipFile(yol, "w") as z:
                z.writestr("ABC2026000000001.xml", "<x><WithholdingTaxTotal/></x>")
                z.writestr("ABC2026000000002.xml", "<x/>")
            self.assertEqual(zipten_tevkifatlilar(yol), {"ABC2026000000001"})
            self.assertEqual(zipten_tevkifatlilar(Path(d) / "yok.zip"), set())

    def test_excelden_sonuca_isle(self):
        with tempfile.TemporaryDirectory() as d:
            klasor = Path(d)
            yol = _xlsx(klasor / "liste.xlsx", [
                ["Fatura No", "Unvan", "Tarih", "Tip", "Matrah", "KDV Tutarı", "KDV Oranı",
                 "Genel Toplam", "Durum"],
                ["AAA2026000000001", "TURKCELL", "05/08/2026", "SATIS", 1000, 200, 20, 1200, "ONAY"],
                ["AAA2026000000002", "VODAFONE", "06/08/2026", "SATIS", 500, 100, 20, 600, "İPTAL"],
                ["AAA2026000000003", "TRUGO", "07/08/2026", "TEVKIFAT", 2000, 400, 20, 2400, "ONAY"],
            ])
            sonuc = yeni_sonuc("F", "e-arsiv-alis")
            satirlar = excelden_sonuca_isle(sonuc, yol, klasor, None)
            self.assertEqual(len(satirlar), 3)
            self.assertEqual(sonuc["fatura_sayisi"], 3)
            self.assertEqual(sonuc["tevkifat"], 1)
            self.assertEqual(sonuc["iptal_itiraz"], 1)
            # iptal edilen fatura toplama girmez; KDV oran sutunu toplanmaz
            self.assertEqual(sonuc["matrah"], 3000)
            self.assertEqual(sonuc["kdv"], 600)
            self.assertEqual(sonuc["faturalar"][0], ["TURKCELL", "AAA2026000000001", 1200.0])
            self.assertTrue((klasor / "iptal-itiraz.csv").exists())

    def test_sonraki_aya_sarkan_sorgu_rapora_kdv_ve_kdv2ye_girmez(self):
        """Sorgu 17/11'e uzatilir (10. ay faturalari gec dusebilir); 11. ay faturalari 10. ayin raporuna girmez."""
        with tempfile.TemporaryDirectory() as d:
            klasor = Path(d)
            yol = _xlsx(klasor / "liste.xlsx", [
                ["Fatura No", "Unvan", "Tarih", "Tip", "Matrah", "KDV Tutarı", "KDV Oranı", "Genel Toplam", "Durum"],
                ["AAA2026000000001", "TURKCELL", "05/10/2026", "SATIS", 1000, 200, 20, 1200, "ONAY"],
                ["AAA2026000000002", "VODAFONE", "31/10/2026", "SATIS", 500, 100, 20, 600, "ONAY"],
                ["AAA2026000000003", "TRUGO", "02/11/2026", "TEVKIFAT", 2000, 400, 20, 2400, "ONAY"],
                ["AAA2026000000004", "BAYRAM", "10/11/2026", "SATIS", 9000, 1800, 20, 10800, "İPTAL"],
            ])
            sonuc = yeni_sonuc("F", "e-arsiv-alis")
            satirlar = excelden_sonuca_isle(sonuc, yol, klasor, None, donem=(date(2026, 10, 1), date(2026, 10, 31)))
            self.assertEqual([s[0] for s in satirlar], ["AAA2026000000001", "AAA2026000000002"])
            self.assertEqual((sonuc["fatura_sayisi"], sonuc["matrah"], sonuc["kdv"]), (2, 1500, 300))
            self.assertEqual((sonuc["tevkifat"], sonuc["iptal_itiraz"]), (0, 0))       # kasim tevkifati / iptali sayilmaz
            self.assertEqual([f[1] for f in sonuc["faturalar"]], ["AAA2026000000001", "AAA2026000000002"])
            self.assertFalse((klasor / "iptal-itiraz.csv").exists())
            # donem verilmezse (eski davranis) hepsi okunur
            sonuc2 = yeni_sonuc("F", "e-arsiv-alis")
            self.assertEqual(len(excelden_sonuca_isle(sonuc2, yol, klasor, None)), 4)

    def test_fatura_tarihi_sutunlari_ve_donem_satirlari(self):
        from lucabot.fatura_analiz import donem_satirlari, fatura_tarihi
        self.assertEqual(fatura_tarihi(["Fatura Tarihi", "Kayıt Tarihi"], ["05/10/2026", "03/11/2026"]), date(2026, 10, 5))
        self.assertEqual(fatura_tarihi([], ["x", "2026-10-07 00:00:00"]), date(2026, 10, 7))
        self.assertIsNone(fatura_tarihi(["Tarih"], ["bilinmiyor"]))
        kalan, atilan = donem_satirlari(["Tarih"], [["05/10/2026"], ["bilinmiyor"], ["01/11/2026"]],
                                        (date(2026, 10, 1), date(2026, 10, 31)))
        self.assertEqual((kalan, atilan), ([["05/10/2026"], ["bilinmiyor"]], 1))   # tarihi okunamayan korunur

    def test_ekranda_iptal_gorunen_fatura_excelde_durum_yoksa_da_toplama_girmez(self):
        """Iptal/itiraz sorgusu durumu ekrandaki listeye yaziyor; Excel'de durum
        sutunu olmayabilir. O fatura yine de matrah/KDV toplamindan dusulmeli."""
        with tempfile.TemporaryDirectory() as d:
            klasor = Path(d)
            yol = _xlsx(klasor / "liste.xlsx", [
                ["Fatura No", "Unvan", "Tarih", "Matrah", "KDV Tutarı"],
                ["AAA2026000000001", "TURKCELL", "05/08/2026", 1000, 200],
                ["AAA2026000000002", "VODAFONE", "06/08/2026", 500, 100],
            ])
            sonuc = yeni_sonuc("F", "e-arsiv-alis")
            sonuc["iptal_itiraz"] = 1  # ekrandan sayilmisti
            excelden_sonuca_isle(sonuc, yol, klasor, None, iptal_nolari={"AAA2026000000002"})
            self.assertEqual(sonuc["matrah"], 1000)
            self.assertEqual(sonuc["kdv"], 200)
            self.assertEqual(sonuc["iptal_itiraz"], 1)

    def test_fatura_tutari(self):
        from lucabot.fatura_analiz import satir_toplam_tutari
        # Luca'nin Excel'inde genel toplam sutunu yoksa matrah + KDV
        basliklar = ["Fatura No", "Mal Hizmet Toplam Tutarı", "Hesaplanan KDV", "KDV Oranı"]
        self.assertEqual(satir_toplam_tutari(basliklar, ["X", "1.000,00", "200,00", "20"]), 1200.0)
        # genel toplam sutunu varsa o kullanilir
        basliklar = ["Fatura No", "Matrah", "KDV", "Ödenecek Tutar"]
        self.assertEqual(satir_toplam_tutari(basliklar, ["X", "1000", "200", "1150,5"]), 1150.5)
        # Toplu Sorgulama Excel'i: "Toplam" genel toplamdir (ozel iletisim vergisi vb. dahil), matrah+KDV'den buyuk olabilir
        basliklar = ["Fatura\nNumarası", "Özel\nMatrah", "%20'lik\nKDV", "%20'lik\nMatrah", "Toplam"]
        self.assertEqual(satir_toplam_tutari(basliklar, ["X", "224,40", "2.627,22", "13.136,08", "18.515,60"]), 18515.60)
        self.assertEqual(satir_toplam_tutari(basliklar, ["X", "224,40", "2.627,22", "13.136,08", ""]), 15987.70)   # Toplam bos: matrah+KDV

    def test_gib_hata_mesaji_taninir(self):
        from lucabot.gib_sorgu import gib_hatasi, hata_satiri, yetki_hatasi
        metin = ("İşlem Takip\nGİB e-Arşiv Sistemi Hata Mesajı:Doğrulama hatası Internet vergi"
                 " dairesinden kimlik doğrulanamadı.")
        self.assertTrue(gib_hatasi(metin))
        self.assertFalse(yetki_hatasi(metin))
        self.assertIn("kimlik", hata_satiri(metin))
        self.assertFalse(gib_hatasi("01/08 sorgulandı. 2 belge kaydı bulundu. İşlem sona erdi."))

    def test_bozuk_excel_cokertmez(self):
        with tempfile.TemporaryDirectory() as d:
            yol = Path(d) / "bozuk.xlsx"
            yol.write_bytes(b"bu bir excel degil")
            self.assertEqual(excelden_tablo(yol), ([], []))


class EksikFarkGosterimTestleri(unittest.TestCase):
    def _kayit(self, interaktif, earsiv):
        return {"firma": "F", "donem": "01/10/2026-31/10/2026", "durumlar": {}, "sayilar": {"e-arsiv-interaktif": len(interaktif),
                "e-arsiv-alis": len(earsiv)}, "iptal": {}, "tevkifat": {}, "inmeyen": {},
                "faturalar": {"e-arsiv-interaktif": interaktif, "e-arsiv-alis": earsiv}}

    def test_yalniz_interaktifte_olanlar_ve_2000_tl_alti_gosterilmez(self):
        ortak = ["ORTAK", "AAA2026000000001", 100.0]
        k = self._kayit([ortak, ["KUCUK", "AAA2026000000002", 1500.0], ["BUYUK", "AAA2026000000003", 53000.0]],
                        [ortak, ["FAZLAEARSIV", "AAA2026000000009", 70.0]])
        metin = rapor._eksik_faturalar(k)
        self.assertIn("İnteraktif'te var, e-Arşiv'de yok: BUYUK AAA..003 (53.000,00 TL)", metin)
        self.assertNotIn("KUCUK", metin)                      # 2000 TL altı gosterilmez
        self.assertNotIn("e-Arşiv'de var, İnteraktif'te yok", metin)
        self.assertNotIn("FAZLAEARSIV", metin)
        aksiyon = rapor._aksiyon(rapor._tamamla(k))
        self.assertIn("EKSIK - İnteraktif'te olup e-Arşiv'de olmayan 1 fatura", aksiyon)
        self.assertNotIn("FAZLA", aksiyon)
        self.assertNotIn("KUCUK", aksiyon)

    def test_hepsi_kucukse_bos_ve_sayi_farki_yazilmaz(self):
        k = self._kayit([["KUCUK", "AAA2026000000003", 150.0]], [])
        self.assertEqual(rapor._eksik_faturalar(k), "")


class FirmaListesiTestleri(unittest.TestCase):
    def test_sadece_adi_olan_satirlar_okunur(self):
        with tempfile.TemporaryDirectory() as d:
            yol = _xlsx(Path(d) / "firmalar.xlsx", [
                ["FIRMA LISTESI"],  # tek hucrelik baslik baslik sayilmaz
                ["Kısa Adı", "Kapanış Tarihi", "e-Fatura Alış", "e-Arşiv Alış"],
                ["AKIN COBAN"],
                ["DENTAL", "", "X", ""],
                ["KAPALI", "01/03/2026", "", ""],
            ])
            liste = firma_listesini_oku(yol)
            self.assertEqual(set(liste), {"AKIN COBAN", "DENTAL", "KAPALI"})
            self.assertEqual(liste["DENTAL"][1], {"e-fatura-alis"})
            self.assertEqual(liste["KAPALI"][0], date(2026, 3, 1))

    def test_listede_bul_en_uzun_eslesme(self):
        liste = {"ADEM": 1, "ADEM MERGE": 2}
        self.assertEqual(listede_bul("ADEM MERGE", liste), "ADEM MERGE")
        self.assertEqual(listede_bul("ADEM", liste), "ADEM")

    def test_firmalari_suz(self):
        with tempfile.TemporaryDirectory() as d:
            yol = _xlsx(Path(d) / "firmalar.xlsx", [
                ["Kısa Adı", "Kapanış Tarihi", "İnteraktif V.D."],
                ["AKIN COBAN", "", "X"], ["DENTAL", "", ""], ["KAPALI", "01/03/2026", ""],
            ])
            ayarlar = {"firma_listesi": str(yol), "atlanacak_firmalar": ["DENT"]}
            secim = firmalari_suz(["AKIN COBAN", "DENTAL", "KAPALI", "LISTEDE YOK"], ayarlar,
                                  baslangic=date(2026, 8, 1))
            self.assertEqual(secim.firmalar, ["AKIN COBAN"])
            self.assertEqual(secim.atlanan_ekranlar, {"AKIN COBAN": {"e-arsiv-interaktif"}})
            bos = firmalari_suz(["AKIN COBAN"], {}, aranan=["zzz"])
            self.assertEqual(bos.firmalar, [])
            self.assertTrue(bos.bos_sebep)

    def test_bugun_tamamlananlar(self):
        bugun = date.today().strftime("%d/%m/%Y") + " 10:00"
        with tempfile.TemporaryDirectory() as d:
            (Path(d) / "rapor.json").write_text(json.dumps({
                "A": {"durumlar": {"e-arsiv-alis": "tamam", "gib-5000": "hata: X"},
                     "guncellenme": {"e-arsiv-alis": bugun, "gib-5000": bugun}},
                "B": {"durumlar": {"e-arsiv-alis": "bekliyor"}, "guncellenme": {"e-arsiv-alis": bugun}},
            }), encoding="utf-8")
            self.assertEqual(bugun_tamamlananlar(d, ["e-arsiv-alis", "gib-5000"]),
                             {"A": {"e-arsiv-alis"}})
            self.assertTrue(ekran_tamamlanmis_mi("fatura yok"))
            self.assertFalse(ekran_tamamlanmis_mi("kaynaktan inmedi"))

    def test_bugun_tamamlananlar_surekli_raporda_gecmis_gunler_sayilmaz(self):
        """Rapor artik gunluk degil surekli; gecen ayin 'tamam'i bugun sayilmamali."""
        with tempfile.TemporaryDirectory() as d:
            (Path(d) / "rapor.json").write_text(json.dumps({
                "A": {"durumlar": {"e-arsiv-alis": "tamam"},
                     "guncellenme": {"e-arsiv-alis": "01/01/2026 10:00"}},
                # eski (guncelleme alani hic olmayan) kayitlar da bugun sayilmamali
                "B": {"durumlar": {"e-arsiv-alis": "tamam"}},
            }), encoding="utf-8")
            self.assertEqual(bugun_tamamlananlar(d, ["e-arsiv-alis"]), {})


class EtkinFirmaTestleri(unittest.TestCase):
    def test_tum_ekrani_x_ya_da_tamam_olan_firma_elenir(self):
        from lucabot.calisma import etkin_firmalar
        tipler = ["e-arsiv-alis", "e-fatura-alis", "gib-5000"]
        atlanan = {"A": {"e-arsiv-alis", "e-fatura-alis", "gib-5000"},   # hepsi X
                   "B": {"e-fatura-alis"},                                # bir kismi X
                   "C": {"gib-5000"}}
        tamam = {"C": {"e-arsiv-alis", "e-fatura-alis"}}                  # kalan X, geri kalani bugun bitmis
        self.assertEqual(etkin_firmalar(["A", "B", "C", "D"], tipler, atlanan, tamam), ["B", "D"])
        self.assertEqual(etkin_firmalar([], tipler, {}, {}), [])


class RaporTestleri(unittest.TestCase):
    def _sonuc(self, firma, tip, **alanlar):
        s = yeni_sonuc(firma, tip)
        s.update(alanlar)
        return s

    def test_ortusen_ekranlar_cifte_sayilmaz(self):
        sonuclar = [
            self._sonuc("A", "e-arsiv-alis", durum="tamam", fatura_sayisi=3, tevkifat=1),
            self._sonuc("A", "e-arsiv-interaktif", durum="tamam", fatura_sayisi=4, tevkifat=1),
            self._sonuc("A", "e-fatura-alis", durum="fatura yok"),
            self._sonuc("A", "gib-5000", durum="hata: LookupError", **{"not": "menu yok"}),
        ]
        oz = ozetle(sonuclar)
        self.assertEqual((oz.firma, oz.ekran, oz.basarili, oz.bos, oz.sorunlu), (1, 4, 2, 1, 1))
        self.assertEqual(oz.fatura, 4)     # e-arsiv-alis ile interaktif ayni faturalar
        self.assertEqual(oz.tevkifat, 1)
        self.assertIn("menu yok", oz.sorunlu_liste[0])

    def test_turmob_satis_e_arsiv_ve_e_fatura_satisin_toplamidir(self):
        """TURMOB Satis = e-Arsiv Satis + e-Fatura Satis; GIB 5000 = e-Arsiv Satis.

        TURMOB ekrani acilmayan firmada satis, iki parcanin toplami olmali (en
        buyugu degil); TURMOB indiyse parcalar onun ustune eklenmemeli.
        """
        satis = rapor.SATIS_EKRANLARI
        turmobsuz = {"kdv": {"e-arsiv-satis": 100, "gib-5000": 100, "e-fatura-satis": 260}}
        self.assertEqual(rapor._grup_toplami(turmobsuz, "kdv", satis), 360)
        turmoblu = {"kdv": {"e-arsiv-satis": 100, "gib-5000": 100, "e-fatura-satis": 260,
                            "turmob-satis": 360, "esmm-satis": 40}}
        self.assertEqual(rapor._grup_toplami(turmoblu, "kdv", satis), 400)
        # parcalardan biri inmediyse TURMOB'un kendisi kullanilir
        eksik = {"kdv": {"e-arsiv-satis": 100, "turmob-satis": 360}}
        self.assertEqual(rapor._grup_toplami(eksik, "kdv", satis), 360)

    def test_alis_toplami_ortusen_ekranlari_bir_kez_sayar(self):
        kayit = {"kdv": {"turmob-alis": 2200, "e-fatura-alis": 2200, "e-arsiv-alis": 300,
                         "e-arsiv-interaktif": 300, "esmm-alis": 100, "e-fatura-satis": 999}}
        self.assertEqual(rapor._grup_toplami(kayit, "kdv", rapor.ALIS_EKRANLARI), 2600)

    def test_ozet_fatura_adedi_turmob_acilmayan_firmada_eksik_kalmaz(self):
        sonuclar = [
            self._sonuc("A", "e-arsiv-satis", durum="tamam", fatura_sayisi=5),
            self._sonuc("A", "gib-5000", durum="tamam", fatura_sayisi=5),
            self._sonuc("A", "e-fatura-satis", durum="tamam", fatura_sayisi=13),
            self._sonuc("A", "turmob-satis", durum="ekran acilmadi"),
            self._sonuc("A", "turmob-alis", durum="tamam", fatura_sayisi=22),
            self._sonuc("A", "e-fatura-alis", durum="tamam", fatura_sayisi=22),
        ]
        self.assertEqual(ozetle(sonuclar).fatura, 18 + 22)

    def test_rapor_dosyalari_ve_mutabakat(self):
        from openpyxl import load_workbook
        with tempfile.TemporaryDirectory() as d:
            klasor = Path(d)
            (klasor / "rapor.json").write_text(json.dumps({  # eski bicimde kayit
                "ESKI": {"firma": "ESKI", "donem": "", "durumlar": {"e-arsiv-alis": "tamam"},
                         "sayilar": {"e-arsiv-alis": 1}, "iptal": {}, "tevkifat": {}, "inmeyen": {},
                         "faturalar": {"e-arsiv-alis": [["X", "AAA2026000000009"]]},
                         "dosya": 2, "not": "", "son": ""}}), encoding="utf-8")
            sonuclar = [
                self._sonuc("A", "e-arsiv-alis", durum="tamam", fatura_sayisi=1,
                            faturalar=[["TURKCELL", "AAA2026000000001", 1200.0]], matrah=1000, kdv=200),
                self._sonuc("A", "e-arsiv-interaktif", durum="tamam", fatura_sayisi=2,
                            faturalar=[["TURKCELL", "AAA2026000000001", 1200.0],
                                       ["SHELL", "AAA2026000000004", 360.0]]),
                self._sonuc("B", "gib-5000", durum="hata: LookupError", **{"not": "menu yok"}),
            ]
            rapor.guncelle(klasor, sonuclar, ["C"], "e-arsiv-alis")
            wb = load_workbook(klasor / "rapor.xlsx")
            self.assertEqual(wb.sheetnames, ["Firma Durumu", "KDV Sonucu", "KDV Ödemesi", "KDV2", "SMM",
                                             rapor_excel.ARSIV_FARK_SEKMESI, "İndirilen Faturalar", "Dosyalar",
                                             "Hatalar ve Uyarılar"])
            mutabakat = {(r[0].value, r[1].value, r[4].value): r[6].value
                         for r in wb["İndirilen Faturalar"].iter_rows(min_row=2)}
            self.assertEqual(mutabakat[("A", "İnteraktif V.D.", "AAA2026000000004")],
                             "e-Arşiv'de YOK (İnteraktif'te var)")
            self.assertEqual(mutabakat[("A", "e-Arşiv Alış", "AAA2026000000001")], "iki ekranda da var")
            hatalar = [(r[0].value, r[2].value) for r in wb["Hatalar ve Uyarılar"].iter_rows(min_row=2)]
            self.assertIn(("B", "hata: LookupError"), hatalar)
            self.assertIn(("C", "bekliyor"), hatalar)
            # Firma Durumu'ndaki tutarlar sayi olarak yazilir (Excel'de toplanabilsin)
            basliklar = [c.value for c in wb["Firma Durumu"][1]]
            j = basliklar.index("Alış Matrah")
            degerler = {r[0].value: r[j].value for r in wb["Firma Durumu"].iter_rows(min_row=2)}
            self.assertEqual(degerler["A"], 1000)
            self.assertTrue((klasor / "rapor.csv").exists())
            self.assertFalse((klasor / "rapor.json.tmp").exists())

    def test_rapor_xlsx_kdv_sonucu_sayfasi(self):
        """KDV Sonucu sayfasi: satis - alis - onceki devreden = odenecek ya da sonraki doneme devreden."""
        from openpyxl import load_workbook
        from lucabot import rapor_excel

        def kayit(ad, satis, alis):
            return rapor._tamamla({"firma": ad, "donem": "01/09/2026-30/09/2026",
                                   "durumlar": {"e-arsiv-alis": "tamam"}, "sayilar": {"e-arsiv-alis": 3},
                                   "kdv": {"e-arsiv-satis": satis, "e-arsiv-alis": alis}})
        kayitlar = {"BIRLIK TIC": kayit("BIRLIK TIC", 1000, 300), "YILDIZ OTO": kayit("YILDIZ OTO", 1620, 5400),
                    "ZEYTIN LTD": kayit("ZEYTIN LTD", 800, 200), "BOS AS": kayit("BOS AS", 0, 0)}
        with tempfile.TemporaryDirectory() as d:
            yol = Path(d) / "rapor.xlsx"
            rapor_excel.yaz(yol, kayitlar, [rapor._satir(k) for k in kayitlar.values()],
                            devreden={"BIRLIK TICARET": 200, "YILDIZ OTOMOTIV": 5000})
            ws = load_workbook(yol)["KDV Sonucu"]
            basliklar = [c.value for c in ws[1]]
            self.assertEqual(basliklar[2:10], [
                "Satış KDV", "Alış KDV (KDV2 hariç)", "KDV2 (Tevkif Edilen KDV)", "Önceki Dönem Devreden KDV",
                "Ödenecek KDV (KDV2 hariç)", "Sonraki Döneme Devreden KDV (KDV2 hariç)",
                "Ödenecek KDV (KDV2 dahil)", "Sonraki Döneme Devreden KDV (KDV2 dahil)"])
            satir = {r[0].value: [c.value for c in r] for r in ws.iter_rows(min_row=2, max_row=5)}
            # tevkifat yoksa KDV2 haric ve dahil sonuclar aynidir
            self.assertEqual(satir["BIRLIK TIC"][2:10], [1000, 300, 0, 200, 500, 0, 500, 0])    # 1000-300-200 odenecek
            self.assertEqual(satir["YILDIZ OTO"][2:10], [1620, 5400, 0, 5000, 0, 8780, 0, 8780])  # sonraki doneme devreden
            self.assertEqual(satir["ZEYTIN LTD"][2:10], [800, 200, 0, None, 600, 0, 600, 0])    # devreden girilmemis: 0 sayildi
            self.assertIn("girilmemiş", satir["ZEYTIN LTD"][10])
            self.assertEqual(satir["BOS AS"][2:10], [None] * 8)                                  # KDV okunamadi
            self.assertIn("okunamadı", satir["BOS AS"][10])
            self.assertTrue(str(ws.cell(row=6, column=7).value).startswith("=SUBTOTAL(109,G2:G5"))

    def test_rapor_xlsx_kdv_sonucu_kdv2_ayri_sutunda_iki_sonuc(self):
        """Tevkifatli fatura KDV'si 100: 70 hemen indirilir, 30 KDV2. KDV2 ayri sutunda, odenecek iki sekilde."""
        from openpyxl import load_workbook
        from lucabot import rapor_excel
        donem = "01/10/2026-31/10/2026"
        tam = rapor._tamamla({"firma": "TEVK AS", "donem": donem, "durumlar": {"e-arsiv-alis": "tamam"},
                              "sayilar": {"e-arsiv-alis": 2}, "kdv": {"e-arsiv-satis": 500, "e-arsiv-alis": 100},
                              "tevkifat": {"e-arsiv-alis": 1}, "tevkifat_kdv": {"e-arsiv-alis": 30}})
        tahmini = rapor._tamamla({"firma": "ORAN YOK", "donem": donem, "durumlar": {"e-arsiv-alis": "tamam"},
                                  "sayilar": {"e-arsiv-alis": 1}, "kdv": {"e-arsiv-satis": 50, "e-arsiv-alis": 100},
                                  "tevkifat": {"e-arsiv-alis": 1}, "tevkifat_kdv": {"e-arsiv-alis": 100},
                                  "tevkifat_kdv_tahmini": {"e-arsiv-alis": True}})
        buyuk = rapor._tamamla({"firma": "TUTARSIZ", "donem": donem, "durumlar": {"e-arsiv-alis": "tamam"},
                                "sayilar": {"e-arsiv-alis": 1}, "kdv": {"e-arsiv-satis": 500, "e-arsiv-alis": 100},
                                "tevkifat": {"e-arsiv-alis": 1}, "tevkifat_kdv": {"e-arsiv-alis": 120}})
        kayitlar = {"TEVK AS": tam, "ORAN YOK": tahmini, "TUTARSIZ": buyuk}
        with tempfile.TemporaryDirectory() as d:
            yol = Path(d) / "rapor.xlsx"
            rapor_excel.yaz(yol, kayitlar, [rapor._satir(k) for k in kayitlar.values()], devreden={"TEVK AS": 20})
            ws = load_workbook(yol)["KDV Sonucu"]
            satir = {r[0].value: [c.value for c in r] for r in ws.iter_rows(min_row=2, max_row=4)}
            # satis 500, alis 100 (70 + KDV2 30), devreden 20: KDV2 haric 500-70-20 = 410, dahil 500-100-20 = 380
            self.assertEqual(satir["TEVK AS"][2:10], [500, 70, 30, 20, 410, 0, 380, 0])
            self.assertEqual(satir["TEVK AS"][10] or "", "")
            # oran okunamadi: KDV'nin tamami KDV2 sayilir (tahmini, notta yazar); satis 50 - 0 = 50 / 50 - 100 = -50
            self.assertEqual(satir["ORAN YOK"][2:10], [50, 0, 100, None, 50, 0, 0, 50])
            self.assertIn("KDV2 tahmini", satir["ORAN YOK"][10])
            # KDV2 alis KDV'sinden buyukse alis KDV'sini asmaz ve uyarilir
            self.assertEqual(satir["TUTARSIZ"][2:10], [500, 0, 120, None, 500, 0, 400, 0])
            self.assertIn("kontrol edin", satir["TUTARSIZ"][10])
            self.assertTrue(str(ws.cell(row=5, column=5).value).startswith("=SUBTOTAL(109,E2:E4"))

    def test_rapor_xlsx_ayri_sekmeler_kdv_odemesi_kdv2_smm_interaktif_var_earsiv_yok(self):
        from openpyxl import load_workbook
        d0 = tempfile.mkdtemp(prefix="sekme-")
        tev = Path(d0) / "tev"
        tev.mkdir()
        (tev / "tevkifatli.csv").write_text("Fatura Tarihi,Fatura Numarası\n05/10/2026,TEV2026000000001\n", encoding="utf-8")
        ortak = ["ORTAK", "AAA2026000000001", 100.0]
        kayit = rapor._tamamla({
            "firma": "ODEYEN LTD", "donem": "01/10/2026-31/10/2026",
            "durumlar": {"e-arsiv-alis": "tamam", "e-arsiv-interaktif": "tamam", "esmm-alis": "tamam"},
            "sayilar": {"e-arsiv-alis": 1, "e-arsiv-interaktif": 3, "esmm-alis": 2},
            "kdv": {"e-arsiv-satis": 5000, "e-arsiv-alis": 1000}, "matrah": {"esmm-alis": 800},
            "tevkifat": {"e-arsiv-alis": 1}, "tevkifat_kdv": {"e-arsiv-alis": 150}, "klasorler": {"e-arsiv-alis": str(tev)},
            "faturalar": {"e-arsiv-alis": [ortak],
                          "e-arsiv-interaktif": [ortak, ["KUCUK", "AAA2026000000002", 1500.0], ["BUYUK", "AAA2026000000003", 53000.0]]}})
        sakin = rapor._tamamla({"firma": "SAKIN AS", "donem": "01/10/2026-31/10/2026", "durumlar": {"e-arsiv-alis": "tamam"},
                                "sayilar": {"e-arsiv-alis": 1}, "kdv": {"e-arsiv-satis": 100, "e-arsiv-alis": 900}})
        kayitlar = {"ODEYEN LTD": kayit, "SAKIN AS": sakin}
        yol = Path(d0) / "rapor.xlsx"
        rapor_excel.yaz(yol, kayitlar, [rapor._satir(k) for k in kayitlar.values()], devreden={})
        wb = load_workbook(yol)
        self.assertEqual(wb.sheetnames[:6], ["Firma Durumu", "KDV Sonucu", "KDV Ödemesi", "KDV2", "SMM",
                                              "İnteraktif var, e-Arşiv yok"])
        self.assertNotIn("Özet", wb.sheetnames)
        satirlar = lambda ad: [[c.value for c in r] for r in wb[ad].iter_rows(min_row=2)]
        # KDV 1000, tevkif edilen (KDV2) 150: hemen indirilen 850; odeme KDV2 haric 5000-850 = 4150, dahil 5000-1000 = 4000
        self.assertEqual(satirlar("KDV Ödemesi"),
                         [["ODEYEN LTD", "01/10/2026-31/10/2026", 5000, 850, 150, None, 4150, 4000]])   # SAKIN AS odeme cikmaz
        kdv2 = satirlar("KDV2")
        self.assertEqual((kdv2[0][0], kdv2[0][2], kdv2[0][3]), ("ODEYEN LTD", 1, 150))
        self.assertIn("TEV2026000000001", kdv2[0][5])
        self.assertEqual([(r[0], r[2], r[3]) for r in satirlar("SMM")], [("ODEYEN LTD", 2, 800)])
        fark = satirlar("İnteraktif var, e-Arşiv yok")
        self.assertEqual(sorted(r[4] for r in fark), ["AAA2026000000002", "AAA2026000000003"])    # Excel'de tutar siniri yok

    def test_excel_indirilmediyse_onceki_tutarlar_korunur(self):
        """15/10'da Excel'li sorgu, 24/10'da yalniz XML: matrah/KDV/tevkifat sifirlanmaz; adetler guncellenir."""
        with tempfile.TemporaryDirectory() as d:
            klasor = Path(d)
            ilk = self._sonuc("A", "e-arsiv-alis", durum="tamam", fatura_sayisi=3, matrah=1000, kdv=200,
                              tevkifat=1, tevkifat_kdv=50)
            rapor.guncelle(klasor, [ilk], [], "e-arsiv-alis")
            ikinci = self._sonuc("A", "e-arsiv-alis", durum="tamam", fatura_sayisi=5)  # matrah/kdv yok
            ikinci["excel_atlandi"] = True
            rapor.guncelle(klasor, [ikinci], [], "e-arsiv-alis")
            k = json.loads((klasor / "rapor.json").read_text(encoding="utf-8"))["A"]
            self.assertEqual(k["sayilar"]["e-arsiv-alis"], 5)            # adet yeni sorgudan
            self.assertEqual((k["matrah"]["e-arsiv-alis"], k["kdv"]["e-arsiv-alis"]), (1000, 200))  # tutar eski
            self.assertEqual(k["tevkifat"]["e-arsiv-alis"], 1)
            # Excel'siz sorgu bir ekranin ilk kaydiysa sifir yazilir (korunacak bir sey yok)
            ucuncu = self._sonuc("B", "e-arsiv-alis", durum="tamam", fatura_sayisi=2)
            ucuncu["excel_atlandi"] = True
            rapor.guncelle(klasor, [ucuncu], [], "e-arsiv-alis")
            b = json.loads((klasor / "rapor.json").read_text(encoding="utf-8"))["B"]
            self.assertEqual(b["matrah"]["e-arsiv-alis"], 0)

    def test_guncellenme_bugunku_tarihi_tasir(self):
        """rapor.guncelle() her ekran icin 'bugun islendi mi' kontrolune yarayan tarihi yazar."""
        bugun = date.today().strftime("%d/%m/%Y")
        with tempfile.TemporaryDirectory() as d:
            klasor = Path(d)
            rapor.guncelle(klasor, [self._sonuc("A", "e-arsiv-alis", durum="tamam")], [], "e-arsiv-alis")
            kayitlar = json.loads((klasor / "rapor.json").read_text(encoding="utf-8"))
            self.assertTrue(kayitlar["A"]["guncellenme"]["e-arsiv-alis"].startswith(bugun))

    def test_gib5000_tevkifati_alisa_sayilmaz(self):
        """GIB 5000/30000 satis ekranidir; oradaki 'tevkifat' ibaresi KDV2'yi ilgilendirmez,
        Tevkifatli Alis sayisina/aksiyonuna karismamali (bkz. TEVKIFAT_EKRANLARI)."""
        with tempfile.TemporaryDirectory() as d:
            klasor = Path(d)
            rapor.guncelle(klasor, [self._sonuc("A", "gib-5000", durum="tamam",
                                                 fatura_sayisi=5, tevkifat=5)], [], "gib-5000")
            kayitlar = json.loads((klasor / "rapor.json").read_text(encoding="utf-8"))
            self.assertEqual(kayitlar["A"]["tevkifat"]["gib-5000"], 0)
            isler = rapor._aksiyon(kayitlar["A"])
            self.assertFalse(any("TEVKIFAT" in i for i in isler))

    def test_beyanname_takip_env_yaz_korur_ve_gunceller(self):
        from lucabot import beyanname_takip as bt
        with tempfile.TemporaryDirectory() as d:
            yol = Path(d) / "ayarlar.env"
            yol.write_text("# yorum\nWEB_SIFRE=eski\nBILINMEYEN=kalsin\nTOPLAYICI=ornek\n", encoding="utf-8")
            bt.env_yaz(yol, {"WEB_SIFRE": "yeni1234", "PORT": "9000"})
            metin = yol.read_text(encoding="utf-8")
            self.assertIn("# yorum", metin)
            self.assertIn("BILINMEYEN=kalsin", metin)
            self.assertEqual(bt.env_oku(yol), {"WEB_SIFRE": "yeni1234", "BILINMEYEN": "kalsin", "TOPLAYICI": "ornek", "PORT": "9000"})
            self.assertEqual(bt.env_oku(Path(d) / "yok.env"), {})

    def test_beyanname_takip_env_hazirla_luca_ve_smtp(self):
        from lucabot import beyanname_takip as bt
        with tempfile.TemporaryDirectory() as d:
            k = Path(d)
            ana = {"uye_no": "123", "kullanici_adi": "kul", "parola": "p&%!", "dogrulama_anahtari": "ABC",
                   "smtp": {"sunucu": "smtp.x.com", "port": 465, "kullanici": "a@x.com", "sifre": "s", "gonderen": ""}}
            form = {"WEB_SIFRE": "sifre12", "PORT": "8765", "LUCA_GIB_GUN": "31", "MAIL_ALICI": "m@x.com", "RESEND_API_KEY": "",
                    "TELEGRAM_TOKEN": "", "TELEGRAM_CHAT_ID": "", "luca_ayarlardan": True}
            bt.env_hazirla(k, form, ana)
            e = bt.env_oku(bt.env_yolu(k))
            self.assertEqual((e["LUCA_HESAPLAR"], e["LUCA_OFIS_KULLANICI"], e["LUCA_OFIS_PAROLA"], e["TOPLAYICI"]), ("ofis", "kul", "p&%!", "luca"))
            self.assertEqual((e["SMTP_HOST"], e["SMTP_PORT"], e["SMTP_KULLANICI"], e["MAIL_GONDEREN"]), ("smtp.x.com", "465", "a@x.com", "a@x.com"))
            self.assertEqual(len(e["WEB_GIZLI"]), 40)
            gizli = e["WEB_GIZLI"]
            form["RESEND_API_KEY"] = "re_abc"        # Resend varken smtp eklenmez; gizli anahtar sabit kalir; 2 hesap korunur
            bt.env_yaz(bt.env_yolu(k), {"LUCA_HESAPLAR": "ofis,isletme", "SMTP_KULLANICI": ""})
            bt.env_hazirla(k, form, ana)
            e = bt.env_oku(bt.env_yolu(k))
            self.assertEqual((e["WEB_GIZLI"], e["LUCA_HESAPLAR"], e["RESEND_API_KEY"]), (gizli, "ofis,isletme", "re_abc"))

    def test_hesaplar_ofis_ve_isletme(self):
        from lucabot import hesaplar
        a = {"uye_no": "1", "kullanici_adi": "o", "parola": "p", "dogrulama_anahtari": "ANA", "baska": 7,
             "ikinci_hesap": {"etkin": True, "ad": "İşletme", "uye_no": "2", "kullanici_adi": "i", "parola": "q"}}
        liste = hesaplar.hesaplar(a)
        self.assertEqual([ad for ad, _ in liste], ["ofis", "isletme"])
        ofis, isletme = liste[0][1], liste[1][1]
        self.assertEqual((ofis["kullanici_adi"], ofis["dogrulama_anahtari"]), ("o", "ANA"))
        self.assertEqual((isletme["kullanici_adi"], isletme["parola"], isletme["dogrulama_anahtari"], isletme["baska"]), ("i", "q", "", 7))
        self.assertEqual([ad for ad, _ in hesaplar.hesaplar(a, "ofis")], ["ofis"])
        self.assertEqual([ad for ad, _ in hesaplar.hesaplar(a, "İşletme")], ["isletme"])
        self.assertEqual(a["kullanici_adi"], "o")                                  # ana ayar bozulmaz
        kapali = dict(a, ikinci_hesap=dict(a["ikinci_hesap"], etkin=False))
        self.assertEqual([ad for ad, _ in hesaplar.hesaplar(kapali)], ["ofis"])
        with self.assertRaises(ValueError):
            hesaplar.hesaplar(kapali, "isletme")
        eksik = dict(a, ikinci_hesap={"etkin": True, "uye_no": "2"})
        self.assertTrue(hesaplar.ikinci_hesap_eksik_mi(eksik))
        self.assertEqual([ad for ad, _ in hesaplar.hesaplar(eksik)], ["ofis"])
        self.assertEqual((hesaplar.profil_eki(0), hesaplar.profil_eki(1)), ("", "hesap2"))

    def test_uc_sahip_ali_ve_gurbetci_kapsami_hesap_ve_firma_suzgeci(self):
        """Adem Yilmaz (ofis) / Ali Karaahmet (isletme, '1' ile BASLAMAYAN) / Adem Gurbetci (isletme, '1' ile baslayan)."""
        from lucabot import firma_listesi, hesaplar
        a = {"uye_no": "1", "kullanici_adi": "o", "parola": "p",
             "ikinci_hesap": {"etkin": True, "ad": "İşletme", "uye_no": "2", "kullanici_adi": "i", "parola": "q"}}
        ali, gurbetci = hesaplar.hesaplar(a, "ali"), hesaplar.hesaplar(a, "gurbetci")
        self.assertEqual([(ad, x.get("firma_onek")) for ad, x in ali], [("isletme", "!1")])
        self.assertEqual([(ad, x.get("firma_onek")) for ad, x in gurbetci], [("isletme", "1")])
        self.assertEqual(ali[0][1]["kullanici_adi"], "i")                                        # giris bilgisi isletme hesabininki
        self.assertNotIn("firma_onek", hesaplar.hesaplar(a, "isletme")[0][1])                    # eski "isletme": tum isletme firmalari
        self.assertNotIn("firma_onek", hesaplar.hesaplar(a, "hepsi")[0][1])
        with self.assertRaises(ValueError):                                                      # isletme hesabi kapaliysa Ali / Gurbetci secilemez
            hesaplar.hesaplar({"uye_no": "1", "kullanici_adi": "o", "parola": "p"}, "gurbetci")
        self.assertEqual((hesaplar.gorunen_ad("ofis"), hesaplar.gorunen_ad("gurbetci")), (hesaplar.gorunen_ad("ofis"), "Adem Gürbetçi"))
        self.assertEqual(hesaplar.sahip_adi("isletme", "1BURHANETT"), "Adem Gürbetçi")
        self.assertEqual(hesaplar.sahip_adi("isletme", "ADEM ÜTÜ"), hesaplar.gorunen_ad("isletme"))
        self.assertEqual(hesaplar.sahip_adi("ofis", "1 FIRMA"), hesaplar.gorunen_ad("ofis"))     # ofiste "1" firmasi hala Adem Yilmaz'in
        firmalar = ["1BURHANETT", "1DOĞUKANET", "ADEM ÜTÜ", "BEKİRTEZCA"]
        s = firma_listesi.firmalari_suz(firmalar, ali[0][1])
        self.assertEqual(s.firmalar, ["ADEM ÜTÜ", "BEKİRTEZCA"])                                  # Ali: "1" ile baslayanlar haric
        s = firma_listesi.firmalari_suz(firmalar, gurbetci[0][1])
        self.assertEqual(s.firmalar, ["1BURHANETT", "1DOĞUKANET"])                                # Gurbetci: yalniz "1" ile baslayanlar
        self.assertEqual(firma_listesi.firmalari_suz(firmalar, {}).firmalar, firmalar)            # kapsam yok: hepsi
        self.assertFalse(firma_listesi.firmalari_suz(["ADEM ÜTÜ"], gurbetci[0][1]).firmalar)      # uyan firma yok

    def test_beyanname_takip_isletme_hesabi_aktarilir(self):
        from lucabot import beyanname_takip as bt
        with tempfile.TemporaryDirectory() as d:
            ana = {"uye_no": "1", "kullanici_adi": "o", "parola": "p",
                   "ikinci_hesap": {"etkin": True, "uye_no": "2", "kullanici_adi": "i", "parola": "q", "dogrulama_anahtari": "K2"}}
            form = {"WEB_SIFRE": "sifre12", "PORT": "8765", "LUCA_GIB_GUN": "31", "luca_ayarlardan": True}
            bt.env_hazirla(Path(d), form, ana)
            e = bt.env_oku(bt.env_yolu(Path(d)))
            self.assertEqual((e["LUCA_HESAPLAR"], e["LUCA_ISLETME_KULLANICI"], e["LUCA_ISLETME_DOGRULAMA_ANAHTARI"]), ("ofis,isletme", "i", "K2"))

    def test_beyanname_takip_kapsam_secimi_hesap_ve_firma_oneki(self):
        from lucabot import beyanname_takip as bt
        iki = {"uye_no": "1", "kullanici_adi": "o", "parola": "p",
               "ikinci_hesap": {"etkin": True, "uye_no": "2", "kullanici_adi": "i", "parola": "q"},
               "mail_yonlendirme": [{"ad": "Gurbetçi Adem", "firma_on_eki": "1", "alici": "g@x.com"}]}
        bir = {"uye_no": "1", "kullanici_adi": "o", "parola": "p"}
        self.assertEqual([k for k, _ in bt.kapsam_etiketleri(iki)], ["toplu", "ofis", "isletme", "bir"])
        self.assertEqual([k for k, _ in bt.kapsam_etiketleri(bir)], ["ofis"])                     # isletme hesabi yoksa yalniz ofis
        etiket = dict(bt.kapsam_etiketleri(iki))
        self.assertIn("1\" ile başlayanlar hariç", etiket["isletme"])
        self.assertIn("1\" ile başlayanlar", etiket["bir"])
        with tempfile.TemporaryDirectory() as d:
            form = {"WEB_SIFRE": "sifre12", "PORT": "8765", "LUCA_GIB_GUN": "31", "luca_ayarlardan": True}
            for kod, hesap, onek in (("isletme", "isletme", "isletme:!1"), ("bir", "isletme", "isletme:1"), ("ofis", "ofis", ""),
                                     ("toplu", "ofis,isletme", "")):
                bt.env_hazirla(Path(d), dict(form, KAPSAM=kod), iki)
                e = bt.env_oku(bt.env_yolu(Path(d)))
                self.assertEqual((e["LUCA_HESAPLAR"], e.get("LUCA_FIRMA_ONEK", "")), (hesap, onek), kod)
                self.assertEqual(bt.kapsam_kodu(e), kod)                                           # yazilan kapsam geri okunur
                self.assertEqual(bt.varsayilan_form(Path(d), iki)["KAPSAM"], kod)
            # Luca penceresi HER ZAMAN gorunur: eskiden "arka plan" yazilmis olsa bile 0'a doner
            bt.env_yaz(bt.env_yolu(Path(d)), {"LUCA_ARKA_PLAN": "1"})
            bt.env_hazirla(Path(d), dict(form, KAPSAM="toplu"), iki)
            self.assertEqual(bt.env_oku(bt.env_yolu(Path(d)))["LUCA_ARKA_PLAN"], "0")
            self.assertEqual(bt.kapsam_kodu({}), "ofis")
            self.assertEqual(bt.kapsam_kodu({"LUCA_HESAPLAR": "ofis,isletme"}), "toplu")

    def test_beyanname_takip_1_ile_baslayanlar_epostasi_ve_tek_sefer_ayarlari(self):
        from lucabot import beyanname_takip as bt
        ana = {"uye_no": "1", "kullanici_adi": "o", "parola": "p",
               "mail_yonlendirme": [{"ad": "Gurbetçi Adem", "firma_on_eki": "1", "alici": "gurbetci@x.com"}]}
        self.assertEqual(bt.birli_alicilari(ana), "gurbetci@x.com")                              # mevcut mail-yonlendirme kuralindan
        self.assertEqual(bt.birli_alicilari({"uye_no": "1", "mail_yonlendirme": [{"ad": "x", "firma_on_eki": "A", "alici": "a@x.com"}]}), "")
        with tempfile.TemporaryDirectory() as d:
            f = bt.varsayilan_form(Path(d), ana)
            self.assertEqual((f["MAIL_ALICI_BIR"], f["TEK_SEFER"], f["OZET_GONDER"]), ("gurbetci@x.com", True, False))
            form = {"WEB_SIFRE": "sifre12", "PORT": "8765", "LUCA_GIB_GUN": "31", "luca_ayarlardan": True,
                    "MAIL_ALICI_BIR": "yeni@x.com", "TEK_SEFER": False, "OZET_GONDER": True}
            bt.env_hazirla(Path(d), form, ana)
            e = bt.env_oku(bt.env_yolu(Path(d)))
            self.assertEqual((e["MAIL_ALICI_BIR"], e["BEYANNAME_TEK_SEFER"], e["BEYANNAME_OZET_GONDER"]), ("yeni@x.com", "0", "1"))
            f = bt.varsayilan_form(Path(d), ana)
            self.assertEqual((f["MAIL_ALICI_BIR"], f["TEK_SEFER"], f["OZET_GONDER"]), ("yeni@x.com", False, True))
            bt.env_hazirla(Path(d), dict(form, MAIL_ALICI_BIR=""), ana)                          # bilerek bos birakildi: yonlendirme yok
            self.assertEqual(bt.varsayilan_form(Path(d), ana)["MAIL_ALICI_BIR"], "")

    def test_beyanname_takip_tarama_bitti(self):
        from lucabot import beyanname_takip as bt
        d = {"son_toplama": {"zaman": "T1", "ok": True, "mukellef": 5, "beyanname": 9}, "son_rapor": {"zaman": "R1", "ok": True, "mesaj": "3 e-posta gönderildi"},
             "rapor_suruyor": False}
        self.assertEqual(bt.tarama_bitti(d, "T1", "R1", False), (False, False, ""))                       # zaman degismedi: suruyor
        self.assertEqual(bt.tarama_bitti(d, "T0", "R1", False), (True, True, "5 mükellef, 9 beyanname okundu"))
        self.assertEqual(bt.tarama_bitti(d, "T0", "R1", True), (False, False, ""))                        # ozet modu: rapor henuz bitmedi
        self.assertEqual(bt.tarama_bitti(dict(d, rapor_suruyor=True), "T0", "R0", True), (False, False, ""))
        self.assertEqual(bt.tarama_bitti(d, "T0", "R0", True), (True, True, "3 e-posta gönderildi"))
        hata = {"son_toplama": {"zaman": "T2", "ok": False, "hata": "RuntimeError: giris"}}
        bitti, ok, mesaj = bt.tarama_bitti(hata, "T1", None, False)
        self.assertEqual((bitti, ok), (True, False))
        self.assertIn("giris", mesaj)

    def test_tarayici_arka_plan_pencereyi_ekran_disinda_acar(self):
        from lucabot import ortak, tarayici
        eski = ortak.AYAR.get("tarayici_arka_plan")
        try:
            ortak.AYAR["tarayici_arka_plan"] = True
            args = tarayici._pencere_argumanlari()
            self.assertIn("--window-position=-32000,-32000", args)
            self.assertNotIn("--start-maximized", args)
            ortak.AYAR["tarayici_arka_plan"] = False
            self.assertEqual(tarayici._pencere_argumanlari(), ["--start-maximized"])
        finally:
            ortak.AYAR["tarayici_arka_plan"] = eski

    def test_beyanname_takip_form_dogrulama(self):
        from lucabot import beyanname_takip as bt
        self.assertEqual(bt.dogrula({"WEB_SIFRE": "abcd", "PORT": "8765", "LUCA_GIB_GUN": "31"}), [])
        self.assertEqual(len(bt.dogrula({"WEB_SIFRE": "ab", "PORT": "80", "LUCA_GIB_GUN": "40"})), 3)
        self.assertEqual(len(bt.dogrula({"WEB_SIFRE": "abcd", "PORT": "x", "LUCA_GIB_GUN": ""})), 2)

    def test_eposta_gonder_ozel_ayarlari(self):
        """Fatura disi ozet (Defter Beyan) ayni mail ayarlarini kullanir; sebepler gunluge yazilir."""
        log = []
        eski = (eposta._outlook_ile_gonder, eposta._smtp_ile_gonder)
        cagrilar = []
        eposta._outlook_ile_gonder = lambda al, konu, govde, ek, gonder_mi, bildir: cagrilar.append(("outlook", al, konu, gonder_mi)) or True
        eposta._smtp_ile_gonder = lambda ayar, al, konu, govde, ek, bildir: cagrilar.append(("smtp", al, konu)) or True
        try:
            self.assertFalse(eposta.gonder_ozel({"mail_gonder": False}, "k", "g", None, log.append))
            self.assertIn("mail_gonder kapali", log[-1])
            self.assertFalse(eposta.gonder_ozel({"mail_yontemi": "smtp"}, "k", "g", None, log.append))   # otomatik kapali
            self.assertFalse(eposta.gonder_ozel({"mail_yontemi": "smtp", "mail_otomatik_gonder": True}, "k", "g", None, log.append))
            self.assertIn("mail_alici bos", log[-1])
            self.assertTrue(eposta.gonder_ozel({}, "konu", "govde", None, log.append))       # varsayilan: outlook, dogrudan gonder
            self.assertEqual(cagrilar[-1], ("outlook", [], "konu", True))
            self.assertTrue(eposta.gonder_ozel({"mail_yontemi": "smtp", "mail_otomatik_gonder": True, "mail_alici": "a@b.com; c@d.com"},
                                               "konu2", "govde", None, log.append))
            self.assertEqual(cagrilar[-1], ("smtp", ["a@b.com", "c@d.com"], "konu2"))
        finally:
            eposta._outlook_ile_gonder, eposta._smtp_ile_gonder = eski

    def test_eposta_yonlendirme_1_ile_baslayan_firmalar_ayri_aliciya(self):
        import tempfile
        from pathlib import Path
        from openpyxl import load_workbook
        klasor = Path(tempfile.mkdtemp(prefix="mail-yon-"))
        sonuclar = [self._sonuc("1ALI SIM", "e-arsiv-alis", durum="tamam", fatura_sayisi=2, tevkifat=1),
                    self._sonuc("1 BAYBARS", "e-arsiv-alis", durum="hata: X", fatura_sayisi=0),
                    self._sonuc("AKIN", "e-arsiv-alis", durum="tamam", fatura_sayisi=5)]
        rapor.guncelle(klasor, sonuclar, [], "e-arsiv-alis")
        gonderilen = []

        def sahte(al, konu, govde, ek, gonder_mi, bildir):
            firmalar = set()
            if ek:
                ws = load_workbook(str(ek)).worksheets[0]
                firmalar = {str(r[0]) for r in ws.iter_rows(values_only=True) if r and r[0]}
            gonderilen.append((al, konu, govde, firmalar))
            return True
        eski = eposta._outlook_ile_gonder
        eposta._outlook_ile_gonder = sahte
        ayar = {"mail_alici": "ben@x.com", "mail_yonlendirme": [
            {"ad": "Ali", "firma_on_eki": "1", "alici": "ali@x.com"}]}
        try:
            self.assertTrue(eposta.gonder(ayar, klasor, sonuclar, lambda m: None, "01/10/2026-17/11/2026"))
        finally:
            eposta._outlook_ile_gonder = eski
        self.assertEqual([g[0] for g in gonderilen], [["ali@x.com"], ["ben@x.com"]])
        ali, ben = gonderilen
        self.assertIn("1ALI SIM", ali[2]); self.assertIn("1 BAYBARS", ali[2]); self.assertNotIn("AKIN", ali[2])
        self.assertIn("2 firma, 2 ekran", ali[2])
        self.assertIn("1 firma, 1 ekran", ben[2]); self.assertNotIn("1ALI SIM", ben[2]); self.assertNotIn("1 BAYBARS", ben[2])
        self.assertTrue(any("1ALI SIM" in f for f in ali[3]) and not any("AKIN" in f for f in ali[3]), ali[3])
        self.assertTrue(any("AKIN" in f for f in ben[3]) and not any("1ALI" in f for f in ben[3]), ben[3])
        # ana e-posta cikarilmayacaksa ikisi de tum firmalari alir
        gonderilen.clear()
        eposta._outlook_ile_gonder = sahte
        try:
            eposta.gonder(dict(ayar, mail_yonlendirme=[dict(ayar["mail_yonlendirme"][0], ana_maildan_cikar=False)]),
                          klasor, sonuclar, lambda m: None)
        finally:
            eposta._outlook_ile_gonder = eski
        self.assertIn("1ALI SIM", gonderilen[1][2])
        # yalniz yonlendirilen firmalar calistiysa ana e-posta gitmez
        gonderilen.clear()
        eposta._outlook_ile_gonder = sahte
        try:
            eposta.gonder(ayar, klasor, sonuclar[:2], lambda m: None)
        finally:
            eposta._outlook_ile_gonder = eski
        self.assertEqual([g[0] for g in gonderilen], [["ali@x.com"]])

    def test_eposta_yonlendirme_dosyadan_okunur(self):
        import os
        import tempfile
        from pathlib import Path
        klasor = Path(tempfile.mkdtemp(prefix="mail-yon-d-"))
        (klasor / "mail-yonlendirme.json").write_text(
            '[{"ad": "A", "firma_on_eki": "1", "alici": "a@x.com;b@x.com", "ana_maildan_cikar": true}]', encoding="utf-8")
        eski = os.environ.get("LUCA_BOT_AYAR")
        os.environ["LUCA_BOT_AYAR"] = str(klasor / "ayarlar.json")
        try:
            kurallar = eposta.yonlendirmeler({})
        finally:
            os.environ.pop("LUCA_BOT_AYAR") if eski is None else os.environ.__setitem__("LUCA_BOT_AYAR", eski)
        self.assertEqual(kurallar, [{"ad": "A", "on_ekler": ["1"], "alicilar": ["a@x.com", "b@x.com"], "ana_maildan_cikar": True}])
        self.assertEqual(eposta.yonlendirmeler({"mail_yonlendirme": [{"firma_on_eki": "2", "alici": "z@x.com"}]})[0]["on_ekler"], ["2"])

    def test_eposta_firma_durumu_ve_hatali_liste(self):
        sonuclar = [self._sonuc("A", "e-arsiv-alis", durum="tamam", fatura_sayisi=3),
                    self._sonuc("A", "e-arsiv-satis", durum="fatura yok"),
                    self._sonuc("B", "e-fatura-alis", durum="hata: TimeoutError", **{"not": "zaman asimi"}),
                    self._sonuc("C", "gib-5000", durum="tamam", fatura_sayisi=4, indirilemeyen=2)]
        self.assertEqual(eposta.firma_sayilari(sonuclar), (3, 1, 2))
        liste = eposta.sorunlu_ekranlar(sonuclar)
        self.assertEqual([(f, e) for f, e, _ in liste], [("B", "e-Fatura Alış Faturaları"), ("C", "GİB 5000/30000")])
        self.assertIn("zaman asimi", liste[0][2])
        self.assertIn("2 fatura inmedi", liste[1][2])
        metin, _ = eposta.ozet_metni(sonuclar, "01/08/2026-31/08/2026", {"denenen": 3, "duzelen": 1})
        self.assertIn("FIRMA DURUMU: 1 firma sorunsuz, 2 firmada hata", metin)
        self.assertIn("TEKRAR SORGULANMASI GEREKEN EKRANLAR - 2 ekran", metin)
        self.assertIn("Otomatik ikinci tur: 3 ekran tekrar sorgulandi, 1 tanesi duzeldi", metin)
        temiz, _ = eposta.ozet_metni([self._sonuc("A", "e-arsiv-alis", durum="tamam", fatura_sayisi=1)])
        self.assertNotIn("TEKRAR SORGULANMASI", temiz)

    def test_tekrar_istegi_hatali_ekranlari_secer(self):
        from lucabot.calisma import tekrar_istegi
        kayitlar = {
            "A": {"durumlar": {"e-arsiv-alis": "hata: X", "e-arsiv-satis": "tamam", "gib-5000": "ekran acilmadi"},
                  "inmeyen": {}},
            "B": {"durumlar": {"e-fatura-alis": "tamam", "esmm-alis": "tamam"}, "inmeyen": {"e-fatura-alis": 3}},
            "C": {"durumlar": {"e-arsiv-alis": "dosya inmedi"}},
            "D": {"durumlar": {"e-arsiv-alis": "tamam"}}}
        istek = tekrar_istegi(kayitlar, ["A", "B", "D", "YOK"],
                              ["e-arsiv-alis", "e-arsiv-satis", "gib-5000", "e-fatura-alis", "esmm-alis"])
        # C bu calismada islenmedi; ekran acilmadi tekrarlanmaz; B'de kaynaktan inmeyen faturalar var
        self.assertEqual(istek, {"A": ["e-arsiv-alis"], "B": ["e-fatura-alis"]})

    def test_eposta_metni(self):
        sonuclar = [self._sonuc("A", "e-arsiv-alis", durum="tamam", fatura_sayisi=3, tevkifat=2),
                    self._sonuc("B", "esmm-alis", durum="tamam", fatura_sayisi=1)]
        metin, uyari = eposta.ozet_metni(sonuclar, "01/08/2026-31/08/2026")
        self.assertTrue(uyari)
        self.assertIn("TEVKIFATLI ALIS", metin)
        self.assertIn("e-SMM ALIS", metin)
        self.assertNotIn("*", metin)


class FaturaKariTestleri(unittest.TestCase):
    def test_satis_alis_mukerrer_sayilmaz(self):
        kayit = {"matrah": {"turmob-alis": 400, "e-fatura-alis": 400,
                            "e-arsiv-alis": 100, "e-arsiv-interaktif": 100,
                            "e-arsiv-satis": 1000, "gib-5000": 1000,
                            "e-fatura-satis": 500}}
        self.assertEqual(rapor.fatura_kari(kayit),
                         {"satis": 1500, "alis": 500, "fark": 1000})

    def test_bos_kayit(self):
        self.assertEqual(rapor.fatura_kari({}), {"satis": 0, "alis": 0, "fark": 0})


class KarZararOzetTestleri(unittest.TestCase):
    EYLUL = {"donem": "01/09/2026-30/09/2026",
             "matrah": {"e-arsiv-satis": 1000, "gib-5000": 1000, "e-fatura-alis": 300, "turmob-alis": 300},
             "durumlar": {"e-arsiv-satis": "tamam", "e-fatura-alis": "tamam"}}

    def test_donem_coz(self):
        from lucabot.kar_zarar_ozet import donem_coz
        self.assertEqual(donem_coz("01/01/2026-31/08/2026"), (date(2026, 1, 1), date(2026, 8, 31)))
        self.assertIsNone(donem_coz("bozuk"))
        self.assertIsNone(donem_coz("01/01/2026"))

    def test_fatura_donemi_sonrasiysa_kara_eklenir(self):
        from lucabot import kar_zarar_ozet as ko
        sonuclar = [{"firma": "A LTD", "kar": 100000.0, "kaynak": "Luca (Mizan)"},
                    {"firma": "B LTD", "kar": -5000.0, "kaynak": "Defter Beyan"},
                    {"firma": "C LTD", "kar": None, "hata": "HATA: x"},
                    {"firma": "D LTD", "kar": 7.0}]
        kayitlar = {"a ltd": self.EYLUL, "B LTD": dict(self.EYLUL, donem="01/08/2026-31/08/2026")}
        satirlar = ko.satirlar(sonuclar, kayitlar, date(2026, 8, 31))
        self.assertEqual([s["firma"] for s in satirlar], ["A LTD", "D LTD", "B LTD", "C LTD"])
        a = satirlar[0]
        self.assertEqual((a["fatura_satis"], a["fatura_alis"], a["kar_dahil"]), (1000, 300, 100700.0))
        self.assertEqual(ko.ozet_cumlesi(a),
                         "100.000 TL kâr; 01/09/2026-30/09/2026 faturaları dahil edilince 100.700 TL kâr")
        self.assertIn("fatura indirilmemiş", satirlar[1]["fatura_not"])
        self.assertIsNone(satirlar[1]["kar_dahil"])
        self.assertIn("çakışıyor", satirlar[2]["fatura_not"])  # ayni ay iki kez sayilmaz
        self.assertIsNone(satirlar[2]["kar_dahil"])
        self.assertEqual(ko.ozet_cumlesi(satirlar[3]), "HATA: x")

    def test_eksik_ekran_notu_ve_zarar(self):
        from lucabot import kar_zarar_ozet as ko
        k = dict(self.EYLUL, durumlar={"e-arsiv-satis": "tamam", "e-fatura-alis": "hata: x"})
        s = ko.satirlar([{"firma": "A", "kar": -50.0}], {"A": k}, date(2026, 8, 31))[0]
        self.assertEqual(s["kar_dahil"], 650.0)
        self.assertIn("eksik", s["fatura_not"])
        s2 = ko.satirlar([{"firma": "A", "kar": -2000.0}], {"A": self.EYLUL}, date(2026, 8, 31))[0]
        self.assertEqual(ko.ozet_cumlesi(s2).split("; ")[1].split("edilince ")[1], "1.300 TL zarar")


    def test_donemler_ve_toplamlar(self):
        from lucabot import kar_zarar_ozet as ko
        ekim = {"A": {"donem": "01/10/2026-31/10/2026"}}
        donemler = {"01/09/2026-30/09/2026": {"A": self.EYLUL, "B": self.EYLUL}, "01/10/2026-31/10/2026": ekim,
                    "bozuk": {"A": {}}, "01/08/2026-31/08/2026": {}}
        self.assertEqual(ko.fatura_donemleri(donemler),
                         [("01/09/2026-30/09/2026", 2), ("01/10/2026-31/10/2026", 1)])
        self.assertEqual(ko.fatura_donemleri({}), [])
        self.assertEqual(ko.donem_adi("01/09/2026-30/09/2026"), "Eylül 2026")
        self.assertEqual(ko.donem_adi("01/09/2026-15/10/2026"), "01/09/2026 – 15/10/2026")
        s = ko.satirlar([{"firma": "A", "kar": 100.0}, {"firma": "Z", "kar": -50.0}, {"firma": "H", "kar": None}],
                        {"A": self.EYLUL}, date(2026, 8, 31))
        self.assertEqual(ko.toplamlar(s), {"firma": 2, "kar": 50.0, "dahil": 750.0, "fatura_firma": 1})

    def test_rapor_donem_gecmisi(self):
        with tempfile.TemporaryDirectory() as d:
            d = Path(d)
            ilk = {"firma": "A LTD", "belge_tipi": "e-arsiv-satis", "durum": "tamam", "fatura_sayisi": 1,
                   "matrah": 1000, "donem": "01/09/2026-30/09/2026"}
            rapor.guncelle(d, [ilk], [], "e-arsiv-satis")
            rapor.guncelle(d, [dict(ilk, matrah=300, donem="01/10/2026-31/10/2026")], [], "e-arsiv-satis")
            donemler = rapor.donem_kayitlari(d)
            self.assertEqual(sorted(donemler), ["01/09/2026-30/09/2026", "01/10/2026-31/10/2026"])
            self.assertEqual(donemler["01/09/2026-30/09/2026"]["A LTD"]["matrah"]["e-arsiv-satis"], 1000)
            self.assertEqual(rapor.fatura_kari(donemler["01/09/2026-30/09/2026"]["A LTD"])["satis"], 1000)
            self.assertEqual(donemler["01/10/2026-31/10/2026"]["A LTD"]["matrah"]["e-arsiv-satis"], 300)


class KurulumMantigiTestleri(unittest.TestCase):
    def test_sihirbaz_ne_zaman_acilir(self):
        from lucabot.kurulum import sihirbaz_gerekli
        self.assertTrue(sihirbaz_gerekli({}))
        self.assertTrue(sihirbaz_gerekli({"uye_no": "1", "kullanici_adi": "a"}))      # parola yok
        self.assertFalse(sihirbaz_gerekli({"uye_no": "1", "kullanici_adi": "a", "parola": "x"}))
        self.assertFalse(sihirbaz_gerekli({"kurulum_tamam": True}))                    # daha once bitirilmis

    def test_kurulum_komutlari(self):
        from lucabot.kurulum import kurulum_komutlari
        tamam = [("Python", "tamam", ""), ("Playwright (tarayıcı otomasyonu)", "tamam", ""),
                 ("openpyxl (Excel okuma/yazma)", "tamam", ""), ("pypdf (beyanname PDF'leri)", "tamam", ""),
                 ("pyotp (iki aşamalı doğrulama kodu)", "tamam", ""), ("Chromium (tarayıcı)", "tamam", "")]
        self.assertEqual(kurulum_komutlari("py", "/k", tamam), [])                       # her sey hazir
        eksik_paket = [(a, "hata" if a.startswith("openpyxl") else d, m) for a, d, m in tamam]
        k = kurulum_komutlari("py", "/k", eksik_paket)
        self.assertEqual(len(k), 1)
        self.assertEqual(k[0][1][:4], ["py", "-m", "pip", "install"])
        self.assertTrue(k[0][1][-1].endswith("requirements.txt"))
        eksik_tarayici = [(a, "uyari" if a.startswith("Chromium") else d, m) for a, d, m in tamam]
        k = kurulum_komutlari("py", "/k", eksik_tarayici)
        self.assertEqual([c[1][1:] for c in k], [["-m", "playwright", "install", "chromium"]])
        hepsi_yok = [(a, "hata" if "Playwright" in a else d, m) for a, d, m in tamam]
        self.assertEqual([c[1][2] for c in kurulum_komutlari("py", "/k", hepsi_yok)], ["pip", "playwright"])

    def test_dogrulama(self):
        from lucabot.kurulum import dogrula
        self.assertEqual(len(dogrula("luca", {})), 3)
        self.assertEqual(dogrula("luca", {"uye_no": "1", "kullanici_adi": "a", "parola": "x"}), [])
        self.assertTrue(dogrula("luca", {"uye_no": "1", "kullanici_adi": "a", "parola": "x",
                                          "dogrulama_anahtari": "abc"}))
        self.assertEqual(dogrula("luca", {"uye_no": "1", "kullanici_adi": "a", "parola": "x",
                                          "dogrulama_anahtari": "JBSW Y3DP EHPK 3PXP"}), [])  # bosluklu da olur
        self.assertTrue(dogrula("tercihler", {"indirme_klasoru": "x", "mail_gonder": True, "mail_alici": "a@b"}))
        self.assertEqual(dogrula("tercihler", {"indirme_klasoru": "x", "mail_gonder": True,
                                               "mail_alici": "a@b.com; c@d.org"}), [])
        self.assertEqual(dogrula("tercihler", {"indirme_klasoru": "x", "mail_gonder": False,
                                               "mail_alici": "yanlis"}), [])    # kapaliyken alici sorulmaz
        self.assertTrue(dogrula("tercihler", {"indirme_klasoru": " "}))

    def test_ayarlari_olustur_digerlerine_dokunmaz(self):
        from lucabot.kurulum import ayarlari_olustur
        mevcut = {"belge_tipi": "gib-5000", "smtp": {"port": 25}, "parola": "eski"}
        yeni = ayarlari_olustur(mevcut, {
            "uye_no": " 12 ", "kullanici_adi": "ayse", "parola": " p w ", "dogrulama_anahtari": "AB CD EF GH",
            "defterbeyan_kullanici": "dk", "defterbeyan_sifre": "ds", "indirme_klasoru": "",
            "mail_gonder": True, "mail_alici": "a@b.com;c@d.org", "otomatik_tekrar": False, "tema": "koyu"})
        self.assertEqual((yeni["uye_no"], yeni["kullanici_adi"], yeni["parola"]), ("12", "ayse", " p w "))
        self.assertEqual(yeni["dogrulama_anahtari"], "ABCDEFGH")
        self.assertEqual(yeni["indirme_klasoru"], "indirilenler")
        self.assertEqual(yeni["mail_alici"], "a@b.com, c@d.org")
        self.assertEqual((yeni["otomatik_tekrar"], yeni["tema"], yeni["kurulum_tamam"]), (False, "koyu", True))
        self.assertEqual((yeni["belge_tipi"], yeni["smtp"]), ("gib-5000", {"port": 25}))   # eski ayarlar korunur
        self.assertEqual(ayarlari_olustur({}, {"tema": "bozuk"})["tema"], "acik")

    def test_ortam_kontrol_satirlari(self):
        from lucabot.kurulum import ortam_kontrol
        satirlar = ortam_kontrol(None)
        adlar = [a for a, _, _ in satirlar]
        self.assertIn("Python", adlar)
        self.assertTrue(any("Kâr / Zarar" in a for a in adlar))
        kz = next(d for a, d, _ in satirlar if "Kâr / Zarar" in a)
        self.assertEqual(kz, "uyari")                                      # klasor yoksa yalniz uyari
        self.assertEqual(next(d for a, d, _ in ortam_kontrol(Path(".")) if "Kâr / Zarar" in a), "tamam")
        self.assertTrue(all(d in ("tamam", "uyari", "hata") for _, d, _ in satirlar))

    def test_eposta_kapaliysa_gonderilmez(self):
        mesajlar = []
        self.assertFalse(eposta.gonder({"mail_gonder": False}, Path("."), [], mesajlar.append))
        self.assertIn("mail_gonder kapali", mesajlar[0])


class ArayuzOzetTestleri(unittest.TestCase):
    """Arayuzun alt kutulari: tevkifat KDV, SMM, interaktif farki, KDV odemesi."""

    def test_tevkifat_tutari_sutundan_yoksa_kdvden(self):
        from lucabot.fatura_analiz import matrah_kdv_sutunlari, tevkifat_kdv_tutari
        basliklar = ["Fatura No", "Matrah", "KDV Tutarı", "KDV Tevkifat Tutarı", "Tevkifat Oranı"]
        satirlar = [["AAA2026000000001", "1000", "200", "100", "5/10"]]
        self.assertEqual(tevkifat_kdv_tutari(basliklar, satirlar), (100.0, False))
        # tevkifat sutunu KDV toplamina ikinci kez girmez
        self.assertEqual(matrah_kdv_sutunlari(basliklar)[1], [2])
        self.assertEqual(tevkifat_kdv_tutari(["Fatura No", "Matrah", "KDV Tutarı"],
                                             [["AAA2026000000001", "1000", "200"]]), (200.0, True))
        self.assertEqual(tevkifat_kdv_tutari(basliklar, []), (0, False))

    def test_excelde_iptal_edilen_tevkifatli_fatura_tutara_girmez(self):
        with tempfile.TemporaryDirectory() as d:
            klasor = Path(d)
            yol = _xlsx(klasor / "liste.xlsx", [
                ["Fatura No", "Unvan", "Tip", "Matrah", "KDV Tutarı", "Tevkifat Tutarı", "Durum"],
                ["AAA2026000000001", "TRUGO", "TEVKIFAT", 2000, 400, 200, "ONAY"],
                ["AAA2026000000002", "SHELL", "TEVKIFAT", 1000, 200, 100, "IPTAL"],
            ])
            sonuc = yeni_sonuc("F", "e-fatura-alis")
            excelden_sonuca_isle(sonuc, yol, klasor, None)
            self.assertEqual(sonuc["tevkifat"], 2)       # uyari icin iptal de sayilir
            self.assertEqual(sonuc["tevkifat_kdv"], 200)  # tutara girmez
            self.assertFalse(sonuc["tevkifat_kdv_tahmini"])

    def test_tevkifat_adedi_e_arsiv_ve_e_fatura_alisi_toplar(self):
        """e-Arsiv Alis ile e-Fatura Alis'taki tevkifatli faturalar farkli faturalar."""
        kayit = {"tevkifat": {"e-arsiv-alis": 1, "e-arsiv-interaktif": 1, "e-fatura-alis": 4,
                              "turmob-alis": 4}}
        self.assertEqual(rapor.tevkifat_adedi(kayit), 5)

    def test_devreden_kdv_sutunu_okunur(self):
        from lucabot.firma_listesi import devreden_kdvleri
        with tempfile.TemporaryDirectory() as d:
            yol = _xlsx(Path(d) / "firmalar.xlsx", [
                ["Kısa Adı", "Kapanış Tarihi", "Devreden KDV"],
                ["BIRLIK TIC", "", 5000.5],
                ["KAYA INS", "", "5.000"],
                ["YILDIZ OTO", "", ""],
            ])
            self.assertEqual(devreden_kdvleri(yol), {"BIRLIK TIC": 5000.5, "KAYA INS": 5000.0})
            self.assertEqual(devreden_kdvleri(Path(d) / "yok.xlsx"), {})
            self.assertEqual(devreden_kdvleri(""), {})

    def test_gostergeler(self):
        from lucabot import gostergeler
        donem = "01/09/2026-30/09/2026"
        kayitlar = {
            "BIRLIK TIC": {"donem": donem,
                           "sayilar": {"e-arsiv-alis": 3, "e-arsiv-interaktif": 5, "esmm-alis": 2},
                           "faturalar": {"e-arsiv-interaktif": [["X", "AAA2026000000001", 1.0]]},
                           "tevkifat": {"e-fatura-alis": 2}, "tevkifat_kdv": {"e-fatura-alis": 700},
                           "tevkifat_kdv_tahmini": {"e-fatura-alis": True},
                           "matrah": {"esmm-alis": 3000},
                           "kdv": {"e-arsiv-satis": 1000, "e-fatura-satis": 500, "e-arsiv-alis": 1000}},
            "YILDIZ OTO": {"donem": donem, "sayilar": {}, "kdv": {"turmob-satis": 300}},
            "AZ ALIS": {"donem": donem, "kdv": {"e-fatura-satis": 100, "e-fatura-alis": 400}},
            "ESKI AY": {"donem": "01/08/2026-31/08/2026", "kdv": {"e-fatura-satis": 999}},
        }
        g = gostergeler.hesapla(kayitlar, {"BIRLIK TICARET": 200}, donem)
        self.assertEqual(g["tevkifat"], [{"firma": "BIRLIK TIC", "adet": 2, "tutar": 700,
                                          "tahmini": True}])
        self.assertEqual(g["smm"], [{"firma": "BIRLIK TIC", "adet": 2, "tutar": 3000}])
        self.assertEqual(g["fark"], [{"firma": "BIRLIK TIC", "interaktif": 5, "earsiv": 3, "fark": 2,
                                      "eslesmedi": False, "eksik": [], "fazla": [],
                                      "interaktif_liste": [["X", "AAA2026000000001", 1.0]], "earsiv_liste": []}])
        # alis KDV 1000 = 300 hemen indirilen + 700 KDV2 (tevkif edilen); Luca'da kisaltilmis ad listedeki tam adla eslesir
        # KDV2 haric: satis 1500 - alis 300 - devreden 200 = 1000; KDV2 dahil: 1500 - 1000 - 200 = 300
        self.assertEqual(g["kdv"], [
            {"firma": "BIRLIK TIC", "satis": 1500, "alis": 300, "kdv2": 700, "devreden": 200, "odeme": 1000,
             "odeme_kdv2": 300},
            {"firma": "YILDIZ OTO", "satis": 300, "alis": 0, "kdv2": 0, "devreden": None, "odeme": 300,
             "odeme_kdv2": 300}])
        t = gostergeler.toplamlar(g)
        self.assertEqual((t["tevkifat"], t["smm"], t["fark"], t["kdv_firma"]), (700, 3000, 2, 2))
        self.assertEqual(gostergeler.tl(1234.5), "1.234,50 TL")

    def test_fark_ayrintisinda_eksik_ve_fazla_faturalar(self):
        from lucabot import gostergeler
        donem = "01/09/2026-30/09/2026"
        kayitlar = {"ALEV SEZEN": {
            "donem": donem, "sayilar": {"e-arsiv-alis": 2, "e-arsiv-interaktif": 3},
            "faturalar": {
                "e-arsiv-alis": [["TURKCELL", "AAA2026000000001", 100.0], ["SHELL", "AAA2026000000002", 50.0]],
                "e-arsiv-interaktif": [["TURKCELL", "AAA2026000000001", 100.0], ["SHELL", "AAA2026000000002", 50.0],
                                       ["VODAFONE", "AAA2026000000007", 1200.5]]}}}
        f = gostergeler.hesapla(kayitlar, None, donem)["fark"][0]
        self.assertEqual(f["eksik"], [["VODAFONE", "AAA2026000000007", 1200.5]])
        self.assertEqual((f["fazla"], f["eslesmedi"]), ([], False))

    def test_fark_satirlari_esik_ve_eslesmeyen_firma(self):
        from lucabot import gostergeler
        donem = "01/09/2026-30/09/2026"
        kayitlar = {
            "ADEM": {"donem": donem, "sayilar": {"e-arsiv-alis": 1, "e-arsiv-interaktif": 4},
                     "faturalar": {"e-arsiv-alis": [["TURKCELL", "AAA2026000000001", 100.0]],
                                   "e-arsiv-interaktif": [["TURKCELL", "AAA2026000000001", 100.0],
                                                          ["IAR", "IPA2026000000057", 101942.10],
                                                          ["IGDAS", "N092026000000133", 17.0],
                                                          ["UZUN", "SLD2026000000465", 6879.32]]}},
            # iki listenin numaralari hic tutmuyor
            "AKIN COBAN": {"donem": donem, "sayilar": {"e-arsiv-alis": 2, "e-arsiv-interaktif": 1},
                           "faturalar": {"e-arsiv-alis": [["A", "X1", 500.0], ["B", "X2", 2500.0]],
                                         "e-arsiv-interaktif": [["C", "Y1", 900.0]]}}}
        fark = gostergeler.hesapla(kayitlar, None, donem)["fark"]
        satirlar = gostergeler.fark_satirlari(fark)
        adem = [r for r in satirlar if r["firma"] == "ADEM"]
        self.assertEqual({(r["unvan"], r["tutar"], r["durum"], r["kaynak"]) for r in adem},
                         {("IAR", 101942.10, gostergeler.EKSIK, "İnteraktif V.D."),
                          ("IGDAS", 17.0, gostergeler.EKSIK, "İnteraktif V.D."),
                          ("UZUN", 6879.32, gostergeler.EKSIK, "İnteraktif V.D.")})
        akin = [r for r in satirlar if r["firma"] == "AKIN COBAN"]
        self.assertEqual([r["unvan"] for r in akin], ["C"])  # yalniz Interaktif listesi (e-Arsiv tarafi yazilmaz)
        self.assertTrue(all(r["durum"] == gostergeler.ESLESMEDI and r["kaynak"] == gostergeler.INTERAKTIF for r in akin))
        self.assertFalse(any(r["durum"] == gostergeler.FAZLA for r in satirlar))
        # 1000 TL alti elenir
        kalan = gostergeler.esik_uygula(satirlar, 1000)
        self.assertEqual(sorted(r["unvan"] for r in kalan), ["IAR", "UZUN"])
        self.assertEqual(len(gostergeler.esik_uygula(satirlar, 0)), len(satirlar))
        for yazi, beklenen in (("1000", 1000), ("1.000", 1000), ("1.000,50", 1000.5), ("1000 TL", 1000),
                               ("2,5", 2.5), ("", 0), ("abc", 0), ("-5", 0)):
            self.assertEqual(gostergeler.tutar_girisi(yazi), beklenen, yazi)

    def test_x_ile_kapatilan_ekranin_eski_hatasi_gorunmez(self):
        """Firmada TÜRMOB'a X konduysa, onceki calismadan kalan 'ekran acilmadi' hata/aksiyon sayilmaz."""
        from openpyxl import Workbook
        from lucabot import gostergeler
        from lucabot.firma_listesi import atlanan_ekranlar_haritasi
        donem = "01/09/2026-30/09/2026"
        with tempfile.TemporaryDirectory() as d:
            wb = Workbook()
            wb.active.append(["Kısa Adı", "TÜRMOB Alış", "TÜRMOB Satış", "e-Arşiv Alış"])
            wb.active.append(["ADEM MERGE", "X", "X", ""])
            wb.active.append(["BARIS", "", "", ""])
            yol = Path(d) / "firmalar.xlsx"
            wb.save(yol)
            harita = atlanan_ekranlar_haritasi(yol)
            self.assertEqual(harita, {"ADEM MERGE": {"turmob-alis", "turmob-satis"}})
            kayitlar = {
                "ADEM MERGE": {"firma": "ADEM MERGE", "donem": donem, "durumlar": {
                    "turmob-alis": "ekran acilmadi", "turmob-satis": "ekran acilmadi", "e-arsiv-alis": "tamam"},
                    "notlar": {"turmob-alis": "menuden ekran acilamadi"}, "sayilar": {"e-arsiv-alis": 3}},
                "BARIS": {"firma": "BARIS", "donem": donem, "durumlar": {"turmob-alis": "ekran acilmadi"}}}
            # kisaltilmis Luca adi listedeki tam adla eslesir ("ADEM MERGE" listede, kayit "ADEM MERG")
            kayitlar["ADEM MERG"] = kayitlar.pop("ADEM MERGE")
            kayitlar["ADEM MERG"]["firma"] = "ADEM MERG"
            rapor.atlananlari_uygula(kayitlar, harita)
            g = gostergeler.hesapla(kayitlar, None, donem)
            self.assertEqual([(h["firma"], h["ekran"]) for h in g["hata"]], [("BARIS", "turmob-alis")])
            temiz = rapor._tamamla(dict(kayitlar["ADEM MERG"]))
            self.assertEqual(temiz["durumlar"], {"e-arsiv-alis": "tamam"})
            self.assertEqual(rapor._aksiyon(temiz), "")

    def test_x_ile_kapatilan_ekranin_eski_basarili_verisi_korunur(self):
        """AYHAN TEK: e-Fatura Alış sonradan X'lendi ama 27 Eylül'de başarıyla inmişti (tevkifatlı 2 fatura);
        bu veri Alış Tevkifat KDV kutusundan kaybolmamalı, yalnız eski hata/inmeyen işaretleri silinmeli."""
        from lucabot import gostergeler
        donem = "01/09/2026-30/09/2026"
        kayitlar = {"AYHAN TEK": {
            "firma": "AYHAN TEK", "donem": donem,
            "durumlar": {"e-fatura-alis": "tamam", "turmob-alis": "tamam", "e-arsiv-alis": "ekran acilmadi"},
            "sayilar": {"e-fatura-alis": 40, "turmob-alis": 49}, "tevkifat": {"e-fatura-alis": 2},
            "tevkifat_kdv": {"e-fatura-alis": 700}, "inmeyen": {"e-fatura-alis": 3},
            "notlar": {"e-fatura-alis": "Bazi faturalar inmedi", "e-arsiv-alis": "menuden ekran acilamadi"}}}
        rapor.atlananlari_uygula(kayitlar, {"AYHAN TEK": {"e-fatura-alis", "e-arsiv-alis"}})
        g = gostergeler.hesapla(kayitlar, None, donem)
        self.assertEqual([(x["firma"], x["adet"]) for x in g["tevkifat"]], [("AYHAN TEK", 2)])
        self.assertEqual(g["hata"], [])  # X'li ekranlarin eski hatalari/inmeyenleri gorunmez
        k = rapor._tamamla(dict(kayitlar["AYHAN TEK"]))
        self.assertEqual(k["durumlar"], {"e-fatura-alis": "tamam", "turmob-alis": "tamam"})  # basarili veri duruyor
        self.assertEqual(k["sayilar"]["e-fatura-alis"], 40)

    def test_kisa_fatura_no(self):
        from lucabot.gostergeler import kisa_fatura_no
        self.assertEqual(kisa_fatura_no("GIB2026000000756"), "GIB..756")
        self.assertEqual(kisa_fatura_no("ABC123"), "ABC123")
        self.assertEqual(kisa_fatura_no(""), "")

    def test_hata_alan_ve_inmeyen_ekranlar(self):
        from lucabot import gostergeler
        donem = "01/09/2026-30/09/2026"
        kayitlar = {
            "ALEV SEZEN": {"donem": donem,
                           "durumlar": {"e-arsiv-alis": "tamam", "gib-5000": "tamam", "e-fatura-alis": "tamam"},
                           "inmeyen": {"e-arsiv-alis": 2, "gib-5000": 0},
                           "notlar": {"e-arsiv-alis": "GIB hata verdi: 01/09/2026 - 08/09/2026"}},
            "METIN BALT": {"donem": donem, "durumlar": {"e-arsiv-satis": "hata: LookupError",
                                                       "esmm-alis": "tamam (excel eksik)",
                                                       "e-fatura-satis": "fatura yok", "gib-5000": "bekliyor",
                                                       "turmob-alis": "atlandi (cok fatura)"}},
            "TEMIZ": {"donem": donem, "durumlar": {"e-arsiv-alis": "tamam"}, "inmeyen": {"e-arsiv-alis": 0}},
        }
        g = gostergeler.hesapla(kayitlar, None, donem)
        self.assertEqual([(h["firma"], h["ekran"], h["durum"], h["inmeyen"]) for h in g["hata"]],
                         [("ALEV SEZEN", "e-arsiv-alis", "tamam", 2),
                          ("METIN BALT", "e-arsiv-satis", "hata: LookupError", 0),
                          ("METIN BALT", "esmm-alis", "tamam (excel eksik)", 0)])
        self.assertIn("GIB hata", g["hata"][0]["not"])
        self.assertEqual(gostergeler.toplamlar(g)["hata"], 3)

    def test_tekrar_listesi_firma_ve_ekran_secimi(self):
        from lucabot.calisma import tekrar_listesini_oku, tekrar_secimi
        with tempfile.TemporaryDirectory() as d:
            yol = Path(d) / "tekrar.json"
            yol.write_text(json.dumps({"ADEM": ["e-arsiv-alis"], "METİN BALT": ["e-arsiv-satis", "gib-5000"]}),
                           encoding="utf-8")
            tekrar = tekrar_listesini_oku(yol)
        tipler = ["e-arsiv-alis", "e-arsiv-satis", "gib-5000"]
        firmalar, atlanan = tekrar_secimi(["ADEM", "ADEM MERGE", "METIN BALT", "BASKA"], tekrar, tipler)
        self.assertEqual(firmalar, ["ADEM", "METIN BALT"])            # "ADEM" yazinca "ADEM MERGE" gelmez
        self.assertEqual(atlanan, {"ADEM": {"e-arsiv-satis", "gib-5000"}, "METIN BALT": {"e-arsiv-alis"}})


class FirmaTablosuTestleri(unittest.TestCase):
    """Sablon indir / tabloda ekran sec / kaydet: bot ayni dosyayi dogru okumali."""

    def test_sablonu_bot_okur_hepsi_sorgulanir(self):
        from lucabot import firma_tablosu
        with tempfile.TemporaryDirectory() as d:
            yol = firma_tablosu.sablon_olustur(Path(d) / "sablon.xlsx", ["BIRLIK TIC", "KAYA INS"])
            self.assertEqual(firma_listesini_oku(yol), {"BIRLIK TIC": (None, set()),
                                                       "KAYA INS": (None, set())})
            from openpyxl import load_workbook
            self.assertEqual(load_workbook(yol).sheetnames, ["Firmalar", "Açıklama"])
            tablo = firma_tablosu.tabloyu_oku(yol)
            self.assertEqual(len(tablo[0]["ekranlar"]), 10)

    def test_eski_listeye_secim_yazilir_diger_sutunlar_korunur(self):
        from openpyxl import Workbook, load_workbook
        from lucabot import firma_tablosu
        from lucabot.firma_listesi import devreden_kdvleri
        with tempfile.TemporaryDirectory() as d:
            yol = Path(d) / "firmalar.xlsx"
            wb = Workbook()
            wb.active.append(["Kısa Adı", "Kapanış Tarihi", "Telefon", "e-Fatura Alış"])
            wb.active.append(["BIRLIK TIC", "", "0212", "X"])
            wb.active.append(["KAYA INS", "15/03/2026", "0216", ""])
            wb.create_sheet("Notlar")["A1"] = "elle yazilmis not"
            wb.save(yol)
            tablo = firma_tablosu.tabloyu_oku(yol)
            self.assertNotIn("e-fatura-alis", tablo[0]["ekranlar"])
            self.assertEqual(len(tablo[1]["ekranlar"]), 10)
            # arayuzde: BIRLIK'te yalnizca e-Arsiv Alis + Interaktif, KAYA'da GIB 5000 kapali
            tablo[0]["ekranlar"] = {"e-arsiv-alis", "e-arsiv-interaktif"}
            tablo[0]["devreden"] = "5.000"
            tablo[1]["ekranlar"].discard("gib-5000")
            yedek = firma_tablosu.tabloyu_yaz(yol, tablo)
            self.assertTrue(yedek.exists())

            okunan = firma_listesini_oku(yol)
            self.assertEqual(len(okunan["BIRLIK TIC"][1]), 8)
            self.assertNotIn("e-arsiv-alis", okunan["BIRLIK TIC"][1])
            self.assertEqual(okunan["KAYA INS"], (date(2026, 3, 15), {"gib-5000"}))
            self.assertEqual(devreden_kdvleri(yol), {"BIRLIK TIC": 5000.0})
            wb = load_workbook(yol)
            self.assertEqual(wb.sheetnames, ["Sheet", "Notlar"])
            self.assertEqual(wb["Notlar"]["A1"].value, "elle yazilmis not")
            self.assertEqual(wb.active["C2"].value, "0212")


ORNEK_MUSTERILER = [
    {"ad": "AKIN COBAN", "unvan": "AKIN ÇOBAN", "vkn": "1111111111", "acilis": "01/01/2020",
     "kapanis": "31/12/2026"},
    {"ad": "KEREM TICARET", "unvan": "KEREM TİCARET", "vkn": "5555555555", "acilis": "01/01/2019",
     "kapanis": "28/02/2026"},
    {"ad": "DENTAL SAGLIK HIZMETLERI", "unvan": "DENTAL SAĞLIK HİZMETLERİ LTD. ŞTİ.",
     "vkn": "2222222222", "acilis": "15/04/2026", "kapanis": ""},
    {"ad": "YENI FIRMA LTD", "unvan": "YENİ FİRMA LİMİTED", "vkn": "7777777777",
     "acilis": "01/06/2026", "kapanis": ""},
]


class MusteriListesiTestleri(unittest.TestCase):
    """Luca Müşteri Listesi'nin tablodan okunmasi ve firmalar.xlsx ile birlestirilmesi."""

    BASLIK = ["", "Kısa Ad", "Ünvan", "Vergi Dairesi", "VKN", "Açılış Tarihi", "Kapanış Tarihi"]

    def test_tarih_metni_bicimleri(self):
        from lucabot.musteri_listesi import tarih_metni
        self.assertEqual(tarih_metni("05.03.2026"), "05/03/2026")
        self.assertEqual(tarih_metni("2026-03-05 00:00:00"), "05/03/2026")
        self.assertEqual(tarih_metni(date(2026, 3, 5)), "05/03/2026")
        self.assertEqual(tarih_metni("31/02/2026"), "")
        self.assertEqual(tarih_metni(""), "")
        self.assertEqual(tarih_metni(None), "")

    def test_baslikli_tablodan_kayit(self):
        from lucabot.musteri_listesi import kayitlari_cikar
        tablo = [self.BASLIK,
                 ["", "BURAK ALİ", "BURAK ALİ ARSLAN", "ÜMRANİYE VERGİ DAİRESİ", "12345678901",
                  "02.01.2020", ""],
                 ["", "KAYA", "KAYA İNŞAAT", "KADIKÖY VERGİ DAİRESİ", "9876543210",
                  "01/01/2019", "28/02/2026"]]
        kayitlar, baslik = kayitlari_cikar([(0, tablo)])
        self.assertEqual(baslik, self.BASLIK)
        self.assertEqual([(k["ad"], k["vkn"], k["acilis"], k["kapanis"]) for k in kayitlar],
                         [("BURAK ALİ", "12345678901", "02/01/2020", ""),
                          ("KAYA", "9876543210", "01/01/2019", "28/02/2026")])
        self.assertEqual(kayitlar[0]["unvan"], "BURAK ALİ ARSLAN")
        self.assertEqual(kayitlar[0]["vergi_dairesi"], "ÜMRANİYE VERGİ DAİRESİ")

    def test_baslik_ayri_tabloda_durunca_bulunur(self):
        from lucabot.musteri_listesi import kayitlari_cikar
        veri = [["BURAK ALİ", "BURAK ALİ ARSLAN", "ÜMRANİYE", "12345678901", "02.01.2020", "05.05.2026"]]
        kayitlar, baslik = kayitlari_cikar([(0, [self.BASLIK[1:]]), (0, veri)])
        self.assertEqual(kayitlar[0]["kapanis"], "05/05/2026")
        self.assertEqual(kayitlar[0]["acilis"], "02/01/2020")

    def test_veri_satirinda_fazladan_basa_sutun_varsa_baslik_saga_hizalanir(self):
        from lucabot.musteri_listesi import kayit_cikar
        k = kayit_cikar(self.BASLIK[1:], ["", "1", "KAYA", "KAYA İNŞAAT", "KADIKÖY", "9876543210",
                                           "01/01/2019", "28/02/2026"])
        self.assertEqual((k["ad"], k["acilis"], k["kapanis"]), ("KAYA", "01/01/2019", "28/02/2026"))

    def test_baslik_okunamazsa_desenden_okunur_tek_tarih_kapanis_sayilmaz(self):
        from lucabot.musteri_listesi import kayitlari_cikar
        kayitlar, baslik = kayitlari_cikar([(0, [["KAYA", "KAYA İNŞAAT", "KADIKÖY", "9876543210",
                                                   "01/01/2019"]])])
        self.assertIsNone(baslik)
        self.assertEqual((kayitlar[0]["ad"], kayitlar[0]["unvan"], kayitlar[0]["vkn"]),
                         ("KAYA", "KAYA İNŞAAT", "9876543210"))
        self.assertEqual((kayitlar[0]["acilis"], kayitlar[0]["kapanis"]), ("01/01/2019", ""))

    def test_vkn_li_tablo_secilir_ayni_firma_bir_kez(self):
        from lucabot.musteri_listesi import kayitlari_cikar
        menu = [["Yeni", "Filtre", "Şirket Sil"], ["a", "b", "c"]]
        veri = [self.BASLIK, ["", "KAYA", "KAYA İNŞAAT", "KADIKÖY", "9876543210", "", ""],
                ["", "KAYA", "KAYA İNŞAAT", "KADIKÖY", "9876543210", "", ""]]
        kayitlar, _ = kayitlari_cikar([(0, menu), (0, veri)])
        self.assertEqual(len(kayitlar), 1)
        self.assertEqual(kayitlari_cikar([(0, menu)]), ([], None))

    GERCEK_BASLIK = ["", "Kısa Adı", "Uzun Adı", "Vergi Dairesi", "Vergi No", "TC Kimlik No", "Açıklama",
                     "Kuruluş Tarihi", "Kapanış Tarihi"]

    def test_gercek_luca_basligi_ve_vergi_nosuz_firma(self):
        """Gercek ekran: Uzun Adı / Kuruluş Tarihi basliklari; vergi no'su bos firma da listede."""
        from lucabot.musteri_listesi import kayitlari_cikar
        tablo = [self.GERCEK_BASLIK,
                 ["", "ADEM", "ADEM YILMAZ", "ÜMRANİYE VERGİ DAİRESİ", "9660268213", "18719053408", "",
                  "01/04/2021", ""],
                 ["", "AHMET EREN", "AHMET EREN AKSOY", "ÜMRANİYE VERGİ DAİRESİ", "0350869711",
                  "10496564184", "GENÇ GİRİŞİM", "09/08/2024", "31/08/2026"],
                 ["", "BESTHARNES", "BEST HARNES TEKSTİL SANAYİ", "SULTANBEYLİ VERGİ DAİRESİ", "1660852841",
                  "", "", "08/05/2023", ""],
                 ["", "VERGISIZ", "VERGİ NUMARASIZ KİŞİ", "ÜMRANİYE VERGİ DAİRESİ", "", "", "DÖNEM BEKLİYOR",
                  "01/01/2026", ""],
                 ["", "VERGISIZ", "VERGİ NUMARASIZ KİŞİ", "ÜMRANİYE VERGİ DAİRESİ", "", "", "DÖNEM BEKLİYOR",
                  "01/01/2026", ""]]
        kayitlar, baslik = kayitlari_cikar([(0, tablo)])
        self.assertEqual(baslik, self.GERCEK_BASLIK)
        self.assertEqual([k["ad"] for k in kayitlar], ["ADEM", "AHMET EREN", "BESTHARNES", "VERGISIZ"])
        ahmet = kayitlar[1]
        self.assertEqual((ahmet["unvan"], ahmet["vkn"], ahmet["tc"], ahmet["acilis"], ahmet["kapanis"]),
                         ("AHMET EREN AKSOY", "0350869711", "10496564184", "09/08/2024", "31/08/2026"))
        self.assertEqual(kayitlar[0]["acilis"], "01/04/2021")

    def test_toplam_kayit_yazisi(self):
        from lucabot.musteri_listesi import TOPLAM_DESENI
        self.assertEqual(TOPLAM_DESENI.search("Kayıt Sayısı: 105").group(1), "105")
        self.assertEqual(TOPLAM_DESENI.search("Toplam Kayıt Sayısı: 7").group(1), "7")
        self.assertIsNone(TOPLAM_DESENI.search("Silinmiş dönemler dahil dönem sayısı: 105"))

    def test_luca_kaydi_bulma(self):
        from lucabot.firma_tablosu import luca_kaydi_bul
        bul = lambda ad: (luca_kaydi_bul(ad, ORNEK_MUSTERILER) or {}).get("ad")
        self.assertEqual(bul("akin çoban"), "AKIN COBAN")          # unvanla
        self.assertEqual(bul("Kerem Ticaret"), "KEREM TICARET")
        self.assertEqual(bul("DENTAL SAGLIK"), "DENTAL SAGLIK HIZMETLERI")   # kisaltilmis ad
        self.assertIsNone(bul("DENTAL"))                            # 8 harf altinda baslangic: eslesmez
        self.assertEqual(bul("DENTAL SAGLIK HIZ"), "DENTAL SAGLIK HIZMETLERI")
        self.assertIsNone(bul("BAŞKA FİRMA"))

    def test_plan_ve_uygulama(self):
        from openpyxl import Workbook, load_workbook
        from lucabot import firma_tablosu
        with tempfile.TemporaryDirectory() as d:
            yol = Path(d) / "firmalar.xlsx"
            wb = Workbook()
            wb.active.append(["Kısa Adı", "Kapanış Tarihi", "Devreden KDV", "e-Fatura Alış"])
            wb.active.append(["AKIN COBAN", "", 1500, "X"])                 # Luca'da donem sonu: acik
            wb.active.append(["KEREM TICARET", "", "", ""])                  # kapanmis
            wb.active.append(["ESKI DONEM LTD", "10/02/2026", "", ""])       # Luca 2026 listesinde yok
            wb.active.append(["DENTAL SAGLIK HIZ", "20/05/2026", "", ""])    # Luca'da kapanis yok: korunur
            wb.save(yol)
            plan = firma_tablosu.luca_plani(yol, 2026, ORNEK_MUSTERILER)
            self.assertEqual([g["ad"] for g in plan["guncellenecek"]],
                             ["AKIN COBAN", "KEREM TICARET", "DENTAL SAGLIK HIZ"])
            self.assertEqual(plan["guncellenecek"][2]["yeni_ad"], "DENTAL SAGLIK HIZMETLERI")
            self.assertEqual(plan["guncellenecek"][1]["kapanis"], ("", "28/02/2026"))
            self.assertEqual(plan["guncellenecek"][0]["kapanis"], ("", ""))      # 31/12/2026 kapanis degil
            self.assertEqual(plan["guncellenecek"][0]["acilis"], ("", "01/01/2020"))
            self.assertEqual(plan["guncellenecek"][2]["kapanis"], ("20/05/2026", "20/05/2026"))
            self.assertEqual(plan["luca_da_yok"], ["ESKI DONEM LTD"])
            self.assertEqual([r["ad"] for r in plan["yeni"]], ["YENI FIRMA LTD"])

            yedek = firma_tablosu.luca_plani_uygula(yol, plan)   # silmeden
            self.assertTrue(yedek.exists())
            okunan = firma_listesini_oku(yol)
            self.assertEqual(okunan["KEREM TICARET"][0], date(2026, 2, 28))
            self.assertEqual(okunan["DENTAL SAGLIK HIZMETLERI"][0], date(2026, 5, 20))   # Luca'daki ada cevrildi
            self.assertEqual(okunan["ESKI DONEM LTD"][0], date(2026, 2, 10))      # silinmedi, degismedi
            self.assertEqual(len(okunan["YENI FIRMA LTD"][1]), 0)                 # tum ekranlar sorgulanir
            self.assertEqual(okunan["AKIN COBAN"][1], {"e-fatura-alis"})          # ekran secimi korundu
            ws = load_workbook(yol).active
            basliklar = [c.value for c in ws[1]]
            self.assertIn("Açılış Tarihi", basliklar)
            self.assertEqual(ws.cell(row=2, column=3).value, 1500)                # Devreden KDV'ye dokunulmadi
            self.assertEqual(ws.max_row, 6)
            # ikinci kez ayni liste: degisecek bir sey kalmaz (Luca'da olmayan firma hala listede)
            plan2 = firma_tablosu.luca_plani(yol, 2026, ORNEK_MUSTERILER)
            self.assertEqual((plan2["guncellenecek"], plan2["yeni"]), ([], []))
            self.assertEqual(plan2["luca_da_yok"], ["ESKI DONEM LTD"])
            # liste Luca'yi yansitsin: Luca'da olmayan firma cikarilir, digerleri ve ekran secimleri kalir
            firma_tablosu.luca_plani_uygula(yol, plan2, eksikleri_sil=True)
            okunan = firma_listesini_oku(yol)
            self.assertNotIn("ESKI DONEM LTD", okunan)
            self.assertEqual(sorted(okunan), ["AKIN COBAN", "DENTAL SAGLIK HIZMETLERI", "KEREM TICARET",
                                              "YENI FIRMA LTD"])
            self.assertEqual(okunan["AKIN COBAN"][1], {"e-fatura-alis"})


ORNEK_BEYANNAME = """
                     KATMA DEĞER VERGİSİ BEYANNAMESİ                                1015 A
               (Gerçek Usulde Vergilendirilen Mükellefler İçin)                    1
 ÜMRANİYE                  DÖNEM TİPİ                  Yıl                         2026
 Vergi Dairesi Müdürlüğü   Aylık                       Ay                          Ağustos
 Onay Zamanı :              28.09.2026 - 19:47:44
 Vergi Kimlik Numarası (TC Kimlik No)          11111111111
  Soyadı (Unvanı)                               DENEMEOĞLU
  Adı (Unvanın Devamı)                          ÇAĞRI
Toplam Katma Değer Vergisi                                                 28.061,32
Önceki Dönemden Devreden              101 - Önceki Dönemden Devreden       27.972,22
İndirimler Toplamı                                                         62.089,01
 İade Edilmesi Gereken Katma Değer Vergisi                                      0,00
Sonraki Döneme Devreden Katma Değer Vergisi                                34.027,69
"""


YENI_DUZEN_BEYANNAME = """
                                      Katma Değer Vergisi Beyannamesi
                       (Gerçek Usulde Vergilendirilen Mükellefler İçin)

                                                                     Onay Zamanı: 28/11/2026 03:56:17

                                MÜKELLEF BİLGİLERİ
 T.C. Kimlik No                                                                 11111111111
 Vergi Kimlik No                                                                2222222222
 Adı Soyadı/Ünvanı                                                              DENEME FIRMASI
 034252 - Ümraniye Vergi Dairesi            Yıl: 2026          Ay: Ekim          Dönem Tipi: AYLIK
 Adı Soyadı/Ünvanı                       DENEME FIRMASI            MALI MUSAVIR              MALI MUSAVIR

                                 SONUÇ HESAPLARI
 Ödenmesi Gereken KDV                                                                    0,00
 Sonraki Döneme Devreden                                                           490.412,92
 KDV

                                İNDİRİMLER DETAYI
                       Önceki Dönemden Devreden İndirilecek KDV
 Önceki dönemden devreden KDV                       -                                 444.552,46
 Toplam                                                                               444.552,46
"""


class BeyannameTestleri(unittest.TestCase):
    def setUp(self):
        from lucabot import beyanname
        self.bm = beyanname
        self.b = beyanname.cozumle(
            ORNEK_BEYANNAME, "CAGRI_DENE_034252_6170780106_KDV1_45_01082026-31082026_BYN_17.pdf")

    def test_tutarlar_ve_donem(self):
        b = self.b
        self.assertEqual((b.onceki_devreden, b.sonraki_devreden), (27972.22, 34027.69))
        self.assertEqual((b.bas, b.bit), (date(2026, 8, 1), date(2026, 8, 31)))
        self.assertEqual(b.unvan, "DENEMEOĞLU ÇAĞRI")
        self.assertEqual(b.dosya_adi_firma, "CAGRI DENE")
        self.assertEqual(b.vkn, "11111111111")
        # dosya adinda tarih yoksa donem metinden ("Yıl 2026 / Ay Ağustos")
        b2 = self.bm.cozumle(ORNEK_BEYANNAME, "beyanname.pdf")
        self.assertEqual((b2.bas, b2.bit), (date(2026, 8, 1), date(2026, 8, 31)))

    def test_hedef_doneme_gore_dogru_satir(self):
        adlar = ["CAGRI DENEMEOGLU", "BASKA FIRMA"]
        eylul, _, _ = self.bm.devirleri_bul([self.b], adlar, date(2026, 9, 1))
        self.assertEqual(eylul[0]["tutar"], 34027.69)          # agustos beyannamesi: sonraki doneme
        agustos, _, _ = self.bm.devirleri_bul([self.b], adlar, date(2026, 8, 1))
        self.assertEqual(agustos[0]["tutar"], 27972.22)        # kendi beyannamesi: 101 satiri
        _, _, disi = self.bm.devirleri_bul([self.b], adlar, date(2026, 11, 1))
        self.assertEqual(len(disi), 1)

    def test_firma_eslestirme(self):
        bul = self.bm.firma_bul
        self.assertEqual(bul(self.b, ["ÇAĞRI DENEMEOĞLU", "ÇAĞRI AKSU"]), "ÇAĞRI DENEMEOĞLU")
        self.assertEqual(bul(self.b, ["CAGRI DENE", "CAGRI"]), "CAGRI DENE")   # Luca kisaltmasi
        self.assertEqual(bul(self.b, ["DENEMEOĞLU Ç"]), "DENEMEOĞLU Ç")
        self.assertIsNone(bul(self.b, ["ÇAĞRI"]))              # tek kelime her Cagri'ya yapismaz
        self.assertIsNone(bul(self.b, ["ÇAĞRI AKSU"]))

    def test_kodsuz_devreden_satiri_ve_devirsiz_beyanname(self):
        # bazi beyannamelerde satirda "101 -" kodu yok
        kodsuz = ORNEK_BEYANNAME.replace("101 - Önceki Dönemden Devreden       27.972,22",
                                         "                                     859.116,51")
        self.assertEqual(self.bm.cozumle(kodsuz, "x.pdf").onceki_devreden, 859116.51)
        # devir yoksa bolum hic basilmaz: 0
        devirsiz = "\n".join(s for s in ORNEK_BEYANNAME.splitlines() if "Önceki Dönemden" not in s)
        self.assertEqual(self.bm.cozumle(devirsiz, "x.pdf").onceki_devreden, 0.0)
        # bolum var ama tutar okunamadiysa 0 yazilmaz, elle yazilmak uzere None
        bozuk = ORNEK_BEYANNAME.replace("27.972,22", "") + "\nÖNCEKİ DÖNEMDEN DEVREDEN İNDİRİLECEK KDV\n"
        b = self.bm.cozumle(bozuk, "x.pdf")
        self.assertIsNone(b.onceki_devreden)
        sonuc, _, _ = self.bm.devirleri_bul([b], ["CAGRI DENEMEOGLU"], date(2026, 8, 1))
        self.assertIsNone(sonuc[0]["tutar"])

    def test_kdv1_govdesinde_sorumlu_sifatiyla_odenen_kdv_satiri_kdv2_sayilmaz(self):
        """KDV1'de 'Sorumlu Sifatiyla Beyan Edilerek Odenen KDV' indirim satiri olabilir; bu beyanname reddedilmemeli."""
        metin = ORNEK_BEYANNAME + "\nSorumlu Sıfatıyla Beyan Edilerek Ödenen KDV                    67.789,98\n"
        self.assertEqual(self.bm.cozumle(metin, "x.pdf").onceki_devreden, 27972.22)
        # KDV2: baslik bolgesinde belirtilir -> reddedilir
        kdv2 = metin.replace("KATMA DEĞER VERGİSİ BEYANNAMESİ", "KATMA DEĞER VERGİSİ BEYANNAMESİ (Sorumlu Sıfatıyla)", 1)
        if kdv2 != metin:
            with self.assertRaises(self.bm.BeyannameDegil):
                self.bm.cozumle(kdv2, "x.pdf")

    def test_kdv2_ve_duzeltme(self):
        with self.assertRaises(self.bm.BeyannameDegil):
            self.bm.cozumle("KDV BEYANNAMESİ 2 (Sorumlu Sıfatıyla)", "x.pdf")
        from datetime import datetime
        duzeltme = self.bm.cozumle(ORNEK_BEYANNAME.replace("34.027,69", "30.000,00")
                                   .replace("28.09.2026", "30.09.2026"), "duzeltme.pdf")
        sonuc, _, _ = self.bm.devirleri_bul([self.b, duzeltme], ["CAGRI DENEMEOGLU"], date(2026, 9, 1))
        self.assertEqual(sonuc[0]["tutar"], 30000.0)           # en son onaylanan
        self.assertEqual(duzeltme.onay, datetime(2026, 9, 30, 19, 47, 44))


    def test_yeni_luca_pdf_duzeni_okunur(self):
        b = self.bm.cozumle(YENI_DUZEN_BEYANNAME, "DENEME_034252_2222222222_KDV1_45_01102026-31102026_BYN_20.pdf")
        self.assertEqual((b.vkn, b.unvan, b.donem), ("2222222222", "DENEME FIRMASI", "10/2026"))
        self.assertEqual((b.onceki_devreden, b.sonraki_devreden), (444552.46, 490412.92))
        self.assertEqual(b.onay.strftime("%d.%m.%Y %H:%M:%S"), "28.11.2026 03:56:17")
        # devreden bolumu 0,00 ya da hic yok -> 0
        sifir = YENI_DUZEN_BEYANNAME.replace("444.552,46", "0,00")
        self.assertEqual(self.bm.cozumle(sifir, "x_1_KDV1_01102026-31102026.pdf").onceki_devreden, 0.0)
        yok = "\n".join(x for x in YENI_DUZEN_BEYANNAME.splitlines() if "devreden" not in x.lower() and "Toplam" not in x)
        self.assertEqual(self.bm.cozumle(yok + "\n Sonraki Döneme Devreden     5,00\n",
                                         "x_1_KDV1_01102026-31102026.pdf").onceki_devreden, 0.0)

    def test_devirleri_bul_tur_secimi_kontrol_donemine_bakmaz(self):
        b = self.bm.cozumle(YENI_DUZEN_BEYANNAME, "DENEME_034252_2222222222_KDV1_45_01102026-31102026_BYN_20.pdf")
        for hedef in (date(2026, 10, 1), date(2026, 11, 1), date(2027, 3, 1)):   # hangi donem secili olursa olsun
            e, es, dd = self.bm.devirleri_bul([b], ["DENEME FIRMASI"], hedef, tur="sonraki")
            self.assertEqual((e[0]["tutar"], e[0]["kaynak"], es, dd), (490412.92, "Sonraki Döneme Devreden", [], []))
            e, _, _ = self.bm.devirleri_bul([b], ["DENEME FIRMASI"], hedef, tur="onceki")
            self.assertEqual(e[0]["tutar"], 444552.46)

    def test_tahakkuk_fisi_hata_degil_atlanir(self):
        with self.assertRaises(self.bm.TahakkukFisi):
            self.bm.cozumle("                 TAHAKKUK FİŞİ\n   T.C\n HAZİNE VE MALİYE BAKANLIĞI\n", "x.pdf")
        with self.assertRaises(self.bm.BeyannameDegil) as h:     # baska bir belge: yine BeyannameDegil, TahakkukFisi degil
            self.bm.cozumle("herhangi bir metin", "x.pdf")
        self.assertNotIsInstance(h.exception, self.bm.TahakkukFisi)


class SorguBitisiTestleri(unittest.TestCase):
    def test_sona_erdi_yalnizca_sondaysa(self):
        from lucabot.gib_sorgu import sorgu_bitti_mi
        bitmis = ("İşlem Takip\n[82/82] AAC2026000116758 numaralı belge sistemde kayıtlıdır.\n"
                  "Fatura kaydetme işlemi sona erdi.\nOtomatik aşağı kaydır.\nKapat")
        self.assertTrue(sorgu_bitti_mi(bitmis))
        surmekte = ("İşlem Takip\nFatura listesi alma işlemi sona erdi.\n"
                    "[3/82] VEA2026000003479 numaralı belge sistemde kayıtlıdır.\nOtomatik aşağı kaydır.")
        self.assertFalse(sorgu_bitti_mi(surmekte))
        kirmizi = ("Sorgulama Tarihi: 26/09/2026 Hata mesajı: Belirtilen tarih aralığında fatura"
                   " bulunamadı. Bu hata GİB servislerinden alınmıştır.\nOtomatik aşağı kaydır.")
        self.assertFalse(sorgu_bitti_mi(kirmizi))
        self.assertFalse(sorgu_bitti_mi(""))


class DurdurDosyasiTestleri(unittest.TestCase):
    """Konsolsuz calisan arayuz botu sinyalle degil dosyayla durdurur."""

    def setUp(self):
        from lucabot import bekleme
        self.bekleme = bekleme
        self.eski = bekleme.DURDUR_DOSYASI
        self.d = Path(tempfile.mkdtemp())
        bekleme.DURDUR_DOSYASI = self.d / "durdur.istek"

    def tearDown(self):
        self.bekleme.DURDUR_DOSYASI = self.eski

    def test_bekleme_adimi_dosyayi_gorunce_durur(self):
        class Sayfa:
            def wait_for_timeout(self, ms):
                pass

            def is_closed(self):
                return False

        self.bekleme.nabiz(Sayfa(), 1)  # dosya yok: normal
        self.bekleme.DURDUR_DOSYASI.write_text("durdur")
        with self.assertRaises(KeyboardInterrupt):
            self.bekleme.kosulu_bekle(Sayfa(), lambda: False, 5000)  # kosul icindeki hatalar yutulur, bu yutulmaz
        self.assertFalse(self.bekleme.DURDUR_DOSYASI.exists())  # bir kez tuketilir
        self.bekleme.nabiz(Sayfa(), 1)  # tekrar durdurmaz


class YazTestleri(unittest.TestCase):
    def test_konsol_kapaninca_yazma_calismayi_durdurmaz(self):
        """Konsol penceresi kapaninca print "[Errno 22] Invalid argument" verir; gunluge yine yazilir."""
        from unittest import mock
        from lucabot import ortak
        with tempfile.TemporaryDirectory() as d:
            log = Path(d) / "calisma.log"
            for hata in (OSError(22, "Invalid argument"), ValueError("I/O operation on closed file")):
                with mock.patch("builtins.print", side_effect=hata):
                    ortak.yaz("deneme mesaji", log)  # hata firlatmamali
            self.assertEqual(log.read_text(encoding="utf-8").count("deneme mesaji"), 2)


class GecisAraciTestleri(unittest.TestCase):
    """gecis_rapor_birlestir.py: eski gunluk rapor.json'lari tek surekli rapora birlestirir."""

    def setUp(self):
        import gecis_rapor_birlestir
        self.arac = gecis_rapor_birlestir

    def test_eski_gunler_ve_mevcut_rapor_birlesir(self):
        with tempfile.TemporaryDirectory() as d:
            kok = Path(d) / "indirilenler"
            (kok / "2026-09-24").mkdir(parents=True)
            (kok / "2026-09-25").mkdir(parents=True)
            # eski format: "guncellenme" alani yok (ozellik eklenmeden once yazilmis kayitlar boyle)
            (kok / "2026-09-24" / "rapor.json").write_text(json.dumps({
                "AKIN COBAN": {"firma": "AKIN COBAN", "donem": "01/08/2026-31/08/2026",
                              "durumlar": {"e-arsiv-alis": "tamam", "e-fatura-alis": "fatura yok"},
                              "sayilar": {"e-arsiv-alis": 3, "e-fatura-alis": 0},
                              "iptal": {"e-arsiv-alis": 1}, "tevkifat": {"e-arsiv-alis": 1},
                              "inmeyen": {}, "faturalar": {}, "dosya": 2, "not": "",
                              "son": "24/09/2026 10:00", "matrah": {"e-arsiv-alis": 1000},
                              "kdv": {"e-arsiv-alis": 200}},
                "ESKI FIRMA": {"firma": "ESKI FIRMA", "durumlar": {"e-arsiv-alis": "fatura yok"},
                              "sayilar": {"e-arsiv-alis": 0}, "son": "24/09/2026 10:05"},
            }), encoding="utf-8")
            (kok / "2026-09-25" / "rapor.json").write_text(json.dumps({
                "AKIN COBAN": {"firma": "AKIN COBAN", "donem": "01/08/2026-31/08/2026",
                              "durumlar": {"e-fatura-satis": "tamam"},
                              "sayilar": {"e-fatura-satis": 5}, "son": "25/09/2026 11:00",
                              "matrah": {"e-fatura-satis": 400}, "kdv": {"e-fatura-satis": 80}},
            }), encoding="utf-8")
            # mevcut SUREKLI rapor (yeni koddan, "guncellenme" VAR): AKIN COBAN'in e-arsiv-alis'i
            # bugun tekrar calisip 5 fatura bulmus - en guncel deger bu olmali
            sonuc = yeni_sonuc("AKIN COBAN", "e-arsiv-alis")
            sonuc.update(durum="tamam", fatura_sayisi=5, matrah=1500, kdv=300)
            rapor.guncelle(kok, [sonuc], [], "e-arsiv-alis")

            self.assertEqual(self.arac.main.__module__, "gecis_rapor_birlestir")
            gunler = self.arac._gunluk_klasorler(kok)
            self.assertEqual([g.name for g in gunler], ["2026-09-24", "2026-09-25"])

            birlesik = {}
            for gun in gunler:
                self.arac._kaydi_birlestir(birlesik, self.arac._veriyi_oku(gun / "rapor.json"), gun.name)
            self.arac._kaydi_birlestir(birlesik, self.arac._veriyi_oku(kok / "rapor.json"), None)

            akin = birlesik["AKIN COBAN"]
            # bugunku (surekli rapordan gelen) deger onceki gunlerin verisini gecmeli
            self.assertEqual(akin["sayilar"]["e-arsiv-alis"], 5)
            self.assertEqual(akin["matrah"]["e-arsiv-alis"], 1500)
            # sadece gecmis gunlerde olan ekranlar korunmali
            self.assertEqual(akin["sayilar"]["e-fatura-alis"], 0)
            self.assertEqual(akin["sayilar"]["e-fatura-satis"], 5)
            # eski kayitta "guncellenme" yoktu; firma-geneli "son" alanindan turetilmis olmali
            self.assertEqual(akin["guncellenme"]["e-fatura-alis"], "24/09/2026 10:00")
            self.assertEqual(akin["guncellenme"]["e-fatura-satis"], "25/09/2026 11:00")
            self.assertIn("ESKI FIRMA", birlesik)

    def test_birlestirme_dosyayi_yedekler_ve_eskiye_dokunmaz(self):
        with tempfile.TemporaryDirectory() as d:
            kok = Path(d) / "indirilenler"
            gun = kok / "2026-09-24"
            gun.mkdir(parents=True)
            (gun / "rapor.json").write_text(json.dumps({
                "A": {"firma": "A", "durumlar": {"e-arsiv-alis": "tamam"},
                     "sayilar": {"e-arsiv-alis": 1}, "son": "24/09/2026 10:00"},
            }), encoding="utf-8")
            rapor.guncelle(kok, [yeni_sonuc("B", "e-arsiv-alis")], [], "e-arsiv-alis")
            eski_icerik = (gun / "rapor.json").read_text(encoding="utf-8")

            (Path(d) / "ayarlar.json").write_text(json.dumps({"indirme_klasoru": str(kok)}),
                                                  encoding="utf-8")
            import os
            onceki = os.environ.get("LUCA_BOT_AYAR")
            os.environ["LUCA_BOT_AYAR"] = str(Path(d) / "ayarlar.json")
            try:
                self.assertEqual(self.arac.main(), 0)
            finally:
                if onceki is None:
                    os.environ.pop("LUCA_BOT_AYAR", None)
                else:
                    os.environ["LUCA_BOT_AYAR"] = onceki

            self.assertEqual((gun / "rapor.json").read_text(encoding="utf-8"), eski_icerik)
            yedekler = [p for p in kok.iterdir() if p.name.startswith("rapor-birlestirme-oncesi")]
            self.assertEqual(len(yedekler), 1)
            self.assertTrue((yedekler[0] / "rapor.json").exists())
            birlesik = json.loads((kok / "rapor.json").read_text(encoding="utf-8"))
            self.assertEqual(set(birlesik), {"A", "B"})


if __name__ == "__main__":
    unittest.main()
