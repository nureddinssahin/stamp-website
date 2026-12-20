'use strict';
// Birlikte su molası. Kimin çağırdığı, kabul, süre ve sayaç sunucudadır (017), burası yalnızca state.breaks'i gösterir.
// app.js'ten önce yüklenir: ondaki adlar ancak fonksiyonların içinde kullanılabilir.
const MOLA_MS = 6000; // el çakma sahnesinin süresi, input.css'teki 'five-out' ile aynı
let fiving = null; // sahnesi oynayan oda
let fiveTimer;
let molaTold = 0; // mesajla haber verilen son davet

const molaSeen = () => JSON.parse(localStorage.getItem('su_mola')) ?? []; // sahnesi bu cihazda oynamış molalar
const liveBreaks = () => (state?.breaks ?? []).filter((b) => b.n == null);

// Arkadaş penceresindeki düğme
function renderMolaButton(m) {
  const button = $('mola-ask'), b = liveBreaks().find((x) => x.with === m.id);
  button.hidden = !state.breaks; // sunucuda 017 yok
  button.disabled = Boolean(b && (b.mine || b.accepted));
  button.textContent = !button.disabled ? 'Birlikte su molası' : b.accepted ? 'Su molasındasınız' : 'Davetin gitti';
  button.onclick = () => {
    $('friend-dialog').close();
    act(button, 'invite_break', { p_to: m.id });
  };
}

function molaText(b, { name }) {
  if (!b.mine && !b.accepted) return `${name} birlikte su molası vermek istiyor`;
  if (b.me) return `Afiyet olsun! ${name} içince molanız tamam.`;
  if (b.friend) return `${name} içti. Sen de ekleyince molanız tamam.`;
  return b.accepted ? `${name} ile su molasındasın. İçince suyunu ekle.` : `${name} ile mola için haber yolda. Bardağını hazırla!`;
}

// Yüz yüze duran ikili: soldaki aynalanır, balina ve kaplumbağa da birbirine bakar
function molaPair(friend, happy) {
  return [state.members.find((m) => m.id === state.me), friend].map((m) => {
    const el = document.createElement('span'), svg = animalSvg(dowOf(state.today));
    el.dataset.color = m.color;
    fillAnimal(svg, percent(m), { total: m.total, mix: m.mix }); // battaniyesiz: molada uyunmaz
    if (happy) svg.dataset.mood = 'happy';
    else if (['asleep', 'sleepy'].includes(svg.dataset.mood)) svg.dataset.mood = 'awake';
    el.append(svg);
    return el;
  });
}

// Her yenilemede ve Bugün'e dönünce çağrılır
function renderMola() {
  if (fiving && fiving !== code) endFive();
  const friendOf = (b) => state.members.find((m) => m.id === b.with), live = liveBreaks().filter(friendOf);
  const invite = live.find((b) => !b.mine && !b.accepted), away = $('room').hidden || document.querySelector('dialog[open]');
  if (invite && invite.id !== molaTold) {
    if (away) toast(molaText(invite, friendOf(invite)));
    molaTold = invite.id;
  }
  if (fiving || $('room').hidden) return;
  const done = (state?.breaks ?? []).find((b) => b.n != null && friendOf(b) && !molaSeen().includes(b.id));
  if (done && !away && !document.hidden) return playFive(done, friendOf(done));

  const b = invite ?? live.find((x) => x.accepted) ?? live[0], asked = document.activeElement?.closest('#mola-answer');
  showMola(b ? molaText(b, friendOf(b)) : '', b ? molaPair(friendOf(b)) : []);
  $('mola-answer').hidden = !invite;
  if (asked && !invite) $('my-head').focus(); // düğmeler kalktı, klavye yerini kaybetmesin
  for (const button of $('mola-answer').children) {
    button.onclick = () => act(button, 'answer_break', { p_break: invite.id, p_yes: button.id === 'mola-yes' });
  }
}

function showMola(text, pair) {
  if ($('mola-text').textContent !== text) $('mola-text').textContent = text; // ekran okuyucu yalnızca değişince okusun
  $('mola-pair').replaceChildren(...pair);
  $('mola').classList.toggle('on', Boolean(text));
}

// İkisi sahnenin ortasında buluşup el çakar, sonra herkes yerine döner
function playFive(b, friend) {
  fiving = code;
  localStorage.setItem('su_mola', JSON.stringify([...molaSeen(), b.id].slice(-50)));
  $('mola-answer').hidden = true;
  showMola(b.n > 1 ? `Birlikte ${b.n}. su molanız!` : 'İlk su molanızı birlikte verdiniz!', []);
  const pair = molaPair(friend, true);
  pair.forEach((el, i) => {
    const arm = document.createElementNS('http://www.w3.org/2000/svg', 'path'), name = document.createElement('b');
    arm.setAttribute('d', 'M74 124L6 60');
    arm.setAttribute('class', 'arm');
    el.firstElementChild.prepend(arm); // gövdenin arkasından uzanır: yedi hayvana da uyar, yüzü örtmez
    name.textContent = i ? friend.name : 'Sen';
    el.append(name);
  });
  $('five').replaceChildren(...pair, $('five-splash').content.cloneNode(true));
  $('stage').classList.add('meeting');
  fiveTimer = setTimeout(() => {
    endFive();
    if (state?.me) renderMola(); // sırada başka biten mola olabilir
  }, MOLA_MS);
}

function endFive() {
  clearTimeout(fiveTimer);
  fiving = null;
  $('stage').classList.remove('meeting');
  $('five').replaceChildren();
  $('stage').getBoundingClientRect(); // hemen ardından başlayan sahnenin animasyonu baştan oynasın
}
