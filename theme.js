'use strict';
// Sayfa çizilmeden çalışır, seçili tema ilk anda görünür. Boş seçim: telefonun açık/koyu ayarı
const DARK_THEMES = ['koyu', 'yildizli'];
const systemDark = matchMedia('(prefers-color-scheme: dark)');
// Odanın kendi teması (yalnızca bu cihazda): oda kodu → tema. Olmayan oda telefonun ayarıyla görünür.
const roomThemes = () => JSON.parse(localStorage.getItem('su_room_themes')) ?? {};
// Açılan oda: adresteki, adres boşsa ana ekrandan açılınca son oda (app.js de böyle seçer)
function themeRoom() {
  const installed = window.native || navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  return location.hash.match(/^#\/room\/([\w-]+)/)?.[1] ?? (installed && !location.hash ? localStorage.getItem('su_last_room') : null);
}
function applyTheme() {
  const root = document.documentElement;
  root.dataset.theme = roomThemes()[themeRoom()] || localStorage.getItem('su_theme') || (systemDark.matches ? 'koyu' : 'sari');
  document.querySelector('[name="theme-color"]').content = getComputedStyle(root).getPropertyValue('--ground').trim();
  window.native?.bars(DARK_THEMES.includes(root.dataset.theme));
}
systemDark.onchange = applyTheme;
applyTheme();
