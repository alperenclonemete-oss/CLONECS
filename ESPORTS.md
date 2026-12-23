# E-spor sayfası

Maçlar, sonuçlar, bracket, kadro ve puan durumu PandaScore'dan gelir. HLTV kazıma yoktur.

## Açmak
1. PandaScore hesabında ücretsiz Fixtures planını ve bir API token oluştur.
2. Render'da web servisinin Environment bölümüne `PANDASCORE_TOKEN` ekle. Token tarayıcı koduna, Git'e veya sohbete konmaz.
3. Servisi yeniden dağıt ve E-spor sekmesinde gerçek maçları kontrol et.

## Sayfa
- `#/esports`: büyük turnuva ve bracket'i, sıradaki maçlar ve sonuçlar, turnuva listesi.
- `#/esports/event/ID`: bir turnuvanın bölümleri, bracket'i veya puan durumu.
- `#/esports/match/ID`: skor, haritaları kazananlar, yayın, takvim dosyası, kadrolar (Pro Config ayarlarına bağlanır) ve bizdeki 2D round'lar.
- Skorları gizle: ileri turların takımlarını, şampiyonu ve puan durumunu da saklar. Favoriler ve bu tercih tarayıcıda, hesap başına tutulur.

## Sunucu
`esports_routes.py` yalnızca api.pandascore.co'ya gider ve sayfanın gösterdiği alanları gönderir (turnuva listesi 4,3 MB yerine yaklaşık 45 KB). Aynı anda gelen aynı sorular tek isteğe iner. Önbellek 150 kayıt, dış istek sınırı saatte 500 (ücretsiz plan 1.000 verir), 429 cevabında 60 saniye ara. Sağlayıcı cevap vermezse son veri zamanıyla birlikte kalır. Birden çok web sunucusu kullanılırsa sayaç ve önbellek ortak bir yere taşınmalıdır.

Ücretsiz plan harita adını, round skorunu ve oyuncu istatistiğini vermez; bu yüzden sayfada yoklar. Valve turnuvalarında bahis adı yasak olduğu için 1win THE ONE, BetBoom BB Team adıyla oynar: eşleşme `RENAMED` listesinde.

Kaynak: https://developers.pandascore.co/docs/plan-reference

## Test
`tests/test_esports.py`, `tests/esports.browser.cjs`. Uydurma maçlar `tests/esports-fixture.cjs` içinde; `node tools/build-esports-preview.cjs` bunlarla bir önizleme sayfası yazar.
