// Gerçek schema.sql'i bellekteki Postgres'te, Supabase'in "anon" rolüyle çalıştırır.
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';

export async function openDb() {
  const db = await PGlite.create();
  // Supabase'in varsayılan yetkilerini taklit et: anon her şeye erişebilir, kısıtlayan schema.sql
  await db.exec(`create role anon; create role authenticated;
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant execute on functions to anon, authenticated;`);
  for (const file of ['schema.sql', '002_gunler.sql', '003_ozellikler.sql', '004_rozetler.sql'])
    await db.exec(await readFile(new URL('../supabase/' + file, import.meta.url), 'utf8'));
  await db.exec('set role anon');
  const rpc = async (fn, args) => {
    if (!/^\w+$/.test(fn) || !Object.keys(args).every((k) => /^\w+$/.test(k))) throw new Error('bad_rpc');
    const named = Object.keys(args).map((k, i) => `${k} => $${i + 1}`).join(', ');
    return (await db.query(`select public.${fn}(${named}) as r`, Object.values(args))).rows[0]?.r ?? null;
  };
  return { db, rpc };
}
