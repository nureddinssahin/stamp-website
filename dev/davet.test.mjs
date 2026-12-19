import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { openDb } from './db.mjs';

// app.js tarayıcıda çalışır, yalnızca başlık fonksiyonu alınır
const app = await readFile(new URL('../app.js', import.meta.url), 'utf8');
const waitingTitle = runInNewContext(app.match(/^function waitingTitle.*$/m)[0] + '; waitingTitle');

test('davet başlığı: birkaç ad, kalanı sayı', () => {
  assert.equal(waitingTitle([]), 'Bu oda seni bekliyor');
  assert.equal(waitingTitle(['Elif']), 'Elif seni bekliyor');
  assert.equal(waitingTitle(['Elif', 'Kaan']), 'Elif ve Kaan seni bekliyor');
  assert.equal(waitingTitle(['Elif', 'Kaan', 'Can']), 'Elif, Kaan ve Can seni bekliyor');
  assert.equal(waitingTitle(['Elif', 'Kaan', 'Can', 'Ece']), 'Elif, Kaan ve 2 kişi daha seni bekliyor');
  assert.equal(waitingTitle(Array(20).fill('Elif')), 'Elif, Elif ve 18 kişi daha seni bekliyor');
});

test('davet: hesabı olmayan odadakileri görür, akışı görmez; kod aynı şifreyle yenilenebilir', async () => {
  const { rpc } = await openDb();
  const [a, b, c, guest] = Array.from({ length: 4 }, () => crypto.randomUUID());
  await rpc('register', { p_username: 'Elif', p_password: 'sifre-1234', p_tz: 'Europe/Istanbul', p_token: a });
  const code = await rpc('create_room', { p_token: a });
  await rpc('add_water', { p_code: code, p_ml: 500, p_token: a });

  const room = await rpc('get_room', { p_code: code, p_token: guest });
  assert.equal(room.me, null);
  assert.deepEqual(room.members.map((m) => [m.name, m.total]), [['Elif', 500]]);
  assert.deepEqual(room.feed, []);
  assert.equal(await rpc('get_room', { p_code: 'yok', p_token: guest }), null);

  // Kayıt cevabı kaybolursa app.js aynı şifreyle yeni kod ister (renew)
  await rpc('register', { p_username: 'Kaan', p_password: 'sifre-1234', p_tz: 'Europe/Istanbul', p_token: guest, p_new: b });
  const { status, recovery } = await rpc('change_password', { p_old: 'sifre-1234', p_password: 'sifre-1234', p_token: b, p_new: c });
  assert.equal(status, 'ok');
  assert.match(recovery, /^\S+$/); // su_recovery boşlukla ayrılır
  assert.equal((await rpc('get_profile', { p_token: c })).username, 'Kaan');
});
