'use strict';
// Halfino yönetici paneli. Yetkiyi sunucu denetler (halfy_panel), sayfanın kendisinde veri yok.
// Oyunda hesap olmadığı için panel cihazı tanır: burada rastgele bir anahtar üretilir, yönetici özetini bir kez veritabanına ekler.
const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => Object.assign(document.createElement(tag), { className: cls ?? '', textContent: text ?? '' });
const num = (n) => Number(n ?? 0).toLocaleString('tr');
const rate = (part, all) => (all ? `%${Math.round((part / all) * 100)}` : 'Henüz yok');
const date = (day) => new Date(day.length > 10 ? day : day + 'T12:00').toLocaleDateString('tr', { day: 'numeric', month: 'short' });
const hex = (bytes) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
const key = localStorage.halfinoYonetim ??= hex(crypto.getRandomValues(new Uint8Array(32)));

async function rpc(name, args) {
  const res = await fetch('https://xpydmvvkwuqddzcqdxtb.supabase.co/rest/v1/rpc/' + name, {
    method: 'POST', headers: { 'content-type': 'application/json', apikey: 'sb_publishable_M-15n3X7DHyiKBkvg7k3yw_sIlZ_lOL' }, body: JSON.stringify(args),
  });
  if (!res.ok) throw new Error(name + ' ' + res.status);
  return res.json();
}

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
function names(box, list, empty, acts) {
  if (!list.length) return box.append(el('p', 'not', empty));
  const ul = el('ul', 'adlar');
  for (const x of list) {
    const li = el('li'), who = el('span', '', x.name);
    if (x.note) who.append(el('small', '', x.note));
    li.append(who);
    for (const [label, act, cls] of acts) {
      const b = el('button', cls, label);
      b.type = 'button';
      b.setAttribute('aria-label', `${x.name}: ${label}`);
      b.onclick = async () => {
        li.querySelectorAll('button').forEach((k) => { k.disabled = true; });
        try {
          if (!await rpc('halfy_panel_name', { p_key: key, p_name: x.name, p_act: act })) throw new Error(act);
          await load();
        } catch {
          li.querySelectorAll('button').forEach((k) => { k.disabled = false; });
          $('durum').textContent = `"${x.name}" için işlem yapılamadı. Tekrar dene.`;
        }
      };
      li.append(b);
    }
    ul.append(li);
  }
  box.append(ul);
}

function draw(s) {
  const c = s.counts, today = s.days.at(-1), week = s.days.slice(-7), sum = (list, field) => list.reduce((a, d) => a + d[field], 0);
  $('panel').replaceChildren();
  figure(num(today.active), 'bugün açan', 'Cihaz başına günde bir');
  figure(num(Math.round(sum(week, 'active') / 7)), 'günlük ortalama', 'Son 7 gün');
  figure(num(sum(s.days, 'new')), 'yeni oyuncu', 'Son 30 gün');
  figure(num(s.names), 'kullanıcı adı', 'Alınmış ve görünen');

  names(card('Bildirilen adlar', '3 oyuncu bildirince ad kendiliğinden gizlenir. Gizlenen adın sahibi hazır adla görünür, başka ad seçebilir.', 'genis'),
    s.flagged.map((x) => ({ name: x.name, note: `${num(x.count)} bildirim, son ${date(x.last)}` })), 'Bekleyen bildirim yok.', [['Sorun yok', 'temiz'], ['Gizle', 'gizle', 'ana']]);

  bars(card('Oyunu açanlar', 'Son 30 gün'), s.days, 'active', 'cihaz');
  bars(card('Yeni oyuncular', 'Son 30 gün'), s.days, 'new', 'cihaz');

  rows(card('Geri dönenler', 'Başından beri. O kadar gün sonra ya da daha geç oyunu yeniden açanlar.'), s.back.map((b) => [`${b.n}. gün`, b.back, b.all]));
  const open = (c.ac_ios ?? 0) + (c.ac_web ?? 0);
  rows(card('Nereden giriliyor', 'Son 30 gün'), [['iPhone uygulaması', c.ac_ios ?? 0, open], ['Web', c.ac_web ?? 0, open]]);

  rows(card('Ne oynanıyor', 'Son 30 gün. Oyunu açanların kaçı o gün bunu oynadı.'),
    [['Macera', 'm_macera'], ['Hassas Tartı', 'm_tarti'], ['Canlı düello', 'm_canli'], ['Miras', 'm_miras'], ['Günün şekli', 'm_gunluk'], ['Aynı telefonda ikili', 'm_ikili'], ['Turnuva', 'm_turnuva'], ['Meydan okuma', 'm_meydan']]
      .map(([label, name]) => [label, c[name] ?? 0, open]).sort((a, b) => b[1] - a[1]));
  const games = (c.mac_rakip ?? 0) + (c.mac_oda ?? 0) + (c.mac_bilgisayar ?? 0);
  rows(card('Çevrimiçi maçlar', `Son 30 günde başlayanlar. Dünya sıralamasında ${num(s.players)} oyuncu, sayılan ${num(s.wins)} maç var.`),
    [['Gerçek rakiple', c.mac_rakip ?? 0, games], ['Arkadaş odası', c.mac_oda ?? 0, games], ['Rakip yoktu, bilgisayarla', c.mac_bilgisayar ?? 0, games]]);

  names(card('Son alınan adlar', 'En yeni 100 ad'), s.recent.map((x) => ({ name: x.name, note: date(x.day) })), 'Henüz ad alan yok.', [['Gizle', 'gizle']]);
  names(card('Gizlenen adlar', 'Bu adları kimse alamaz.'), s.hidden.map((name) => ({ name })), 'Gizlenen ad yok.', [['Gizlemeyi kaldır', 'ac']]);

  $('durum').textContent = s.since ? `Sayaçlar ${date(s.since)} tarihinde başladı. İnternetsiz açılışlar sayılmaz.` : 'Sayaçlara henüz kayıt düşmedi.';
  $('panel').hidden = false;
}

async function pair() {
  const sql = `insert into public.halfy_admins (key) values ('${hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key)))}') on conflict do nothing;`;
  $('durum').textContent = 'Bu cihaz henüz yönetici değil.';
  $('panel').replaceChildren();
  const box = card('Yönetici sen misin?', 'Halfino’nun Supabase sayfasında SQL Editor’ü aç, bu satırı çalıştır, sonra bu sayfayı yenile. Her cihaz için bir kez yapılır.', 'genis'), code = el('p', 'kod', sql), copy = el('button', 'ana', 'Satırı kopyala');
  copy.type = 'button';
  copy.onclick = async () => { try { await navigator.clipboard.writeText(sql); copy.textContent = 'Kopyalandı'; } catch { copy.textContent = 'Kopyalanamadı, satırı elle seç'; } };
  box.append(code, copy);
  $('panel').hidden = false;
}

async function load() {
  const s = await rpc('halfy_panel', { p_key: key });
  if (s) draw(s); else await pair();
}
load().catch(() => { $('durum').textContent = 'Bilgiler alınamadı. Sayfayı yenile.'; });
