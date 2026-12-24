// Light refresh, database part (39 + 44): which rows changed since a number. Throwaway Postgres.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8')
test('lists changed and deleted rows, to admins only', async () => {
  const db = new PGlite()
  await db.exec(`create role anon; create role authenticated; create table who(admin boolean); insert into who values(true);
    create function is_admin() returns boolean language sql stable as $$ select admin from who $$;
    create table brands(id uuid primary key default gen_random_uuid(), name text); create table tasks(id uuid primary key default gen_random_uuid(), label text); create table pieces(id uuid primary key default gen_random_uuid(), body text);
    create table profiles(id uuid primary key default gen_random_uuid()); create table clients(id uuid primary key default gen_random_uuid()); create table suggestions(id uuid primary key default gen_random_uuid());`)
  await db.exec(read('../supabase/sql/39_update.sql')); await db.exec(read('../supabase/sql/44_update.sql')); await db.exec(read('../supabase/sql/44_update.sql'))
  const get = async (s) => (await db.query('select rm_changes_get($1) r', [s])).rows[0].r
  const one = async (q) => (await db.query(q)).rows[0].id
  const n0 = (await get(null)).n; assert.equal((await get(null)).full, true)
  const p = await one("insert into pieces(body) values('a') returning id"), q = await one("insert into pieces(body) values('b') returning id"), t = await one("insert into tasks(label) values('x') returning id")
  let r = await get(n0); assert.equal(r.full, false); assert.deepEqual(r.pieces.sort(), [p, q].sort()); assert.deepEqual(r.tasks, [t])
  const n1 = r.n; await db.exec(`update pieces set body = 'a' where id = '${p}'`); assert.equal((await get(n1)).n, n1, 'an update that changes nothing is not a change')
  await db.exec(`update pieces set body = 'z' where id = '${p}'; delete from pieces where id = '${q}'; insert into brands(name) values('b')`)
  r = await get(n1); assert.equal(r.n, n1 + 3); assert.deepEqual(r.pieces.sort(), [p, q].sort()); assert.deepEqual(r.tasks, [])
  await db.exec("insert into pieces(body) select 'm' from generate_series(1, 401)"); assert.equal((await get(r.n)).full, true); assert.equal((await get(99999999)).full, true)
  await db.exec('update who set admin = false'); assert.equal(await get(n1), null)
})
