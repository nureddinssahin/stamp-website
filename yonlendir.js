'use strict';
// Kök adres tanıtım sayfasıdır. Davet linki, ana ekrandan açan ve oturumu açık kişi sayfa çizilmeden uygulamaya (/app) geçer.
// ?tanitim: oturumu açık kişi de tanıtımı görsün
{
  const invited = () => /^#\/room\/[\w-]/.test(location.hash);
  const open = () => {
    document.documentElement.hidden = true; // uygulama gelene kadar tanıtım görünüp kaybolmasın
    location.replace('app' + location.hash);
  };
  const installed = () => navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  // su_token hesabı olmayanda da vardır. su_user çıkıştan sonra da kalır, su_out o zaman yazılır (app.js).
  const signedIn = () => localStorage.getItem('su_user') && !localStorage.getItem('su_out');

  if (invited() || (!new URLSearchParams(location.search).has('tanitim') && (installed() || signedIn()))) open();
  addEventListener('hashchange', () => { if (invited()) open(); }); // açık tanıtım sekmesine yapıştırılan davet linki
}
