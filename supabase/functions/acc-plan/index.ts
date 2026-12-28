// Reddit Monitor: the Accountability partner's hourly planner (no AI, no cost).
// Run every hour by the database timer "acc-plan". Each run:
//   1. from 07:00 Nairobi, makes today's plan if there is none yet (the website can make it again on demand);
//   2. ticks planned items off as links come in (acc_tick);
//   3. while today's work is not pushed (and not snoozed), raises the bell alert again, so it comes back every hour;
//   4. from 19:00 Nairobi, once a day: the evening summary, open items move to tomorrow, and the week's history is saved.
// Alerts are limited: each kind goes out at most once a day (acc_alert_log), except the hourly "push today's work" reminder.
// The planning itself is acc.js, an exact copy of accountability.js (the website uses the same file; dev/acc.test.mjs checks they match).
// Deployed with "Verify JWT" off; it checks who calls it itself (see allowed()).
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import './acc.js'
// deno-lint-ignore no-explicit-any
const ACC: any = (globalThis as any).ACC
const out = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json' } })


// Who may run this: the database timer (secret x-rm-key header, kept in the app_secret table), the server itself (service key), or a signed-in admin/manager.
// Anyone else gets 'not allowed', so strangers cannot run it or spend API credit.
async function allowed(req: Request): Promise<boolean> {
  const hk = req.headers.get('x-rm-key') || ''
  let ck = ''
  if (hk) { try { const s0 = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!); const r = await s0.from('app_secret').select('v').eq('k', 'rm_cron').maybeSingle(); ck = String((r.data && r.data.v) || '') } catch { ck = '' } }
  if (ck && hk && hk.length === ck.length && hk === ck) return true
  const tok = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '')
  if (!tok) return false
  const srv = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || ''
  if (srv && tok === srv) return true
  try {
    const u = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: 'Bearer ' + tok } } })
    const me = await u.auth.getUser(); if (me.error || !me.data.user) return false
    const st = await u.rpc('is_staff'); return !st.error && st.data === true
  } catch { return false }
}
const denied = () => new Response(JSON.stringify({ ok: false, code: 'not_allowed', message: 'Not allowed.' }), { status: 403, headers: { 'Content-Type': 'application/json' } })

Deno.serve(async (req) => {
  if (!(await allowed(req))) return denied()
  try {
    const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
    const r = await sb.rpc('acc_data'); if (r.error) throw new Error(r.error.message)
    const D = r.data, set = ACC.settings(D.settings), now = Date.now(), today = ACC.dayOf(now, set.tz_min)
    const hour = +ACC.hhmm(now, set.tz_min).slice(0, 2), startH = +set.start.split(':')[0], eveH = +set.evening.split(':')[0]
    const targets: Record<string, unknown> = {}; (D.targets || []).forEach((t: { brand_id: string }) => { targets[t.brand_id] = t })
    const done: string[] = []
    // a preview of the next working day: saved where only admins and managers can read it (acc_settings 'preview'); nothing is pushed, no alerts
    const body = await req.json().catch(() => ({}))
    if (body && body.mode === 'preview') {
      // body.day = today: a fresh plan for the rest of today (kept with its items, for an admin to save in place of today's plan)
      let day = ACC.addDays(today, 1); const tg0: any = Object.values(targets)[0] || {}
      if (body.day === today) { day = today; if (body.all_brands) for (const k of Object.keys(targets)) { const t: any = Object.assign({}, targets[k]); const ds = (t.days || ACC.DEF.days).map(Number); if (!ds.includes(ACC.dow(day))) t.days = ds.concat(ACC.dow(day)); targets[k] = t } } // all_brands: every brand works today, this plan only
      else for (let i = 0; i < 7 && !(tg0.days || ACC.DEF.days).map(Number).includes(ACC.dow(day)); i++) day = ACC.addDays(day, 1)
      const res = ACC.build({ today: day, now: day === today ? now : ACC.atTime(day, '06:00', set.tz_min), brands: D.brands, targets, tasks: D.tasks, pieces: D.pieces, drafts: D.drafts, waiting: D.waiting, profiles: D.profiles, set, choices: body.choices && typeof body.choices === 'object' ? body.choices : null })
      const text = ACC.planText(res.items, Object.assign({}, res.set, { notes: res.notes.concat(res.leftText && res.leftText.length ? ['Left out: ' + res.leftText.join('; ')] : []) }), 'Preview of ' + day + ' (' + res.items.length + ' items)')
      await sb.from('acc_settings').upsert({ k: 'preview', v: { day, made: new Date().toISOString(), n: res.items.length, text, summary: ACC.summary(res), alerts: ACC.alerts(res, {}), check: ACC.check(res.items, res.set), items: res.items.map((x: Record<string, unknown>) => Object.assign({}, x, { at: new Date(x.at as number).toISOString() })) }, updated_at: new Date().toISOString() })
      return out({ ok: true, preview: day, items: res.items.length })
    }
    let plan = (await sb.from('acc_plans').select('*').eq('day', today).maybeSingle()).data

    const logOnce = async (a: { key: string; level: string; title: string; detail: string }) => {
      const ins = await sb.from('acc_alert_log').insert({ day: today, key: a.key, title: a.title, detail: a.detail })
      if (ins.error) return false // already sent today
      await sb.rpc('rm_alert', { p_key: a.key, p_level: a.level, p_title: a.title, p_detail: a.detail })
      return true
    }

    // 1. the morning plan
    if (!plan && hour >= Math.min(startH, 7) && hour < eveH && Object.keys(targets).length) {
      const res = ACC.build({ today, now, brands: D.brands, targets, tasks: D.tasks, pieces: D.pieces, drafts: D.drafts, waiting: D.waiting, profiles: D.profiles, set })
      const summary = ACC.summary(res)
      const items = res.items.map((x: Record<string, unknown>) => Object.assign({}, x, { at: new Date(x.at as number).toISOString() }))
      const s = await sb.rpc('acc_save', { p_day: today, p_summary: summary, p_items: items, p_by: 'daily timer' }); if (s.error) throw new Error(s.error.message)
      plan = (await sb.from('acc_plans').select('*').eq('day', today).maybeSingle()).data
      done.push('plan made: ' + res.items.length + ' items')
      // a few alerts, once a day each; old ones that no longer apply are cleared
      const al = ACC.alerts(res, { plan }), keys = new Set(al.map((a: { key: string }) => a.key))
      for (const a of al) if (a.key !== 'acc_push') await logOnce(a)
      const open = await sb.from('rm_alerts').select('key').like('key', 'acc\\_%').is('resolved_at', null)
      for (const o of open.data || []) if (!keys.has(o.key) && o.key !== 'acc_evening') await sb.rpc('rm_alert_ok', { p_key: o.key })
    }

    // 2. tick work off
    const t = await sb.rpc('acc_tick'); if (!t.error) done.push('ticked ' + t.data)

    // 2b. a brand that reached its weekly target: its weekly report is ready (once per brand per week)
    if (Object.keys(targets).length) {
      const wk = ACC.build({ today, now, brands: D.brands, targets, tasks: D.tasks, pieces: D.pieces, drafts: [], profiles: D.profiles, set })
      // a deleted post or comment that must be made again: told within the hour, and cleared once it is replaced
      const redo = ACC.redoAlerts(wk.brands), rk = new Set(redo.map((a: { key: string }) => a.key))
      for (const a of redo) if (await logOnce(a)) done.push('replace: ' + a.title)
      const ro = await sb.from('rm_alerts').select('key').like('key', 'acc\\_redo\\_%').is('resolved_at', null)
      for (const o of ro.data || []) if (!rk.has(o.key)) await sb.rpc('rm_alert_ok', { p_key: o.key })
      for (const b of ACC.metBrands(wk.brands)) {
        const key = 'acc_met_' + b.brand.id + '_' + b.week.start
        const seen = await sb.from('acc_alert_log').select('id').eq('key', key).limit(1)
        if ((seen.data || []).length) continue
        const tot = ACC.TYPES.reduce((a: number, k: string) => a + b.q[k].live, 0), tg = ACC.TYPES.reduce((a: number, k: string) => a + b.q[k].target, 0)
        const per = b.period === 'month' ? 'Monthly' : b.period === 'total' ? 'Campaign' : 'Weekly'
        await logOnce({ key, level: 'info', title: per + ' target met: ' + b.brand.name + ' (' + tot + ' of ' + tg + ' live)', detail: 'The report is ready. Open Accountability partner → Weekly reports, choose ' + b.brand.name + ', then PDF, Word, Excel or Text.' })
        done.push('target met: ' + b.brand.name)
      }
    }

    // 3. the reminder comes back every hour until pushed
    if (plan && ACC.needsPopup(plan, now) && hour < eveH + 2) {
      const nB = new Set(((await sb.from('acc_items').select('brand_id').eq('plan_id', plan.id)).data || []).map((x: { brand_id: string }) => x.brand_id)).size
      await sb.rpc('rm_alert', { p_key: 'acc_push', p_level: 'warning', p_title: "Today's work is ready: " + plan.n_items + ' items across ' + nB + ' brand' + (nB === 1 ? '' : 's') + '. Push it to the team.', p_detail: 'Open Accountability partner, check the plan, then press "I\'ve pushed today\'s work".' })
      done.push('push reminder')
    }

    // 4. the evening summary
    if (plan && hour >= eveH && !plan.evening_at) {
      const its = (await sb.from('acc_items').select('*').eq('plan_id', plan.id).order('pos')).data || []
      const byId: Record<string, unknown> = {}; (D.pieces || []).forEach((p: { id: string }) => { byId[p.id] = p })
      const res = ACC.build({ today, now, brands: D.brands, targets, tasks: D.tasks, pieces: D.pieces, drafts: [], profiles: D.profiles, set })
      const ev = ACC.evening(its, byId, res.brands)
      if (ev.openIds.length) await sb.from('acc_items').update({ status: 'moved', updated_at: new Date().toISOString() }).in('id', ev.openIds)
      await sb.from('acc_plans').update({ evening: ev, evening_at: new Date().toISOString(), status: plan.status === 'ready' ? 'closed' : plan.status }).eq('id', plan.id)
      if (plan.status === 'ready') await sb.rpc('rm_alert_ok', { p_key: 'acc_push' })
      await sb.rpc('rm_alert', { p_key: 'acc_evening', p_level: ev.open ? 'warning' : 'info', p_title: 'Evening summary: ' + ev.live + ' live, ' + ev.open + ' still open', p_detail: ev.text })
      // the week's history, per brand
      // always by week (Monday to Sunday); a monthly or campaign target counts with its share of this week
      const ws = ACC.weekOf(today, 1).start, wr = ACC.weekReport({ weekStart: ws, brands: res.brands.filter((b: { none?: boolean }) => !b.none).map((b: Record<string, any>) => b.brand), targets, tasks: D.tasks, pieces: D.pieces, set, withDeleted: true })
      const rows = wr.brands.map((b: Record<string, any>) => {
        const tg: Record<string, number> = {}, dn: Record<string, number> = {}
        ACC.TYPES.forEach((k: string) => { const t = b.types.find((x: { type: string }) => x.type === k) || { target: 0, live: 0 }; tg[k] = t.target; dn[k] = t.live })
        return { week_start: ws, brand_id: b.id, target: tg, done: dn, deleted: b.deleted, met: b.met !== false, updated_at: new Date().toISOString() }
      })
      if (rows.length) await sb.from('acc_history').upsert(rows)
      done.push('evening summary')
    }
    return out({ ok: true, day: today, hour, done })
  } catch (e) {
    return out({ ok: false, message: String((e as Error).message || e).slice(0, 300) }, 500)
  }
})

