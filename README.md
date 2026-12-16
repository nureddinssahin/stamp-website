# SipSync

Arkadaşlarla aynı odada, üyeliksiz ve canlı su takibi. Statik site (HTML, JS, Tailwind CSS) + Supabase.

## Kurulum

1. [supabase.com](https://supabase.com) üzerinde ücretsiz bir proje aç.
2. **SQL Editor**'e `supabase/` içindeki dosyaları sırayla (`schema.sql`, `002_gunler.sql`, `003_ozellikler.sql`, `004_rozetler.sql`, `005_bildirim.sql`, `006_akilli_hatirlatma.sql`, `007_ayrilma.sql`) yapıştırıp birer kez çalıştır.
   Bildirimler için **Edge Functions**'ta `bright-responder` adıyla (`kick_push` bu adı çağırır) `supabase/functions/push/index.ts` dosyasını yayınla, JWT doğrulamasını kapat
   ve fonksiyonu bir kez çağır (imza anahtarını üretir).
3. **Realtime > Settings** altında "Allow public access" açık olsun.
4. **Project Settings** içinden proje URL'sini ve **publishable** anahtarı `config.js` dosyasına yaz.
   `secret` / `service_role` anahtarını asla yazma.
5. Dosyaları siteye yükle. `node_modules` gerekmez.

## Yerelde deneme

```
npm install
npm start      # http://localhost:5173 (Supabase gerekmez, veri kapanınca silinir)
npm test       # veritabanı güvenlik testleri
npm run css    # index.html, app.js veya src/input.css'te stil değişince
```

## Güvenlik

- Tarayıcı rastgele bir `user_token` üretir ve `localStorage`'da saklar. Veritabanında yalnızca SHA-256 özeti durur.
- Tablolar RLS ile tamamen kapalıdır. Her yazma, token'ı doğrulayan bir veritabanı fonksiyonundan geçer.
- Canlı kanal yalnızca "değişti" der, veri taşımaz. Sahte mesaj kimsenin verisini değiştiremez.
- Oda linkini bilen herkes odayı görebilir ve katılabilir.

## Bilinen sınırlar

- Oda, kurucusu silene kadar kalır. Bütün günler saklanır, ekranda son 30 gün görünür.
- Kurucunun tarayıcı verisi silinirse oda yalnızca Supabase panelinden silinebilir.
- Tarayıcı verisi silinirse token kaybolur. Kişi odaya yeni biri olarak katılır.
- Telefon kilitliyken bildirim için her cihazda "Bildirimleri aç" düğmesine basılmalıdır.
- iPhone'da bildirim için site ana ekrana eklenmelidir. Ana ekrandaki uygulama Safari'den ayrı veri tutar:
  Ayarlar'daki kişisel linki uygulamaya yapıştırınca aynı kişi olarak devam edilir. Link gizli kimliği taşır, paylaşılmamalıdır.
