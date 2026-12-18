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
