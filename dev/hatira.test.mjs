import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { openDb } from './db.mjs';

const TZ = 'Europe/Istanbul';
const { db, rpc } = await openDb();
const root = (sql) => db.exec(`reset role; ${sql}; set role anon`);
const rows = async (sql) => {
  await db.exec('reset role');
  try { return (await db.query(sql)).rows; } finally { await db.exec('set role anon'); }
};
const week = (c, t) => rpc('get_week', { p_code: c, p_token: t });
const glass = (c, t, day) => rpc('first_glass', { p_code: c, p_token: t, p_day: day });
async function user(name, tz = TZ) {
  const t = crypto.randomUUID();
  await rpc('register', { p_username: name, p_password: 'gizli-sifre', p_tz: tz, p_token: t });
  await rpc('update_profile', { p_goal: 500, p_color: 'mavi', p_token: t });
  return t;
}
async function roomOf(...tokens) {
  const c = await rpc('create_room', { p_token: tokens[0] });
  for (const t of tokens.slice(1)) await rpc('join_room', { p_code: c, p_token: t });
  await root(`update members set created_at = now() - interval '40 days' where room_code = '${c}'`);
  return c;
}
const addDays = (day, n) => new Date(Date.parse(day) + n * 864e5).toISOString().slice(0, 10);
// Kişinin saatine göre biten haftanın Pazartesi'si
const monday = async (tz = TZ) => (await rows(`select (date_trunc('week', now() at time zone '${tz}')::date - 7)::text as d`))[0].d;
const past = (name, day, ml = 100) => root(`insert into drinks (account_id, ml, day, goal_ml, created_at)
  select id, ${ml}, '${day}', goal_ml, '${day}'::date + interval '12 hours' from accounts where username = '${name}'`);

test('hatıra: biten haftanın altını, kalbi, işe yarayan dürtmesi ve en canlı günü; adsız, ml’siz', async () => {
  const a = await user('hafta_a'), b = await user('hafta_b'), c = await roomOf(a, b), mon = await monday();
  for (const n of [0, 2, 6]) for (const u of ['hafta_a', 'hafta_b']) await past(u, addDays(mon, n), n ? 500 : 100);
  await past('hafta_a', addDays(mon, 2));
  for (const n of [-1, 7]) for (const u of ['hafta_a', 'hafta_b']) for (let i = 0; i < 3; i++) await past(u, addDays(mon, n), 500); // önceki Pazar ve bu Pazartesi sayılmaz
  await root(`insert into cheers (drink_id, member_id) select d.id, m.id from drinks d join accounts x on x.id = d.account_id
    join members m on m.room_code = '${c}' and m.account_id <> x.id where x.username like 'hafta_%' and d.day in ('${mon}', '${addDays(mon, 7)}')`);
  await root(`insert into room_weeks values ('${c}', '${mon}', 4), ('${c}', '${addDays(mon, 7)}', 9)`);
  const got = await week(c, a);
  assert.deepEqual(got, { week: mon, days: [0, 2, 6].map((n) => addDays(mon, n)), gold: [2, 6].map((n) => addDays(mon, n)), hearts: 2, nudges: 4, best: mon });
  assert.deepEqual(await week(c, b), got);
  for (const t of [crypto.randomUUID(), await user('hafta_yabanci'), null]) assert.equal(await week(c, t), null);
  await root(`delete from room_weeks where room_code = '${c}'`);
  assert.equal((await week(c, a)).nudges, null); // 018'den önceki hafta: satır hiç gösterilmez

  // Engellenen: kalbi ve suyu sayılmaz, dürtme sayısı söylenmez
  await root(`insert into room_weeks values ('${c}', '${mon}', 4)`);
  const d = await user('hafta_d');
  await rpc('join_room', { p_code: c, p_token: d });
  await root(`update members set created_at = now() - interval '40 days' where room_code = '${c}'`);
  for (const n of [0, 2, 6]) await past('hafta_d', addDays(mon, n));
  await rpc('block_member', { p_code: c, p_token: a, p_member: (await rpc('get_room', { p_code: c, p_token: b })).me, p_block: true });
  const blocked = await week(c, a);
  assert.deepEqual([blocked.hearts, blocked.nudges], [0, null]);
  assert.deepEqual([(await week(c, d)).hearts, (await week(c, d)).nudges], [2, 4]);
});

test('hatıra: iki kişinin su eklediği üç gün olmadan görünmez', async () => {
  const a = await user('esik_a'), b = await user('esik_b'), c = await roomOf(a, b), mon = await monday();
  for (const n of [0, 1, 2, 3, 4]) await past('esik_a', addDays(mon, n), 500);
  assert.equal(await week(c, a), null); // tek kişilik hafta
  for (const n of [0, 1]) await past('esik_b', addDays(mon, n));
  assert.equal(await week(c, a), null);
  await past('esik_b', addDays(mon, 4));
  assert.deepEqual((await week(c, a)).gold, []);
  assert.equal((await week(c, a)).days.length, 5);
});

test('hatıra: ayrılanın odadaki günleri sayılır, o hafta odada olmayan ve ayrılan göremez', async () => {
  const a = await user('ayri_a'), b = await user('ayri_b'), y = await user('ayri_yeni'), c = await roomOf(a, b, y), mon = await monday();
  for (const n of [0, 1, 2, 4]) for (const u of ['ayri_a', 'ayri_b']) await past(u, addDays(mon, n));
  const at = (name, column, when) => root(`update members set ${column} = '${when}+03' where room_code = '${c}' and account_id = (select id from accounts where username = '${name}')`);
  await at('ayri_b', 'left_at', addDays(mon, 2) + 'T12:00');
  await at('ayri_yeni', 'created_at', addDays(mon, 7) + 'T00:30');
  assert.equal((await week(c, a)).days.length, 4);
  assert.deepEqual([await week(c, b), await week(c, y)], [null, null]);
  await at('ayri_b', 'left_at', addDays(mon, 1) + 'T12:00');
  assert.equal(await week(c, a), null); // ayrıldıktan sonraki günü odaya sayılmaz, iki ortak gün kalır
});

test('hatıra: hafta kişinin kendi saat dilimine göre biter', async () => {
  for (const [i, tz] of ['Pacific/Kiritimati', 'Pacific/Pago_Pago'].entries()) { // aralarında 25 saat
    const a = await user('saat_a' + i, tz), b = await user('saat_b' + i, tz), c = await roomOf(a, b), mon = await monday(tz);
    for (const n of [0, 3, 6]) for (const u of ['saat_a', 'saat_b']) await past(u + i, addDays(mon, n));
    assert.deepEqual([(await week(c, a)).week, (await week(c, a)).days.at(-1)], [mon, addDays(mon, 6)]);
  }
});

test('işe yarayan dürtme haftaya yazılır; dürtme silinse ve dosya yeniden çalışsa da sayı kalır', async () => {
  const a = await user('durt_a'), b = await user('durt_b'), c = await roomOf(a, b), to = (await rpc('get_room', { p_code: c, p_token: b })).me;
  const nudge = async () => {
    await root(`update nudges set created_at = created_at - interval '2 minutes'`);
    await rpc('send_nudge', { p_code: c, p_token: a, p_to: to, p_message: 'Su molası!' });
  };
  const drink = () => rpc('add_water', { p_code: c, p_token: b, p_ml: 100 });
  const count = async () => (await rows(`select * from room_weeks where room_code = '${c}'`)).map((r) => r.nudges);
  await drink();
  assert.deepEqual(await count(), []); // dürtülmeden içti
  await nudge(); await nudge(); await drink(); // art arda iki dürtme, tek bardak
  assert.deepEqual(await count(), [1]);
  await drink();
  assert.deepEqual(await count(), [1]);
  await nudge(); await drink();
  assert.deepEqual(await count(), [2]);
  await root(`update nudges set created_at = now() - interval '3 days'; ${(await rows(`select command from cron.job where name = 'sipsync-temizlik'`))[0].command}`);
  assert.equal((await rows('select 1 from nudge_drinks')).length, 0);
  await root(await readFile(new URL('../supabase/018_hatira.sql', import.meta.url), 'utf8'));
  assert.deepEqual(await count(), [2]);
  assert.deepEqual(Object.keys((await rows('select * from room_weeks'))[0]).sort(), ['nudges', 'room_code', 'week']);
  await nudge(); await drink();
  assert.deepEqual(await count(), [3]); // tetikleyici iki kez kurulmadı
  await assert.rejects(db.query('select * from room_weeks'), /permission denied/);
});

test('ilk bardak: tekrarlanan istek ikinci bardağı yazmaz, dolu hesaba dokunmaz, gün değiştiyse düne yazılır', async () => {
  const today = (await rows(`select (now() at time zone '${TZ}')::date::text as d`))[0].d;
  const history = async (t) => (await rpc('get_history', { p_from: addDays(today, -9), p_to: today, p_token: t })).days.map((d) => [d.day, d.total]);

  const a = await user('ilk_a'), c = await rpc('create_room', { p_token: a });
  assert.deepEqual([await glass(c, a, today), await glass(c, a, today)], [true, false]);
  assert.deepEqual(await history(a), [[today, 200]]);

  const b = await user('ilk_b'), c2 = await rpc('create_room', { p_token: b });
  assert.deepEqual([await glass(c2, b, addDays(today, -2)), await glass(c2, b, addDays(today, 1)), await glass(c2, b, null)], [false, false, false]);
  assert.equal(await glass(c2, b, addDays(today, -1)), true);
  assert.equal(await glass(c2, b, today), false);
  assert.deepEqual(await history(b), [[addDays(today, -1), 200]]);

  const d = await user('ilk_d'), c3 = await rpc('create_room', { p_token: d });
  await past('ilk_d', addDays(today, -5));
  assert.equal(await glass(c3, d, today), false); // eski hesap
  await assert.rejects(glass(c3, a, today), /not_member/);
});

// ilk.js'in taşıma kuralı: kesin cevapta kayıt silinir, cevap kaybolduysa durur ve yeniden sorulur
test('ilk bardak: cihazdaki kayıt ancak kesin cevapta silinir', async () => {
  const src = await readFile(new URL('../ilk.js', import.meta.url), 'utf8');
  const run = async (results, day = '2026-12-19') => {
    const store = { su_ilk: JSON.stringify({ day, friend: true }) }, calls = [];
    const env = {
      localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; }, removeItem: (k) => { delete store[k]; } },
      toast() {}, today: '2026-12-19',
      save: async (fn) => {
        calls.push(fn);
        const r = results.shift();
        if (r instanceof Error) throw r;
        return r;
      },
    };
    const carryGlass = runInNewContext(src + '; deviceDay = () => today; carryGlass', env);
    const error = await carryGlass('oda').then(() => null, (e) => e);
    return [calls, JSON.parse(store.su_ilk ?? 'null'), error];
  };
  const lost = Object.assign(new Error('x'), { lost: true }), missing = new Error('yok');
  assert.deepEqual(await run([true]), [['first_glass'], { invite: true }, null]);
  assert.deepEqual(await run([lost]), [['first_glass'], { day: '2026-12-19', friend: true }, lost]);
  assert.deepEqual(await run([missing, null]), [['first_glass', 'add_water'], { invite: true }, null]); // 018 henüz yok
  assert.deepEqual(await run([missing, lost]), [['first_glass', 'add_water'], { invite: true }, null]); // en çok bir kez
  assert.deepEqual((await run([missing], '2026-12-18'))[0], ['first_glass']);
});
