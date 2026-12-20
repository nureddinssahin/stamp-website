'use strict';
// Haftanın günü -> hayvan (0 = Pazar, Postgres'teki dow ile aynı). Çizimler 200x200, y 10-194 arası.
// body: yalnızca dolgu şekilleri; hem silüet hem suyun kırpma maskesi olarak kullanılır. beak: gagası var, ağzı çizilmez.
const ANIMALS = [
  { name: 'Baykuş', eyes: [[75, 84], [125, 84]], mouth: [100, 112], cheeks: [[52, 106], [148, 106]], beak: true,
    body: '<ellipse cx="100" cy="108" rx="66" ry="80"/><path d="M38 84Q34 18 50 18 72 24 92 40Z"/><path d="M162 84Q166 18 150 18 128 24 108 40Z"/><ellipse cx="76" cy="187" rx="18" ry="8"/><ellipse cx="124" cy="187" rx="18" ry="8"/>',
    detail: '<circle class="light" cx="75" cy="84" r="25"/><circle class="light" cx="125" cy="84" r="25"/><ellipse class="light" cx="100" cy="150" rx="34" ry="28"/><path class="beak" d="M92 98Q100 94 108 98 106 110 100 112 94 110 92 98Z"/>' },
  { name: 'Kedi', eyes: [[74, 88], [126, 88]], mouth: [100, 98], cheeks: [[56, 104], [144, 104]],
    body: '<ellipse cx="100" cy="84" rx="64" ry="53"/><path d="M42 72Q36 12 52 14 74 20 92 38Z"/><path d="M158 72Q164 12 148 14 126 20 108 38Z"/><path d="M100 108C146 108 152 160 150 178Q149 193 134 193H66Q51 193 50 178C48 160 54 108 100 108Z"/><path d="M144 190C186 194 200 158 186 136 177 125 165 133 170 145 176 162 162 170 142 168Z"/>',
    detail: '<ellipse class="light" cx="100" cy="164" rx="26" ry="24"/>' },
  { name: 'Balina', eyes: [[46, 122], [98, 122]], mouth: [72, 130], cheeks: [[30, 138], [114, 138]],
    body: '<path d="M12 122C12 74 54 54 96 54 140 54 164 84 166 114 172 106 174 98 172 90 158 88 148 78 148 62 162 59 173 65 180 76 185 64 194 58 200 61 201 78 193 88 184 93 190 152 150 188 92 188 44 188 12 162 12 122Z"/><path d="M78 46Q77 28 61 26 60 11 76 11 85 14 87 21 89 14 98 11 114 11 113 26 97 28 96 46Z"/>',
    detail: '<path class="light" d="M15 146C56 166 120 166 168 140 152 174 126 188 92 188 52 188 24 172 15 146Z"/>' },
  { name: 'Penguen', eyes: [[78, 80], [122, 80]], mouth: [100, 100], cheeks: [[62, 98], [138, 98]], beak: true,
    body: '<path d="M100 12C150 12 162 62 163 112 164 166 144 190 100 190 56 190 36 166 37 112 38 62 50 12 100 12Z"/><path d="M42 96C18 112 12 142 22 154 36 150 46 136 50 122Z"/><path d="M158 96C182 112 188 142 178 154 164 150 154 136 150 122Z"/><ellipse cx="74" cy="189" rx="20" ry="7"/><ellipse cx="126" cy="189" rx="20" ry="7"/>',
    detail: '<path class="light" d="M100 62C88 44 54 50 54 84 54 104 62 112 60 132 58 164 76 180 100 180 124 180 142 164 140 132 138 112 146 104 146 84 146 50 112 44 100 62Z"/><path class="beak" d="M89 89Q100 84 111 89 107 101 100 102 93 101 89 89Z"/>' },
  { name: 'Tavşan', eyes: [[76, 106], [124, 106]], mouth: [100, 114], cheeks: [[58, 120], [142, 120]],
    body: '<ellipse cx="74" cy="46" rx="17" ry="40" transform="rotate(-8 74 46)"/><ellipse cx="126" cy="46" rx="17" ry="40" transform="rotate(8 126 46)"/><ellipse cx="100" cy="104" rx="59" ry="46"/><ellipse cx="100" cy="162" rx="45" ry="32"/><ellipse cx="66" cy="184" rx="22" ry="10"/><ellipse cx="134" cy="184" rx="22" ry="10"/>',
    detail: '<ellipse class="light" cx="74" cy="48" rx="7" ry="26" transform="rotate(-8 74 48)"/><ellipse class="light" cx="126" cy="48" rx="7" ry="26" transform="rotate(8 126 48)"/><ellipse class="light" cx="100" cy="168" rx="22" ry="19"/>' },
  { name: 'Ayı', eyes: [[70, 82], [130, 82]], mouth: [100, 100], cheeks: [[52, 100], [148, 100]],
    body: '<circle cx="50" cy="38" r="23"/><circle cx="150" cy="38" r="23"/><ellipse cx="100" cy="80" rx="66" ry="56"/><ellipse cx="100" cy="150" rx="54" ry="42"/><ellipse cx="64" cy="183" rx="23" ry="11"/><ellipse cx="136" cy="183" rx="23" ry="11"/>',
    detail: '<circle class="light" cx="50" cy="38" r="11"/><circle class="light" cx="150" cy="38" r="11"/><ellipse class="light" cx="100" cy="99" rx="26" ry="19"/><ellipse class="light" cx="100" cy="158" rx="28" ry="24"/><ellipse class="dot" cx="100" cy="90" rx="7" ry="5"/>' },
  { name: 'Kaplumbağa', eyes: [[32, 104], [72, 104]], mouth: [52, 113], cheeks: [[19, 118], [85, 118]],
    body: '<path d="M58 160C56 90 88 46 130 46 170 46 198 90 196 150Q196 160 186 160Z"/><ellipse cx="52" cy="106" rx="46" ry="40"/><rect x="66" y="140" width="40" height="52" rx="18"/><rect x="146" y="140" width="40" height="52" rx="18"/>',
    detail: '<circle class="light" cx="136" cy="82" r="17"/><circle class="light" cx="170" cy="112" r="13"/><circle class="light" cx="126" cy="124" r="14"/><circle class="light" cx="158" cy="142" r="9"/>' },
];
// Hayvanın günündeki "Biliyor muydun?" bilgisi, ANIMALS ile aynı sıra
const FACTS = [
  'Baykuşlar başlarını 270 dereceye kadar çevirebilir.',
  'Kedilerin ataları çölde yaşadığı için kediler az su içer, suyun bir kısmını yemeklerinden alır.',
  'Mavi balina, dünyada yaşamış bilinen en büyük hayvandır.',
  'İmparator penguenler 500 metreden daha derine dalabilir.',
  'Tavşanların dişleri ömür boyu uzar, onları kemirerek aşındırırlar.',
  'Kış uykusundaki ayılar aylarca hiç su içmeden yaşayabilir.',
  'Deniz kaplumbağalarının gözyaşı gibi görünen şey, deniz suyundan süzdükleri fazla tuzdur.',
];


// Battaniyenin ağzı (çene çizgisi) ve uyku şapkasının yeri [x, y, ölçek, eğim], ANIMALS ile aynı sıra. Balina ve kaplumbağa yan yatar.
const CHINS = [130, 126, 0, 122, 138, 122];
const CAPS = [[100, 32, 1.1, 0], [100, 36, 1.1, 0], [66, 58, 0.95, -6], [100, 22, 1.1, 0], [100, 64, 1.1, 0], [100, 30, 1.1, 0], [52, 68, 0.85, -8]];
const SNORES = [[174, 24], [174, 28], [150, 34], [174, 14], [174, 50], [174, 18], [100, 22]];

let animalCount = 0;
function blanketSvg(dow) {
  const id = 'blanket-' + animalCount++, y = CHINS[dow], [cx, cy, k, r] = CAPS[dow], [zx, zy] = SNORES[dow];
  const [cloth, hem] = dow === 2 ? ['M120 50C158 52 180 88 186 118 192 152 178 194 150 195H104C134 160 138 92 120 50Z', 'M120 50C138 92 134 160 104 195']
    : dow === 6 ? ['M98 56C112 44 128 40 142 41 180 44 206 88 203 150Q204 195 188 195H92C112 150 112 100 98 56Z', 'M98 56C112 100 112 150 92 195']
    : [`M34 ${y}Q100 ${y + 20} 166 ${y}C186 ${y + 22} 188 195 170 195H30C12 195 14 ${y + 22} 34 ${y}Z`, `M34 ${y}Q100 ${y + 20} 166 ${y}`];
  const cap = 'M-38 6C-34-34 4-50 34-38 56-28 62-8 60 12 50-8 42-14 34-12 38-4 38 2 38 6Z';
  let dots = '';
  for (let x = 0; x < 220; x += 22) for (let at = 30 + (x / 2) % 22; at < 210; at += 22) dots += `<circle cx="${x}" cy="${at}" r="3.2"/>`;
  const t = document.createElement('template');
  t.innerHTML = `<svg><g class="blanket"><clipPath id="${id}"><path d="${cloth}"/></clipPath>
    <path class="cloth" d="${cloth}"/><path class="shade" d="${cloth}"/><g clip-path="url(#${id})"><g fill="#fff" opacity=".28">${dots}</g>
    ${y ? `<path d="M150 ${y + 8}C128 ${y + 34} 104 170 92 195" fill="none" stroke="#1d1640" stroke-opacity=".22" stroke-width="5" stroke-linecap="round"/>` : ''}</g>
    <path class="hem" d="${hem}" fill="none" stroke-width="12" stroke-linecap="round"/>
    <g transform="translate(${cx} ${cy}) rotate(${r}) scale(${k})"><path class="cloth" d="${cap}"/><path class="shade" d="${cap}"/><circle cx="60" cy="16" r="9" fill="#fff4e6"/><rect x="-44" width="88" height="15" rx="7.5" fill="#fff4e6"/></g>
    <g fill="none" stroke="var(--ink)" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"><path class="snore" d="M${zx} ${zy}h13l-13 15h13"/><path class="snore" d="M${zx + 22} ${zy - 24}h17l-17 19h17"/></g></g></svg>`;
  return t.content.firstElementChild.firstElementChild;
}

function animalSvg(dow) {
  const { body, detail, eyes, cheeks, mouth: [mx, my], beak } = ANIMALS[dow];
  const id = 'animal-' + animalCount++;
  const face = (cls, eye, mouth) => `<g class="${cls}">${eyes.map(([x, y]) => eye(x, y)).join('')}${beak ? '' : mouth}</g>`;
  const t = document.createElement('template');
  t.innerHTML = `<svg class="animal" viewBox="0 0 200 200" aria-hidden="true">
    <clipPath id="${id}">${body}</clipPath><g class="animal-body">${body}</g>
    <g clip-path="url(#${id})">${['kahve', 'cay', 'su'].map((k) => `<g class="animal-level" data-drink="${k}"><path class="animal-water" d="M0 0Q50-9 100 0T200 0T300 0T400 0V220H0Z"/></g>`).join('')}</g>
    <g class="face">${detail}${cheeks.map(([x, y]) => `<ellipse class="cheek" cx="${x}" cy="${y}" rx="9" ry="6"/>`).join('')}
    ${face('asleep', (x, y) => `<path d="M${x - 7} ${y}q7 6 14 0"/>`, `<path d="M${mx - 4} ${my + 1}q4 3 8 0"/>`)}
    ${face('sleepy', (x, y) => `<path class="dot" d="M${x - 7.5} ${y - 1.5}q7.5 3 15 0a7.5 9.5 0 0 1-15 0Z"/>`, `<path d="M${mx - 6} ${my + 1}q6 5 12 0"/>`)}
    ${face('awake', (x, y) => `<circle class="dot" cx="${x}" cy="${y}" r="6.5"/><circle class="shine" cx="${x + 2.2}" cy="${y - 2.2}" r="2"/>`,
    `<path d="M${mx - 7} ${my}q3.5 5 7 0 3.5 5 7 0"/>`)}
    ${face('happy', (x, y) => `<path d="M${x - 8} ${y + 3}q8-10 16 0"/>`, `<path class="dot" d="M${mx - 8} ${my}q8 14 16 0Z"/>`)}</g>
  </svg>`;
  t.content.firstElementChild.dataset.animal = dow;
  return t.content.firstElementChild;
}

// Katmanlar: altta su, üstünde çay, en üstte kahve. Her katman kendinden alttakilerin arkasında başlar.
// nap: 24 saattir su eklemedi, battaniyesine sarılıp uyur (019 yoksa üç gün sonra: asleep)
function fillAnimal(svg, percent, { total = 0, mix, asleep = false, nap = asleep } = {}) {
  const p = Math.min(percent, 100), blanket = svg.querySelector('.blanket');
  if (nap && !blanket) svg.append(blanketSvg(Number(svg.dataset.animal)));
  if (!nap) blanket?.remove();
  svg.dataset.mood = nap ? 'asleep' : p >= 100 ? 'happy' : p >= 35 ? 'awake' : 'sleepy'; // kapalı göz yalnızca uyuyanda
  svg.dataset.wet = p >= 50; // su yüzü örttü mü: koyu temada boş gövdenin üstünde açık renk yüz gerekir
  const { cay = 0, kahve = 0 } = mix ?? {};
  const level = (kind, share) => { svg.querySelector(`[data-drink="${kind}"]`).style.transform = `translateY(${p * share > 0 ? 192 - 1.92 * p * share : 212}px)`; };
  level('kahve', kahve && 1);
  level('cay', cay && 1 - kahve / total);
  level('su', cay + kahve ? 1 - (cay + kahve) / total : 1);
}
