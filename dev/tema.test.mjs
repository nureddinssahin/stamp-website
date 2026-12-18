import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

// theme.js tarayıcıda sayfa çizilmeden çalışır: açılacak odanın teması ilk anda doğru seçilmeli
const src = await readFile(new URL('../theme.js', import.meta.url), 'utf8');
function theme({ store = {}, hash = '', installed = false, dark = false }) {
  const root = { dataset: {} };
  runInNewContext(src, {
    localStorage: { getItem: (k) => store[k] ?? null },
    location: { hash },
    navigator: {},
    window: {},
    matchMedia: (q) => ({ matches: q.includes('dark') ? dark : installed }),
    document: { documentElement: root, querySelector: () => ({}) },
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
  });
  return root.dataset.theme;
}
const rooms = JSON.stringify({ ABC: 'koyu', XYZ: 'mavi' });

test('oda teması: adresteki odanın teması, yoksa Profil teması, o da yoksa telefon', () => {
  assert.equal(theme({ store: { su_room_themes: rooms, su_theme: 'beyaz' }, hash: '#/room/ABC' }), 'koyu');
  assert.equal(theme({ store: { su_room_themes: rooms, su_theme: 'beyaz' }, hash: '#/room/QQQ' }), 'beyaz');
  assert.equal(theme({ store: { su_room_themes: rooms, su_theme: 'beyaz' }, hash: '#/' }), 'beyaz');
  assert.equal(theme({ store: { su_room_themes: rooms }, hash: '#/room/QQQ', dark: true }), 'koyu');
  assert.equal(theme({ store: {}, hash: '#/room/ABC' }), 'sari');
});

test('oda teması: ana ekrandan adressiz açılınca son odanınki, tarayıcıda değil', () => {
  const store = { su_room_themes: rooms, su_theme: 'beyaz', su_last_room: 'XYZ' };
  assert.equal(theme({ store, installed: true }), 'mavi');
  assert.equal(theme({ store }), 'beyaz');
  assert.equal(theme({ store, installed: true, hash: '#/room/ABC' }), 'koyu');
  assert.equal(theme({ store, installed: true, hash: '#/' }), 'beyaz');
});
