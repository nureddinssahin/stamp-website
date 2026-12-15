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
  assert.deepEqual(Object.keys((await room(B)).members[0]).sort(), ['goal', 'id', 'name', 'total']);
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
  assert.deepEqual(days, [{ day: yesterday, members: [
    { name: 'Ayşe', goal: 2000, total: 500 }, { name: 'Barış', goal: 2000, total: 0 }] }]);
  assert.deepEqual((await room(crypto.randomUUID())).days, []);
});

test('odayı yalnızca kurucu siler', async () => {
  assert.equal((await room(A)).founder, true);
  assert.equal((await room(B)).founder, false);
  await assert.rejects(rpc('delete_room', { p_code: code, p_token: B }), /not_founder/);
  await assert.rejects(rpc('delete_room', { p_code: code, p_token: crypto.randomUUID() }), /not_member/);
  await rpc('delete_room', { p_code: code, p_token: A });
  assert.equal(await room(A), null);
});
