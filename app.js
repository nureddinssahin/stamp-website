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

let code = null;
let state = null;
let channel = null;
let loadSeq = 0;

async function rpc(fn, args) {
  const { data, error } = await db.rpc(fn, { ...args, p_token: token });
  if (error) throw new Error(ERRORS[error.message] || 'Bağlantı kurulamadı. Tekrar dene.');
  return data;
}

let toastTimer;
function toast(text) {
  $('toast').textContent = text;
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
  code = location.hash.match(/^#\/room\/([\w-]+)$/)?.[1] ?? null;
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
  if (before?.today === data.today) {
    for (const m of data.members) {
      const old = before.members.find((x) => x.id === m.id);
      if (old && old.total < old.goal && m.total >= m.goal) celebrate(m);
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
  $('my-water').style.transform = `translateY(${100 - Math.min(percent(me), 100)}%)`;
  $('undo').disabled = me.total === 0;

  const friends = state.members.filter((m) => m !== me);
  $('alone').hidden = friends.length > 0;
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
    li.querySelector('[data-bar]').style.transform = `scaleX(${Math.min(percent(m), 100) / 100})`;
    const bar = li.querySelector('[role=progressbar]');
    bar.setAttribute('aria-valuenow', Math.min(percent(m), 100));
    bar.setAttribute('aria-label', `${m.name} ilerlemesi`);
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
  $('feed').replaceChildren(...state.feed.map((d) => row(
    `${new Date(d.at).toLocaleTimeString('tr', { hour: '2-digit', minute: '2-digit' })} ${d.name}`,
    `${d.ml.toLocaleString('tr')} ml`)));
  $('no-days').hidden = state.days.length > 0;
  $('days').replaceChildren(...state.days.map(({ day, members }) => {
    const li = $('day').content.firstElementChild.cloneNode(true);
    li.querySelector('h3').textContent = dayLabel(day);
    li.querySelector('dl').append(...members.map((m) =>
      row(m.name, `${m.total.toLocaleString('tr')} ml, %${percent(m)}`)));
    return li;
  }));
}

function celebrate(m) {
  toast(m.id === state.me ? 'Bugünkü hedefini tamamladın!' : `${m.name} bugünkü hedefini tamamladı!`);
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

$('delete').onclick = () => $('delete-dialog').showModal();
$('delete-confirm').onclick = async () => {
  try {
    await rpc('delete_room', { p_code: code });
    channel?.send({ type: 'broadcast', event: 'changed', payload: {} });
    leave('Oda silindi.');
  } catch (e) {
    toast(e.message);
  }
};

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
  };
}

async function remind(title, text) {
  $('alert-title').textContent = title;
  $('alert-text').textContent = text;
  if (!$('alert').open) $('alert').showModal();
  if (isQuiet()) return; // gece gelen dürtme sessizce ekranda bekler
  beep();
  if (!document.hasFocus() && window.Notification?.permission === 'granted') {
    // Android'de new Notification() çalışmaz, service worker şart
    const reg = await navigator.serviceWorker.ready;
    reg.showNotification(title, { body: text, icon: 'icons/icon-192.png', tag: 'su', renotify: true });
  }
}

function reminderNote() {
  const base = 'Hatırlatma bu sayfa açıkken çalışır. ';
  $('reminder-note').textContent = $('interval').value === '0' ? base
    : !window.Notification ? base + 'iPhone’da bildirim için sayfayı ana ekrana ekle. Site içi uyarı yine çalışır.'
    : Notification.permission === 'granted' ? base + 'Bildirimler açık.'
    : base + 'Bildirim izni yok, yalnızca site içinde uyarırım.';
}

$('interval').value = localStorage.getItem('su_interval') || '0';
$('interval').onchange = async () => {
  const minutes = Number($('interval').value);
  localStorage.setItem('su_interval', minutes);
  localStorage.setItem('su_next', Date.now() + minutes * 60000);
  if (minutes && window.Notification?.permission === 'default') await Notification.requestPermission();
  reminderNote();
};
reminderNote();

function checkReminder() {
  const minutes = Number(localStorage.getItem('su_interval'));
  if (!minutes || !state?.me || isQuiet() || Date.now() < Number(localStorage.getItem('su_next'))) return;
  localStorage.setItem('su_next', Date.now() + minutes * 60000);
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
route();
