'use strict';
// Yönetici paneli. Yalnızca toplamları gösterir; yetkiyi sunucu denetler (get_stats), sayfanın kendisinde veri yok.
// Uygulamada açık olan oturum kullanılır, burada ayrıca şifre istenmez.
const $ = (id) => document.getElementById(id), { url, key } = window.SU_CONFIG, token = localStorage.getItem('su_token');
const el = (tag, cls, text) => Object.assign(document.createElement(tag), { className: cls ?? '', textContent: text ?? '' });
const num = (n) => Number(n ?? 0).toLocaleString('tr');
const rate = (part, all) => (all ? `%${Math.round((part / all) * 100)}` : 'Henüz yok');
const date = (day) => new Date(day + 'T12:00').toLocaleDateString('tr', { day: 'numeric', month: 'short' });

function card(title, note, cls = '') {
  const box = el('section', 'kart ' + cls);
  box.append(el('h2', '', title));
  if (note) box.append(el('p', 'not', note));
  $('panel').append(box);
  return box;
}
function figure(value, label, note) {
  const box = el('section', 'kart sayi');
  box.append(el('b', '', value), el('span', '', label), el('p', 'not', note));
  $('panel').append(box);
}
function bars(box, days, field, unit) {
  const top = Math.max(1, ...days.map((d) => d[field])), plot = el('div', 'sutunlar'), read = el('p', 'okunan'), ends = el('div', 'uclar');
  const tell = (d) => { read.textContent = `${date(d.day)}: ${num(d[field])} ${unit}`; };
  for (const d of days) {
    const col = el('div'), bar = el('i');
    bar.style.height = `${(d[field] / top) * 100}%`;
    col.tabIndex = 0;
    col.setAttribute('role', 'img');
    col.setAttribute('aria-label', `${date(d.day)}: ${num(d[field])} ${unit}`);
    col.onpointerenter = col.onfocus = () => tell(d);
    col.append(bar);
    plot.append(col);
  }
  ends.append(el('span', '', date(days[0].day)), el('span', '', `En yüksek ${num(top)}`), el('span', '', 'Bugün'));
  box.append(plot, ends, read);
  tell(days.at(-1));
}
function rows(box, list) {
  const wrap = el('div', 'satirlar');
  for (const [label, part, all] of list) {
    const row = el('div', 'satir'), line = el('div', 'cizgi'), fill = el('i');
    fill.style.width = `${all ? Math.min(100, (part / all) * 100) : 0}%`;
    line.append(fill);
    row.append(el('span', '', label), el('span', '', `${rate(part, all)} (${num(part)} / ${num(all)})`), line);
    wrap.append(row);
  }
  box.append(wrap);
}
function table(box, head, body) {
  const t = el('table'), tr = (cells, tag) => {
    const r = el('tr');
    r.append(...cells.map((c) => el(tag, '', c)));
    return r;
  };
  t.append(tr(head, 'th'), ...body.map((r) => tr(r, 'td')));
  box.append(t);
}

function draw(s) {
  const c = s.counts;
  figure(num(s.dau), 'bugün aktif', 'Bugün su ekleyen');
  figure(num(s.wau), 'haftalık aktif', 'Son 7 gün');
  figure(num(s.mau), 'aylık aktif', 'Son 30 gün');
  figure(rate(s.drank, s.users), 'ilk suyunu ekledi', `${num(s.drank)} / ${num(s.users)} hesap`);

  bars(card('Günlük aktif kişi', 'Son 30 gün, o gün su ekleyenler'), s.days, 'active', 'kişi');
  bars(card('Yeni hesaplar', 'Son 30 gün'), s.days, 'new', 'hesap');

  const back = card('Geri dönenler', 'Kayıttan o kadar gün sonra ya da daha geç su ekleyenler. Yalnızca üstünden o kadar gün geçmiş hesaplar sayılır. Arkadaşlı: ilk gün odasında başka biri vardı.', 'genis');
  const cell = (part, all) => (all ? `${rate(part, all)} (${part}/${all})` : 'Henüz yok');
  table(back, ['', 'Herkes', 'Arkadaşlı', 'Tek başına'], s.back.map((b) => [`${b.n}. gün`, cell(b.all_back, b.all), cell(b.friends_back, b.friends), cell(b.all_back - b.friends_back, b.all - b.friends)]));
  if (s.users < 100) back.append(el('p', 'not', 'Hesap sayısı henüz az: birkaç kişi yüzdeleri çok değiştirir.'));

  rows(card('Odalar', `${num(s.rooms)} oda, ${num(s.rooms_new)} tanesi son 30 günde. Ortalama ${num(s.room_size)} kişi.`), [['Tek kişilik odalar', s.rooms_solo, s.rooms]]);
  const open = (c.ac_ios ?? 0) + (c.ac_android ?? 0) + (c.ac_web ?? 0);
  rows(card('Nereden giriliyor', 'Son 30 gün, cihaz başına günde bir sayılır. 1.1 ve öncesi iPhone sürümleri sayılmaz.'),
    [['iPhone uygulaması', c.ac_ios ?? 0, open], ['Android', c.ac_android ?? 0, open], ['Diğer web', c.ac_web ?? 0, open]]);

  rows(card('Davetler', 'Son 30 gün. Eski iPhone sürümünden katılanlar açılışa sayılmadığı için oran biraz yüksek çıkabilir.'),
    [['Linki açıp katılan', s.joined, c.davet_ac ?? 0]]);
  rows(card('Dürtmeler', 'Son 30 gün. Karşılık: bir saat içinde su eklendi.'), [['Karşılık bulan', c.durtme_ise ?? 0, c.durtme ?? 0]]);
  rows(card('Birlikte su molası', `Son 30 gün, ${num(c.mola)} davet`), [['Kabul edilen', c.mola_kabul ?? 0, c.mola ?? 0], ['Tamamlanan', c.mola_tamam ?? 0, c.mola ?? 0]]);
  table(card('Paylaşımlar', 'Son 30 gün'), ['', 'Adet'], [['Haftalık hatıra', num(c.hatira_paylas)], ['Altın gün', num(c.altin_paylas)]]);

  const all = card('Gün gün sayılar', '', 'genis'), details = el('details');
  details.append(el('summary', '', 'Tabloyu aç'));
  table(details, ['Gün', 'Aktif', 'Yeni hesap'], [...s.days].reverse().map((d) => [date(d.day), num(d.active), num(d.new)]));
  all.append(details);
  $('durum').textContent = `${s.since ? `Sayaçlar ${date(s.since)} tarihinde başladı. ` : ''}İsim, mesaj, kilo ve içilen miktar burada yoktur.`;
  $('panel').hidden = false;
}

supabase.createClient(url, key, { auth: { persistSession: false } }).rpc('get_stats', { p_token: token ?? crypto.randomUUID() }).then(({ data, error }) => {
  if (error) $('durum').textContent = 'Sayılar alınamadı. Sayfayı yenile.';
  else if (data) draw(data);
  else {
    const link = el('a', '', 'Uygulamada yönetici hesabınla giriş yap');
    link.href = 'app';
    $('durum').replaceChildren('Bu sayfayı yalnızca yönetici açabilir. ', link, ', sonra buraya dön.');
  }
});
