'use strict';
// Paylaşılan görsel: 1080x1920 PNG, cihazda çizilir. Ad, ml, hedef ve oda linki yoktur.
// CSP img-src 'self' olduğundan SVG <img> ile çizilemez: görsel sayfaya görünmez bir SVG olarak konur, biçimi styles.css'ten okunup tuvale aktarılır.
const roundedRect = (x, y, w, h, r) => `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${2 * r - w}a${r} ${r} 0 0 1 ${-r} ${-r}v${2 * r - h}a${r} ${r} 0 0 1 ${r} ${-r}Z`;

// Yalnızca animals.js, manzara.js ve aşağıdaki çizimlerin kullandığı etiketleri bilir
function paint(ctx, el) {
  const css = getComputedStyle(el), n = (name) => Number(el.getAttribute(name));
  if (css.display === 'none' || el.matches('clipPath, .animal-level')) return; // hayvan hep doludur, su katmanı gerekmez
  ctx.save();
  ctx.globalAlpha *= css.opacity;
  const m = el.transform?.baseVal.consolidate()?.matrix;
  if (m) ctx.transform(m.a, m.b, m.c, m.d, m.e, m.f);
  if (el.matches('text')) {
    ctx.font = `${css.fontWeight} ${css.fontSize} ${css.fontFamily}`;
    ctx.textAlign = css.textAnchor === 'middle' ? 'center' : 'left';
    ctx.fillStyle = css.fill;
    ctx.fillText(el.textContent, n('x'), n('y'));
  } else if (el.matches('path, ellipse, circle, rect')) {
    const shape = new Path2D(el.matches('path') ? el.getAttribute('d') : el.matches('rect') ? roundedRect(n('x'), n('y'), n('width'), n('height'), n('rx')) : '');
    if (el.matches('ellipse, circle')) shape.ellipse(n('cx'), n('cy'), n('rx') || n('r'), n('ry') || n('r'), 0, 0, 7);
    const alpha = ctx.globalAlpha, fill = el.closest('.animal-body') ? css.getPropertyValue('--water').trim() : css.fill;
    if (fill !== 'none') {
      ctx.globalAlpha = alpha * css.fillOpacity;
      ctx.fillStyle = fill;
      ctx.fill(shape);
    }
    if (css.stroke !== 'none') {
      ctx.globalAlpha = alpha * css.strokeOpacity;
      ctx.strokeStyle = css.stroke;
      ctx.lineWidth = parseFloat(css.strokeWidth);
      ctx.lineCap = css.strokeLinecap;
      ctx.lineJoin = css.strokeLinejoin;
      ctx.stroke(shape);
    }
  } else for (const child of el.children) paint(ctx, child);
  ctx.restore();
}

const POSTER_ICONS = {
  altin: '<path fill="var(--gold)" stroke="var(--gold)" stroke-width="3" stroke-linejoin="round" d="M0-9 2.7-3 9-2.4 4.3 1.8 5.6 8 0 4.8-5.6 8-4.3 1.8-9-2.4-2.7-3Z"/>',
  durtme: '<path fill="#6ea8f5" d="M0-10C5-4 8 0 8 3.5a8 8 0 0 1-16 0C-8 0-5-4 0-10Z"/>',
  kalp: heart(0, 0, 1, '#ff6f92'),
  gun: '<circle r="7.5" fill="#ff9a62"/><circle r="11" fill="none" stroke="#ff9a62" stroke-width="2.5" stroke-dasharray="2 5"/>',
};

// Ölçüler 390x693 içindir. Üstte ve altta %14 boş kalır: Instagram hikâyesinin düğmeleri yazıyı örtmesin
async function drawPoster(canvas, { heading, sub, pill, note, lines, animals }) {
  const W = 390, H = 693, feet = lines ? 378 : 412, { theme } = document.documentElement.dataset;
  const host = Object.assign(document.createElement('div'), { className: 'poster-art' }), scene = document.createElement('div');
  const text = (x, y, size, value, fill = '--ink', more = '') => `<text x="${x}" y="${y}" font-size="${size}" font-weight="800" fill="var(${fill})" ${more}>${value}</text>`;
  const middle = 'text-anchor="middle"', left = 88, brand = lines ? 405 + lines.length * 30 + 48 : 556;
  host.dataset.theme = theme;
  host.append(scene, svgOf(`<svg>${heading.map((line, i) => text(W / 2, 118 + i * 39, 37, line, '--ink', middle)).join('')}${text(W / 2, 185, 18, sub, '--quiet', middle)}
    <g></g>
    ${lines ? `<rect x="62" y="398" width="266" height="${lines.length * 30 + 18}" rx="22" fill="var(--panel)"/>` + lines.map(([icon, line], i) =>
    `<g transform="translate(${left} ${422 + i * 30})">${POSTER_ICONS[icon]}</g>${text(left + 22, 428.5 + i * 30, 18, line)}`).join('') : ''}
    ${pill ? `<rect x="65" y="438" width="260" height="46" rx="23" fill="var(--panel)"/>${text(W / 2, 467, 19, pill, '--ink', middle)}${note ? text(W / 2, 511, 18, note, '--quiet', middle) : ''}` : ''}
    <path transform="translate(167 ${brand - 14}) scale(.165) translate(-322 -942)" d="${$('word').getAttribute('d')}" fill="none" stroke="var(--ink)" stroke-width="36" stroke-linecap="round" stroke-linejoin="round"/>
    ${text(W / 2, brand + 44, 16, 'www.stampapp.online', '--quiet', middle)}</svg>`));
  document.body.append(host);
  try {
    drawScene(scene, theme, { head: 196, feet, buttons: 1205 - feet, width: W, height: H });
    if (!SCENES[theme]) scene.replaceChildren(svgOf(`<svg><g transform="translate(0 ${feet - 437})">${floor([418, 110, '396 210 414T390 406'])}</g></svg>`));

    // buttons: yerdeki çizimler sitenin adresinin altında kalsın
    // Hafta: iki sıra, arkadakiler önce. Altın gün: ortada büyük, yanlarda küçük
    const back = lines ? animals.slice(0, Math.floor(animals.length / 2)) : [], front = animals.slice(back.length);
    const put = (row, bottom, size) => {
      const widths = row.map((_, i) => size * (lines || i === Math.floor(row.length / 2) ? 1 : 0.7)), gap = 4;
      let x = (W - widths.reduce((a, b) => a + b + gap, -gap)) / 2;
      row.forEach(({ dow, gold, color }, i) => {
        const k = widths[i] / 200, g = svgOf(`<svg><g transform="translate(${x} ${bottom - 194 * k}) scale(${k})"><ellipse cx="100" cy="192" rx="80" ry="9" fill="var(--ink)" fill-opacity=".16"/></g></svg>`).firstElementChild;
        const svg = badge(dow, gold ? 'gold' : 'on');
        if (!gold) svg.dataset.color = color;
        g.append(svg);
        host.lastElementChild.querySelector('g').append(g);
        x += widths[i] + gap;
      });
    };
    if (lines) {
      const size = Math.min(88, 340 / front.length);
      put(back, feet - size + 4, size);
      put(front, feet, size);
    } else put(front, feet, [0, 200, 196, 158][front.length]);

    await Promise.all(['Bugün', 'ığşİ'].map((sample) => document.fonts.load('800 37px Nunito', sample)));
    const icon = Object.assign(new Image(), { src: 'icons/icon-192.png?v=5' });
    await icon.decode();
    const ctx = canvas.getContext('2d');
    ctx.setTransform(1080 / W, 0, 0, 1080 / W, 0, 0);
    ctx.fillStyle = getComputedStyle(host).getPropertyValue('--ground').trim();
    ctx.fillRect(0, 0, W, H + 1);
    for (const svg of [scene.firstElementChild, host.lastElementChild]) paint(ctx, svg);
    ctx.clip(new Path2D(roundedRect(121, brand - 18, 38, 38, 9)));
    ctx.drawImage(icon, 121, brand - 18, 38, 38);
  } finally {
    host.remove();
  }
}

let posterSeq = 0;
async function openPoster(content) {
  const mine = ++posterSeq, old = $('poster'), canvas = old.cloneNode(); // boş tuval: önceki görsel görünmesin
  $('poster-title').textContent = content.title;
  canvas.setAttribute('aria-label', [content.heading.join(' '), content.sub, content.pill, content.note, ...(content.lines ?? []).map(([, text]) => text)].filter(Boolean).join(', '));
  old.replaceWith(canvas);
  $('poster-share').disabled = true;
  openSheet('poster-dialog');
  try {
    await drawPoster(canvas, content);
    const blob = await new Promise((done) => canvas.toBlob(done, 'image/png'));
    if (mine !== posterSeq) return;
    // Dosya dokunmadan önce hazırdır: iPhone paylaşımı yalnızca dokunuşun hemen ardından açar
    $('poster-share').onclick = () => sharePoster(new File([blob], 'glublu.png', { type: 'image/png' }), content.stat);
    $('poster-share').disabled = false;
  } catch {
    if (mine === posterSeq) toast('Görsel hazırlanamadı. Tekrar dene.');
  }
}

// iPhone uygulamasında da navigator.share: WKWebView dosyayı kendi geçici klasörüne yazar. Share eklentisi file:// adresi ister, o klasöre sayfa yazamaz.
async function sharePoster(file, stat) {
  try {
    if ((native || matchMedia('(pointer: coarse)').matches) && navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file] });
    else if (native) return toast('Bu telefonda paylaşılamıyor. Ekran görüntüsü alabilirsin.');
    else {
      const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: file.name });
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
      toast('Görsel indirildi.');
    }
    window.stat?.(stat);
  } catch (e) {
    if (e.name !== 'AbortError') toast('Görsel paylaşılamadı. Tekrar dene.');
  }
}
