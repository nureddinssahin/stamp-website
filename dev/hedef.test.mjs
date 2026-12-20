import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

// app.js tarayıcıda çalışır, yalnızca hesap fonksiyonu alınır
const app = await readFile(new URL('../app.js', import.meta.url), 'utf8');
const waterGoal = runInNewContext(app.match(/^function waterGoal.*$/m)[0] + '; waterGoal');

test('kiloya göre su hedefi: 33 ml/kg, spor +500, 100 ml yuvarlama, 1.500-4.000 sınırı', () => {
  assert.equal(waterGoal(70, false), 2300); // 2310
  assert.equal(waterGoal(70, true), 2800);
  assert.equal(waterGoal(68.5, false), 2300); // 2260,5
  assert.equal(waterGoal(65, false), 2100); // 2145
  assert.equal(waterGoal(40, false), 1500); // 1320
  assert.equal(waterGoal(30, true), 1500); // 1490
  assert.equal(waterGoal(110, true), 4000); // 4130
  assert.equal(waterGoal(250, false), 4000);
});

test('altın rozet mesajı: uyuyan beklenmez, kendi hedefi dolmayana verilmez, 015 yoksa eski kural', () => {
  const goldToday = runInNewContext(app.match(/^function goldToday[\s\S]*?^}/m)[0] + '; goldToday');
  const s = (totals, more) => ({ me: 0, members: totals.map((total, id) => ({ id, total, goal: 500 })), ...more });
  assert.equal(goldToday(s([500, 0], { gold: true })), true);
  assert.equal(goldToday(s([100, 500], { gold: true })), false); // bugün uyandım, hedefim dolmadı
  assert.equal(goldToday(s([500, 500], { gold: false, blocked: [{}] })), false);
  assert.equal(goldToday(s([500, 500], { blocked: [] })), true);
  assert.equal(goldToday(s([500, 0], { blocked: [] })), false);
  assert.equal(goldToday(s([500, 500], { blocked: [{}] })), false);
  assert.equal(goldToday(s([500])), false);
});

test('odanın altın satırı: ekler doğru, az kişi kalınca kimseyi göstermez, 016 yoksa hiç çıkmaz', () => {
  const roomDay = runInNewContext(['goldToday', 'roomDay'].map((f) => app.match(new RegExp(`^function ${f}[\\s\\S]*?^}`, 'm'))[0]).join('\n') + '; roomDay');
  const s = (total, done, more) => ({ me: 0, today: '2026-12-19', streak: 4, members: [500, 0].map((t, id) => ({ id, total: t, goal: 500 })), room_day: { total, done }, ...more });
  const text = (...a) => roomDay(s(...a)).text;
  assert.equal(roomDay(s(3, 2)).title, 'Bugünün altın kaplumbağası');
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 16, 19].map((n) => text(20, n).split(' ')[2]),
    ["1'i", "2'si", "3'ü", "4'ü", "5'i", "6'sı", "7'si", "8'i", "9'u", "10'u", "11'i", "16'sı", "19'u"]);
  assert.equal(text(3, 0), '3 kişi hedefine doğru gidiyor');
  assert.deepEqual([text(1, 1), roomDay(s(1, 1)).filled, roomDay(s(0, 0)).filled], ['İki kişi tamamlayınca altın olur', 50, 0]);
  assert.deepEqual([roomDay(s(2, 2, { gold: true })).title, text(2, 2, { gold: true })], ['Bugün altın kazandınız!', 'Ortak seri 4 gün']);
  assert.equal(roomDay(s(2, 2, { gold: true, me: 1 })).title, 'Oda bugün altın kazandı!'); // benim hedefim dolmadı
  assert.equal(roomDay(s(2, 2, { room_day: undefined })), null);
  assert.equal(roomDay(s(2, 1, { members: [{ id: 0, total: 0, goal: 500 }] })), null);
});

test('hayvanın yüzü: uykulu, uyanık ve mutlu; kapalı göz yalnızca battaniyede', async () => {
  const src = await readFile(new URL('../animals.js', import.meta.url), 'utf8');
  const mood = runInNewContext(`${src}; (p, m) => { const svg = { dataset: {}, append() {}, querySelector: (q) => q !== '.blanket' ? { style: {} } : null }; blanketSvg = () => 0; fillAnimal(svg, p, m); return svg.dataset.mood; }`);
  assert.deepEqual([0, 34, 35, 99, 100].map((p) => mood(p)), ['sleepy', 'sleepy', 'awake', 'awake', 'happy']);
  assert.deepEqual([mood(0, { nap: true }), mood(80, { asleep: true }), mood(80, { asleep: true, nap: false })], ['asleep', 'asleep', 'awake']);
});
