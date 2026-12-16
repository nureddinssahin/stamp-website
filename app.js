'use strict';
const $ = (id) => document.getElementById(id);
const { url, key } = window.SU_CONFIG;
const db = url && key ? supabase.createClient(url, key, { auth: { persistSession: false } }) : null;

const ERRORS = {
  not_member: 'Bu odada kayıtlı değilsin.',
  no_room: 'Böyle bir oda yok, silinmiş olabilir.',
  not_founder: 'Odayı yalnızca kuran kişi silebilir.',
  room_full: 'Oda dolu. En fazla 20 kişi katılabilir.',
  daily_limit: 'Günlük üst sınıra ulaştın.',
  too_fast: 'Az önce dürttün. Bir dakika sonra tekrar dene.',
};

// Gizli kimlik: yalnızca bu tarayıcıda durur, odadaki kimseye gönderilmez.
let token = localStorage.getItem('su_token');
if (!token) {
  token = crypto.randomUUID();
  localStorage.setItem('su_token', token);
}
// Kişisel linkle gelinen odada, o linkteki kimlik geçerli
const tokenFor = (room) => localStorage.getItem('su_token_' + room) ?? token;

let code = null;
let state = null;
let channel = null;
let loadSeq = 0;

async function rpc(fn, args) {
  const { data, error } = await db.rpc(fn, { ...args, p_token: tokenFor(args.p_code) });
  if (error) throw new Error(ERRORS[error.message] || 'Bağlantı kurulamadı. Tekrar dene.');
  return data;
}

let toastTimer;
function toast(text) {
  $('toast').textContent = text;
  $('toast').hidePopover?.(); // yeniden açınca pencerelerin üstüne çıkar
  $('toast').showPopover?.();
  $('toast').style.opacity = 1;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').style.opacity = 0; }, 3500);
}

function show(id, message) {
  for (const view of ['message', 'entry', 'room']) $(view).hidden = view !== id;
  if (message) $('message').textContent = message;
}

// ---------- Oda ----------

function route() {
  if (channel) db.removeChannel(channel);
  channel = state = null;
  $('friends').replaceChildren();
  const [, room, personal] = location.hash.match(/^#\/room\/([\w-]+)(?:\/([0-9a-f-]{36}))?$/) ?? [];
  code = room ?? null;
  if (personal) {
    localStorage.setItem('su_token_' + room, personal);
    history.replaceState(null, '', '#/room/' + room); // gizli kimlik adres çubuğunda kalmasın
  }
  loadSeq++;
  if (!db) return show('message', 'Kurulum eksik: config.js içine Supabase bilgilerini yaz.');
  if (!code) return showEntry();

  show('message', 'Yükleniyor…');
  // Kanal yalnızca "bir şey değişti" der. Veri hep get_room'dan gelir, sahte mesajla değiştirilemez.
  const ch = channel = db.channel('room:' + code)
    .on('broadcast', { event: 'changed' }, load)
    .subscribe((status) => {
      if (ch !== channel) return; // eski odanın kapanış mesajı
      $('offline').hidden = status === 'SUBSCRIBED';
      if (status === 'SUBSCRIBED') load();
    });
  load();
}

async function load() {
  if (!code) return;
  const seq = ++loadSeq;
  let data;
  try {
    data = await rpc('get_room', { p_code: code });
  } catch (e) {
    if (seq === loadSeq && !state) show('message', e.message);
    return;
  }
  if (seq !== loadSeq) return; // daha yeni bir istek var
  if (!data) return leave(ERRORS.no_room);
  const before = state;
  state = data;
  if (!data.me) {
    if ($('entry').hidden) showEntry();
    return;
  }
  localStorage.setItem('su_last_room', code);
  render();
  renderDays();
  show('room');
  if (!before) syncPush().catch(() => {}); // izin zaten varsa bu odaya bağla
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
  if (localStorage.getItem('su_last_room') === code) localStorage.removeItem('su_last_room');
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

const percent = (m) => Math.round((m.total / m.goal) * 100);
const amount = (m) => `${m.total.toLocaleString('tr')} / ${m.goal.toLocaleString('tr')} ml`;

function render() {
  const me = state.members.find((m) => m.id === state.me);
  $('today').textContent = dayLabel(state.today);
  $('delete').hidden = !state.founder;
  $('mine').dataset.color = me.color;
  $('my-name').textContent = me.name;
  $('my-streak').textContent = me.streak ? `Seri: ${me.streak} gün` : '';
  $('room-streak').textContent = state.streak ? `Ortak seri: ${state.streak} gün` : '';
  $('my-percent').textContent = `%${percent(me)}`;
  $('my-total').textContent = amount(me);
  $('my-left').textContent = me.total >= me.goal
    ? 'Rozet senin!'
    : `Hedefe ${(me.goal - me.total).toLocaleString('tr')} ml kaldı`;
  showAnimal($('my-animal'), me);
  $('undo').disabled = me.total === 0;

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
      $('friends').append(li);
    }
    li.dataset.color = m.color;
    li.querySelector('[data-name]').textContent = m.name;
    li.querySelector('[data-total]').textContent = `${amount(m)}, %${percent(m)}${m.streak ? `, seri ${m.streak} gün` : ''}`;
    showAnimal(li.querySelector('[data-animal]'), m);
    li.querySelector('[data-nudge]').setAttribute('aria-label', `Dürt: ${m.name}`);
  }
}

function row(left, right) {
  const el = $('day-row').content.firstElementChild.cloneNode(true);
  el.querySelector('dt').textContent = left;
  el.querySelector('dd').textContent = right;
  return el;
}

function renderDays() {
  $('no-feed').hidden = state.feed.length > 0;
  $('feed').hidden = state.feed.length === 0;
  $('feed').replaceChildren(...state.feed.map((d) => {
    const el = row(`${new Date(d.at).toLocaleTimeString('tr', { hour: '2-digit', minute: '2-digit' })} ${d.name}`,
      `${d.ml.toLocaleString('tr')} ml`);
    const heart = $('heart').content.firstElementChild.cloneNode(true);
    heart.disabled = d.mine || d.cheered;
    heart.dataset.on = d.cheers.length > 0;
    heart.querySelector('span').textContent = d.cheers.length || '';
    heart.setAttribute('aria-label', d.cheers.length ? `Kalp gönderenler: ${d.cheers.join(', ')}` : `Kalp gönder: ${d.name}`);
    heart.style.visibility = d.mine && !d.cheers.length ? 'hidden' : '';
    heart.onclick = () => act(heart, 'send_cheer', { p_drink: d.id });
    el.append(heart);
    return el;
  }));
  $('no-days').hidden = state.days.length > 0;
  $('days').replaceChildren(...state.days.map(({ day, gold, members }) => {
    const most = Math.max(...members.map((m) => m.total));
    const li = $('day').content.firstElementChild.cloneNode(true);
    li.querySelector('h3').textContent = dayLabel(day);
    li.querySelector('dl').append(...members.map((m) => {
      const el = row(m.name, `${m.total.toLocaleString('tr')} ml, %${percent(m)}`);
      el.dataset.color = m.color;
      el.prepend(badge(dowOf(day), m.total < m.goal ? 'off' : gold ? 'gold' : 'on'));
      if (members.length > 1 && m.total === most) el.querySelector('dt').append($('crown').content.cloneNode(true));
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
  button.disabled = true;
  try {
    await rpc(fn, { p_code: code, ...args });
    channel?.send({ type: 'broadcast', event: 'changed', payload: {} });
    if (done) toast(done);
  } catch (e) {
    toast(e.message);
  }
  button.disabled = false;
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
  $('cup').textContent = `+${ml} ml`;
  $('other').classList.toggle('col-span-2', !ml);
}
renderCup();
$('other').onclick = () => {
  $('cup-ml').value = localStorage.getItem('su_cup') || '';
  $('cup-dialog').showModal();
};
$('cup-form').onsubmit = (e) => {
  if (e.submitter?.value === 'cancel') return;
  localStorage.setItem('su_cup', Number($('cup-ml').value));
  renderCup();
  act($('other'), 'add_water', { p_ml: Number($('cup-ml').value) });
};

// ---------- Rozetlerim ----------

$('badges').onclick = () => {
  const me = state.members.find((m) => m.id === state.me);
  $('badge-list').dataset.color = me.color;
  $('badge-list').replaceChildren(...[1, 2, 3, 4, 5, 6, 0].map((dow) => {
    const { n = 0, gold = 0 } = state.badges[dow] ?? {};
    const li = $('badge-item').content.firstElementChild.cloneNode(true);
    li.prepend(badge(dow, gold ? 'gold' : n ? 'on' : 'off'));
    li.querySelector('[data-name]').textContent = ANIMALS[dow].name;
    li.querySelector('[data-count]').textContent = n ? `x${n}${gold ? `, ${gold} altın` : ''}` : 'Henüz yok';
    return li;
  }));
  for (const li of document.querySelectorAll('[data-streak]')) {
    const won = state.best >= Number(li.dataset.streak);
    li.classList.toggle('won', won);
    li.querySelector('[data-state]').textContent = won ? 'Kazanıldı' : `En iyi: ${state.best}`;
  }
  $('badges-dialog').showModal();
};

// ---------- Bilgilerim ----------

$('edit').onclick = () => {
  const me = state.members.find((m) => m.id === state.me);
  $('edit-name').value = me.name;
  $('edit-goal').value = me.goal;
  $('edit-form').elements.color.value = me.color;
  $('edit-dialog').showModal();
};
$('edit-form').onsubmit = (e) => {
  if (e.submitter?.value === 'cancel') return;
  const name = $('edit-name').value.trim();
  if (!name) {
    e.preventDefault();
    return toast('Adını yaz.');
  }
  localStorage.setItem('su_name', name);
  act($('edit'), 'update_member',
    { p_name: name, p_goal: Number($('edit-goal').value), p_color: $('edit-form').elements.color.value }, 'Kaydedildi.');
};

// ---------- Dürtme ----------

let nudgeTo;
function openNudge(id) {
  nudgeTo = id;
  $('nudge-title').textContent = `${state.members.find((m) => m.id === id).name} dürtülsün mü?`;
  $('nudge-text').value = '';
  $('nudge-dialog').showModal();
}
for (const b of document.querySelectorAll('[data-message]')) {
  b.onclick = () => { $('nudge-text').value = b.textContent; };
}
$('nudge-form').onsubmit = (e) => {
  if (e.submitter?.value === 'cancel') return;
  const friend = $('friends').querySelector(`[data-id="${nudgeTo}"]`);
  act(friend.querySelector('[data-nudge]'), 'send_nudge', { p_to: nudgeTo, p_message: $('nudge-text').value },
    `${friend.querySelector('[data-name]').textContent} dürtüldü.`);
};

$('undo').onclick = () => act($('undo'), 'undo_water', {});

$('settings').onclick = () => $('settings-dialog').showModal();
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
    await rpc(fn, { p_code: code });
    channel?.send({ type: 'broadcast', event: 'changed', payload: {} });
    leave(text);
  } catch (e) {
    toast(e.message);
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

$('personal').onclick = async () => {
  try {
    await navigator.clipboard.writeText(`${location.origin}${location.pathname}#/room/${code}/${tokenFor(code)}`);
    toast('Kişisel linkin kopyalandı.');
  } catch {
    toast('Link kopyalanamadı. Tekrar dene.');
  }
};

// ---------- Oda kur / katıl ----------

$('link-form').onsubmit = (e) => {
  e.preventDefault();
  const hash = $('link').value.match(/#\/room\/[\w-]+(\/[0-9a-f-]{36})?/)?.[0];
  if (!hash) return toast('Bu bir SipSync linki değil.');
  $('link').value = '';
  if (hash === location.hash) return toast('Zaten bu odanın katılma sayfasındasın.');
  location.hash = hash;
};

function showEntry() {
  $('entry-title').textContent = code ? 'Odaya katıl' : 'Suyu birlikte için';
  $('entry-text').textContent = code
    ? `Odadakiler: ${state.members.map((m) => m.name).join(', ')}`
    : 'Bir oda kur, linkini arkadaşına gönder. Üyelik yok, kim ne kadar içti anında görün.';
  $('entry-submit').textContent = code ? 'Katıl' : 'Oda oluştur';
  $('name').value = localStorage.getItem('su_name') || '';
  const last = localStorage.getItem('su_last_room');
  $('last-room').hidden = Boolean(code) || !last;
  $('last-room').href = '#/room/' + last;
  show('entry');
}

$('unit').onchange = () => {
  const toGlass = $('unit').value === '200';
  $('goal').placeholder = toGlass ? '12,5' : '2500';
  if ($('goal').value) $('goal').value = toGlass ? $('goal').value / 200 : $('goal').value * 200;
};

$('entry-form').onsubmit = async (e) => {
  e.preventDefault();
  const name = $('name').value.trim();
  const goal = $('goal').value ? Math.round($('goal').value * $('unit').value) : 2500;
  if (!name) return toast('Adını yaz.');
  if (goal < 250 || goal > 10000) return toast('Hedef 250 ile 10.000 ml arasında olmalı.');
  localStorage.setItem('su_name', name);
  const args = { p_name: name, p_goal: goal, p_tz: Intl.DateTimeFormat().resolvedOptions().timeZone };
  if (code) return act($('entry-submit'), 'join_room', args);
  $('entry-submit').disabled = true;
  try {
    location.hash = '#/room/' + (await rpc('create_room', args));
  } catch (err) {
    toast(err.message);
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
$('quiet-from').value = localStorage.getItem('su_quiet_from') || '23:00';
$('quiet-to').value = localStorage.getItem('su_quiet_to') || '08:00';
$('quiet-times').hidden = !$('quiet').checked;
for (const id of ['quiet', 'quiet-from', 'quiet-to']) {
  $(id).onchange = () => {
    $('quiet-times').hidden = !$('quiet').checked;
    localStorage.setItem('su_quiet', $('quiet').checked ? '1' : '0');
    localStorage.setItem('su_quiet_from', $('quiet-from').value);
    localStorage.setItem('su_quiet_to', $('quiet-to').value);
    syncPush().catch(() => toast('Sessiz saatler kaydedilemedi. Tekrar dene.'));
  };
}

async function remind(title, text) {
  $('alert-title').textContent = title;
  $('alert-text').textContent = text;
  if (!$('alert').open) $('alert').showModal();
  if (isQuiet()) return; // gece gelen dürtme sessizce ekranda bekler
  beep();
  if (!pushOn && !document.hasFocus() && window.Notification?.permission === 'granted') {
    // Android'de new Notification() çalışmaz, service worker şart
    const reg = await navigator.serviceWorker.ready;
    reg.showNotification(title, { body: text, icon: 'icons/icon-192.png', tag: 'su', renotify: true });
  }
}

// Bu cihazı sunucuya kaydeder: dürtme ve hatırlatma uygulama kapalıyken de gelir
let pushOn = false;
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
    p_every: Number($('interval').value) || null,
    p_quiet_from: $('quiet').checked ? $('quiet-from').value : null,
    p_quiet_to: $('quiet').checked ? $('quiet-to').value : null,
  });
  pushOn = true;
  reminderNote();
}

$('push').onclick = async () => {
  $('push').disabled = true;
  try {
    await Notification.requestPermission();
    await syncPush();
    if (pushOn) toast('Bildirimler açıldı.');
  } catch {
    toast('Bildirimler açılamadı. Tekrar dene.');
  }
  $('push').disabled = false;
  reminderNote();
};

function reminderNote() {
  $('push').hidden = pushOn || !window.PushManager || Notification.permission === 'denied';
  $('reminder-note').textContent = pushOn ? 'Dürtme ve hatırlatma telefon kilitliyken de gelir.'
    : !window.PushManager ? 'Bildirim için aşağıdan kişisel linkini kopyala, siteyi ana ekrana ekle ve linki açılan uygulamaya yapıştır.'
    : Notification.permission === 'denied' ? 'Bildirim izni kapalı. Tarayıcı ayarlarından açabilirsin. Şimdilik yalnızca sayfa açıkken uyarırım.'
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

function checkReminder() {
  if (!Number(localStorage.getItem('su_interval')) || !state?.me || isQuiet() || Date.now() < Number(localStorage.getItem('su_next'))) return;
  restartReminder();
  const me = state.members.find((m) => m.id === state.me);
  if (me.total >= me.goal) return;
  remind('Su içme zamanı', 'Bir bardak su iç, sonra kaldığın yerden devam et.');
}
setInterval(checkReminder, 10000);

// Yedek yenileme: kaçan canlı mesajlar ve gece yarısı sıfırlaması için
setInterval(() => { if (!document.hidden) load(); }, 30000);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  load();
  checkReminder();
});

navigator.serviceWorker?.register('sw.js');
addEventListener('hashchange', route);
// Ana ekrandan açılınca doğrudan son odaya gir
const installed = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
const lastRoom = localStorage.getItem('su_last_room');
if (installed && lastRoom && !location.hash) history.replaceState(null, '', '#/room/' + lastRoom);
route();
