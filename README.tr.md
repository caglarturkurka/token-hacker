# AI Token Hacker · bağımsız yerel prototip 0.1

[English](README.md)

Node.js 24.12+ kullan. CLI için npm install gerekmez, yalnızca typecheck yerel geliştirme bağımlılıkları ister. API anahtarı, Docker veya Claude Code eklentisi gerekmez. Windows PowerShell için aşağıdaki komutları kullan. Linux ve macOS üzerinde npm.cmd yerine npm yaz.

    node -v
    npm.cmd test
    npm.cmd run demo
    npm.cmd run th -- compact examples/test.log

Demo 3 sentetik satır içerir. Bir kopya elenir. 180 giriş + 60 çıkış + 200 cache yazımı + 200 cache okuması = 640 token. Tekrar okuma sinyali 1 olmalı. Örnek test çıktısında 12 aynı başarı satırı özetlenir. Hata olduğu gibi kalır.

## Kendi kullanımını incele

Bu komutları yerel terminalinde kendin çalıştır. Ham kayıtları sohbetlere yükleme.

    npm.cmd run report
    npm.cmd run --silent th -- report --json
    npm.cmd run th -- report --path "C:\Logs\session.jsonl"
    npm.cmd run th -- report --path "C:\Logs\selected-project"

İlk iki komut CLAUDE_CONFIG_DIR altındaki projects klasörünü veya varsayılan olarak kullanıcı dizinindeki .claude/projects klasörünü tarar. Alt klasörler de dahil edilir. Belirli bir oturum için --path kullan. Bu sürüm yalnızca desteklenen JSONL biçimindeki yerel kayıtları tarar. Kayıt yoksa demo yine çalışır. Çıkış kodları 0 başarılı, 1 argüman veya dosya hatası, 2 uygun istek bulunamadı.

## Raporu yorumla

- total genel toplamdır. project ve model aynı toplamın ayrı kırılımlarıdır. Birbirine ekleme. P1 gibi proje kodları o çalıştırmadaki ilk seviye klasör sırasıdır. Doğrudan kökteki dosyalar P0 olur.
- message.usage içindeki dört sayacı toplar. Cache okuması yeni içerik değildir. Toplam, dolu context uzunluğu, abonelik kotası, fatura veya tasarruf anlamına gelmez.
- Aynı message.id ve requestId için, dosyalar arasında da, tek kayıt tutar. requestId eksik kayıt, aynı mesajın bilinen tek isteği varsa onunla birleşir. Birden çok istek varsa toplama katılmaz ve ambiguousRequestIds artar. Çakışan sayaçlarda dört alanın tümünde diğerlerini kapsayan kayıt sıradan bağımsız seçilir (monotonicUpdates). Böyle bir kayıt yoksa ilk en büyük aday tutulur ve ambiguousSnapshots artar. conflicts bu ikisinin toplamıdır. Eksik cache alanları sıfır kabul edilir ve missingCacheFields artar. Eksik kimlikler, geçersiz değerler veya silinmiş geçmiş eksik sayım yapabilir. Aynı olayın farklı kimliklerle yazılması fazla sayıma yol açabilir.
- repeatReadSignals aynı oturum, alt ajan, dosya ve aralık için yinelenen Read çağrılarını sayar. Dosya değişmiş veya ilk çağrı başarısız olmuş olabilir. Boşa harcanan token sayısını ölçmez.
- Tek oturumu Claude Code /usage ile karşılaştırırken zaman aralığını ve alt ajan kapsamını eşleştir. Biçim değişebilir. Kaynak https://code.claude.com/docs/en/costs
- CLI ağ erişimi kullanmaz. Rapor prompt, dosya yolu veya komut içeriği yazmaz. Büyük geçmişlerde bellek kullanımı benzersiz mesaj ve okuma sayısıyla artar.

## Günlere ve israf sinyallerine bak

    npm.cmd run th -- report --by-day --timezone Europe/Istanbul
    npm.cmd run th -- report --insights
    npm.cmd run th -- demo --insights --by-day --timezone UTC

- --by-day saat dilimini açıkça ister. Tekilleştirmeden sonra gün ve oturum (S1, S2) kırılımı verir. Kopyalarda en erken kayıt geçerlidir. Zamanı olmayan veya saat farkı belirtmeyen kayıtlar unknown gününe girer. S numaraları yalnızca o rapor içinde geçerlidir.
- --insights aynı oturum ve alt ajanda aynı dosya aralığının yeniden okunmasını arar. noKnownChange (moderate): arada bilinen değişiklik yok. possibleExternalChange (low): arada Bash gibi dosya değiştirebilecek bir araç çalıştı. missingResult ve uncertainOrder (low): kayıt yetersiz. Aynı dosyaya Write/Edit veya başarısız okuma sayımı sıfırlar.
- repeatReadSignals daha kaba bir sayımdır, düzenlemeleri dikkate almaz. insights.repeatedReads ile toplama.
- failures.loops: 20 araç çağrısı içinde aynı aracın aynı hatayı üç kez vermesi. sameInput aynı komutun, changedInput farklı komutların aynı hatayı aldığını gösterir. retries bir hatadan sonra aynı komutun yeniden denenmesidir, tek başına sorun değildir. recovered değerleri sonunda başarılı olanlardır.
- Bunlar varsayımdır, israf edilen token sayısı değildir.

## Hangi araç ne kadar metin döndürüyor

    npm.cmd run th -- report --tools

Araç bazında çağrı sayısını ve sonuç boyutunu gösterir. Kabuk komutları test, git, install, build ve other olarak ayrılır. Boyutlar bayttır, token değildir. Bilinmeyen araç ve MCP adları gösterilmez, tek satırda toplanır.

## Test çıktısını kısalt

    npm.cmd run --silent th -- compact test.log
    npm.cmd run --silent th -- compact test.log --summarize-passes
    npm.cmd run --silent th -- compact test.log --raw
    npm.cmd test | npm.cmd run --silent th -- compact --stdin

- Varsayılan mod yalnızca arka arkaya gelen, birebir aynı ve en az üç başarı satırını (PASS, ✓, ✔, √) özetler. Hata, uyarı, stack trace, özet ve tanınmayan satırlar aynen kalır. Bu yüzden her testin adı veya süresi farklıysa kazanç sıfır olabilir. Bu projenin kendi test çıktısında sıfırdır.
- --summarize-passes arka arkaya gelen en az üç başarı satırını adları farklı olsa da tek bir sayıyla değiştirir. Test adları kaybolur, gerekirse --raw kullan. Bu projenin kendi test çıktısı 4068 bayttan 1228 bayta indi. İçinde error, fail, warn, timeout gibi sözcükler geçen satırlar başarılı görünse de kalır.
- --raw tam çıktıyı verir. İkili veri, geçersiz UTF-8, UTF-16, 1 MiB üstü satır veya 8 MiB üstü girdi değiştirilmeden geçer, nedeni stderr üzerinde yazar.
- stdout metni, stderr bayt sayılarını taşır. Bayt azalması token tasarrufu değildir. stdout ham metin içerebilir, özel verileri paylaşma. Orijinal dosya değişmez. Claude Code'a kendiliğinden bağlanmaz.
- Çıkış kodu senin sorumluluğundadır. compact, test başarısız olsa da 0 döner. Testin kodunu korumak için:

PowerShell 7.4+ (Windows PowerShell 5.1 metni UTF-16 kaydeder veya yeniden kodlar, dosya değiştirilmeden geçer):

    npm.cmd test > test.log; $code = $LASTEXITCODE
    npm.cmd run --silent th -- compact test.log
    exit $code

Bash:

    set -o pipefail
    npm test | npm run --silent th -- compact --stdin

## İsteğe bağlı Claude Code hook'u

Hook, başarılı test satırlarını Claude görmeden önce kendiliğinden kısaltır. Hiçbir şey otomatik kurulmaz. Ayarı yazdırıp ~/.claude/settings.json (tüm projeler) veya projenin .claude/settings.local.json dosyasına kendin ekle:

    npm.cmd run --silent th -- hook-config

- Yalnızca tanınan test komutlarında (npm test, vitest, jest, node --test gibi) ve en az 200 bayt kazanç varsa çalışır.
- Komutu, çıkış kodunu ve izinleri değiştirmez. Belirsiz durumda Claude özgün çıktıyı görür.
- Tam çıktı için Bash'te TH_RAW=1 npm test, PowerShell'de $env:TH_RAW=1; npm test kullan.
- Başarısız test çalıştırmalarını kısaltmaz. Claude Code yalnızca başarılı komutların çıktısını değiştirmeye izin verir.
- Her kabuk komutundan sonra Node başlatır. Geliştirme makinesinde yaklaşık 0,3 saniye sürdü.
- Sentetik verilerle test edildi, canlı oturumda henüz doğrulanmadı.

Kaldırmak için ayardaki girdiyi sil.

## Kapsam ve biçim varsayımları

- coverage.complete false ise bazı kullanım toplama girmemiş olabilir. Nedenler coverage.incomplete içindedir. coverage.uncertain sayılan ama varsayıma dayanan değerleri gösterir. complete true yalnızca seçilen dosyalarda bilinen bir boşluk olmadığını söyler. Silinmiş geçmişi bilemez.
- Beklenen satır: type "assistant", message.id, message.usage (input_tokens ve output_tokens zorunlu tam sayı, iki cache alanı isteğe bağlı). requestId, sessionId, agentId, timestamp ve message.model isteğe bağlıdır. --insights ayrıca tool_use ve tool_result bloklarını (id, name, input, tool_use_id, is_error) kullanır. Bu biçim resmi bir sözleşme değildir, değişebilir.
- usage.cache_creation içindeki süre kırılımı ayrıca toplanmaz.
- Sınırlar: satır başına 32 MiB, sayaç başına 1 milyar, 2 milyon benzersiz istek, 100 bin dosya, 32 klasör derinliği. Aşımlar atlanır ve raporlanır. Bağlantılar (symlink, junction) izlenmez.
- Sonu yarım kalan son satır truncatedLines olur. Yazılmakta olan bir oturumda normaldir.

## Geliştirme

    npm.cmd ci --ignore-scripts
    npm.cmd run typecheck
    npm.cmd test

Kaynak sırası: discover (dosya bulma), lines (akış), adapter (Claude biçimi), aggregate (tekilleştirme ve toplam), days ve insights (isteğe bağlı bölümler), present (çıktı). compact bağımsızdır.

## Claude Code ile devam et

Proje kökünde claude çalıştır. START.md içindeki ilk mesajı ver. Sonraki aşamaları sırayla, her seferinde bir dosya seçerek çalıştır. STATUS.md ilerlemeyi kaydeder.
