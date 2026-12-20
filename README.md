# GluBlu

Arkadaşlarla aynı odada, canlı su takibi. Statik site (HTML, JS, Tailwind CSS) + Supabase.

## Kurulum

1. [supabase.com](https://supabase.com) üzerinde ücretsiz bir proje aç.
2. **SQL Editor**'e `supabase/` içindeki dosyaları sırayla (`schema.sql`, `002_gunler.sql`, `003_ozellikler.sql`, `004_rozetler.sql`, `005_bildirim.sql`, `006_akilli_hatirlatma.sql`, `007_ayrilma.sql`, `008_hesaplar.sql`, `009_gelistirmeler.sql`, `010_icecekler.sql`, `011_guvenlik.sql`, `012_duzeltmeler.sql`, `013_gecmis.sql`, `014_bildirim.sql`, `015_uyku.sql`, `016_oda.sql`, en son `017_mola.sql`, `018_hatira.sql`, `019_oda_hali.sql`, `020_istatistik.sql`) yapıştırıp birer kez çalıştır.
   Bildirimler için **Edge Functions**'ta `bright-responder` adıyla (`kick_push` bu adı çağırır) `supabase/functions/push/index.ts` dosyasını yayınla, JWT doğrulamasını kapat
   ve fonksiyonu bir kez çağır (imza anahtarını üretir).
3. **Realtime > Settings** altında "Allow public access" açık olsun.
4. **Project Settings** içinden proje URL'sini ve **publishable** anahtarı `config.js` dosyasına yaz.
   `secret` / `service_role` anahtarını asla yazma. Aynı adresi `app.html` başındaki `Content-Security-Policy` satırına da
   `https://` ve `wss://` olarak yaz, yoksa tarayıcı bağlantıyı engeller.
5. Dosyaları siteye yükle. `node_modules` gerekmez.

## Sayfalar

- `index.html` tanıtım, `app.html` uygulamadır. iPhone uygulamasına yalnızca `app.html` girer.
- Uygulamanın adresi `/app`'tir. Vercel'de bunu `vercel.json` sağlar, GitHub Pages kendisi açar. `/app.html` de çalışır, adresi `/app` olur.
  `cleanUrls` açılmamalı: Apple'da kayıtlı `gizlilik.html` adresini yönlendirir.
- `yonlendir.js` kök adresten uygulamaya geçirir: davet linki (`/#/room/KOD`), ana ekrandan açılış ve açık oturum.
  Oturum açıkken tanıtımı görmek için `/?tanitim`.
- Davet linkleri hep kök adresle paylaşılır, iPhone uygulaması yalnızca onları açar.
- `manifest.webmanifest` içindeki `start_url` kök adres kalmalı. Değişirse telefonlar onu ayrı bir uygulama sayar.

## Yerelde deneme

```
npm install
npm start      # http://localhost:5173 (Supabase gerekmez, veri kapanınca silinir)
npm test       # veritabanı güvenlik ve yönlendirme testleri
npm run css    # app.html, app.js veya src/input.css'te stil değişince
```

Yayınlamadan önce `index.html`, `app.html` ve `gizlilik.html` içindeki `?v=` sayılarını artır. Yoksa yeni sayfa telefonda kalan eski dosyalarla karışır ve açılmaz.

Yazı tipi Nunito `fonts/` klasöründedir (SIL Open Font License, `fonts/OFL.txt`).

## Güvenlik

- Hesap yalnızca kullanıcı adı ve şifredir. Şifre bcrypt ile, oturum anahtarı ve kurtarma kodu SHA-256 özetiyle saklanır.
- 10 yanlış şifreden sonra giriş 15 dakika kilitlenir. Kurtarma kodu kilitliyken de çalışır.
- Şifre değiştirmek için eski şifre gerekir. Her giriş, kayıt ve şifre işlemi oturum anahtarını yeniler, eski kopyası geçmez.
- Sınırlar: hesap başına 30 oda ve 20 cihaz, günde 200 su kaydı, bir kişiye 5 dakikada 5 dürtme. Su molası daveti: aynı kişiye saatte bir, kişi başına saatte en çok 3 gönderme ve 3 alma.
- Tablolar RLS ile tamamen kapalıdır. Her yazma, token'ı doğrulayan bir veritabanı fonksiyonundan geçer.
- Canlı kanal yalnızca "değişti" der, veri taşımaz. Sahte mesaj kimsenin verisini değiştiremez.
- Oda linkini bilen herkes odayı görebilir ve katılabilir.

## Bilinen sınırlar

- Oda, kurucusu silene kadar kalır. Bütün günler saklanır. Geçmiş sekmesi kendi günlerinin hepsini gösterir, odadaki "Önceki günler" son 30 günü.
- E-posta olmadığı için şifresini ve kurtarma kodunu kaybeden kişi hesabını geri alamaz.
- Odadan çıkarılan kişi davet linkini biliyorsa yeniden katılabilir.
- Hesabını silen kişi arkadaşlarının geçmişinden de çıkar, birlikte kazanılan altın rozetler normale dönebilir.
- Su eklenince kişinin diğer odaları en geç 30 saniyede güncellenir.
- Telefon kilitliyken bildirim için her cihazda Profil > Bildirimler penceresinden "Bildirimleri aç" düğmesine basılmalıdır.
- iPhone'da bildirim için site ana ekrana eklenmelidir. Ana ekrandaki uygulama Safari'den ayrı veri tutar,
  orada bir kez daha giriş yapılır.
