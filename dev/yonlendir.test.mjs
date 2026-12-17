import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

const read = (name) => readFile(new URL('../' + name, import.meta.url), 'utf8');
const script = await read('yonlendir.js');

// Kök adresi açar, gidilen adresi döndürür (null: tanıtımda kaldı). later: sayfa açıkken değişen hash
function visit({ hash = '', search = '', store = {}, standalone = false, displayMode = false, later }) {
  let to = null, onhash;
  const location = { hash, search, replace: (url) => { to = url; } };
  runInNewContext(script, {
    location, URLSearchParams, navigator: { standalone }, document: { documentElement: {} },
    matchMedia: () => ({ matches: displayMode }), localStorage: { getItem: (key) => store[key] ?? null },
    addEventListener: (type, fn) => { if (type === 'hashchange') onhash = fn; },
  });
  if (later) {
    location.hash = later;
    onhash();
  }
  return to;
}
const ROOM = '#/room/abc_D-12', USER = { su_token: 'x', su_user: 'ayse' };

test('kök adres: kim uygulamaya geçer, kim tanıtımda kalır', () => {
  assert.equal(visit({}), null);
  assert.equal(visit({ store: { su_token: 'x', su_intro: '1' } }), null, 'hesabı yok');
  assert.equal(visit({ store: { ...USER, su_out: '1' } }), null, 'çıkış yapmış');
  assert.equal(visit({ hash: '#ozellikler' }), null);

  assert.equal(visit({ hash: ROOM }), 'app' + ROOM);
  assert.equal(visit({ hash: ROOM, search: '?tanitim' }), 'app' + ROOM);
  assert.equal(visit({ later: ROOM }), 'app' + ROOM);
  assert.equal(visit({ store: USER }), 'app');
  assert.equal(visit({ standalone: true }), 'app');
  assert.equal(visit({ displayMode: true }), 'app');

  assert.equal(visit({ store: USER, search: '?tanitim' }), null);
  assert.equal(visit({ store: USER, search: '?tanitim', later: '#ozellikler' }), null);
});

// Tanıtım sayfası yenilenirken bu satırlar düşerse davet linkleri ve ana ekran uygulaması bozulur
test('index.html yönlendirmeyi ve manifest\'i yükler', async () => {
  const head = (await read('index.html')).split('</head>')[0];
  assert.match(head, /<script src="yonlendir\.js[^>]*"><\/script>/);
  assert.match(head, /rel="manifest"/);
  assert.match(head, /manifest-src 'self'/);
});

test('vercel.json /app adresini açar, html adreslerini yönlendirmez', async () => {
  const { rewrites, cleanUrls } = JSON.parse(await read('vercel.json'));
  assert.deepEqual(rewrites, [{ source: '/app', destination: '/app.html' }]);
  assert.ok(!cleanUrls, "gizlilik.html Apple'da kayıtlı, adresi değişmemeli");
});
