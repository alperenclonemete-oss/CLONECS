# Vantap GG web sürümü

## Yayın ve veri sınırları

Mevcut FastAPI servisi ve statik dosyalar birlikte yayınlanır. Yeni paket, derleme adımı veya veritabanı geçişi gerekmez. Steam, FACEIT ve maç işçisi ayarları korunur.

- Antrenmanda ve misafir seçiminde yalnızca güncel olarak işaretlenmiş, adresi geçerli, doluluk bilgisi mevcut ve boş yeri olan sunucular önerilir. Öneriler 90 saniye içinde yenileme ister. Bağlanırken yer kalacağı garanti edilmez. Harita eşleşmesine öncelik verilir. Sıralama oyuncunun şehrine olan uzaklığa göredir, boş sunucular sona kalır.
- CLONE_WARMUP_ADDRESS isteğe bağlıdır. Kendi hizmetimiz hazır olana kadar boş bırakılır. Sonradan genel IPv4 ve port girilirse, doğrulanmamış bağlantı olarak ayrıca gösterilir.
- `~` işaretli ping, tarayıcının saat diliminden ya da seçilen şehirden hesaplanan uzaklık tahminidir, ölçüm değildir. Oyuncu CS2'de gördüğü değeri girerse o konumdaki bütün sunuculara uygulanır ve bu tarayıcıda saklanır.
- Sunucu listesi yalnızca on yarışma haritasını ve DM, HS, Pistol, AWP, Retake, 1v1, 5v5 modlarını gösterir. Her konumdan en uygun üç sunucu çıkar; konum seçilirse o konumun hepsi listelenir.
- /api/rankings, Valve'ın GitHub'da yayımladığı aylık dünya sıralamasını kullanır. Yayındaki sunucu günde bir kez yeni liste var mı diye bakar ve yalnızca sıra ile puanı günceller. Kontrol başarısız olursa static/pro-teams.json gösterilir.
- Kadrolar, crosshair ve viewmodel ayarları elle yenilenir: önce tools/pro/demo_settings.py demoları okur, sonra tools/pro/build.cjs siteye işler. CSGO- ile başlayan eski kodlar oyunda çalışmadığı için hiçbir yerde kullanılmaz.
- [GamerLegion amblemi](https://www.gamerlegion.gg/cdn/shop/files/Core_Logo_White_Black.svg?v=1697103240&width=50) kulübün vektör dosyasıdır. magic için [CSBud](https://csbud.gg/teams) üzerinden 200 × 116 piksellik görsel kullanılır. Yerel amblemlerin kaynakları static/team-logo-sources.json içinde tutulur. Takım sayfasındaki PandaScore kadrosu, arşivdeki sıralamadan bağımsızdır.
- Mirage CT dış rehberleri [CS2Tricks](https://www.cs2tricks.com/) üzerinde açılır. Duruş şemaları kayıtlı konum ve bakış açısından çizilir. Fotoğraf, oyun içi doğrulama veya yeni bir radar noktası sayılmaz. [CS2Strat](https://www.cs2strat.com/maps/mirage) kaynaklı planlar ile rol provalarının şematik rotaları ayrı tutulur.

- Hukuki sayfalar `pages/` klasöründedir. OPERATOR_NAME ve CONTACT_EMAIL dolana kadar 404 verir; kayıtta e-posta ve onay da o zaman istenir. Metin değişince account_store.py içindeki LEGAL_VERSION yenilenir, sayfadaki tarih oradan gelir.

- Steam mesaj botu varsayılan olarak kapalıdır ve STEAM_BOT_ID yoksa ayarlarda görünmez. Yalnızca mesajı kendisi açan oyuncuya, maç başına bir kez yazar. Steam'in kuralları otomatik kullanımı yasaklar; açma kararı site sahibinindir ve bot, maç takibinin kullandığı hesaptan ayrı bir hesapla çalıştırılmalıdır. Bot açılmadan önce gizlilik metnine mesaj ayarı da eklenir.

- Yeni tablolar ve sütunlar ilk açılışta kendiliğinden eklenir. tools/backup.sql hesap tablolarının günlük kopyasını kurar, bir kez Supabase'de çalıştırılır.

## Ayarlar

Hepsi Render'daki ortam ayarlarına yazılır, koda yazılmaz. Hangisinin eksik olduğu `/admin` sayfasında görünür.

- Site sahibi: OPERATOR_NAME, CONTACT_EMAIL. Satış için ayrıca OPERATOR_ADDRESS.
- E-posta: GOOGLE_MAIL_URL. Şirket mailinin Google hesabında bir Apps Script projesi: Gmail API hizmeti eklenir, tools/google-mail.gs kod olarak, tools/google-mail.json ise appsscript.json olarak yapıştırılır. MailApp kullanılmaz, yeni Workspace hesaplarında Google onu "Message rejected" diye geri çevirir. Proje "Web uygulaması" olarak yayınlanır, "Şu kullanıcı olarak yürüt: Ben", "Erişimi olanlar: Herkes". Adres parola gibi saklanır. İkinci kilit isteğe bağlıdır: aynı gizli yazı önce Render'a GOOGLE_MAIL_KEY, sonra betiğin komut dosyası özelliklerine ANAHTAR olarak girilir. GOOGLE_MAIL_URL boşsa parola yalnızca Steam ile yenilenir. Google günde 1.500 maile izin verir; yetmezse yerine RESEND_API_KEY ve MAIL_FROM girilir.
- Ödeme: BILLING_PROVIDER boşken her şey ücretsizdir. `paddle` için PADDLE_API_KEY, PADDLE_CLIENT_TOKEN, PADDLE_WEBHOOK_SECRET ve PADDLE_PRICE_PLUS gerekir. Paddle'a verilecek bildirim adresi `/api/billing/webhook/paddle`, ödeme sayfası `/plus`. Deneme (sandbox) anahtarlarıyla canlı sitede sayfayı yalnızca site sahibi kullanabilir.
- Başka bir ödeme şirketi: billing_paddle.py ile aynı işlevleri veren bir dosya yazılır ve billing.py içindeki `provider()` listesine eklenir. Sayfalar ve kayıtlar değişmez.

## Kontroller

- Python için pytest, JavaScript için node --test tests/*.test.cjs çalıştırılır. Gerçek demo testi için tests/fixture.dem ve requirements-worker.txt gerekir. Demolar Git'e eklenmez.
- Playwright kurulu bir ortamda node tests/quality.browser.cjs, node tests/motion.browser.cjs ve node tests/languages.browser.cjs çalıştırılır. BROWSER_PATH ile Chromium tabanlı tarayıcı belirtilebilir. Tarayıcı testleri tekrarlanabilirlik için yerel yanıtlar kullanır.
- Canlı kaynaklar ayrıca kontrol edilir. FACEIT özetinde yalnızca sonucu belli maçlar sayılır. Bir maç noktasından özet, dört alt grafik ve varsa FACEIT oda bağlantısı karşılaştırılır. Steam için gerçek maç tarihi yoksa kayıt sırası gösterilir.
- Manuel kontrolde klavye ile kartları açıp kapatın, X düğmesini ve Escape tuşunu deneyin. Mirage tekrar düğmesi atışı başa almalı, kaydırmadan ilerletmemelidir. Hareket azaltıldığında tarif doğrudan okunabilmelidir.
