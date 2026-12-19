'use strict';
// Yalnızca iPhone uygulamasına girer (dev/ios.mjs ekler), web sitesi bu dosyayı yüklemez
{
  const [App, PushNotifications, Share, Haptics, SystemBars, Widget] = ['App', 'PushNotifications', 'Share', 'Haptics', 'SystemBars', 'Widget']
    .map((name) => Capacitor.registerPlugin(name));

  window.native = {
    site: 'https://www.stampapp.online/', // davet linki uygulaması olmayanda da açılsın
    permission: 'default',
    async check() {
      const { receive } = await PushNotifications.checkPermissions();
      this.permission = receive === 'prompt' ? 'default' : receive;
    },
    async request() {
      await PushNotifications.requestPermissions();
      await this.check();
    },
    // Apple'ın bu cihaza verdiği bildirim adresi. Değişebilir, her açılışta yeniden istenir.
    endpoint() {
      return this.address ??= new Promise((done, fail) => {
        PushNotifications.addListener('registration', ({ value }) => done('https://api.push.apple.com/3/device/' + value));
        PushNotifications.addListener('registrationError', ({ error }) => fail(new Error(error)));
        PushNotifications.register();
        setTimeout(() => fail(new Error('timeout')), 15000); // Apple'a ulaşılamayan ağda hiç cevap gelmez
      }).catch((e) => {
        this.address = null;
        throw e;
      });
    },
    share: (text, url) => Share.share({ text, url }),
    buzz: () => Haptics.impact({ style: 'LIGHT' }),
    bars: (dark) => SystemBars.setStyle({ style: dark ? 'DARK' : 'LIGHT' }),
    // Ana ekrandaki widget: son açılan odanın hali. oturum yoksa widget boşalır. Aynı hal ikinci kez gönderilmez.
    widget(oturum, oda) {
      const json = oturum && JSON.stringify({ oturum, oda });
      if (json === this.sent) return;
      this.sent = json;
      Widget.save(json ? { json } : {}).catch(() => { this.sent = undefined; });
    },
    // open: dokunulan davet linki ya da bildirim ('#/room/...'). received: uygulama açıkken gelen bildirim.
    listen(open, received) {
      const room = (code) => /^[\w-]+$/.test(code ?? '') && open('#/room/' + code);
      App.addListener('appUrlOpen', ({ url }) => room(url.match(/#\/room\/([\w-]+)/)?.[1]));
      PushNotifications.addListener('pushNotificationActionPerformed', ({ notification }) => room(notification.data?.code));
      PushNotifications.addListener('pushNotificationReceived', ({ title, body, data }) => received(title, body, data?.code));
    },
  };
}
