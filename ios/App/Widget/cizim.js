'use strict';
// Widget çizimleri. Widget bunu animals.js'ten sonra JavaScriptCore'da çalıştırır (belge ve ağ yok), çıkan SVG'yi Cizer.swift boyar.
// Yalnızca Cizer.swift'in bildiği parçalar: g, path (yay yok), ellipse, circle, rect, text, clipPath ve biçim nitelikleri (class yok).
// ciz(stil 'ada'|'selfi', boy 's'|'m'|'l', { ml, goal, color, d, t, dark, mono, word, o, fr: [{ n, p, c }] })
// o: odanın teması ('' telefona göre), renk odadan gelir ve saatle değişmez. o yoksa renk saate göre.
const ciz = (() => {
  const COL = { mavi: '#6ea8f5', pembe: '#ff8fa8', yesil: '#86c46c', mor: '#8f86f5', turuncu: '#ff9a62', turkuaz: '#45bfb8' };
  const SIZE = { s: [170, 170], m: [364, 170], l: [364, 382] };
  let uid = 0;
  const num = (n) => String(n).replace(/\B(?=(\d{3})+$)/g, '.');
  const esc = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  const mix = (a, b, share) => '#' + [1, 3, 5].map((i) => Math.round(parseInt(a.substr(i, 2), 16) * share + parseInt(b.substr(i, 2), 16) * (1 - share))
    .toString(16).padStart(2, '0')).join('');
  const paint = (svg, styles) => svg.replace(/class="([a-z]+)"/g, (_, name) => styles[name]);
  const text = (x, y, size, t, { a = 'start', fill, w = 600, ls = 0, max = 0 }) =>
    `<text x="${x}" y="${y}" font-size="${size}" font-weight="${w}" text-anchor="${a}" letter-spacing="${ls}"${max ? ` data-max="${max}"` : ''} fill="${fill}">${esc(t)}</text>`;
  const short = (n, max, keep) => (n.length > max ? n.slice(0, keep) + '…' : n);
  const arc = 'stroke-linecap="round" stroke-linejoin="round"';
  const wrap = (z, body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SIZE[z].join(' ')}">${body}</svg>`;

  // Oda temaları: [zemin, deniz, yazı]. Zeminler uygulamadakinden bir ton dolgun, hayvanlar ana ekranda seçilsin.
  const ODA = {
    sari: ['#ffe08a', '#ffc94f', '#3b2d52'], turuncu: ['#ffc79f', '#ffac78', '#47264a'], mavi: ['#b5d9fd', '#8cc1f7', '#26305c'], beyaz: ['#f5f5f9', '#dcdae8', '#33294f'],
    koyu: ['#2b2747', '#1d1a33', '#efe6ff'], kalpli: ['#ffbccd', '#ff97b0', '#5a1538'], cicekli: ['#c9e8b4', '#9fd184', '#1f4a2c'], yildizli: ['#242760', '#171a45', '#ffe7a0'],
    deniz: ['#a5e2e8', '#63c5d0', '#0d4250'],
  };
  const gece = (o) => o === 'koyu' || o === 'yildizli';
  // Süslü temaların küçük desenleri: [x (genişliğin payı), y, ölçek]
  const SUS = {
    kalpli: (k) => `<path transform="scale(${k} ${k})" fill="#ffffff" d="M0 9C-13-1-10-11-4-11-1-11 0-8 0-7 0-8 1-11 4-11 10-11 13-1 0 9Z"/>`,
    cicekli: (k) => `<g transform="scale(${k * 0.8} ${k * 0.8})">${[0, 60, 120, 180, 240, 300].map((r) => `<ellipse transform="rotate(${r})" cx="0" cy="-9" rx="5.5" ry="8.5" fill="#ffffff"/>`).join('')}<circle cx="0" cy="0" r="5.5" fill="#ffc53d"/></g>`,
    yildizli: (k) => `<path transform="scale(${k * 1.5} ${k * 1.5})" fill="#ffe7a0" d="M0-5Q.8-.8 5 0 .8.8 0 5-.8.8-5 0-.8-.8 0-5Z"/>`,
    deniz: (k) => `<circle cx="0" cy="0" r="${k * 7}" fill="#ffffff" opacity=".55"/>`,
  };
  const sus = (o, w, n = 3) => (SUS[o] ? [[0.55, 23, 1], [0.64, 60, 0.7], [0.44, 66, 0.6]].slice(0, n).map(([x, y, k]) => `<g transform="translate(${x * w} ${y})">${SUS[o](k)}</g>`).join('') : '');

  // ---------- Rakam Adası ----------

  const ADA = {
    sabah: [['#ffd04a', '#ffe394', '#553300'], ['#1c3354', '#142541', '#ffdc8a']],
    ogle: [['#0b7264', '#085a50', '#e8fff7'], ['#0c3c37', '#082b28', '#b5ecdc']],
    aksam: [['#6d2f88', '#5a2473', '#f8e8ff'], ['#351942', '#281232', '#ecc9fb']],
    hedef: [['#b8265f', '#9b1c4e', '#ffe9f0'], ['#54142f', '#400d22', '#ffc4d6']],
    gece: [['#25225c', '#1b1848', '#d9d4ff'], ['#131131', '#0d0b24', '#b9b2f0']],
  };
  const CHIN = [134, 134, 152, 126, 148, 132, 142], FX = [100, 100, 96, 100, 100, 100, 104], BASE = [193, 192, 187, 194, 192, 192, 191];
  const flat = (d) => d === 2 || d === 6; // balina ve kaplumbağa zaten yatık
  const G = {
    s: { X: 17, S: 42, lo: 132, hi: 96, k: 0.235, ml: 13, pl: [135, 35, 19] },
    m: { X: 22, S: 46, lo: 130, hi: 97, k: 0.25, ml: 14, pl: [327, 37, 21], fk: 0.195, nm: 12 },
    l: { X: 28, S: 72, lo: 232, hi: 178, k: 0.37, ml: 20, pl: [319, 45, 24], fk: 0.27, nm: 14 },
  };
  const wave = (w, h, v) => `M0 ${v}C${w * 0.25} ${v - 4} ${w * 0.35} ${v - 3} ${w * 0.5} ${v}S${w * 0.8} ${v + 4} ${w} ${v}V${h}H0Z`;

  function ada(z, { ml = 0, goal = 1, color = 'mavi', d, t, dark, mono, word, o, fr = [] }) {
    const g = G[z], [w, h] = SIZE[z], { X, k } = g, full = !word && ml >= goal, p = word ? 0.35 : Math.min(ml / goal, 1);
    const [bg, sea, tx] = mono ? ['', '#33333e', '#ffffff'] : ODA[o] ?? ADA[t][dark ? 1 : 0], eye = '#241f3d';
    const mood = (q) => (t === 'gece' ? 'z' : q.p >= 100 ? 'h' : q.p >= 35 || (t === 'sabah' && q.me) ? 'a' : 'z');

    // Küçük boy çizim: uygulamanın gövdesi, sade ve iri yüz. (x, y): gövdede (FX, at) noktasının düştüğü yer
    const tiny = (q, { x, y, k, r = 0, at = BASE[d], head }) => {
      const a = ANIMALS[d], [mx, my] = a.mouth, m = mood(q), s = flat(d) ? 1 : 1.1, body = mono ? '#b4caff' : COL[q.c], id = 'h' + ++uid;
      const eyes = a.eyes.map(([X, Y]) => (m === 'z' ? `<path d="M${X - 10} ${Y}q10 9 20 0"/>` : m === 'h' ? `<path d="M${X - 10} ${Y + 4}q10-13 20 0"/>`
        : `<circle class="dot" cx="${X}" cy="${Y}" r="${8.5 * s}"/>`)).join('');
      const mouth = a.beak ? '' : m === 'h' ? `<path class="dot" d="M${mx - 9} ${my + 1}q9 16 18 0Z"/>` : `<path d="M${mx - 7} ${my + 2}q7 7 14 0"/>`;
      const shell = d === 6 ? `<path fill="#2b1f57" opacity=".24" d="M58 160C56 90 88 46 130 46 170 46 198 90 196 150Q196 160 186 160Z"/><ellipse fill="${body}" cx="52" cy="106" rx="46" ry="40"/>` : '';
      const all = `<g fill="${body}">${a.body}</g>${shell}${a.detail}`;
      return paint(`<g transform="translate(${x} ${y}) rotate(${r}) scale(${k} ${k}) translate(${-FX[d]} ${-at})">`
        + (head ? `<clipPath id="${id}"><path d="M-20-20H220V${CHIN[d] - 14}Q200 ${CHIN[d]} 100 ${CHIN[d]}T-20 ${CHIN[d] - 14}Z"/></clipPath><g clip-path="url(#${id})">${all}</g>` : all)
        + a.cheeks.map(([X, Y]) => `<ellipse class="cheek" cx="${X}" cy="${Y}" rx="11" ry="7.5"/>`).join('')
        + `<g fill="none" stroke="${eye}" stroke-width="5.5" ${arc}>${eyes}${mouth}</g></g>`, {
        light: `fill="#ffffff" opacity="${mono ? 0.45 : 0.35}"`, beak: `fill="${mono ? '#4a4860' : '#ffb13d'}"`,
        cheek: mono ? 'fill="#24222e" opacity=".16"' : 'fill="#ff5f85" opacity=".5"', dot: `fill="${eye}" stroke="none"`,
      });
    };
    // Uyuyan hayvan başını koyup kıvrılır, (x, y) çenenin değdiği çizgi
    const lie = (q, x, y, k) => (flat(d) ? tiny(q, { x, y: y + (d === 6 ? 9 : 0) * k, k })
      : `<path fill="${mono ? '#95a9dc' : mix(COL[q.c], '#2b1f57', 0.86)}" d="M${x - 6 * k} ${y}C${x - 2 * k} ${y - 100 * k} ${x + 116 * k} ${y - 104 * k} ${x + 118 * k} ${y - 18 * k}Q${x + 118 * k} ${y} ${x + 100 * k} ${y}Z"/>`
        + tiny(q, { x: x - 18 * k, y: y - 2 * k, k, r: -5, at: CHIN[d] - 4, head: true }));
    const label = (x, y, s, t, a = 'middle') => text(x, y, s, t, { a, fill: tx });

    const v = Math.round(g.lo - (g.lo - g.hi) * p), id = 'r' + ++uid, txt = word ?? num(ml);
    const S = word ? { s: 30, m: 38, l: 58 }[z] : txt.length > 5 ? g.S * 0.84 : g.S, by = v + S * 0.15, top = by - 0.72 * S; // 10.000 ve üstü daha küçük
    // Rakam ortaları: Nunito'da her rakam .6em, nokta .237em, harf aralığı -.03em
    let x = X;
    const mid = [];
    for (const ch of txt) {
      if (ch !== '.') mid.push(x + S * 0.3);
      x += S * (ch === '.' ? 0.207 : 0.57);
    }
    const from = z === 's' && mid.length > 3 ? -3 : -2;
    const seatX = word ? X + S * 0.4 : mid.length > 1 ? (mid.at(from) + mid.at(from + 1 || mid.length - 1)) / 2 : mid[0];
    const sit = (q, x, k, r = 0) => (mood(q) === 'z' ? lie(q, x, top + 2, k) : tiny(q, { x, y: top + (word ? 0.5 : 3), k, r }));
    let back = '', front = '', seat = sit({ c: color, p: p * 100, me: true }, seatX, k);
    const friends = z === 's' ? [] : fr;
    const up = full && mid.length === 4 ? friends.filter((q) => mood(q) !== 'z').slice(0, 2) : []; // hedef dolunca arkadaşlar da adaya çıkar
    up.forEach((q, i) => { seat = sit(q, mid[[1, 0][i]] - (z === 'l' && i === 0 ? 4 : 0), g.fk, [4, -5][i]) + seat; });
    const rest = friends.filter((q) => !up.includes(q));

    if (z === 'm' && rest.length) {
      const many = friends.length > 3, swim = many ? rest.slice(0, 2) : rest;
      const xs = many ? [206, 256] : { 1: [up.length ? 222 : 284], 2: [226, 300], 3: [208, 256, 322] }[swim.length];
      const put = (q, x, k, r = 0) => {
        const b = mood(q) === 'z' && !flat(d) ? lie(q, x, v + 3, k) : tiny(q, { x, y: v + 1, k, at: CHIN[d], r });
        back += b;
        front += `<g opacity=".2" clip-path="url(#${id})">${b}</g>`;
      };
      swim.forEach((q, i) => {
        put(q, xs[i], g.fk, flat(d) ? 0 : [-5, 4, -3][i]);
        front += label(xs[i], v + 27, g.nm, short(q.n, 9, 7));
      });
      const others = rest.slice(swim.length);
      others.slice(0, 3).forEach((q, i) => put(q, [300, 320, 341][i], 0.145));
      if (others.length) front += label(321, v + 27, g.nm, `${others.length} kişi daha`);
    }
    if (z === 'l' && rest.length) {
      const n = Math.min(rest.length, 5), pos = { 1: [[248, 76]], 2: [[112, 66], [256, 98]], 3: [[72, 92], [190, 66], [296, 104]],
        4: [[64, 68], [164, 98], [248, 62], [314, 104]], 5: [[58, 64], [138, 106], [204, 58], [262, 108], [322, 64]] }[n];
      rest.slice(0, n).forEach((q, i) => {
        const [x, dy] = pos[i], y = v + dy, c = id + 'f' + i;
        front += `<clipPath id="${c}"><path d="M${x - 60} ${y - 90}h120v89q-60 5-120 0Z"/></clipPath><g clip-path="url(#${c})">`
          + (mood(q) === 'z' && !flat(d) ? lie(q, x, y + 3, g.fk) : tiny(q, { x, y: y + 1, k: g.fk, at: CHIN[d] })) + '</g>'
          + `<path fill="none" stroke="${tx}" stroke-width="1.4" opacity=".32" ${arc} d="M${x - 26} ${y + 2}q26 7 52 0"/>`
          + label(x, y + 24, g.nm, n > 3 ? short(q.n, 9, 7) : short(q.n, 16, 13));
      });
    }
    if (z !== 's' && !friends.length && !word) { // boş simit: arkadaşa ayrılmış yer
      const [x, y, r] = z === 'm' ? [268, v, 19] : [250, v + 84, 30], e = `cx="${x}" cy="${y - 1}" rx="${r}" ry="${r * 0.44}" fill="none" stroke-width="${r * 0.46}"`;
      front += `<ellipse ${e} stroke="#fff4e6"/><ellipse ${e} stroke="${mono ? '#7d7d8c' : '#ff7d8f'}" pathLength="100" stroke-dasharray="11 14" stroke-dashoffset="-7"/>`
        + label(x, y + r + 13, g.nm + 1, 'Arkadaşını çağır');
    }
    const more = z === 'l' && rest.length > 5 ? `${rest.length - 5} kişi daha` : '';
    const line = word ? 'Uygulamayı aç' : full && z !== 's' ? 'Hedef doldu!' : more;
    if (line) front += label(X + 1, z === 'l' ? h - 26 : h - 17, (g.nm ?? 11) + 2, line, 'start');

    const number = (fill) => text(X, by, S, txt, { fill, ls: -0.03 * S });
    const stars = !mono && o ? sus(o, w) : t === 'gece' ? [[0.2, 0.16, 1.3], [0.47, 0.1, 1], [0.66, 0.27, 1.3], [0.08, 0.34, 1]]
      .map(([x, y, r]) => `<circle fill="${tx}" opacity=".6" cx="${x * w}" cy="${y * h}" r="${r}"/>`).join('') : '';
    const [px, py, pr] = g.pl, a = pr * 0.36;
    return { plus: word ? null : g.pl, svg: wrap(z, (bg && `<rect width="${w}" height="${h}" fill="${bg}"/>`)
      + `<clipPath id="${id}"><path d="${wave(w, h, v)}"/></clipPath>${stars}${back}${number(tx)}${seat}<path fill="${sea}" d="${wave(w, h, v)}"/>`
      + `<g clip-path="url(#${id})">${number(mix(tx, sea, 0.84))}</g>${word ? '' : label(x + 3, v - 6, g.ml, 'ml', 'start')}${front}`
      + (word ? '' : `<circle fill="${tx}" opacity=".15" cx="${px}" cy="${py}" r="${pr}"/><path fill="none" stroke="${tx}" stroke-width="${z === 'l' ? 2.6 : 2.3}" ${arc} d="M${px - a} ${py}h${2 * a}M${px} ${py - a}v${2 * a}"/>`)) };
  }

  // ---------- Oda Selfisi ----------

  const SELFI = {
    sabah: [['#0a6c72', '#defdf7'], ['#0a3f45', '#a5e6de']],
    ogle: [['#ffcc3e', '#694000'], ['#16304f', '#ffd66b']],
    aksam: [['#6243b5', '#ece4ff'], ['#33235f', '#cfbfff']],
    hedef: [['#b01f5a', '#ffe6ef'], ['#5c1534', '#ffb3cd']],
    gece: [['#28215f', '#d3ccff'], ['#17133a', '#b7aef0']],
  };
  // Widget'taki kaplumbağa: bacaklar kadraj dışı, kabuk bir ton koyu ki baştan ayrılsın. Kabuk kırpmasında baş bir yaylı delik olurdu,
  // onun yerine kabuktan sonra baş yeniden boyanır (headOn).
  const SHELL = 'M58 320V140C62 84 92 46 130 46 170 46 198 90 198 150V320Z', TURTLE_HEAD = '<ellipse cx="52" cy="106" rx="46" ry="40"/>';
  const shape = (d) => (d === 6 ? { ...ANIMALS[6], body: `<path d="${SHELL}"/>${TURTLE_HEAD}` } : ANIMALS[d]);
  const TOP = [18, 12, 50, 12, 6, 15, 46];
  // Her hayvan kendi ölçüsüyle yerleşir: PEAK en üst nokta, LOW görünmesi gereken en alt nokta, MID yüzün ortası
  const PEAK = [18, 12, 11, 12, 6, 15], LOW = [118, 112, 146, 110, 126, 118], MID = [100, 100, 82, 100, 100, 100];
  const SAY = { sabah: 'Günaydın!', ogle: 'Su molası?', aksam: 'Akşam molası', hedef: 'Hedef doldu!', gece: 'İyi geceler' };
  // Yer: [yüz x, tepe y, çene y, eğim, kim (-1 sen)], çizim sırasıyla (arkadan öne)
  const PLACE = {
    s: [[[86, 70, 173, -4, -1]]],
    m: [[[214, 38, 170, -4, -1]],
      [[238, 40, 156, 5, 0], [104, 79, 171, -5, -1]],
      [[176, 86, 169, -2, 0], [286, 64, 166, 5, 1], [64, 79, 171, -4, -1]],
      [[229, 58, 146, 2, 1], [137, 92, 168, -2, 0], [319, 84, 168, 4, 2], [49, 79, 170, -4, -1]]],
    l: [[[180, 124, 370, -4, -1]],
      [[266, 104, 236, 6, 0], [118, 206, 380, -5, -1]],
      [[92, 108, 214, -6, 0], [272, 104, 212, 6, 1], [180, 216, 382, -3, -1]],
      [[94, 108, 214, -6, 0], [268, 100, 208, 6, 1], [278, 236, 374, 6, 2], [98, 226, 380, -5, -1]],
      [[70, 112, 200, -7, 0], [182, 100, 188, 2, 1], [294, 112, 200, 7, 2], [274, 226, 376, 6, 3], [102, 214, 380, -5, -1]],
      [[70, 112, 198, -7, 0], [182, 100, 186, 2, 1], [294, 112, 198, 7, 2], [64, 222, 348, -6, 3], [304, 222, 348, 7, 4], [182, 224, 382, -2, -1]]],
  };
  // Kaplumbağa geniş, yüzü solda: başlar yan yana, kabuklar arkada. [baş x, baş y, ölçek, kim]
  const TURTLE = {
    s: [[[72, 143, 1.26, -1]]],
    m: [[[188, 130, 1.2, -1]], [[76, 134, 1.04, -1], [222, 126, 1.12, 0]], [[56, 134, 0.94, -1], [160, 136, 0.88, 0], [264, 126, 1.04, 1]],
      [[55, 135, 1, -1], [147, 139, 0.88, 0], [231, 119, 0.98, 1], [319, 134, 0.96, 2]]],
    l: [[[112, 290, 2.05, -1]], [[232, 178, 1.45, 0], [90, 314, 1.7, -1]], [[68, 194, 1.14, 0], [236, 186, 1.14, 1], [122, 322, 1.6, -1]],
      [[68, 194, 1.14, 0], [234, 184, 1.14, 1], [82, 322, 1.46, -1], [264, 326, 1.4, 2]],
      [[56, 184, 0.92, 0], [168, 174, 0.92, 1], [284, 184, 0.92, 2], [80, 322, 1.46, -1], [264, 328, 1.4, 3]],
      [[56, 180, 0.92, 0], [168, 170, 0.92, 1], [284, 180, 0.92, 2], [52, 296, 1.2, 3], [166, 326, 1.4, -1], [304, 316, 1.3, 4]]],
  };
  const withWho = (fr, m) => {
    const a = fr.map((x) => short(x.n, 12, m ? 6 : 10)), n = a.length;
    if (!n) return 'Arkadaşını çağır';
    if (n === 1) return a[0] + ' ile';
    const all = a.slice(0, -1).join(', ') + ' ve ' + a[n - 1] + ' ile';
    return n <= 3 && all.length < (m ? 27 : 38) ? all : m || n < 3 ? `${a[0]} ve ${n - 1} kişi ile` : `${a[0]}, ${a[1]} ve ${n - 2} kişi ile`;
  };
  const SUN = { sabah: [0.16, 0.78, 0.36], ogle: [0.62, 0.5, 0.5], aksam: [0.86, 0.72, 0.42], hedef: [0.5, 0.95, 0.72], gece: [0.8, 0.62, 0.2] };
  const DROPS = {
    s: [[14, 88, 20], [34, 75, -18], [88, 78, 12], [112, 62, -14], [156, 60, 16], [60, 74, 8]],
    m: [[92, 12, 20], [107, 27, -16], [122, 11, 14], [137, 31, -20], [164, 66, 10], [146, 72, -14]],
    l: [[10, 50, 20], [92, 48, -16], [126, 44, 14], [160, 52, -20], [88, 12, 10], [116, 22, -14]],
  };
  // Yazı: [sol, üst, rakam boyu, satır yüksekliği, alt yazı boyu, satır yüksekliği, en çok genişlik, giriş yokken rakam boyu], artı: [x, y, r, çizgi]
  const TX = { s: [17, 11, 31, 36, 14, 17, 142, 24], m: [20, 12, 35, 39, 15, 18, 270, 28], l: [22, 17, 46, 50, 17, 22, 320, 34] };
  const PLUS = { s: [139, 31, 18, 15], m: [327, 36, 21, 17], l: [321, 43, 23, 19] };
  const base = (top, line, size) => top + line / 2 + size * 0.329; // satır kutusunda yazının oturduğu çizgi (Nunito 1.011/-.353)

  function selfi(z, { ml = 0, goal = 1, color = 'mavi', d, t, dark, mono, word, o, fr = [] }) {
    const [w, h] = SIZE[z], [bg, tx] = mono ? ['#1d1d24', '#ffffff'] : ODA[o] ? [ODA[o][0], ODA[o][2]] : SELFI[t][dark ? 1 : 0], face = '#2b2740';
    const g = z === 's' ? [] : fr.slice(0, z === 'm' ? 3 : 5), me = { p: word ? 0 : (ml / goal) * 100, c: color, me: true };

    // Çizimi (cx, cy) noktası (px, py)'ye gelecek şekilde koyar; r: eğim. Su eğilmez, hep yatay durur. lo/hi: suyun 0 ve %100 çizgileri
    const art = (q, { px, py, cx, cy, k, r = 0, lo, hi }) => {
      const a = shape(d), id = 'k' + ++uid, p = Math.min(q.p, 100), v = p >= 100 ? -40 : lo - ((lo - hi + 5) * p) / 100, [mx, my] = a.mouth;
      const m = t === 'gece' ? 'z' : p >= 100 ? 'h' : p >= 35 || (t === 'sabah' && q.me) ? 'a' : 'z';
      const water = mono ? '#b4caff' : COL[q.c], dry = mono ? '#55555f' : dark ? mix(COL[q.c], '#1b1733', 0.38) : mix(COL[q.c], '#ffffff', 0.36);
      const rad = (r * Math.PI) / 180, eyeY = py + k * (Math.sin(rad) * (a.eyes[0][0] - cx) + Math.cos(rad) * (a.eyes[0][1] - cy));
      const pale = (dark || mono) && !(p > 0 && v < eyeY - 5 * k), ink = pale ? '#fbf4ff' : face; // koyuda boş gövdenin üstünde açık renk yüz
      const eyes = a.eyes.map(([X, Y]) => (m === 'z' ? `<path d="M${X - 7} ${Y}q7 6 14 0"/>` : m === 'h' ? `<path d="M${X - 8} ${Y + 3}q8-10 16 0"/>`
        : `<circle class="dot" cx="${X}" cy="${Y}" r="6.5"/><circle class="shine" cx="${X + 2.2}" cy="${Y - 2.2}" r="2"/>`)).join('');
      const mouth = a.beak ? '' : m === 'z' ? `<path d="M${mx - 4} ${my + 1}q4 3 8 0"/>` : m === 'h' ? `<path class="dot" d="M${mx - 8} ${my}q8 14 16 0Z"/>`
        : `<path d="M${mx - 7} ${my}q3.5 5 7 0 3.5 5 7 0"/>`;
      const T = `translate(${px} ${py}) rotate(${r}) scale(${k} ${k}) translate(${-cx} ${-cy})`, A = 3.5 * Math.sqrt(k);
      const wv = `M-20 ${v}q${w / 4}-${A * 2} ${w / 2} 0t${w / 2} 0t${w / 2} 0`;
      const fill = (body, own) => `<g fill="${dry}" transform="${T}">${body}</g>` + (p ? `<clipPath id="${own}">${placed(body)}</clipPath><g clip-path="url(#${own})">`
        + `<path fill="${water}" d="${wv}V${h + 30}H-20Z"/>${p < 100 ? `<path fill="none" stroke="#ffffff" stroke-opacity=".6" stroke-width="1.5" d="${wv}"/>` : ''}</g>` : '');
      const placed = (body) => body.replace(/<(\w+)([^>]*?)(?: transform="([^"]*)")?\/>/g, (_, tag, at, own = '') => `<${tag}${at} transform="${T} ${own}"/>`); // clipPath içinde g olmaz
      const out = z === 's' ? '' : `<g fill="${bg}" stroke="${bg}" stroke-width="${6 / k}" stroke-linejoin="round" transform="${T}">${a.body}</g>`;
      const shell = mono ? 'fill="#24222e" opacity=".2"' : `fill="${mix(COL[q.c], '#2b1f57', 0.62)}" opacity=".42"`;
      return paint(out + fill(a.body, id)
        + (d === 6 ? `<g transform="${T}"><path ${shell} d="${SHELL}"/></g>` + fill(TURTLE_HEAD, id + 'b') : '')
        + `<g transform="${T}">${a.detail}${a.cheeks.map(([X, Y]) => `<ellipse class="cheek" cx="${X}" cy="${Y}" rx="9" ry="6"/>`).join('')}`
        + `<g fill="none" stroke="${ink}" stroke-width="3.6" ${arc}>${eyes}${mouth}</g></g>`, {
        light: mono ? 'fill="#24222e" opacity=".1"' : 'fill="#ffffff" opacity=".26"', beak: 'fill="#ffb13d"',
        cheek: mono ? 'fill="#24222e" opacity=".16"' : 'fill="#ff6f8f" opacity=".55"', dot: `fill="${ink}" stroke="none"`, shine: `fill="${pale ? dry : '#ffffff'}" stroke="none"`,
      });
    };

    let body;
    if (d === 6) {
      body = TURTLE[z][g.length].map(([x, y, k, who]) => art(who < 0 ? me : g[who], { px: x, py: y, cx: 52, cy: 106, k, lo: Math.min(h + 2, y + 54 * k), hi: y - 60 * k }));
    } else {
      let P = PLACE[z][g.length];
      if (d === 2) P = [...P].sort((a, b) => (z === 'l' ? (a[2] > 240) - (b[2] > 240) : 0) || a[0] - b[0]); // balinanın yüzü solda: sağdaki önde durur
      body = P.map(([x, top, chin, r, who]) => {
        const k = (chin - top) / (LOW[d] - PEAK[d]);
        return art(who < 0 ? me : g[who], { px: x + (z === 'm' && d === 5 && who === 1 ? 7 : 0), py: (top + chin) / 2, cx: MID[d], cy: (PEAK[d] + LOW[d]) / 2,
          k, r: d === 2 ? 0 : r, lo: Math.min(h + 2, chin + (chin - top) * 0.22), hi: top + (TOP[d] - PEAK[d]) * k });
      });
    }

    const u = w / 170, [sx, sy, sr] = SUN[o ? 'ogle' : t];
    const sky = mono ? '' : `<rect width="${w}" height="${h}" fill="${bg}"/><circle fill="${mix(tx, bg, 0.07)}" cx="${sx * w}" cy="${sy * h}" r="${sr * w}"/>`
      + (o && z !== 's' && t !== 'hedef' ? sus(o, w, 2) : '') // küçük boyda ve solda yazının üstüne gelirdi
      + (t === 'gece' && !o ? [[24, 84], [148, 66], [112, 62], [40, 128], [158, 118]]
        .map(([X, Y], i) => `<circle fill="${tx}" opacity=".55" cx="${X * u}" cy="${(Y * h) / 170}" r="${(i % 2 ? 1.3 : 2) * Math.sqrt(u)}"/>`).join('') : '')
      + (t === 'hedef' ? DROPS[z].map(([X, Y, R], i) => `<path transform="translate(${X * u} ${(Y * h) / 170}) rotate(${R}) scale(${(0.7 + (i % 3) * 0.15) * Math.sqrt(u)})" fill="${['#ffcc3e', '#8fd0ff', '#ff9ec0'][i % 3]}" d="M0-9C4-3 6 0 6 4C6 7.3 3.3 10 0 10C-3.3 10-6 7.3-6 4C-6 0-4-3 0-9Z"/>`).join('') : '');
    const [left, top, big, bigLine, small, smallLine, max, wordSize] = TX[z], size = word ? wordSize : ml > 9999 ? big * 0.84 : big, txt = word ?? num(ml), by = base(top, bigLine, size);
    const wide = [...txt].reduce((n, ch) => n + size * ((ch === '.' ? 0.26 : 0.6) - 0.02), 0);
    const line = word ? 'Uygulamayı aç' : z === 's' ? SAY[t] : withWho(fr, z === 'm');
    const [px, py, pr, pw] = PLUS[z];
    return { plus: word ? null : [px, py, pr], svg: wrap(z, sky + body.join('')
      + text(left, by, size, txt, { fill: tx, w: 800, ls: -0.02 * size }) + (word || z === 's' ? '' : text(left + wide + 3, by, size / 2, 'ml', { fill: tx, w: 700 }))
      + text(left, base(top + bigLine, smallLine, small), small, line, { fill: tx, w: 700, max })
      + (word ? '' : `<circle fill="${mono ? tx : mix(tx, bg, 0.2)}"${mono ? ' opacity=".2"' : ''} cx="${px}" cy="${py}" r="${pr}"/><path fill="none" stroke="${tx}" stroke-width="2.6" ${arc} d="M${px - pw / 2 + 1.3} ${py}h${pw - 2.6}M${px} ${py - pw / 2 + 1.3}v${pw - 2.6}"/>`)) };
  }

  return (stil, z, hal) => {
    if (hal.o != null) { // bilinmeyen tema (yeni sürümün bıraktığı) da telefona göre
      const o = ODA[hal.o] ? hal.o : hal.dark ? 'koyu' : 'sari';
      hal = { ...hal, o, dark: gece(o) };
    }
    return JSON.stringify((stil === 'ada' ? ada : selfi)(z, hal));
  };
})();
