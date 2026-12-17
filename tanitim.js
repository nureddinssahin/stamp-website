'use strict';
// Girişteki üçlü: uygulamanın kendi çizimleri (animals.js) ve günün hayvanı. Eklenen su hiçbir yere kaydedilmez.
const $ = (id) => document.getElementById(id);
const dow = new Date().getDay(), name = ANIMALS[dow].name.toLocaleLowerCase('tr');
const still = matchMedia('(prefers-reduced-motion: reduce)');
const GOAL = 2000, START = { elif: 1400, sen: 1200, kaan: 400 };
// Sen ekledikçe arkadaşların da içer: oda canlı. Dördüncü bardakta hedefin dolar.
const FRIENDS = [['elif', 200], ['kaan', 500], ['elif', 400]];
const total = {};
let step = 0;

function draw(who, ml) {
  total[who] = ml;
  const box = document.querySelector(`[data-who="${who}"]`), svg = box.querySelector('svg'), b = box.querySelector('b');
  fillAnimal(svg, (ml / GOAL) * 100);
  b.textContent = ml.toLocaleString('tr');
  b.hidden = false;
  if (!still.matches) for (const water of svg.querySelectorAll('.animal-water'))
    water.animate({ transform: ['none', 'translateX(-200px)'] }, { duration: 4500, easing: 'ease-out' });
}

function tell() {
  const left = GOAL - total.sen;
  $('left').textContent = left ? `Hedefe ${left.toLocaleString('tr')} ml kaldı` : `${ANIMALS[dow].name} rozeti senin!`;
  $('add').textContent = left ? '+200 ml ekle' : 'Baştan başla';
}

function reset() {
  step = 0;
  for (const who in START) draw(who, START[who]);
  tell();
}

// Sesler dosyasız, tarayıcıda üretilir. Yalnızca düğmeye basınca çalar.
let audio;
function tone(at, from, to, length, volume, type = 'sine') {
  const osc = audio.createOscillator(), gain = audio.createGain(), t = audio.currentTime + at;
  osc.type = type;
  osc.frequency.setValueAtTime(from, t);
  osc.frequency.exponentialRampToValueAtTime(to, t + length);
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.linearRampToValueAtTime(volume, t + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
  osc.connect(gain).connect(audio.destination);
  osc.start(t);
  osc.stop(t + length);
}
// Lıkır lıkır: yukarı kayan kısa baloncuklar, hayvan doldukça incelir
function pourSound(full) {
  for (let i = 0; i < 8; i++) {
    const hz = (260 + Math.random() * 240) * (1 + full * 0.6);
    tone(i * 0.075 + Math.random() * 0.03, hz, hz * 1.9, 0.07 + Math.random() * 0.06, 0.16);
  }
}
// Dırırınn: do, mi, sol ve uzayan ince do
function winSound() {
  [523, 659, 784, 1047].forEach((hz, i) => tone(0.55 + i * 0.1, hz, hz, i < 3 ? 0.25 : 1.1, 0.2, 'triangle'));
}
function play() {
  if (!window.AudioContext) return;
  audio ??= new AudioContext();
  audio.resume(); // iPhone arka plandan dönünce durdurmuş olabilir
  pourSound(total.sen / GOAL);
  if (total.sen >= GOAL) winSound();
}

function celebrate() {
  if (still.matches) return;
  for (let i = 0; i < 28; i++) {
    const drop = document.createElement('span');
    drop.className = 'drop';
    drop.dataset.color = 'mavi';
    drop.style.left = Math.random() * 100 + '%';
    drop.style.animationDelay = Math.random() * 0.8 + 's';
    drop.onanimationend = () => drop.remove();
    document.body.append(drop);
  }
}

// Tanıtımı okuyan, uygulamada aynı şeyleri anlatan slaytları atlar (app.js: isNew)
for (const a of document.querySelectorAll('a[href="app"]')) a.addEventListener('click', () => localStorage.setItem('su_intro', '1'));

$('add').onclick = () => {
  if (total.sen >= GOAL) return reset();
  draw('sen', total.sen + 200);
  tell();
  play();
  if (total.sen >= GOAL) return celebrate();
  const now = ++step, [who, ml] = FRIENDS[now - 1];
  setTimeout(() => { if (step >= now) draw(who, total[who] + ml); }, 700); // baştan başlandıysa ekleme
};

for (const box of document.querySelectorAll('[data-animal]')) box.replaceChildren(animalSvg(dow));
reset();
$('day').textContent = `Bugün ${new Date().toLocaleDateString('tr', { weekday: 'long' }).toLocaleLowerCase('tr')}, ${name} günü`;
for (const id of ['day', 'try']) $(id).classList.remove('wait');
$('week').children[(dow + 6) % 7].setAttribute('aria-current', 'date');

// Sağ tık menüsü kapalı; linklerde ve yazı alanlarında (yapıştırmak için) açık
addEventListener('contextmenu', (e) => { if (!e.target.closest('a, input, textarea')) e.preventDefault(); });
