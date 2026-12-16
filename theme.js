'use strict';
// Sayfa çizilmeden çalışır, seçili tema ilk anda görünür. Boş seçim: telefonun açık/koyu ayarı
const systemDark = matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  const root = document.documentElement;
  root.dataset.theme = localStorage.getItem('su_theme') || (systemDark.matches ? 'koyu' : 'sari');
  document.querySelector('[name="theme-color"]').content = getComputedStyle(root).getPropertyValue('--ground').trim();
  window.native?.bars(root.dataset.theme === 'koyu');
}
systemDark.onchange = applyTheme;
applyTheme();
