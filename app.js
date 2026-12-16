'use strict';
const $ = (id) => document.getElementById(id);
const { url, key } = window.SU_CONFIG;
const db = url && key ? supabase.createClient(url, key, { auth: { persistSession: false } }) : null;

const ERRORS = {
  not_member: 'Bu odada kayıtlı değilsin.',
  no_room: 'Böyle bir oda yok, silinmiş olabilir.',
  not_founder: 'Bunu yalnızca odayı kuran kişi yapabilir.',
  bad_target: 'Bu kişi artık odada değil.',
  room_full: 'Oda dolu. En fazla 20 kişi katılabilir.',
  daily_limit: 'Günlük üst sınıra ulaştın.',
  no_session: 'Oturumun kapandı. Tekrar giriş yap.',
  already: 'Zaten giriş yapılmış. Sayfayı yenile.',
  taken: 'Bu kullanıcı adı alınmış. Başka bir tane dene.',
  bad_username: 'Kullanıcı adı 3-20 karakter olmalı. Harf, rakam, nokta ve alt çizgi kullanabilirsin.',
  bad_password: 'Şifre en az 8 karakter olmalı, çok uzunsa kısalt.',
  bad_tz: 'Saat dilimin tanınmadı. Telefonunun tarih ve saat ayarlarını kontrol et.',
  too_fast: 'Az önce dürttün. Bir dakika sonra tekrar dene.',
  too_many_nudges: 'Bu kişi az önce çok dürtüldü. Birkaç dakika sonra tekrar dene.',
  too_many_rooms: 'Çok fazla odan var. Birinden ayrıl ya da yarın tekrar dene.',
};

let profile; // undefined: henüz yüklenmedi, null: oturum yok, username null: hesap açmamış eski kullanıcı
let code = null;
let state = null;
let channel = null;
let loadSeq = 0; // oda ya da oturum değişince artar, yoldaki eski cevaplar atılır

const lastRoom = localStorage.getItem('su_last_room');
// Oturum anahtarı: yalnızca bu tarayıcıda durur, odadaki kimseye gönderilmez.
let token = localStorage.getItem('su_token');
if (!/^[0-9a-f-]{36}$/.test(token)) setToken(crypto.randomUUID());

function setToken(value) {
  token = value;
  loadSeq++;
  localStorage.setItem('su_token', value);
  localStorage.removeItem('su_fresh');
}
// Başka sekmede giriş, çıkış ya da yeni şifre: burada da yeni oturumla devam et
addEventListener('storage', (e) => {
  if (e.key !== 'su_token' || !e.newValue || e.newValue === token) return;
  token = e.newValue;
  loadSeq++;
  boot();
});

async function rpc(fn, args) {
  const { data, error, status } = await db.rpc(fn, { p_token: token, ...args }).abortSignal(AbortSignal.timeout(20000));
  if (!error) return data;
  if (error.message === 'no_session') sessionEnded();
  const e = new Error(ERRORS[error.message] || 'Bağlantı kurulamadı. Tekrar dene.');
  e.lost = !status || status >= 500; // cevap gelmedi, sunucu işlemi yapmış olabilir
  throw e;
}
const writeError = (e) => (e.lost ? 'Bağlantı koptu. Kaydedildi mi diye bak, gerekirse tekrar dene.' : e.message);

// Kaydeder ve odadakilere haber verir
async function save(fn, args) {
  const data = await rpc(fn, args);
  channel?.send({ type: 'broadcast', event: 'changed', payload: {} });
  return data;
}

// Pencere ancak kaydedilince kapanır: hata olursa yazılanlar kaybolmaz, çift dokunuş iki kez göndermez
function onSave(form, work) {
  form.onsubmit = async (e) => {
    const button = e.submitter;
    if (button.value === 'cancel') return;
    e.preventDefault();
    button.disabled = true;
    let message;
    try {
      message = await work();
      form.closest('dialog').close();
    } catch (err) {
      message = writeError(err);
    }
    button.disabled = false;
    if (document.activeElement === document.body) button.focus();
    if (message) toast(message);
    load();
  };
}

let toastTimer;
function toast(text) {
  // Açık pencere sayfanın kalanını ekran okuyucuya kapatır, o yüzden mesaj pencerenin içine konur. Yeniden açınca üste çıkar.
  ([...document.querySelectorAll('dialog[open]')].at(-1) ?? document.body).append($('toast'));
  $('toast').showPopover?.();
  $('toast').textContent = text;
  $('toast').style.opacity = 1;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').style.opacity = 0; }, Math.max(3500, text.length * 90));
}

function show(id, message, retry = false) {
  for (const view of ['message', 'auth', 'entry', 'room']) $(view).hidden = view !== id;
  if (message) $('message-text').textContent = message;
  $('retry').hidden = !retry;
}
$('retry').onclick = () => {
  show('message', 'Yükleniyor…');
  profile === undefined ? boot() : route();
};

function closeDialogs() {
  for (const d of document.querySelectorAll('dialog[open]:not(#recovery-dialog)')) d.close(); // kod bir daha gösterilmez
}

// iPhone'da klavye sayfayı küçültmez, üstünü örter: pencereler ve mesajlar üstünde kalsın
if (window.visualViewport) visualViewport.onresize = () => {
  const covered = document.documentElement.clientHeight - visualViewport.height * visualViewport.scale;
  document.documentElement.style.setProperty('--keyboard', Math.max(0, Math.round(covered)) + 'px');
};

// ---------- Hesap ----------

async function boot() {
  if (!db) return show('message', 'Kurulum eksik: config.js içine Supabase bilgilerini yaz.');
  profile = undefined;
  try {
    let found = await rpc('get_profile');
    if (!found?.username) {
      const done = await adopt();
      if (done && done !== 'login') toast(NO_CODE);
      // Eski kişisel linkten kalan kimlik. Hesabı açık olan kişinin oturumuna dokunmaz.
      const old = 'su_token_' + lastRoom, moved = !done && localStorage.getItem(old);
      if (moved) {
        setToken(moved);
        localStorage.removeItem(old);
      }
      if (done || moved) found = await rpc('get_profile');
    }
    profile = found;
  } catch (e) {
    return show('message', e.message, true);
  }
  if (profile?.username) localStorage.setItem('su_user', profile.username);
  route();
}

const NO_CODE = 'Bağlantı koptuğu için kurtarma kodun gösterilemedi. Yeni kod almak için Profilim bölümünden şifreni değiştir.';
const WRONG = {
  login: 'Kullanıcı adı veya şifre yanlış.',
  reset_password: 'Kullanıcı adı veya kurtarma kodu yanlış.',
  change_password: 'Şu anki şifren yanlış.',
  delete_account: 'Şifre yanlış.',
};
function checkStatus(fn, status) {
  if (status === 'locked') throw new Error('Çok fazla yanlış deneme oldu. 15 dakika sonra tekrar dene.');
  if (status !== 'ok') throw new Error(WRONG[fn]);
}

// Giriş, kayıt ve şifre işlemleri oturum anahtarını yeniler, eskisi artık geçmez. Yenisi önce su_fresh'te saklanır:
// sunucu işlemi yapar ama cevap yolda kaybolursa kişi dışarıda kalmasın.
async function renew(fn, args) {
  try {
    if (fn !== 'login' && await adopt()) return {};
    const fresh = localStorage.getItem('su_fresh')?.split(' ')[0] || crypto.randomUUID();
    localStorage.setItem('su_fresh', `${fresh} ${fn}`);
    const data = await rpc(fn, { ...args, p_new: fresh });
    const { status, recovery } = fn === 'register' ? { status: 'ok', recovery: data } : fn === 'login' ? { status: data } : data;
    checkStatus(fn, status);
    setToken(fresh);
    return { recovery };
  } catch (e) {
    if (!e.lost) localStorage.removeItem('su_fresh');
    else if (await adopt().catch(() => null)) return {};
    throw e;
  }
}

// Cevabı kaybolan işlem yapılmışsa yeni anahtara geçer, hangi işlem olduğunu döndürür
async function adopt() {
  const [fresh, fn] = localStorage.getItem('su_fresh')?.split(' ') ?? [];
  if (!fresh || !(await rpc('get_profile', { p_token: fresh }))?.username) return null;
  setToken(fresh);
  return fn;
}

// Oturum başka cihazdan kapatıldı ya da hesap silindi
async function sessionEnded() {
  if (await adopt().catch(() => null)) return boot();
  profile = null;
  closeDialogs();
  showAuth();
  toast(ERRORS.no_session);
}

const AUTH = {
  register: { title: 'Hesap oluştur', submit: 'Hesap oluştur', text: 'Bir kullanıcı adı ve şifre yeter, e‑posta istemiyoruz.', other: 'Zaten hesabım var', to: 'login' },
  login: { title: 'Giriş yap', submit: 'Giriş yap', text: 'Odaların ve rozetlerin seni bekliyor.', other: 'Yeni hesap oluştur', to: 'register' },
  reset: { title: 'Şifreni yenile', submit: 'Yeni şifreyi kaydet', text: 'Sana verdiğimiz son kurtarma kodunu ve yeni şifreni yaz.', other: 'Girişe dön', to: 'login' },
};
let authMode;
function showAuth(mode = localStorage.getItem('su_user') ? 'login' : 'register') {
  authMode = mode;
  const m = AUTH[mode];
  $('auth-title').textContent = m.title;
  $('auth-text').textContent = mode === 'register' && profile
    ? `Merhaba ${profile.oldName}! Su kayıtların ve rozetlerin bu hesaba bağlanacak.` : m.text;
  $('auth-submit').textContent = m.submit;
  $('auth-other').textContent = m.other;
  $('auth-pass-label').textContent = mode === 'reset' ? 'Yeni şifre' : 'Şifre';
  $('auth-forgot').hidden = mode !== 'login';
  $('auth-code-box').hidden = mode !== 'reset';
  $('auth-code').required = mode === 'reset';
  $('auth-hint').hidden = mode === 'login';
  $('auth-pass').minLength = mode === 'login' ? 0 : 8;
  $('auth-pass').autocomplete = mode === 'login' ? 'current-password' : 'new-password';
  if (!$('auth-user').value) $('auth-user').value = localStorage.getItem('su_user') || '';
  show('auth');
}
$('auth-other').onclick = () => showAuth(AUTH[authMode].to);
$('auth-forgot').onclick = () => showAuth('reset');

$('auth-form').onsubmit = async (e) => {
  e.preventDefault();
  const mode = authMode;
  const user = { p_username: $('auth-user').value, p_password: $('auth-pass').value };
  $('auth-submit').disabled = true;
  try {
    const { recovery } = mode === 'reset'
      ? await renew('reset_password', { ...user, p_code: $('auth-code').value })
      : await renew(mode, { ...user, p_tz: Intl.DateTimeFormat().resolvedOptions().timeZone });
    $('auth-form').reset();
    if (recovery) showRecovery(recovery); // önce kod: sonraki istek başarısız olsa da görünsün
    else if (mode !== 'login') toast(NO_CODE);
    await boot();
  } catch (err) {
    toast(err.message);
  }
  $('auth-submit').disabled = false;
};

for (const box of document.querySelectorAll('[data-peek]')) {
  const inputs = box.dataset.peek.split(' ').map($);
  box.onchange = () => { for (const i of inputs) i.type = box.checked ? 'text' : 'password'; };
  box.form.addEventListener('reset', () => { for (const i of inputs) i.type = 'password'; });
}

function showRecovery(recovery) {
  $('recovery').textContent = recovery;
  $('recovery-dialog').showModal();
}
$('recovery-copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText($('recovery').textContent);
    toast('Kurtarma kodun kopyalandı.');
  } catch { // bazı uygulama içi tarayıcılarda clipboard hiç yok
    toast('Kopyalanamadı. Kodu elle not al.');
  }
};

// ---------- Oda ----------

function route() {
  if (channel) db.removeChannel(channel);
  channel = state = null;
  stale = false;
  $('friends').replaceChildren();
  closeDialogs();
  code = location.hash.match(/^#\/room\/([\w-]+)/)?.[1] ?? null;
  if (code) history.replaceState(null, '', '#/room/' + code); // eski kişisel linkteki kimliği adresten siler
  loadSeq++;
  if (!profile?.username) return showAuth();
  if (!code) {
    showEntry();
    fetchProfile().then(() => { if (!code) profile ? showEntry() : sessionEnded(); }, () => {});
    return;
  }

  show('message', 'Yükleniyor…');
  // Kanal yalnızca "bir şey değişti" der. Veri hep get_room'dan gelir, sahte mesajla değiştirilemez.
  const ch = channel = db.channel('room:' + code)
    .on('broadcast', { event: 'changed' }, onChanged)
    .subscribe((status) => {
      if (ch !== channel) return; // eski odanın kapanış mesajı
      live = status === 'SUBSCRIBED';
      showConnection();
      if (live) load();
    });
  load();
}

let live = true, stale = false; // stale: son yenileme başarısız, ekrandaki bilgi eski olabilir
function showConnection() {
  $('offline').hidden = live && !stale;
}

// Seyrek gelen mesaj hemen işlenir, sahte mesaj yağmurunda saniyede en çok bir kez yenilenir
let changedAt = -1000, changedTimer;
function onChanged() {
  changedTimer ??= setTimeout(() => {
    changedTimer = null;
    changedAt = performance.now();
    load();
  }, changedAt + 1000 - performance.now());
}

async function fetchProfile() {
  const used = token;
  const found = await rpc('get_profile');
  if (used === token) profile = found; // bu sırada oturum yenilendiyse cevap eskidir
}

// Aynı anda tek istek gider. O sırada yeniden istenirse bitince bir kez daha yüklenir.
let loading = null;
function load() {
  if (!code || !profile?.username) return;
  if (loading?.seq === loadSeq) loading.again = true;
  else {
    const mine = loading = { seq: loadSeq };
    mine.done = (async () => {
      try {
        do {
          mine.again = false;
          await loadRoom(mine.seq);
        } while (mine.again && mine.seq === loadSeq);
      } finally {
        if (loading === mine) loading = null;
      }
    })();
  }
  return loading.done;
}

async function loadRoom(seq) {
  let data;
  try {
    data = await rpc('get_room', { p_code: code });
  } catch (e) {
    if (seq !== loadSeq) return;
    if (!state) show('message', e.message, true);
    stale = true;
    return showConnection();
  }
  if (seq !== loadSeq) return; // oda ya da oturum değişti
  stale = false;
  showConnection();
  if (!data) return leave(ERRORS.no_room);
  const before = state;
  state = data;
  if (!data.me) {
    if ($('entry').hidden) {
      await fetchProfile().catch(() => {}); // başka cihazda şifre değiştiyse oturum kapanmıştır
      if (seq !== loadSeq) return;
      if (!profile) sessionEnded();
      else if (before?.me) leave('Artık bu odada değilsin.'); // kurucu çıkardı ya da başka cihazdan ayrıldı
      else showEntry();
    }
    return;
  }
  localStorage.setItem('su_last_room', code);
  render();
  renderDays();
  show('room');
  if (!before?.me) syncPush().catch(() => {}); // izin zaten varsa bu odaya bağla
  if (before?.today === data.today) {
    for (const m of data.members) {
      const old = before.members.find((x) => x.id === m.id);
      if (old && old.total < old.goal && m.total >= m.goal) celebrate(m);
      if (old && m.id === data.me && m.total > old.total) restartReminder(); // yeni içti, ertele
    }
    for (const d of data.feed) {
      const old = before.feed.find((x) => x.id === d.id);
      if (d.mine && old && d.cheers.length > old.cheers.length) toast(`${d.cheers.at(-1)} sana kalp gönderdi.`);
    }
  }
  if (data.nudge && data.nudge.id > Number(localStorage.getItem('su_nudge_' + code) || 0)) {
    localStorage.setItem('su_nudge_' + code, data.nudge.id);
    remind(`${data.nudge.from} seni dürttü`, data.nudge.message || 'Bir bardak su içmeye ne dersin?');
  }
}

function leave(text) {
  loadSeq++; // yoldaki cevap bu mesajın üstüne yazmasın
  if (localStorage.getItem('su_last_room') === code) localStorage.removeItem('su_last_room');
  closeDialogs(); // mesaj kapanan pencereyle birlikte kaybolmasın
  toast(text);
  location.hash = '';
}

// '2026-12-15' -> '15.12.26, Salı'
function dayLabel(day) {
  const d = new Date(day + 'T12:00');
  const date = d.toLocaleDateString('tr', { day: '2-digit', month: '2-digit', year: '2-digit' });
  return `${date}, ${d.toLocaleDateString('tr', { weekday: 'long' })}`;
}

const dowOf = (day) => new Date(day + 'T12:00').getDay();

// Kutudaki hayvanı güncelle, gün değiştiyse yenisini koy
function showAnimal(box, m) {
  const dow = String(dowOf(state.today));
  if (box.dataset.dow !== dow) {
    box.dataset.dow = dow;
    box.replaceChildren(animalSvg(dow));
    box.getBoundingClientRect(); // ilk dolum da animasyonlu olsun
  }
  fillAnimal(box.firstElementChild, percent(m));
}

function badge(dow, kind) {
  const svg = animalSvg(dow);
  svg.classList.add('badge');
  svg.dataset.kind = kind;
  fillAnimal(svg, kind === 'off' ? 0 : 100);
  svg.removeAttribute('aria-hidden');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label',
    { on: `${ANIMALS[dow].name} rozeti`, gold: `Altın ${ANIMALS[dow].name.toLocaleLowerCase('tr')} rozeti`, off: 'Rozet yok' }[kind]);
  return svg;
}

const percent = (m) => Math.floor((m.total / m.goal) * 100); // aşağı yuvarla: hedef dolmadan %100 görünmesin
const amount = (m) => `${m.total.toLocaleString('tr')} / ${m.goal.toLocaleString('tr')} ml`;

function render() {
  const me = state.members.find((m) => m.id === state.me);
  $('room-title').textContent = state.name || 'SipSync';
  $('name-form').hidden = !state.founder;
  $('today').textContent = dayLabel(state.today);
  $('delete').hidden = !state.founder;
  $('mine').dataset.color = me.color;
  $('my-name').textContent = me.name;
  $('my-streak').textContent = me.streak ? `Seri: ${me.streak} gün` : '';
  $('room-streak').textContent = state.streak ? `Ortak seri: ${state.streak} gün` : '';
  $('my-percent').textContent = `%${percent(me)}`;
  $('my-total').textContent = amount(me);
  const left = me.total >= me.goal
    ? 'Rozet senin!'
    : `Hedefe ${(me.goal - me.total).toLocaleString('tr')} ml kaldı`;
  if ($('my-left').textContent !== left) $('my-left').textContent = left; // ekran okuyucu yalnızca değişince okusun
  showAnimal($('my-animal'), me);
  $('undo').disabled = !state.undo;

  const friends = state.members.filter((m) => m !== me);
  $('alone').hidden = friends.length > 0;
  for (const li of [...$('friends').children]) {
    if (!friends.some((m) => m.id === li.dataset.id)) li.remove(); // odadan ayrılmış
  }
  for (const m of friends) {
    let li = $('friends').querySelector(`[data-id="${m.id}"]`);
    if (!li) {
      li = $('friend').content.firstElementChild.cloneNode(true);
      li.dataset.id = m.id;
      li.querySelector('[data-nudge]').onclick = () => openNudge(m.id);
      li.querySelector('[data-open]').onclick = () => openFriend(m.id);
      $('friends').append(li);
    }
    li.dataset.color = m.color;
    li.querySelector('[data-name]').textContent = m.name;
    li.querySelector('[data-total]').textContent = amount(m);
    li.querySelector('[data-percent]').textContent = `%${percent(m)}${m.streak ? `, seri ${m.streak} gün` : ''}`;
    showAnimal(li.querySelector('[data-animal]'), m);
    li.querySelector('[data-nudge]').setAttribute('aria-label', `Dürt: ${m.name}`);
  }
}

function row(left, right) {
  const el = $('day-row').content.firstElementChild.cloneNode(true);
  el.querySelector('[data-left]').textContent = left;
  el.querySelector('[data-right]').textContent = right;
  return el;
}

// Uzun listeler kısa başlar, düğmeyle açılır
const opened = {};
function short(id, list, limit) {
  const more = $(id + '-more');
  more.hidden = list.length <= limit;
  more.textContent = opened[id] ? 'Daha az göster' : `Tümünü göster (${list.length})`;
  more.setAttribute('aria-expanded', Boolean(opened[id]));
  more.onclick = () => {
    opened[id] = !opened[id];
    renderDays();
  };
  return opened[id] ? list : list.slice(0, limit);
}

function renderDays() {
  const focused = document.activeElement.dataset.drink; // satırlar yeniden çizilince klavye yerini kaybetmesin
  $('no-feed').hidden = state.feed.length > 0;
  $('feed').hidden = state.feed.length === 0;
  $('feed').replaceChildren(...short('feed', state.feed, 5).map((d) => {
    const el = row(`${new Date(d.at).toLocaleTimeString('tr', { hour: '2-digit', minute: '2-digit' })} ${d.name}`,
      `${d.ml.toLocaleString('tr')} ml`);
    const heart = $('heart').content.firstElementChild.cloneNode(true);
    heart.disabled = d.mine || d.cheered;
    heart.dataset.drink = d.id;
    heart.dataset.on = d.cheered || (d.mine && d.cheers.length > 0); // boş kalp: henüz göndermedim
    heart.querySelector('span').textContent = d.cheers.length || '';
    heart.setAttribute('aria-label', [
      d.cheers.length && `${d.cheers.length} kalp: ${d.cheers.join(', ')}`,
      !heart.disabled && `Kalp gönder: ${d.name}`].filter(Boolean).join('. '));
    heart.style.visibility = d.mine && !d.cheers.length ? 'hidden' : '';
    heart.onclick = () => act(heart, 'send_cheer', { p_drink: d.id });
    el.append(heart);
    return el;
  }));
  if (focused) $('feed').querySelector(`[data-drink="${focused}"]`)?.focus();
  $('no-days').hidden = state.days.length > 0;
  $('days').replaceChildren(...short('days', state.days, 3).map(({ day, gold, members }) => {
    const most = Math.max(...members.map((m) => m.total));
    const li = $('day').content.firstElementChild.cloneNode(true);
    li.querySelector('h3').textContent = dayLabel(day);
    li.querySelector('ul').append(...members.map((m) => {
      const el = row(m.name, `${m.total.toLocaleString('tr')} ml, %${percent(m)}`);
      el.dataset.color = m.color;
      el.prepend(badge(dowOf(day), m.total < m.goal ? 'off' : gold ? 'gold' : 'on'));
      if (members.length > 1 && m.total === most) el.querySelector('[data-left]').append($('crown').content.cloneNode(true));
      return el;
    }));
    return li;
  }));
}

function celebrate(m) {
  const animal = ANIMALS[dowOf(state.today)].name.toLocaleLowerCase('tr');
  const all = state.members.length > 1 && state.members.every((x) => x.total >= x.goal);
  toast(all ? `Herkes tamamladı, ${animal} rozetiniz altın oldu!`
    : m.id === state.me ? `Hedefini tamamladın, ${animal} rozeti senin!`
    : `${m.name} ${animal} rozetini kazandı!`);
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  for (let i = 0; i < 28; i++) {
    const drop = $('drop').content.firstElementChild.cloneNode(true);
    drop.dataset.color = m.color;
    drop.style.left = Math.random() * 100 + '%';
    drop.style.animationDelay = Math.random() * 0.8 + 's';
    drop.onanimationend = () => drop.remove();
    document.body.append(drop);
  }
}

async function act(button, fn, args, done) {
  if (fn === 'add_water') drip();
  const focused = document.activeElement === button;
  button.closest('dialog')?.close(); // tıklanırken kapatılan düğme formu göndermez, pencere açık kalırdı
  button.disabled = true;
  try {
    await save(fn, { p_code: code, ...args });
    if (done) toast(done);
  } catch (e) {
    toast(writeError(e));
  }
  button.disabled = false;
  if (focused && document.activeElement === document.body) button.focus(); // kapatılan düğme odağı düşürür
  await load();
}

for (const b of document.querySelectorAll('[data-ml]')) {
  b.addEventListener('click', () => act(b, 'add_water', { p_ml: Number(b.dataset.ml) }));
}
// ---------- Kendi miktarım ----------

function renderCup() {
  const ml = localStorage.getItem('su_cup');
  $('cup').hidden = !ml;
  $('cup').dataset.ml = ml;
  $('cup').textContent = `+${Number(ml).toLocaleString('tr')} ml`;
  $('other').classList.toggle('col-span-full', !ml);
}
renderCup();
$('other').onclick = () => {
  $('cup-ml').value = localStorage.getItem('su_cup') || '';
  $('cup-day').value = 'today';
  $('cup-dialog').showModal();
};
onSave($('cup-form'), async () => {
  const ml = Number($('cup-ml').value), yesterday = $('cup-day').value === 'yesterday';
  drip();
  await save('add_water', { p_code: code, p_ml: ml, p_yesterday: yesterday });
  localStorage.setItem('su_cup', ml);
  renderCup();
  return yesterday && `Düne ${ml.toLocaleString('tr')} ml eklendi.`;
});

// ---------- Rozetler ve son 7 gün (benim ya da arkadaşımın) ----------

const litres = (ml) => (ml / 1000).toLocaleString('tr', { maximumFractionDigits: 1 });
const sum = (days) => days.reduce((n, d) => n + d.total, 0);

function renderWeek(days) {
  const week = days.slice(-7), before = sum(days.slice(0, -7)); // arkadaş yeni katıldıysa 14 günden az gelir
  $('week').replaceChildren(...week.map((d) => {
    const li = $('week-day').content.firstElementChild.cloneNode(true);
    const date = new Date(d.day + 'T12:00');
    li.querySelector('[data-text]').textContent =
      `${date.toLocaleDateString('tr', { weekday: 'long' })}: ${amount(d)}${d.total >= d.goal ? ', hedef tamam' : ''}`;
    li.querySelector('[data-fill]').style.height = Math.min(percent(d), 100) + '%';
    li.querySelector('[data-litre]').textContent = litres(d.total);
    li.querySelector('[data-label]').textContent = date.toLocaleDateString('tr', { weekday: 'short' });
    return li;
  }));
  $('week-text').textContent = `Toplam ${litres(sum(week))} litre, ${week.filter((d) => d.total >= d.goal).length} gün hedef tamam.`
    + (before ? ` Önceki 7 günde ${litres(before)} litre.` : '');
}

let friendId = null; // null: kendi rozetlerim açık
function openBadges(p, title, id = null) {
  friendId = id;
  $('badges-title').textContent = title;
  $('badges-streak').textContent = `Seri: ${p.streak} gün, en iyi: ${p.best} gün`;
  $('badges-help').hidden = Boolean(id);
  $('remove').hidden = !id || !state?.founder;
  $('badges-dialog').dataset.color = p.color;
  renderWeek(p.week);
  $('badge-list').replaceChildren(...[1, 2, 3, 4, 5, 6, 0].map((dow) => {
    const { n = 0, gold = 0 } = p.badges[dow] ?? {};
    const li = $('badge-item').content.firstElementChild.cloneNode(true);
    li.prepend(badge(dow, gold ? 'gold' : n ? 'on' : 'off'));
    li.querySelector('[data-name]').textContent = ANIMALS[dow].name;
    li.querySelector('[data-count]').textContent = n ? `x${n}${gold ? `, ${gold} altın` : ''}` : 'Henüz yok';
    return li;
  }));
  for (const li of document.querySelectorAll('[data-streak]')) {
    const won = p.best >= Number(li.dataset.streak);
    li.classList.toggle('won', won);
    li.querySelector('[data-state]').textContent = won ? 'Kazanıldı' : `En iyi: ${p.best}`;
  }
  if (!$('badges-dialog').open) $('badges-dialog').showModal();
  $('badges-dialog').scrollTop = 0;
}

$('badges').onclick = $('profile-badges').onclick = async () => {
  try {
    await fetchProfile();
  } catch (e) {
    return toast(e.message);
  }
  if (!profile) return sessionEnded();
  openBadges(profile, 'Rozetlerim ve haftam');
};

async function openFriend(id) {
  const room = code;
  try {
    const friend = await rpc('get_friend', { p_code: room, p_member: id });
    if (room === code) openBadges(friend, friend.name, id);
  } catch (e) {
    toast(e.message);
  }
}

$('remove').onclick = () => {
  $('remove-title').textContent = `${$('badges-title').textContent} odadan çıkarılsın mı?`;
  $('badges-dialog').close();
  $('remove-dialog').showModal();
};
$('remove-confirm').onclick = () => act($('remove-confirm'), 'remove_member', { p_member: friendId }, 'Odadan çıkarıldı.');

// ---------- Profilim ----------

$('edit').onclick = $('home-profile').onclick = async () => {
  try {
    await fetchProfile();
  } catch (e) {
    return toast(e.message);
  }
  if (!profile) return sessionEnded();
  if ($('edit-dialog').open) return; // çift dokunuş yazılanları silmesin
  $('edit-title').textContent = profile.username;
  $('edit-streak').textContent = `Seri: ${profile.streak} gün, en iyi: ${profile.best} gün`;
  $('edit-goal').value = profile.goal;
  $('edit-form').elements.color.value = profile.color;
  $('edit-dialog').showModal();
};
onSave($('edit-form'), async () => {
  await save('update_profile', { p_goal: Number($('edit-goal').value), p_color: $('edit-form').elements.color.value });
  return 'Kaydedildi.';
});

$('change-pass').onclick = () => {
  $('pass-form').reset();
  $('pass-dialog').showModal();
};
onSave($('pass-form'), async () => {
  const { recovery } = await renew('change_password', { p_old: $('old-pass').value, p_password: $('new-pass').value });
  $('pass-dialog').close();
  $('pass-form').reset();
  if (recovery) showRecovery(recovery);
  syncPush().catch(() => {});
  return recovery ? 'Şifren değişti. Diğer cihazlardan çıkış yapıldı.' : NO_CODE;
});

$('change-user').onclick = () => {
  $('new-user').value = profile.username;
  $('user-dialog').showModal();
};
onSave($('user-form'), async () => {
  profile.username = await save('change_username', { p_username: $('new-user').value });
  localStorage.setItem('su_user', profile.username);
  $('edit-title').textContent = profile.username;
  if (!code) showEntry();
  return 'Kullanıcı adın değişti.';
});

function signOut() {
  localStorage.removeItem('su_token');
  localStorage.removeItem('su_last_room');
  history.replaceState(null, '', location.pathname);
  location.reload();
}

$('delete-account').onclick = () => {
  $('account-form').reset();
  $('account-dialog').showModal();
};
onSave($('account-form'), async () => {
  checkStatus('delete_account', await save('delete_account', { p_password: $('account-pass').value }));
  localStorage.removeItem('su_user');
  signOut();
});

$('logout').onclick = async () => {
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    const sub = await reg?.pushManager?.getSubscription();
    await rpc('logout', { p_endpoint: sub?.endpoint ?? null }); // bu cihaza bildirim gelmesin
    signOut();
  } catch (e) {
    toast(e.message);
  }
};

// ---------- Dürtme ----------

let nudgeTo;
function openNudge(id) {
  nudgeTo = state.members.find((m) => m.id === id);
  $('nudge-title').textContent = `${nudgeTo.name} dürtülsün mü?`;
  $('nudge-text').value = '';
  $('nudge-dialog').showModal();
}
for (const b of document.querySelectorAll('[data-message]')) {
  b.onclick = () => { $('nudge-text').value = b.textContent; };
}
onSave($('nudge-form'), async () => {
  await save('send_nudge', { p_code: code, p_to: nudgeTo.id, p_message: $('nudge-text').value });
  return `${nudgeTo.name} dürtüldü.`;
});

$('undo').onclick = () => act($('undo'), 'undo_water', {}, state.undo < state.today && 'Düne eklediğin su geri alındı.');

$('settings').onclick = () => {
  $('room-name').value = state.name || '';
  $('settings-dialog').showModal();
};
onSave($('name-form'), async () => {
  await save('rename_room', { p_code: code, p_name: $('room-name').value });
  return 'Odanın adı kaydedildi.';
});
$('delete').onclick = () => {
  $('settings-dialog').close();
  $('delete-dialog').showModal();
};
$('quit').onclick = () => {
  $('settings-dialog').close();
  $('quit-dialog').showModal();
};
async function exit(fn, text) {
  try {
    await save(fn, { p_code: code });
    leave(text);
  } catch (e) {
    toast(e.message);
    load();
  }
}
$('delete-confirm').onclick = () => exit('delete_room', 'Oda silindi.');
$('quit-confirm').onclick = () => exit('leave_room', 'Odadan ayrıldın.');

$('invite').onclick = async () => {
  const link = location.href;
  try {
    if (navigator.share && matchMedia('(pointer: coarse)').matches) {
      await navigator.share({ title: 'SipSync', text: 'SipSync odama katıl:', url: link });
    } else {
      await navigator.clipboard.writeText(link);
      toast('Davet linki kopyalandı.');
    }
  } catch (e) {
    if (e.name !== 'AbortError') toast('Link kopyalanamadı. Adres çubuğundan kopyalayabilirsin.');
  }
};

// ---------- Oda kur / katıl ----------

$('link-form').onsubmit = (e) => {
  e.preventDefault();
  const hash = $('link').value.match(/#\/room\/[\w-]+/)?.[0];
  if (!hash) return toast('Bu bir SipSync linki değil.');
  $('link').value = '';
  if (hash === location.hash) return toast('Zaten bu odanın katılma sayfasındasın.');
  location.hash = hash;
};

function showEntry() {
  $('entry-title').textContent = code ? (state?.name ? `Odaya katıl: ${state.name}` : 'Odaya katıl') : `Merhaba ${profile.username}`;
  const names = state?.members.map((m) => m.name).join(', ');
  $('entry-text').textContent = code ? (names ? `Odadakiler: ${names}` : 'Bu odada şu an kimse yok.')
    : profile.rooms.length ? 'Odalarından birine gir ya da yeni bir oda kur.'
    : 'Bir oda kur ve linkini arkadaşına gönder. Kim ne kadar içti anında görün.';
  $('entry-submit').textContent = code ? 'Katıl' : 'Yeni oda kur';
  $('rooms').hidden = Boolean(code);
  $('rooms').replaceChildren(...profile.rooms.map((r) => {
    const a = document.createElement('a');
    a.className = 'btn btn-soft w-full py-2';
    a.href = '#/room/' + r.code;
    const name = document.createElement('span');
    name.className = 'line-clamp-2 wrap-anywhere';
    name.textContent = r.name || r.names.join(', ') || 'Yalnız olduğun oda';
    a.append(name);
    return a;
  }));
  show('entry');
}

$('entry-submit').onclick = async () => {
  if (code) return act($('entry-submit'), 'join_room', {});
  $('entry-submit').disabled = true;
  try {
    location.hash = '#/room/' + (await rpc('create_room'));
  } catch (err) {
    toast(writeError(err));
    if (err.lost) route(); // oda yine de kurulmuşsa listede görünsün
  }
  $('entry-submit').disabled = false;
};

// ---------- Hatırlatma ----------

let audio;
addEventListener('pointerdown', () => { // tarayıcılar sesi ancak ilk dokunuştan sonra açar
  audio ??= new AudioContext();
  audio.resume();
});

function beep() {
  if (audio?.state !== 'running') return;
  [660, 880].forEach((hz, i) => {
    const t = audio.currentTime + i * 0.18;
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.frequency.value = hz;
    gain.gain.setValueAtTime(0.25, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
    osc.connect(gain).connect(audio.destination);
    osc.start(t);
    osc.stop(t + 0.35);
  });
}

// Su damlası: hızla incelen kısa bir ses
async function drip() {
  if (!$('sound').checked || !audio) return;
  await audio.resume();
  const t = audio.currentTime;
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  osc.frequency.setValueAtTime(450, t);
  osc.frequency.exponentialRampToValueAtTime(1500, t + 0.09);
  gain.gain.setValueAtTime(0.3, t);
  gain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
  osc.connect(gain).connect(audio.destination);
  osc.start(t);
  osc.stop(t + 0.16);
}
$('sound').checked = localStorage.getItem('su_sound') !== '0';
$('sound').onchange = () => localStorage.setItem('su_sound', $('sound').checked ? '1' : '0');

function isQuiet() {
  if (!$('quiet').checked) return false;
  const now = new Date().toTimeString().slice(0, 5);
  const from = $('quiet-from').value, to = $('quiet-to').value;
  return from <= to ? now >= from && now < to : now >= from || now < to; // 23:00-08:00 gece yarısını aşar
}

$('quiet').checked = localStorage.getItem('su_quiet') === '1';
function fillQuiet() { // saat silinirse son kaydedilene döner
  $('quiet-from').value ||= localStorage.getItem('su_quiet_from') || '23:00';
  $('quiet-to').value ||= localStorage.getItem('su_quiet_to') || '08:00';
}
fillQuiet();
$('quiet-times').hidden = !$('quiet').checked;
for (const id of ['quiet', 'quiet-from', 'quiet-to']) {
  $(id).onchange = () => {
    fillQuiet();
    $('quiet-times').hidden = !$('quiet').checked;
    localStorage.setItem('su_quiet', $('quiet').checked ? '1' : '0');
    localStorage.setItem('su_quiet_from', $('quiet-from').value);
    localStorage.setItem('su_quiet_to', $('quiet-to').value);
    syncPush().catch(() => toast('Sessiz saatler kaydedilemedi. Tekrar dene.'));
  };
}

async function remind(title, text) {
  // Okunmamış dürtme kaybolmasın
  if ($('alert').open) text += `\n\n${$('alert-title').textContent}: ${$('alert-text').textContent}`;
  $('alert-title').textContent = title;
  $('alert-text').textContent = text;
  if (!$('alert').open) $('alert').showModal();
  if (isQuiet()) return; // gece gelen dürtme sessizce ekranda bekler
  beep();
  if (!pushOn && !pushOff() && !document.hasFocus() && window.Notification?.permission === 'granted') {
    // Android'de new Notification() çalışmaz, service worker şart
    const reg = await navigator.serviceWorker.ready;
    reg.showNotification(title, { body: text, icon: 'icons/icon-192.png', tag: 'su', renotify: true });
  }
}

// Bu cihazı sunucuya kaydeder: dürtme ve hatırlatma uygulama kapalıyken de gelir
let pushOn = false;
const pushOff = () => localStorage.getItem('su_push_off') === '1'; // bu cihazda elle kapatıldı
async function syncPush() {
  if (!state?.me || !window.PushManager || Notification.permission !== 'granted') return;
  const room = code;
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    const { data: key } = await db.rpc('push_key');
    const raw = atob(key.replaceAll('-', '+').replaceAll('_', '/'));
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true, applicationServerKey: Uint8Array.from(raw, (c) => c.charCodeAt(0)),
    });
  }
  const { endpoint, keys } = sub.toJSON();
  await rpc('save_push', {
    p_code: room, p_endpoint: endpoint, p_p256dh: keys.p256dh, p_auth: keys.auth,
    // Kapalıyken cihaz kayıtlı kalır ama bütün gün sessizdir
    p_every: pushOff() ? null : Number($('interval').value) || null,
    p_quiet_from: pushOff() ? '00:00' : $('quiet').checked ? $('quiet-from').value : null,
    p_quiet_to: pushOff() ? '24:00' : $('quiet').checked ? $('quiet-to').value : null,
  });
  pushOn = !pushOff();
  reminderNote();
}

$('push').onclick = async () => {
  const closing = pushOn;
  $('push').disabled = true;
  localStorage.setItem('su_push_off', closing ? '1' : '0');
  try {
    if (!closing) await Notification.requestPermission();
    await syncPush();
    if (closing || pushOn) toast(closing ? 'Bildirimler kapatıldı.' : 'Bildirimler açıldı.');
  } catch {
    localStorage.setItem('su_push_off', closing ? '0' : '1');
    toast(`Bildirimler ${closing ? 'kapatılamadı' : 'açılamadı'}. Tekrar dene.`);
  }
  $('push').disabled = false;
  reminderNote();
};

function reminderNote() {
  $('push').hidden = !window.PushManager || Notification.permission === 'denied';
  $('push').textContent = pushOn ? 'Bildirimleri kapat' : 'Bildirimleri aç';
  $('push').classList.toggle('btn-main', !pushOn);
  $('push').classList.toggle('btn-soft', pushOn);
  $('reminder-note').textContent = pushOn ? 'Dürtme ve hatırlatma telefon kilitliyken de gelir.'
    : !window.PushManager ? 'Bildirim için siteyi ana ekrana ekle, oradan açıp giriş yap.'
    : Notification.permission === 'denied' ? 'Bildirim izni kapalı. Tarayıcı ayarlarından açabilirsin. Şimdilik yalnızca sayfa açıkken uyarırım.'
    : pushOff() ? 'Bildirimler bu cihazda kapalı. Yalnızca uygulama açıkken uyarırım.'
    : 'Telefon kilitliyken de haber vermem için bildirimleri aç.';
}

$('interval').value = localStorage.getItem('su_interval') || '0';
$('interval').onchange = async () => {
  localStorage.setItem('su_interval', $('interval').value);
  restartReminder();
  syncPush().catch(() => toast('Hatırlatma kaydedilemedi. Tekrar dene.'));
};
reminderNote();

function restartReminder() {
  localStorage.setItem('su_next', Date.now() + Number(localStorage.getItem('su_interval')) * 60000);
}

async function checkReminder() {
  if (!Number(localStorage.getItem('su_interval')) || !state?.me || isQuiet() || Date.now() < Number(localStorage.getItem('su_next'))) return;
  restartReminder();
  await load(); // sayfa arkadayken gün ya da toplam değişmiş olabilir
  const me = state?.members.find((m) => m.id === state.me);
  if (!me || me.total >= me.goal || $('alert').open) return;
  remind('Su içme zamanı', 'Bir bardak su iç, sonra kaldığın yerden devam et.');
}
setInterval(checkReminder, 10000);

// Yedek yenileme: kaçan canlı mesajlar ve gece yarısı sıfırlaması için
const refresh = () => (profile === undefined ? boot() : load());
setInterval(() => { if (!document.hidden) refresh(); }, 30000);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  refresh();
  checkReminder();
});

addEventListener('online', refresh);

if (navigator.serviceWorker) {
  navigator.serviceWorker.register('sw.js');
  navigator.serviceWorker.onmessage = (e) => { location.hash = '#/room/' + e.data; }; // tıklanan dürtmenin odası
}
addEventListener('hashchange', () => { if (profile !== undefined) route(); });
// Ana ekrandan açılınca doğrudan son odaya gir
const installed = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
if (installed && lastRoom && !location.hash) history.replaceState(null, '', '#/room/' + lastRoom);
boot();
