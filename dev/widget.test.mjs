import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

// Widget çizimini iPhone'da JavaScriptCore çalıştırır, Cizer.swift yalnızca aşağıdaki parçaları bilir
const read = (path) => readFile(new URL('../' + path, import.meta.url), 'utf8');
const ciz = runInNewContext(await read('animals.js') + ';' + await read('ios/App/Widget/cizim.js') + ';ciz');

test('widget: her hayvan, vakit, boy ve kalabalık, Cizer.swift\'in bildiği parçalarla çizilir', () => {
  const kisi = (i) => ({ n: 'KahveCanavarı<' + i, p: [0, 40, 100][i % 3], c: ['pembe', 'mor', 'turkuaz'][i % 3] });
  for (const stil of ['ada', 'selfi']) for (const boy of ['s', 'm', 'l']) for (let d = 0; d < 7; d++)
    for (const t of ['sabah', 'ogle', 'aksam', 'hedef', 'gece']) for (let n = 0; n <= 19; n++) for (const ml of [0, 50, 900, 20000]) {
      const { svg, plus } = JSON.parse(ciz(stil, boy, { ml, goal: 900, color: 'mavi', d, t, dark: n % 2 > 0, mono: n % 5 === 4, o: [undefined, '', 'sari', 'turuncu', 'mavi', 'beyaz', 'koyu', 'kalpli', 'cicekli', 'yildizli', 'deniz', 'yeni'][n % 12], fr: Array.from({ length: n }, (_, i) => kisi(i)) }));
      const where = [stil, boy, d, t, n, ml].join(' ');
      assert.equal(plus.length, 3, where);
      assert.doesNotMatch(svg, /NaN|undefined|class=|Canavarı</, where);
      for (const [, tag] of svg.matchAll(/<(\w+)/g)) assert.ok(['svg', 'g', 'path', 'ellipse', 'circle', 'rect', 'text', 'clipPath'].includes(tag), tag);
      for (const [, path] of svg.matchAll(/ d="([^"]*)"/g)) assert.doesNotMatch(path, /[^MLHVCSQTZmlhvcsqtze\d\s.,-]/, path);
    }
});

test('widget: oda renginde saat geçince zemin değişmez, saate göre seçilince değişir', () => {
  const zemin = (stil, hal) => JSON.parse(ciz(stil, 'm', { ml: 900, goal: 2000, color: 'mavi', d: 5, ...hal })).svg.match(/<rect[^>]*fill="(#\w+)"/)[1];
  for (const stil of ['ada', 'selfi']) {
    const renk = (o, dark) => new Set(['sabah', 'ogle', 'aksam', 'hedef', 'gece'].map((t) => zemin(stil, { t, o, dark })));
    assert.equal(renk('kalpli').size, 1);
    assert.equal(renk(undefined).size, 5);
    assert.deepEqual([...renk('')], [...renk('sari')]);
    assert.deepEqual([...renk('', true)], [...renk('koyu')]); // telefona göre
    assert.deepEqual([...renk('yeni')], [...renk('sari')]); // bilinmeyen tema
  }
});
