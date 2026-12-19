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
