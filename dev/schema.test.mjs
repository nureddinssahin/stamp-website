import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { openDb } from './db.mjs';

const TZ = 'Europe/Istanbul';
const PASS = 'gizli-sifre';

// Hesap sistemi gelmeden önceki iki kullanıcı: aynı odada, biri dün altın rozet günü yaşamış
const OLD_A = crypto.randomUUID(), OLD_B = crypto.randomUUID(), OLD_B2 = crypto.randomUUID();
let oldRoom, live; // live: 009'dan önce, yayındaki sitenin çağrılarıyla oluşmuş hesaplar
const { db, rpc } = await openDb({ '008_hesaplar.sql': async (db, rpc) => {
  const join = { p_goal: 500, p_tz: TZ };
  oldRoom = await rpc('create_room', { ...join, p_name: 'Eski Ayşe', p_token: OLD_A });
  await rpc('join_room', { ...join, p_code: oldRoom, p_name: 'Eski Barış', p_token: OLD_B });
  for (const t of [OLD_A, OLD_B]) await rpc('add_water', { p_code: oldRoom, p_token: t, p_ml: 500 });
  await rpc('save_push', { p_code: oldRoom, p_token: OLD_A, p_endpoint: 'https://fcm.googleapis.com/fcm/send/old',
    p_p256dh: 'k', p_auth: 'a', p_every: 60, p_quiet_from: null, p_quiet_to: null });
  await db.exec(`reset role; update drinks set day = day - 1;
    update members set created_at = created_at - interval '1 day'; set role anon`);
  await rpc('join_room', { ...join, p_code: oldRoom, p_name: 'Barış Safari', p_token: OLD_B2 });
  await rpc('add_water', { p_code: oldRoom, p_token: OLD_B2, p_ml: 200 });
}, '009_gelistirmeler.sql': async (db, rpc) => {
  const [a, b] = [crypto.randomUUID(), crypto.randomUUID()];
  for (const [u, t] of [['canliA', a], ['canliB', b]]) await rpc('register', { p_username: u, p_password: PASS, p_tz: TZ, p_token: t });
  const code = await rpc('create_room', { p_token: a });
  await rpc('join_room', { p_code: code, p_token: b });
  for (const t of [a, a, b, b]) await rpc('add_water', { p_code: code, p_token: t, p_ml: 1500 });
  await db.exec(`reset role; update drinks set day = day - 1 where account_id in (select account_id from members where room_code = '${code}');
    update members set created_at = created_at - interval '1 day' where room_code = '${code}'; set role anon`);
  await rpc('add_water', { p_code: code, p_token: a, p_ml: 300 });
  await rpc('send_nudge', { p_code: code, p_token: a, p_to: (await rpc('get_room', { p_code: code, p_token: b })).me });
  await rpc('register', { p_username: 'kayikC', p_password: PASS, p_tz: 'X-100', p_token: crypto.randomUUID() });
  live = { a, b, code, room: await rpc('get_room', { p_code: code, p_token: a }), profile: await rpc('get_profile', { p_token: a }) };
} });

const admin = async (sql) => {
  await db.exec('reset role; set role service_role');
  try { return (await db.query(sql)).rows; } finally { await db.exec('reset role; set role anon'); }
};
const root = (sql) => db.exec(`reset role; ${sql}; set role anon`);
const room = (c, t) => rpc('get_room', { p_code: c, p_token: t });
const profile = (t) => rpc('get_profile', { p_token: t });
const login = (u, p, t) => rpc('login', { p_username: u, p_password: p, p_tz: TZ, p_token: t });
const register = (u, t, p = PASS) => rpc('register', { p_username: u, p_password: p, p_tz: TZ, p_token: t });
const changePass = (old, p, t, fresh = crypto.randomUUID()) =>
  rpc('change_password', { p_old: old, p_password: p, p_token: t, p_new: fresh });
const drink = (c, t, ml = 500) => rpc('add_water', { p_code: c, p_token: t, p_ml: ml });
async function user(name, goal = 2000) {
  const t = crypto.randomUUID();
  await register(name, t);
  await rpc('update_profile', { p_goal: goal, p_color: 'mavi', p_token: t });
  return t;
}
async function roomOf(...tokens) {
  const c = await rpc('create_room', { p_token: tokens[0] });
  for (const t of tokens.slice(1)) {
    // Bellekteki saat kaba: katılma sırası (kuruculuk) eşitliğe düşmesin
    await root(`update members set created_at = created_at - interval '1 second' where room_code = '${c}'`);
    await rpc('join_room', { p_code: c, p_token: t });
  }
  return c;
}
// Bir odanın saatini bir gün ileri alır
const nextDay = (c) => root(`update drinks set day = day - 1 where account_id in (select account_id from members where room_code = '${c}');
  update members set created_at = created_at - interval '1 day' where room_code = '${c}'`);

test('taşıma: eski kullanıcı kayıtlarını görür, hesap açınca hepsi kalır', async () => {
  const before = await room(oldRoom, OLD_A);
  assert.deepEqual(before.members.map((m) => m.name), ['Eski Ayşe', 'Eski Barış', 'Barış Safari']);
  assert.equal(before.days[0].gold, true);
  assert.deepEqual([(await profile(OLD_A)).username, (await profile(OLD_A)).oldName], [null, 'Eski Ayşe']);
  await assert.rejects(rpc('create_room', { p_token: OLD_A }), /no_session/); // önce hesap şart
  await register('ayse_yeni', OLD_A);
  const after = await room(oldRoom, OLD_A);
  assert.deepEqual([after.me, after.founder, after.members[0].name], [before.me, true, 'ayse_yeni']);
  assert.equal(after.days[0].members[0].total, 500);
  assert.equal(Object.values((await profile(OLD_A)).badges)[0].gold, 1);
  assert.equal((await admin('select count(*)::int n from public.push_subs'))[0].n, 1);
});

test('taşıma: ikinci cihazdaki eski kayıt girişte aynı hesaba katılır', async () => {
  await register('baris_yeni', OLD_B);
  assert.equal(await login('baris_yeni', PASS, OLD_B2), 'ok');
  const r = await room(oldRoom, OLD_B2);
  assert.deepEqual(r.members.map((m) => [m.name, m.total]), [['ayse_yeni', 0], ['baris_yeni', 200]]);
  assert.equal(r.days[0].gold, true);
});

test('009 yayındaki veriye dokunmaz, yenilenmemiş sayfa çalışmaya devam eder', async () => {
  const { a, b, code: c, room: before, profile: old } = live;
  assert.deepEqual([before.days[0].gold, before.members.map((m) => m.total)], [true, [300, 0]]);
  const { name, undo, blocked, mine, gold, room_day, breaks, ...after } = await room(c, a);
  assert.deepEqual([name, undo, blocked], [null, after.today, []]);
  assert.deepEqual([mine.map((d) => d.ml), gold, room_day], [[300], false, { total: 2, done: 0 }]);
  assert.deepEqual(after.members.map(({ last }) => last?.ml), [300, undefined]);
  assert.deepEqual(breaks, []);
  for (const m of after.members) delete m.last;
  // 010 yalnızca boş 'mix' ve 'kind', 015 'asleep', 019 'nap', 'last' ve 'room_day' ekler
  before.nudges = before.nudge ? [before.nudge] : [];
  for (const m of before.members) Object.assign(m, { mix: null, asleep: false, nap: false });
  for (const d of before.feed) d.kind = null;
  assert.deepEqual(after, before);
  const { week, rooms, ...now } = await profile(a);
  const { rooms: oldRooms, ...was } = old;
  assert.deepEqual(now, was);
  assert.deepEqual(rooms.map(({ name, ...r }) => r), oldRooms);
  assert.equal((await room(c, b)).nudge.from, 'canliA');
  assert.equal((await admin(`select tz from public.accounts where username = 'kayikC'`))[0].tz, TZ);
  const t = crypto.randomUUID();
  assert.equal(await login('canliA', PASS, t), 'ok'); // p_new göndermeyen eski sayfa
  await drink(c, t, 200);
  assert.equal((await room(c, a)).members[0].total, 500);
});

const A = await user('Ayşe'), B = await user('Barış');
const code = await roomOf(A, B);
const totals = async () => Object.fromEntries((await room(code, A)).members.map((m) => [m.name, m.total]));

test('kullanıcı adı tektir, kurallara uymalı', async () => {
  for (const u of ['Ayşe', 'AYŞE', ' ayşe ', 'Ays\u0327e']) await assert.rejects(register(u, crypto.randomUUID()), /taken/, u);
  const t = await user('Irmak');
  for (const u of ['ırmak', 'irmak', 'İRMAK']) await assert.rejects(register(u, crypto.randomUUID()), /taken/, u);
  for (const u of ['ab', 'a b c', '<b>x</b>', 'x'.repeat(21), '', null]) await assert.rejects(register(u, crypto.randomUUID()), /bad_username/, u);
  for (const p of ['kisa', 'x'.repeat(73), null]) await assert.rejects(register('yenibiri', crypto.randomUUID(), p), /bad_password/);
  await assert.rejects(register('baskaad', t), /already/);
  await assert.rejects(register('yenibiri', null));
});

test('giriş: ikinci cihaz aynı kişi olur, yanlış şifre girmez ve kilitlenir', async () => {
  const phone = crypto.randomUUID();
  assert.equal(await login('BARIŞ', PASS, phone), 'ok');
  assert.equal((await room(code, phone)).me, (await room(code, B)).me);
  await user('kurban');
  const thief = crypto.randomUUID();
  assert.equal(await login('yokboyle', PASS, thief), 'bad');
  for (let i = 0; i < 10; i++) assert.equal(await login('kurban', 'yanlis-sifre' + i, thief), 'bad');
  assert.equal(await login('kurban', PASS, thief), 'locked');
  assert.equal(await profile(thief), null);
  await root(`update accounts set failed_at = now() - interval '16 minutes' where username = 'kurban'`);
  assert.equal(await login('kurban', null, thief), 'bad');
  assert.equal(await login('kurban', PASS, thief), 'ok');
});

test('kurtarma kodu ve şifre değiştirme diğer cihazları çıkarır', async () => {
  const t1 = crypto.randomUUID(), t2 = crypto.randomUUID(), t3 = crypto.randomUUID();
  const rec = await register('unutkan', t1);
  assert.match(rec, /^([0-9a-f]{4}-){3}[0-9a-f]{4}$/);
  const reset = (c, p, t) => rpc('reset_password', { p_username: 'unutkan', p_code: c, p_password: p, p_token: t });
  assert.equal((await reset('0000-0000-0000-0000', 'yeni-sifre', t2)).status, 'bad');
  assert.equal((await reset(null, 'yeni-sifre', t2)).status, 'bad');
  const ok = await reset(rec.toUpperCase().replaceAll('-', ' '), 'yeni-sifre', t2);
  assert.equal(ok.status, 'ok');
  assert.equal(await profile(t1), null);
  assert.equal((await profile(t2)).username, 'unutkan');
  assert.equal((await reset(rec, 'yeni-sifre', t3)).status, 'bad'); // eski kod bir kez geçerli
  assert.equal(await login('unutkan', PASS, t3), 'bad');
  assert.equal(await login('unutkan', 'yeni-sifre', t3), 'ok');
  const t4 = crypto.randomUUID();
  assert.equal((await changePass('yeni-sifre', 'ucuncu-sifre', t3, t4)).status, 'ok');
  assert.deepEqual([await profile(t2), await profile(t3)], [null, null]);
  await rpc('logout', { p_endpoint: null, p_token: t4 });
  assert.equal(await profile(t4), null);
});

test('herkes yalnızca kendi suyunu değiştirir', async () => {
  await drink(code, A); await drink(code, A, 200);
  await rpc('undo_water', { p_code: code, p_token: B });
  assert.deepEqual(await totals(), { Ayşe: 700, Barış: 0 });
  await rpc('undo_water', { p_code: code, p_token: A });
  assert.deepEqual(await totals(), { Ayşe: 500, Barış: 0 });
});

test('su bütün odalarda ortaktır', async () => {
  const t = await user('gezgin'), other = await user('komsu');
  const [r1, r2] = [await roomOf(t), await roomOf(other, t)];
  await drink(r1, t, 300);
  const total = async (c) => (await room(c, t)).members.find((m) => m.name === 'gezgin').total;
  assert.deepEqual([await total(r1), await total(r2)], [300, 300]);
  await rpc('undo_water', { p_code: r2, p_token: t });
  assert.equal(await total(r1), 0);
  assert.deepEqual((await profile(t)).rooms, [{ code: r1, name: null, names: [] }, { code: r2, name: null, names: ['komsu'] }]);
});

test('yanlış token ve üye id reddedilir', async () => {
  const id = (await room(code, A)).members[0].id;
  for (const t of [crypto.randomUUID(), id, null]) {
    await assert.rejects(drink(code, t, 200), /not_member/);
    await assert.rejects(rpc('update_profile', { p_goal: 500, p_color: 'mor', p_token: t }), /no_session/);
    await assert.rejects(changePass(PASS, 'abcdefgh', t), /no_session/);
  }
  assert.equal((await room(code, crypto.randomUUID())).me, null);
});

test('tablolara ve iç fonksiyonlara doğrudan erişim yok', async () => {
  for (const sql of ['select * from members', 'select * from rooms', 'select * from accounts', 'select * from sessions',
    'select * from cheers', 'select * from push_keys', 'select * from push_subs', 'select * from sleep_rule', 'update sleep_rule set since = now()', 'update drinks set ml = 1', 'delete from drinks',
    `insert into rooms values ('x')`, `select require_member('${code}', '${A}')`, `select require_account('${A}')`,
    `select set_password('${A}', 'abcdefgh')`, `select open_session('${A}', '${A}', '${A}')`, 'select claim_push()', 'select kick_push()',
    `select init_push_keys('a','b')`, `select two_weeks('${A}')`, `select require_tz('UTC')`, `select check_password(null, 'x')`, `select nextval('drinks_id_seq')`, `select last_drink('${A}')`])
    await assert.rejects(db.query(sql), /permission denied/, sql);
});

test('hesap bilgisi odaya sızmaz', async () => {
  assert.deepEqual(Object.keys((await room(code, B)).members[0]).sort(), ['asleep', 'color', 'goal', 'id', 'last', 'mix', 'name', 'nap', 'streak', 'total']);
  const raw = (await admin('select pass_hash from public.accounts where username is not null'));
  assert.ok(raw.every((r) => r.pass_hash.startsWith('$2a$10$')));
});

test('dürtme yalnızca hedefe gider, dakikada bir, mesajlı', async () => {
  const to = (await room(code, B)).me;
  const nudge = (msg) => rpc('send_nudge', { p_code: code, p_token: A, p_to: to, p_message: msg });
  await assert.rejects(nudge('x'.repeat(61)));
  await nudge('Hadi!');
  const { nudge: n } = await room(code, B);
  assert.deepEqual([n.from, n.message], ['Ayşe', 'Hadi!']);
  assert.equal((await room(code, A)).nudge, null);
  await assert.rejects(nudge('Hadi!'), /too_fast/);
});

test('geçersiz miktar, hedef ve renk reddedilir', async () => {
  for (const ml of [-200, 0, 2001, null]) await assert.rejects(drink(code, A, ml));
  for (const [g, c] of [[1, 'mor'], [500, 'x'], [null, 'mor']])
    await assert.rejects(rpc('update_profile', { p_goal: g, p_color: c, p_token: A }));
});

test('gün geçişi: toplam sıfırlanır, geçmiş kalır, hedef değişince bozulmaz, sonradan katılan görünmez', async () => {
  await nextDay(code);
  assert.deepEqual(await totals(), { Ayşe: 0, Barış: 0 });
  const C = await user('Can');
  await rpc('join_room', { p_code: code, p_token: C });
  await drink(code, B, 200);
  await rpc('update_profile', { p_goal: 500, p_color: 'mor', p_token: A });
  const { today, days, members } = await room(code, A);
  assert.deepEqual([members[0].goal, members[0].color], [500, 'mor']);
  assert.deepEqual(days, [{ day: new Date(Date.parse(today) - 864e5).toISOString().slice(0, 10), gold: false, members: [
    { name: 'Ayşe', color: 'mor', goal: 2000, total: 500 }, { name: 'Barış', color: 'mavi', goal: 2000, total: 0 }] }]);
  assert.deepEqual((await room(code, crypto.randomUUID())).days, []);
});

test('seri ve rozet: kişisel, ortak, bugün henüz tutmadıysa sürer, boş günde kopar', async () => {
  const C = await user('seriC', 500), D = await user('seriD', 500);
  const c = await roomOf(C, D);
  const read = async () => { const r = await room(c, C); return [...r.members.map((m) => m.streak), r.streak]; };
  assert.deepEqual(await read(), [0, 0, 0]);
  await drink(c, C); await drink(c, D, 499);
  assert.deepEqual(await read(), [1, 0, 0]);
  await nextDay(c); await drink(c, C); await drink(c, D);
  assert.deepEqual(await read(), [2, 1, 1]);
  assert.equal((await room(c, A)).feed.length, 0);
  const dow = new Date((await room(c, C)).today).getUTCDay();
  assert.deepEqual((await profile(C)).badges, { [dow]: { n: 1, gold: 1 }, [(dow + 6) % 7]: { n: 1, gold: 0 } });
  await nextDay(c);
  assert.deepEqual(await read(), [2, 1, 1]);
  await nextDay(c);
  assert.deepEqual(await read(), [0, 0, 0]);
  assert.equal((await profile(C)).best, 2); // seri kopsa da kazanılan seri rozeti kalır
  assert.deepEqual((await room(c, C)).days.map((d) => d.gold), [true, false]);
});

test('kalp: başkasının kaydına, bir kez; kendi kaydına ve başka odaya olmaz', async () => {
  const { id } = (await room(code, A)).feed.find((d) => d.name === 'Barış');
  const cheer = (t, c = code) => rpc('send_cheer', { p_code: c, p_token: t, p_drink: id });
  await cheer(A); await cheer(A);
  const seen = (await room(code, B)).feed.find((d) => d.id === id);
  assert.deepEqual([seen.cheers, seen.cheered, seen.mine], [['Ayşe'], false, true]);
  await assert.rejects(cheer(B), /bad_target/);
  const X = await user('yabanci');
  await assert.rejects(cheer(X, await roomOf(X)), /bad_target/);
  await assert.rejects(cheer(X), /not_member/);
  await rpc('undo_water', { p_code: code, p_token: B }); // kalpli kayıt da geri alınabilir
});

test('bildirim: doğru cihaza bir kez, sessiz saatte ve hedef dolunca değil', async () => {
  const P = await user('pushP'), Q = await user('pushQ');
  const c = await roomOf(P, Q);
  const sub = { p_code: c, p_token: Q, p_endpoint: 'https://fcm.googleapis.com/fcm/send/q', p_p256dh: 'k', p_auth: 'a',
    p_every: 60, p_quiet_from: null, p_quiet_to: null };
  const claim = () => admin('select title, body, endpoint, code from public.claim_push()');
  const nudge = async () => {
    await root(`update nudges set created_at = created_at - interval '2 minutes'`);
    await rpc('send_nudge', { p_code: c, p_token: P, p_to: (await room(c, Q)).me, p_message: 'Hadi!' });
  };
  const due = () => root(`update push_subs set next_at = now() - interval '1 minute' where endpoint = '${sub.p_endpoint}'`);
  await claim(); // önceki testlerin dürtmeleri
  for (const bad of ['http://fcm.googleapis.com/x', 'https://evil.com/fcm.googleapis.com/', 'https://fcm.googleapis.com.evil.com/', 'https://evil.com/.push.apple.com/'])
    await assert.rejects(rpc('save_push', { ...sub, p_endpoint: bad }), /check constraint/, bad);
  await assert.rejects(rpc('save_push', { ...sub, p_token: crypto.randomUUID() }), /not_member/);
  await rpc('save_push', sub);
  await nudge();
  assert.deepEqual(await claim(), [{ title: 'pushP seni dürttü', body: 'Hadi!', endpoint: sub.p_endpoint, code: c }]);
  assert.deepEqual(await claim(), []);
  await due();
  await rpc('save_push', sub); // sayfayı açmak sayacı sıfırlamaz
  assert.equal((await claim())[0].title, 'Su içme zamanı');
  await due(); await drink(c, Q, 200);
  assert.deepEqual(await claim(), []); // yeni içti: ertelendi
  await drink(c, Q, 1800); await due();
  assert.deepEqual(await claim(), []); // hedef doldu: sustu
  await rpc('undo_water', { p_code: c, p_token: Q }); await due();
  assert.equal((await claim()).length, 1);
  await rpc('save_push', { ...sub, p_quiet_from: '00:00', p_quiet_to: '23:59:59' });
  await due(); await nudge();
  assert.deepEqual(await claim(), []);
  await rpc('save_push', { ...sub, p_every: null, p_quiet_from: '00:00', p_quiet_to: '24:00' }); // elle kapatılmış cihaz
  await nudge();
  assert.deepEqual(await claim(), []);
  assert.equal((await admin(`select public.is_quiet('00:00', '24:00', 'Europe/Istanbul') q`))[0].q, true);
  await rpc('save_push', { ...sub, p_token: P }); // cihazda başka hesap: eskisine artık gitmez
  assert.equal((await admin(`select count(*)::int n from public.push_subs where endpoint = '${sub.p_endpoint}'`))[0].n, 1);
  await rpc('logout', { p_endpoint: sub.p_endpoint, p_token: P });
  assert.equal((await admin(`select count(*)::int n from public.push_subs where endpoint = '${sub.p_endpoint}'`))[0].n, 0);
  const keys = (n) => admin(`select public.init_push_keys('pub${n}', 'priv${n}') k`);
  await keys(1);
  assert.equal((await keys(2))[0].k.privateKey, 'priv1');
  assert.equal(await rpc('push_key', {}), 'pub1');
});

test('ayrılma: geçmiş ve altın rozet kalır, yetki biter, kuruculuk geçer, aynı kişi dönebilir', async () => {
  const F = await user('ayrilanF', 500), G = await user('kalanG', 500);
  const c = await roomOf(F, G);
  const founderId = (await room(c, F)).me;
  await drink(c, F); await drink(c, G);
  await nextDay(c);
  await drink(c, F);
  const before = await room(c, G);
  assert.equal(before.days[0].gold, true);
  await rpc('leave_room', { p_code: c, p_token: F });
  const after = await room(c, G);
  assert.deepEqual(after.members.map((m) => m.name), ['kalanG']);
  assert.deepEqual(after.feed, []);
  assert.deepEqual(after.days, before.days);
  for (const t of [F, G]) assert.equal(Object.values((await profile(t)).badges).some((b) => b.gold === 1), true);
  assert.equal(after.founder, true);
  assert.equal((await room(c, F)).me, null);
  assert.deepEqual((await profile(F)).rooms, []);
  for (const fn of ['undo_water', 'delete_room', 'leave_room'])
    await assert.rejects(rpc(fn, { p_code: c, p_token: F }), /not_member/);
  await assert.rejects(rpc('send_nudge', { p_code: c, p_token: G, p_to: founderId }), /bad_target/);
  await rpc('join_room', { p_code: c, p_token: F });
  const back = await room(c, F);
  assert.deepEqual([back.me, back.founder, back.members.length, back.members[0].total], [founderId, true, 2, 500]);
});

test('odayı yalnızca kurucu siler, su kaydı kalır', async () => {
  await drink(code, A);
  assert.equal((await room(code, B)).founder, false);
  await assert.rejects(rpc('delete_room', { p_code: code, p_token: B }), /not_founder/);
  await assert.rejects(rpc('delete_room', { p_code: code, p_token: crypto.randomUUID() }), /not_member/);
  await rpc('delete_room', { p_code: code, p_token: A });
  assert.equal(await room(code, A), null);
  assert.equal((await profile(A)).streak, 1);
});

test('arkadaş profili yalnızca aynı odadakine açık', async () => {
  const P = await user('profilP', 500), Q = await user('profilQ'), X = await user('profilX');
  const c = await roomOf(P, Q), other = await roomOf(X);
  const id = (await room(c, P)).me;
  await drink(c, P);
  const friend = (t, m = id, r = c) => rpc('get_friend', { p_code: r, p_member: m, p_token: t });
  const f = await friend(Q);
  assert.deepEqual(Object.keys(f).sort(), ['badges', 'best', 'color', 'name', 'streak', 'week']);
  assert.deepEqual([f.name, f.streak, f.week.length], ['profilP', 1, 1]); // bugün katıldı
  assert.deepEqual(f.week.at(-1), { day: (await room(c, P)).today, total: 500, goal: 500 });
  assert.deepEqual((await profile(P)).week.at(-1), f.week[0]);
  await assert.rejects(friend(X), /not_member/);
  await assert.rejects(friend(X, id, other), /bad_target/);
  await rpc('leave_room', { p_code: c, p_token: P });
  await assert.rejects(friend(Q), /bad_target/);
  await assert.rejects(friend(P, (await room(c, Q)).me), /not_member/);
});

test('kurucu odaya ad verir ve üye çıkarır, başkası yapamaz', async () => {
  const F = await user('kurucuF'), G = await user('uyeG'), H = await user('uyeH');
  const c = await roomOf(F, G, H), other = await roomOf(H);
  const rename = (t, n) => rpc('rename_room', { p_code: c, p_name: n, p_token: t });
  const remove = (t, m) => rpc('remove_member', { p_code: c, p_member: m, p_token: t });
  const [f, g] = (await room(c, F)).members.map((m) => m.id);
  await rename(F, '  Bizim ev ');
  assert.equal((await room(c, G)).name, 'Bizim ev');
  assert.equal((await profile(G)).rooms[0].name, 'Bizim ev');
  await assert.rejects(rename(G, 'x'), /not_founder/);
  await assert.rejects(rename(crypto.randomUUID(), 'x'), /not_member/);
  await assert.rejects(rename(F, 'x'.repeat(31)), /check constraint/);
  await rename(F, ' ');
  assert.equal((await room(c, F)).name, null);
  await assert.rejects(remove(G, f), /not_founder/);
  await assert.rejects(remove(F, f), /bad_target/); // kendini çıkaramaz
  await assert.rejects(remove(F, (await room(other, H)).me), /bad_target/); // başka odanın üyesi
  await remove(F, g);
  assert.equal((await room(c, G)).me, null);
  await assert.rejects(drink(c, G), /not_member/);
  await assert.rejects(remove(F, g), /bad_target/);
  await rpc('join_room', { p_code: c, p_token: G });
  assert.equal((await room(c, G)).me, g);
});

test('kullanıcı adı değişir, alınmış ve geçersiz ad reddedilir', async () => {
  const t = await user('eskiad'), o = await user('doluad');
  const change = (n, tok = t) => rpc('change_username', { p_username: n, p_token: tok });
  assert.equal(await change(' YeniAd '), 'YeniAd');
  assert.equal(await change('yeniad'), 'yeniad'); // kendi adının harflerini değiştirebilir
  assert.equal((await profile(t)).username, 'yeniad');
  assert.equal(await login('eskiad', PASS, crypto.randomUUID()), 'bad');
  assert.equal(await login('yeniad', PASS, crypto.randomUUID()), 'ok');
  await assert.rejects(change('DoluAd'), /taken/);
  for (const n of ['ab', '<b>x</b>', null]) await assert.rejects(change(n), /bad_username/);
  await assert.rejects(change('baska', crypto.randomUUID()), /no_session/);
  assert.equal((await profile(o)).username, 'doluad');
});

test('hesap silme: şifre şart, başkasının kaydına dokunmaz, boş oda kalmaz', async () => {
  const S = await user('silinenS'), K = await user('kalanK');
  const both = await roomOf(S, K), alone = await roomOf(S);
  await drink(both, S); await drink(both, K, 300);
  const del = (p, t = S) => rpc('delete_account', { p_password: p, p_token: t });
  await assert.rejects(del(PASS, crypto.randomUUID()), /no_session/);
  for (const p of ['yanlis-sifre', null]) assert.equal(await del(p), 'bad');
  for (let i = 0; i < 8; i++) await del('yanlis');
  assert.equal(await del(PASS), 'locked');
  assert.equal((await profile(S)).username, 'silinenS');
  await root(`update accounts set fails = 0 where username = 'silinenS'`);
  assert.equal(await del(PASS), 'ok');
  assert.equal(await profile(S), null);
  assert.equal(await room(alone, K), null);
  const r = await room(both, K);
  assert.deepEqual([r.founder, r.members.map((m) => [m.name, m.total])], [true, [['kalanK', 300]]]);
  await register('silinenS', crypto.randomUUID()); // ad yeniden alınabilir
});

test('düne su ekleme: yalnızca dünü değiştirir, seriyi onarır, geri alınır', async () => {
  const t = await user('unutmus', 500);
  const c = await roomOf(t);
  const yesterday = (ml) => rpc('add_water', { p_code: c, p_token: t, p_ml: ml, p_yesterday: true });
  assert.equal((await room(c, t)).undo, null);
  await drink(c, t, 400);
  await nextDay(c);
  await root(`update drinks set created_at = created_at - interval '1 day' where account_id = (select id from accounts where username = 'unutmus')`);
  assert.equal((await room(c, t)).undo, null); // dün eklenen dünkü su geri alınamaz
  await rpc('update_profile', { p_goal: 900, p_color: 'mavi', p_token: t });
  await yesterday(100);
  let r = await room(c, t);
  assert.deepEqual([r.members[0].total, r.members[0].streak, r.undo === r.days[0].day], [0, 1, true]);
  assert.deepEqual([r.days[0].members[0].total, r.days[0].members[0].goal], [500, 500]); // dünkü hedef geçerli
  await rpc('undo_water', { p_code: c, p_token: t });
  await rpc('undo_water', { p_code: c, p_token: t });
  r = await room(c, t);
  assert.deepEqual([r.days[0].members[0].total, r.members[0].streak, r.undo], [400, 0, null]);
  for (const ml of [0, 2001, null]) await assert.rejects(yesterday(ml));
  for (let i = 0; i < 9; i++) await yesterday(2000);
  await assert.rejects(yesterday(2000), /daily_limit/);
});

test('hedef dolunca arkadaşa bir kez bildirim gider, dürtme sayılmaz', async () => {
  const V = await user('varanV', 500), W = await user('bekleyenW', 500);
  const c = await roomOf(V, W);
  await roomOf(V, W); // ikinci ortak oda ikinci bildirim doğurmaz
  const claim = () => admin('select title, body, code from public.claim_push()');
  await rpc('save_push', { p_code: c, p_token: W, p_endpoint: 'https://fcm.googleapis.com/fcm/send/w', p_p256dh: 'k', p_auth: 'a',
    p_every: null, p_quiet_from: null, p_quiet_to: null });
  await claim();
  await drink(c, V, 400);
  assert.deepEqual(await claim(), []);
  await drink(c, V, 100);
  assert.deepEqual(await claim(), [{ title: 'varanV hedefini tamamladı', body: 'Sıra sende! Herkes tamamlayınca rozet altın olur.', code: c }]);
  assert.equal((await room(c, W)).nudge, null);
  await rpc('undo_water', { p_code: c, p_token: V }); await drink(c, V, 100);
  assert.deepEqual(await claim(), []);
  await rpc('send_nudge', { p_code: c, p_token: V, p_to: (await room(c, W)).me }); // too_fast'e takılmaz
  assert.equal((await claim())[0].title, 'varanV seni dürttü');
  await root('delete from nudges');
  await drink(c, W); await drink(c, V, 100);
  await rpc('undo_water', { p_code: c, p_token: V }); await rpc('undo_water', { p_code: c, p_token: V }); await drink(c, V, 100);
  assert.deepEqual(await claim(), []); // arkadaş zaten tamamlamış
});

// ---------- 009: güvenlik ve sınırlar ----------

test('şifre değiştirme eski şifreyi ister, yanlışlar girişle aynı kilide sayılır', async () => {
  const t = await user('odunc');
  await assert.rejects(rpc('change_password', { p_password: 'hirsiz-sifre', p_token: t }), /does not exist/);
  for (const p of ['yanlis-sifre', null]) assert.deepEqual(await changePass(p, 'hirsiz-sifre', t), { status: 'bad' });
  await assert.rejects(changePass(PASS, 'kisa', t), /bad_password/);
  for (let i = 0; i < 8; i++) await changePass('yanlis', 'hirsiz-sifre', t);
  assert.deepEqual(await changePass(PASS, 'hirsiz-sifre', t), { status: 'locked' });
  assert.equal(await login('odunc', PASS, crypto.randomUUID()), 'locked');
  assert.equal((await profile(t)).username, 'odunc');
});

test('kopyalanmış oturum anahtarı şifre değişince, girişte, kayıtta ve kurtarmada ölür', async () => {
  const name = async (t) => (await profile(t))?.username ?? null;
  const [t0, t1, t2, t3, t4, t5] = Array.from({ length: 6 }, () => crypto.randomUUID());
  const args = { p_username: 'kopya', p_tz: TZ };
  await rpc('register', { ...args, p_password: PASS, p_token: t0, p_new: t1 });
  assert.deepEqual([await name(t0), await name(t1)], [null, 'kopya']);
  const { recovery } = await changePass(PASS, 'ikinci-sifre', t1, t2);
  assert.deepEqual([await name(t1), await name(t2)], [null, 'kopya']);
  await rpc('login', { ...args, p_password: 'ikinci-sifre', p_token: t2, p_new: t3 });
  assert.deepEqual([await name(t2), await name(t3)], [null, 'kopya']);
  await rpc('reset_password', { p_username: 'kopya', p_code: recovery, p_password: 'ucuncu-sifre', p_token: t3, p_new: t4 });
  assert.deepEqual([await name(t3), await name(t4)], [null, 'kopya']);
  // Cevabı kaybolan giriş aynı iki anahtarla yinelenirse de çalışır
  for (let i = 0; i < 2; i++) await rpc('login', { ...args, p_password: 'ucuncu-sifre', p_token: t4, p_new: t5 });
  assert.deepEqual([await name(t4), await name(t5)], [null, 'kopya']);
});

test('eski kullanıcı yeni anahtarla kayıt olunca ya da girince geçmişi kalır, eski anahtarı ölür', async () => {
  // 008 öncesinden kalmış gibi: kullanıcı adı olmayan hesap, dünden beri odada
  const legacy = async (c) => {
    const t = crypto.randomUUID();
    await root(`with a as (insert into accounts (old_name, tz) values ('Eski', '${TZ}') returning id),
      s as (insert into sessions (token_hash, account_id) select hash_token('${t}'), id from a),
      m as (insert into members (room_code, account_id, created_at) select '${c}', id, now() - interval '1 day' from a)
      insert into drinks (account_id, ml, day, goal_ml) select id, 700, (now() at time zone '${TZ}')::date - 1, 500 from a`);
    return t;
  };
  const days = async (t, c) => (await room(c, t)).days.map((d) => d.members.map((m) => [m.name, m.total]));
  const host = await user('evsahibi'), c = await roomOf(host);
  const [t1, n1, n2] = [await legacy(c), crypto.randomUUID(), crypto.randomUUID()];
  await rpc('register', { p_username: 'eskiden', p_password: PASS, p_tz: TZ, p_token: t1, p_new: n1 });
  assert.equal(await profile(t1), null);
  assert.deepEqual(await days(n1, c), [[['eskiden', 700]]]);
  // Hesabı bugün katılmış; dünden beri odada olan eski cihazıyla girince dünü de görünür
  const late = await user('sonradan');
  await rpc('join_room', { p_code: c, p_token: late });
  const t2 = await legacy(c);
  assert.equal(await rpc('login', { p_username: 'sonradan', p_password: PASS, p_tz: TZ, p_token: t2, p_new: n2 }), 'ok');
  assert.equal(await profile(t2), null);
  assert.deepEqual((await days(n2, c))[0].sort(), [['eskiden', 700], ['sonradan', 700]]);
  assert.equal((await room(c, n2)).members.filter((m) => m.name === 'sonradan').length, 1);
});

test('kurtarma kilide takılmaz ve kilidi artırmaz', async () => {
  const t = crypto.randomUUID();
  const rec = await register('kilitli', t);
  const reset = (code) => rpc('reset_password', { p_username: 'kilitli', p_code: code, p_password: 'yeni-sifre', p_token: t });
  for (let i = 0; i < 12; i++) assert.equal((await reset('0000-0000-0000-0000')).status, 'bad');
  assert.equal(await login('kilitli', PASS, t), 'ok');
  for (let i = 0; i < 10; i++) await login('kilitli', 'yanlis-sifre', crypto.randomUUID());
  assert.equal(await login('kilitli', PASS, t), 'locked');
  assert.equal((await reset(rec)).status, 'ok');
  assert.equal(await login('kilitli', 'yeni-sifre', t), 'ok');
});

test('hesap başına en çok 30 oda ve 20 oturum', async () => {
  const t = await user('cokoda');
  const first = await rpc('create_room', { p_token: t });
  for (let i = 1; i < 30; i++) await rpc('create_room', { p_token: t });
  await assert.rejects(rpc('create_room', { p_token: t }), /too_many_rooms/);
  await rpc('join_room', { p_code: first, p_token: t }); // zaten içinde: hata değil
  await rpc('leave_room', { p_code: first, p_token: t });
  await assert.rejects(rpc('create_room', { p_token: t }), /too_many_rooms/); // kur-ayrıl döngüsü
  await rpc('join_room', { p_code: first, p_token: t });
  await rpc('leave_room', { p_code: first, p_token: t });
  await root(`update members set created_at = created_at - interval '2 days' where room_code = '${first}'`);
  await rpc('create_room', { p_token: t });
  await root(`update sessions set created_at = created_at - interval '1 minute' where account_id = (select id from accounts where username = 'cokoda')`);
  const tokens = Array.from({ length: 20 }, () => crypto.randomUUID());
  for (const x of tokens) await login('cokoda', PASS, x);
  assert.equal(await profile(t), null); // en eskisi düştü
  for (const x of [tokens[0], tokens[19]]) assert.equal((await profile(x)).username, 'cokoda');
});

test('dolu odada zaten olan kişi yeniden katılınca hata almaz', async () => {
  const f = await user('dolukurucu'), c = await roomOf(f);
  await root(`with a as (insert into accounts (old_name, tz) select 'kisi' || g, '${TZ}' from generate_series(1, 19) g returning id)
    insert into members (room_code, account_id) select '${c}', id from a`);
  await rpc('join_room', { p_code: c, p_token: f });
  assert.equal((await room(c, f)).members.length, 20);
  await assert.rejects(rpc('join_room', { p_code: c, p_token: await user('yirmibir') }), /room_full/);
});

test('bir kişiye 5 dakikada en çok 5 dürtme, odalar ve kişiler toplam', async () => {
  const v = await user('cokdurtulen'), c = await roomOf(v), c2 = await roomOf(v);
  const ids = [(await room(c, v)).me, (await room(c2, v)).me];
  const bots = [];
  for (let i = 0; i < 6; i++) bots.push(await user('durten' + i));
  for (const b of bots) for (const r of [c, c2]) await rpc('join_room', { p_code: r, p_token: b });
  const nudge = (b, i) => rpc('send_nudge', { p_code: [c, c2][i], p_token: b, p_to: ids[i] });
  for (let i = 0; i < 5; i++) await nudge(bots[i], i % 2);
  await assert.rejects(nudge(bots[5], 0), /too_many_nudges/);
  await assert.rejects(nudge(bots[5], 1), /too_many_nudges/);
  await rpc('send_nudge', { p_code: c, p_token: v, p_to: (await room(c, bots[5])).me }); // başkasını etkilemez
  await root(`update nudges set created_at = created_at - interval '6 minutes'`);
  await nudge(bots[5], 0);
});

test('saat dilimi gerçek bir ad olmalı', async () => {
  const t = await user('gezegen'), reg = (tz, u = 'uzayli') =>
    rpc('register', { p_username: u, p_password: PASS, p_tz: tz, p_token: crypto.randomUUID() });
  const enter = (tz) => rpc('login', { p_username: 'gezegen', p_password: PASS, p_tz: tz, p_token: t });
  for (const tz of ['X-167', 'X167', 'Foo/Bar+100', '+03', '', null]) {
    await assert.rejects(reg(tz), /bad_tz/, String(tz));
    await assert.rejects(enter(tz), /bad_tz/, String(tz));
  }
  for (const tz of ['UTC', 'Europe/Istanbul', 'Etc/GMT+3', 'America/Port-au-Prince', 'Asia/Calcutta']) assert.equal(await enter(tz), 'ok', tz);
  await reg('Pacific/Kiritimati');
});

test('arkadaş profili katılmadan önceki günleri göstermez', async () => {
  const P = await user('yeniuye'), own = await roomOf(P);
  await drink(own, P, 777);
  await root(`update drinks set day = day - 3 where account_id = (select id from accounts where username = 'yeniuye')`);
  const Q = await user('merakli'), c = await roomOf(Q, P);
  const week = async () => (await rpc('get_friend', { p_code: c, p_member: (await room(c, P)).me, p_token: Q })).week;
  assert.deepEqual((await week()).map((d) => d.total), [0]);
  await root(`update members set created_at = created_at - interval '3 days' where room_code = '${c}'`);
  assert.deepEqual((await week()).map((d) => d.total), [777, 0, 0, 0]);
  assert.equal((await profile(P)).week.length, 14);
});

test('günde en çok 200 su kaydı', async () => {
  const t = await user('damlalik'), c = await roomOf(t);
  await root(`insert into drinks (account_id, ml, day, goal_ml) select id, 1, (now() at time zone tz)::date, 2000
    from accounts, generate_series(1, 200) where username = 'damlalik'`);
  await assert.rejects(drink(c, t, 1), /daily_limit/);
  await rpc('add_water', { p_code: c, p_token: t, p_ml: 1, p_yesterday: true });
});

test('gönderici tek komutta bir kez çağrılır, eski dürtmeler her gün silinir', async () => {
  const calls = async () => { await db.exec('reset role'); const n = (await db.query('select count(*)::int n from net.calls')).rows[0].n; await db.exec('set role anon'); return n; };
  const h = await user('hedefci', 500), friends = [];
  for (let i = 0; i < 3; i++) friends.push(await user('alici' + i));
  const c = await roomOf(h, ...friends);
  for (const [i, f] of friends.entries()) await rpc('save_push', { p_code: c, p_token: f, p_endpoint: 'https://fcm.googleapis.com/fcm/send/al' + i,
    p_p256dh: 'k', p_auth: 'a', p_every: null, p_quiet_from: null, p_quiet_to: null });
  const n = await calls();
  await drink(c, h);
  assert.equal(await calls(), n + 1);
  const alone = await user('tekbasina', 500);
  await drink(await roomOf(alone), alone); // haber verilecek kimse yok
  assert.equal(await calls(), n + 1);
  await root(`update nudges set created_at = now() - interval '3 days' where not goal`);
  const left = async () => (await admin('select count(*)::int n, count(*) filter (where goal)::int goal from public.nudges'))[0];
  const { goal } = await left();
  await db.exec('reset role');
  const { command } = (await db.query(`select command from cron.job where name = 'sipsync-temizlik'`)).rows[0];
  await root(command.replace(/;\s*$/, ''));
  assert.deepEqual(await left(), { n: goal, goal });
});

// ---------- 010: içecekler ----------

test('çay ve kahve: hedefe sayılır, odaya ayrı bildirilir, eski çağrı su yazar', async () => {
  const a = await user('cayci'), b = await user('arkadas10');
  const c = await roomOf(a, b);
  const add = (p_ml, p_kind, p_yesterday = false) => rpc('add_water', { p_code: c, p_token: a, p_ml, p_yesterday, p_kind });
  assert.equal((await room(c, b)).members[0].mix, null);
  await drink(c, a, 500);
  await add(100, 'cay');
  await add(150, 'cay');
  await add(250, 'kahve');
  await add(700, 'kahve', true); // dünkü bugüne karışmaz
  const r = await room(c, b);
  assert.deepEqual([r.members[0].total, r.members[0].mix, r.members[1].mix], [1000, { cay: 250, kahve: 250 }, null]);
  assert.deepEqual(r.feed.map((d) => [d.ml, d.kind]), [[250, 'kahve'], [150, 'cay'], [100, 'cay'], [500, null]]);
  await assert.rejects(add(100, 'bira'), /kind/);
});

// ---------- 011: engelleme, şikâyet, kötü söz ----------

const owner = async (sql) => {
  await db.exec('reset role');
  try { return (await db.query(sql)).rows; } finally { await db.exec('set role anon'); }
};

test('engelleme: görünmez olur, dürtmesi, bildirimi ve kalbi düşer, geri alınır', async () => {
  const a = await user('engelleyen', 500), b = await user('engellenen', 500), d = await user('ucuncu');
  const c = await roomOf(a, b, d);
  const id = async (t, name) => (await room(c, t)).members.find((m) => m.name === name).id;
  const bId = await id(a, 'engellenen'), aId = await id(b, 'engelleyen');
  const nudge = (p_message) => rpc('send_nudge', { p_code: c, p_token: b, p_to: aId, p_message });
  const block = (p_member, p_block) => rpc('block_member', { p_code: c, p_token: a, p_member, p_block });
  await drink(c, a, 100);
  await drink(c, b, 100);
  await nudge('kaba mesaj');
  await rpc('report_member', { p_code: c, p_token: a, p_member: bId, p_reason: 'mesaj' });
  assert.deepEqual((await owner('select reason, messages from public.reports')).at(-1), { reason: 'mesaj', messages: ['kaba mesaj'] });
  await assert.rejects(rpc('report_member', { p_code: c, p_token: a, p_member: bId, p_reason: 'x' }), /reason/);
  await block(bId, true);
  await block(bId, true);
  let r = await room(c, a);
  assert.deepEqual([r.members.map((m) => m.name), r.feed.length, r.nudge, r.blocked], [['engelleyen', 'ucuncu'], 1, null, [{ id: bId, name: 'engellenen' }]]);
  assert.equal((await room(c, d)).members.length, 3); // diğerleri etkilenmez
  assert.equal((await room(c, b)).members.length, 3); // engellendiğini anlamaz
  await root("update nudges set created_at = created_at - interval '2 minutes'");
  // Engellenen fark görmez: bekleme süresi ve kötü söz uyarısı aynen çalışır, ama ne bildirim gider ne de mesaj görünür
  await assert.rejects(nudge('amk'), /rude/);
  await nudge('tekrar');
  await assert.rejects(nudge('tekrar'), /too_fast/);
  assert.equal((await owner('select pushed from public.nudges order by id desc limit 1'))[0].pushed, true);
  assert.deepEqual([(await room(c, a)).nudge, (await room(c, a)).nudges], [null, []]);
  assert.deepEqual([(await profile(a)).rooms[0].names, (await profile(b)).rooms[0].names], [['ucuncu'], ['engelleyen', 'ucuncu']]);
  await rpc('send_cheer', { p_code: c, p_token: b, p_drink: r.feed[0].id });
  const heart = async (t) => (await room(c, t)).feed.find((f) => f.id === r.feed[0].id);
  assert.deepEqual([(await heart(b)).cheered, (await heart(a)).cheers], [true, []]);
  await block(bId, false);
  r = await room(c, a);
  assert.deepEqual([r.members.length, r.blocked], [3, []]);
  await assert.rejects(block(aId, true), /bad_target/);
  await assert.rejects(rpc('block_member', { p_code: c, p_token: crypto.randomUUID(), p_member: bId, p_block: true }), /not_member/);
});

test('kötü söz: ad, oda adı ve mesajda reddedilir, masum sözlere takılmaz', async () => {
  const rude = async (t) => (await owner(`select public.is_rude('${t}') r`))[0].r;
  for (const t of ['amk', 'AMK!', 'Siktir git', 'SİKTİR', 'ŞEREFSİZ', 'o.rospu orospu', 'amk_123', 'piç', 'fuck you', 'sik', 'PIÇ', 'pic\u0327', 'oç', 'sikicem', 'yarak', 'amına', 'sik sikeyim']) assert.equal(await rude(t), true, t);
  for (const t of ['Daha sık iç', 'SIK SIK İÇ', 'klasik müzik', 'pic', 'I got it', 'Hadi iç artık!', 'Su molası!', 'Birlikte içelim!', 'Bir mola?', 'Ben içtim, sen?', 'Beraber içelim mi?', 'amca', 'aminoasit', 'sıkı dur', 'şişe', 'ayse.nur', 'götür', 'Limon sıktırdım', 'çok şıktır', 'sıkık', 'sik sik su ic', 'Amina', 'cunta', 'öç'])
    assert.equal(await rude(t), false, t);
  await assert.rejects(register('amk_123', crypto.randomUUID()), /rude/);
  const a = await user('kibar1'), b = await user('kibar2'), c = await roomOf(a, b), r = await room(c, a);
  await assert.rejects(rpc('rename_room', { p_code: c, p_name: 'Siktir', p_token: a }), /rude/);
  await assert.rejects(rpc('change_username', { p_username: 'orospu', p_token: a }), /rude/);
  await assert.rejects(rpc('send_nudge', { p_code: c, p_token: a, p_to: r.members[1].id, p_message: 'iç amk' }), /rude/);
  await assert.rejects(rpc('is_rude', { p_text: 'x' }), /permission/);
});

test('geçmiş: yalnızca kendi günleri, en çok 401 günlük aralık', async () => {
  const P = await user('gecmisci', 1000), Q = await user('gecmiskomsu'), c = await roomOf(P, Q);
  await drink(c, P, 600);
  await drink(c, P, 600);
  await root(`update drinks set day = day - 2 where account_id = (select id from accounts where username = 'gecmisci')`);
  await rpc('update_profile', { p_goal: 1500, p_color: 'mavi', p_token: P });
  await drink(c, P, 300);
  await drink(c, Q, 900);
  const { today, me } = await room(c, P), back = (n) => new Date(Date.parse(today) - n * 864e5).toISOString().slice(0, 10);
  const history = (from, to, t = P) => rpc('get_history', { p_from: from, p_to: to, p_token: t });
  assert.deepEqual(await history(back(400), today), { first: back(2),
    days: [{ day: back(2), total: 1200, goal: 1000, gold: false }, { day: today, total: 300, goal: 1500, gold: false }] }); // eski günün hedefi değişmez
  assert.deepEqual(await history(back(1), today), { first: back(2), days: [{ day: today, total: 300, goal: 1500, gold: false }] });
  assert.deepEqual((await history(back(1), today, Q)).days.map((d) => d.total), [900]);
  for (const [from, to] of [[back(401), today], [today, back(1)], [null, today], [today, null]])
    await assert.rejects(history(from, to), /bad_range/);
  for (const t of [crypto.randomUUID(), me, null]) assert.equal(await history(back(1), today, t), null);
});

// ---------- 014: "Dürtmen işe yaradı" ----------

test('dürtülen içince dürten bir kez haber alır', async () => {
  const E = await user('Ece14'), N = await user('durtenN14'), M = await user('durtenM14');
  const c = await roomOf(E, N, M), c2 = await roomOf(N, E);
  const sub = (t, i, from = null, to = null) => rpc('save_push', { p_code: c, p_token: t, p_endpoint: 'https://fcm.googleapis.com/fcm/send/' + i,
    p_p256dh: 'k', p_auth: 'a', p_every: null, p_quiet_from: from, p_quiet_to: to });
  await sub(N, 'n14'); await sub(M, 'm14');
  const claim = async () => (await admin('select title, body, code, right(endpoint, 3) as who from public.claim_push()')).sort((a, b) => (a.who < b.who ? -1 : 1));
  const who = async () => (await claim()).map((j) => j.who);
  const calls = async () => (await owner('select count(*)::int n from net.calls'))[0].n;
  const age = (minutes) => root(`update nudges set created_at = now() - interval '${minutes} minutes'`);
  const nudge = async (t, room14 = c) => {
    await root(`update nudges set created_at = created_at - interval '61 seconds'`);
    await rpc('send_nudge', { p_code: room14, p_token: t, p_to: (await room(room14, E)).me });
  };
  const undo = () => rpc('undo_water', { p_code: c, p_token: E });
  const thanks = (id, ml, code = c) => ({ title: 'Ece14 içti!', body: `Dürtmen işe yaradı: ${ml} ml 💧`, code, who: id });
  const reset = async () => { await root('delete from nudges'); await claim(); };
  await reset();

  await drink(c, E, 100);
  assert.deepEqual(await claim(), []); // dürtülmeden içti
  await nudge(N); await nudge(M); await claim();
  let before = await calls();
  await rpc('add_water', { p_code: c, p_token: E, p_ml: 150, p_yesterday: true });
  assert.equal(await calls(), before); // düne eklenen su sayılmaz
  await drink(c, N, 100); // dürtenin kendi suyu da
  assert.equal(await calls(), before);
  await drink(c, E, 200);
  assert.equal(await calls(), before + 1); // gönderici hemen çağrılır
  assert.deepEqual(await claim(), [thanks('m14', 200), thanks('n14', 200)]);
  assert.deepEqual(await claim(), []);
  await undo(); await drink(c, E, 200); await drink(c, E, 200);
  assert.deepEqual(await claim(), []);
  assert.equal(await calls(), before + 1);

  // Aynı kişinin iki dürtmesi (biri öbür odadan): tek bildirim, son dürtmenin odası
  await nudge(N); await nudge(N, c2); await claim();
  await drink(c, E, 250);
  assert.deepEqual(await claim(), [thanks('n14', 250, c2)]);
  await drink(c, E, 250);
  assert.deepEqual(await claim(), []);

  // Süre
  await reset(); await nudge(N); await claim(); await age(61); await drink(c, E, 10);
  assert.deepEqual(await claim(), []);
  await reset(); await nudge(N); await claim(); await age(59); await drink(c, E, 10);
  assert.deepEqual(await who(), ['n14']);

  // Gönderici geç kaldıysa bayat haber gitmez
  await reset(); await nudge(N); await claim(); await drink(c, E, 10);
  await root(`update nudge_drinks set created_at = now() - interval '11 minutes'`);
  assert.deepEqual(await claim(), []);

  // Dürtenin sessiz saati: sonradan da gelmez
  await reset(); await nudge(N); await nudge(M); await claim();
  await sub(N, 'n14', '00:00', '24:00');
  await drink(c, E, 10);
  assert.deepEqual(await who(), ['m14']);
  await sub(N, 'n14');
  assert.deepEqual(await claim(), []);

  // Engel iki yönde de
  for (const [a, b] of [[E, N], [N, E]]) {
    await reset(); await nudge(N); await claim();
    const block = async (p_block) => rpc('block_member', { p_code: c, p_token: a, p_member: (await room(c, b)).me, p_block });
    await block(true); await drink(c, E, 10);
    assert.deepEqual(await claim(), []);
    await block(false);
  }

  // Odadan ayrılan dürten, sonra ayrılan içen
  for (const t of [N, E]) {
    await reset(); await nudge(N); await claim();
    await rpc('leave_room', { p_code: c, p_token: t });
    await drink(c2, E, 10);
    assert.deepEqual(await claim(), []);
    await rpc('join_room', { p_code: c, p_token: t });
  }

  // Hedef bildirimi dürtme değildir
  await reset(); await drink(c, N, 2000);
  assert.ok((await owner('select 1 from public.nudges where goal')).length);
  await drink(c, E, 10);
  assert.deepEqual(await owner('select * from public.nudge_drinks'), []);
  await assert.rejects(db.query('select * from nudge_drinks'), /permission denied/);
});

test('014 iki kez çalıştırılabilir', async () => {
  await db.exec('reset role');
  await db.exec(await readFile(new URL('../supabase/014_bildirim.sql', import.meta.url), 'utf8'));
  await db.exec('set role anon');
  await assert.rejects(rpc('claim_push', {}), /permission denied/);
  await assert.rejects(db.query('select * from nudge_drinks'), /permission denied/);
});

// ---------- 015: kendi içtiklerim ve uyuyan arkadaş ----------

test('bugün içtiklerim: kalabalık odada da eksiksiz gelir, odanın akışı 20 kayıtta kalır', async () => {
  const a = await user('erkenci', 500), b = await user('cokicen'), c = await roomOf(a, b);
  await rpc('add_water', { p_code: c, p_token: a, p_ml: 300, p_kind: 'cay' });
  await drink(c, a, 100);
  const own = (await room(c, a)).feed.at(-1).id;
  await rpc('send_cheer', { p_code: c, p_token: b, p_drink: own });
  for (let i = 0; i < 20; i++) await drink(c, b, 50);
  const r = await room(c, a);
  assert.deepEqual([r.feed.length, r.feed.filter((d) => d.mine).length], [20, 0]); // eski sayfa: kendi kayıtları görünmez
  assert.deepEqual(r.mine.map((d) => [d.ml, d.kind, d.cheers]), [[100, null, []], [300, 'cay', ['cokicen']]]);
  assert.equal((await room(c, b)).mine.length, 20);
  assert.deepEqual((await room(c, crypto.randomUUID())).mine, []);
});

// Odada herkes `days` gün önce katılmış, kural bugünden önce başlamış gibi
const joined = (c, days) => root(`update members set created_at = now() - interval '${days} days' where room_code = '${c}'`);
const rule = (ago) => root(`update sleep_rule set since = (now() at time zone '${TZ}')::date - ${ago}`);
// Eski bir günde, o gün eklenmiş su
const past = (name, ago, ml = 500) => root(`insert into drinks (account_id, ml, day, goal_ml, created_at)
  select id, ${ml}, (now() at time zone tz)::date - ${ago}, goal_ml, now() - interval '${ago} days' from accounts where username = '${name}'`);
const golds = async (t) => Object.values((await profile(t)).badges).reduce((n, b) => n + b.gold, 0);
// Uyanık sayılsın diye daha önce az içmiş
const awake = (name, ago = 2) => past(name, ago, 50);
const asleep = async (c, t) => (await room(c, t)).members.filter((m) => m.asleep).map((m) => m.name);
const rerun = async () => { // 015 get_room'u ve altın kuralını da yeniden yazar, 016 ve 019 ardından gelmeli
  for (const f of ['015_uyku', '016_oda', '019_oda_hali']) await db.exec(`reset role; ${await readFile(new URL(`../supabase/${f}.sql`, import.meta.url), 'utf8')}; set role anon`);
};

test('uyuyan arkadaş altını ve ortak seriyi engellemez, kendisi rozet kazanmaz', async () => {
  const a = await user('uyanik1', 500), b = await user('uyanik2', 500), s = await user('uykucu', 500);
  const c = await roomOf(a, b, s);
  await joined(c, 10);
  await rule(1);
  for (const n of ['uyanik1', 'uyanik2']) { await awake(n); await past(n, 1); }
  await drink(c, a);
  let r = await room(c, a);
  assert.deepEqual([await asleep(c, a), r.days[0].gold, r.streak, r.gold], [['uykucu'], true, 1, false]); // uyanık biri eksik
  assert.deepEqual((await room(c, crypto.randomUUID())).members.map((m) => m.asleep), [false, false, false]); // odada olmayana söylenmez
  await drink(c, b);
  r = await room(c, a);
  assert.deepEqual([r.gold, r.streak], [true, 2]);
  assert.deepEqual([await golds(a), await golds(b), await golds(s)], [2, 2, 0]);
  // Az içince hemen uyanır, o günün altınını bozmaz ama kendisi de kazanmaz
  await drink(c, s, 100);
  assert.deepEqual([await asleep(c, a), (await room(c, a)).gold, await golds(s)], [[], true, 0]);
  await drink(c, s, 400);
  assert.deepEqual([(await room(c, a)).gold, await golds(s)], [true, 1]); // hedefi tutturunca o da kazanır
});

test('uyanan arkadaş ertesi gün yeniden beklenir; üç günün birinde içen hiç uyumamıştır', async () => {
  const a = await user('bekler', 500), b = await user('bekler2', 500), s = await user('uyanan', 500), c = await roomOf(a, b, s);
  await joined(c, 10);
  await rule(5);
  await past('uyanan', 1, 100);
  for (const n of ['bekler', 'bekler2']) { await awake(n); await past(n, 1); }
  await drink(c, a); await drink(c, b);
  let r = await room(c, a);
  assert.deepEqual([r.days[0].gold, r.gold, r.streak], [true, false, 1]); // dün uyuyordu, bugün bekleniyor
  await root(`update drinks set day = day - 2, created_at = created_at - interval '2 days' where ml = 100
    and account_id = (select id from accounts where username = 'uyanan')`);
  r = await room(c, a);
  assert.deepEqual([r.days[0].gold, r.gold, await asleep(c, a)], [false, false, []]); // üç gün önce içmiş
  await root(`delete from drinks where ml = 100 and account_id = (select id from accounts where username = 'uyanan')`);
  assert.equal((await room(c, a)).gold, true);
  // Düne su ekleyen uyanır ama bugünün altınını bozmaz
  await rpc('add_water', { p_code: c, p_token: s, p_ml: 100, p_yesterday: true });
  assert.deepEqual([(await room(c, a)).gold, await asleep(c, a)], [true, []]);
});

test('yeni üye uyuyor sayılmaz, üç tam gün içmezse uyur', async () => {
  const a = await user('eskiuye', 500), b = await user('eskiuye2', 500), n = await user('tazeuye', 500), c = await roomOf(a, b, n);
  await joined(c, 10);
  await rule(5);
  await awake('eskiuye'); await awake('eskiuye2');
  await drink(c, a); await drink(c, b);
  const since = (days) => root(`update members set created_at = now() - interval '${days} days' where room_code = '${c}'
    and account_id = (select id from accounts where username = 'tazeuye')`);
  for (const [days, sleeps] of [[0, false], [2, false], [3, true]]) {
    await since(days);
    assert.deepEqual([(await asleep(c, a)).includes('tazeuye'), (await room(c, a)).gold], [sleeps, sleeps], String(days));
  }
});

test('uyuyan arkadaşın yanında tek başına altın yok, normal rozet var', async () => {
  const a = await user('tekuyanik', 500), s = await user('tekuykucu', 500), c = await roomOf(a, s);
  await joined(c, 10);
  await rule(5);
  await awake('tekuyanik');
  await drink(c, a);
  let r = await room(c, a);
  assert.deepEqual([await asleep(c, a), r.gold, r.streak, r.members.find((m) => m.name === 'tekuyanik').streak > 0], [['tekuykucu'], false, 0, true]);
  await drink(c, s);
  r = await room(c, a);
  assert.deepEqual([r.gold, r.streak], [true, 1]);
});

test('herkes uyuyorsa altın yok, hepsi uyanıp tutturursa var; yalnız odada hiç yok', async () => {
  const [a, b, d] = [await user('uyur1', 500), await user('uyur2', 500), await user('uyur3', 500)], c = await roomOf(a, b, d);
  await joined(c, 10);
  await rule(5);
  assert.deepEqual([(await asleep(c, a)).length, (await room(c, a)).gold, (await room(c, a)).streak], [3, false, 0]);
  await drink(c, a); await drink(c, b);
  assert.equal((await room(c, a)).gold, false);
  await drink(c, d);
  assert.equal((await room(c, a)).gold, true);
  const solo = await roomOf(a);
  await joined(solo, 10);
  assert.equal((await room(solo, a)).gold, false);
});

test('kural başlamadan önceki günler altın olmaz, dosya yeniden çalışınca başlangıç kaymaz', async () => {
  const a = await user('gecmisA', 500), b = await user('gecmisB', 500), s = await user('gecmisS', 500), c = await roomOf(a, b, s);
  await joined(c, 10);
  for (const n of ['gecmisA', 'gecmisB']) { await awake(n, 3); for (const ago of [2, 1]) await past(n, ago); }
  await rule(1);
  await rerun();
  assert.deepEqual((await room(c, a)).days.map((d) => d.gold), [true, false, false]);
  assert.equal((await room(c, a)).streak, 1);
  await root('delete from sleep_rule');
  await rerun();
  assert.equal((await owner(`select since = (now() at time zone '${TZ}')::date + 1 as ok from public.sleep_rule`))[0].ok, true);
  assert.deepEqual((await room(c, a)).days.map((d) => d.gold), [false, false, false]);
  await assert.rejects(db.query(`select room_hit_days('${c}')`), /permission denied/);
});

test('019: 24 saattir su eklemeyen battaniyeye sarılır, altın kuralı değişmez', async () => {
  const a = await user('battaniye1', 500), b = await user('battaniye2', 500), y = await user('battaniye3', 500), c = await roomOf(a, b, y);
  const naps = async (t = a) => (await room(c, t)).members.filter((m) => m.nap).map((m) => m.name).sort(); // aynı anda katılanların sırası rastgele
  assert.deepEqual(await naps(), []); // yeni katılan uyumaz
  await joined(c, 2);
  const at = (name, hours) => root(`insert into drinks (account_id, ml, day, goal_ml, created_at)
    select id, 200, ((now() - interval '${hours} hours') at time zone tz)::date, goal_ml, now() - interval '${hours} hours' from accounts where username = '${name}'`);
  await at('battaniye1', 23); await at('battaniye2', 25);
  assert.deepEqual(await naps(), ['battaniye2', 'battaniye3']);
  assert.deepEqual(await naps(b), ['battaniye2', 'battaniye3']); // kendisi de görür
  assert.deepEqual([await asleep(c, a), await naps(crypto.randomUUID())], [[], []]);
  await drink(c, b, 50);
  assert.deepEqual(await naps(), ['battaniye3']);
});

// ---------- 016: odanın bugünü ve yeni katılan ----------

const joinRule = (ago) => root(`update join_rule set since = (now() at time zone '${TZ}')::date - ${ago}`);
const joinedAgo = (c, name, days) => root(`update members set created_at = now() - interval '${days} days' where room_code = '${c}'
  and account_id = (select id from accounts where username = '${name}')`);
const status = async (c, t) => { const r = await room(c, t); return [r.room_day.total, r.room_day.done, r.gold]; };

test('o gün katılan beklenmez ama tutturursa kazanır, ertesi gün beklenir', async () => {
  const [a, b, n] = [await user('oda1', 500), await user('oda2', 500), await user('yenigelen', 500)], c = await roomOf(a, b);
  await joined(c, 10); await rule(5); await joinRule(5);
  await awake('oda1'); await awake('oda2');
  assert.deepEqual(await status(c, a), [2, 0, false]);
  await drink(c, a);
  assert.deepEqual(await status(c, a), [2, 1, false]);
  await drink(c, b);
  assert.deepEqual(await status(c, a), [2, 2, true]);
  await rpc('join_room', { p_code: c, p_token: n });
  assert.deepEqual(await status(c, a), [2, 2, true]); // katılması altını bozmaz
  assert.equal(await golds(n), 0);
  await drink(c, n);
  assert.deepEqual([await status(c, a), await golds(n), await golds(a)], [[3, 3, true], 1, 1]);
  await rpc('undo_water', { p_code: c, p_token: n });
  await joinedAgo(c, 'yenigelen', 1);
  assert.deepEqual(await status(c, a), [3, 2, false]); // ertesi gün normal kural
  const visitor = await room(c, crypto.randomUUID());
  assert.deepEqual([visitor.room_day, visitor.members.map((m) => m.last)], [null, [null, null, null]]);
});

test('katılma kuralı başlamadan önceki günler değişmez, dosya yeniden çalışınca başlangıç kaymaz', async () => {
  const [a, b, n] = [await user('kural1', 500), await user('kural2', 500), await user('kural3', 500)], c = await roomOf(a, b, n);
  await joined(c, 10); await rule(9);
  for (const u of ['kural1', 'kural2']) for (const ago of [3, 2]) await past(u, ago);
  await joinedAgo(c, 'kural3', 2);
  await joinRule(1);
  await rerun();
  const gold = async () => (await room(c, a)).days.map((d) => d.gold);
  assert.deepEqual(await gold(), [false, true]); // katıldığı gün eskisi gibi, önceki altın duruyor
  await joinRule(2);
  assert.deepEqual(await gold(), [true, true]);
  await root('delete from join_rule');
  await rerun();
  assert.equal((await owner(`select since = (now() at time zone '${TZ}')::date + 1 as ok from public.join_rule`))[0].ok, true);
  for (const q of [`select * from room_days('${c}', null)`, 'select * from join_rule']) await assert.rejects(db.query(q), /permission denied/);
});

test('yeni odada ilk gün iki kişi yeter; uyuyan sayılmaz, engellenen sayılır', async () => {
  const [a, b, d] = [await user('ilkgun1', 500), await user('ilkgun2', 500), await user('ilkgun3', 500)], c = await roomOf(a, b, d);
  await rule(5); await joinRule(5);
  assert.deepEqual(await status(c, a), [0, 0, false]);
  await drink(c, a);
  assert.deepEqual(await status(c, a), [1, 1, false]);
  await drink(c, b);
  assert.deepEqual(await status(c, a), [2, 2, true]);
  await joined(c, 10);
  await awake('ilkgun1'); await awake('ilkgun2');
  assert.deepEqual(await status(c, a), [2, 2, true]); // ilkgun3 uyuyor
  await awake('ilkgun3');
  await rpc('block_member', { p_code: c, p_token: a, p_member: (await room(c, d)).me, p_block: true });
  assert.deepEqual([(await room(c, a)).members.length, await status(c, a)], [2, [3, 2, false]]);
});

test('sayılar altın kuralıyla hep aynı şeyi söyler; katılma kuralı yokken altın günler 015 ile aynıdır', async () => {
  const sql = (await readFile(new URL('../supabase/015_uyku.sql', import.meta.url), 'utf8')).match(/create or replace function public\.room_hit_days[\s\S]*?\$\$;/)[0];
  await root(sql.replace('room_hit_days', 'old_hit_days'));
  let seed = 5;
  const rnd = (n) => (seed = (seed * 16807) % 2147483647) % n;
  await rule(6);
  const rooms = [];
  for (let i = 0; i < 12; i++) {
    const names = Array.from({ length: 2 + rnd(4) }, (_, k) => `zar${i}_${k}`), tokens = [];
    for (const u of names) tokens.push(await user(u, 500));
    const c = await roomOf(...tokens);
    rooms.push(c);
    for (const u of names) {
      await joinedAgo(c, u, rnd(9));
      for (let ago = 0; ago < 9; ago++) if (rnd(3)) await past(u, ago, rnd(3) ? 500 : 50);
    }
  }
  const days = async () => (await owner(rooms.map((c) => `select '${c}' as c, x.*, array(select public.old_hit_days('${c}')) @> array[x.day] as old
    from (select d.* from generate_series(0, 8) g, public.room_days('${c}', (now() at time zone '${TZ}')::date - g) d) x`).join(' union all ')));
  await joinRule(-1);
  const before = await days();
  for (const d of before) assert.equal(d.gold, d.old);
  await joinRule(8);
  const after = await days();
  for (const d of after) assert.equal(d.gold, d.done >= 2 && d.done === d.total, JSON.stringify(d));
  for (const d of after) if (d.old) assert.equal(d.gold, true); // altın hiçbir günden geri alınmaz
  assert.ok(after.filter((d) => d.gold).length > before.filter((d) => d.gold).length && before.some((d) => d.gold));
  await root('drop function old_hit_days(text)');
});

test('arkadaşın son içtiği: kalabalık akışta da gelir, kalp gönderince işaretlenir, dün sayılmaz', async () => {
  const a = await user('sonicen'), b = await user('kalabalik'), c = await roomOf(a, b);
  const last = async (t = b) => (await room(c, t)).members.find((m) => m.name === 'sonicen').last;
  await rpc('add_water', { p_code: c, p_token: a, p_ml: 300, p_yesterday: true });
  assert.equal(await last(), null);
  await drink(c, a, 100); await drink(c, a, 250);
  for (let i = 0; i < 20; i++) await drink(c, b, 10);
  assert.ok(!(await room(c, b)).feed.some((d) => d.name === 'sonicen'));
  const l = await last();
  assert.deepEqual([l.ml, l.cheered, Date.now() - Date.parse(l.at) < 6e4], [250, false, true]);
  await rpc('send_cheer', { p_code: c, p_token: b, p_drink: l.id });
  assert.deepEqual([(await last()).cheered, (await last(a)).cheered], [true, false]);
});

test('geçmişte altın gün: kendi hedefi tutan ve odası altın olan gün, ayrılınca da durur', async () => {
  const a = await user('altinci', 500), b = await user('altinci2', 500), d = await user('altinci3', 500), c = await roomOf(a, b, d);
  await joined(c, 10); await rule(9);
  for (const u of ['altinci', 'altinci2']) { await awake(u, 4); for (const ago of [2, 1]) await past(u, ago); }
  await root(`delete from drinks where ml = 500 and day = (now() at time zone '${TZ}')::date - 1 and account_id = (select id from accounts where username = 'altinci2')`);
  const { today } = await room(c, a), from = new Date(Date.parse(today) - 8 * 864e5).toISOString().slice(0, 10);
  const gold = async (t) => (await rpc('get_history', { p_from: from, p_to: today, p_token: t })).days.map((x) => x.gold);
  assert.deepEqual([await gold(a), await gold(b), await gold(d)], [[false, true, false], [false, true], []]);
  await rpc('leave_room', { p_code: c, p_token: a });
  assert.deepEqual(await gold(a), [false, true, false]);
});

// ---------- 017: birlikte su molası ----------

const breaks = async (c, t) => (await room(c, t)).breaks;
const inviteBreak = async (c, t, to) => rpc('invite_break', { p_code: c, p_token: t, p_to: (await room(c, to)).me });
const answer = (c, t, p_break, p_yes) => rpc('answer_break', { p_code: c, p_token: t, p_break, p_yes });
const undoDrink = (c, t) => rpc('undo_water', { p_code: c, p_token: t });
const later = (minutes) => root(`update breaks set created_at = created_at - interval '${minutes} minutes', expires_at = expires_at - interval '${minutes} minutes',
  accepted_at = accepted_at - interval '${minutes} minutes', done_at = done_at - interval '${minutes} minutes'`);

test('mola: davet, kabul, ikisi de içince tamam; yalnızca ikisi görür, sayaç artar', async () => {
  const [a, b, x] = [await user('molaA1'), await user('molaB1'), await user('molaX1')], c = await roomOf(a, b, x);
  assert.deepEqual(await breaks(c, a), []);
  await drink(c, a, 100); // davetten önceki su sayılmaz
  await inviteBreak(c, a, b);
  await inviteBreak(c, a, b); // çift dokunuş
  let [mine] = await breaks(c, a), [theirs, ...rest] = await breaks(c, b);
  const bId = (await room(c, b)).me, aId = (await room(c, a)).me;
  assert.deepEqual([mine, rest], [{ id: mine.id, with: bId, mine: true, accepted: false, me: false, friend: false, n: null }, []]);
  assert.deepEqual(theirs, { ...mine, with: aId, mine: false });
  assert.deepEqual([await breaks(c, x), await breaks(c, crypto.randomUUID())], [[], []]);
  await answer(c, x, mine.id, true); // başkası ve çağıranın kendisi kabul edemez
  await answer(c, a, mine.id, true);
  assert.equal((await breaks(c, a))[0].accepted, false);
  await answer(c, b, mine.id, true);
  const accepted = (await owner(`select accepted_at::text as at from breaks where id = ${mine.id}`))[0].at;
  await answer(c, b, mine.id, true);
  await answer(c, b, mine.id, false); // kabulden sonra geri dönmez
  assert.equal((await owner(`select accepted_at::text as at from breaks where id = ${mine.id}`))[0].at, accepted);
  await rpc('add_water', { p_code: c, p_token: b, p_ml: 200, p_yesterday: true }); // düne eklenen sayılmaz
  await drink(c, x);
  assert.deepEqual((await breaks(c, b)).map((m) => [m.accepted, m.me, m.friend]), [[true, false, false]]);
  await drink(c, b, 200);
  assert.deepEqual((await breaks(c, a)).map((m) => [m.me, m.friend, m.n]), [[false, true, null]]);
  await drink(c, a, 200);
  assert.deepEqual([(await breaks(c, a))[0].n, (await breaks(c, b))[0].n, await breaks(c, x)], [1, 1, []]);
  await undoDrink(c, a); await drink(c, a); // biten mola geri alınmaz, ikinci kez sayılmaz
  assert.deepEqual((await breaks(c, a)).map((m) => m.n), [1]);
  // Karşı yönden ikinci mola: bekleme yalnızca çağırana
  await assert.rejects(inviteBreak(c, a, b), /break_wait/);
  await inviteBreak(c, b, a); await drink(c, a); await drink(c, b);
  assert.deepEqual((await breaks(c, a)).map((m) => m.n), [1, 2]);
  await later(12 * 60 + 1);
  assert.deepEqual(await breaks(c, a), []);
});

test('mola: kabul etmeden içen katılmış sayılır, geri alınan su sayılmaz', async () => {
  const a = await user('molaA2'), b = await user('molaB2'), c = await roomOf(a, b);
  await inviteBreak(c, a, b);
  await later(25);
  await drink(c, b);
  assert.deepEqual((await owner('select accepted_at is not null as yes, done_at from breaks order by id desc limit 1'))[0], { yes: true, done_at: null });
  await undoDrink(c, b);
  await later(20); // içince yarım saat baştan başladı
  await drink(c, a);
  assert.deepEqual((await breaks(c, a)).map((m) => [m.accepted, m.me, m.friend, m.n]), [[true, true, false, null]]);
  await undoDrink(c, a); await drink(c, b);
  assert.equal((await breaks(c, a))[0].n, null);
  await drink(c, b); await undoDrink(c, b); // ilk bardak duruyor
  await drink(c, a);
  assert.equal((await breaks(c, a))[0].n, 1);
});

test('mola: süre dolunca sessizce kaybolur, saatte bir aynı kişi çağrılır', async () => {
  const a = await user('molaA3'), b = await user('molaB3'), c = await roomOf(a, b);
  await inviteBreak(c, a, b);
  const [{ id }] = await breaks(c, b);
  await later(31);
  await answer(c, b, id, true);
  assert.deepEqual([await breaks(c, a), await breaks(c, b)], [[], []]);
  await drink(c, a); await drink(c, b);
  assert.deepEqual(await breaks(c, a), []);
  await assert.rejects(inviteBreak(c, a, b), /break_wait/);
  await later(30);
  await inviteBreak(c, a, b);
  await answer(c, b, (await breaks(c, b))[0].id, true);
  await later(31); // kabul edildi ama içilmedi
  assert.deepEqual(await breaks(c, a), []);
});

test('mola: "Şimdi değil" çağırana söylenmez; sonra kendisi çağırırsa kabul sayılır', async () => {
  const a = await user('molaA4'), b = await user('molaB4'), c = await roomOf(a, b);
  await inviteBreak(c, a, b);
  const [before] = await breaks(c, a);
  await answer(c, b, before.id, false);
  assert.deepEqual([await breaks(c, a), await breaks(c, b)], [[before], []]);
  await inviteBreak(c, a, b); // yeniden rahatsız etmez
  assert.deepEqual(await breaks(c, b), []);
  await drink(c, b); await drink(c, a);
  assert.deepEqual(await breaks(c, a), [{ ...before, me: true }]); // geri çeviren, içince katılmış olmaz
  await inviteBreak(c, b, a);
  assert.deepEqual((await breaks(c, b)).map((m) => [m.id, m.accepted, m.friend]), [[before.id, true, true]]);
  await drink(c, b);
  assert.equal((await breaks(c, a))[0].n, 1);
});

test('mola: ikisi aynı anda çağırırsa tek mola açılır ve kabul edilmiş olur', async () => {
  const a = await user('molaA5'), b = await user('molaB5'), c = await roomOf(a, b);
  await Promise.all([inviteBreak(c, a, b), inviteBreak(c, b, a)]);
  assert.deepEqual([(await breaks(c, a)).map((m) => m.accepted), (await breaks(c, b)).length], [[true], 1]);
});

test('mola: saatte en çok 3 davet gider, 3 davet gelir', async () => {
  const all = [];
  for (const i of [1, 2, 3, 4, 5]) all.push(await user('molaSinir' + i));
  const [a, b, d, e, f] = all, c = await roomOf(...all);
  for (const t of [b, d, e]) await inviteBreak(c, a, t);
  await assert.rejects(inviteBreak(c, a, f), /break_many/);
  for (const t of [b, d]) await inviteBreak(c, t, f);
  await inviteBreak(c, e, f);
  await assert.rejects(inviteBreak(c, a, f), /break_many/);
  const g = await user('molaSinir6');
  await rpc('join_room', { p_code: c, p_token: g });
  await assert.rejects(inviteBreak(c, g, f), /break_busy/);
  await later(61);
  await inviteBreak(c, g, f);
});

test('mola: engellenene davet gitmez, o da fark etmez', async () => {
  const a = await user('molaA7'), b = await user('molaB7'), c = await roomOf(a, b);
  const bId = (await room(c, b)).me, block = (p_block) => rpc('block_member', { p_code: c, p_token: a, p_member: bId, p_block });
  await block(true);
  await assert.rejects(inviteBreak(c, a, b), /bad_target/);
  await inviteBreak(c, b, a);
  assert.deepEqual([(await breaks(c, b)).map((m) => [m.mine, m.accepted]), await breaks(c, a)], [[[true, false]], []]);
  await drink(c, b); await drink(c, a);
  assert.deepEqual((await breaks(c, b)).map((m) => [m.me, m.friend, m.n]), [[true, false, null]]);
  await block(false); await later(61);
  await inviteBreak(c, b, a); await drink(c, a); await block(true); await drink(c, b); // molanın ortasında engel
  assert.deepEqual([(await breaks(c, b)).at(-1).n, await breaks(c, a)], [null, []]);
});

test('mola: odadan ayrılan, çıkarılan ya da odası silinen için biter', async () => {
  const a = await user('molaA8'), b = await user('molaB8'), c = await roomOf(a, b), c2 = await roomOf(a, b);
  const ends = [() => rpc('leave_room', { p_code: c, p_token: b }),
    async () => rpc('remove_member', { p_code: c, p_token: a, p_member: (await room(c, b)).me }),
    () => rpc('delete_room', { p_code: c, p_token: a })];
  for (const [i, end] of ends.entries()) {
    await inviteBreak(c, a, b);
    if (i) await answer(c, b, (await breaks(c, b))[0].id, true);
    assert.equal((await breaks(c2, a)).length, 1);
    await end();
    assert.deepEqual([await breaks(c2, a), await breaks(c2, b)], [[], []]);
    await drink(c2, a); await drink(c2, b);
    assert.deepEqual(await breaks(c2, a), []);
    if (i < 2) await rpc('join_room', { p_code: c, p_token: b });
    await later(61);
  }
  await assert.rejects(inviteBreak(c2, a, a), /bad_target/);
  await rpc('leave_room', { p_code: c2, p_token: b });
  await assert.rejects(rpc('invite_break', { p_code: c2, p_token: a, p_to: crypto.randomUUID() }), /bad_target/);
  await assert.rejects(rpc('invite_break', { p_code: c2, p_token: b, p_to: crypto.randomUUID() }), /not_member/);
});

test('mola: birkaç ortak odada tektir, her ortak odada görünür, su başka odadan da sayılır', async () => {
  const a = await user('molaA9'), b = await user('molaB9'), c = await roomOf(a, b), c2 = await roomOf(b, a), own = await roomOf(b);
  await inviteBreak(c, a, b);
  const [inC2] = await breaks(c2, b);
  assert.equal(inC2.with, (await room(c2, a)).me);
  await inviteBreak(c2, a, b); // öbür odadan yeniden: aynı mola
  assert.equal((await breaks(c, a)).length, 1);
  await answer(c2, b, inC2.id, true);
  await drink(own, b); await drink(c, a);
  assert.deepEqual([(await breaks(c, a))[0].n, (await breaks(c2, b))[0].n, await breaks(own, b)], [1, 1, []]);
});

test('mola bildirimi: bir kez gider, sessiz saatte ve geri çevrilince gitmez', async () => {
  for (const f of ['017_mola', '019_oda_hali']) // ikinci kez çalıştırmak zararsız
    await db.exec(`reset role; ${await readFile(new URL(`../supabase/${f}.sql`, import.meta.url), 'utf8')}; set role anon`);
  const a = await user('Deniz17'), b = await user('molaB10'), c = await roomOf(a, b);
  const sub = (from = null, to = null) => rpc('save_push', { p_code: c, p_token: b, p_endpoint: 'https://fcm.googleapis.com/fcm/send/b17',
    p_p256dh: 'k', p_auth: 'a', p_every: null, p_quiet_from: from, p_quiet_to: to });
  const claim = () => admin('select title, body, code from public.claim_push()');
  const calls = async () => (await owner('select count(*)::int n from net.calls'))[0].n;
  await sub(); await claim();
  const before = await calls();
  await inviteBreak(c, a, b); await inviteBreak(c, a, b);
  assert.equal(await calls(), before + 1);
  assert.deepEqual(await claim(), [{ title: 'Su molası', body: 'Deniz17 birlikte su molası vermek istiyor.', code: c }]);
  assert.deepEqual(await claim(), []);
  assert.deepEqual([(await room(c, b)).nudges, (await room(c, b)).nudge], [[], null]); // eski sürüm pencere açmaz
  await later(61); await sub('00:00', '24:00'); await inviteBreak(c, a, b);
  assert.deepEqual(await claim(), []);
  assert.equal((await breaks(c, b)).length, 1); // uygulamada yine görünür
  await sub();
  assert.deepEqual(await claim(), []);
  await later(61); await inviteBreak(c, a, b); await answer(c, b, (await breaks(c, b))[0].id, false);
  assert.deepEqual(await claim(), []);
  await later(61); await inviteBreak(c, a, b); await later(11);
  assert.deepEqual(await claim(), []); // gönderici geç kaldı
});

test('mola: tabloya ve iç fonksiyonlara erişim yok, eski davetler silinir, sayaç kalır', async () => {
  for (const sql of ['select * from breaks', 'insert into breaks (from_id, to_id, room_code) select null, null, null', 'update breaks set done_at = now()', 'delete from breaks',
    `select room_breaks('x', '${A}')`, `select has_blocked('${A}', '${A}')`, 'select claim_push()'])
    await assert.rejects(db.query(sql), /permission denied/, sql);
  await later(60 * 24 * 3);
  const done = async () => (await owner('select count(*)::int n, count(done_at)::int d from breaks'))[0], { d } = await done();
  await owner((await owner(`select command from cron.job where name = 'sipsync-mola'`))[0].command);
  assert.deepEqual(await done(), { n: d, d });
  assert.ok(d > 0);

});

test('020: istatistikleri yalnızca yönetici görür, isimsiz sayaçlar ve geri dönüş doğru', async () => {
  const a = await user('yonetici1', 500), b = await user('dostlu1', 500), y = await user('yalniz1', 500), g = await user('gizli1', 500);
  const stats = (t) => rpc('get_stats', { p_token: t });
  assert.deepEqual([await stats(a), await stats(crypto.randomUUID())], [null, null]);
  await root(`insert into stat_people (account_id, admin) select id, true from accounts where username = 'yonetici1'`);
  const was = await stats(a), add = (k, r, n = 1) => (r.counts[k] ?? 0) + n;
  await root(`insert into stat_people (account_id, hidden) select id, true from accounts where username = 'gizli1'`);
  assert.equal((await stats(a)).users, was.users - 1);
  // sekiz gün önce kaydolan üç kişi: biri arkadaşlı ve döndü, biri yalnız ve dönmedi
  const c = await roomOf(a, b), solo = await roomOf(y);
  await root(`update accounts set created_at = now() - interval '8 days' where username in ('yonetici1', 'dostlu1', 'yalniz1');
    update members set created_at = now() - interval '8 days' where room_code in ('${c}', '${solo}')`);
  const week = async () => (await stats(a)).back.find((x) => x.n === 7), w0 = await week();
  await drink(c, b); await drink(c, b); await past('yalniz1', 8);
  const w1 = await week();
  assert.deepEqual([w1.friends_back - w0.friends_back, w1.all_back - w0.all_back], [1, 1]);
  await rpc('send_nudge', { p_code: c, p_token: a, p_to: (await room(c, b)).me, p_message: 'gizli kalsın' });
  await drink(c, b, 100);
  await inviteBreak(c, a, b); await drink(c, b, 100); await drink(c, a, 100);
  for (const n of ['ac_ios', 'davet_ac', 'uydurma']) await rpc('stat', { p_name: n });
  const now = await stats(a);
  assert.deepEqual(['durtme', 'durtme_ise', 'ac_ios', 'davet_ac', 'mola', 'mola_kabul', 'mola_tamam'].map((k) => now.counts[k]), ['durtme', 'durtme_ise', 'ac_ios', 'davet_ac', 'mola', 'mola_kabul', 'mola_tamam'].map((k) => add(k, was)));
  assert.equal(now.counts.uydurma, undefined);
  assert.doesNotMatch(JSON.stringify(now), /yonetici1|dostlu1|gizli|"ml"/);
  for (const sql of ['select * from stat_days', 'select * from stat_people', `select count_stat('x')`]) await assert.rejects(db.query(sql), /permission denied/, sql);
});
