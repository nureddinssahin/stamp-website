// Halfy sıralaması: node --test dev/halfy.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'

const sql = readFileSync(new URL('../supabase/021_halfy.sql', import.meta.url), 'utf8')
const db = new PGlite()
await db.exec('create role anon; create role authenticated;')
await db.exec(sql)
await db.exec(sql) // ikinci kez çalıştırmak bozmaz
await db.exec('set role anon')
const S = c => c.repeat(32), M = i => i.toString(16).padStart(16, '0') + '-' + 'f'.repeat(16)
const rep = async (s, m, won, a = 1) => (await db.query('select public.halfy_report($1,$2,$3,$4,2,7,0) r', [s, m, won, a])).rows[0].r
const top = async s => (await db.query('select public.halfy_top($1) r', [s])).rows[0].r

test('galibiyet ancak iki taraf ters bildirince yazılır', async () => {
  assert.equal(await rep(S('a'), M(1), true), false)
  assert.equal((await top(S('a'))).top.length, 0)
  assert.equal(await rep(S('a'), M(1), true), false)
  assert.equal(await rep(S('b'), M(1), false), true)
  const t = await top(S('b'))
  assert.deepEqual([t.top.length, t.top[0].wins, t.top[0].me, t.me.losses, t.me.rank], [1, 1, false, 1, null])
  assert.equal((await top(S('a'))).me.rank, 1)
})
test('iki taraf da kazandım derse, üçüncü kişi karışırsa sayılmaz', async () => {
  await rep(S('a'), M(2), true); assert.equal(await rep(S('b'), M(2), true), false)
  assert.equal(await rep(S('c'), M(2), false), false)
  assert.equal(await rep(S('c'), M(1), false), false)
  assert.equal((await top(S('a'))).me.wins, 1)
})
test('aynı iki kişi günde 5 maçtan fazla saydıramaz, başkasıyla sayılır', async () => {
  for (let i = 10; i < 20; i++) { await rep(S('a'), M(i), true); await rep(S('b'), M(i), false) }
  assert.equal((await top(S('a'))).me.wins, 5)
  await rep(S('a'), M(30), true); await rep(S('d'), M(30), false)
  assert.equal((await top(S('a'))).me.wins, 6)
  await rep(S('a'), M(31), false); await rep(S('d'), M(31), true)
  const m = (await top(S('a'))).me
  assert.deepEqual([m.streak, m.best, m.losses], [0, 6, 1])
})
test('bozuk veri ve tablolara doğrudan erişim reddedilir', async () => {
  for (const x of [["x", M(40), true, 1], [S('a'), 'x', true, 1], [S('a'), M(40), null, 1], [S('a'), M(40), true, 24], [S('a'), M(40), true, null]]) assert.equal(await rep(...x), false)
  await assert.rejects(db.query('select * from public.halfy_players'), /permission denied/)
  await assert.rejects(db.query('update public.halfy_players set wins = 99'), /permission denied/)
  assert.equal(JSON.stringify(await top(S('a'))).includes('key'), false)
  assert.equal((await top(null)).me, null)
})
