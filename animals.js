'use strict';
// Haftanın günü -> hayvan (0 = Pazar, Postgres'teki dow ile aynı). Çizimler 200x200, y 10-194 arası.
// body: yalnızca dolgu şekilleri; hem silüet hem suyun kırpma maskesi olarak kullanılır.
const ANIMALS = [
  { name: 'Baykuş', eyes: [[76, 78], [124, 78]],
    body: '<ellipse cx="100" cy="110" rx="60" ry="76"/><path d="M42 92 44 12 94 40Z"/><path d="M158 92 156 12 106 40Z"/><path d="M48 84C18 108 18 150 40 168 54 150 56 118 56 100Z"/><path d="M152 84C182 108 182 150 160 168 146 150 144 118 144 100Z"/><ellipse cx="78" cy="185" rx="17" ry="8"/><ellipse cx="122" cy="185" rx="17" ry="8"/>',
    detail: '<ellipse class="light" cx="100" cy="138" rx="34" ry="38"/><path class="beak" d="M92 90h16l-8 15Z"/>' },
  { name: 'Kedi', eyes: [[80, 70], [120, 70]],
    body: '<ellipse cx="100" cy="72" rx="50" ry="42"/><path d="M52 66 54 11 94 36Z"/><path d="M148 66 146 11 106 36Z"/><path d="M100 88C146 92 156 146 152 180Q151 192 138 192H62Q49 192 48 180C44 146 54 92 100 88Z"/><path d="M140 192C192 194 202 146 180 118 172 108 159 117 166 128 178 148 168 168 140 168Z"/>',
    detail: '<ellipse class="light" cx="100" cy="148" rx="28" ry="34"/><path class="line" d="M95 84h10l-5 6ZM100 90q-5 8-11 4M100 90q5 8 11 4M58 80l-22-5M58 88l-22 4M142 80l22-5M142 88l22 4"/>' },
  { name: 'Balina', eyes: [[50, 122]],
    body: '<path d="M8 126C8 82 50 62 94 64 132 66 152 86 158 108 166 100 168 90 165 78 152 74 142 62 141 44 154 44 166 50 172 60 178 49 188 43 199 43 199 60 191 73 181 78 190 126 160 190 90 190 38 190 8 166 8 126Z"/><path d="M70 56C70 38 60 30 45 33 48 14 68 10 76 26 84 10 104 14 107 33 92 30 82 38 82 56Z"/>',
    detail: '<path class="light" d="M12 144C40 160 90 164 128 152 116 178 100 188 78 189 40 188 16 170 12 144Z"/><path class="line" d="M14 140q22 12 40 4"/>' },
  { name: 'Penguen', eyes: [[82, 62], [118, 62]],
    body: '<path d="M100 12C142 12 150 52 154 92 160 146 150 188 100 188 50 188 40 146 46 92 50 52 58 12 100 12Z"/><path d="M50 82C22 102 12 138 24 154 40 148 52 128 56 110Z"/><path d="M150 82C178 102 188 138 176 154 160 148 148 128 144 110Z"/><ellipse cx="74" cy="187" rx="21" ry="7"/><ellipse cx="126" cy="187" rx="21" ry="7"/>',
    detail: '<ellipse class="light" cx="100" cy="132" rx="38" ry="48"/><path class="beak" d="M88 74h24l-12 15Z"/>' },
  { name: 'Tavşan', eyes: [[82, 94], [118, 94]],
    body: '<ellipse cx="76" cy="50" rx="15" ry="40" transform="rotate(-7 76 50)"/><ellipse cx="124" cy="50" rx="15" ry="40" transform="rotate(7 124 50)"/><ellipse cx="100" cy="98" rx="45" ry="37"/><ellipse cx="100" cy="154" rx="46" ry="38"/><ellipse cx="66" cy="183" rx="25" ry="10"/><ellipse cx="134" cy="183" rx="25" ry="10"/>',
    detail: '<ellipse class="light" cx="76" cy="52" rx="6" ry="26" transform="rotate(-7 76 52)"/><ellipse class="light" cx="124" cy="52" rx="6" ry="26" transform="rotate(7 124 52)"/><ellipse class="light" cx="100" cy="158" rx="26" ry="25"/><path class="line" d="M95 106h10l-5 6ZM100 112v6M66 110l-20-3M66 116l-19 4M134 110l20-3M134 116l19 4"/>' },
  { name: 'Ayı', eyes: [[80, 62], [120, 62]],
    body: '<circle cx="58" cy="32" r="21"/><circle cx="142" cy="32" r="21"/><ellipse cx="100" cy="68" rx="55" ry="47"/><ellipse cx="100" cy="142" rx="55" ry="50"/><ellipse cx="44" cy="134" rx="16" ry="32" transform="rotate(20 44 134)"/><ellipse cx="156" cy="134" rx="16" ry="32" transform="rotate(-20 156 134)"/><ellipse cx="62" cy="181" rx="25" ry="13"/><ellipse cx="138" cy="181" rx="25" ry="13"/>',
    detail: '<circle class="light" cx="58" cy="32" r="10"/><circle class="light" cx="142" cy="32" r="10"/><ellipse class="light" cx="100" cy="86" rx="23" ry="17"/><ellipse class="light" cx="100" cy="146" rx="32" ry="31"/><path class="line" d="M93 78h14l-7 8ZM100 86v6q-6 5-10 1M100 92q6 5 10 1"/>' },
  { name: 'Kaplumbağa', eyes: [[30, 86]],
    body: '<path d="M44 152C44 70 76 24 116 24 156 24 188 70 188 152Z"/><ellipse cx="36" cy="92" rx="30" ry="28"/><path d="M14 106C20 138 40 156 66 156V104Z"/><rect x="58" y="140" width="38" height="52" rx="15"/><rect x="136" y="140" width="38" height="52" rx="15"/><path d="M184 134l15 20h-24Z"/>',
    detail: '<path class="light" d="M116 46l28 18v32l-28 18-28-18V64Z"/><path class="line" d="M116 46V25M144 64l20-12M144 96l38 14M88 64 70 54M88 96l-38 12M116 114v38M46 152h142M9 102q9 7 18 2"/>' },
];

let animalCount = 0;
function animalSvg(dow) {
  const { body, detail, eyes } = ANIMALS[dow];
  const id = 'animal-' + animalCount++;
  const face = (cls, draw) => `<g class="${cls}">${eyes.map(([x, y]) => draw(x, y)).join('')}</g>`;
  const t = document.createElement('template');
  t.innerHTML = `<svg class="animal" viewBox="0 0 200 200" aria-hidden="true">
    <clipPath id="${id}">${body}</clipPath><g class="animal-body">${body}</g>
    <g clip-path="url(#${id})"><g class="animal-level"><path class="animal-water" d="M0 0Q50-10 100 0T200 0T300 0T400 0V220H0Z"/></g></g>
    ${detail}
    ${face('asleep', (x, y) => `<path d="M${x - 9} ${y}q9 8 18 0"/>`)}
    ${face('awake', (x, y) => `<circle cx="${x}" cy="${y}" r="10"/><circle class="pupil" cx="${x}" cy="${y}" r="5.5"/>`)}
    ${face('happy', (x, y) => `<path d="M${x - 9} ${y + 3}q9-11 18 0"/>`)}
  </svg>`;
  return t.content.firstElementChild;
}

function fillAnimal(svg, percent) {
  const p = Math.min(percent, 100);
  svg.dataset.mood = p >= 100 ? 'happy' : p >= 50 ? 'awake' : 'asleep';
  svg.querySelector('.animal-level').style.transform = `translateY(${p ? 192 - 1.92 * p : 210}px)`;
}
