import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from './db.mjs';

const TZ = 'Europe/Istanbul';
const PASS = 'gizli-sifre';

// Hesap sistemi gelmeden önceki iki kullanıcı: aynı odada, biri dün altın rozet günü yaşamış
const OLD_A = crypto.randomUUID(), OLD_B = crypto.randomUUID(), OLD_B2 = crypto.randomUUID();
let oldRoom;
const { db, rpc } = await openDb(async (db, rpc) => {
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
});

const admin = async (sql) => {
  await db.exec('reset role; set role service_role');
  try { return (await db.query(sql)).rows; } finally { await db.exec('reset role; set role anon'); }
};
const root = (sql) => db.exec(`reset role; ${sql}; set role anon`);
const room = (c, t) => rpc('get_room', { p_code: c, p_token: t });
const profile = (t) => rpc('get_profile', { p_token: t });
const login = (u, p, t) => rpc('login', { p_username: u, p_password: p, p_tz: TZ, p_token: t });
const register = (u, t, p = PASS) => rpc('register', { p_username: u, p_password: p, p_tz: TZ, p_token: t });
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
  await rpc('change_password', { p_password: 'ucuncu-sifre', p_token: t3 });
  assert.equal(await profile(t2), null);
  await rpc('logout', { p_endpoint: null, p_token: t3 });
  assert.equal(await profile(t3), null);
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
    await assert.rejects(rpc('change_password', { p_password: 'abcdefgh', p_token: t }), /no_session/);
  }
  assert.equal((await room(code, crypto.randomUUID())).me, null);
});

test('tablolara ve iç fonksiyonlara doğrudan erişim yok', async () => {
  for (const sql of ['select * from members', 'select * from rooms', 'select * from accounts', 'select * from sessions',
    'select * from cheers', 'select * from push_keys', 'select * from push_subs', 'update drinks set ml = 1', 'delete from drinks',
    `insert into rooms values ('x')`, `select require_member('${code}', '${A}')`, `select require_account('${A}')`,
    `select set_password('${A}', 'abcdefgh')`, `select open_session('${A}', '${A}')`, 'select claim_push()', 'select kick_push()',
    `select init_push_keys('a','b')`, `select two_weeks('${A}')`, `select last_drink('${A}')`])
    await assert.rejects(db.query(sql), /permission denied/, sql);
});

test('hesap bilgisi odaya sızmaz', async () => {
  assert.deepEqual(Object.keys((await room(code, B)).members[0]).sort(), ['color', 'goal', 'id', 'name', 'streak', 'total']);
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
  assert.deepEqual([f.name, f.streak, f.week.length], ['profilP', 1, 14]);
  assert.deepEqual(f.week.at(-1), { day: (await room(c, P)).today, total: 500, goal: 500 });
  assert.deepEqual((await profile(P)).week, f.week);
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
