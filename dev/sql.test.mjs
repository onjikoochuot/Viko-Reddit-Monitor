// The database rules, tested on a throwaway Postgres inside Node (PGlite). Never touches the real database.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8')
const A = '00000000-0000-0000-0000-0000000000a1', M = '00000000-0000-0000-0000-0000000000b1', MG = '00000000-0000-0000-0000-0000000000c1'
const id = (n) => '10000000-0000-0000-0000-' + String(n).padStart(12, '0')

async function fresh() {
  const db = new PGlite(); await db.exec(read('./sql/base.sql'))
  await db.exec(read('../supabase/migrations/20261212210000_review_markers.sql')); await db.exec(read('../supabase/migrations/20261212211000_review_access.sql'))
  await db.exec(`insert into profiles values ('${A}','admin'),('${M}','member'),('${MG}','manager');
    insert into brands(id,name,status,access,assignee,open_token,client_token) values ('${id(1)}','Acme','live','open',null,'OT','CT'),('${id(2)}','Other','live','admin',null,null,null);
    insert into tasks(id,brand_id,kind,sub,thread,assignee) values ('${id(11)}','${id(1)}','post','x','',null),('${id(12)}','${id(1)}','comment','x','https://www.reddit.com/r/x/comments/t1/comment/c9/','${M}'),('${id(13)}','${id(1)}','comment','x','https://www.reddit.com/r/x/comments/t1/comment/c9/',null);
    insert into pieces(id,task_id,brand_id,kind,status,sort) values ('${id(21)}','${id(11)}','${id(1)}','post','todo',0),('${id(22)}','${id(11)}','${id(1)}','comment','todo',1),('${id(23)}','${id(11)}','${id(1)}','comment','todo',2),('${id(24)}','${id(12)}','${id(1)}','comment','todo',0),('${id(25)}','${id(13)}','${id(1)}','comment','todo',0)`)
  const as = (u) => db.exec(`select set_config('t.uid','${u}',false)`)
  const p = async (n) => (await db.query(`select * from pieces where id='${id(n)}'`)).rows[0]
  await as(A); return { db, as, p }
}
const POST = 'https://www.reddit.com/r/x/comments/abc/title/', COM = 'https://www.reddit.com/r/x/comments/abc/comment/k1/'

test('comments under a removed post wait with a marker, and come back when the post is live again (also through "being confirmed")', async () => {
  const { db, p } = await fresh()
  await db.exec(`update pieces set url='${POST}', status='live' where id='${id(21)}'; update pieces set url='${COM}', status='live' where id='${id(22)}'`)
  await db.exec(`update pieces set status='removed' where id='${id(21)}'`)
  assert.equal((await p(23)).url, POST + '#post-removed'); assert.equal((await p(23)).status, 'removed'); assert.equal((await p(22)).status, 'removed')
  await db.exec(`update pieces set status='checking' where id='${id(21)}'`); await db.exec(`update pieces set status='live' where id='${id(21)}'`)
  const b = await p(23); assert.equal(b.status, 'todo'); assert.equal(b.url, null); assert.equal(b.published_at, null)
  const c = await p(22); assert.equal(c.status, 'checking'); assert.equal(c.url, COM)
})
test('a comment that was itself deleted before its post stays deleted', async () => {
  const { db, p } = await fresh()
  await db.exec(`update pieces set url='${POST}', status='live' where id='${id(21)}'; update pieces set url='${COM}', status='removed', hist='[{"s":"removed","m":"page check: gone"}]' where id='${id(22)}'`)
  await db.exec(`update pieces set status='removed' where id='${id(21)}'`); await db.exec(`update pieces set status='live' where id='${id(21)}'`)
  assert.equal((await p(22)).status, 'removed')
})
test('"posted but deleted" without a link: marked, never merged with another one under the same thread, and Undo opens it again', async () => {
  const { db, p } = await fresh()
  await db.exec(`select piece_mark_deleted('${id(24)}','mods'); select piece_mark_deleted('${id(25)}',null)`)
  assert.match((await p(24)).url, /#marked-deleted$/); assert.match((await p(25)).url, /#marked-deleted$/)
  await assert.rejects(db.exec(`select piece_set_status('${id(24)}','live')`), /Paste the Reddit link first/)
  await db.exec(`select piece_reset('${id(24)}')`); assert.equal((await p(24)).url, null); assert.equal((await p(24)).status, 'todo')
})
test('undoing a removed post gives its waiting comments back', async () => {
  const { db, p } = await fresh()
  await db.exec(`select piece_mark_deleted('${id(21)}',null)`); assert.match((await p(23)).url, /#post-removed$/)
  await db.exec(`select piece_reset('${id(21)}')`); assert.equal((await p(23)).status, 'todo'); assert.equal((await p(23)).url, null)
})
test('the same real link twice keeps one; look-alike sites are refused', async () => {
  const { db, p } = await fresh()
  await db.exec(`update pieces set url='${COM}', published_at=now()-interval '1 day' where id='${id(24)}'; update pieces set url='${COM}?utm=1', published_at=now() where id='${id(25)}'`)
  assert.equal(await p(24), undefined); assert.equal((await p(25)).url, COM)
  for (const u of ['https://notreddit.com/r/x/comments/abc/', 'https://reddit.com.evil.io/r/x/', 'javascript:alert(1)//reddit.com/']) await assert.rejects(db.exec(`update pieces set url='${u}' where id='${id(23)}'`), /not a Reddit link/)
  for (const u of ['https://old.reddit.com/r/x/comments/abc/t/k2/', 'www.reddit.com/r/x/comments/abc/comment/k3/']) await db.exec(`update pieces set url='${u}' where id='${id(23)}'`)
})
test('who may change work: staff of the brand, or the team member of that very task', async () => {
  const { db, as } = await fresh()
  await as(M); await db.exec(`select piece_flag('${id(24)}','x'); select piece_resolve('${id(24)}')`)
  for (const f of ['piece_flag', 'piece_mark_deleted', 'piece_reset']) await assert.rejects(db.exec(`select ${f}('${id(21)}','x')`), /Not allowed/)
  await as(MG); await assert.rejects(db.exec(`select piece_reset('${id(21)}','x')`), /Not allowed/)
  await db.exec(`insert into reddit_drafts(id,brand_id) values ('${id(31)}','${id(1)}')`); await assert.rejects(db.exec(`select draft_flag('${id(31)}','x')`), /Not allowed/)
  await as(A); await db.exec(`select draft_flag('${id(31)}','x')`)
})
test('"Needs changes" blocks the link until Resolve, on the app and on the work link', async () => {
  const { db, p } = await fresh()
  await db.exec(`select piece_flag('${id(22)}','tone')`)
  await assert.rejects(db.exec(`select submit_link('${id(22)}','${COM}')`), /sent back for changes/); await assert.rejects(db.exec(`select open_submit('OT','${id(22)}','${COM}')`), /being changed/)
  await db.exec(`select piece_resolve('${id(22)}')`); await db.exec(`select open_submit('OT','${id(22)}','${COM}')`); assert.equal((await p(22)).url, COM)
})
test('public links: no history, names or notes; nothing from the Trash', async () => {
  const { db } = await fresh()
  const o = (await db.query(`select open_brand('OT') j`)).rows[0].j; assert.equal(o.pieces.length, 5)
  for (const k of ['hist', 'submitted_by', 'author', 'fix_note', 'fix_by']) assert.ok(!(k in o.pieces[0]), k)
  await db.exec(`update pieces set url='${COM}', status='live' where id='${id(24)}'`)
  const n = async () => (await db.query(`select client_report('CT') j`)).rows[0].j
  assert.equal((await n()).items.length, 1); await db.exec(`update tasks set trashed_at=now() where id='${id(12)}'`); assert.equal((await n()).items.length, 0)
  await db.exec(`update brands set trashed_at=now()`); assert.equal(await n(), null)
})

test('planner data and alerts: only staff and the server timers, not everyone with a login', async () => {
  const { db, as } = await fresh()
  // stand-ins with the exact access line of the live functions
  const line = `if coalesce(auth.role(),'') <> 'service_role' and current_user not in ('postgres','supabase_admin') and not coalesce(is_staff(), false) then`
  await db.exec(`create function auth.role() returns text language sql stable as $$ select nullif(current_setting('t.role', true),'') $$; create role authenticator login; grant authenticated to authenticator; grant usage on schema auth, public to public;`)
  for (const f of ['acc_data', 'acc_save', 'rm_alert', 'rm_alert_ok']) await db.exec(`create function ${f}() returns text language plpgsql security definer set search_path to 'public' as $$ begin ${line} raise exception 'Only admins and managers'; end if; return 'ok'; end $$`)
  const call = async (f) => { try { return (await db.query(`select ${f}() r`)).rows[0].r } catch (e) { return 'no' } }
  const all = async () => { const r = []; for (const f of ['acc_data', 'acc_save', 'rm_alert', 'rm_alert_ok']) r.push(await call(f)); return r.join() }
  const web = async (u) => { await as(u); await db.exec('set session authorization authenticator') }, back = () => db.exec('set session authorization postgres')
  await web(M); const before = await all(); await back(); assert.equal(before, 'ok,ok,ok,ok') // the fault: a member got in
  await db.exec(read('../supabase/migrations/20261213000000_review_planner_guard.sql'))
  await web(M); const member = await all(); await back(); assert.equal(member, 'no,no,no,no')
  await web(MG); const manager = await all(); await back(); assert.equal(manager, 'ok,ok,ok,ok')
  await web(M); await db.exec(`select set_config('t.role','service_role',false)`); const server = await all(); await db.exec(`select set_config('t.role','',false)`); await back(); assert.equal(server, 'ok,ok,ok,ok')
  await as('00000000-0000-0000-0000-000000000000'); assert.equal(await all(), 'ok,ok,ok,ok') // the timers connect as postgres
})
