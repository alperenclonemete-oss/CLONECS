# Vantap GG web sürümü

## Yayın ve veri sınırları

Mevcut FastAPI servisi ve statik dosyalar birlikte yayınlanır. Yeni paket, derleme adımı veya veritabanı geçişi gerekmez. Steam, FACEIT ve maç işçisi ayarları korunur.

- Antrenmanda ve misafir seçiminde yalnızca güncel olarak işaretlenmiş, adresi geçerli, doluluk bilgisi mevcut ve boş yeri olan sunucular önerilir. Öneriler 90 saniye içinde yenileme ister. Bağlanırken yer kalacağı garanti edilmez. Harita eşleşmesine öncelik verilir. Şehir seçilmediyse Avrupa saat dilimlerinde Avrupa bölgesine, ardından oyuncu sayısına bakılır. Bu, gecikme ölçümü değildir.
- CLONE_WARMUP_ADDRESS isteğe bağlıdır. Kendi hizmetimiz hazır olana kadar boş bırakılır. Sonradan genel IPv4 ve port girilirse, doğrulanmamış bağlantı olarak ayrıca gösterilir.
- Ping alanı oyuncunun CS2'de gördüğü ms değerini geçici olarak kullanır. HTTP sürelerinden oyun pingi hesaplanmaz. Yenileme, oturum değişimi veya 15 dakika sonunda ölçüm geçerliliğini kaybeder.
- /api/rankings, kurulumda 26 Ekim 2026 tarihli 29 takımlık yerel arşivi kullanır. HLTV web sayfası taranmaz. [Kullanım koşulları](https://www.hltv.org/terms) gereği yalnızca izinli bir veri dışa aktarımı bağlanmalıdır.
- CLONE_LICENSED_RANKING_URL isteğe bağlı HTTPS JSON kaynağıdır. Yapı static/hltv-top30.json ile aynıdır. ranking_date ISO günüdür. source_url herkese açık HTTPS kaynak sayfasıdır. teams dizisinde rank 1–30, name ve tam beş benzersiz isimden oluşan players beklenir. İsteğe bağlı logo_urls nesnesinde sıra numarası anahtar, izinli herkese açık HTTPS görsel adresi değerdir. Kaynak özel erişim bilgisini yayımlanan alanlara koymamalıdır.
- Yetkili URL tanımlanırsa her çalışan web süreci açılışta ve 24 saat arayla denetler. Süreç uyurken kontrol yapılmaz. Hatalarda bellekteki son başarılı yanıt, yeniden başlatma sonrasında yerel arşiv kullanılır. Liste tarihi ile kontrol tarihi ayrıdır. Oyuncu ayarları ve fotoğrafları ayrı kaynaklardandır.
- [GamerLegion amblemi](https://www.gamerlegion.gg/cdn/shop/files/Core_Logo_White_Black.svg?v=1697103240&width=50) kulübün vektör dosyasıdır. magic için [CSBud](https://csbud.gg/teams) üzerinden 200 × 116 piksellik görsel kullanılır. Yerel amblemlerin kaynakları static/team-logo-sources.json içinde tutulur. Takım sayfasındaki PandaScore kadrosu, arşivdeki sıralamadan bağımsızdır.
- Mirage CT dış rehberleri [CS2Tricks](https://www.cs2tricks.com/) üzerinde açılır. Duruş şemaları kayıtlı konum ve bakış açısından çizilir. Fotoğraf, oyun içi doğrulama veya yeni bir radar noktası sayılmaz. [CS2Strat](https://www.cs2strat.com/maps/mirage) kaynaklı planlar ile rol provalarının şematik rotaları ayrı tutulur.

## Kontroller

- Python için pytest, JavaScript için node --test tests/*.test.cjs çalıştırılır. Gerçek demo testi için tests/fixture.dem ve requirements-worker.txt gerekir. Demolar Git'e eklenmez.
- Playwright kurulu bir ortamda node tests/quality.browser.cjs, node tests/motion.browser.cjs ve node tests/languages.browser.cjs çalıştırılır. BROWSER_PATH ile Chromium tabanlı tarayıcı belirtilebilir. Tarayıcı testleri tekrarlanabilirlik için yerel yanıtlar kullanır.
- Canlı kaynaklar ayrıca kontrol edilir. FACEIT özetinde yalnızca sonucu belli maçlar sayılır. Bir maç noktasından özet, dört alt grafik ve varsa FACEIT oda bağlantısı karşılaştırılır. Steam için gerçek maç tarihi yoksa kayıt sırası gösterilir.
- Manuel kontrolde klavye ile kartları açıp kapatın, X düğmesini ve Escape tuşunu deneyin. Mirage tekrar düğmesi atışı başa almalı, kaydırmadan ilerletmemelidir. Hareket azaltıldığında tarif doğrudan okunabilmelidir.
