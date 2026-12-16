import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from './db.mjs';

const { db, rpc } = await openDb();
const A = crypto.randomUUID(), B = crypto.randomUUID();
const join = { p_goal: 2000, p_tz: 'Europe/Istanbul' };
const code = await rpc('create_room', { ...join, p_name: 'Ayşe', p_token: A });
await rpc('join_room', { ...join, p_code: code, p_name: 'Barış', p_token: B });
const room = (t) => rpc('get_room', { p_code: code, p_token: t });
const totals = async () => Object.fromEntries((await room(A)).members.map((m) => [m.name, m.total]));

test('herkes yalnızca kendi suyunu değiştirir', async () => {
  await rpc('add_water', { p_code: code, p_token: A, p_ml: 500 });
  await rpc('add_water', { p_code: code, p_token: A, p_ml: 200 });
  await rpc('undo_water', { p_code: code, p_token: B });
  assert.deepEqual(await totals(), { Ayşe: 700, Barış: 0 });
  await rpc('undo_water', { p_code: code, p_token: A });
  assert.deepEqual(await totals(), { Ayşe: 500, Barış: 0 });
});

test('yanlış token ve üye id reddedilir', async () => {
  const id = (await room(A)).members[0].id;
  for (const t of [crypto.randomUUID(), id, null])
    await assert.rejects(rpc('add_water', { p_code: code, p_token: t, p_ml: 200 }), /not_member/);
  assert.equal((await room(crypto.randomUUID())).me, null);
});

test('tablolara ve iç fonksiyonlara doğrudan erişim yok', async () => {
  for (const sql of ['select * from members', 'select * from rooms', 'update drinks set ml = 1',
    'delete from drinks', `insert into rooms values ('x')`, `select require_member('${code}', '${A}')`])
    await assert.rejects(db.query(sql), /permission denied/, sql);
});

test('token ve özeti dışarı sızmaz', async () => {
  assert.deepEqual(Object.keys((await room(B)).members[0]).sort(), ['color', 'goal', 'id', 'name', 'streak', 'total']);
});

test('dürtme yalnızca hedefe gider, dakikada bir', async () => {
  const to = (await room(B)).me;
  await rpc('send_nudge', { p_code: code, p_token: A, p_to: to });
  assert.equal((await room(B)).nudge.from, 'Ayşe');
  assert.equal((await room(A)).nudge, null);
  await assert.rejects(rpc('send_nudge', { p_code: code, p_token: A, p_to: to }), /too_fast/);
});

test('geçersiz miktarlar reddedilir', async () => {
  for (const ml of [-200, 0, 2001, null])
    await assert.rejects(rpc('add_water', { p_code: code, p_token: A, p_ml: ml }));
});

test('yeni günde toplam sıfırlanır', async () => {
  await db.exec(`reset role; update drinks set day = day - 1;
    update members set created_at = created_at - interval '1 day'; set role anon`);
  assert.deepEqual(await totals(), { Ayşe: 0, Barış: 0 });
});

test('biten gün herkesin toplamıyla geçmişte durur, sonradan katılan o günde görünmez', async () => {
  await rpc('join_room', { ...join, p_code: code, p_name: 'Can', p_token: crypto.randomUUID() });
  await rpc('add_water', { p_code: code, p_token: B, p_ml: 200 });
  const { today, days } = await room(A);
  const yesterday = new Date(Date.parse(today) - 864e5).toISOString().slice(0, 10);
  assert.deepEqual(days, [{ day: yesterday, gold: false, members: [
    { name: 'Ayşe', color: 'mavi', goal: 2000, total: 500 }, { name: 'Barış', color: 'mavi', goal: 2000, total: 0 }] }]);
  assert.deepEqual((await room(crypto.randomUUID())).days, []);
});

test('hedef değişince geçmiş bozulmaz, yalnızca kendi kaydı değişir', async () => {
  await rpc('update_member', { p_code: code, p_token: A, p_name: ' Ayşegül ', p_goal: 500, p_color: 'mor' });
  const { members, days } = await room(B);
  assert.deepEqual(members.slice(0, 2).map((m) => [m.name, m.goal, m.color]), [['Ayşegül', 500, 'mor'], ['Barış', 2000, 'mavi']]);
  assert.equal(days[0].members[0].goal, 2000);
  const bad = { p_code: code, p_token: A, p_name: 'A', p_goal: 500, p_color: 'mor' };
  for (const change of [{ p_token: crypto.randomUUID() }, { p_name: ' ' }, { p_goal: 1 }, { p_color: 'x' }])
    await assert.rejects(rpc('update_member', { ...bad, ...change }));
});

test('mesajlı dürtme', async () => {
  const to = (await room(A)).me;
  await assert.rejects(rpc('send_nudge', { p_code: code, p_token: B, p_to: to, p_message: 'x'.repeat(61) }));
  await rpc('send_nudge', { p_code: code, p_token: B, p_to: to, p_message: 'Hadi!' });
  assert.equal((await room(A)).nudge.message, 'Hadi!');
});

test('seri: kişisel, ortak, bugün henüz tutmadıysa sürer, boş günde kopar', async () => {
  const [C, D] = [crypto.randomUUID(), crypto.randomUUID()];
  const small = { p_goal: 500, p_tz: 'Europe/Istanbul' };
  const c2 = await rpc('create_room', { ...small, p_name: 'C', p_token: C });
  await rpc('join_room', { ...small, p_code: c2, p_name: 'D', p_token: D });
  const read = async () => {
    const r = await rpc('get_room', { p_code: c2, p_token: C });
    return [...r.members.map((m) => m.streak), r.streak];
  };
  const nextDay = () => db.exec(`reset role; update drinks set day = day - 1;
    update members set created_at = created_at - interval '1 day'; set role anon`);
  const drink = (t, ml = 500) => rpc('add_water', { p_code: c2, p_token: t, p_ml: ml });
  assert.deepEqual(await read(), [0, 0, 0]);
  await drink(C); await drink(D, 499);
  assert.deepEqual(await read(), [1, 0, 0]);
  await nextDay(); await drink(C); await drink(D);
  assert.deepEqual(await read(), [2, 1, 1]);
  assert.equal((await rpc('get_room', { p_code: c2, p_token: C })).feed.length, 2);
  assert.equal((await rpc('get_room', { p_code: c2, p_token: A })).feed.length, 0);
  const { today, badges } = await rpc('get_room', { p_code: c2, p_token: C });
  const dow = new Date(today).getUTCDay();
  assert.deepEqual(badges, { [dow]: { n: 1, gold: 1 }, [(dow + 6) % 7]: { n: 1, gold: 0 } });
  await nextDay();
  assert.deepEqual(await read(), [2, 1, 1]);
  await nextDay();
  assert.deepEqual(await read(), [0, 0, 0]);
  const later = await rpc('get_room', { p_code: c2, p_token: C });
  assert.equal(later.best, 2); // seri kopsa da kazanılan seri rozeti kalır
  assert.deepEqual(later.days.map((d) => d.gold), [true, false]);
});

test('kalp: başkasının kaydına, bir kez; kendi kaydına ve başka odaya olmaz', async () => {
  await rpc('add_water', { p_code: code, p_token: B, p_ml: 200 });
  const drink = (await room(A)).feed.find((d) => d.name === 'Barış');
  const cheer = (t, c = code) => rpc('send_cheer', { p_code: c, p_token: t, p_drink: drink.id });
  await cheer(A); await cheer(A);
  const seen = (await room(B)).feed.find((d) => d.id === drink.id);
  assert.deepEqual([seen.cheers, seen.cheered, seen.mine], [['Ayşegül'], false, true]);
  await assert.rejects(cheer(B), /bad_target/);
  const X = crypto.randomUUID();
  const other = await rpc('create_room', { ...join, p_name: 'X', p_token: X });
  await assert.rejects(cheer(X, other), /bad_target/);
  await assert.rejects(cheer(X), /not_member/);
  await assert.rejects(db.query('select * from cheers'), /permission denied/);
  await rpc('undo_water', { p_code: code, p_token: B }); // kalpli kayıt da geri alınabilir
});

test('bildirim: doğru cihaza bir kez, sessiz saatte değil, anahtar ve adresler gizli', async () => {
  const P = crypto.randomUUID(), Q = crypto.randomUUID();
  const c3 = await rpc('create_room', { ...join, p_name: 'P', p_token: P });
  await rpc('join_room', { ...join, p_code: c3, p_name: 'Q', p_token: Q });
  const sub = { p_code: c3, p_token: Q, p_endpoint: 'https://fcm.googleapis.com/fcm/send/q', p_p256dh: 'k', p_auth: 'a',
    p_every: 60, p_quiet_from: null, p_quiet_to: null };
  const admin = async (sql) => {
    await db.exec('reset role; set role service_role');
    try { return (await db.query(sql)).rows; } finally { await db.exec('reset role; set role anon'); }
  };
  const claim = () => admin('select title, body, endpoint from public.claim_push()');
  const nudge = async () => {
    await db.exec(`reset role; update nudges set created_at = created_at - interval '2 minutes'; set role anon`);
    const to = (await rpc('get_room', { p_code: c3, p_token: Q })).me;
    await rpc('send_nudge', { p_code: c3, p_token: P, p_to: to, p_message: 'Hadi!' });
  };
  await claim(); // önceki testlerin dürtmeleri
  for (const bad of ['http://fcm.googleapis.com/x', 'https://evil.com/fcm.googleapis.com/', 'https://fcm.googleapis.com.evil.com/', 'https://evil.com/.push.apple.com/'])
    await assert.rejects(rpc('save_push', { ...sub, p_endpoint: bad }), /check constraint/, bad);
  await assert.rejects(rpc('save_push', { ...sub, p_token: crypto.randomUUID() }), /not_member/);
  await rpc('save_push', sub);
  await nudge();
  assert.deepEqual(await claim(), [{ title: 'P seni dürttü', body: 'Hadi!', endpoint: sub.p_endpoint }]);
  assert.deepEqual(await claim(), []);
  const due = () => db.exec(`reset role; update push_subs set next_at = now() - interval '1 minute'; set role anon`);
  await due();
  await rpc('save_push', sub); // sayfayı açmak sayacı sıfırlamaz
  assert.equal((await claim())[0].title, 'Su içme zamanı');
  assert.deepEqual(await claim(), []);
  const drink = (ml) => rpc('add_water', { p_code: c3, p_token: Q, p_ml: ml });
  await due(); await drink(200);
  assert.deepEqual(await claim(), []); // yeni içti: ertelendi
  await due();
  assert.equal((await claim()).length, 1);
  await drink(1800); await due();
  assert.deepEqual(await claim(), []); // hedef doldu: sustu
  assert.equal((await admin('select next_at > now() as later from public.push_subs'))[0].later, true);
  await rpc('undo_water', { p_code: c3, p_token: Q }); await due();
  assert.equal((await claim()).length, 1);
  await rpc('save_push', { ...sub, p_quiet_from: '00:00', p_quiet_to: '23:59:59' });
  await due(); await nudge();
  assert.deepEqual(await claim(), []);
  const keys = (n) => admin(`select public.init_push_keys('pub${n}', 'priv${n}') k`);
  await keys(1);
  assert.equal((await keys(2))[0].k.privateKey, 'priv1');
  assert.equal(await rpc('push_key', {}), 'pub1');
  for (const sql of ['select * from push_keys', 'select * from push_subs', 'select claim_push()', 'select kick_push()', `select init_push_keys('a','b')`])
    await assert.rejects(db.query(sql), /permission denied/, sql);
});

test('ayrılma: geçmiş ve altın rozet kalır, yetki biter, kuruculuk geçer, aynı kişi dönebilir', async () => {
  const [F, G] = [crypto.randomUUID(), crypto.randomUUID()];
  const small = { p_goal: 500, p_tz: 'Europe/Istanbul' };
  const c4 = await rpc('create_room', { ...small, p_name: 'F', p_token: F });
  await rpc('join_room', { ...small, p_code: c4, p_name: 'G', p_token: G });
  const read = (t) => rpc('get_room', { p_code: c4, p_token: t });
  const drink = (t) => rpc('add_water', { p_code: c4, p_token: t, p_ml: 500 });
  const founderId = (await read(F)).me;
  await drink(F); await drink(G);
  await db.exec(`reset role; update drinks set day = day - 1;
    update members set created_at = created_at - interval '1 day'; set role anon`);
  await drink(F);
  const before = await read(G);
  assert.equal(before.days[0].gold, true);
  await assert.rejects(rpc('leave_room', { p_code: c4, p_token: crypto.randomUUID() }), /not_member/);
  await rpc('leave_room', { p_code: c4, p_token: F });

  const after = await read(G);
  assert.deepEqual(after.members.map((m) => m.name), ['G']);
  assert.deepEqual(after.feed, []);
  assert.deepEqual([after.days, after.badges], [before.days, before.badges]);
  assert.equal(after.founder, true);
  assert.equal((await read(F)).me, null);
  for (const [fn, args] of [['add_water', { p_ml: 200 }], ['delete_room', {}], ['leave_room', {}]])
    await assert.rejects(rpc(fn, { p_code: c4, p_token: F, ...args }), /not_member/);
  await assert.rejects(rpc('send_nudge', { p_code: c4, p_token: G, p_to: founderId }), /bad_target/);

  await rpc('join_room', { ...small, p_goal: 1000, p_code: c4, p_name: 'F2', p_token: F });
  const back = await read(F);
  assert.deepEqual([back.me, back.founder, back.members.length], [founderId, true, 2]);
  assert.deepEqual([back.members[0].name, back.members[0].total, back.members[0].goal], ['F2', 500, 1000]);
});

test('odayı yalnızca kurucu siler', async () => {
  assert.equal((await room(A)).founder, true);
  assert.equal((await room(B)).founder, false);
  await assert.rejects(rpc('delete_room', { p_code: code, p_token: B }), /not_founder/);
  await assert.rejects(rpc('delete_room', { p_code: code, p_token: crypto.randomUUID() }), /not_member/);
  await rpc('delete_room', { p_code: code, p_token: A });
  assert.equal(await room(A), null);
});
