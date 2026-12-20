'use strict';
// Adres çubuğunda .html görünmesin (iki sunucu da /app'i açar). file:// adres değiştirmeye izin vermez.
if (/^http.*\/app\.html$/.test(location.origin + location.pathname)) history.replaceState(history.state, '', 'app' + location.hash);
const $ = (id) => document.getElementById(id);
const { url, key } = window.SU_CONFIG;
const { native } = window; // iPhone uygulaması, web'de yok (native.js)
const db = url && key ? supabase.createClient(url, key, { auth: { persistSession: false } }) : null;

const ERRORS = {
  not_member: 'Bu odada kayıtlı değilsin.',
  no_room: 'Böyle bir oda yok, silinmiş olabilir.',
  not_founder: 'Bunu yalnızca odayı kuran kişi yapabilir.',
  bad_target: 'Bu kişi artık odada değil ya da kaydı geri aldı.',
  room_full: 'Oda dolu. En fazla 20 kişi katılabilir.',
  daily_limit: 'Günlük üst sınıra ulaştın.',
  no_session: 'Oturumun kapandı. Tekrar giriş yap.',
  already: 'Zaten giriş yapılmış. Sayfayı yenile.',
  taken: 'Bu kullanıcı adı alınmış. Başka bir tane dene.',
  bad_username: 'Kullanıcı adı 3-20 karakter olmalı. Harf, rakam, nokta ve alt çizgi kullanabilirsin.',
  bad_password: 'Şifre en az 8 karakter olmalı, çok uzunsa kısalt.',
  rude: 'Bu yazıyı kullanamazsın. Daha kibar bir şey dene.',
  too_many_reports: 'Bugün çok şikâyet gönderdin. Bize e‑posta yaz.',
  bad_tz: 'Saat dilimin tanınmadı. Telefonunun tarih ve saat ayarlarını kontrol et.',
  too_fast: 'Az önce dürttün. Bir dakika sonra tekrar dene.',
  too_many_nudges: 'Bu kişi az önce çok dürtüldü. Birkaç dakika sonra tekrar dene.',
  break_wait: 'Bu arkadaşını az önce çağırdın. Biraz sonra yeniden çağırabilirsin.',
  break_many: 'Şimdilik yeterince davet gönderdin. Biraz sonra tekrar dene.',
  break_busy: 'Arkadaşına az önce birkaç mola daveti geldi. Biraz sonra tekrar dene.',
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
  localStorage.removeItem('su_recovery'); // önceki oturumun kodu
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
// İsimsiz sayaç (yönetici paneli): oturum anahtarı bilerek gönderilmez. Sayılamazsa kullanıcı bir şey fark etmez.
window.stat = (name) => { db?.rpc('stat', { p_name: name }).then(() => {}, () => {}); };
// Bu cihazda bir kez: açılış günde bir, davet oda başına bir
function statOnce(key, mark, name) {
  if (localStorage.getItem(key) === mark) return;
  localStorage.setItem(key, mark);
  stat(name);
}
statOnce('su_stat_gun', new Date().toDateString(), native ? 'ac_ios' : /android/i.test(navigator.userAgent) ? 'ac_android' : 'ac_web');

const writeError = (e) => (e.lost ? 'Bağlantı koptu. Kaydedildi mi diye bak, gerekirse tekrar dene.' : e.message);

// Kaydeder ve odadakilere haber verir
async function save(fn, args) {
  const ch = channel; // beklerken oda değişebilir
  const data = await rpc(fn, args);
  ch?.send({ type: 'broadcast', event: 'changed', payload: {} });
  return data;
}

// Pencere ancak kaydedilince kapanır: hata olursa yazılanlar kaybolmaz, çift dokunuş iki kez göndermez
function onSave(form, work) {
  form.onsubmit = async (e) => {
    const button = e.submitter, dialog = form.closest('dialog'), { opened } = dialog.dataset;
    e.preventDefault();
    button.disabled = true;
    let message;
    try {
      message = await work();
      if (dialog.dataset.opened === opened) dialog.close(); // bu sırada yeniden açıldıysa yazılan silinmesin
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
  $('toast').classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').classList.remove('on'); }, Math.max(3500, text.length * 90));
}

function show(id, message, retry = false) {
  for (const view of ['message', 'intro', 'auth', 'invite', 'entry', 'room', 'odalar', 'history', 'profile']) $(view).hidden = view !== id;
  $('tabs').hidden = ['message', 'intro', 'auth'].includes(id) || !profile?.username;
  if (message) $('message-text').textContent = message;
  $('retry').hidden = !retry;
}
$('retry').onclick = () => {
  show('message', 'Yükleniyor…');
  profile === undefined ? boot() : route();
};

// iPhone Safari viewport'taki user-scalable=no'yu yok sayar: iki parmakla büyütme burada durdurulur
document.addEventListener('gesturestart', (e) => e.preventDefault());

// ---------- Sekmeler, pencereler ve geri tuşu ----------

// Adres hep odanın adresidir. Açık sekme ve pencere history.state'te durur: { tab, sheet }.
// Bugün'ün üstünde en çok bir sekme ve bir pencere kaydı olur: geri tuşu önce pencereyi kapatır, sonra Bugün'e döner.
const currentTab = () => history.state?.tab ?? 'bugun';
let popping = false; // history.back() istendi, popstate henüz gelmedi

function showTab() {
  const tab = currentTab(), inRoom = Boolean(state?.me);
  for (const b of document.querySelectorAll('[data-tab]')) {
    if (b.dataset.tab === tab) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  }
  for (const id of ['today-box', 'feed-open', 'days-box']) $(id).hidden = !inRoom;
  const opening = tab === 'odalar' && $('odalar').hidden;
  show(tab === 'gecmis' ? 'history' : tab === 'profil' ? 'profile' : tab === 'odalar' ? 'odalar' : inRoom ? 'room' : code ? 'invite' : 'entry');
  if (opening && profile?.rooms) loadRooms(); // hayvanlar odaların bugünkü haliyle çizilsin
  if (inRoom) renderMola();
  scene();
}

for (const b of document.querySelectorAll('[data-tab]')) b.onclick = () => {
  const { tab } = b.dataset;
  if (popping) return;
  scrollTo(0, 0);
  if (tab === currentTab()) return;
  if (tab === 'bugun') {
    popping = true;
    return history.back();
  }
  if (currentTab() === 'bugun') history.pushState({ tab }, '');
  else history.replaceState({ tab }, '');
  showTab();
  refreshProfile();
};

// Geçmişteki pencere kaydını ekrana uydurur. Bir pencereden ötekine geçerken kayıt aynı kalır.
function syncHistory() {
  if (popping) return; // popstate gelince yeniden bakılır
  const open = document.querySelector('dialog[open]'), kept = history.state?.sheet;
  if (open && !kept) history.pushState({ ...history.state, sheet: true }, '');
  else if (!open && kept) {
    popping = true;
    history.back();
  }
}
addEventListener('popstate', () => {
  const top = [...document.querySelectorAll('dialog[open]')].at(-1);
  if (!popping && !history.state?.sheet && top && top.id !== 'recovery-dialog') top.close(); // geri tuşu
  popping = false;
  syncHistory();
  if (!$('tabs').hidden) showTab();
  else if (visiting() && state) showInvite(); // hesap formu ile davet arasında geri ve ileri
});

// Geri gitme sürerken adres değişirse ikisi karışır, önce onun bitmesini bekler
async function go(hash, replace) {
  while (popping) await new Promise((done) => addEventListener('popstate', done, { once: true }));
  if (replace) location.replace(hash);
  else location.hash = hash;
}

// Dokunulan bildirim ya da davet linki. Oda zaten açıksa Bugün'e döner.
async function openRoom(hash) {
  if (hash !== location.hash) return go(hash);
  closeDialogs();
  while (popping) await new Promise((done) => addEventListener('popstate', done, { once: true }));
  document.querySelector('[data-tab="bugun"]').click();
}

function openSheet(id) {
  if (!$(id).open) {
    $(id).showModal();
    $(id).dataset.opened = Number($(id).dataset.opened ?? 0) + 1;
  }
  $(id).scrollTop = 0;
  syncHistory();
}
for (const b of document.querySelectorAll('[data-open]')) b.onclick = () => openSheet(b.dataset.open);
for (const b of document.querySelectorAll('[data-close]')) b.onclick = () => b.closest('dialog').close();

for (const d of document.querySelectorAll('dialog')) {
  d.addEventListener('close', syncHistory);
  if (d.id === 'recovery-dialog') continue; // kod bir daha gösterilmez, yalnızca düğmesiyle kapanır

  // Dışına dokununca kapanır. İçeride başlayıp dışarıda biten metin seçimi sayılmaz.
  const outside = (e) => {
    const box = d.getBoundingClientRect();
    return e.target === d && (e.clientY < box.top || e.clientX < box.left || e.clientX > box.right);
  };
  let pressed = false;
  d.onpointerdown = (e) => { pressed = outside(e); };
  d.onclick = (e) => { if (pressed && outside(e)) d.close(); };

  // Aşağı çekince kapanır
  let start = null, pulled = 0;
  d.addEventListener('touchstart', (e) => {
    start = e.touches.length === 1 && d.scrollTop <= 0 ? e.touches[0] : null;
    pulled = 0;
  }, { passive: true });
  d.addEventListener('touchmove', (e) => {
    if (!start) return;
    const y = e.touches[0].clientY - start.clientY, x = e.touches[0].clientX - start.clientX;
    if (!pulled && (y < 0 || Math.abs(x) > y)) start = null; // içeriği kaydırıyor
    if (!start || (!pulled && y < 8)) return;
    if (e.cancelable) e.preventDefault();
    pulled = Math.max(1, y);
    d.style.transition = 'none';
    d.style.translate = `0 ${pulled}px`;
  }, { passive: false });
  for (const end of ['touchend', 'touchcancel']) d.addEventListener(end, () => {
    d.style.transition = d.style.translate = '';
    if (end === 'touchend' && pulled > 100) d.close();
    start = null;
    pulled = 0;
  });
}

function closeDialogs() {
  for (const d of document.querySelectorAll('dialog[open]:not(#recovery-dialog)')) d.close(); // kod bir daha gösterilmez
}

// iPhone'da klavye sayfayı küçültmez, üstünü örter. Çoğu zaman sayfayı kendisi de yukarı kaydırır (offsetTop):
// pencere yalnızca klavyenin kalan kısmı kadar kalkar, yoksa ekranın tepesine fırlar. Mesajlar da (--pan) görünen yere iner.
function fitKeyboard() {
  const { clientHeight, style } = document.documentElement, { height, scale, offsetTop } = visualViewport;
  const keyboard = Math.max(0, clientHeight - height * scale);
  style.setProperty('--keyboard', Math.max(0, Math.round(keyboard - offsetTop)) + 'px');
  style.setProperty('--pan', Math.round(scale > 1 ? 0 : offsetTop) + 'px');
  style.setProperty('--visible', Math.round(clientHeight - keyboard) + 'px');
}
// iPhone kaydırmayı her zaman haber vermez: klavye açılıp kapanırken yer bir buçuk saniye boyunca her karede ölçülür
let followUntil = 0, following = false;
function followKeyboard() {
  fitKeyboard();
  followUntil = performance.now() + 1500;
  if (following) return;
  following = true;
  (function step() {
    fitKeyboard();
    following = performance.now() < followUntil;
    if (following) requestAnimationFrame(step);
  })();
}
if (window.visualViewport) {
  visualViewport.onresize = visualViewport.onscroll = followKeyboard;
  for (const type of ['focusin', 'focusout']) document.addEventListener(type, followKeyboard);
}

// ---------- Hesap ----------

async function boot() {
  if (!db) return show('message', 'Kurulum eksik: config.js içine Supabase bilgilerini yaz.');
  profile = undefined;
  try {
    let found = await rpc('get_profile');
    if (!found?.username) {
      const done = await adopt();
      if (done && done !== 'register') dropGlass();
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
    show('message', e.message, true);
    return welcome();
  }
  if (profile?.username) {
    localStorage.setItem('su_user', profile.username);
    localStorage.removeItem('su_out');
  }
  await route();
}

const NO_CODE = 'Bağlantı koptuğu için kurtarma kodun gösterilemedi. Yeni kod almak için Profil sekmesinden şifreni değiştir.';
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
  // Kayıt yapıldı ama kod yolda kayboldu: şifre hâlâ elimizde, aynı şifreyle yeni kod istenir
  const adopted = () => (['register', 'reset_password'].includes(fn)
    ? renew('change_password', { p_old: args.p_password, p_password: args.p_password }).catch(() => ({})) : {});
  try {
    if (fn !== 'login' && await adopt()) return await adopted();
    const fresh = localStorage.getItem('su_fresh')?.split(' ')[0] || crypto.randomUUID();
    localStorage.setItem('su_fresh', `${fresh} ${fn}`);
    const data = await rpc(fn, { ...args, p_new: fresh });
    const { status, recovery } = fn === 'register' ? { status: 'ok', recovery: data } : fn === 'login' ? { status: data } : data;
    checkStatus(fn, status);
    setToken(fresh);
    if (recovery) localStorage.setItem('su_recovery', `${fresh} ${recovery}`); // "Kaydettim"e basılana kadar durur
    return { recovery };
  } catch (e) {
    if (!e.lost) localStorage.removeItem('su_fresh');
    else if (await adopt().catch(() => null)) return adopted();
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
  native?.widget(null);
  closeDialogs();
  showAuth();
  toast(ERRORS.no_session);
}

// Davetsiz ve hesapsız gelen önce ilk bardağını ekler (ilk.js).
// iPhone'da ana ekran uygulaması Safari'nin kayıtlarını görmez: oraya ekleyen kişinin hesabı vardır, girişe gider
const isNew = () => !profile && !code && (native || !installed) && !localStorage.getItem('su_user');

const AUTH = {
  register: { title: 'Hesap oluştur', submit: 'Hesap oluştur', text: 'GluBlu’da arkadaşlarınla su takibi yap. E‑posta istemiyoruz.', other: 'Zaten hesabım var', to: 'login' },
  login: { title: 'Giriş yap', submit: 'Giriş yap', text: 'Odaların ve rozetlerin seni bekliyor.', other: 'Yeni hesap oluştur', to: 'register' },
  reset: { title: 'Şifreni yenile', submit: 'Yeni şifreyi kaydet', text: 'Sana verdiğimiz son kurtarma kodunu ve yeni şifreni yaz.', other: 'Girişe dön', to: 'login' },
};
let authMode;
function showAuth(mode = localStorage.getItem('su_user') ? 'login' : 'register') {
  authMode = mode;
  localStorage.setItem('su_out', '1'); // oturum yok: kök adres tanıtımda kalsın (yonlendir.js)
  const m = AUTH[mode];
  $('auth-title').textContent = m.title;
  $('auth-text').textContent = mode === 'register' && profile
    ? `Merhaba ${profile.oldName}! Su kayıtların ve rozetlerin bu hesaba bağlanacak.`
    : mode === 'register' && history.state?.auth ? 'Hesabın açılınca doğrudan odaya girersin. Ücretsiz, e‑posta istemiyoruz.'
    : mode === 'register' && firstGlass().day && !code ? 'Bardağın hazır. E‑posta istemiyoruz.'
    : mode === 'login' && history.state?.auth ? 'Giriş yapınca doğrudan odaya girersin.' : m.text;
  $('auth-submit').textContent = m.submit;
  $('auth-other').textContent = mode === 'register' && !history.state?.auth ? 'Hesabın var mı? Giriş yap' : m.other;
  $('auth-pass-label').textContent = mode === 'reset' ? 'Yeni şifre' : 'Şifre';
  $('auth-forgot').hidden = mode !== 'login';
  $('auth-code-box').hidden = mode !== 'reset';
  $('auth-code').required = mode === 'reset';
  $('auth-hint').hidden = mode === 'login';
  $('auth-user-hint').hidden = $('auth-rules').hidden = mode !== 'register';
  $('auth-pass').minLength = mode === 'login' ? 0 : 8;
  $('auth-pass').autocomplete = mode === 'login' ? 'current-password' : 'new-password';
  if (!$('auth-user').value) $('auth-user').value = localStorage.getItem('su_user') || '';
  if (!history.state?.auth) history.replaceState(null, ''); // giriş yapınca Bugün açılsın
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
    askWater = mode === 'register' && Boolean(code); // davetsiz gelene kilo, odadaki ilk suyundan sonra sorulur (offerSetup)
    if (mode === 'register' && !code) localStorage.setItem('su_kilo_sor', '1');
    if (mode !== 'register') dropGlass();
    if (!recovery && mode !== 'login') toast(NO_CODE);
    else if (!code) welcome(); // önce kod: sonraki istek başarısız olsa da görünsün. Davette odaya girince (route)
    if (history.state?.auth) { // Katıl'dan geldi. Form geçmişte kalmasın, geri tuşu odadan ona dönmesin
      joining = code;
      popping = true;
      history.back();
      while (popping) await new Promise((done) => addEventListener('popstate', done, { once: true }));
    }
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
  openSheet('recovery-dialog');
}
$('recovery-form').onsubmit = () => localStorage.removeItem('su_recovery');

// Giriş bitince: kaydedilmemiş kurtarma kodu (sayfa yenilense de, odaya girilemese de), sonra kilo sorusu
function welcome() {
  const [owner, recovery] = localStorage.getItem('su_recovery')?.split(' ') ?? [];
  if (owner === token && !$('recovery-dialog').open) showRecovery(recovery);
  else {
    offerWater();
    offerInvite();
  }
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

async function route() {
  const old = channel;
  channel = state = null; // önce boşalt: eski kanalın kapanış mesajı bağlantı koptu sanılmasın
  if (old) db.removeChannel(old);
  live = true;
  stale = false;
  showConnection();
  $('friends').replaceChildren();
  closeDialogs();
  syncHistory(); // kurtarma kodu penceresi açık kalmış olabilir
  code = location.hash.match(/^#\/room\/([\w-]+)/)?.[1] ?? null;
  if (code) history.replaceState(history.state, '', '#/room/' + code); // eski kişisel linkteki kimliği adresten siler
  applyTheme(); // oda değişti: kendi teması varsa o
  loadSeq++;
  const auto = profile && joining === code ? code : null;
  joining = auto;
  joinError = '';
  if (visiting()) {
    show('message', 'Yükleniyor…');
    return load();
  }
  if (!profile?.username) return isNew() ? showFirst() : showAuth($('auth').hidden ? undefined : authMode);
  renderProfile();
  if (!code) {
    if (firstGlass().day) return startRoom();
    showEntry();
    welcome();
    fetchProfile().then(() => {
      if (code) return;
      if (!profile) return sessionEnded();
      renderProfile();
      showEntry();
    }, () => {});
    return;
  }

  if (!auto) show('message', 'Yükleniyor…');
  // Kanal yalnızca "bir şey değişti" der. Veri hep get_room'dan gelir, sahte mesajla değiştirilemez.
  const ch = channel = db.channel('room:' + code)
    .on('broadcast', { event: 'changed' }, onChanged)
    .subscribe((status) => {
      if (ch !== channel) return; // eski odanın kapanış mesajı
      live = status === 'SUBSCRIBED';
      showConnection();
      if (live) load();
    });
  await (auto ? join('Hesabın hazır ama odaya giremedin.') : load());
  welcome();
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
  if (!code || (!profile?.username && !visiting())) return;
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
    if (profile && (!before || before.me)) {
      await fetchProfile().catch(() => {}); // başka cihazda şifre değiştiyse oturum kapanmıştır
      if (seq !== loadSeq) return;
      if (!profile) return sessionEnded();
      if (before?.me) return leave('Artık bu odada değilsin.'); // kurucu çıkardı ya da başka cihazdan ayrıldı
    }
    return before ? renderInvite() : showInvite();
  }
  localStorage.setItem('su_last_room', code);
  render();
  roomState[code] = state;
  toWidget();
  renderDays();
  renderMemory();
  showTab();
  if (!before?.me) syncPush().catch(() => {}); // izin zaten varsa bu odaya bağla
  if (before?.today === data.today) {
    for (const m of data.members) {
      const old = before.members.find((x) => x.id === m.id);
      if (old && old.total < old.goal && m.total >= m.goal) celebrate(m, before);
      if (old && m.id === data.me && m.total > old.total) { // yeni içti, ertele
        restartReminder();
        setTimeout(offerSetup, 1500); // önce su dolsun
      }
    }
  }
  const mine = (s) => s.members.find((m) => m.id === s.me)?.total;
  if (before?.me && !$('history').hidden && (before.today !== data.today || mine(before) !== mine(data))) refreshProfile();
  const seen = Number(localStorage.getItem('su_nudge_' + code) || 0);
  for (const n of data.nudges ?? [data.nudge]) {
    if (!n || n.id <= seen) continue;
    localStorage.setItem('su_nudge_' + code, n.id);
    remind(`${n.from} seni dürttü`, n.message || 'Bir bardak su içmeye ne dersin?');
  }
  news();
}

// iPhone widget'ı bu odayı gösterir, artısı en son içilen bardağı ekler
function toWidget() {
  if (!native) return;
  const last = state.mine?.[0];
  if (last && !last.kind) localStorage.setItem('su_last_ml', last.ml);
  const { url, key } = window.SU_CONFIG;
  native.widget({ url, key, token, code, cup: Number(localStorage.getItem('su_last_ml')) || 200, tema: roomThemes()[code] ?? '' }, {
    me: state.me, today: state.today, members: state.members.map(({ id, name, goal, total, color }) => ({ id, name, goal, total, color })),
  });
}

// Uygulama kapalıyken olanlar da görülsün diye son görülen hali cihazda durur (state.me: oda ve hesap başına ayrı)
function news() {
  const texts = [], list = (names) => new Intl.ListFormat('tr').format(names);
  const read = (key) => JSON.parse(localStorage.getItem(key));

  const others = state.members.filter((m) => m.id !== state.me), known = read('su_members_' + state.me);
  const arrived = known ? others.filter((m) => !known.includes(m.id)) : []; // ilk açılışta herkes yeni sayılmasın
  localStorage.setItem('su_members_' + state.me, JSON.stringify([...others, ...(state.blocked ?? [])].map((m) => m.id))); // engeli kalkan yeni gelmiş sayılmasın
  if (arrived.length) texts.push(`${arrived.length > 3 ? arrived.length + ' kişi' : list(arrived.map((m) => m.name))} geldi! İlk bardak birlikte?`);
  for (const m of arrived) {
    const li = $('friends').querySelector(`[data-id="${m.id}"]`);
    li.classList.add('arrive');
    li.onanimationend = () => li.classList.remove('arrive');
  }

  const saved = read('su_hearts_' + state.me), seen = saved?.day === state.today ? saved.seen : [];
  const hearts = state.feed.filter((d) => d.mine).flatMap((d) => d.cheers.map((name, i) => ({ id: `${d.id} ${i}`, name })))
    .filter((h) => !seen.includes(h.id));
  if (hearts.length) {
    localStorage.setItem('su_hearts_' + state.me, JSON.stringify({ day: state.today, seen: [...seen, ...hearts.map((h) => h.id)] }));
    const from = [...new Set(hearts.map((h) => h.name))];
    texts.push(`${from.length > 3 ? from.length + ' kişi' : list(from)} sana ${hearts.length > 1 ? hearts.length + ' ' : ''}kalp gönderdi.`);
  }
  if (!texts.length) return;
  if ($('alert').open) $('alert-text').textContent += '\n\n' + texts.join('\n'); // mesaj pencereyle birlikte kaybolmasın
  else toast(texts.join('\n'));
}

function leave(text) {
  loadSeq++; // yoldaki cevap bu mesajın üstüne yazmasın
  if (localStorage.getItem('su_last_room') === code) {
    localStorage.removeItem('su_last_room');
    native?.widget(null);
  }
  saveRoomTheme(code, ''); // oda artık yok: teması da kalmasın
  closeDialogs(); // mesaj kapanan pencereyle birlikte kaybolmasın
  toast(text);
  go('#/', true); // geri tuşu kapanan odaya dönmesin
}

// '2026-12-15' -> '15 Aralık Salı'
const dayLabel = (day) => new Date(day + 'T12:00').toLocaleDateString('tr', { day: 'numeric', month: 'long', weekday: 'long' });

const dowOf = (day) => new Date(day + 'T12:00').getDay();

// Kutudaki hayvanı güncelle, gün değiştiyse yenisini koy
function showAnimal(box, dow, p, member) {
  if (box.dataset.dow !== String(dow)) {
    box.dataset.dow = dow;
    box.replaceChildren(animalSvg(dow));
    box.getBoundingClientRect(); // ilk dolum da animasyonlu olsun
  }
  fillAnimal(box.firstElementChild, p, member);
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

const napping = (m) => m.nap ?? m.asleep; // 24 saattir su eklemedi; 019 yoksa üç gün
const percent = (m) => Math.floor((m.total / m.goal) * 100); // aşağı yuvarla: hedef dolmadan %100 görünmesin
const amount = (m) => `${m.total.toLocaleString('tr')} / ${m.goal.toLocaleString('tr')} ml`;
const ml = (n) => `${n.toLocaleString('tr')} ml`;
const streakText = (p) => (p.streak ? `${p.streak} günlük seri${p.best > p.streak ? `, en uzunu ${p.best} gün` : ''}`
  : p.best ? `En uzun seri ${p.best} gün` : '');

function render() {
  const me = state.members.find((m) => m.id === state.me), dow = dowOf(state.today), done = percent(me);
  $('today').textContent = new Date(state.today + 'T12:00').toLocaleDateString('tr', { weekday: 'long' });
  const day = roomDay(state);
  $('room-day').hidden = !day;
  if (day) {
    $('room-day-title').textContent = day.title;
    $('room-day-text').textContent = day.text;
    showAnimal($('room-day').firstElementChild, dow, day.filled);
  }
  const shared = state.streak && !(day && state.gold) ? state.streak : 0; // altın olunca ortak seri aşağıda yazar
  $('room-streak').textContent = shared && me.streak ? `Ortak seri ${shared} · Seninki ${me.streak} gün`
    : shared ? `Ortak seri ${shared} gün` : me.streak ? `${me.streak} günlük seri` : '';
  $('my-head').textContent = done >= 100 ? 'Harikasın!' : done >= 35 ? 'Güzel gidiyor' : me.total ? 'Güzel başlangıç' : 'Hadi başlayalım';
  const left = done >= 100 ? `${ANIMALS[dow].name} rozeti senin!` : `Hedefe ${ml(me.goal - me.total)} kaldı`;
  if ($('my-left').textContent !== left) $('my-left').textContent = left; // ekran okuyucu yalnızca değişince okusun
  $('mine').dataset.color = me.color;
  $('my-ml').textContent = me.total.toLocaleString('tr');
  $('my-total').textContent = `${amount(me)}, %${done}`;
  showAnimal($('my-animal'), dow, done, me);

  const last = state.undo === state.today && state.feed.find((d) => d.mine); // akış yeniden eskiye sıralı
  $('undo').disabled = undoing || !state.undo;
  $('undo').textContent = !state.undo ? '' : state.undo < state.today ? 'Düne eklediğini geri al'
    : last ? `Son ${ml(last.ml)}'yi geri al` : 'Son ekleneni geri al';

  const friends = state.members.filter((m) => m !== me);
  $('stage').firstElementChild.dataset.n = Math.min(3, friends.length || 1);
  $('alone').hidden = friends.length > 0;
  if (!friends.length) showAnimal($('ghost'), dow, 0);
  for (const li of [...$('friends').children]) {
    if (!friends.some((m) => m.id === li.dataset.id)) li.remove(); // odadan ayrılmış
  }
  for (const m of friends) {
    let li = $('friends').querySelector(`[data-id="${m.id}"]`);
    if (!li) {
      li = $('friend').content.firstElementChild.cloneNode(true);
      li.dataset.id = m.id;
      li.querySelector('[data-friend]').onclick = () => openFriend(m.id);
      $('friends').append(li);
    }
    li.dataset.color = m.color;
    li.querySelector('[data-name]').textContent = m.name;
    li.querySelector('[data-amount]').textContent = m.total.toLocaleString('tr');
    li.querySelector('[data-amount]').hidden = napping(m);
    for (const el of li.querySelectorAll('[data-asleep]')) el.hidden = !napping(m);
    li.querySelector('[data-total]').textContent = amount(m);
    li.querySelector('[data-percent]').textContent = `%${percent(m)}`;
    showAnimal(li.querySelector('[data-animal]'), dow, percent(m), m);
  }
  renderFriend();
  if ($('me-dialog').open) renderMe();
  if (settingsRoom === code) renderRoomSheet(state);
}

// Ayarları açılan oda: kutusundan her odanınki açılabilir
let settingsRoom = null;
function renderRoomSheet(state) {
  $('room-dialog-title').textContent = state.name || 'Bu oda';
  $('name-form').hidden = $('delete').hidden = !state.founder;
  $('blocked-box').hidden = !state.blocked?.length;
  $('blocked').replaceChildren(...(state.blocked ?? []).map((m) => {
    const el = row(m.name, ''), undo = document.createElement('button');
    undo.className = 'min-h-11 font-semibold text-quiet';
    undo.textContent = 'Engeli kaldır';
    const id = settingsRoom;
    undo.onclick = async () => {
      await act(undo, 'block_member', { p_code: id, p_member: m.id, p_block: false }, `${m.name} artık engelli değil.`);
      if (id !== code) openRoomSettings(id);
    };
    el.append(undo);
    return el;
  }));
}

function row(left, right) {
  const el = $('list-row').content.firstElementChild.cloneNode(true);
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
  $('feed-count').textContent = state.feed.length ? `${state.feed.length} kayıt` : 'Henüz yok';
  $('feed').replaceChildren(...short('feed', state.feed, 5).map((d) => {
    const el = row(d.name, ml(d.ml) + ({ cay: ' çay', kahve: ' kahve' }[d.kind] ?? '')), time = document.createElement('span');
    time.className = 'block text-sm font-medium text-quiet';
    time.textContent = new Date(d.at).toLocaleTimeString('tr', { hour: '2-digit', minute: '2-digit' }) + ' ';
    el.classList.add('py-1.5');
    el.querySelector('[data-left]').classList.add('text-base');
    el.querySelector('[data-left]').prepend(time);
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
  const my = state.members.find((m) => m.id === state.me).name;
  const yesterday = new Date(Date.parse(state.today) - 864e5).toISOString().slice(0, 10);
  $('days').replaceChildren(...short('days', state.days, 3).map((d) => {
    const li = $('day').content.firstElementChild.cloneNode(true), mine = d.members.find((m) => m.name === my);
    li.querySelector('[data-left]').textContent = d.day === yesterday ? 'Dün' : dayLabel(d.day);
    li.querySelector('[data-right]').textContent = mine ? ml(mine.total) : '';
    li.querySelector('button').onclick = () => openDay(d);
    return li;
  }));
}

function openDay(d) {
  const { day, gold, members } = d;
  $('day-title').textContent = dayLabel(day);
  $('day-rows').replaceChildren(...members.map((m) => {
    const el = row(m.name, `${ml(m.total)}, %${percent(m)}`);
    el.dataset.color = m.color;
    el.prepend(badge(dowOf(day), m.total < m.goal ? 'off' : gold ? 'gold' : 'on'));
    return el;
  }));
  $('day-share').hidden = !gold;
  $('day-share').onclick = () => {
    $('day-dialog').close();
    openGold(d);
  };
  openSheet('day-dialog');
}

// Bugünün rozeti benim için altın mı: uyuyan arkadaş beklenmez, bunu sunucu bilir. Kendi hedefim dolmadan olmaz
function goldToday(s) {
  const done = (x) => x.total >= x.goal;
  return done(s.members.find((x) => x.id === s.me)) && (s.gold // sunucuda 015 yoksa gelmez
    ?? (!s.blocked?.length && s.members.length > 1 && s.members.every(done))); // engellenen görünmez ama rozet için sayılır
}

// Bugün'deki altın satırı. Kimin kaldığını söylemez. Sayılar sunucudan gelir: uyuyan ve bugün katılan beklenmez, engellenen görünmez ama sayılır
function roomDay(s) {
  const { total, done } = s.room_day ?? {}; // 016 yoksa gelmez
  if (total == null || s.members.length < 2) return null;
  if (s.gold) return { title: goldToday(s) ? 'Bugün altın kazandınız!' : 'Oda bugün altın kazandı!', text: `Ortak seri ${s.streak} gün`, filled: 100 };
  const suffix = done === 10 ? 'u' : done === 20 ? 'si' : ['', 'i', 'si', 'ü', 'ü', 'i', 'sı', 'si', 'i', 'u'][done % 10];
  return { title: `Bugünün altın ${['baykuşu', 'kedisi', 'balinası', 'pengueni', 'tavşanı', 'ayısı', 'kaplumbağası'][new Date(s.today + 'T12:00').getDay()]}`,
    text: total < 2 ? 'İki kişi tamamlayınca altın olur' // beklenen tek kişi: kimin kaldığı belli olmasın
      : done ? `${total} kişiden ${done}'${suffix} hedefini tamamladı` : `${total} kişi hedefine doğru gidiyor`,
    filled: (done / Math.max(total, 2)) * 100 };
}

function celebrate(m, before) {
  const animal = ANIMALS[dowOf(state.today)].name.toLocaleLowerCase('tr');
  const all = goldToday(state) && !goldToday(before);
  // Kendi hedefimi Bugün'deki başlık zaten söyler, mesaj üstünü örtmesin
  if (all || m.id !== state.me || $('room').hidden || document.querySelector('dialog[open]')) toast(all ? (state.members.every((x) => x.total >= x.goal) ? `Herkes tamamladı, ${animal} rozetiniz altın oldu!` : 'Rozetiniz altın oldu!')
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

let undoing = false;
async function act(button, fn, args, done) {
  if (fn === 'undo_water') undoing = true; // yeni hali gelene kadar kapalı: ikinci dokunuş bir kayıt daha silmesin
  if (fn === 'add_water') {
    drip();
    native?.buzz();
  }
  const focused = document.activeElement === button;
  if (button.form) button.closest('dialog')?.close(); // tıklanırken kapatılan düğme formu göndermez, pencere açık kalırdı
  button.disabled = true;
  try {
    await save(fn, { p_code: code, ...args });
    if (done) toast(done);
  } catch (e) {
    toast(writeError(e));
  }
  if (!undoing || fn !== 'undo_water') button.disabled = false;
  if (focused && document.activeElement === document.body) button.focus(); // kapatılan düğme odağı düşürür
  await load();
  if (fn === 'undo_water') {
    undoing = false;
    $('undo').disabled = !state?.undo;
    if (focused && document.activeElement === document.body) button.focus();
  }
}

for (const b of document.querySelectorAll('[data-ml]')) {
  b.addEventListener('click', () => act(b, 'add_water', { p_ml: Number(b.dataset.ml) }));
}

// ---------- Kendi miktarım ----------

function renderCup() {
  const saved = localStorage.getItem('su_cup');
  $('cup').hidden = !saved;
  $('cup').dataset.ml = saved;
  $('cup').textContent = `+${Number(saved).toLocaleString('tr')}`;
  $('cup').setAttribute('aria-label', `+${ml(Number(saved))} ekle`);
  $('other').textContent = saved ? '…' : 'Başka';
}
renderCup();

// Adlı bardaklar bu cihazda durur: [{ name, ml }]
const CUPS = 3;
// Çay ve kahve adından anlaşılır; sunucuya yalnızca onlar yazılır, kalanı sudur
function kindOf(name) {
  const n = name.toLocaleLowerCase('tr').replaceAll('ı', 'i');
  return /[çc]ay/.test(n) ? { p_kind: 'cay' } : /kahve|latte|espresso|americano|cappuccino|nescafe/.test(n) ? { p_kind: 'kahve' } : {};
}
const cups = () => JSON.parse(localStorage.getItem('su_cups')) ?? [];
function saveCups(list) {
  localStorage.setItem('su_cups', JSON.stringify(list));
  renderCups();
}
function renderCups() {
  $('cups').hidden = !cups().length;
  $('cups').replaceChildren(...cups().map((cup) => {
    const li = $('cup-item').content.firstElementChild.cloneNode(true), [add, remove] = li.children;
    li.dataset.drink = kindOf(cup.name).p_kind ?? 'su';
    li.querySelector('[data-name]').textContent = cup.name;
    li.querySelector('[data-ml-text]').textContent = ml(cup.ml);
    add.onclick = () => {
      const yesterday = $('cup-day').value === 'yesterday';
      act(add, 'add_water', { p_ml: cup.ml, p_yesterday: yesterday, ...kindOf(cup.name) }, yesterday && `Düne ${ml(cup.ml)} eklendi.`);
    };
    remove.setAttribute('aria-label', `${cup.name} bardağını sil`);
    remove.onclick = () => {
      saveCups(cups().filter((c) => c.name !== cup.name));
      $('cup-title').focus();
    };
    return li;
  }));
}
$('other').onclick = () => {
  renderCups();
  $('cup-name').value = '';
  $('cup-ml').autofocus = !cups().length; // bardak varsa klavye üstlerini örtmesin
  $('cup-title').autofocus = cups().length > 0;
  $('cup-ml').value = localStorage.getItem('su_cup') || '';
  $('cup-day').value = 'today';
  openSheet('cup-dialog');
};

onSave($('cup-form'), async () => {
  const ml = Number($('cup-ml').value), yesterday = $('cup-day').value === 'yesterday';
  const name = $('cup-name').value.trim(), rest = cups().filter((c) => c.name !== name);
  if (name && rest.length >= CUPS) throw new Error(`En fazla ${CUPS} bardak olur. Önce birini sil.`);
  drip();
  await save('add_water', { p_code: code, p_ml: ml, p_yesterday: yesterday, ...kindOf(name) });
  if (name) saveCups([...rest, { name, ml }]);
  else {
    localStorage.setItem('su_cup', ml);
    renderCup();
  }
  return yesterday && `Düne ${ml.toLocaleString('tr')} ml eklendi.`;
});

// ---------- Geçmiş ve profil ----------

const litres = (n) => (n / 1000).toLocaleString('tr', { maximumFractionDigits: 1 });
const sum = (days) => days.reduce((n, d) => n + d.total, 0);
const hits = (days) => days.filter((d) => d.total >= d.goal).length;


function renderBadges(ul, p) {
  ul.dataset.color = p.color;
  ul.replaceChildren(...[1, 2, 3, 4, 5, 6, 0].map((dow) => {
    const { n = 0, gold = 0 } = p.badges[dow] ?? {};
    const li = $('badge-item').content.firstElementChild.cloneNode(true);
    li.prepend(badge(dow, gold ? 'gold' : n ? 'on' : 'off'));
    li.querySelector('[data-name]').textContent = ANIMALS[dow].name;
    li.querySelector('[data-count]').textContent = n ? `${n} kez${gold ? `\n${gold} altın` : ''}` : '';
    return li;
  }));
}

const STREAKS = [7, 30, 100];
function renderStreaks(ul, p) {
  ul.replaceChildren(...STREAKS.map((days) => {
    const li = $('streak-item').content.firstElementChild.cloneNode(true), won = p.best >= days;
    li.classList.toggle('won', won);
    li.querySelector('strong').textContent = days;
    li.querySelector('[data-state]').textContent = won ? 'Kazanıldı' : `${days - p.streak} gün kaldı`;
    return li;
  }));
}

// ---------- Geçmiş: grafik ve takvim ----------

// Günler 'YYYY-AA-GG' metnidir, hesap UTC'de yapılır: yaz saati günü kaydırmasın
const addDays = (day, n) => new Date(Date.parse(day) + n * 864e5).toISOString().slice(0, 10);
const addMonths = (first, n) => { // first: ayın 1'i
  const d = new Date(first);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 10);
};
const dateText = (day, options) => new Date(day + 'T12:00').toLocaleDateString('tr', options);
const hit = (d) => d.total >= d.goal;

// days: kendi günlerim (get_history), years: istenen yıllar. old: sunucuda 013 yok, profildeki ve odadaki son günlerle yetinilir
const past = { span: 'hafta' };
const pastDay = (day) => past.days.get(day) ?? { day, total: 0, goal: profile.goal };

function loadYear(year) {
  if (past.years.has(year)) return;
  const used = token;
  past.years.set(year, rpc('get_history', { p_from: year + '-01-01', p_to: year + '-12-31' }).then((found) => {
    if (used !== token || !found) return;
    for (const day of past.days.keys()) if (day.startsWith(year)) past.days.delete(day); // geri alınan gün kalmasın
    for (const d of found.days) past.days.set(d.day, d);
    past.first = found.first;
    past.old = false;
  }, () => {
    if (used === token) past.old = true; // yıl yine de yüklendi sayılır: her çizimde yeniden istenmesin, Geçmiş'e dönünce denenir
  }).then(() => used === token && profile?.username && renderPast()));
}

function oldDays() {
  const my = state?.members.find((m) => m.id === state.me)?.name;
  for (const d of [...(state?.days ?? []).map((x) => ({ day: x.day, ...x.members.find((m) => m.name === my) })), ...profile.week])
    if (d.total != null) past.days.set(d.day, { day: d.day, total: d.total, goal: d.goal });
  past.first = [...past.days.values()].filter((d) => d.total).map((d) => d.day).sort()[0] ?? null;
}

function renderPast() {
  if (past.token !== token) // başka hesap: önceki kişinin günleri görünmesin
    Object.assign(past, { token, days: new Map(), years: new Map(), first: null, old: false, week: null, month: null, year: null });
  const today = profile.week.at(-1).day, { span } = past;
  past.week ??= today;
  past.month ??= today.slice(0, 8) + '01';
  past.year ??= today.slice(0, 4);
  const from = span === 'hafta' ? addDays(past.week, -((dowOf(past.week) + 6) % 7)) : span === 'ay' ? past.month : past.year + '-01-01';
  const to = span === 'hafta' ? addDays(from, 6) : span === 'ay' ? addDays(addMonths(from, 1), -1) : past.year + '-12-31';
  // her tarihe gidilir; gelecek yıllar sunucuya sorulmaz, boş görünür
  if (!$('history').hidden) for (const year of new Set([from, to, past.month].map((d) => d.slice(0, 4)))) if (year <= today.slice(0, 4)) loadYear(year);
  if (past.old) oldDays();

  const known = (day) => past.first !== null && day >= past.first && day <= today;
  const days = [];
  for (let day = from; day <= to; day = addDays(day, 1)) days.push(day);
  const seen = days.filter(known).map(pastDay);
  const done = seen.filter((d) => d.day < today || hit(d)); // bugün bitmedi: hedef dolmadıysa ortalamayı düşürmesin
  for (const b of document.querySelectorAll('[data-span]')) b.setAttribute('aria-pressed', b.dataset.span === span);
  $('past-avg').textContent = done.length ? Math.round(sum(done) / done.length).toLocaleString('tr') : '–';
  $('past-hit').textContent = done.length ? `%${Math.floor((hits(done) / done.length) * 100)}` : '–';
  $('past-gold').textContent = seen.some((d) => 'gold' in d) ? `${seen.filter((d) => d.gold).length} gün` : '–'; // 016 yoksa gelmez
  $('past-sum').textContent = `${litres(sum(seen))} L`;
  $('past-note').hidden = !past.old;

  // Yıl: her ay bir çubuk, o ayın günlük ortalaması
  const bars = span === 'yil' ? Array.from({ length: 12 }, (_, i) => {
    const month = `${past.year}-${String(i + 1).padStart(2, '0')}-01`, inMonth = done.filter((d) => d.day.slice(0, 7) === month.slice(0, 7));
    const value = inMonth.length ? Math.round(sum(inMonth) / inMonth.length) : 0;
    return { value, off: !inMonth.length, hit: value > 0 && value >= profile.goal, label: dateText(month, { month: 'narrow' }),
      text: inMonth.length > 0 && `${dateText(month, { month: 'long' })}: günde ortalama ${ml(value)}` };
  }) : days.map((day) => {
    const d = pastDay(day), on = known(day);
    return { value: on ? d.total : 0, off: !on, hit: on && hit(d),
      label: span === 'hafta' ? dateText(day, { weekday: 'short' }) : [1, 8, 15, 22, 29].includes(+day.slice(8)) ? +day.slice(8) : '',
      text: on && `${dayLabel(day)}: ${amount(d)}${hit(d) ? ', hedef tamam' : ''}` };
  });
  // shortcut: çizgi bugünkü hedefte; hedef sık değişirse günlerin kendi hedefini de göster
  const top = Math.max(profile.goal, ...bars.map((b) => b.value)) * 1.15;
  $('past-box').dataset.color = $('cal-box').dataset.color = profile.color;
  $('chart').dataset.span = $('chart-labels').dataset.span = span;
  $('chart').style.setProperty('--goal', (profile.goal / top) * 100);
  $('chart').replaceChildren(...bars.map((b) => {
    const bar = document.createElement('i');
    bar.style.setProperty('--h', (b.value / top) * 100);
    bar.classList.toggle('hit', b.hit);
    bar.classList.toggle('off', b.off); // gelmemiş ya da kaydı olmayan gün: boş, içilmeyen gün ince çizgi
    return bar;
  }));
  $('chart-labels').replaceChildren(...bars.map((b) => Object.assign(document.createElement('span'), { textContent: b.label })));
  $('chart-text').replaceChildren(...bars.filter((b) => b.text).map((b) => Object.assign(document.createElement('li'), { textContent: b.text })));
  $('span-title').textContent = span === 'yil' ? past.year : span === 'ay' ? dateText(from, { month: 'long', year: 'numeric' })
    : `${dateText(from, from.slice(5, 7) === to.slice(5, 7) ? { day: 'numeric' } : { day: 'numeric', month: 'long' })} – ${dateText(to, { day: 'numeric', month: 'long' })}`;
  const name = { hafta: 'hafta', ay: 'ay', yil: 'yıl' }[span];
  $('span-prev').setAttribute('aria-label', 'Önceki ' + name);
  $('span-next').setAttribute('aria-label', 'Sonraki ' + name);

  // Takvim: hedef tutan gün o günün hayvanı, yarım kalan gün halka, bugün çerçeveli
  const end = addDays(addMonths(past.month, 1), -1), cells = [];
  for (let i = (dowOf(past.month) + 6) % 7; i > 0; i--) {
    cells.push(document.createElement('li'));
    cells.at(-1).setAttribute('aria-hidden', 'true');
  }
  for (let day = past.month; day <= end; day = addDays(day, 1)) {
    const d = pastDay(day), on = known(day), li = document.createElement('li'), text = document.createElement('span');
    li.classList.toggle('now', day === today);
    if (on && hit(d)) {
      const svg = animalSvg(dowOf(day));
      fillAnimal(svg, 100);
      li.append(svg);
    } else {
      const n = document.createElement('span');
      n.className = on ? (d.total ? 'num part' : 'num') : 'num off';
      n.setAttribute('aria-hidden', 'true');
      n.style.setProperty('--p', on ? percent(d) : 0);
      n.textContent = +day.slice(8);
      li.append(n);
    }
    text.className = 'sr-only';
    text.textContent = dateText(day, { day: 'numeric', month: 'long' }) + (day === today ? ', bugün' : '')
      + (on ? `: ${hit(d) ? `${ml(d.total)}, hedef tamam` : amount(d)}` : '');
    li.append(text);
    cells.push(li);
  }
  $('cal').replaceChildren(...cells);
  $('cal-title').textContent = dateText(past.month, { month: 'long', year: 'numeric' });

  $('streak-now').textContent = `${profile.streak} gün`;
  $('streak-best').textContent = `${profile.best} gün`;
  $('streak-days').textContent = `${Object.values(profile.badges).reduce((n, b) => n + b.n, 0)} gün`;
}

for (const b of document.querySelectorAll('[data-span]')) b.onclick = () => {
  past.span = b.dataset.span;
  renderPast();
};
function movePast(n) {
  if (past.span === 'hafta') past.week = addDays(past.week, 7 * n);
  else if (past.span === 'ay') past.month = addMonths(past.month, n);
  else past.year = String(Number(past.year) + n);
  renderPast();
}
$('span-prev').onclick = () => movePast(-1);
$('span-next').onclick = () => movePast(1);
$('cal-prev').onclick = () => {
  past.month = addMonths(past.month, -1);
  renderPast();
};
$('cal-next').onclick = () => {
  past.month = addMonths(past.month, 1);
  renderPast();
};

function renderProfile() {
  const week = profile.week.slice(-7), won = STREAKS.filter((days) => profile.best >= days).length;
  renderPast();
  renderBadges($('badge-list'), profile);
  $('streaks-won').textContent = won ? `${won} / ${STREAKS.length}` : 'İlki 7 günde';
  $('streaks-text').textContent = streakText(profile);
  renderStreaks($('streak-list'), profile);

  $('profile-animal').dataset.color = profile.color;
  showAnimal($('profile-animal'), dowOf(week.at(-1).day), 100);
  $('my-name').textContent = profile.username;
  $('my-streak').textContent = streakText(profile) || 'Hedefini tutturduğun gün seri başlar.';
  if (!coloring) $('color-form').elements.color.value = profile.color;
  $('goal-value').textContent = ml(profile.goal);
  const old = localStorage.getItem('su_theme'); // eski Profil teması: bir kez bütün odalara geçer, sonra kalkar
  if (old) {
    const all = roomThemes();
    for (const r of profile.rooms) all[r.code] ??= old;
    localStorage.setItem('su_room_themes', JSON.stringify(all));
    localStorage.removeItem('su_theme');
    applyTheme();
  }
  $('water-value').textContent = localStorage.getItem('su_kilo') ? localStorage.getItem('su_kilo').replace('.', ',') + ' kg' : '';
  $('rooms-text').hidden = profile.rooms.length > 0;
  $('room-list').replaceChildren(...profile.rooms.map(roomCard));
}

async function refreshProfile() {
  try {
    await fetchProfile();
  } catch (e) {
    return toast(e.message);
  }
  if (!profile) return sessionEnded();
  past.years?.delete(profile.week.at(-1).day.slice(0, 4)); // bu yıl yeniden gelsin, bugünkü su da görünsün
  if (profile.username) renderProfile();
}

$('feed-open').onclick = () => openSheet('feed-dialog');
$('streaks-open').onclick = () => openSheet('streaks-dialog');

// Sunucu hedefi ve rengi birlikte ister
async function saveProfile(change) {
  await fetchProfile(); // diğeri başka cihazda değişmiş olabilir
  if (!profile) {
    sessionEnded();
    throw new Error(ERRORS.no_session);
  }
  const next = { goal: profile.goal, color: profile.color, ...change };
  await save('update_profile', { p_goal: next.goal, p_color: next.color });
  if (!profile) return; // bu sırada oturum yenileniyor, profil zaten baştan yüklenir
  Object.assign(profile, next);
  renderProfile();
}

let coloring = false;
$('color-form').onchange = async () => {
  if (coloring) return; // süren kayıt bitince son seçilene bakılır
  coloring = true;
  const picked = () => $('color-form').elements.color.value;
  try {
    while (profile && picked() !== profile.color) await saveProfile({ color: picked() });
  } catch (e) {
    toast(writeError(e));
  }
  coloring = false;
  if (profile?.username) renderProfile(); // kaydedilemediyse eski renge döner
  load();
};

$('goal-open').onclick = () => {
  if (!profile) return;
  $('edit-goal').value = profile.goal;
  openSheet('goal-dialog');
};
onSave($('goal-form'), async () => {
  await saveProfile({ goal: Number($('edit-goal').value) });
  return 'Kaydedildi.';
});

// Kiloya göre önerilen hedef. Kilo ve spor yalnızca bu cihazda kalır (su_kilo, su_spor), sunucuya yalnızca hedef gider.
function waterGoal(kg, sport) { return Math.min(4000, Math.max(1500, Math.round((kg * 33 + (sport ? 500 : 0)) / 100) * 100)); }
const weight = () => {
  const text = $('water-kg').value.trim().replace(',', '.');
  return /^\d{2,3}(\.\d)?$/.test(text) && text >= 30 && text <= 250 ? Number(text) : null;
};
function waterError(text = '') {
  $('water-error').textContent = text;
  $('water-error').hidden = !text;
  $('water-kg').toggleAttribute('aria-invalid', Boolean(text));
}
function suggestGoal() {
  const kg = weight();
  $('water-goal').value = kg ? waterGoal(kg, $('water-sport').checked) : '';
  if (kg || !$('water-kg').value.trim()) waterError();
}
function openWater() {
  if (!profile) return;
  $('water-kg').value = (localStorage.getItem('su_kilo') ?? '').replace('.', ',');
  $('water-sport').checked = localStorage.getItem('su_spor') === '1';
  waterError();
  suggestGoal();
  openSheet('water-dialog');
}
$('water-open').onclick = () => {
  $('goal-dialog').close();
  openWater();
};
$('water-kg').oninput = $('water-sport').onchange = suggestGoal;
$('water-kg').onblur = () => { if ($('water-kg').value.trim() && !weight()) waterError(WEIGHT_ERROR); };
const WEIGHT_ERROR = 'Kilonu 30 ile 250 arasında yaz, örneğin 68 ya da 68,5.';
onSave($('water-form'), async () => {
  const kg = weight(), goal = Number($('water-goal').value);
  if (!kg) {
    waterError(WEIGHT_ERROR);
    $('water-kg').focus();
    throw new Error(WEIGHT_ERROR);
  }
  if (!(goal >= 250 && goal <= 10000)) throw new Error('Hedef 250 ile 10.000 ml arasında olmalı.');
  localStorage.setItem('su_kilo', kg);
  localStorage.setItem('su_spor', $('water-sport').checked ? '1' : '0');
  await saveProfile({ goal: Math.round(goal) });
  return 'Hedefin kaydedildi.';
});
// Yeni hesapta bir kez sorulur: kurtarma kodu kaydedilip hesap yüklenince
let askWater = false;
function offerWater() {
  if (!askWater || !profile?.username || $('recovery-dialog').open || (code && !state?.me)) return; // davette önce oda
  askWater = false;
  openWater();
}
$('recovery-dialog').addEventListener('close', welcome);

// ---------- Arkadaş ----------

let friendId = null, heartFirst = false;
function renderFriend() {
  const m = state.members.find((x) => x.id === friendId);
  if (!m) return; // odadan ayrıldıysa pencere son haliyle kalır, dürtünce sunucu söyler
  $('friend-title').textContent = m.name;
  $('friend-dialog').dataset.color = m.color;
  $('friend-total').textContent = napping(m) ? 'Uyuyor. Su ekleyince uyanır.' : `${amount(m)}, %${percent(m)}`;
  showAnimal($('friend-animal'), dowOf(state.today), percent(m), m);
  renderMolaButton(m);
  const drink = m.last !== undefined ? m.last : state.feed.find((d) => d.name === m.name && !d.mine), heart = $('friend-heart'), form = $('nudge-form');
  heart.hidden = !drink;
  // Az önce içene ya da hedefi dolana önce kalp, kalanına önce dürtme
  if (!$('friend-dialog').open) { // açıkken yer değiştirmez, parmağın altından kaymasın
    heartFirst = Boolean(drink) && (m.total >= m.goal || Date.now() - Date.parse(drink.at) < 36e5);
    form[heartFirst ? 'before' : 'after'](heart);
    (heartFirst ? heart : $('friend-total')).after($('mola-ask'));
  }
  // Tek ana düğme: kalp, yoksa su molası, o da yoksa dürtme
  const mola = !$('mola-ask').hidden, first = heartFirst && !drink?.cheered;
  for (const [button, main] of [[heart, first], [$('mola-ask'), !first], [$('nudge-send'), !first && !mola]]) {
    button.classList.toggle('btn-main', main);
    button.classList.toggle('btn-soft', !main);
  }
  if (!drink) return;
  heart.disabled = drink.cheered;
  heart.textContent = `Son ${ml(drink.ml)}'ye kalp gönder${drink.cheered ? 'din' : ''}`;
  heart.onclick = () => act(heart, 'send_cheer', { p_drink: drink.id }, 'Kalbin gönderildi.');
}

function openFriend(id) {
  friendId = id;
  $('nudge-form').reset();
  $('remove').hidden = !state.founder;
  renderFriend();
  openSheet('friend-dialog');
}

// ---------- Senin günün ----------

function renderMe() {
  const me = state.members.find((m) => m.id === state.me), dow = dowOf(state.today), done = percent(me);
  $('me-dialog').dataset.color = me.color;
  showAnimal($('me-animal'), dow, done, me);
  $('me-total').textContent = `${amount(me)}, %${done}`;
  $('me-left').textContent = [done >= 100 ? 'Hedef tamam' : `Hedefe ${ml(me.goal - me.total)} kaldı`, streakText(me)].filter(Boolean).join(' · ');
  $('me-fact').replaceChildren(Object.assign(document.createElement('b'), { textContent: `Bugün ${ANIMALS[dow].name} günü. Biliyor muydun?` }), ' ' + FACTS[dow]);
  const drinks = state.mine ?? state.feed.filter((d) => d.mine); // akış odanın son 20 kaydıdır; 'mine' 015 ile gelir
  $('me-none').hidden = drinks.length > 0;
  $('me-drinks').hidden = !drinks.length;
  $('me-drinks').replaceChildren(...drinks.map((d) => row(
    new Date(d.at).toLocaleTimeString('tr', { hour: '2-digit', minute: '2-digit' }),
    ml(d.ml) + ({ cay: ' çay', kahve: ' kahve' }[d.kind] ?? '') + (d.cheers.length ? ` · ${d.cheers.length} kalp` : ''))));
}
$('mine').onclick = () => {
  renderMe();
  openSheet('me-dialog');
};

$('remove').onclick = () => {
  $('remove-title').textContent = `${$('friend-title').textContent} odadan çıkarılsın mı?`;
  $('friend-dialog').close();
  openSheet('remove-dialog');
};
$('report').onclick = () => {
  $('report-form').reset();
  $('report-title').textContent = $('friend-title').textContent;
  $('friend-dialog').close();
  openSheet('report-dialog');
};
onSave($('report-form'), async () => {
  await save('report_member', { p_code: code, p_member: friendId, p_reason: $('report-form').elements.reason.value });
  return 'Şikâyetin bize ulaştı. 24 saat içinde bakacağız.';
});
$('block').onclick = () => act($('block'), 'block_member', { p_member: friendId, p_block: true }, `${$('report-title').textContent} engellendi. Oda ayarlarından geri alabilirsin.`);
$('remove-confirm').onclick = () => act($('remove-confirm'), 'remove_member', { p_member: friendId }, 'Odadan çıkarıldı.');

for (const b of document.querySelectorAll('[data-message]')) {
  b.onclick = () => { // gönderilemezse yazı kutuda kalır
    if ($('nudge-send').disabled) return;
    $('nudge-text').value = b.textContent;
    $('nudge-form').requestSubmit($('nudge-send'));
  };
}
onSave($('nudge-form'), async () => {
  const name = $('friend-title').textContent;
  await save('send_nudge', { p_code: code, p_to: friendId, p_message: $('nudge-text').value });
  return `${name} dürtüldü.`;
});

// ---------- Hesap ayarları ----------

$('change-pass').onclick = () => {
  $('pass-form').reset();
  openSheet('pass-dialog');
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
  if (!profile) return;
  $('new-user').value = profile.username;
  openSheet('user-dialog');
};
onSave($('user-form'), async () => {
  const username = await save('change_username', { p_username: $('new-user').value });
  localStorage.setItem('su_user', username);
  if (profile) {
    profile.username = username;
    renderProfile();
    if (!code) showEntry();
  }
  return 'Kullanıcı adın değişti.';
});

function signOut() {
  native?.widget(null);
  localStorage.removeItem('su_token');
  localStorage.removeItem('su_last_room');
  history.replaceState(null, '', location.pathname);
  location.reload();
}

$('delete-account').onclick = () => {
  $('account-form').reset();
  openSheet('account-dialog');
};
onSave($('account-form'), async () => {
  checkStatus('delete_account', await save('delete_account', { p_password: $('account-pass').value }));
  for (const key of Object.keys(localStorage)) if (key.startsWith('su_') && key !== 'su_theme') localStorage.removeItem(key); // arkadaş adları da burada
  signOut();
});

$('logout').onclick = async () => {
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    await native?.check();
    const sub = native ? permission() === 'granted' && { endpoint: await native.endpoint().catch(() => null) } : await reg?.pushManager?.getSubscription();
    await rpc('logout', { p_endpoint: sub?.endpoint ?? null }); // bu cihaza bildirim gelmesin
    signOut();
  } catch (e) {
    toast(e.message);
  }
};

// ---------- Oda ayarları ----------

$('undo').onclick = () => act($('undo'), 'undo_water', {}, state.undo < state.today && 'Düne eklediğin su geri alındı.');

async function openRoomSettings(id) {
  try {
    const room = id === code ? state : await rpc('get_room', { p_code: id });
    if (!room?.me) return refreshProfile(); // bu sırada odadan çıkarılmış
    settingsRoom = id;
    renderRoomSheet(room);
    $('room-name').value = room.name || '';
    openSheet('room-dialog');
  } catch (e) {
    toast(e.message);
  }
}

const roomTheme = $('room-theme-form');
const themeOf = (id) => roomThemes()[id] || (systemDark.matches ? 'koyu' : 'sari');
let themedRoom = null; // teması seçilen oda
function saveRoomTheme(id, value) {
  const all = roomThemes();
  if (value) all[id] = value;
  else delete all[id];
  localStorage.setItem('su_room_themes', JSON.stringify(all));
}
function openRoomTheme(id) {
  themedRoom = id;
  for (const box of roomTheme.querySelectorAll('[data-thumb]:empty')) {
    const animal = animalSvg(new Date().getDay());
    fillAnimal(animal, 70);
    box.append(...[thumbSvg(box.dataset.theme), animal].filter(Boolean));
  }
  for (const box of roomTheme.querySelectorAll('[data-thumb]')) box.dataset.color = profile.color;
  roomTheme.elements['room-theme'].value = roomThemes()[id] ?? '';
  openSheet('room-theme-dialog');
}
roomTheme.onchange = () => {
  saveRoomTheme(themedRoom, roomTheme.elements['room-theme'].value);
  for (const card of document.querySelectorAll('[data-room]')) if (card.dataset.room === themedRoom) drawRoom(card);
  if (themedRoom !== code) return;
  applyTheme();
  scene();
  if (state?.me) toWidget();
};

// Bugün'ün arkasındaki manzara (manzara.js), süslü temalarda
function scene() {
  if ($('room').hidden) return;
  const y = (el) => el.getBoundingClientRect(), top = y(document.body).top;
  drawScene($('scene'), document.documentElement.dataset.theme, {
    head: Math.max(...['my-left', 'room-day', 'mola'].map((id) => y($(id)).bottom)) - top, feet: y($('stage').firstElementChild).bottom - top - 84, buttons: y($('memory').hidden ? $('undo').previousElementSibling : $('memory')).top - top,
    width: document.body.clientWidth, height: document.body.offsetHeight,
  });
}
new ResizeObserver(scene).observe($('stage'));

onSave($('name-form'), async () => {
  await save('rename_room', { p_code: settingsRoom, p_name: $('room-name').value });
  refreshProfile();
  return 'Odanın adı kaydedildi.';
});
$('delete').onclick = () => {
  $('room-dialog').close();
  openSheet('delete-dialog');
};
$('quit').onclick = () => {
  $('room-dialog').close();
  openSheet('quit-dialog');
};
async function exit(fn, text) {
  try {
    const id = settingsRoom;
    await save(fn, { p_code: id });
    if (id === code) return leave(text);
    saveRoomTheme(id, '');
    toast(text);
    refreshProfile();
  } catch (e) {
    toast(e.message);
    load();
  }
}
$('delete-confirm').onclick = () => exit('delete_room', 'Oda silindi.');
$('quit-confirm').onclick = () => exit('leave_room', 'Odadan ayrıldın.');

for (const b of document.querySelectorAll('[data-invite]')) b.onclick = () => invite(b.closest('#room-dialog') ? settingsRoom : code);
async function invite(id) {
  const link = (native?.site ?? new URL('.', location.href).href) + '#/room/' + id; // /app'siz: iPhone uygulaması yalnızca kök adresteki linki açar
  try {
    if (native) await native.share('GluBlu odama katıl:', link);
    else if (navigator.share && matchMedia('(pointer: coarse)').matches) {
      await navigator.share({ title: 'GluBlu', text: 'GluBlu odama katıl:', url: link });
    } else {
      await navigator.clipboard.writeText(link);
      toast('Davet linki kopyalandı.');
    }
  } catch (e) {
    if (!native && e.name !== 'AbortError') toast('Link kopyalanamadı. Adres çubuğundan kopyalayabilirsin.');
  }
}

// ---------- Oda kur / katıl ----------

for (const form of document.querySelectorAll('.link-form')) form.onsubmit = (e) => {
  e.preventDefault();
  const input = form.querySelector('input'), hash = input.value.match(/#\/room\/[\w-]+/)?.[0];
  if (!hash) return toast('Bu bir GluBlu linki değil.');
  input.value = '';
  if (hash === location.hash) return toast(state?.me ? 'Zaten bu odadasın.' : 'Zaten bu odanın katılma sayfasındasın.');
  go(hash);
};

function roomCard(r) {
  const card = $('room-card').content.firstElementChild.cloneNode(true), names = new Intl.ListFormat('tr').format(r.names), box = card.querySelector('.room-box');
  const name = r.name || (names ? `${names} ile` : 'Yalnız olduğun oda');
  box.href = '#/room/' + r.code;
  if (r.code === code) {
    box.setAttribute('aria-current', 'true');
    box.onclick = (e) => {
      e.preventDefault();
      openRoom(location.hash);
    };
  }
  card.dataset.room = r.code;
  card.dataset.count = r.names.length + 1;
  box.setAttribute('aria-label', `${name} odasına geç`);
  card.querySelector('[data-name]').textContent = name;
  const tools = { invite: ['Davet et', invite], theme: ['Tema', openRoomTheme], settings: ['Oda ayarları', openRoomSettings] };
  for (const b of card.querySelectorAll('[data-do]')) {
    const [label, run] = tools[b.dataset.do];
    b.title = label;
    b.setAttribute('aria-label', `${name}: ${label}`);
    b.onclick = () => run(r.code);
  }
  drawRoom(card);
  return card;
}

// Kutular adlarla hemen görünür, hayvanlar odaların bugünkü hali gelince çizilir
const roomState = {};
function drawRoom(card) {
  const id = card.dataset.room, room = roomState[id], theme = themeOf(id), box = card.querySelector('.room-box');
  if (box.dataset.theme !== theme) {
    box.dataset.theme = theme;
    card.querySelector('[data-art]').replaceChildren(roomSvg(theme));
  }
  const n = room?.members.length ?? Number(card.dataset.count), done = room?.members.filter((m) => m.total >= m.goal).length;
  card.querySelector('[data-info]').textContent = (id === code ? 'Buradasın, ' : '') + `${n} kişi` + (id === code || !room ? '' : room.streak ? `, ${room.streak} gün seri` : done ? `, ${done} tamamladı` : '');
  if (!room) return;
  const mine = room.members.filter((m) => m.id === room.me), shown = [...mine, ...room.members.filter((m) => m.id !== room.me)].slice(0, 4);
  card.querySelector('[data-more]').textContent = n > 4 ? `+${n - 4}` : '';
  const crowd = card.querySelector('[data-animals]');
  crowd.dataset.n = shown.length;
  crowd.replaceChildren(...shown.map((m) => {
    const el = document.createElement('span');
    el.dataset.color = m.color;
    showAnimal(el, dowOf(room.today), percent(m), m);
    return el;
  }));
}
function loadRooms() {
  // shortcut: her oda için ayrı istek, ilk 8 oda. Kişi başı oda sayısı artarsa get_profile'a ekle
  for (const { code: id } of profile.rooms.slice(0, 8)) {
    rpc('get_room', { p_code: id }).then((room) => {
      if (!room?.me) return;
      roomState[id] = room;
      for (const card of document.querySelectorAll('[data-room]')) if (card.dataset.room === id) drawRoom(card);
    }, () => {}); // gelmezse kart yalnızca adlarla kalır
  }
}

// ---------- Davet: katılmadan önce odanın kendisi görünür ----------

let joining = null; // katılma süren oda
let joinError = '';
// Davet linkini açan hesapsız kişi. Son odası burasıysa üyedir, oturumu kapanmıştır: giriş ekranını görür.
const visiting = () => profile === null && Boolean(code) && localStorage.getItem('su_last_room') !== code;

function waitingTitle(names) { return names.length ? `${new Intl.ListFormat('tr').format(names.length > 3 ? [...names.slice(0, 2), `${names.length - 2} kişi daha`] : names)} seni bekliyor` : 'Bu oda seni bekliyor'; }

function renderInvite() {
  const { members } = state, dow = new Date().getDay(), full = members.length >= 20, line = $('invite-stage').firstElementChild;
  const title = full ? 'Bu oda dolu' : waitingTitle(members.map((m) => m.name));
  if ($('invite-title').textContent !== title) $('invite-title').textContent = title;
  $('invite-room').textContent = state.name ?? '';
  $('invite-text').textContent = joinError || (full ? 'Bir odada en fazla 20 kişi olur. Yer açılınca katılabilirsin.'
    : members.length ? 'Birlikte su içelim. Katıl, hayvanın yanlarına gelsin.' : 'Katıl, ilk bardağı sen iç.');
  $('invite-brand').hidden = $('invite-login').hidden = Boolean(profile);
  $('invite-join').hidden = $('invite-me').hidden = full;
  $('invite-join').disabled = Boolean(joining);
  line.dataset.n = Math.min(3, members.length);
  showAnimal($('invite-me').firstElementChild, dow, 0);
  line.replaceChildren($('invite-me'), ...members.map((m) => {
    const li = line.querySelector(`[data-id="${m.id}"]`) ?? $('invite-friend').content.firstElementChild.cloneNode(true);
    li.dataset.id = m.id;
    li.dataset.color = m.color;
    li.querySelector('[data-name]').textContent = m.name;
    li.querySelector('[data-percent]').textContent = `, %${percent(m)} dolu`;
    showAnimal(li.querySelector('[data-animal]'), dow, percent(m));
    return li;
  }));
}
function showInvite() {
  if (!profile?.rooms?.some((r) => r.code === code)) statOnce('su_stat_davet', code, 'davet_ac');
  renderInvite();
  if (profile) showTab();
  else if (history.state?.auth) showAuth(authMode); // formda yenilendi ya da ileri gidildi
  else show('invite');
  $(history.state?.auth ? 'auth-title' : 'invite-title').focus();
}
function askAccount(mode) {
  history.pushState({ auth: true }, '');
  showAuth(mode);
  scrollTo(0, 0);
  $('auth-title').focus();
}
$('invite-login').onclick = () => askAccount('login');
$('invite-join').onclick = () => {
  if (!profile) return askAccount();
  $('toast').classList.remove('on'); // önceki denemenin hatası odada görünmesin
  join('Odaya giremedin.');
};

async function join(failed) {
  const room = joining = code, last = localStorage.getItem('su_last_room');
  $('invite-join').disabled = true;
  localStorage.setItem('su_last_room', room); // uygulama şimdi kapanırsa yine bu oda açılsın
  let error;
  try {
    await save('join_room', { p_code: room });
  } catch (e) {
    error = e;
    if (!e.lost && last) localStorage.setItem('su_last_room', last);
    else if (!e.lost) localStorage.removeItem('su_last_room');
  }
  if (!error) await carryGlass(room, false).catch(() => {}); // davetten önce denediği bardak
  if (room !== code) return; // bu sırada başka davet açıldı
  joining = null;
  joinError = error ? `${failed} ${error.message}` : '';
  await load(); // cevabı kaybolan istek odaya sokmuş olabilir
  if (room !== code) return;
  if (state?.me) {
    scrollTo(0, 0);
    $('my-head').focus();
  }
  welcome();
  if (joinError && !state?.me) toast(joinError); // welcome'dan sonra: kod penceresinin altında kalmasın
}

function showEntry() {
  $('entry-title').textContent = `Merhaba ${profile.username}`;
  $('entry-text').textContent = profile.rooms.length ? 'Odalarından birine gir ya da yeni bir oda kur.'
    : 'Bir oda kur, linkini arkadaşına gönder. Kimin ne kadar su içtiğini anında görün. Tek başına da kullanabilirsin.';
  $('rooms').replaceChildren(...profile.rooms.map(roomCard));
  loadRooms();
  showTab();
}

async function createRoom(button) {
  button.disabled = true;
  try {
    await go('#/room/' + (await rpc('create_room')));
  } catch (err) {
    toast(writeError(err));
    if (err.lost) route(); // oda yine de kurulmuşsa listede görünsün
  }
  button.disabled = false;
}
$('entry-submit').onclick = () => createRoom($('entry-submit'));
$('new-room').onclick = () => createRoom($('new-room'));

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

$('quiet').checked = localStorage.getItem('su_quiet') !== '0'; // seçmemiş olan da gece uyandırılmasın
function fillQuiet() { // saat silinirse son kaydedilene döner
  $('quiet-from').value ||= localStorage.getItem('su_quiet_from') || '23:00';
  $('quiet-to').value ||= localStorage.getItem('su_quiet_to') || '08:00';
}
fillQuiet();
const quietHours = () => `${$('quiet-from').value} - ${$('quiet-to').value}`.replaceAll(':', '.');
function quietRow() {
  $('quiet-times').hidden = !$('quiet').checked;
  $('quiet-value').textContent = $('quiet').checked ? quietHours() : 'Kapalı';
}
quietRow();
for (const id of ['quiet', 'quiet-from', 'quiet-to']) {
  $(id).onchange = () => {
    fillQuiet();
    quietRow();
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
  openSheet('alert');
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
const canPush = Boolean(native || window.PushManager);
const permission = () => (native ?? Notification).permission;
const pushOff = () => localStorage.getItem('su_push_off') === '1'; // bu cihazda elle kapatıldı
async function webSubscription() {
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    const { data: key } = await db.rpc('push_key');
    const raw = atob(key.replaceAll('-', '+').replaceAll('_', '/'));
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true, applicationServerKey: Uint8Array.from(raw, (c) => c.charCodeAt(0)),
    });
  }
  return sub.toJSON();
}
async function syncPush() {
  const room = code;
  await native?.check();
  if (!canPush || permission() !== 'granted') { // izin Ayarlar'dan kapatılmış olabilir
    pushOn = false;
    return reminderNote();
  }
  if (!state?.me) return;
  const { endpoint, keys } = native ? { endpoint: await native.endpoint(), keys: { p256dh: 'apns', auth: 'apns' } } : await webSubscription();
  await rpc('save_push', {
    p_code: room, p_endpoint: endpoint, p_p256dh: keys.p256dh, p_auth: keys.auth,
    // Kapalıyken cihaz kayıtlı kalır ama bütün gün sessizdir
    p_every: pushOff() ? null : Number(interval.value) || null,
    p_quiet_from: pushOff() ? '00:00' : $('quiet').checked ? $('quiet-from').value : null,
    p_quiet_to: pushOff() ? '24:00' : $('quiet').checked ? $('quiet-to').value : null,
  });
  pushOn = !pushOff();
  reminderNote();
}

$('push').onclick = async () => {
  if (!state?.me) return toast('Önce bir oda kur ya da bir odaya katıl.'); // cihaz odayla birlikte kaydedilir
  const closing = pushOn;
  $('push').disabled = true;
  localStorage.setItem('su_push_off', closing ? '1' : '0');
  try {
    if (!closing) await (native ? native.request() : Notification.requestPermission());
    await syncPush();
    if (closing || pushOn) toast(closing ? 'Bildirimler kapatıldı.' : 'Bildirimler açıldı.');
  } catch {
    localStorage.setItem('su_push_off', closing ? '0' : '1');
    toast(`Bildirimler ${closing ? 'kapatılamadı' : 'açılamadı'}. Tekrar dene.`);
  }
  $('push').disabled = false;
  reminderNote();
};

// İlk sudan sonra bir kez: hatırlatma başta kapalı, Profil'de kalınca kimse bulmuyor
function offerSetup() {
  if (!state?.me || $('room').hidden || fiving || document.querySelector('dialog[open]')) return;
  const asked = localStorage.getItem('su_kilo_sor'); // '1': sorulacak, sonra sorulduğu gün: hatırlatma aynı gün sorulmaz
  if (asked === '1') {
    localStorage.setItem('su_kilo_sor', state.today);
    if (!localStorage.getItem('su_kilo')) return openWater();
  }
  if (asked === state.today || localStorage.getItem('su_setup')) return;
  const push = canPush;
  if (push ? permission() === 'denied' || pushOff() || (pushOn && Number(interval.value))
    : installed || /Android/.test(navigator.userAgent)) return;
  localStorage.setItem('su_setup', '1');
  $('setup-title').textContent = push ? 'Hatırlatayım mı?' : 'Ana ekranına ekle';
  $('setup-remind').hidden = !push;
  $('setup-install').hidden = push;
  $('setup-every').value = Number(interval.value) || 60;
  $('setup-on').textContent = pushOn ? 'Hatırlat' : 'Bildirimleri aç';
  $('setup-note').textContent = $('quiet').checked ? `${quietHours()} arası sessizim. Profil’den değiştirebilirsin.`
    : 'İstediğin zaman Profil’den değiştirirsin.';
  openSheet('setup-dialog');
}
$('setup-on').onclick = () => {
  $('setup-dialog').close();
  interval.value = $('setup-every').value;
  $('reminder-form').onchange();
  if (!pushOn) $('push').click();
};

function reminderNote() {
  $('push').hidden = !canPush || permission() === 'denied';
  $('push').textContent = pushOn ? 'Bildirimleri kapat' : 'Bildirimleri aç';
  $('push').classList.toggle('btn-main', !pushOn);
  $('push').classList.toggle('btn-soft', pushOn);
  for (const el of document.querySelectorAll('[data-push-value]')) el.textContent = pushOn ? 'Açık' : 'Kapalı';
  const note = pushOn ? 'Dürtme ve hatırlatma telefon kilitliyken de gelir.'
    : !canPush ? 'Bildirim için siteyi ana ekrana ekle, oradan açıp giriş yap.'
    : permission() === 'denied' ? `Bildirim izni kapalı. ${native ? 'iPhone’unun Ayarlar’ında GluBlu’ya girip' : 'Tarayıcı ayarlarından'} açabilirsin. Şimdilik yalnızca uygulama açıkken uyarırım.`
    : pushOff() ? 'Bildirimler bu cihazda kapalı. Yalnızca uygulama açıkken uyarırım.'
    : 'Telefon kilitliyken de haber verebilmem için Profil’deki Bildirimler açık olmalı.';
  for (const p of document.querySelectorAll('[data-push-note]')) p.textContent = note;
}

const { interval } = $('reminder-form').elements;
interval.value = localStorage.getItem('su_interval') || '0';
function intervalRow() {
  $('interval-value').textContent = $('reminder-form').querySelector(':checked')?.closest('label').textContent.trim() ?? '';
}
intervalRow();
$('reminder-form').onchange = () => {
  localStorage.setItem('su_interval', interval.value);
  intervalRow();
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
  if (native) syncPush().catch(() => {}); // izin Ayarlar'dan değişmiş olabilir
  refresh();
  checkReminder();
});

addEventListener('online', refresh);

if (navigator.serviceWorker && !native) {
  navigator.serviceWorker.register('sw.js');
  navigator.serviceWorker.onmessage = (e) => { openRoom('#/room/' + e.data); }; // tıklanan dürtmenin odası
}
// Uygulama açıkken iPhone bildirim göstermez: bu odadakini pencere söyler, öbür odalarınkini mesaj
native?.listen(openRoom, (title, text, room) => { if (room && room !== code) toast(`${title}\n${text}`); });
native?.check().then(reminderNote);
addEventListener('hashchange', () => { if (profile !== undefined) route(); });
// Ana ekrandan açılınca doğrudan son odaya gir
const installed = native || navigator.standalone || matchMedia('(display-mode: standalone)').matches;
if (installed && lastRoom && !location.hash) history.replaceState(null, '', '#/room/' + lastRoom);

for (const pair of document.querySelectorAll('.pair')) {
  for (const color of ['mor', 'pembe']) {
    const svg = animalSvg(new Date().getDay());
    svg.dataset.color = color;
    fillAnimal(svg, 100);
    pair.append(svg);
  }
}
showAnimal($('message-animal'), new Date().getDay(), 0);
syncHistory(); // yenilenen sayfada açık pencere yoktur
boot();

// Sağ tık menüsü kapalı; linklerde ve yazı alanlarında (yapıştırmak için) açık
addEventListener('contextmenu', (e) => { if (!e.target.closest('a, input, textarea')) e.preventDefault(); });
