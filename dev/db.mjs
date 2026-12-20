// Gerçek schema.sql'i bellekteki Postgres'te, Supabase'in "anon" rolüyle çalıştırır.
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { readFile } from 'node:fs/promises';

// before: { dosya adı: fonksiyon }, taşımayı denemek için o dosyadan önceki şemada veri oluşturur
export async function openDb(before = {}) {
  const db = await PGlite.create({ extensions: { pgcrypto } });
  // Supabase'in varsayılan yetkilerini taklit et: anon her şeye erişebilir, kısıtlayan schema.sql
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema extensions; create extension pgcrypto schema extensions; create schema net; create schema cron;
    create table net.calls (id bigint generated always as identity);
    create function net.http_post(url text, timeout_milliseconds int) returns bigint language sql as 'insert into net.calls default values returning id';
    create table cron.job (name text primary key, command text);
    create function cron.schedule(text, text, text) returns bigint language sql as
      'insert into cron.job values ($1, $3) on conflict (name) do update set command = excluded.command returning 1::bigint';
    alter default privileges in schema public grant all on sequences to anon, authenticated;
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant execute on functions to anon, authenticated;`);
  const rpc = async (fn, args) => {
    if (!/^\w+$/.test(fn) || !Object.keys(args).every((k) => /^\w+$/.test(k))) throw new Error('bad_rpc');
    const named = Object.keys(args).map((k, i) => `${k} => $${i + 1}`).join(', ');
    return (await db.query(`select public.${fn}(${named}) as r`, Object.values(args))).rows[0]?.r ?? null;
  };
  for (const file of ['schema.sql', '002_gunler.sql', '003_ozellikler.sql', '004_rozetler.sql', '005_bildirim.sql',
    '006_akilli_hatirlatma.sql', '007_ayrilma.sql', '008_hesaplar.sql', '009_gelistirmeler.sql', '010_icecekler.sql', '011_guvenlik.sql', '012_duzeltmeler.sql', '013_gecmis.sql',
    '014_bildirim.sql', '015_uyku.sql', '016_oda.sql', '017_mola.sql', '018_hatira.sql', '019_oda_hali.sql', '020_istatistik.sql']) {
    if (before[file]) {
      await db.exec('set role anon');
      await before[file](db, rpc);
    }
    await db.exec('reset role');
    await db.exec((await readFile(new URL('../supabase/' + file, import.meta.url), 'utf8'))
      .replace(/^create extension .*$/gm, '')); // pg_net ve pg_cron yalnızca Supabase'de var
  }
  await db.exec('set role anon');
  return { db, rpc };
}
