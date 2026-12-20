'use strict';
// Hesap açmadan ilk bardak: davetsiz gelen kişi önce günün hayvanını görür, bardağını ekler, hesabı sonra açar.
// Bardak cihazda durur (su_ilk: { day, friend }). Oda kurulunca hesaba yazılır; arkadaşını seçtiyse { invite: true } kalır, davet penceresi açılınca silinir.
const firstGlass = () => JSON.parse(localStorage.getItem('su_ilk')) ?? {};
const keepFirst = (value) => localStorage.setItem('su_ilk', JSON.stringify(value));
// Kişinin saatiyle bugün, 'YYYY-AA-GG'
function deviceDay() { return new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10); }

function showFirst() {
  const { day, friend } = firstGlass();
  if (day !== deviceDay()) localStorage.removeItem('su_ilk'); // dünkü denemeden kalmış
  else if (friend !== undefined) return showAuth('register'); // hesap formunda yenilendi
  show('intro');
  drawFirst();
  $('first-add').onclick = () => {
    keepFirst({ day: deviceDay() });
    drip();
    native?.buzz();
    drawFirst();
    $('first-title').focus();
  };
  for (const b of document.querySelectorAll('[data-first]')) b.onclick = () => {
    keepFirst({ ...firstGlass(), friend: b.dataset.first === 'arkadas' });
    toAccount('register');
  };
  $('first-login').onclick = () => toAccount('login');
}
function toAccount(mode) {
  showAuth(mode);
  scrollTo(0, 0);
  $('auth-title').focus();
}
function drawFirst() {
  const done = Boolean(firstGlass().day), dow = new Date().getDay();
  $('first-title').textContent = done ? 'Harika başlangıç!' : 'İlk bardağını ekle';
  $('first-text').textContent = done ? 'Arkadaşın da burada olabilir.' : `Bugün ${ANIMALS[dow].name.toLocaleLowerCase('tr')} günü. İçtikçe hayvanın dolar.`;
  $('first-ml').textContent = done ? '200 ml' : '0 ml';
  showAnimal($('first-animal'), dow, done ? 8 : 0); // odada da bu kadar görünecek: 200 / 2.500 ml
  if (done) $('first-animal').firstElementChild.dataset.mood = 'happy'; // ilk bardakta uyanıp zıplar
  showAnimal($('first-ghost'), dow, 0);
  $('first-friend').hidden = $('first-choice').hidden = !done;
  $('first-add').hidden = done;
}

// Hesap açıldı: kendi odasını kurar, bardağı yazar, odaya girer. Yarıda kalırsa baştan çalışması zararsızdır.
async function startRoom() {
  show('message', 'Odan hazırlanıyor…');
  try {
    await fetchProfile(); // cevabı kaybolan istek odayı kurmuş olabilir
    if (!profile) return sessionEnded();
    const id = profile.rooms[0]?.code ?? await rpc('create_room');
    await carryGlass(id);
    if (!code) await go('#/room/' + id, true); // bu sırada davet linki açıldıysa orada kalır
  } catch (e) {
    show('message', e.message, true);
  }
}

// Cevap kaybolursa kayıt durur ve yeniden istenir: sunucu boş olmayan hesaba ikinci bardağı yazmaz (first_glass)
async function carryGlass(id, own = true) {
  const { day, friend } = firstGlass();
  if (!day) return;
  const settle = () => (own && friend ? keepFirst({ invite: true }) : localStorage.removeItem('su_ilk'));
  try {
    const written = await save('first_glass', { p_code: id, p_day: day });
    settle();
    if (written && day < deviceDay()) toast('İlk bardağın düne yazıldı.');
  } catch (e) {
    if (e.lost) throw e;
    settle(); // sunucuda 018 yok: en çok bir kez denenir
    if (day === deviceDay()) await save('add_water', { p_code: id, p_ml: 200 }).catch(() => {});
  }
}

// Var olan hesaba girdi: bardak sessizce eklenmez
function dropGlass() {
  if (firstGlass().day) toast('Denemedeki bardak hesabına eklenmedi. İstersen +200 ile ekleyebilirsin.');
  localStorage.removeItem('su_ilk');
}

// "Arkadaşımla başla" dediyse odasında bir kez
function offerInvite() {
  if (!firstGlass().invite || !state?.me || document.querySelector('dialog[open]')) return;
  localStorage.removeItem('su_ilk');
  openSheet('invite-dialog');
}
