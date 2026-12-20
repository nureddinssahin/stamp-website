'use strict';
// Temaların manzarası ve oda kutularının içi. CSP yüzünden çizimlerde style="" yok: biçim nitelikleri ve styles.css'teki sınıflar.
// 390 genişliğe göre çizilir. far: başlığın altındaki gökyüzü (başlığın bittiği yer y 130), near ve ground: hayvanların bastığı çizgiye göre (y 437),
// spots: sayılarla düğmelerin arası (y 580-640).
const heart = (x, y, s, fill, r = 0) => `<path transform="translate(${x} ${y}) rotate(${r}) scale(${s})" fill="${fill}" d="M0 9C-13-1-10-11-4-11-1-11 0-8 0-7 0-8 1-11 4-11 10-11 13-1 0 9Z"/>`;
const daisy = (x, y, s, fill = '#fff', mid = '#ffc53d') => `<g transform="translate(${x} ${y}) scale(${s})">${[0, 60, 120, 180, 240, 300]
  .map((r) => `<ellipse transform="rotate(${r})" cy="-9" rx="5.5" ry="8.5" fill="${fill}"/>`).join('')}<circle r="5.5" fill="${mid}"/></g>`;
const tulip = (x, y, s, fill) => `<path transform="translate(${x} ${y}) scale(${s})" fill="${fill}" d="M-10-12Q-5-7 0-15 5-7 10-12C13 2 7 10 0 10S-13 2-10-12Z"/>`;
const stem = (x, y, flower) => `<g class="sway"><path d="M${x} 430Q${x + 5} ${(y + 430) / 2} ${x} ${y}M${x + 1} 418q-12-2-14-14M${x + 2} 410q11-3 12-14" fill="none" stroke="#5fa35a" stroke-width="3.5" stroke-linecap="round"/>${flower}</g>`;
const star = (x, y, s) => `<path class="twinkle" fill="#ffe7a0" transform="translate(${x} ${y}) scale(${s})" d="M0-5Q.8-.8 5 0 .8.8 0 5-.8.8-5 0-.8-.8 0-5Z"/>`;
const weed = (x, h, stroke) => `<path class="sway" fill="none" stroke="${stroke}" stroke-width="9" stroke-linecap="round" d="M${x} 440q-12-${h / 4} 0-${h / 2}t0-${h / 2}"/>`;
const floats = (list) => list.map((h) => `<g class="float">${heart(...h)}</g>`).join('');
const bubbles = (list) => list.map(([x, y, r]) => `<circle class="bubble" cx="${x}" cy="${y}" r="${r}"/>`).join('');
// Yer geniş ekranda da kenardan kenara uzanır
const floor = (top, fill = 'var(--floor)') => `<path fill="${fill}" d="M-2000 ${top[0]}H0Q${top[1]} ${top[2]}H2400V2400H-2000Z"/>`;

const SCENES = {
  kalpli: {
    far: () => `<path fill="none" stroke="#e98aa5" stroke-width="2" d="M-10 168Q95 226 200 186T400 160"/>`
      + heart(34, 196, 1.9, '#ff6f92', -8) + heart(92, 211, 1.9, '#fff', 4) + heart(152, 208, 1.9, '#ff9fb6', -3)
      + heart(212, 192, 1.9, '#fff', 6) + heart(272, 182, 1.9, '#ff6f92', -6) + heart(334, 180, 1.9, '#ffb9ca', 5),
    near: () => floats([[308, 292, 3.1, '#ff86a3', 10], [352, 336, 1.8, '#ffb3c5', -12], [262, 330, 1.5, '#fff', -8]]),
    ground: () => floor([418, 110, '396 210 414T390 406']),
    spots: () => heart(30, 582, 1.6, '#ffaec1', -14) + heart(362, 604, 2, '#ffaec1', 12) + heart(120, 628, 1.1, '#ffaec1', 10) + heart(250, 598, 1.2, '#ffaec1', -10),
    dot: (x, y) => heart(x, y, 0.5, '#ff9ab2'),
  },
  cicekli: {
    far: () => `<circle cx="330" cy="180" r="30" fill="#ffe08a"/><g fill="#fff" opacity=".9"><path d="M232 252a16 16 0 0 1 6-31 23 23 0 0 1 43-5 18 18 0 0 1 17 36Z"/><path d="M28 214a12 12 0 0 1 5-23 17 17 0 0 1 32-4 13 13 0 0 1 12 27Z"/></g>`,
    near: () => floor([396, 100, '366 220 394T390 380'], '#d6edbd')
      + stem(212, 322, daisy(212, 318, 1.5)) + stem(250, 346, tulip(250, 342, 1.3, '#ff8aa5')) + stem(296, 318, daisy(296, 314, 1.6, '#ffb7cf', '#fff3c4'))
      + stem(340, 344, tulip(340, 340, 1.3, '#ffb03f')) + stem(374, 326, daisy(374, 322, 1.3)) + stem(14, 330, daisy(14, 326, 1.4, '#c9b4ff', '#fff3c4')),
    ground: () => floor([424, 110, '404 210 420T390 412']),
    spots: () => daisy(28, 590, 1) + daisy(60, 628, 0.75, '#ffd0de') + daisy(364, 580, 0.9, '#ffd0de') + daisy(330, 622, 1.1) + daisy(196, 634, 0.7),
    dot: (x, y) => daisy(x, y, 0.38),
  },
  yildizli: {
    far: () => '<path d="M322 148a44 44 0 1 0 38 64 36 36 0 1 1-38-64Z" fill="#ffe7a0"/>'
      + star(40, 168, 1.6) + star(96, 226, 2.3) + star(156, 172, 1.4) + star(214, 244, 1.8) + star(262, 178, 1.2) + star(18, 236, 1),
    near: () => star(58, 292, 1.3) + star(284, 296, 2.2) + star(350, 306, 1.4) + star(232, 322, 1.1) + floor([392, 70, '330 150 384T300 366 390 388'], '#232656'),
    ground: () => floor([424, 110, '402 210 420T390 410']),
    spots: () => `<g opacity=".5">${star(30, 590, 1)}${star(356, 596, 1.2)}${star(70, 634, 0.8)}${star(300, 636, 0.8)}</g>`,
    dot: (x, y) => star(x, y, 0.9),
  },
  deniz: {
    far: () => '<g fill="#fff" opacity=".3"><path d="M60-400h50L30 900h-120ZM170-400h36L190 900h-84ZM280-400h56L440 900H330Z"/></g>'
      + '<g class="float"><path fill="#ff8aa5" d="M112 206c-11-11-28-9-36 0 8 9 25 11 36 0ZM108 206l13-8v16Z"/><circle cx="85" cy="204" r="2" fill="#0f3b48"/></g>'
      + bubbles([[330, 220, 10], [346, 190, 6], [236, 190, 5]]),
    near: () => '<g class="float"><path fill="#ffb547" d="M262 262c14-14 36-12 46 0-10 12-32 14-46 0ZM266 262l-16-10v20Z"/><circle cx="297" cy="259" r="2.5" fill="#0f3b48"/></g>'
      + weed(206, 120, '#4fb79a') + weed(224, 78, '#7fd0ae') + weed(368, 138, '#4fb79a') + weed(350, 86, '#7fd0ae') + weed(12, 120, '#4fb79a')
      + '<path fill="none" stroke="#ff8f8f" stroke-width="9" stroke-linecap="round" d="M290 440v-60M290 412q-20-4-20-26M290 400q20-4 20-30"/>'
      + bubbles([[190, 300, 8], [204, 270, 5], [40, 276, 6]]),
    ground: () => floor([422, 110, '402 210 420T390 410']),
    spots: () => '<path transform="translate(352 590) rotate(12) scale(1.5)" d="M0-11 3-3 11-3 5 2 7 10 0 5-7 10-5 2-11-3-3-3Z" fill="#ff9f7a" stroke="#ff9f7a" stroke-width="4" stroke-linejoin="round"/>'
      + '<g fill="#e8cf98"><circle cx="40" cy="600" r="3"/><circle cx="62" cy="628" r="2"/><circle cx="300" cy="630" r="3"/><circle cx="210" cy="606" r="2"/></g>',
    dot: (x, y) => `<circle cx="${x}" cy="${y}" r="3" fill="#fff" opacity=".7"/>`,
  },
};
const svgOf = (html) => {
  const t = document.createElement('template');
  t.innerHTML = html;
  return t.content.firstElementChild;
};

// Tema seçicideki küçük resim
const thumbSvg = (theme) => {
  const s = SCENES[theme];
  return s && svgOf(`<svg viewBox="150 130 240 330" preserveAspectRatio="xMidYMax slice" aria-hidden="true">${s.far()}${s.near()}${s.ground()}</svg>`);
};

// Oda kutusunun içi: duvarlar, pencere, lamba, saksı, halı. Renkler kutunun data-theme'inden gelir.
function roomSvg(theme) {
  const dark = DARK_THEMES.includes(theme), shade = (n) => `fill="${dark ? '#fff' : 'var(--ink)'}" fill-opacity="${n}"`, frame = dark ? '#4b4f95' : '#fff';
  const dots = [[33, 48], [62, 62], [124, 24], [112, 64], [60, 24]].map(([x, y]) => SCENES[theme]?.dot(x, y) ?? '').join('');
  return svgOf(`<svg viewBox="0 0 170 132" preserveAspectRatio="none" aria-hidden="true"><rect width="170" height="132" fill="var(--ground)"/>${dark ? `<rect width="170" height="132" ${shade(0.08)}/>` : ''}
    <path d="M17 88H153L170 132H0Z" fill="var(--floor)"/><path d="M0 0 17 11V88L0 132Z" ${dark ? 'fill="#000" fill-opacity=".14"' : shade(0.09)}/><path d="M170 0 153 11V88L170 132Z" ${dark ? 'fill="#000" fill-opacity=".1"' : shade(0.06)}/>
    <path d="M0 0H170L153 11H17Z" ${shade(dark ? 0.06 : 0.03)}/><path d="M17 88H153" stroke="${dark ? '#fff' : 'var(--ink)'}" stroke-opacity=".16" stroke-width="2"/>${dots}
    <rect x="72" y="20" width="36" height="34" rx="5" fill="${frame}"/><rect x="75.5" y="23.5" width="29" height="27" rx="2.5" fill="${dark ? '#14163a' : '#a9d8ff'}"/><circle cx="97" cy="31" r="4.5" fill="${dark ? '#ffe7a0' : '#ffd75e'}"/><path d="M90 23.5v27M75.5 37h29" stroke="${frame}" stroke-width="2.5"/>
    <path d="M33 11v14" stroke="var(--edge)" stroke-width="1.5"/><path d="M24 34q1-10 9-10t9 10Z" fill="#ffb13d"/>
    <path d="M139 74q-9-6-8-17 8 3 9 12 0-10 8-14 2 12-6 19Z" fill="#6fb56a"/><path d="M132 73h15l-2 15h-11Z" fill="#e58a64"/>
    <ellipse cx="85" cy="112" rx="56" ry="12" fill="var(--panel)" opacity="${dark ? 0.35 : 0.6}"/></svg>`);
}

// Bugün'ün arkası: gökyüzü başlığa, yer hayvanların ayağına göre oturur. Her ekran boyunda yeniden yerleşir.
function drawScene(box, theme, { head, feet, buttons, width, height }) {
  const s = SCENES[theme];
  box.hidden = !s;
  if (!s) return;
  if (box.dataset.scene !== theme) {
    box.dataset.scene = theme;
    box.replaceChildren(svgOf(`<svg aria-hidden="true"><g>${s.far()}</g><g>${s.near()}${s.ground()}</g><g>${s.spots()}</g></svg>`));
  }
  box.style.height = `${height}px`;
  const k = Math.min(width, 448) / 390, left = (width - 390 * k) / 2, put = (g, y, at) => g.setAttribute('transform', `translate(${left} ${y - at * k}) scale(${k})`);
  const [far, near, spots] = box.firstElementChild.children, free = feet + 105, room = buttons - free;
  put(far, head, 130);
  put(near, feet, 437);
  put(spots, free + room / 2, 609);
  spots.setAttribute('display', room < 72 * k ? 'none' : 'inline'); // küçük telefonda yazıların arkasında kalmasın
}
