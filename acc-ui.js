/* Accountability partner: the screen. The planning itself is accountability.js (window.ACC), shared with the hourly server planner.
   - Side menu "Accountability partner" (admins and managers): status lights, weekly numbers, today's plan, Tell the planner, history.
   - An "Accountability" box on every live brand's page.
   - The big reminder: while today's plan is not pushed, a pop-up on every page (and back every hour after a snooze).
   - Viko assistant: "what's left this week?", "make today's plan", "push today's work", "tell the planner ...". */
(function () {
  'use strict'
  if (typeof ACC === 'undefined' || typeof sb === 'undefined') return
  const A = ACC, MIN = 6e4
  const U = (window.ACU = { data: null, plan: null, items: [], hist: [], res: null, loading: null, err: '', open: {}, tg: null, setOpen: false, msg: '', lastPlanCheck: 0 })
  const staff = () => typeof me !== 'undefined' && me && typeof isStaffU === 'function' && isStaffU()
  const admin = () => typeof isAdminU === 'function' && isAdminU()
  // planner alerts (pop-up, "(!)", loud alerts): admins only; managers only when the owner turns it on in Planner settings
  const alertsOk = () => admin() || (staff() && !!(U.data && U.data.settings && U.data.settings.alerts_managers === true))
  const h = (s) => (typeof esc === 'function' ? esc(s) : String(s == null ? '' : s).replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';'))
  const set = () => A.settings(Object.assign({}, (U.data && U.data.settings) || {}))
  const today = () => A.dayOf(Date.now(), set().tz_min)
  const tmap = () => { const m = {}; ((U.data && U.data.targets) || []).forEach((t) => { m[t.brand_id] = t }); return m }
  const bName = (id) => (((U.data && U.data.brands) || []).find((b) => b.id === id) || {}).name || ''
  const redraw = () => { try { if (typeof draw === 'function') draw() } catch (e) {} }
  const TL = { post: 'New posts', post_comment: 'Comments under our posts', comment: 'Comments on existing threads', reply: 'Replies' }
  const ST_CH = { planned: ['Planned', 'mut'], pushed: ['Pushed', 'checking'], published: ['Being confirmed', 'checking'], live: ['Live', 'live'], deleted: ['Deleted', 'bad'], moved: ['Moved to tomorrow', 'todo'], fix: ['Needs changes', 'bad'] }

  /* ---------- data ---------- */
  async function loadAll(force) {
    if (U.loading && !force) return U.loading
    U.loading = (async () => {
      try {
        const r = await sb.rpc('acc_data'); if (r.error) throw new Error(r.error.message); if (!r.data || !r.data.brands) throw new Error('The planner could not read the data. Press Refresh.')
        U.data = r.data; U.err = ''
        await loadPlan()
        const hi = await sb.from('acc_history').select('*').order('week_start', { ascending: false }).limit(200); U.hist = hi.data || []
        compute()
      } catch (e) { U.err = /acc_data|does not exist|schema cache/i.test(String(e.message)) ? 'The Accountability partner is not set up in the database yet.' : String(e.message || e) }
      finally { U.loading = null }
    })()
    return U.loading
  }
  async function loadPlan() {
    try { await sb.rpc('acc_tick') } catch (e) {} // tick planned items off from the link checker's live/deleted results
    const d = today(), p = await sb.from('acc_plans').select('*').eq('day', d).maybeSingle()
    U.plan = p.data || null; U.lastPlanCheck = Date.now()
    if (U.plan) { const it = await sb.from('acc_items').select('*').eq('plan_id', U.plan.id).order('pos'); U.items = (it.data || []).map(fromRow) } else U.items = []
  }
  const fromRow = (r) => Object.assign({}, r, { at: r.at ? Date.parse(r.at) : null })
  const toRow = (it) => { const o = Object.assign({}, it, { at: it.at ? new Date(it.at).toISOString() : null }); delete o._tmp; delete o.updated_at; delete o.brand_name; return o } // brand_name is for the text only, not a column
  function input() {
    const D = U.data, s = Object.assign({}, D.settings || {})
    if (s.plan_choices) s.plan_choices = resolveWho(s.plan_choices)
    return { today: today(), now: Date.now(), brands: D.brands, targets: tmap(), tasks: D.tasks, pieces: D.pieces, drafts: D.drafts, waiting: D.waiting || {}, profiles: D.profiles, set: s, choices: U.choices ? resolveWho(U.choices) : null }
  }
  /* brands picked by who does the work and by client: worked out again each time, so newly assigned brands follow */
  const WHO = [['me', 'Me'], ['admins', 'Admins'], ['managers', 'Managers'], ['members', 'Team members'], ['none', 'Nobody yet']]
  function whoFits(b, who) {
    if (!who || !who.length) return true
    // same meaning as "Done by" on the brand page: a brand not given to a team member is the admin's own
    const ps = (U.data && U.data.profiles) || [], gb = (typeof ST !== 'undefined' && ST.bmap && ST.bmap[b.id]) || {}
    const access = b.access || gb.access || 'admin', assignee = b.assignee !== undefined ? b.assignee : gb.assignee
    const given = access === 'member' && !!assignee, u = given ? ps.find((x) => x.id === assignee) : null, role = u ? u.role || '' : ''
    const meId = me && me.id, meAdmin = me && /admin/.test(me.role || '')
    return who.some((w) => {
      if (w === 'me') return (given && assignee === meId) || (!given && access !== 'open' && (meAdmin || assignee === meId))
      if (w === 'admins') return (!given && access !== 'open') || /admin/.test(role)
      if (w === 'managers') return /manager/.test(role)
      if (w === 'members') return given && !!u && !/admin|manager/.test(role)
      if (w === 'none') return !given && access !== 'open'
      return given ? assignee === w : (assignee === w && access !== 'open')
    })
  }

  const clientOf = (b) => b.client_id || ((typeof ST !== 'undefined' && ST.bmap && ST.bmap[b.id]) || {}).client_id || ''
  function pickedByFilters(c) { return planBrands().filter((b) => whoFits(b, c.who) && (!c.clients || !c.clients.length || c.clients.includes(clientOf(b)) || (c.clients.includes('-') && !clientOf(b)))) }
  function resolveWho(c) {
    if (!c || !((c.who && c.who.length) || (c.clients && c.clients.length))) return c
    const out = Object.assign({}, c), old = c.brands || {}, now = pickedByFilters(c).map((b) => b.id)
    if (c.known && c.known.length && Object.keys(old).length) {
      // your own ticks win; only brands that are new since you saved (and fit) join, and brands moved away from these people/clients leave
      const known = new Set(c.known), fit = new Set(c.fit || []), nowS = new Set(now); out.brands = {}
      Object.keys(old).forEach((id) => { if (!(fit.has(id) && !nowS.has(id))) out.brands[id] = old[id] })
      now.forEach((id) => { if (!known.has(id) && !out.brands[id]) out.brands[id] = { types: null, max: 0, min: 0 } })
    } else { out.brands = {}; now.forEach((id) => { out.brands[id] = old[id] || { types: null, max: 0, min: 0 } }) }
    if (!Object.keys(out.brands).length) out.brands = { none: { types: null, max: 0, min: 0 } } // nobody fits: plan nothing rather than everything
    return out
  }
  // keep the saved daily choices in step (the 07:00 plan on the server reads the saved brand list)
  async function syncWho() {
    const pc = U.data && U.data.settings && U.data.settings.plan_choices; if (!pc || !admin() || !((pc.who && pc.who.length) || (pc.clients && pc.clients.length))) return
    const r = resolveWho(pc), a = Object.keys(pc.brands || {}).sort().join(','), b = Object.keys(r.brands || {}).sort().join(',')
    if (a !== b) { try { await sb.from('acc_settings').upsert({ k: 'plan_choices', v: r, updated_at: new Date().toISOString() }); U.data.settings.plan_choices = r } catch (e) {} }
  }
  function compute() { if (!U.data) return; try { U.res = A.build(input()) } catch (e) { U.res = null; U.err = 'Could not work out the plan: ' + e.message } }
  const piecesById = () => { const m = {}; ((U.data && U.data.pieces) || []).forEach((p) => { m[p.id] = p }); (ST.pieces || []).forEach((p) => { m[p.id] = Object.assign({}, m[p.id] || {}, p) }); return m }


  /* ---------- choices before a plan is made: types, brands, limits ---------- */
  const ALLT = ['post', 'post_comment', 'comment', 'reply']
  function planBrands() { // live brands that can be planned: not paused, client not paused, not in the Trash
    const cl = {}; ((typeof ST !== 'undefined' && ST.clients) || []).forEach((c) => { cl[c.id] = c })
    return ((U.data && U.data.brands) || []).filter((b) => b.status === 'live' && !b.paused_at && !b.trashed_at && !b.archived_at && !(b.client_id && cl[b.client_id] && cl[b.client_id].paused_at)).sort((a, b) => String(a.name).localeCompare(String(b.name)))
  }
  function chooser(pv) {
    if (!U.data) return loadAll().then(() => chooser(pv))
    U.chAdd = pv === 'batch' ? 'batch' : false; if (pv === 'batch') pv = false; U.chSet = pv === 'set'; if (U.chSet) pv = false; U.chPv = !!pv; U.chOpen = U.chSet ? true : (!U.chOpen || U.chPv !== !!pv)
    U.chDraft = A.choicesOf(U.choices || ((U.data.settings || {}).plan_choices) || {})
    redraw(); setTimeout(() => { const e = document.getElementById('acc_ch'); if (e) { e.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); const f = e.querySelector('input'); if (f) f.focus({ preventScroll: true }) } }, 30)
  }
  /* what kind of brand this is: its target, and the work ready to plan, by type */
  function kindOf(b, t) {
    const D = U.data || {}, n = {}; let ready = []
    try { ready = A.units({ brandId: b.id, tasks: D.tasks || [], pieces: D.pieces || [], drafts: D.drafts || [], tm: {} }) } catch (e) {}
    let pc = 0; ready.forEach((u) => { n[u.type] = (n[u.type] || 0) + 1; if (u.type === 'post') pc += (u.coms || []).length })
    const tt = t && t.on !== false ? (A.targetText ? A.targetText(t) : '') : ''
    const pl = (x, a, b) => x + ' ' + (x === 1 ? a : b)
    const rd = [n.post ? pl(n.post, 'post', 'posts') + (pc ? ' (with ' + pl(pc, 'comment', 'comments') + ' under ' + (n.post === 1 ? 'it' : 'them') + ')' : '') : '',
      n.post_comment ? pl(n.post_comment, 'comment', 'comments') + ' still to add under our live posts' : '',
      n.comment ? pl(n.comment, 'comment', 'comments') + ' on other threads' : '',
      n.reply ? pl(n.reply, 'reply', 'replies') + ' to comments' : ''].filter(Boolean).join(', ')
    return (tt ? 'Target: ' + tt + '. ' : '') + (rd ? 'Ready: ' + rd + '.' : 'No work ready to plan.')
  }
  function choicesHtml() {
    const c = U.chDraft || A.choicesOf({}), tg = tmap(), BS = planBrands(), allB = !c.brands
    const tchips = (name, on, dis) => '<div class="acc-chips" role="group">' + ALLT.map((k) => '<label class="acc-chip"><input type="checkbox" name="' + name + '" value="' + k + '"' + (on.includes(k) ? ' checked' : '') + (dis ? ' disabled' : '') + '><span>' + TL[k] + '</span></label>').join('') + '</div>'
    const num = (id, v, ph, lbl) => '<input id="' + id + '" type="number" min="0" inputmode="numeric" placeholder="' + ph + '" value="' + (v || '') + '" aria-label="' + h(lbl) + '">'
    const brow = (b) => { const x = (c.brands && c.brands[b.id]) || null, on = allB || !!x, t = (x && x.types) || c.types || ALLT
      return '<div class="acc-chb' + (on ? ' on' : '') + '" data-b="' + b.id + '"><label class="acc-on acc-switch"><input type="checkbox" class="acc-chb-on"' + (on ? ' checked' : '') + ' onchange="this.closest(\'.acc-chb\').classList.toggle(\'on\',this.checked)"><span class="acc-knob" aria-hidden="true"></span><span><b>' + h(b.name) + '</b>' + (tg[b.id] && tg[b.id].on !== false ? '' : ' <span class="s">(no targets yet)</span>') + '<span class="s acc-kind" style="display:block;font-weight:400">' + h(kindOf(b, tg[b.id])) + '</span></span></label>'
        + '<div class="acc-chb-more">' + tchips('acc_cht_' + b.id, t) + '<div class="acc-chb-lim"><label><span class="s">max today</span>' + num('acc_chmax_' + b.id, x && x.max, 'default', 'Maximum items today for ' + b.name) + '</label><label><span class="s">at least</span>' + num('acc_chmin_' + b.id, x && x.min, 'default', 'Minimum items today for ' + b.name) + '</label></div></div></div>' }
    return '<div class="cb acc-edit" id="acc_ch" role="region" aria-labelledby="acc_ch_t"><div class="acc-ehead"><div><div class="acc-eyebrow">' + (U.chSet ? 'Daily plan settings (saved, used every day)' : U.chPv ? 'Preview of the next working day' : U.chAdd ? "Add one brand's work to today's plan" : "Make today's plan") + '</div><h3 id="acc_ch_t">What goes into the plan?</h3></div><button class="sm" onclick="ACU.chOpen=false;draw()">Close</button></div>'
      + '<section class="acc-sec"><h4><span class="acc-step">1</span>Which types</h4><p class="s">Untick what you do not want today. All ticked = all types.</p>' + tchips('acc_cht', c.types || ALLT) + '</section>'
      + '<section class="acc-sec"><h4><span class="acc-step">2</span>Which brands</h4><label class="acc-on acc-switch"><input type="checkbox" id="acc_ch_all"' + (allB ? ' checked' : '') + ' onchange="ACU.chAll(this.checked)"><span class="acc-knob" aria-hidden="true"></span><span><b>All brands, all their types</b><span class="s">Switch off to pick brands and choose types and limits for each one.</span></span></label>'
      + whoHtml(c, allB)
      + '<div class="acc-chbs' + (allB ? ' all' : '') + '" id="acc_chbs">' + (BS.length ? BS.map(brow).join('') : '<p class="s">No live brands to plan. Paused brands are on the Paused page.</p>') + '</div></section>'
      + '<section class="acc-sec"><h4><span class="acc-step">3</span>Limits for today</h4><div class="acc-tiles"><label class="acc-num"><span class="acc-lb">Max items per brand</span>' + num('acc_ch_maxb', c.max_brand, 'no limit', 'Max items per brand') + '<span class="s">A brand\'s own max above wins.</span></label><label class="acc-num"><span class="acc-lb">Max items in total</span>' + num('acc_ch_maxt', c.max_total, 'team limit', 'Max items in total') + '<span class="s">Never more than the team can publish.</span></label><label class="acc-num"><span class="acc-lb">At least per brand</span>' + num('acc_ch_minb', c.min_brand, 'none', 'At least per brand') + '<span class="s">Adds ready work beyond today\'s share.</span></label></div><p class="acc-err" id="acc_ch_err" role="alert" hidden></p></section>'
      + '<div class="acc-efoot">' + (U.chSet ? '<span class="s">Saved for everyone. The automatic plan at 07:00 and "Make today\'s plan" both use these.</span>' : admin() ? '<label class="acc-on acc-switch"><input type="checkbox" id="acc_ch_def"><span class="acc-knob" aria-hidden="true"></span><span><b>Save as my default</b><span class="s">Tomorrow\'s automatic plan uses the same choices.</span></span></label>' : '<span></span>')
      + '<div class="row" style="margin:0"><button onclick="ACU.chReset()">Reset to all</button>' + (U.chSet ? '<button onclick="ACU.chGo(1)">Save and make today\'s plan</button>' : '') + '<button class="p" id="acc_ch_go" onclick="ACU.chGo()">' + (U.chSet ? 'Save settings' : U.chPv ? 'Make the preview' : U.chAdd ? "Add to today's plan" : "Make today's plan") + '</button></div></div></div>'
  }
  function whoHtml(c, allB) {
    const ps = ((U.data && U.data.profiles) || []).filter((x) => x.status === 'active'), cls = ((typeof ST !== 'undefined' && ST.clients) || []).filter((x) => !x.paused_at).sort((a, b) => String(a.name).localeCompare(String(b.name)))
    const who = c.who || [], clients = c.clients || []
    const chip = (name, v, l, on) => '<label class="acc-chip"><input type="checkbox" name="' + name + '" value="' + h(v) + '"' + (on ? ' checked' : '') + ' onchange="ACU.whoPick()"><span>' + h(l) + '</span></label>'
    return '<div class="acc-who" id="acc_who"><p class="s" style="margin:10px 0 6px"><b>Quick pick</b> (optional): plan only the brands of certain people or clients. Tick one or more below (this switches off "All brands" for you). The brands below are ticked for you. When saved as the daily setting, brands newly given to these people or clients join by themselves. Brands left out are still counted toward their targets, they are just not planned (good for team members who work straight from the brand page).</p>'
      + '<div class="acc-lb" style="margin-top:6px">Brands done by</div><div class="acc-chips" role="group" aria-label="Brands done by">' + WHO.map(([k, l]) => chip('acc_who', k, l, who.includes(k))).join('') + ps.map((u) => chip('acc_who', u.id, u.name || 'member', who.includes(u.id))).join('') + '</div>'
      + (cls.length ? '<div class="acc-lb" style="margin-top:8px">Brands of client</div><div class="acc-chips" role="group" aria-label="Brands of client">' + cls.map((x) => chip('acc_cl', x.id, x.name, clients.includes(x.id))).join('') + chip('acc_cl', '-', 'No client', clients.includes('-')) + '</div>' : '')
      + '<p class="s" id="acc_who_n" style="margin:6px 0 0"></p></div>'
  }
  function whoPick() {
    const box = document.getElementById('acc_ch'); if (!box) return
    const ticks = (n) => [...box.querySelectorAll('input[name="' + n + '"]:checked')].map((x) => x.value)
    const c = { who: ticks('acc_who'), clients: ticks('acc_cl') }, any = c.who.length || c.clients.length
    const al = document.getElementById('acc_ch_all'); if (any && al && al.checked) { al.checked = false; U.chAll(false) }
    const ids = new Set(any ? pickedByFilters(c).map((b) => b.id) : planBrands().map((b) => b.id))
    box.querySelectorAll('.acc-chb').forEach((row) => { const on = ids.has(row.dataset.b); row.querySelector('.acc-chb-on').checked = on; row.classList.toggle('on', on) })
    const n = document.getElementById('acc_who_n'); if (n) n.textContent = any ? ids.size + ' brand' + (ids.size === 1 ? '' : 's') + ' fit: ' + planBrands().filter((b) => ids.has(b.id)).map((b) => b.name).join(', ') : 'No quick pick: all brands are ticked.'
  }
  function chRead() {
    const box = document.getElementById('acc_ch'); if (!box) return U.chDraft || {}
    const ticks = (name) => [...box.querySelectorAll('input[name="' + name + '"]:checked')].map((x) => x.value)
    const v = (id) => (document.getElementById(id) || {}).value, c = {}
    const t = ticks('acc_cht'); if (t.length && t.length < ALLT.length) c.types = t
    c.max_brand = +v('acc_ch_maxb') || 0; c.max_total = +v('acc_ch_maxt') || 0; c.min_brand = +v('acc_ch_minb') || 0
    const wt = (n) => [...box.querySelectorAll('input[name="' + n + '"]:checked')].map((x) => x.value)
    if (!(document.getElementById('acc_ch_all') || {}).checked) {
      const w = wt('acc_who'), cl = wt('acc_cl'); if (w.length) c.who = w; if (cl.length) c.clients = cl
      if (w.length || cl.length) { c.known = planBrands().map((b) => b.id); c.fit = pickedByFilters({ who: w, clients: cl }).map((b) => b.id) }
      c.brands = {}; box.querySelectorAll('.acc-chb').forEach((row) => { if (!row.querySelector('.acc-chb-on').checked) return; const id = row.dataset.b, bt = ticks('acc_cht_' + id); c.brands[id] = { types: bt.length && bt.length < ALLT.length ? bt : null, max: +v('acc_chmax_' + id) || 0, min: +v('acc_chmin_' + id) || 0 } })
    }
    return c
  }
  async function chGo(andMake) {
    const c = chRead(), e = document.getElementById('acc_ch_err'), say = (m) => { if (e) { e.textContent = m; e.hidden = !m } return !!m }
    if (say(!(document.getElementById('acc_ch_all') || {}).checked && !Object.keys(c.brands || {}).length ? 'Pick at least one brand, or switch on "All brands".' : (c.min_brand && c.max_brand && c.min_brand > c.max_brand) ? '"At least per brand" cannot be more than "Max items per brand".' : (c.max_brand && c.max_total && c.max_total < c.max_brand) ? '"Max in total" is lower than "Max per brand": check the numbers.' : '')) return
    if (c.brands && Object.keys(c.brands).some((id) => c.brands[id].min && c.brands[id].max && c.brands[id].min > c.brands[id].max)) return say('A brand\'s "at least" cannot be more than its "max today".')
    const btn = document.getElementById('acc_ch_go'); if (btn) { btn.disabled = true; btn.textContent = 'Working…' }
    if (U.chSet || (document.getElementById('acc_ch_def') || {}).checked) { const r = await sb.from('acc_settings').upsert({ k: 'plan_choices', v: resolveWho(c), updated_at: new Date().toISOString() }); if (r.error) { if (btn) btn.disabled = false; return alert('Could not save the settings: ' + r.error.message) } U.data.settings = Object.assign({}, U.data.settings || {}, { plan_choices: c }); toast(U.chSet ? 'Daily plan settings saved' : 'Saved as your default for the automatic plan') }
    U.choices = c; U.chDraft = A.choicesOf(c); U.chOpen = false
    if (U.chSet) { U.chSet = false; if (!andMake) { compute(); return redraw() } return makePlan(false) }
    if (U.chPv) return ACU.preview(c)
    if (U.chAdd === 'batch') { U.chAdd = false; return nextBatch(c) }
    if (U.chAdd) { U.chAdd = false; return addBrandPlan(c) }
    await makePlan(false)
  }

  // new work for today: not in the plan yet, and never an empty task (a comment needs its post in the same plan or a link)
  function freshOf(items, used) {
    const keep = items.filter((x) => !x.piece_id || !used.has(x.piece_id)), kp = new Set(keep.map((x) => x.pos))
    return keep.filter((x) => !(x.parent_pos && !kp.has(x.parent_pos)) && !(['comment', 'reply'].includes(x.type) && !String(x.thread || '').trim()) && !(x.type === 'post_comment' && !x.parent_pos && !String(x.thread || '').trim()))
  }
  /* ---------- adding work to today's plan (from Reddit search, a brand page, or a one-brand plan) ---------- */
  async function addItems(fresh, why) { // fresh: plan items (A.toItem); appended at the end of today's plan, or a new plan if there is none
    if (!fresh.length) return 0
    if (U.plan && U.plan.status === 'pushed' && why !== 'Next batch' && !confirm("Today's work was already pushed. Add " + fresh.length + ' item' + (fresh.length === 1 ? '' : 's') + ' at the end anyway? Tell the team about them.')) return 0
    if (!U.plan) {
      A.renumber(fresh, set(), Math.ceil((Date.now() + 10 * MIN) / (5 * MIN)) * 5 * MIN)
      const sv = await sb.rpc('acc_save', { p_day: today(), p_summary: { brands: [], short: [], notes: [why || 'Added by hand'], left: [], leftText: [] }, p_items: fresh.map(toRow), p_by: null })
      if (sv.error) { alert('Could not save the plan: ' + sv.error.message); return 0 }
      await loadPlan(); redraw(); return fresh.length
    }
    const base = Math.max(0, ...U.items.map((x) => x.pos || 0))
    const pm = {}; fresh.forEach((x, k) => { pm[x.pos] = base + 1 + k }); fresh.forEach((x) => { x.pos = pm[x.pos]; if (x.parent_pos) x.parent_pos = pm[x.parent_pos] || null })
    const nb = (why === 'Next batch' || U.plan.status === 'pushed') ? lastB() + 1 : lastB()
    const rows = fresh.map((x) => { const r = Object.assign(toRow(x), { plan_id: U.plan.id, day: U.plan.day, status: 'planned', batch: nb }); delete r.id; return r })
    const ins = await sb.from('acc_items').insert(rows).select(); if (ins.error) { alert('Could not add to the plan: ' + ins.error.message); await loadPlan(); redraw(); return 0 }
    ;(ins.data || []).map(fromRow).sort((a, b) => a.pos - b.pos).forEach((m) => U.items.push(m))
    await saveOrder(); return fresh.length
  }
  function itemsOfUnits(us, bid) { // units -> plan items, a post followed by its comments
    const code = (tmap()[bid] || {}).code || A.brandCode(bName(bid), new Set()), out = []; let pos = 90001
    us.forEach((u) => {
      const mk = (extra) => Object.assign(A.toItem(Object.assign({ pos: 0, part: 1, at: null, brand_id: bid, unit: u, type: u.type, step: u.type === 'post' ? 1 : 0 }, extra), code, {}), { brand_name: bName(bid) })
      const p = pos++; out.push(mk({ pos: p }))
      if (u.type === 'post') (u.plannedComs || u.coms || []).forEach((c) => out.push(mk({ pos: pos++, type: 'post_comment', step: 2, com: c, parent_pos: p })))
    })
    return out
  }
  // the tasks just made (e.g. from Reddit search): all their open work goes to the end of today's plan
  async function addTasks(ids) {
    await loadAll(true); const D = U.data, tm = A.taskMap(D.tasks, D.pieces), used = new Set(U.items.map((x) => x.piece_id).filter(Boolean)), want = new Set(ids)
    const byB = {}; D.tasks.filter((t) => want.has(t.id)).forEach((t) => { (byB[t.brand_id] = byB[t.brand_id] || []).push(t) })
    let fresh = []
    Object.keys(byB).forEach((bid) => { const us = A.units({ brandId: bid, tasks: byB[bid], pieces: D.pieces, drafts: [], tm }).filter((u) => !used.has(u.piece_id)); fresh = fresh.concat(itemsOfUnits(us, bid)) })
    const n = await addItems(fresh, 'Added from Reddit search'); if (n) toast(n + ' item' + (n === 1 ? '' : 's') + " added to today's plan"); return n
  }
  // a plan for one brand with the same choices, ADDED to today's plan (the rest of the plan stays)
  async function addBrandPlan(c) {
    const ids = Object.keys((c && c.brands) || {}); if (!ids.length) return
    await loadAll(true); const r = A.build(Object.assign(input(), { choices: resolveWho(c) })), used = new Set(U.items.map((x) => x.piece_id).filter(Boolean))
    const fresh = freshOf(r.items, used).map((x) => Object.assign({}, x, { pos: 90000 + x.pos, parent_pos: x.parent_pos ? x.parent_pos + 90000 : null }))
    if (!fresh.length) return alert('Nothing new to add for ' + ids.map(bName).join(', ') + ": its work is already in today's plan, or no ready work fits the choices." + ((r.leftText || []).length ? '\n\n' + r.leftText.join('\n') : ''))
    const n = await addItems(fresh, 'Plan for ' + ids.map(bName).join(', ')); if (n) { U.msg = n + ' item' + (n === 1 ? '' : 's') + ' for ' + ids.map(bName).join(', ') + " added to today's plan." + ((r.leftText || []).length ? ' Left out: ' + r.leftText.join('; ') + '.' : ''); toast(U.msg) }
    redraw()
  }
  function brandPlan(bid, add) { // from a brand page: the chooser, with only this brand picked
    ST.tab = 'acc'; ST.bid = null; U.chPv = false; U.chAdd = !!add; U.chOpen = true
    U.chDraft = A.choicesOf({ brands: { [bid]: {} } }); redraw()
    setTimeout(() => { const e = document.getElementById('acc_ch'); if (e) e.scrollIntoView({ block: 'start', behavior: 'smooth' }) }, 60)
  }
  /* ---------- making, changing and pushing the plan ---------- */
  async function makePlan(silent) {
    if (!U.data) await loadAll()
    if (U.plan && U.plan.status === 'pushed') {
      // already pushed: the pushed plan stays as it is, but an additional plan can be added below it
      if (!confirm("Today's plan was already pushed to the team, so it stays as it is.\n\nMake an additional plan for today? It is added below as new parts, with your current choices and only work that is not in today's plan yet.\n\nOK = make the additional plan\nCancel = leave it")) return false
      return nextBatch(U.choices || null)
    }
    if (!silent && U.plan && U.items.length && !confirm("Make today's plan again? Your changes to the current plan (order, removed items) are replaced.")) return
    await loadAll(true); compute(); const r = U.res; if (!r) return
    const items = r.items.map((x) => toRow(x))
    const s = await sb.rpc('acc_save', { p_day: r.day, p_summary: A.summary(r), p_items: items, p_by: null })
    if (s.error) return alert('Could not save the plan: ' + s.error.message)
    for (const a of A.alerts(r, { plan: { status: 'ready' } })) if (a.key !== 'acc_push' && a.level !== 'info') { try { await sb.rpc('rm_alert', { p_key: a.key, p_level: a.level, p_title: a.title, p_detail: a.detail }) } catch (e) {} }
    await loadPlan(); U.msg = r.items.length ? "Today's plan is ready: " + r.items.length + ' items.' : 'Nothing to plan today (no targets, no working day, or no work ready).'
    try { if (typeof bellLoad === 'function') bellLoad() } catch (e) {}
    redraw()
  }
  async function saveOrder() {
    A.renumber(U.items, set(), U.items.length ? Math.min(...U.items.map((x) => x.at || Infinity)) : null)
    fitParts(false); const rows = U.items.map(toRow), r = await sb.from('acc_items').upsert(rows)
    if (r.error) { alert('Could not save the change: ' + r.error.message); await loadPlan() }
    await sb.from('acc_plans').update({ n_items: U.items.length }).eq('id', U.plan.id); U.plan.n_items = U.items.length
    redraw()
  }
  async function move(id, dir) { const i = U.items.findIndex((x) => x.id === id), j = i + dir; if (i < 0 || j < 0 || j >= U.items.length) return; const t = U.items[i]; U.items[i] = U.items[j]; U.items[j] = t; await saveOrder() }
  async function dropTo(id, toId) { const i = U.items.findIndex((x) => x.id === id), j = U.items.findIndex((x) => x.id === toId); if (i < 0 || j < 0 || i === j) return; const [x] = U.items.splice(i, 1); U.items.splice(j, 0, x); await saveOrder() }
  async function removeItem(id) {
    const it = U.items.find((x) => x.id === id); if (!it) return
    const kids = it.type === 'post' ? U.items.filter((x) => x.parent_pos === it.pos) : []
    if (kids.length && !confirm('Take item ' + it.pos + ' out of today\'s plan?\n\nIts ' + kids.length + ' comment(s) under the post (items ' + kids.map((k) => k.pos).join(', ') + ') go too.\n\nThe task itself stays in the brand. You can undo this.')) return
    const gone = [it].concat(kids), at = U.items.indexOf(it), ids = gone.map((x) => x.id); const r = await sb.from('acc_items').delete().in('id', ids); if (r.error) return alert(r.error.message)
    U.items = U.items.filter((x) => !ids.includes(x.id)); await saveOrder()
    U.undo = { gone: gone.map((x) => Object.assign({}, x)), at, until: Date.now() + 15000 }; undoBar()
  }
  /* clear a finished batch away: hidden, nothing deleted; the next plan starts on a clean page */
  async function clearBatch() {
    if (!U.plan) return; const b = lastB(), sm = Object.assign({}, U.plan.summary || {}); sm.cleared = Array.from(new Set((sm.cleared || []).concat([b])))
    const r = await sb.from('acc_plans').update({ summary: sm }).eq('id', U.plan.id); if (r.error) return alert(r.error.message)
    U.plan.summary = sm; U.bsOpen = false; U.oldOpen = false; redraw(); return true
  }
  /* take a whole brand out of today's plan (pushed or not): only work not published yet */
  async function rmBrand(bid) {
    const FIN0 = ['published', 'live', 'deleted', 'fix', 'moved', 'dropped'], bz = piecesById()
    const gone = U.items.filter((x) => x.brand_id === bid && !FIN0.includes(A.itemState(x, bz))); if (!gone.length) return
    if (!confirm('Take ' + bName(bid) + ' out of today\'s plan?\n\n' + gone.length + ' item' + (gone.length === 1 ? '' : 's') + ' not published yet go. Done work stays. The tasks stay in the brand.' + (U.plan && U.plan.status === 'pushed' ? '\n\nThe plan was already pushed: tell the team to skip ' + bName(bid) + '.' : '') + '\n\nYou can undo this.')) return
    const at = U.items.indexOf(gone[0]), ids = gone.map((x) => x.id); const r = await sb.from('acc_items').delete().in('id', ids); if (r.error) return alert(r.error.message)
    U.items = U.items.filter((x) => !ids.includes(x.id)); await saveOrder()
    U.undo = { gone: gone.map((x) => Object.assign({}, x)), at, until: Date.now() + 15000, label: bName(bid) + ' taken out of today\'s plan (' + gone.length + ' item' + (gone.length === 1 ? '' : 's') + ').' }; undoBar()
    return true
  }
  // undo the last removal (15 seconds): the items come back where they were
  function undoBar() {
    let el = document.getElementById('acc_undo'); if (!U.undo || Date.now() > U.undo.until) { if (el) el.remove(); return }
    if (!el) { el = document.createElement('div'); el.id = 'acc_undo'; el.className = 'acc-undo'; el.setAttribute('role', 'status'); document.body.appendChild(el) }
    el.innerHTML = '<span>' + (U.undo.label ? h(U.undo.label) : 'Item ' + h(U.undo.gone[0].pos) + ' taken out of today\'s plan' + (U.undo.gone.length > 1 ? ' (with ' + (U.undo.gone.length - 1) + ' comment' + (U.undo.gone.length > 2 ? 's' : '') + ')' : '') + '.') + '</span><button class="sm" onclick="ACU.undoRm()">Undo</button><button class="sm" aria-label="Close" onclick="ACU.undo=null;ACU.undoBar()">&times;</button>'
    clearTimeout(U.undoT); U.undoT = setTimeout(() => { U.undo = null; undoBar() }, Math.max(0, U.undo.until - Date.now()))
  }
  async function undoRm() {
    const u = U.undo; if (!u || !U.plan) return; U.undo = null; undoBar()
    const rows = u.gone.map((x) => { const r = Object.assign(toRow(x), { plan_id: U.plan.id, day: U.plan.day }); delete r.id; return r })
    const ins = await sb.from('acc_items').insert(rows).select(); if (ins.error) { alert('Could not bring it back: ' + ins.error.message); return }
    const made = (ins.data || []).map(fromRow).sort((a, b) => a.pos - b.pos); U.items.splice(Math.min(u.at, U.items.length), 0, ...made); await saveOrder(); toast('Brought back')
  }
  // the team member pastes the live link right in the plan: saved on the task like "Done" on the brand page
  async function linkIn(id) {
    const it = U.items.find((x) => x.id === id), inp = document.getElementById('accl_' + id); if (!it || !inp) return
    let v = String(inp.value || '').trim(); if (!/reddit\.com\/|redd\.it\//i.test(v)) { inp.focus(); return alert('Paste the Reddit link of what you published.') }
    if (!it.piece_id) return alert('This item is an approved draft: push today\'s work first, so it becomes a task. Then paste the link.')
    const pc = (typeof pieceOf === 'function' && pieceOf(it.piece_id)) || { id: it.piece_id, kind: it.type === 'post' ? 'post' : 'comment' }
    if (typeof fullLink === 'function') v = fullLink(v)
    if (typeof linkOk === 'function') { v = await linkOk(pc, v); if (!v) return }
    const r = await sb.rpc('submit_link', { pid: it.piece_id, u: v }); if (r.error) return alert(r.error.message)
    // fast: show it at once, then refresh quietly in the background (no whole-app reload)
    localPiece(it.piece_id, { url: v, status: 'checking', published_at: new Date().toISOString() })
    toast('Item ' + it.pos + ': link saved. The checker confirms it is live.'); redraw()
    bgSync(it.piece_id)
    return true
  }
  function localPiece(pid, ch) {
    const ps = (U.data && U.data.pieces) || []; const p = ps.find((x) => x.id === pid); if (p) Object.assign(p, ch)
    try { if (typeof pieceOf === 'function') { const g = pieceOf(pid); if (g) Object.assign(g, ch) } } catch (e) {}
  }
  let bgT = 0
  function bgSync(pid) {
    try { if (pid && typeof pieceSync === 'function') pieceSync(pid) } catch (e) {}
    clearTimeout(bgT); bgT = setTimeout(async () => { try { await sb.rpc('acc_tick') } catch (e) {} try { await loadAll(true); redraw() } catch (e) {} }, 1500)
  }
  /* ---------- how this batch did: bars per brand, per type, problem subreddits, and what to do next ---------- */
  function batchReport(byId) {
    const C = { live: ['Live', '#1E8E52'], published: ['Being confirmed', '#3D63DD'], deleted: ['Deleted', '#CF3A48'], fix: ['Sent back', '#B7791F'], moved: ['Moved', '#8A8F98'], open: ['Still to do', '#D0D5DB'] }
    const rows = U.items.map((it) => { let st = A.itemState(it, byId); if (!C[st]) st = 'open'; return { it, st, brand: bName(it.brand_id) || '?', type: it.type === 'post' ? 'Posts' : it.type === 'reply' ? 'Replies' : 'Comments', sub: String(it.sub || '').replace(/^r\//i, '').split(/[ ,]+/)[0] || '?' } })
    const group = (k) => { const g = {}; rows.forEach((r) => { (g[r[k]] = g[r[k]] || []).push(r) }); return g }
    const cnt = (xs) => { const n = {}; Object.keys(C).forEach((k) => { n[k] = xs.filter((r) => r.st === k).length }); return n }
    const kept = (n) => (n.live + n.deleted ? Math.round(n.live / (n.live + n.deleted) * 100) : null)
    const bar = (n, tot) => '<div class="acc-bar" role="img" aria-label="' + Object.keys(C).filter((k) => n[k]).map((k) => n[k] + ' ' + C[k][0].toLowerCase()).join(', ') + '">' + Object.keys(C).map((k) => n[k] ? '<i style="width:' + (n[k] / tot * 100) + '%;background:' + C[k][1] + '" title="' + C[k][0] + ': ' + n[k] + '"></i>' : '').join('') + '</div>'
    const all = cnt(rows), k0 = kept(all)
    let o = '<div class="acc-bs"><div class="row" style="margin:0;align-items:center"><h3 style="margin:0;flex:1">' + (all.open ? 'How this batch is going (live)' : 'How this batch did') + '</h3><button class="sm" onclick="ACU.bsToggle()">Close</button></div>'
    o += '<div class="acc-bs-top"><div class="acc-bs-big"><b>' + (k0 == null ? '–' : k0 + '%') + '</b><span>still live of what was published</span></div><div class="acc-bs-big"><b>' + all.live + '</b><span>live</span></div><div class="acc-bs-big"><b style="color:#CF3A48">' + all.deleted + '</b><span>deleted</span></div><div class="acc-bs-big"><b style="color:#B7791F">' + all.fix + '</b><span>sent back</span></div><div class="acc-bs-big"><b>' + (all.open + all.published) + '</b><span>open or confirming</span></div></div>'
    o += bar(all, rows.length) + '<div class="acc-leg">' + Object.keys(C).filter((k) => all[k]).map((k) => '<span><i style="background:' + C[k][1] + '"></i>' + C[k][0] + ' ' + all[k] + '</span>').join('') + '</div>'
    const sec = (title, g, sortKept) => { const ks = Object.keys(g).sort((a, b) => { const ka = kept(cnt(g[a])), kb = kept(cnt(g[b])); return sortKept ? (ka == null ? 101 : ka) - (kb == null ? 101 : kb) : g[b].length - g[a].length }); return '<h4>' + title + '</h4>' + ks.map((k) => { const n = cnt(g[k]), kp = kept(n); return '<div class="acc-bs-row"><span class="acc-bs-n">' + h(k) + '</span>' + bar(n, g[k].length) + '<span class="acc-bs-k' + (kp != null && kp < 60 ? ' bad' : kp === 100 ? ' good' : '') + '">' + (kp == null ? g[k].length + ' item' + (g[k].length === 1 ? '' : 's') : kp + '% kept') + '</span></div>' }).join('') }
    o += sec('By brand (worst first)', group('brand'), true) + sec('By type', group('type'), false)
    // what to do next
    const tips = [], bb = group('brand')
    Object.keys(bb).forEach((b) => { const n = cnt(bb[b]), kp = kept(n), bid = bb[b][0].it.brand_id, subs = [...new Set(bb[b].filter((r) => r.st === 'deleted').map((r) => 'r/' + r.sub))]
      if (n.deleted >= 2 || (kp != null && kp < 60 && n.deleted)) tips.push({ bad: 1, t: '<b>' + h(b) + '</b>: ' + n.deleted + ' of ' + (n.live + n.deleted) + ' published were removed' + (subs.length ? ' (' + h(subs.join(', ')) + ')' : '') + '. Check its drafts before the next batch: wording, links and how promotional they sound.', btn: '<button class="sm" onclick="ST.tab=\'brands\';ST.bid=\'' + bid + '\';ST.panel=\'drafts\';draw()">Open its drafts</button>' })
      else if (kp === 100 && n.live >= 2) tips.push({ t: '<b>' + h(b) + '</b> did well: all ' + n.live + ' published are live. Keep the same style and subreddits.' })
      if (n.fix) tips.push({ t: '<b>' + h(b) + '</b>: ' + n.fix + ' sent back for changes. Edit them and press Resolve so they can be planned again.', btn: '<button class="sm" onclick="ST.tab=\'brands\';ST.bid=\'' + bid + '\';ST.panel=\'\';draw()">Open the brand</button>' })
    })
    const sg = {}; rows.filter((r) => r.st === 'deleted' || r.st === 'live').forEach((r) => { const k = r.brand + '|' + r.sub; (sg[k] = sg[k] || { b: r.brand, s: r.sub, d: 0, n: 0 }); sg[k].n++; if (r.st === 'deleted') sg[k].d++ })
    Object.values(sg).filter((x) => x.d >= 2).forEach((x) => { const rule = 'avoid r/' + x.s + ' for ' + x.b; tips.push({ bad: 1, t: '<b>r/' + h(x.s) + '</b> removed ' + x.d + ' of ' + x.n + ' for ' + h(x.b) + '. Consider leaving it out for a while.', btn: '<button class="sm" onclick="ACU.ruleTxt(\'' + h(rule).replace(/'/g, '') + '\')">Tell the planner: ' + h(rule) + '</button>' }) })
    const dp = rows.filter((r) => r.st === 'deleted' && r.it.type === 'post').length; if (dp) tips.push({ t: dp + ' post' + (dp === 1 ? ' was' : 's were') + ' removed: the comments planned under ' + (dp === 1 ? 'it are' : 'them are') + ' marked "irrelevant as post was removed" and count as deleted.' })
    if (all.published) tips.push({ t: all.published + ' link' + (all.published === 1 ? ' is' : 's are') + ' still being confirmed by the checker. The numbers above update by themselves.' })
    if (all.open) { const late = rows.filter((r) => r.st === 'open' && r.it.at && r.it.at < Date.now() - 15 * 60000); tips.push(late.length ? { bad: 1, t: late.length + ' item' + (late.length === 1 ? ' is past its' : 's are past their') + ' time and not done yet: ' + late.slice(0, 8).map((r) => '#' + r.it.pos).join(', ') + '. Publish ' + (late.length === 1 ? 'it' : 'them') + ' now, or press Skipped so ' + (late.length === 1 ? 'it goes' : 'they go') + ' back to the queue.' } : { t: all.open + ' item' + (all.open === 1 ? ' is' : 's are') + ' still to do, on schedule.' }) }
    if (!tips.length) tips.push({ t: 'Nothing worrying in this batch.' })
    o += '<h4>What to do next</h4><ul class="acc-tips">' + tips.sort((a, b) => (b.bad || 0) - (a.bad || 0)).map((x) => '<li class="' + (x.bad ? 'bad' : '') + '"><span>' + x.t + '</span>' + (x.btn || '') + '</li>').join('') + '</ul>'
    return o + '</div>'
  }
  /* the next batch: the same choices, only work that is not in today's plan yet, added after it */
  async function nextBatch(c) {
    await loadAll(true); const r = A.build(Object.assign(input(), { choices: resolveWho((c && typeof c === 'object' && !c.target) ? c : (U.choices || null)) })), used = new Set(U.items.map((x) => x.piece_id).filter(Boolean))
    const fresh = freshOf(r.items, used).map((x) => Object.assign({}, x, { pos: 90000 + x.pos, parent_pos: x.parent_pos ? x.parent_pos + 90000 : null }))
    if (!fresh.length) { alert('There is no more ready work for today within your plan settings.' + ((r.leftText || []).length ? '\n\n' + r.leftText.join('\n') : '') + '\n\nAdd work (Find posts, Write a batch, Import) or change the plan settings.'); return false }
    const n = await addItems(fresh, 'Next batch'); if (n) { toast('Next batch: ' + n + ' item' + (n === 1 ? '' : 's') + ' added'); setTimeout(() => { const e = document.querySelector('.acc-it:not(.acc-fin)'); if (e) e.scrollIntoView({ block: 'center', behavior: 'smooth' }) }, 200) }
    redraw(); return !!n
  }
  /* undo a Done / Posted but deleted: back to not published */
  async function undoIn(id) {
    const it = U.items.find((x) => x.id === id); if (!it || !it.piece_id) return
    if (typeof pUndo !== 'function') return alert('Refresh the page first (Ctrl+Shift+R).')
    const ok = await pUndo(it.piece_id); if (!ok) return false
    localPiece(it.piece_id, { url: null, status: 'todo', published_at: null }); it.status = 'pushed'
    toast('Item ' + it.pos + ' undone: paste the right link when it is published'); redraw(); bgSync(it.piece_id); return true
  }
  async function chLink(id) {
    const it = U.items.find((x) => x.id === id); if (!it || !it.piece_id) return
    if (typeof fixLink === 'function' && staff()) { await fixLink(it.piece_id) } else if (typeof memFix === 'function') { await memFix(it.piece_id) }
    bgSync(it.piece_id); return true
  }
  /* posted but deleted: counts as deleted, no link needed, never planned again */
  async function delIn(id) {
    const it = U.items.find((x) => x.id === id); if (!it || !it.piece_id) return
    const why = prompt('Item ' + it.pos + ': mark as posted, but deleted by Reddit?\n\nIt counts as deleted and is never planned again. No link needed.\n\nOptional: what happened (removed by mods, spam filter...)?', ''); if (why === null) return
    const r = await sb.rpc('piece_mark_deleted', { pid: it.piece_id, note: why || null }); if (r.error) return alert(r.error.message)
    await sb.from('acc_items').update({ status: 'deleted' }).eq('id', it.id); it.status = 'deleted'
    localPiece(it.piece_id, { status: 'removed', url: (piecesById()[it.piece_id] || {}).url || ((it.thread || 'https://www.reddit.com/') + '#marked-deleted'), published_at: new Date().toISOString() })
    toast('Item ' + it.pos + ': marked as posted, but deleted'); redraw(); bgSync(it.piece_id)
    return true
  }
  /* needs changes: back to drafts with a red note; the planner skips it until Resolve is pressed */
  async function fixIn(id) {
    const it = U.items.find((x) => x.id === id); if (!it) return
    const why = prompt('Item ' + it.pos + ': what needs to change?\n\nIt goes back to drafts with this note in red, leaves today\'s plan, and is not planned again until someone edits it and presses Resolve.', ''); if (why === null) return
    const r = it.piece_id ? await sb.rpc('piece_flag', { pid: it.piece_id, note: why || 'Needs changes' }) : it.draft_id ? await sb.rpc('draft_flag', { did: it.draft_id, note: why || 'Needs changes' }) : { error: { message: 'This item has no draft to send back.' } }
    if (r.error) return alert(r.error.message)
    const kids = it.type === 'post' ? U.items.filter((x) => x.parent_pos === it.pos) : [], gone = [it].concat(kids)
    const d = await sb.from('acc_items').delete().in('id', gone.map((x) => x.id)); if (d.error) return alert(d.error.message)
    U.items = U.items.filter((x) => !gone.includes(x)); try { await saveOrder() } catch (e) {}
    if (it.piece_id) localPiece(it.piece_id, { fix_at: new Date().toISOString(), fix_note: why || 'Needs changes' })
    bgSync(it.piece_id); toast('Item ' + it.pos + ': sent back for changes' + (kids.length ? ' (with its ' + kids.length + ' comment' + (kids.length > 1 ? 's' : '') + ')' : '')); redraw()
  }
  /* every section of the page can be hidden down to its title (remembered on this device) */
  let FOLD = null
  function folds() { if (!FOLD) { try { FOLD = JSON.parse(localStorage.getItem('rm_acc_fold') || '{}') } catch (e) { FOLD = {} } } return FOLD }
  function foldCards() {
    const app = document.getElementById('app'); if (!app || ST.tab !== 'acc') return
    app.querySelectorAll('.cb, .acc-whobar, .acc-prog, details.acc-rd').forEach((c) => {
      if (c.dataset.fold || c.closest('.acc-it') || c.parentElement.closest('.cb')) return
      const t = c.querySelector('h2, h3, b, summary'); const key = ((t && t.textContent) || '').trim().replace(/\s+/g, ' ').slice(0, 40); if (!key || c.tagName === 'DETAILS') return
      c.dataset.fold = key; const head = c.firstElementChild; if (!head) return
      const bt = document.createElement('button'); bt.type = 'button'; bt.className = 'sm acc-foldb'; const on = !!folds()[key]
      bt.textContent = on ? 'Show' : 'Hide'; bt.title = on ? 'Show this section' : 'Hide this section (you can show it again any time)'
      bt.onclick = (e) => { e.stopPropagation(); const f = folds(); f[key] = !f[key]; if (!f[key]) delete f[key]; try { localStorage.setItem('rm_acc_fold', JSON.stringify(f)) } catch (x) {} c.classList.toggle('acc-folded', !!f[key]); bt.textContent = f[key] ? 'Show' : 'Hide'; }
      head.appendChild(bt)
      c.classList.toggle('acc-folded', on)
    })
  }
  const foldMo = new MutationObserver(() => { if (ST.tab === 'acc') { foldMo.disconnect(); try { foldCards() } catch (e) {} const a = document.getElementById('app'); if (a) foldMo.observe(a, { childList: true, subtree: true }) } })
  setTimeout(() => { const a = document.getElementById('app'); if (a) foldMo.observe(a, { childList: true, subtree: true }) }, 500)
  document.addEventListener('click', (e) => { document.querySelectorAll('details.acc-more[open]').forEach((d) => { if (!d.contains(e.target)) d.removeAttribute('open') }) })

  /* the less used actions of an item, in one small menu */
  function moreMenu(it, stt, open) {
    const b = (fn, label, title, cls) => '<button class="sm' + (cls ? ' ' + cls : '') + '" onclick="this.closest(\'details\').removeAttribute(\'open\');ACU.' + fn + '(\'' + it.id + '\')"' + (title ? ' title="' + title + '"' : '') + '>' + label + '</button>'
    const xs = []
    if (open && it.piece_id) xs.push(b('delIn', 'Posted, but deleted', 'Published, but Reddit removed it. Counts as deleted, never planned again. No link needed.'))
    if (open || ((stt === 'planned' || stt === 'pushed') && it.draft_id)) { xs.push(b('fixIn', 'Needs changes', 'Back to drafts with a red note. Not planned again until someone presses Resolve.')); xs.push(b('skipIn', 'Skipped', 'Not done today. It goes back in the queue for another day.')) }
    if (it.piece_id && ['published', 'live', 'deleted'].includes(stt)) { xs.push(b('undoIn', 'Undo (back to not published)', 'Removes the link, as if Done was never pressed')); xs.push(b('chLink', 'Change link', 'Paste the correct link')) }
    if (stt === 'planned' || stt === 'pushed') { xs.push(b('edit', U.ed === it.id ? 'Close the editor' : 'Edit text')); xs.push(b('swap', 'Swap for another')) }
    xs.push('<div class="acc-more-row">' + b('mvUp', '&uarr; Move up') + b('mvDown', '&darr; Move down') + '</div>')
    xs.push(b('rm', 'Remove from the plan', '', 'dng'))
    return '<details class="acc-more"><summary class="btn sm" aria-label="More actions for item ' + it.pos + '">More</summary><div class="acc-more-pop">' + xs.join('') + '</div></details>'
  }
  /* skipped: back in the queue for another day */
  async function skipIn(id, quiet) {
    const it = U.items.find((x) => x.id === id); if (!it) return
    const kids = it.type === 'post' ? U.items.filter((x) => x.parent_pos === it.pos) : [], gone = [it].concat(kids)
    const d = await sb.from('acc_items').delete().in('id', gone.map((x) => x.id)); if (d.error) return alert(d.error.message)
    U.items = U.items.filter((x) => !gone.includes(x)); try { await saveOrder() } catch (e) {}
    if (!quiet) { toast('Item ' + it.pos + ' skipped: back in the queue for another day'); redraw() }
  }

  /* ---------- report reader: paste or upload what was done; it fills the plan by itself ---------- */
  const RD = { text: '', rows: null, loose: [], busy: '', ai: true, err: '' }
  function readerItems() {
    const byId = piecesById()
    return U.items.map((it) => {
      const L = Object.assign({}, it, { code: it.code || A.brandCode(bName(it.brand_id)), brand_name: bName(it.brand_id) })
      const par = it.parent_pos ? U.items.find((x) => x.pos === it.parent_pos) : null, pp = par && byId[par.piece_id]
      const pc = it.piece_id && byId[it.piece_id]
      return { key: it.id, pos: it.pos, label: String(A.head(L)).split(' — ')[0], type: it.type, sub: it.sub, title: it.title || '', thread: it.thread || '', parentPos: it.parent_pos, postUrl: (pp && pp.url) || it.thread || '', hasLink: !!(pc && pc.url), brand: bName(it.brand_id) }
    })
  }
  const RD_ACT = { link: 'Save link (published)', deleted: 'Posted, but deleted', fix: 'Needs changes', skip: 'Skipped (back to queue)', none: 'Leave as it is' }
  const RD_ST = { live: ['Published', 'ok'], deleted: ['Deleted', 'bad'], issue: ['Issue', 'warn'], skipped: ['Skipped', 'mut'], pending: ['Pending', 'mut'] }
  function defAct(r, x) {
    if (r.status === 'deleted') return x && !x.pieceOk ? 'fix' : 'deleted'
    if (r.status === 'issue') return 'fix'
    if (r.status === 'skipped') return 'skip'
    if (r.status === 'live') return r.url && x && !x.hasLink ? 'link' : 'none'
    return 'none'
  }
  const nAct = () => (RD.rows || []).filter((r) => r.on !== false && r.act !== 'none').length
  function readerHtml() {
    let o = '<details class="acc-pl acc-rd"' + (U.rdOpen ? ' open' : '') + ' ontoggle="ACU.rdOpen=this.open"><summary><b>Report what was done</b> <span class="s">paste a report, chat, table or list of links, or upload a Word, PDF or text file: it fills the plan by itself</span></summary>'
    o += '<textarea id="acc_rd" rows="7" style="width:100%" placeholder="Paste anything: a WhatsApp message, a report from a team member or an AI, a table, a list of links. Messy is fine. Example: Item 4 removed by mods. Items 8 and 12 skipped. VRE C10 live https://reddit.com/...">' + h(RD.text) + '</textarea>'
    o += '<div class="row" style="margin:8px 0 0;align-items:center"><label class="btn" style="cursor:pointer">Upload a file<input type="file" accept=".docx,.pdf,.txt,.md,.csv,.tsv,.html,.htm,.xlsx,.xls,.json,.rtf" style="display:none" onchange="ACU.rdFile(this)"></label>'
      + '<label><input type="checkbox" id="acc_rd_ai"' + (RD.ai ? ' checked' : '') + ' onchange="ACU.RD.ai=this.checked"> Also read it with AI (a few cents)</label><span style="flex:1"></span>'
      + '<button class="p" onclick="ACU.rdRead()"' + (RD.busy ? ' disabled' : '') + '>' + (RD.busy ? h(RD.busy) : 'Read it') + '</button></div>'
    if (RD.err) o += '<div class="warn" style="margin-top:8px">' + h(RD.err) + '</div>'
    if (RD.rows) {
      const xs = readerItems(), byKey = {}; xs.forEach((x) => { byKey[x.key] = x })
      if (!RD.rows.length) o += '<p class="s">The report did not clearly mention any item of today\'s plan. Nothing will change.</p>'
      else {
        o += '<p class="s" style="margin-top:12px"><b>' + RD.rows.length + ' item' + (RD.rows.length === 1 ? '' : 's') + ' found.</b> Check each line, change anything that is wrong, then press Apply. Items the report does not mention stay as they are.</p><div class="acc-rdt">'
        RD.rows.forEach((r, i) => {
          const x = byKey[r.key] || {}, st = RD_ST[r.status] || [r.status, 'mut'], it = U.items.find((y) => y.id === r.key) || {}
          const acts = Object.keys(RD_ACT).filter((k) => (k !== 'link' && k !== 'deleted') || it.piece_id)
          o += '<div class="acc-rdr"><label class="acc-rdc"><input type="checkbox" ' + (r.on !== false ? 'checked ' : '') + 'onchange="ACU.rdSet(' + i + ',\'on\',this.checked)" aria-label="Apply item ' + r.pos + '"></label>'
            + '<div class="acc-rdm"><div><b>' + r.pos + '. ' + h(r.label) + '</b> <span class="s">' + h(x.brand || '') + '</span> <span class="chip ' + st[1] + '">' + st[0] + '</span>' + (r.ai && r.ai !== r.status ? ' <span class="chip warn" title="The AI read this item differently">AI says: ' + h((RD_ST[r.ai] || [r.ai])[0]) + '</span>' : '') + (r.sure === 'check' ? ' <span class="chip warn">check this</span>' : r.sure === 'ai' ? ' <span class="chip mut">found by AI</span>' : '') + (x.hasLink ? ' <span class="s">(already has its link)</span>' : '') + '</div>'
            + (r.note ? '<div class="s acc-rdq">“' + h(r.note) + '”</div>' : '')
            + '<div class="row" style="margin:6px 0 0"><select onchange="ACU.rdSet(' + i + ',\'act\',this.value)" aria-label="What to do with item ' + r.pos + '">' + acts.map((k) => '<option value="' + k + '"' + (r.act === k ? ' selected' : '') + '>' + RD_ACT[k] + '</option>').join('') + '</select>'
            + (it.piece_id && !x.hasLink ? '<input value="' + h(r.url || '') + '" placeholder="Reddit link (needed to save as published)" style="flex:1;min-width:220px" onchange="ACU.rdSet(' + i + ',\'url\',this.value.trim())" aria-label="Link for item ' + r.pos + '">' : '') + '</div></div></div>'
        })
        o += '</div><div class="row" style="margin:10px 0 0"><button class="p" onclick="ACU.rdApply()"' + (RD.busy ? ' disabled' : '') + '>Apply ' + nAct() + ' change' + (nAct() === 1 ? '' : 's') + '</button><button onclick="ACU.rdClear()">Clear</button></div>'
      }
      if (RD.loose.length) o += '<div class="acc-notes" style="margin-top:10px"><b>Links that match no item of today\'s plan:</b><ul>' + RD.loose.slice(0, 15).map((l) => '<li>' + h(l.url) + '</li>').join('') + '</ul></div>'
    }
    return o + '</details>'
  }
  async function rdFile(inp) {
    const f = inp.files && inp.files[0]; if (!f) return
    RD.busy = 'Reading ' + f.name + '…'; RD.err = ''; redraw()
    try {
      const n = f.name.toLowerCase(), buf = await f.arrayBuffer(); let t = ''
      if (/\.docx$/.test(n)) {
        await lsc(MJ); t = (await mammoth.extractRawText({ arrayBuffer: buf })).value
        try { const html = (await mammoth.convertToHtml({ arrayBuffer: buf })).value; const doc = new DOMParser().parseFromString(html, 'text/html'); const rows = [...doc.querySelectorAll('tr')].map((tr) => '| ' + [...tr.children].map((c) => c.textContent.trim()).join(' | ') + ' |'); const links = [...doc.querySelectorAll('a[href]')].map((a) => a.textContent.trim() + ' ' + a.href); if (rows.length) t += '\n\n' + rows.join('\n'); if (links.length) t += '\n\n' + links.join('\n') } catch (e) {}
      } else if (/\.pdf$/.test(n)) t = await fqPdfText(buf)
      else if (/\.xlsx?$/.test(n)) {
        if (!window.XLSX) await new Promise((res, rej) => { const sc = document.createElement('script'); sc.src = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js'; sc.onload = res; sc.onerror = rej; document.head.appendChild(sc) })
        const wb = XLSX.read(buf, { type: 'array' }); t = wb.SheetNames.map((sn) => XLSX.utils.sheet_to_csv(wb.Sheets[sn], { FS: ' | ' }).split('\n').map((l) => '| ' + l + ' |').join('\n')).join('\n')
      } else if (/\.html?$/.test(n)) {
        const doc = new DOMParser().parseFromString(new TextDecoder().decode(buf), 'text/html')
        doc.querySelectorAll('a[href]').forEach((a) => { a.textContent = a.textContent + ' ' + a.href })
        doc.querySelectorAll('tr').forEach((tr) => { tr.textContent = '| ' + [...tr.children].map((c) => c.textContent.trim()).join(' | ') + ' |\n' })
        t = doc.body.textContent
      } else { t = new TextDecoder().decode(buf); if (/\.rtf$/.test(n)) t = t.replace(/\\par[d]?/g, '\n').replace(/\\[a-z]+-?\d* ?|[{}]/g, '') }
      RD.text = (RD.text ? RD.text + '\n\n' : '') + t; RD.busy = ''; inp.value = ''; U.rdOpen = true; redraw(); await rdRead()
    } catch (e) { RD.busy = ''; RD.err = 'Could not read that file: ' + (e.message || e); redraw() }
  }
  async function rdAi(items, text) {
    let eng = null; try { eng = await apiCall({ op: 'engines' }) } catch (e) {}
    if (eng && eng.real) {
      try { const d = await apiCall({ op: 'agent', sys: RREAD.aiPrompt(items, text.slice(0, 40000), false), msgs: [{ role: 'user', text: 'Read the report above and answer with the JSON only.' }], tools: [] }); if (d && d.ok !== false && d.text) return RREAD.aiParse(d.text, items) } catch (e) {}
    }
    const head = RREAD.aiPrompt(items, '', true), room = Math.max(500, 1950 - head.length), parts = RREAD.chunks(text, room).slice(0, 12), out = []
    for (let i = 0; i < parts.length; i++) { RD.busy = 'AI is reading (' + (i + 1) + ' of ' + parts.length + ')…'; redraw(); try { const d = await apiCall({ op: 'ask', prompt: head + parts[i] }, null, { retry: 0 }); out.push(...RREAD.aiParse(d && d.answer, items)) } catch (e) {} }
    return out
  }
  async function rdRead() {
    const box = document.getElementById('acc_rd'); if (box) RD.text = box.value
    if (!RD.text.trim()) return alert('Paste the report first, or upload a file.')
    const items = readerItems(); RD.err = ''
    let res = RREAD.read(RD.text, items)
    if (RD.ai) { RD.busy = 'AI is reading…'; redraw(); try { const ai = await rdAi(items, RD.text); res = RREAD.merge(res, ai) } catch (e) { RD.err = 'The AI could not read it this time (' + (e.message || e) + '). The built-in reader\'s answer is shown.' } }
    const byKey = {}; items.forEach((x) => { byKey[x.key] = x })
    res.rows.forEach((r) => { const it = U.items.find((y) => y.id === r.key) || {}; if (byKey[r.key]) byKey[r.key].pieceOk = !!it.piece_id; r.act = defAct(r, byKey[r.key]); r.on = r.act !== 'none' })
    RD.rows = res.rows; RD.loose = res.loose; RD.busy = ''; U.rdOpen = true; redraw()
  }
  function rdSet(i, k, v) { const r = RD.rows && RD.rows[i]; if (!r) return; r[k] = v; if (k === 'url' && v && r.act === 'none') { r.act = 'link'; r.on = true; redraw() } if (k !== 'url') redraw() }
  async function rdApply() {
    const todo = (RD.rows || []).filter((r) => r.on !== false && r.act !== 'none'); if (!todo.length) return alert('Nothing ticked to apply.')
    if (!confirm('Apply ' + todo.length + ' change' + (todo.length === 1 ? '' : 's') + ' to today\'s plan?\n\n' + todo.map((r) => '#' + r.pos + ' ' + r.label + ': ' + RD_ACT[r.act]).join('\n').slice(0, 1500))) return
    RD.busy = 'Applying…'; redraw()
    const bad = []; let ok = 0
    for (const r of todo) {
      const it = U.items.find((y) => y.id === r.key); if (!it) continue
      try {
        const url = r.url ? (typeof fullLink === 'function' ? fullLink(r.url) : r.url) : ''
        const pc = it.piece_id && piecesById()[it.piece_id]
        if (r.act === 'link') { if (!url) { bad.push('#' + r.pos + ': no link to save'); continue } const x = await sb.rpc('submit_link', { pid: it.piece_id, u: url }); if (x.error) throw x.error }
        else if (r.act === 'deleted') { if (url && !(pc && pc.url)) await sb.rpc('submit_link', { pid: it.piece_id, u: url }); const x = await sb.rpc('piece_mark_deleted', { pid: it.piece_id, note: r.note ? r.note.slice(0, 200) : null }); if (x.error) throw x.error; await sb.from('acc_items').update({ status: 'deleted' }).eq('id', it.id) }
        else if (r.act === 'fix') { const x = it.piece_id ? await sb.rpc('piece_flag', { pid: it.piece_id, note: (r.note || 'Needs changes').slice(0, 300) }) : it.draft_id ? await sb.rpc('draft_flag', { did: it.draft_id, note: (r.note || 'Needs changes').slice(0, 300) }) : { error: { message: 'no draft to send back' } }; if (x.error) throw x.error; await skipIn(it.id, true) }
        else if (r.act === 'skip') await skipIn(it.id, true)
        ok++
      } catch (e) { bad.push('#' + r.pos + ': ' + (e.message || e)) }
    }
    try { await sb.rpc('acc_tick') } catch (e) {} try { if (typeof load === 'function') await load() } catch (e) {}
    RD.busy = ''; RD.rows = null; RD.text = ''; RD.loose = []; U.rdOpen = false; await loadAll(true); redraw(); toast(ok + ' change' + (ok === 1 ? '' : 's') + ' applied')
    if (bad.length) alert('Some changes were not made:\n\n' + bad.join('\n').slice(0, 1500))
  }
  /* swap: another piece of work of the same brand and type that is not in the plan yet */
  async function swapItem(id) {
    const it = U.items.find((x) => x.id === id); if (!it || !U.data) return
    const used = new Set(U.items.map((x) => x.piece_id || x.draft_id + ':' + x.src_sort)), D = U.data
    const tm = A.taskMap(D.tasks, D.pieces), us = A.order(A.units({ brandId: it.brand_id, tasks: D.tasks, pieces: D.pieces, drafts: D.drafts, tm }))
    const type = it.type === 'post_comment' && it.parent_pos ? null : it.type
    const cand = us.find((u) => u.type === type && !used.has(u.piece_id || u.draft_id + ':0'))
    if (!cand) return alert(type ? 'There is no other ' + A.TONE[type] + ' ready for ' + bName(it.brand_id) + '. Add more work (Find posts → Write a batch) or import it.' : 'A comment under one of today\'s posts cannot be swapped on its own. Swap or remove its post instead.')
    const tg = tmap()[it.brand_id] || {}, cmax = Math.max(+tg.cpp_min || 0, +tg.cpp_max || 0)
    if (cand.type === 'post') cand.plannedComs = cand.coms.slice(0, cmax || cand.coms.length)
    const mk = (extra) => A.toItem(Object.assign({ pos: 0, part: 1, at: it.at, brand_id: it.brand_id, unit: cand, type: cand.type, step: cand.type === 'post' ? 1 : 0 }, extra), it.code, {})
    const fresh = [mk({ pos: 90001 })]
    ;(cand.plannedComs || []).forEach((c, k) => fresh.push(mk({ pos: 90002 + k, type: 'post_comment', step: 2, com: c, parent_pos: 90001 })))
    const kids = it.type === 'post' ? U.items.filter((x) => x.parent_pos === it.pos) : [], gone = [it].concat(kids)
    const r = await sb.from('acc_items').delete().in('id', gone.map((x) => x.id)); if (r.error) return alert(r.error.message)
    const at = U.items.indexOf(it); U.items = U.items.filter((x) => !gone.includes(x))
    const rows = fresh.map((x) => Object.assign(toRow(x), { plan_id: U.plan.id, day: U.plan.day, status: 'planned' }))
    rows.forEach((x) => { delete x.id })
    const ins = await sb.from('acc_items').insert(rows).select(); if (ins.error) { alert(ins.error.message); await loadPlan(); return redraw() }
    const made = (ins.data || []).map(fromRow).sort((a, b) => a.pos - b.pos)
    // the post goes where the old item was; its comments follow two places later each
    U.items.splice(at, 0, made[0]); made.slice(1).forEach((m, k) => U.items.splice(Math.min(U.items.length, at + 2 * (k + 1)), 0, m))
    await saveOrder()
  }
  async function pushToday() {
    if (!U.plan) return alert('There is no plan for today yet. Press "Make today\'s plan" first.')
    const again = U.plan.status === 'pushed', newer = U.items.filter((x) => x.status === 'planned')
    if (again && !newer.length) return alert('Already pushed today. Nothing new to push.')
    if (again) { const nd2 = new Set(newer.filter((x) => x.draft_id && !x.task_id).map((x) => x.draft_id)).size
      if (!confirm('Push the new plan to the team?\n\n' + newer.length + ' new item' + (newer.length === 1 ? '' : 's') + (nd2 ? '; ' + nd2 + ' approved draft(s) become brand tasks now' : '') + '. What was pushed before stays as it is.')) return
      const r2 = await sb.rpc('acc_push', { p_plan: U.plan.id }); if (r2.error) return alert('Could not push: ' + r2.error.message)
      U.msg = 'New plan pushed. Press Copy plan ' + lastB() + ' to share only the new tasks.'
      try { if (typeof load === 'function') await load() } catch (e) {}
      await loadAll(true); await loadPlan(); redraw(); return true }
    const nd = new Set(U.items.filter((x) => x.draft_id && !x.task_id).map((x) => x.draft_id)).size
    if (!confirm('Push today\'s work to the team?\n\n' + U.items.length + ' items' + (nd ? '; ' + nd + ' approved draft(s) become brand tasks now (like "Push to brand tasks")' : '') + '. They are not planned twice. Links that come in tick the items off by themselves.')) return
    const r = await sb.rpc('acc_push', { p_plan: U.plan.id }); if (r.error) return alert('Could not push: ' + r.error.message)
    U.msg = 'Pushed. ' + (r.data && r.data.new_tasks ? r.data.new_tasks + ' draft(s) became brand tasks. ' : '') + 'Share the plan with the team (Copy or Download).'
    try { if (typeof load === 'function') await load() } catch (e) {}
    await loadAll(true); popup(); try { if (typeof bellLoad === 'function') bellLoad() } catch (e) {}
    redraw()
  }
  const mnuAcc = (label, btns) => { const b = btns.filter(Boolean); return b.length ? '<details class="acc-mnu"><summary class="btn">' + label + '</summary><div>' + b.join('') + '</div></details>' : '' }
  async function dismiss() {
    if (!U.plan || !confirm('Dismiss today\'s plan?\n\nNo plan today and no more reminders today. The tasks stay in the brands. Tomorrow\'s plan comes as usual. You can still make a new plan today.')) return
    const sm = Object.assign({}, U.plan.summary || {}, { dismissed: new Date().toISOString(), dismissed_by: (me && me.name) || '' })
    const r = await sb.from('acc_plans').update({ status: 'closed', summary: sm, snooze_until: null }).eq('id', U.plan.id); if (r.error) return alert(r.error.message)
    try { await sb.rpc('rm_alert_ok', { p_key: 'acc_push' }) } catch (e) {}
    await loadPlan(); popup(); U.msg = 'Today\'s plan was dismissed. No reminders today.'; redraw()
  }
  async function trashPlan(noNew) {
    if (!U.plan) return
    const pushed = U.plan.status === 'pushed'
    if (!confirm((noNew ? 'Trash today\'s plan?' : 'Trash today\'s plan and make a new one now?') + '\n\nOnly the plan goes. Tasks stay in the brands' + (pushed ? ' (work already pushed stays pushed and keeps counting when it goes live)' : '') + '.' + (noNew ? ' Without a plan the hourly planner would make one again, so this marks today as "no plan".' : ''))) return
    if (noNew) { const sm = Object.assign({}, U.plan.summary || {}, { dismissed: new Date().toISOString(), dismissed_by: (me && me.name) || '' }); await sb.from('acc_items').delete().eq('plan_id', U.plan.id); const r = await sb.from('acc_plans').update({ status: 'closed', n_items: 0, summary: sm }).eq('id', U.plan.id); if (r.error) return alert(r.error.message); try { await sb.rpc('rm_alert_ok', { p_key: 'acc_push' }) } catch (e) {} await loadPlan(); popup(); U.msg = 'Today\'s plan was trashed. No plan today.'; return redraw() }
    const r = await sb.from('acc_plans').delete().eq('id', U.plan.id); if (r.error) return alert('Could not trash the plan: ' + r.error.message)
    U.plan = null; U.items = []; await makePlan(true)
  }
  async function arrangePlan(how) {
    if (!how || !U.plan) return
    U.items = A.arrange(U.items, how, set()); await saveOrder(); const e = document.getElementById('acc_arr'); if (e) e.value = ''
    toast('Plan arranged: ' + A.ARRANGE[how])
  }
  async function saveEdit(id) {
    const it = U.items.find((x) => x.id === id); if (!it) return
    const body = (document.getElementById('acce_body') || {}).value, title = (document.getElementById('acce_title') || {}).value
    const up = { body: String(body || '') }; if (it.type === 'post') up.title = String(title || '')
    const r = await sb.from('acc_items').update(up).eq('id', id); if (r.error) return alert(r.error.message)
    // the same text in the task (or the approved draft), so the team publishes what the plan says
    let warn = ''
    if (it.piece_id) { const pu = it.type === 'post' ? { body: up.body, ptitle: up.title } : { body: up.body }; const x = await sb.from('pieces').update(pu).eq('id', it.piece_id).is('url', null); if (x.error) warn = x.error.message }
    else if (it.draft_id) {
      const d = await sb.from('reddit_drafts').select('id,kind,comments,first_comment').eq('id', it.draft_id).maybeSingle()
      if (d.data) { let du
        if (it.type === 'post') du = { title: up.title, body: up.body }
        else if (it.type === 'post_comment') { const cs = A.comsOf(d.data); cs[(it.src_sort || 1) - 1] = up.body; du = { comments: cs, first_comment: cs[0] || '' } }
        else du = { body: up.body }
        const x = await sb.from('reddit_drafts').update(Object.assign(du, { updated_at: new Date().toISOString() })).eq('id', it.draft_id); if (x.error) warn = x.error.message }
    }
    Object.assign(it, up); U.ed = null
    try { if (typeof load === 'function') await load() } catch (e) {}
    toast(warn ? 'Saved in the plan; the task could not be changed: ' + warn : 'Saved in the plan and the task'); redraw()
  }
  async function snooze() {
    if (!U.plan) return; const until = A.snoozeUntil(Date.now(), 60)
    const r = await sb.from('acc_plans').update({ snooze_until: until }).eq('id', U.plan.id); if (r.error) return alert(r.error.message)
    U.plan.snooze_until = until; popup(); toast('Snoozed for 1 hour. It comes back after that.')
  }

  /* ---------- targets and settings ---------- */
  /* where a target starts counting: the brand's own count, the last client report, or a date */
  function startOf(b, mode, t) {
    const rd = (typeof roundOf === 'function' && roundOf(b.id)) || null, fromR = rd && rd.from ? A.dayOf(Date.parse(rd.from)) : ''
    const cr = ((ST.bmap && ST.bmap[b.id]) || b).created_at
    if (mode === 'brand') return { d: fromR || (cr ? A.dayOf(Date.parse(cr)) : ''), why: fromR ? 'counting since ' + fdd(fromR) + ' (from "Start counting again" on the brand page)' : 'the brand has never restarted its count, so from when the brand was added' }
    if (mode === 'report') { const lr = (U.lastRep || {})[b.id]; if (lr === undefined) { loadLastRep(b); return { d: '', why: 'looking up the last report…' } } return lr ? { d: A.dayOf(Date.parse(lr)), why: 'the last client report, made ' + fdd(A.dayOf(Date.parse(lr))) } : { d: fromR || '', why: 'no report made yet, so it follows the brand\'s own count' } }
    return { d: (t && (t.start_fixed !== undefined ? t.start_fixed : t.start_on)) || '', why: '' }
  }
  const fdd = (d) => { try { return new Date(d + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) } catch (e) { return d } }
  async function loadLastRep(b) { U.lastRep = U.lastRep || {}; if (U.lastRep[b.id] !== undefined) return; U.lastRep[b.id] = null; try { const r = await sb.from('report_jobs').select('created_at').eq('brand_name', b.name).order('created_at', { ascending: false }).limit(1); U.lastRep[b.id] = (r.data && r.data[0] && r.data[0].created_at) || '' } catch (e) { U.lastRep[b.id] = '' } redraw() }
  function startHtml(b, t, per) {
    const mode = U.smode != null && U.tg === b.id ? U.smode : (t.start_mode || 'brand'), so = startOf(b, mode, t)
    const opt = (k, l) => '<option value="' + k + '"' + (mode === k ? ' selected' : '') + '>' + l + '</option>'
    return '<div class="acc-num acc-start"><span class="acc-lb">Count from' + (per === 'total' ? '' : ' <i>optional</i>') + '</span>'
      + '<select id="acct_start_mode" onchange="ACU.smChange(this.value)">' + opt('brand', 'The brand\'s own count (follows Start counting again)') + opt('report', 'The day of the last client report') + opt('date', 'A date I choose') + '</select>'
      + (mode === 'date' ? '<input id="acct_start_on" type="date" value="' + h(so.d) + '" aria-label="Start date">' : '<input id="acct_start_on" type="date" value="' + h(so.d) + '" disabled aria-label="Start date (automatic)">')
      + (so.why ? '<span class="s">' + (so.d ? 'Starts ' + fdd(so.d) + ': ' + h(so.why) : h(so.why.charAt(0).toUpperCase() + so.why.slice(1))) + '. It moves by itself when that changes.</span>' : '<span class="s">Work published from this day counts toward the target.</span>') + '</div>'
  }
  async function saveTarget(bid) {
    const g = (k) => document.getElementById('acct_' + k), n = (k) => Math.max(0, Math.round(+((g(k) || {}).value || 0)))
    const days = [...document.querySelectorAll('.acc-day input:checked')].map((x) => +x.value)
    // problems are shown next to their field; nothing typed is lost
    const err = (id, msg) => { const e = document.getElementById(id); if (e) { e.textContent = msg || ''; e.hidden = !msg } return !!msg }
    const bad = [err('acct_days_err', days.length ? '' : 'Tick at least one working day.'), err('acct_cpp_err', n('cpp_max') < n('cpp_min') ? '"At most" cannot be lower than "at least".' : '')]
    if (bad.some(Boolean)) { const f = document.querySelector('.acc-err:not([hidden])'); if (f) f.scrollIntoView({ block: 'center', behavior: 'smooth' }); return }
    const btn = document.getElementById('acct_save'); if (btn) { btn.disabled = true; btn.textContent = 'Saving…' }
    const cmin = n('cpp_min'), cmax = Math.max(cmin, n('cpp_max'))
    const period = (g('period') || {}).value || 'week', smode = (g('start_mode') || {}).value || 'date'; let st0 = g('start_on').value || null, en0 = g('end_on').value || null
    const tOld = tmap()[bid] || {}; if (smode !== 'date') st0 = (tOld.start_fixed !== undefined ? tOld.start_fixed : tOld.start_on) || st0
    if (period === 'total' && !en0) { st0 = st0 || today(); en0 = A.addDays(st0, 29); toast('A total needs an end date: set to 30 days (' + st0 + ' to ' + en0 + '). Change it any time.') }
    const row = { brand_id: bid, period, on: g('on').checked, code: (g('code').value || '').trim().toUpperCase().slice(0, 8) || null, posts: n('posts'), cpp_min: cmin, cpp_max: cmax, comments: n('comments'), replies: n('replies'),
      week_start: +g('week_start').value, days: days.length ? days : [1, 2, 3, 4, 5, 6], start_on: st0, start_mode: smode, end_on: en0, buffer: g('buffer').value === '' ? null : n('buffer'), updated_at: new Date().toISOString(), updated_by: me.id }
    const r = await sb.from('acc_targets').upsert(row); if (r.error) { if (btn) { btn.disabled = false; btn.textContent = 'Save targets' } return alert('Could not save the targets: ' + r.error.message) }
    U.tg = null; U.smode = null; await loadAll(true); toast('Targets saved'); redraw()
  }
  async function saveSettings() {
    const g = (k) => (document.getElementById('accs_' + k) || {}).value
    const ct = !!(document.getElementById('accs_client_targets') || {}).checked
    const am = !!(document.getElementById('accs_alerts_managers') || {}).checked
    const vals = { client_targets: ct, alerts_managers: am, gap_min: +g('gap_min'), gap_max: +g('gap_max'), warm_min: +g('warm_min'), warm_max: +g('warm_max'), buffer: +g('buffer'), part: +g('part'), start: g('start'), cap_per_person: +g('cap_per_person'), team_cap: +g('team_cap') || 0, owner: g('owner') || 'Elvis' }
    // problems are shown next to their field; nothing typed is lost
    const err = (id, msg) => { const e = document.getElementById(id); if (e) { e.textContent = msg || ''; e.hidden = !msg } return !!msg }
    const bad = [err('accs_gap_err', +g('gap_max') < +g('gap_min') ? '"At most" cannot be lower than "at least".' : ''), err('accs_warm_err', +g('warm_max') < +g('warm_min') ? '"At most" cannot be lower than "at least".' : '')]
    if (bad.some(Boolean)) { const f = document.querySelector('#acc_set .acc-err:not([hidden])'); if (f) f.scrollIntoView({ block: 'center', behavior: 'smooth' }); return }
    const btn = document.getElementById('accs_save'); if (btn) { btn.disabled = true; btn.textContent = 'Saving…' }
    const s = A.settings(vals); Object.keys(vals).forEach((k) => { if (k !== 'client_targets' && k !== 'alerts_managers') vals[k] = s[k] })
    const r = await sb.from('acc_settings').upsert(Object.keys(vals).map((k) => ({ k, v: vals[k], updated_at: new Date().toISOString() }))); if (r.error) { if (btn) { btn.disabled = false; btn.textContent = 'Save settings' } return alert('Could not save the settings: ' + r.error.message) }
    U.setOpen = false; await loadAll(true); toast('Settings saved' + (s.gap_min !== +g('gap_min') ? ' (gaps are never under 10 minutes)' : '')); redraw()
  }
  /* Tell the planner */
  async function addRule(text) {
    text = String(text == null ? (document.getElementById('acc_rule') || {}).value || '' : text).trim(); if (!text) return null
    if (!U.data) await loadAll()
    const brands = (U.data.brands || []).map((b) => Object.assign({}, b, { code: (tmap()[b.id] || {}).code })), r = A.parseRule(text, brands, today())
    const rules = ((U.data.settings || {}).rules || []).filter((x) => !x.until || x.until >= today()).concat([Object.assign(r, { id: 'r' + Date.now(), by: (me && me.name) || '' })])
    const w = await sb.from('acc_settings').upsert({ k: 'rules', v: rules, updated_at: new Date().toISOString() }); if (w.error) { alert(w.error.message); return null }
    const el = document.getElementById('acc_rule'); if (el) el.value = ''
    await loadAll(true)
    U.msg = 'Got it: ' + A.ruleText(r) + '.' + (r.kind === 'note' ? ' I could not turn this into a rule, so it is printed at the top of the plan for the team.' : '') + (U.plan && U.plan.status === 'ready' ? ' Press "Make today\'s plan again" to apply it now.' : '')
    redraw(); return r
  }
  async function dropRule(id) {
    const rules = ((U.data.settings || {}).rules || []).filter((x) => x.id !== id)
    const w = await sb.from('acc_settings').upsert({ k: 'rules', v: rules, updated_at: new Date().toISOString() }); if (w.error) return alert(w.error.message)
    await loadAll(true); redraw()
  }

  /* ---------- the text, Word and PDF ---------- */
  /* plans of today: a new plan made after the first one (or added after the push) is its own batch; Copy and downloads give only the newest */
  const bOf = (x) => x.batch || 1
  const lastB = () => Math.max(1, ...U.items.map(bOf))
  const curItems = () => { const b = lastB(); return U.all ? U.items : U.items.filter((x) => bOf(x) === b) }
  function planTitle() { const b = lastB(), xs = curItems(); return "Today's work — " + new Date(Date.parse(today() + 'T12:00:00Z')).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) + (b > 1 && !U.all ? ' — plan ' + b : '') + ' (' + xs.length + ' items)' }
  function itemsAll() { return U.items.map((x) => Object.assign({}, x, { code: x.code || A.brandCode(bName(x.brand_id)), brand_name: bName(x.brand_id) })) }
  function itemsLabelled() { const ids = new Set(curItems().map((x) => x.id)); return itemsAll().filter((x) => ids.has(x.id)) }
  /* parts: at most set().part items, and the exact text Copy gives for a part (title, notes, PART line, items) at most PART_MAX characters */
  const PART_MAX = 5900
  function fitParts(save) {
    if (!U.items || !U.items.length) return
    const S = set(), L = itemsAll(), max = S.part || 10, old = U.items.map((x) => x.part)
    let part = 1, cur = [], first = 1, bb = L.length ? bOf(L[0]) : 1
    const len = (xs, p) => A.planText(xs, Object.assign({}, S, { notes: p === first ? notes() : [] }), planTitle() + ' — part ' + p).length
    L.forEach((x, i) => {
      x.part = part
      if (cur.length && bOf(x) !== bb) { part++; cur = []; x.part = part; first = part; bb = bOf(x) }
      else if (cur.length && (cur.length >= max || len(cur.concat([x]), part) > PART_MAX)) { part++; cur = []; x.part = part }
      cur.push(x); U.items[i].part = x.part
    })
    const ch = U.items.filter((x, i) => x.part !== old[i] && x.id)
    if (save && ch.length && U.plan) Promise.all(ch.map((x) => sb.from('acc_items').update({ part: x.part }).eq('id', x.id))).catch(() => {})
  }
  const notes = () => ((U.plan && U.plan.summary && U.plan.summary.notes) || (U.res && U.res.notes) || [])
  const text = () => A.planText(itemsLabelled(), Object.assign({}, set(), { notes: notes() }), planTitle())
  function dl(fmt) {
    if (!U.items.length) return alert('There is no plan to download yet.')
    const name = 'todays-work-' + today()
    if (fmt === 'txt') return fsave(name + '.txt', text(), 'text/plain')
    if (fmt === 'doc') {
      const body = text().split('\n').map((l) => /^PART \d/.test(l) ? '<h2>' + h(l) + '</h2>' : /^\d+\. /.test(l) ? '<p><b>' + h(l) + '</b></p>' : /^NOTES FROM/.test(l) || l === planTitle() ? '<h1>' + h(l) + '</h1>' : l ? '<p>' + h(l) + '</p>' : '').join('')
      return fsave(name + '.doc', '<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"><head><meta charset="utf-8"><style>body{font-family:Calibri,Arial;font-size:11pt}h1{font-size:16pt}h2{font-size:13pt;color:#C2410C;margin-top:18pt}p{margin:0 0 4pt}</style></head><body>' + body + '</body></html>', 'application/msword')
    }
    if (fmt === 'pdf') return pdf(name)
  }
  function loadScript(src) { return new Promise((ok, no) => { if (document.querySelector('script[src="' + src + '"]')) return ok(); const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => no(new Error('Could not load the PDF maker. Check the internet connection.')); document.head.appendChild(s) }) }
  async function pdf(name) {
    try { await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js') } catch (e) { return alert(e.message) }
    const doc = new window.jspdf.jsPDF({ unit: 'pt', format: 'a4' }), W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), M = 40
    let y = M
    const put = (l, o) => { doc.setFont('helvetica', o.b ? 'bold' : 'normal'); doc.setFontSize(o.s || 10); if (o.c) doc.setTextColor(...o.c); else doc.setTextColor(20, 30, 32)
      const ls = doc.splitTextToSize(l.replace(/[^\x00-\xFF—–→•]/g, '?').replace(/[—–]/g, '-').replace(/→/g, '->').replace(/•/g, '-'), W - 2 * M)
      ls.forEach((x) => { if (y > H - M) { doc.addPage(); y = M } doc.text(x, M, y); y += (o.s || 10) * 1.35 }) }
    text().split('\n').forEach((l) => { if (!l) { y += 5; return } if (/^PART \d/.test(l)) { y += 6; put(l, { b: 1, s: 12, c: [194, 65, 12] }) } else if (/^\d+\. /.test(l)) put(l, { b: 1 }); else if (l === planTitle()) put(l, { b: 1, s: 15 }); else put(l, {}) })
    doc.save(name + '.pdf')
  }

  /* ---------- the page ---------- */
  const dot = (s) => '<i class="acc-dot acc-' + (s || 'none') + '" aria-hidden="true"></i>'
  const SLBL = { green: 'On track', yellow: 'At risk', red: 'Behind', none: 'No targets' }
  function view() {
    if (!staff()) return '<div class="cb">Only admins and managers can open the Accountability partner.</div>'
    // work done on the brand pages (by you or the team) shows here: fresh data when the page opens, then every minute while it is open
    if (U.data && Date.now() - (U.lastSync || 0) > 60000 && !U.syncing) { U.lastSync = Date.now(); U.syncing = true; (async () => { try { await sb.rpc('acc_tick') } catch (e) {} try { if (typeof load === 'function') await load() } catch (e) {} try { await loadAll(true); await syncWho() } catch (e) {} U.syncing = false; if (ST.tab === 'acc' && !(document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName))) redraw() })() }
    if (!U.data && !U.err) { loadAll().then(() => { autoPlan(); redraw() }); return '<h1>Accountability partner</h1><div class="cb">Loading this week\'s numbers…</div>' }
    if (U.err && !U.data) return '<h1>Accountability partner</h1><div class="warn">' + h(U.err) + ' <button onclick="ACU.reload()">Try again</button></div>'
    const r = U.res || { brands: [], short: [], items: [], capacity: { total: 0, rows: [] }, learned: { sub: {} } }, p = U.plan, s = set()
    const nB = new Set(U.items.map((x) => x.brand_id)).size
    let o = '<div class="row" style="align-items:center"><h1 style="margin:0">Accountability partner</h1><span style="flex:1"></span><button onclick="ACU.reload()">Refresh</button>' + (admin() ? '<button class="' + (U.setOpen ? 'p' : '') + '" onclick="ACU.setOpen=!ACU.setOpen;draw()">Settings</button>' : '') + '</div>'
    o += '<p class="s" style="margin:4px 0 0">Makes sure every live brand hits its weekly targets: plans each day across brands, spaces the work out, ticks off what really went live and nags until the work is pushed.</p>'
    if (U.msg) o += '<div class="acc-msg" role="status">' + h(U.msg) + ' <button class="sm" onclick="ACU.msg=\'\';draw()">OK</button></div>'
    if (U.setOpen && admin()) o += settingsHtml(s)
    // push banner
    { const nw = p && p.status === 'pushed' ? U.items.filter((x) => x.status === 'planned') : []
      if (nw.length) o += '<div class="acc-push"><div><b>New plan ' + lastB() + ': ' + nw.length + ' item' + (nw.length === 1 ? '' : 's') + ' not pushed yet.</b> Push them to the team, then Copy plan ' + lastB() + ' to share only these.</div><button class="p" onclick="ACU.push()">Push the new plan</button></div>' }
    if (p && p.status === 'ready' && U.items.length) o += '<div class="acc-push"><div><b>Today\'s work is ready: ' + U.items.length + ' item' + (U.items.length === 1 ? '' : 's') + ' across ' + nB + ' brand' + (nB === 1 ? '' : 's') + '.</b> Check it below, share it with the team, then press the button.</div><button class="p" onclick="ACU.push()">I\'ve pushed today\'s work</button></div>'
    // act now and today's progress
    const prog = U.items.length ? A.progress(itemsLabelled(), piecesById(), Date.now(), s) : null
    const act = A.actNow({ plan: p, items: itemsLabelled(), prog, res: r, now: Date.now(), set: s })
    if (act.length) o += '<div class="cb acc-act"><b>Act now</b>' + act.map((x) => '<div class="acc-al acc-al-' + x.level + '">' + h(x.text) + '</div>').join('') + '</div>'
    if (prog) o += progHtml(prog)
    // daily plan settings: easy to find, saved for everyone
    o += planSetCard()
    o += pastHtml()
    // status lights
    const rows = r.brands
    o += '<div class="cb"><div class="row" style="margin:0;align-items:center"><b>Targets now</b><span class="s">' + (rows[0] && rows[0].week ? 'week of ' + fmtD(A.weekOf(today(), 1).start) + ' · brands with monthly or total targets show their own period' : '') + '</span></div>'
    if (!rows.length) o += '<p class="s">No live brands right now. Paused brands and brands in the Trash are never planned.</p>'
    o += '<div class="acc-lights">' + rows.map((b) => '<div class="acc-light acc-b-' + (b.none ? 'none' : b.status) + '">' + dot(b.none ? 'none' : b.status) + '<div style="flex:1;min-width:0"><div><b>' + h(b.brand.name) + '</b> <span class="s">' + h(b.code || '') + (b.period && b.period !== 'week' ? ' · ' + (b.period === 'month' ? 'monthly' : 'campaign total') : '') + ' · ' + (b.skipped ? 'skipped today (Tell the planner)' : SLBL[b.none ? 'none' : b.status]) + '</span></div><div class="s">' + h(b.reason) + '</div></div><button class="sm" onclick="ACU.editT(\'' + b.brand.id + '\')">' + (b.none ? 'Set targets' : 'Targets') + '</button></div>').join('') + '</div>'
    try { const wl = workLeft(); if (wl.length) o += '<div class="acc-wl"><b>Ready work lasts</b> ' + wl.map((x) => '<span class="chip ' + (x.days < 2 ? 'bad' : x.days < 4 ? 'todo' : 'ok') + '" title="' + x.ready + ' items ready, about ' + x.per + ' needed a day">' + h(x.name) + ': ' + (x.days ? x.days + ' day' + (x.days === 1 ? '' : 's') : 'under a day') + '</span>').join(' ') + '</div>' } catch (e) {}
    if (U.tg) o += targetHtml(U.tg)
    o += gauges(rows) + weekTable(rows) + '</div>'
    // loud alerts
    const al = alertsOk() ? A.alerts(r, { plan: p }).filter((a) => a.key !== 'acc_push') : []
    if (al.length) o += '<div class="cb"><b>Needs your attention</b>' + al.map((a) => '<div class="acc-al acc-al-' + a.level + '"><b>' + h(a.title) + '</b><div>' + h(a.detail) + '</div>' + (/^acc_short_/.test(a.key) ? '<button class="sm" onclick="ST.tab=\'find\';draw()">Open Reddit work</button>' : '') + '</div>').join('') + '</div>'
    // tell the planner
    o += rulesHtml()
    // today's plan
    o += planHtml(p, r)
    o += reportsHtml() + learnHtml(r) + historyHtml()
    return o
  }
  function progHtml(g) {
    const seg = (n, c, l) => (n ? '<i style="flex:' + n + ';background:' + c + '" title="' + l + ': ' + n + '"></i>' : '')
    return '<div class="cb"><div class="row" style="margin:0;align-items:center"><b>Today\'s progress</b><span class="s">' + g.pct + '% published · checked by the link checker every few minutes</span><span style="flex:1"></span><button class="sm" onclick="ACU.reload()">Check now</button></div>'
      + '<div class="acc-bar">' + seg(g.live, '#1E8A5E', 'Live') + seg(g.published, '#1E6F78', 'Being confirmed') + seg(g.deleted, '#C23B4E', 'Deleted') + seg(g.open, '#BAC6C3', 'Still to publish') + seg(g.moved, '#E0A100', 'Moved to tomorrow') + '</div>'
      + '<div class="s"><b>' + g.live + '</b> live · <b>' + g.published + '</b> being confirmed · <b>' + g.deleted + '</b> deleted · <b>' + g.open + '</b> still to publish' + (g.late.length ? ' (<span class="acc-red">' + g.late.length + ' late</span>)' : '') + (g.moved ? ' · ' + g.moved + ' moved to tomorrow' : '') + ' — of ' + g.total + '</div>'
      + '<div class="acc-pb">' + Object.keys(g.byBrand).map((b) => { const x = g.byBrand[b]; return '<span><b>' + h(bName(b)) + '</b> ' + (x.live + x.published) + '/' + x.total + (x.deleted ? ' · ' + x.deleted + ' deleted' : '') + '</span>' }).join('') + '</div></div>'
  }
  const fmtD = (d) => new Date(Date.parse(d + 'T12:00:00Z')).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
  /* the picture of the week: per brand (and all brands) done / being confirmed / still to do / buffer, with a marker for where we should be today */
  function bar(q, label, sub, big) {
    const bt = Math.max(1, q.bt), w = (n) => Math.max(0, Math.min(100, (n / bt) * 100)), done = Math.min(q.live, bt), pend = Math.min(q.pending, bt - done), todo = Math.max(0, q.target - done - pend), buf = Math.max(0, bt - Math.max(q.target, done + pend))
    const exp = q.expected, pct = q.target ? Math.round((q.live / q.target) * 100) : 0
    return '<div class="acc-g' + (big ? ' acc-g-big' : '') + '"><div class="acc-g-h"><span>' + label + '</span><span class="s">' + (sub || '') + '</span><b>' + q.live + ' / ' + q.target + (pct ? ' · ' + pct + '%' : '') + '</b></div>'
      + '<div class="acc-g-bar" role="img" aria-label="' + h(String(label).replace(/<[^>]+>/g, '')) + ': ' + q.live + ' done of ' + q.target + ', ' + q.pending + ' being confirmed, ' + q.leftTarget + ' left">'
      + '<i class="g-done" style="width:' + w(done) + '%"></i><i class="g-pend" style="width:' + w(pend) + '%"></i><i class="g-todo" style="width:' + w(todo) + '%"></i><i class="g-buf" style="width:' + w(buf) + '%"></i>'
      + (exp ? '<em class="g-exp" style="left:' + w(exp) + '%" title="Where we should be by today: ' + exp + '"></em>' : '') + '<em class="g-tgt" style="left:' + w(q.target) + '%" title="Target ' + q.target + '"></em></div>'
      + '<div class="acc-g-f s">' + q.leftTarget + ' left' + (q.daysLeft ? ' · ' + q.daysLeft + ' working day' + (q.daysLeft === 1 ? '' : 's') + ' left · needs ' + Math.ceil(q.leftTarget / q.daysLeft) + '/day' : '') + (q.deleted ? ' · <span class="acc-red">' + q.deleted + ' deleted</span>' : '') + (q.behind ? ' · <span class="acc-red">behind by ' + q.behind + '</span>' : q.live >= q.target ? ' · <b style="color:#1E8A5E">target met</b>' : ' · on pace') + '</div></div>'
  }
  function sumQ(list) { const o = { target: 0, bt: 0, live: 0, pending: 0, deleted: 0, leftTarget: 0, expected: 0, behind: 0, daysLeft: 0 }; list.forEach((q) => { ['target', 'bt', 'live', 'pending', 'deleted', 'leftTarget', 'expected', 'behind'].forEach((k) => { o[k] += q[k] || 0 }); o.daysLeft = Math.max(o.daysLeft, q.daysLeft || 0) }); return o }
  function gauges(rows) {
    const live = rows.filter((b) => !b.none); if (!live.length) return ''
    const all = sumQ([].concat(...live.map((b) => A.TYPES.map((k) => b.q[k]))))
    let o = '<div class="acc-gs">' + bar(all, '<b>All brands</b>', 'all work, each brand in its own period', true)
    o += '<div class="acc-g-grid">' + live.map((b) => { const ks = A.TYPES.filter((k) => b.q[k].target)
      return '<div class="acc-g-card">' + bar(sumQ(ks.map((k) => b.q[k])), dot(b.status) + '<b>' + h(b.brand.name) + '</b>', (b.week && b.week.label ? b.week.label + ' · ' : '') + 'buffer +' + b.buffer + '%') + ks.map((k) => bar(b.q[k], TL[k], '')).join('') + '</div>' }).join('') + '</div>'
    return o + '<div class="s acc-g-key"><i class="acc-sw" style="background:#1E8A5E"></i> done (live) <i class="acc-sw" style="background:#4FA3AC"></i> being confirmed <i class="acc-sw" style="background:#BAC6C3"></i> still to do <i class="acc-sw acc-sw-buf"></i> buffer (extra to cover removals) <i class="acc-sw" style="background:#0E2A2E;width:3px"></i> where we should be today</div></div>'
  }
  function weekTable(rows) {
    const live = rows.filter((b) => !b.none); if (!live.length) return '<p class="s" style="margin-top:10px">Set weekly targets for a brand to start planning (press <b>Set targets</b>).</p>'
    let t = '<details style="margin-top:12px"><summary class="s"><b>The numbers in a table</b></summary><div class="scrollx" style="margin-top:8px"><table class="et acc-t"><tr><th>Brand</th><th>Work</th><th class="n">Target</th><th class="n">With buffer</th><th class="n">Done (live)</th><th class="n">Confirming</th><th class="n">Deleted</th><th class="n">Left</th><th class="n">Today</th></tr>'
    live.forEach((b) => { A.TYPES.filter((k) => b.q[k].target).forEach((k, i, arr) => { const q = b.q[k]
      t += '<tr>' + (i === 0 ? '<td rowspan="' + arr.length + '">' + dot(b.status) + h(b.brand.name) + '<div class="s">buffer +' + b.buffer + '%</div></td>' : '') + '<td>' + TL[k] + (k === 'post_comment' ? ' <span class="s">(' + (((tmap()[b.brand.id] || {}).cpp_min) || 0) + '-' + (((tmap()[b.brand.id] || {}).cpp_max) || 0) + ' per post)</span>' : '') + '</td><td class="n">' + q.target + '</td><td class="n">' + q.bt + '</td><td class="n"><b>' + q.live + '</b></td><td class="n">' + q.pending + '</td><td class="n">' + (q.deleted ? '<span class="acc-red">' + q.deleted + '</span>' : 0) + '</td><td class="n">' + q.leftTarget + (q.left > q.leftTarget ? ' <span class="s">(' + q.left + ' with buffer)</span>' : '') + '</td><td class="n">' + q.today + (q.extra ? ' <span class="acc-red" title="Behind: added to today to catch up">+' + q.extra + ' catch-up</span>' : '') + '</td></tr>' }) })
    return t + '</table></div></details>'
  }
  function targetHtml(bid) {
    const b = ((U.data && U.data.brands) || []).find((x) => x.id === bid) || { name: '' }, t = tmap()[bid] || {}, s = set(), v = (k, d) => (t[k] == null ? d : t[k])
    const days = (t.days && t.days.length ? t.days : [1, 2, 3, 4, 5, 6]).map(Number)
    const DN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
    const per = t.period || 'week', pw = { week: 'a week', month: 'a month', total: 'in total' }[per]
    const num = (k, l, d, hint) => '<label class="acc-num"><span class="acc-lb">' + l + '</span><input id="acct_' + k + '" type="number" min="0" inputmode="numeric" value="' + v(k, d) + '">' + (hint ? '<span class="s">' + hint + '</span>' : '') + '</label>'
    const sec = (n, title, body) => '<section class="acc-sec"><h4><span class="acc-step">' + n + '</span>' + title + '</h4>' + body + '</section>'
    return '<div class="cb acc-edit" id="acc_tg"><div class="acc-ehead"><div><div class="acc-eyebrow">Targets</div><h3>' + h(b.name) + '</h3></div><button class="sm" onclick="ACU.tg=null;draw()">Close</button></div>'
      + sec(1, 'How the target counts', '<div class="acc-grid2"><label class="acc-num"><span class="acc-lb">Target period</span><select id="acct_period" onchange="ACU.perChange(this.value)"><option value="week"' + (per === 'week' ? ' selected' : '') + '>Per week</option><option value="month"' + (per === 'month' ? ' selected' : '') + '>Per month</option><option value="total"' + (per === 'total' ? ' selected' : '') + '>Total (a campaign with an end date)</option></select></label>'
        + '<p class="acc-perhint">' + ({ week: 'The numbers are for each week. The plan spreads what is left over the working days left in the week.', month: 'The numbers are for each calendar month. The plan spreads what is left over the working days left in the month.', total: 'The numbers are the total between the start and end dates below. The plan spreads what is left over the working days left.' })[per] + '</p></div>')
      + sec(2, 'The work ' + pw, '<div class="acc-tiles">' + num('posts', 'New posts', 0)
        + '<div class="acc-num acc-pair"><span class="acc-lb">Comments under each post</span><div class="acc-pairin"><label><span class="s">at least</span><input id="acct_cpp_min" type="number" min="0" inputmode="numeric" value="' + v('cpp_min', 1) + '"></label><span class="acc-dash">to</span><label><span class="s">at most</span><input id="acct_cpp_max" type="number" min="0" inputmode="numeric" value="' + v('cpp_max', 2) + '" aria-describedby="acct_cpp_err"></label></div><p class="acc-err" id="acct_cpp_err" role="alert" hidden></p></div>'
        + num('comments', 'Comments on existing threads', 0) + num('replies', 'Replies to comments', 0, 'optional') + '</div>')
      + sec(3, 'When to work', '<div class="acc-day" role="group" aria-labelledby="acct_days_lb" aria-describedby="acct_days_err"><span class="acc-lb" id="acct_days_lb">Working days</span><div class="acc-chips">' + [1, 2, 3, 4, 5, 6, 0].map((i) => '<label class="acc-chip"><input type="checkbox" value="' + i + '"' + (days.includes(i) ? ' checked' : '') + '><span>' + DN[i] + '</span></label>').join('') + '</div><p class="acc-err" id="acct_days_err" role="alert" hidden></p></div>'
        + '<div class="acc-tiles"><label class="acc-num"><span class="acc-lb">Week starts on</span><select id="acct_week_start">' + DN.map((d, i) => '<option value="' + i + '"' + (+v('week_start', 1) === i ? ' selected' : '') + '>' + d + '</option>').join('') + '</select></label>'
        + startHtml(b, t, per) + '<label class="acc-num"><span class="acc-lb">Ends on' + (per === 'total' ? ' <i>needed for a total</i>' : ' <i>optional</i>') + '</span><input id="acct_end_on" type="date" value="' + (t.end_on || '') + '"></label></div>')
      + sec(4, 'Extras', '<div class="acc-tiles"><label class="acc-num"><span class="acc-lb">Buffer %</span><input id="acct_buffer" type="number" min="0" inputmode="numeric" placeholder="' + s.buffer + '" value="' + (t.buffer == null ? '' : t.buffer) + '"><span class="s">Empty = default ' + s.buffer + '%</span></label>'
        + '<label class="acc-num"><span class="acc-lb">Short code in the plan</span><input id="acct_code" maxlength="8" value="' + h(t.code || A.brandCode(b.name)) + '"></label>'
        + '<label class="acc-on acc-switch"><input id="acct_on" type="checkbox"' + (t.on === false ? '' : ' checked') + '><span class="acc-knob" aria-hidden="true"></span><span><b>Plan this brand</b><span class="s">Off = left out of the daily plan</span></span></label></div>')
      + '<div class="acc-efoot"><p class="s">The plan aims at the target plus the buffer, to cover sudden removals. If this brand\'s removals are high, the buffer goes up by itself. Times are Nairobi time.</p><button class="p" id="acct_save" onclick="ACU.saveT(\'' + bid + '\')">Save targets</button></div></div>'
  }
  function settingsHtml(s) {
    const inp = (k, type) => '<input id="accs_' + k + '" type="' + (type || 'number') + '"' + (type ? '' : ' min="0" inputmode="numeric"') + ' value="' + h(s[k]) + '">'
    const f = (k, l, hint, type) => '<label class="acc-num"><span class="acc-lb">' + l + '</span>' + inp(k, type) + (hint ? '<span class="s">' + hint + '</span>' : '') + '</label>'
    const pair = (a, b, l, hint, eid) => '<div class="acc-num acc-pair"><span class="acc-lb">' + l + '</span><div class="acc-pairin"><label><span class="s">at least</span>' + inp(a) + '</label><span class="acc-dash">to</span><label><span class="s">at most</span>' + inp(b) + '</label></div>' + (hint ? '<span class="s">' + hint + '</span>' : '') + '<p class="acc-err" id="' + eid + '" role="alert" hidden></p></div>'
    const sec = (n, title, body) => '<section class="acc-sec"><h4><span class="acc-step">' + n + '</span>' + title + '</h4>' + body + '</section>'
    const ct = ((U.data.settings || {}).client_targets) !== false, am = ((U.data.settings || {}).alerts_managers) === true
    return '<div class="cb acc-edit" id="acc_set"><div class="acc-ehead"><div><div class="acc-eyebrow">Accountability partner</div><h3>Planner settings</h3></div><button class="sm" onclick="ACU.setOpen=false;draw()">Close</button></div>'
      + sec(1, 'Timing of the day', '<div class="acc-tiles">' + pair('gap_min', 'gap_max', 'Minutes between publications', 'Never under 10 minutes.', 'accs_gap_err') + pair('warm_min', 'warm_max', 'Warm-up before comments under a post, minutes', 'How long a new post waits before its first comment.', 'accs_warm_err') + f('start', 'Day starts at', 'Nairobi time', 'time') + f('part', 'Items per part', 'The plan is handed out in parts of this size.') + '</div>')
      + sec(2, 'Team capacity', '<div class="acc-tiles">' + f('cap_per_person', 'Items one person can publish a day', 'Used until the planner learns the real number.') + f('team_cap', 'Team limit a day', '0 = learn it from the work done.') + '</div>')
      + sec(3, 'Buffer and alerts', '<div class="acc-tiles">' + f('buffer', 'Default buffer %', 'Extra work planned to cover removals. A brand can set its own.') + f('owner', 'Owner name in alerts', 'Shown as "Notes from …" at the top of the plan.', 'text') + '</div>')
      + sec(4, 'Who gets planner alerts', '<label class="acc-on acc-switch"><input id="accs_alerts_managers" type="checkbox"' + (am ? ' checked' : '') + '><span class="acc-knob" aria-hidden="true"></span><span><b>Managers also get planner alerts</b><span class="s">Off = only admins see "Today\'s work is ready", "We\'re behind" and "Add more tasks". Team members never see them; they only see their own items.</span></span></label>')
      + sec(5, 'Client pages', '<label class="acc-on acc-switch"><input id="accs_client_targets" type="checkbox"' + (ct ? ' checked' : '') + '><span class="acc-knob" aria-hidden="true"></span><span><b>Show targets in the weekly report on client pages</b><span class="s">Off = clients see only the work done, not the targets.</span></span></label>')
      + '<div class="acc-efoot"><p class="s">The daily plan is made at 07:00 Nairobi; the evening summary comes at 19:00.</p><button class="p" id="accs_save" onclick="ACU.saveSet()">Save settings</button></div></div>'
  }
  function rulesHtml() {
    const rules = A.activeRules((U.data.settings || {}).rules, today())
    return '<div class="cb"><b>Tell the planner</b><p class="s" style="margin:4px 0 8px">Type a request in plain words. Examples: <i>skip Dripify today</i> · <i>Linguaschools first</i> · <i>max 15 items a day</i> · <i>start at 10:00</i> · <i>gap 18-22 minutes</i> · <i>avoid r/marketing for Dripify</i> · <i>skip AMPM until friday</i>. Anything else is kept as a note at the top of the plan for the team.</p>'
      + '<div class="row" style="margin:0"><input id="acc_rule" placeholder="e.g. skip Dripify today" style="flex:1;min-width:200px" onkeydown="if(event.key===\'Enter\')ACU.rule()"><button class="p" onclick="ACU.rule()">Add</button></div>'
      + (rules.length ? '<div class="acc-rules">' + rules.map((r) => '<span class="chip ' + (r.kind === 'note' ? 'mut' : 'checking') + '">' + h(A.ruleText(r)) + ' <button class="acc-x" title="Remove this" aria-label="Remove ' + h(A.ruleText(r)) + '" onclick="ACU.dropRule(\'' + r.id + '\')">&times;</button></span>').join('') + '</div>' : '') + '</div>'
  }
  /* ---------- past plans: see, copy and delete ---------- */
  async function pastLoad() {
    const r = await sb.from('acc_plans').select('id,day,status,n_items,created_at').order('day', { ascending: false }).limit(60)
    U.past = (r.data || []).filter((p) => p.day !== today()); U.pastErr = r.error ? r.error.message : ''; redraw()
  }
  function pastHtml() {
    if (!U.pastOpen) return '<div class="cb"><div class="row" style="margin:0;align-items:center"><b style="flex:1">Past plans</b><button onclick="ACU.pastToggle()">Show past plans</button></div></div>'
    if (!U.past) { pastLoad(); return '<div class="cb s">Loading past plans…</div>' }
    const S = set()
    const rows = U.past.map((p) => {
      const d = new Date(Date.parse(p.day + 'T12:00:00Z')).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
      let x = '<div class="row" style="align-items:center;margin:4px 0"><b style="min-width:110px">' + esc(d) + '</b><span class="s" style="flex:1">' + (p.n_items || 0) + ' items' + (p.status ? ', ' + esc(p.status) : '') + '</span>'
        + '<button class="sm" onclick="ACU.pastView(\'' + p.id + '\')">' + (U.pastId === p.id ? 'Hide' : 'View') + '</button>'
        + (admin() ? '<button class="sm" onclick="ACU.pastDel(\'' + p.id + '\')">Delete</button>' : '') + '</div>'
      if (U.pastId === p.id) {
        const its = U.pastItems || []
        if (!its.length) x += '<div class="s">' + (U.pastItems ? 'This plan has no items.' : 'Loading…') + '</div>'
        else {
          const parts = [...new Set(its.map((i) => i.part))].sort((a, b) => a - b)
          x += '<div class="row">' + parts.map((n) => { const t = pastPart(p, n); return '<button class="sm" onclick="ACU.pastCopy(' + n + ')">Copy part ' + n + ' (' + t.length + ' characters)</button>' }).join('') + '</div>'
          x += '<pre style="white-space:pre-wrap;max-height:320px;overflow:auto;font:inherit;font-size:13px">' + esc(parts.map((n) => pastPart(p, n)).join('\n')) + '</pre>'
        }
      }
      return x
    }).join('')
    return '<div class="cb"><div class="row" style="margin:0;align-items:center"><b style="flex:1">Past plans (' + U.past.length + ')</b><button onclick="ACU.pastToggle()">Hide</button></div>'
      + (U.pastErr ? '<div class="warn">' + esc(U.pastErr) + '</div>' : '') + (rows || '<p class="s">No past plans.</p>') + '</div>'
  }
  function pastPart(p, n) {
    const xs = (U.pastItems || []).filter((i) => i.part === n).map((x) => Object.assign({}, x, { code: x.code || A.brandCode(bName(x.brand_id)), brand_name: bName(x.brand_id) }))
    const d = new Date(Date.parse(p.day + 'T12:00:00Z')).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
    return A.planText(xs, Object.assign({}, set(), { notes: [] }), 'Work for ' + d + ' — part ' + n)
  }
  async function pastView(id) {
    if (U.pastId === id) { U.pastId = null; return redraw() }
    U.pastId = id; U.pastItems = null; redraw()
    const r = await sb.from('acc_items').select('*').eq('plan_id', id).order('pos'); U.pastItems = (r.data || []).map(fromRow); redraw()
  }
  async function pastDel(id) {
    const p = (U.past || []).find((x) => x.id === id); if (!p) return
    if (!confirm('Delete the plan for ' + p.day + ' (' + (p.n_items || 0) + ' items)? The tasks themselves stay; only this day\'s plan is removed.')) return
    let r = await sb.from('acc_items').delete().eq('plan_id', id); if (!r.error) r = await sb.from('acc_plans').delete().eq('id', id)
    if (r.error) return alert('Could not delete the plan: ' + r.error.message)
    U.past = U.past.filter((x) => x.id !== id); if (U.pastId === id) U.pastId = null; redraw()
  }
  function planSetCard() {
    const c = A.choicesOf((U.data.settings || {}).plan_choices || {}), names = {}
    planBrands().forEach((b) => { names[b.id] = b.name })
    const T = (a) => (a || ALLT).map((k) => TL[k]).join(', ')
    const lines = c.brands ? Object.keys(c.brands).filter((id) => names[id]).map((id) => { const x = c.brands[id]; return '<li><b>' + h(names[id]) + '</b>: ' + h(T(x.types || c.types)) + (x.max ? ', max ' + x.max + ' a day' : '') + (x.min ? ', at least ' + x.min : '') + '</li>' }) : []
    const wl = { me: 'Me', admins: 'Admins', managers: 'Managers', members: 'Team members', none: 'Nobody yet' }, pn = (id) => (((U.data && U.data.profiles) || []).find((x) => x.id === id) || {}).name || 'someone'
    const cn = (id) => id === '-' ? 'No client' : (((typeof ST !== 'undefined' && ST.clients) || []).find((x) => x.id === id) || {}).name || 'a client'
    const pick = (c.who || []).map((w) => wl[w] || pn(w)).concat((c.clients || []).map(cn)), nB = c.brands ? Object.keys(c.brands).filter((id) => names[id]).length : planBrands().length
    const whoBar = '<div class="acc-whobar"><div><div class="acc-whobar-t">Which brands get planned</div><div>' + (pick.length ? 'Only brands of: <b>' + h(pick.join(', ')) + '</b> (' + nB + ' brand' + (nB === 1 ? '' : 's') + ')' : c.brands ? '<b>' + nB + ' chosen brand' + (nB === 1 ? '' : 's') + '</b>' : '<b>All live brands</b> (' + nB + ')') + '. The rest are still counted toward their targets.</div></div>'
      + (admin() ? '<button class="p" onclick="ACU.whoOpen()">Choose by team member or client</button>' : '') + '</div>'
    return whoBar + '<div class="cb acc-setcard"><div class="row" style="margin:0;align-items:center"><b>Daily plan settings</b><span class="s">which brands, which types and how many go into each day\'s plan</span><span style="flex:1"></span>' + (admin() ? '<button class="p" onclick="ACU.chooser(\'set\')">Change settings</button>' : '') + '</div>'
      + '<p class="s" style="margin:6px 0 0">' + (c.brands ? 'Only the brands below.' : 'All live brands.') + ' Types: ' + h(T(c.types)) + '.' + (c.max_brand ? ' Max ' + c.max_brand + ' per brand.' : '') + (c.min_brand ? ' At least ' + c.min_brand + ' per brand.' : '') + (c.max_total ? ' Max ' + c.max_total + ' in total.' : '') + '</p>'
      + (lines.length ? '<ul class="acc-setlist" style="margin:6px 0 0 18px;padding:0">' + lines.join('') + '</ul>' : '')
      + '<details style="margin-top:8px"' + (U.kOpen ? ' open' : '') + ' ontoggle="ACU.kOpen=this.open"><summary class="s"><b>What each brand has</b> (targets and drafts ready)</summary><ul style="margin:6px 0 0 18px;padding:0">' + planBrands().map((b) => '<li><b>' + h(b.name) + '</b>: ' + h(kindOf(b, tmap()[b.id])) + '</li>').join('') + '</ul></details></div>' + (U.chOpen && U.chSet ? choicesHtml() : '')
  }
  function planHtml(p, r) {
    try { fitParts(true) } catch (e) {}
    const byId = piecesById(), s = set()
    let o = '<div class="cb" id="acc_plan"><div class="row" style="margin:0;align-items:center"><b>Today\'s plan</b><span class="s">' + (p ? (p.status === 'pushed' ? 'pushed ' + new Date(p.pushed_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : p.status === 'closed' ? 'closed for today' : 'not pushed yet') + ' · made by ' + h(p.built_by || '') + '</span>' : '') + '<span style="flex:1"></span>'
    if (!p || p.status === 'ready') o += '<button class="' + (p ? '' : 'p') + '" onclick="ACU.chooser()">' + (p ? 'Make today\'s plan again' : 'Make today\'s plan') + '</button>'
    const nbB = lastB(), CI = curItems()
    if (p) o += mnuAcc('Plan options', [nbB > 1 ? '<button onclick="ACU.all=!ACU.all;ACU.copy();ACU.all=false">Copy all of today (every plan)</button>' : '', p.status === 'ready' ? '<button onclick="ACU.dismiss()">Dismiss today\'s plan</button>' : '', '<button onclick="ACU.trashPlan()">Trash this plan and make a new one</button>', '<button onclick="ACU.trashPlan(1)">Trash this plan (no plan today)</button>'])
    o += '<button onclick="ACU.chooser(1)" title="See the plan for the next working day (nothing is saved or pushed)">Preview next day</button>'
    if (U.items.length) o += '<button onclick="ACU.nextBatch()" title="Adds a new plan below today\'s, with work that is not in it yet">Make another plan for today</button>'
    if (U.items.length) o += '<button onclick="ACU.copy()" title="' + (nbB > 1 ? 'Copies only the newest plan (plan ' + nbB + '). Plan options has Copy all of today.' : 'Copies the whole plan') + '">' + (nbB > 1 ? 'Copy plan ' + nbB : 'Copy all') + '</button>' + '<button onclick="ACU.dl(\'txt\')">Text</button><button onclick="ACU.dl(\'doc\')">Word</button><button onclick="ACU.dl(\'pdf\')">PDF</button>'
    o += '</div>'
    if (U.chOpen && !U.chSet) o += choicesHtml()
    if (U.items.length && p) o += readerHtml()
    if (U.pv) o += '<div class="acc-pv"><div class="row" style="margin:0"><b>Preview of ' + h(fmtD(U.pv.day)) + ': ' + U.pv.n + ' items</b><span class="s">nothing saved or pushed</span><span style="flex:1"></span><button class="sm" onclick="ACU.cpPv()">Copy</button><button class="sm" onclick="ACU.pv=null;draw()">Close</button></div><pre>' + h(U.pv.text) + '</pre></div>'
    if (!p) return o + '<p class="s">No plan yet for today. It is made by itself at 07:00 Nairobi once a brand has targets, or press <b>Make today\'s plan</b>.</p></div>'
    const sm = p.summary || {}
    const FIN = ['published', 'live', 'deleted', 'fix', 'moved', 'dropped'], CLR = new Set(sm.cleared || []), clr = CLR.has(nbB)
    const bDone = (b) => U.items.filter((x) => bOf(x) === b).every((x) => FIN.includes(A.itemState(x, byId)))
    const hid = (b) => CLR.has(b) || (b !== nbB && bDone(b))
    const extra = (sm.brands || []).filter((b) => b.q).map((b) => { const e = A.TYPES.reduce((a, k) => a + ((b.q[k] && b.q[k].extra) || 0), 0); return e ? b.name + ' +' + e : '' }).filter(Boolean)
    if (U.items.length > 1 && !clr) o += '<div class="row" style="margin:8px 0 0;align-items:center"><label><span class="s">Arrange the plan </span><select id="acc_arr" onchange="ACU.arrange(this.value)"><option value="">Choose…</option>' + Object.keys(A.ARRANGE).map((k) => '<option value="' + k + '">' + A.ARRANGE[k] + '</option>').join('') + '</select></label><span class="s">A post always keeps its comments after it. For a lasting order, tell the planner (e.g. <i>posts first</i>).</span></div>'
    if (p.status === 'closed' && sm.dismissed) o += '<div class="acc-msg">You dismissed today\'s plan' + (sm.dismissed_by ? ' (' + h(sm.dismissed_by) + ')' : '') + '. No reminders today. <button class="sm" onclick="ACU.trashPlan()">Make a new plan</button></div>'
    if (!clr) o += '<p class="s">' + CI.length + ' items, ' + s.gap_min + '-' + s.gap_max + ' minutes apart, in parts of ' + s.part + '. ' + (extra.length ? '<b>Catch-up added (behind this week):</b> ' + h(extra.join(', ')) + '. ' : '') + (sm.trimmed ? '<b>' + sm.trimmed + ' items left for later</b>: the team publishes about ' + (sm.capacity || {}).total + ' a day. ' : '') + 'Drag an item to move it, or use the arrows.</p>'
    if (!clr && (sm.choices || (sm.leftText || []).length)) o += '<div class="acc-notes acc-left">' + (sm.choices ? '<b>Made with your choices:</b> ' + h(sm.choices) + '. ' : '') + ((sm.leftText || []).length ? '<b>Left out:</b><ul>' + sm.leftText.map((t) => '<li>' + h(t) + '</li>').join('') + '</ul>' : '') + '</div>'
    if ((sm.notes || []).length) o += '<div class="acc-notes"><b>Notes for the team:</b> ' + sm.notes.map(h).join(' · ') + '</div>'
    const ev = p.evening; if (ev) o += '<div class="acc-msg"><b>Evening summary:</b> ' + h(ev.text) + '</div>'
    const sts = CI.map((it) => A.itemState(it, byId)), nFin = sts.filter((x) => FIN.includes(x)).length
    const OLD = U.items.filter((x) => bOf(x) !== nbB && !hid(bOf(x))), HID = U.items.filter((x) => hid(bOf(x)))
    if (HID.length) o += '<div class="row s" style="margin:10px 0 0;align-items:center"><span>' + HID.length + ' finished item' + (HID.length === 1 ? '' : 's') + ' cleared away today.</span><button class="sm" onclick="ACU.oldOpen=!ACU.oldOpen;draw()" aria-expanded="' + !!U.oldOpen + '">' + (U.oldOpen ? 'Hide them' : 'Show them') + '</button></div>'
    if (clr) o += '<div class="acc-batch" role="status"><div class="acc-batch-t">All clear ✓</div><div>The finished batch is cleared away. Make a new plan when you are ready.</div><div class="row" style="margin:10px 0 0"><button class="p" onclick="ACU.nextBatch()">Make another plan for today</button><button onclick="ACU.chooser(\'batch\')">Choose what goes in it first</button></div></div>'
    if (OLD.length) { const oF = OLD.filter((x) => FIN.includes(A.itemState(x, byId))).length
      o += '<div class="acc-old row" style="margin:10px 0 0;align-items:center"><span><b>Earlier plan' + (nbB > 2 ? 's' : '') + ' today:</b> items ' + OLD[0].pos + '-' + OLD[OLD.length - 1].pos + ', ' + oF + ' of ' + OLD.length + ' done.</span><span class="s">Below is only the new plan ' + nbB + ', so Copy gives only the new tasks.</span><span style="flex:1"></span><button class="sm" onclick="ACU.oldOpen=!ACU.oldOpen;draw()" aria-expanded="' + !!U.oldOpen + '">' + (U.oldOpen ? 'Hide earlier' : 'Show earlier') + '</button></div>' }
    if (clr) {} else if (CI.length && nFin === CI.length) {
      const c = (k) => sts.filter((x) => x === k).length
      o += '<div class="acc-batch" role="status"><div class="acc-batch-t">Batch done ✓</div><div>All ' + CI.length + ' items are finished: ' + [[c('live'), 'live'], [c('published'), 'being confirmed'], [c('deleted'), 'deleted'], [c('fix'), 'sent back for changes'], [c('moved'), 'moved']].filter((x) => x[0]).map((x) => x[0] + ' ' + x[1]).join(', ') + '. Ready for the next one? A new plan is added below this one as new parts, using only work that is not done yet.</div><div class="row" style="margin:10px 0 0"><button class="p" onclick="ACU.clearBatch()" title="Hides the finished batch so the page is clean for the next plan. Nothing is deleted.">Clear this batch</button><button onclick="ACU.nextBatch()">Make another plan for today</button><button onclick="ACU.chooser(\'batch\')">Choose what goes in it first</button><button onclick="ACU.bsToggle()" aria-expanded="' + !!U.bsOpen + '">' + (U.bsOpen ? 'Hide the batch report' : 'See how this batch did') + '</button></div></div>' + (U.bsOpen ? batchReport(byId) : '')
    } else if (CI.length) {
      const c = (k) => sts.filter((x) => x === k).length, nx = CI.filter((it, i) => !FIN.includes(sts[i])).sort((a, b) => (a.at || 0) - (b.at || 0))[0]
      const seg = [[c('live'), '#1E8E52', 'live'], [c('published'), '#3D63DD', 'being confirmed'], [c('deleted'), '#CF3A48', 'deleted'], [c('fix'), '#B7791F', 'sent back'], [c('moved'), '#8A8F98', 'moved'], [CI.length - nFin, '#D0D5DB', 'to do']]
      o += '<div class="acc-prog"><div class="row" style="margin:0 0 6px;align-items:center"><b>Batch in progress: ' + nFin + ' of ' + CI.length + ' done</b><span class="s">' + seg.filter((x) => x[0] && x[2] !== 'to do').map((x) => x[0] + ' ' + x[2]).join(', ') + (nx ? ' · next: item ' + nx.pos + (nx.at ? ' at ' + A.hhmm(nx.at, set().tz_min) : '') : '') + '</span><span style="flex:1"></span><button class="sm" onclick="ACU.bsToggle()" aria-expanded="' + !!U.bsOpen + '">' + (U.bsOpen ? 'Hide the report' : 'How is it going?') + '</button></div>'
        + '<div class="acc-bar" role="img" aria-label="' + nFin + ' of ' + CI.length + ' done">' + seg.map((x) => x[0] ? '<i style="width:' + (x[0] / CI.length * 100) + '%;background:' + x[1] + '" title="' + x[2] + ': ' + x[0] + '"></i>' : '').join('') + '</div></div>' + (U.bsOpen ? batchReport(byId) : '')
    }
    let part = 0
    U.items.forEach((it) => {
      if (!U.oldOpen && (bOf(it) !== nbB || clr)) return
      if (it.part !== part) { part = it.part; const xs = U.items.filter((x) => x.part === part); const who = xs[0].assignee && xs.every((x) => x.assignee === xs[0].assignee) ? xs[0].assignee : '', ppl = ((U.data && U.data.profiles) || []).filter((x) => x.status === 'active')
        const pDone = xs.every((x) => FIN.includes(A.itemState(x, byId)))
        o += '<div class="acc-part' + (pDone ? ' acc-pdone' : '') + '"><span>' + (pDone ? '✓ ' : '') + 'PART ' + part + ' — items ' + xs[0].pos + '-' + xs[xs.length - 1].pos + '. ' + s.gap_min + '-' + s.gap_max + ' min gap between each publication.</span><span class="acc-partb"><label><span class="sr">Who publishes part ' + part + '</span><select aria-label="Who publishes part ' + part + '" onchange="ACU.assign(' + part + ',this.value)"><option value="">Hand to…</option>' + ppl.map((x) => '<option value="' + x.id + '"' + (x.id === who ? ' selected' : '') + '>' + h(x.name || x.email || 'member') + '</option>').join('') + '</select></label><button class="sm" onclick="ACU.cpPart(' + part + ')">Copy part</button><button class="sm" onclick="ACU.waPart(' + part + ')" title="Open WhatsApp with this part ready to send">WhatsApp</button></span></div>' }
      const stt = A.itemState(it, byId), ch = ST_CH[stt] || [stt, 'mut'], needLink = (stt === 'planned' || stt === 'pushed') && it.piece_id, L = Object.assign({}, it, { code: it.code || A.brandCode(bName(it.brand_id)), brand_name: bName(it.brand_id) }), open = U.open[it.id]
      o += '<div class="acc-it acc-ty-' + it.type + '" draggable="true" data-id="' + it.id + '" ondragstart="ACU.dragS(event)" ondragover="event.preventDefault()" ondrop="ACU.dragD(event)">'
        + '<div class="row" style="margin:0;align-items:flex-start;gap:8px"><span class="acc-grip" aria-hidden="true" title="Drag to move">&#8942;&#8942;</span><div style="flex:1;min-width:0"><div><b>' + it.pos + '. ' + h(A.head(L)) + '</b></div><div class="s">~' + A.hhmm(it.at, s.tz_min) + ' · ' + h(bName(it.brand_id)) + (it.src === 'draft' && !it.task_id ? ' · approved draft (becomes a task when pushed)' : '') + '</div></div><span class="chip ' + ch[1] + '">' + ch[0] + '</span></div>'
        + '<div class="acc-body' + (open ? ' on' : '') + '" onclick="ACU.open[\'' + it.id + '\']=!ACU.open[\'' + it.id + '\'];draw(true)">' + h(A.itemText(Object.assign({}, L, { at: null }), s.tz_min).split('\n').slice(1).join('\n').trim()) + '</div>'
        + (needLink ? '<div class="row acc-link"><input id="accl_' + it.id + '" type="url" inputmode="url" placeholder="Published? Paste the Reddit link here" aria-label="Reddit link of item ' + it.pos + '" onkeydown="if(event.key===\'Enter\')ACU.linkIn(\'' + it.id + '\')"><button class="sm p" id="acclb_' + it.id + '" onclick="ACU.linkIn(\'' + it.id + '\')">Done</button><button class="sm" onclick="ACU.cp1(\'' + it.id + '\')">Copy</button>' + moreMenu(it, stt, true) + '</div>' : '')
        + (!needLink ? '<div class="row acc-link">' + (it.piece_id && ['published', 'live', 'deleted'].includes(stt) ? '<span class="s" style="flex:1">Wrong? Use More to undo it or change the link.</span>' : '<span style="flex:1"></span>') + '<button class="sm" onclick="ACU.cp1(\'' + it.id + '\')">Copy</button>' + moreMenu(it, stt, false) + '</div>' : '')
        + (U.ed === it.id ? '<div class="acc-ed">' + (it.type === 'post' ? '<label><span class="s">Post title</span><input id="acce_title" value="' + h(it.title || '') + '" style="width:100%"></label>' : '') + '<label><span class="s">' + (it.type === 'post' ? 'Post text' : 'Comment text') + '</span><textarea id="acce_body" rows="5" style="width:100%">' + h(it.body || '') + '</textarea></label><div class="row" style="margin:6px 0 0"><button class="p sm" onclick="ACU.saveEd(\'' + it.id + '\')">Save</button><span class="s">Also changes the task' + (it.draft_id && !it.task_id ? ' (approved draft)' : '') + ', so the team publishes this text.</span></div></div>' : '') + '</div>'
    })
    return o + '</div>'
  }
  function learnHtml(r) {
    const subs = Object.values(r.learned.sub || {}).filter((x) => x.n >= 3 && x.rate >= 0.3).sort((a, b) => b.rate - a.rate).slice(0, 8)
    const cap = r.capacity || { rows: [] }
    return '<details class="cb"><summary><b>What the planner learned</b> <span class="s">removals, team output</span></summary>'
      + '<p class="s">Subreddits with many removals (last 60 days). The plan puts them last, and a brand\'s buffer goes up when its removals are high.</p>'
      + (subs.length ? '<table class="et"><tr><th>Brand</th><th>Subreddit</th><th class="n">Published</th><th class="n">Removed</th><th class="n">Rate</th><th class="n">Lives about</th></tr>' + subs.map((x) => '<tr><td>' + h(bName(x.brand_id)) + '</td><td>r/' + h(x.sub) + (x.avoid ? ' <span class="chip bad">avoid</span>' : '') + '</td><td class="n">' + x.n + '</td><td class="n">' + x.removed + '</td><td class="n">' + Math.round(x.rate * 100) + '%</td><td class="n">' + (x.survH == null ? '-' : x.survH < 48 ? x.survH + ' h' : Math.round(x.survH / 24) + ' days') + '</td></tr>').join('') + '</table>' : '<p class="s">No subreddit with many removals. Good.</p>')
      + '<p class="s" style="margin-top:10px">Team: about <b>' + cap.total + '</b> items a day' + (cap.manual ? ' (your limit in Settings)' : '') + '. The plan never asks for more; it warns you instead.</p>'
      + (cap.rows && cap.rows.length ? '<table class="et"><tr><th>Person</th><th class="n">Days worked (14)</th><th class="n">Items a day</th></tr>' + cap.rows.map((x) => '<tr><td>' + h(x.name) + '</td><td class="n">' + x.days + '</td><td class="n">' + (x.avg == null ? 'not learned yet' : x.avg) + '</td></tr>').join('') + '</table>' : '') + '</details>'
  }
  function historyHtml() {
    const D = U.data, tm = A.taskMap(D.tasks, D.pieces), T = tmap(), now = Date.now(), d0 = today(), sset = set()
    const brands = ((U.res && U.res.brands) || []).filter((b) => !b.none)
    if (!brands.length) return '<div class="cb"><b>Week by week and the past 7 days</b><p class="s">Set targets for a brand to see its weeks here.</p></div>'
    const W = brands.map((b) => ({ b, weeks: A.weeksBack(D.pieces, tm, b.brand.id, T[b.brand.id], d0, 8, sset), p7: A.past7(D.pieces, tm, b.brand.id, now) }))
    // the chart: all brands together, oldest week first
    const tot = W[0].weeks.map((w, i) => ({ start: w.start, t: W.reduce((a, x) => a + x.weeks[i].target, 0), d: W.reduce((a, x) => a + x.weeks[i].live, 0) })).reverse()
    const mx = Math.max(1, ...tot.map((x) => Math.max(x.t, x.d))), bw = 46, ch = 120
    let o = '<div class="cb"><b>Week by week</b> <span class="s">weeks run Monday to Sunday · done = live work published that week</span>'
    o += '<svg class="acc-chart" viewBox="0 0 ' + (tot.length * bw + 10) + ' ' + (ch + 34) + '" role="img" aria-label="Target and done per week, all brands">' + tot.map((x, i) => { const X = 8 + i * bw, th = (x.t / mx) * ch, dh = (x.d / mx) * ch
      return '<rect x="' + X + '" y="' + (ch - th + 4) + '" width="16" height="' + th + '" class="acc-c-t"><title>Week of ' + fmtD(x.start) + ': target ' + x.t + '</title></rect><rect x="' + (X + 18) + '" y="' + (ch - dh + 4) + '" width="16" height="' + dh + '" class="acc-c-d"><title>Week of ' + fmtD(x.start) + ': done ' + x.d + '</title></rect><text x="' + (X + 17) + '" y="' + (ch + 20) + '" text-anchor="middle" class="acc-c-l">' + fmtD(x.start) + '</text>' }).join('') + '</svg>'
    o += '<div class="s"><i class="acc-sw acc-c-t"></i> target (today\'s targets) &nbsp; <i class="acc-sw acc-c-d"></i> done (live)</div>'
    o += '<div class="scrollx"><table class="et acc-t" style="margin-top:8px"><tr><th>Brand</th>' + W[0].weeks.map((w) => '<th class="n">' + fmtD(w.start) + '–' + fmtD(w.end) + (w.current ? '<div class="s">this week</div>' : '') + '</th>').join('') + '</tr>'
      + W.map((x) => '<tr><td>' + dot(x.b.status) + h(x.b.brand.name) + '<div class="s">target ' + x.weeks[0].target + '/week</div></td>' + x.weeks.map((w) => '<td class="n"><b>' + w.live + '</b>' + (w.deleted ? ' <span class="acc-red" title="deleted">-' + w.deleted + '</span>' : '') + (w.pending ? ' <span class="s" title="being confirmed">+' + w.pending + '?</span>' : '') + '<div>' + (w.current ? '<span class="chip ' + (w.met ? 'ok' : 'mut') + '">' + (w.met ? 'met' : 'in progress') + '</span>' : w.met === true ? '<span class="chip ok">met</span>' : w.live || w.deleted ? '<span class="chip bad">missed</span>' : '<span class="s">-</span>') + '</div></td>').join('') + '</tr>').join('') + '</table></div>'
    o += '<p class="s">Older weeks are measured against today\'s targets. The exact targets of each week are saved every evening (19:00).</p></div>'
    // the past 7 days, rolling
    o += '<div class="cb"><b>Past 7 days</b> <span class="s">' + fmtD(A.addDays(d0, -6)) + ' to today, any week</span><div class="scrollx"><table class="et acc-t" style="margin-top:8px"><tr><th>Brand</th>' + A.TYPES.map((k) => '<th class="n">' + TL[k] + '</th>').join('') + '<th class="n">Live</th><th class="n">Being confirmed</th><th class="n">Deleted</th><th class="n">Still live</th></tr>'
      + W.map((x) => { const c = x.p7, all = c.total.live + c.total.deleted; return '<tr><td>' + h(x.b.brand.name) + '</td>' + A.TYPES.map((k) => '<td class="n">' + c[k].live + (c[k].deleted ? ' <span class="acc-red">-' + c[k].deleted + '</span>' : '') + '</td>').join('') + '<td class="n"><b>' + c.total.live + '</b></td><td class="n">' + c.total.pending + '</td><td class="n">' + c.total.deleted + '</td><td class="n">' + (all ? Math.round((c.total.live / all) * 100) + '%' : '-') + '</td></tr>' }).join('') + '</table></div></div>'
    return o
  }
  /* ---------- weekly reports (Monday to Sunday): target vs live, every link; PDF, Word, Excel, Text ---------- */
  function repData() {
    const D = U.data, wk = U.rw || A.weekOf(today(), 1).start
    const tasks = (ST.allT && ST.allT.length ? ST.allT : D.tasks), pieces = (ST.allP && ST.allP.length ? ST.allP : D.pieces)
    return A.weekReport({ weekStart: wk, brands: D.brands, targets: tmap(), tasks, pieces, set: set(), withDeleted: !!U.rdel, brandId: U.rb || '' })
  }
  function reportsHtml() {
    const cur = A.weekOf(today(), 1).start, weeks = []; for (let i = 0; i < 12; i++) weeks.push(A.addDays(cur, -7 * i))
    const wk = U.rw || cur, r = repData()
    let o = '<div class="cb" id="acc_rep"><b>Weekly reports</b> <span class="s">target vs live for a week (Monday to Sunday), with every live link</span>'
    o += '<div class="row acc-f" style="margin:10px 0 0"><label><span class="s">Week</span><select onchange="ACU.rw=this.value;draw()">' + weeks.map((w) => '<option value="' + w + '"' + (w === wk ? ' selected' : '') + '>' + fmtD(w) + ' – ' + fmtD(A.addDays(w, 6)) + (w === cur ? ' (this week)' : '') + '</option>').join('') + '</select></label>'
      + '<label><span class="s">Brand</span><select onchange="ACU.rb=this.value;draw()"><option value="">All brands</option>' + ((U.data.brands || []).filter((b) => !b.trashed_at).map((b) => '<option value="' + b.id + '"' + (U.rb === b.id ? ' selected' : '') + '>' + h(b.name) + '</option>').join('')) + '</select></label>'
      + '<label class="acc-on"><input type="checkbox"' + (U.rdel ? ' checked' : '') + ' onchange="ACU.rdel=this.checked;draw()"> Include deleted work</label></div>'
    if (!r.brands.length) return o + '<p class="s">Nothing published that week, and no targets.</p></div>'
    o += '<div class="acc-rl">' + r.brands.map((b) => '<div>' + (b.met === true ? '<span class="chip ok">Target met · report ready</span>' : b.met === false ? '<span class="chip ' + (wk === cur ? 'mut' : 'bad') + '">' + (wk === cur ? 'In progress' : 'Target missed') + '</span>' : '<span class="chip mut">No target</span>') + ' <b>' + h(b.name) + '</b> <span class="s">' + b.live + ' live of ' + b.target + (b.pending ? ' · ' + b.pending + ' being confirmed' : '') + (b.deleted ? ' · ' + b.deleted + ' deleted' : '') + '</span></div>').join('') + '</div>'
    o += '<div class="row" style="margin:10px 0 0"><span class="s"><b>' + r.live + '</b> live of <b>' + r.target + '</b> target · ' + r.met + ' of ' + r.withTargets + ' brands met their target</span><span style="flex:1"></span><button class="p" onclick="ACU.rep(\'pdf\')">PDF</button><button onclick="ACU.rep(\'doc\')">Word</button><button onclick="ACU.rep(\'xlsx\')">Excel</button><button onclick="ACU.rep(\'txt\')">Text</button></div></div>'
    return o
  }
  async function rep(fmt) {
    const r = repData(); if (!r.brands.length) return alert('There is nothing to report for that week.')
    return dlReport(r, fmt, U.rb ? (r.brands[0] || {}).name || 'brand' : 'all-brands')
  }
  async function dlReport(r, fmt, who) {
    const name = ('weekly-report-' + who + '-' + r.week.start).replace(/[^\w\-]+/g, '-'), tz = A.settings({}).tz_min
    if (fmt === 'txt') return fsave(name + '.txt', A.reportText(r, tz), 'text/plain')
    const rows = (b) => b.items.map((x, i) => [i + 1, A.dayOf(x.at, tz), A.TONE[x.type], 'r/' + x.sub, x.state === 'live' ? 'Live' : x.state === 'deleted' ? 'Deleted' : 'Being confirmed', x.title || String(x.text || '').slice(0, 90), x.url])
    if (fmt === 'xlsx') {
      if (typeof XLSX === 'undefined') return alert('The Excel maker is not loaded. Check the internet connection and refresh.')
      const wb = XLSX.utils.book_new(), sum = [['Weekly report', r.week.start + ' to ' + r.week.end], [], ['Brand', 'Work', 'Target', 'Live', 'Being confirmed', 'Deleted', 'Met?']]
      r.brands.forEach((b) => { sum.push([b.name, 'All work', b.target, b.live, b.pending, b.deleted, b.met === true ? 'Yes' : b.met === false ? 'No' : '-']); b.types.forEach((t) => sum.push(['', t.name, t.target, t.live, t.pending, t.deleted, t.met === true ? 'Yes' : t.met === false ? 'No' : '-'])) })
      const s1 = XLSX.utils.aoa_to_sheet(sum); s1['!cols'] = [30, 30, 8, 8, 16, 8, 6].map((w) => ({ wch: w })); XLSX.utils.book_append_sheet(wb, s1, 'Summary')
      const all = [['Brand', '#', 'Date', 'Work', 'Subreddit', 'Status', 'Title or text', 'Link']]; r.brands.forEach((b) => rows(b).forEach((x) => all.push([b.name].concat(x))))
      const s2 = XLSX.utils.aoa_to_sheet(all); s2['!cols'] = [24, 4, 11, 26, 20, 14, 60, 60].map((w) => ({ wch: w })); XLSX.utils.book_append_sheet(wb, s2, 'Links')
      return XLSX.writeFile(wb, name + '.xlsx')
    }
    if (fmt === 'doc') {
      let b0 = '<h1>Weekly report: ' + h(fmtD(r.week.start)) + ' – ' + h(fmtD(r.week.end)) + '</h1><p>All brands: <b>' + r.live + '</b> live of <b>' + r.target + '</b> target. Targets met: ' + r.met + ' of ' + r.withTargets + ' brands.</p>'
      r.brands.forEach((b) => { b0 += '<h2>' + h(b.name) + ' — ' + (b.met === true ? 'target met' : b.met === false ? 'target not met' : 'no target') + ' (' + b.live + ' of ' + b.target + ')</h2><p>' + b.types.map((t) => h(t.name) + ': ' + t.live + ' of ' + t.target + (t.deleted ? ' (' + t.deleted + ' deleted)' : '')).join('<br>') + '</p>'
        if (b.items.length) b0 += '<table border="1" cellpadding="4" style="border-collapse:collapse;font-size:9pt"><tr><th>#</th><th>Date</th><th>Work</th><th>Subreddit</th><th>Status</th><th>Title or text</th><th>Link</th></tr>' + rows(b).map((x) => '<tr>' + x.map((c, i) => '<td>' + (i === 6 ? '<a href="' + h(c) + '">' + h(c) + '</a>' : h(c)) + '</td>').join('') + '</tr>').join('') + '</table>' })
      return fsave(name + '.doc', '<html><head><meta charset="utf-8"><style>body{font-family:Calibri,Arial;font-size:11pt}h1{font-size:17pt}h2{font-size:13pt;color:#C2410C;margin-top:16pt}</style></head><body>' + b0 + '</body></html>', 'application/msword')
    }
    try { await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js'); await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jspdf-autotable/3.8.2/jspdf.plugin.autotable.min.js') } catch (e) { return alert(e.message) }
    const doc = new window.jspdf.jsPDF({ unit: 'pt', format: 'a4' }), M = 40, W = doc.internal.pageSize.getWidth(), clean = (t) => String(t == null ? '' : t).replace(/[—–]/g, '-').replace(/[^\x00-\xFF]/g, '')
    doc.setFont('helvetica', 'bold'); doc.setFontSize(18); doc.text(clean('Weekly report: ' + fmtD(r.week.start) + ' - ' + fmtD(r.week.end)), M, 52)
    doc.setFont('helvetica', 'normal'); doc.setFontSize(11); doc.text(clean('All brands: ' + r.live + ' live of ' + r.target + ' target. Targets met: ' + r.met + ' of ' + r.withTargets + ' brands.'), M, 72)
    doc.autoTable({ startY: 86, head: [['Brand', 'Target', 'Live', 'Confirming', 'Deleted', 'Met?']], body: r.brands.map((b) => [clean(b.name), b.target, b.live, b.pending, b.deleted, b.met === true ? 'Yes' : b.met === false ? 'No' : '-']), margin: { left: M, right: M }, styles: { fontSize: 9 }, headStyles: { fillColor: [14, 42, 46] } })
    r.brands.forEach((b) => {
      let y = doc.lastAutoTable.finalY + 26; if (y > doc.internal.pageSize.getHeight() - 90) { doc.addPage(); y = 52 }
      doc.setFont('helvetica', 'bold'); doc.setFontSize(13); doc.setTextColor(194, 65, 12); doc.text(clean(b.name + ' - ' + (b.met === true ? 'target met' : b.met === false ? 'target not met' : 'no target') + ' (' + b.live + ' of ' + b.target + ')'), M, y); doc.setTextColor(20, 30, 32)
      doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.text(clean(b.types.map((t) => t.name + ': ' + t.live + '/' + t.target).join('   ')), M, y + 14)
      doc.autoTable({ startY: y + 22, head: [['#', 'Date', 'Work', 'Subreddit', 'Status', 'Title or text', 'Link']], body: rows(b).map((x) => x.map(clean)), margin: { left: M, right: M }, styles: { fontSize: 7.5, cellPadding: 3, overflow: 'linebreak' }, headStyles: { fillColor: [30, 111, 120] }, columnStyles: { 0: { cellWidth: 18 }, 1: { cellWidth: 52 }, 5: { cellWidth: 120 }, 6: { cellWidth: 130, textColor: [30, 111, 120] } },
        didDrawCell: (d) => { if (d.section === 'body' && d.column.index === 6 && d.cell.raw) doc.link(d.cell.x, d.cell.y, d.cell.width, d.cell.height, { url: d.cell.raw }) } })
    })
    doc.save(name + '.pdf')
  }

  /* ---------- the client page: a weekly report for the brand (Monday to Sunday), with downloads ---------- */
  const CW = (window.ACC_CLIENT = { wk: '', tg: undefined, key: '' })
  function clientReport(brandName, pieces, tg, weekStart) {
    // the client page has pieces only; each piece is its own little task so the report can tell posts, comments under our posts, comments and replies apart
    const tasks = [], ps = []
    ;(pieces || []).forEach((p, i) => { const id = 'c' + i, kind = p.task_kind || p.kind; tasks.push({ id, brand_id: 'x', kind: kind === 'post' ? 'post' : 'comment', seq: p.task_seq || null, sub: p.sub || '', thread: p.post_url || '' })
      ps.push({ id: 'p' + i, task_id: id, brand_id: 'x', kind: p.kind || 'comment', url: p.url, status: p.status || 'live', published_at: p.at || p.published_at, ptitle: p.ptitle || '', title: p.title || '', body: p.body || '', snip: p.snip || '' }) })
    return A.weekReport({ weekStart, brands: [{ id: 'x', name: brandName }], targets: tg ? { x: tg } : {}, tasks, pieces: ps })
  }
  function clientCard(brandName, pieces, tok, bid) {
    const cur = A.weekOf(A.dayOf(Date.now()), 1).start, wk = CW.wk || cur, key = tok + '|' + (bid || '')
    if (CW.key !== key) { CW.key = key; CW.tg = undefined; sb.rpc('client_targets', { tok, bid: bid || null }).then((r) => { CW.tg = (r && r.data) || null; paintClient() }, () => { CW.tg = null }) }
    const r = clientReport(brandName, pieces, CW.tg, wk), b = r.brands[0], weeks = []; for (let i = 0; i < 12; i++) weeks.push(A.addDays(cur, -7 * i))
    let o = '<div class="cb" id="acc_cw"><div class="ct">Weekly report</div><div class="cs">What went live each week (Monday to Sunday)' + (CW.tg ? ', against the plan' : '') + '</div>'
    o += '<div class="row" style="margin:10px 0 0;align-items:center"><select aria-label="Week" onchange="ACC_CLIENT.wk=this.value;ACC_CLIENT.paint()">' + weeks.map((w) => '<option value="' + w + '"' + (w === wk ? ' selected' : '') + '>' + fmtD(w) + ' – ' + fmtD(A.addDays(w, 6)) + (w === cur ? ' (this week)' : '') + '</option>').join('') + '</select><span style="flex:1"></span>'
      + (b ? '<button class="p" onclick="ACC_CLIENT.dl(\'pdf\')">Download PDF</button><button onclick="ACC_CLIENT.dl(\'xlsx\')">Excel</button><button onclick="ACC_CLIENT.dl(\'txt\')">Text</button>' : '') + '</div>'
    if (!b) return o + '<p class="s">Nothing went live that week.</p></div>'
    if (CW.tg && b.target) o += bar({ target: b.target, bt: b.target, live: b.live, pending: b.pending, deleted: 0, leftTarget: Math.max(0, b.target - b.live), expected: 0, behind: 0, daysLeft: 0 }, '<b>' + h(brandName) + '</b>', wk === cur ? 'this week so far' : '', true)
      + b.types.filter((t) => t.target || t.live).map((t) => '<div class="s">' + h(t.name.charAt(0).toUpperCase() + t.name.slice(1)) + ': <b>' + t.live + '</b>' + (t.target ? ' of ' + t.target : '') + ' live' + (t.pending ? ' · ' + t.pending + ' being confirmed' : '') + '</div>').join('')
    else o += '<div class="s" style="margin-top:8px"><b>' + b.live + '</b> live' + (b.pending ? ' · ' + b.pending + ' being confirmed' : '') + '</div>'
    o += '<div class="acc-cl">' + b.items.filter((x) => x.state === 'live').slice(0, 60).map((x) => '<div class="acc-clr"><span class="acc-cld">' + fmtD(A.dayOf(x.at)) + '</span><span class="acc-clt"><b>' + h(A.TONE[x.type].charAt(0).toUpperCase() + A.TONE[x.type].slice(1)) + '</b>' + (x.sub ? ' · r/' + h(x.sub) : '') + (x.title ? '<br><span class="s">' + h(x.title) + '</span>' : '') + '</span><a class="btn sm" href="' + (typeof hrefOk === 'function' ? hrefOk(x.url) : h(x.url)) + '" target="_blank" rel="noopener">' + (x.type === 'post' ? 'View post' : 'View comment') + '</a></div>').join('') + '</div></div>'
    return o
  }
  let CWctx = null
  function paintClient() {
    if (!CWctx) return; const old = document.getElementById('acc_cw'); const html = clientCard(CWctx.name, CWctx.pieces, CWctx.tok, CWctx.bid)
    if (old) old.outerHTML = html; else { const app = document.getElementById('app'); const anchor = app && (app.querySelector('.donut') || app.querySelector('.kpi')); const box = anchor && anchor.closest('.cb, .kpi'); if (box) box.insertAdjacentHTML('afterend', html); else if (app) app.insertAdjacentHTML('beforeend', html) }
  }
  CW.paint = paintClient
  CW.dl = (fmt) => { if (!CWctx) return; const r = clientReport(CWctx.name, CWctx.pieces, CW.tg, CW.wk || A.weekOf(A.dayOf(Date.now()), 1).start); r.brands.forEach((b) => { b.items = b.items.filter((x) => x.state === 'live') }); if (!r.brands.length) return alert('Nothing went live that week.'); dlReport(r, fmt, CWctx.name) }
  if (typeof window.pView === 'function') { const v0 = window.pView; window.pView = function () { const out = v0.apply(this, arguments); try { if (typeof PT !== 'undefined' && PT.b) { CWctx = { name: PT.b.brand, pieces: (PT.b.pieces || []).filter((p) => p.url), tok: PT.tok, bid: PT.bid }; paintClient() } } catch (e) {} return out } }
  // the single-brand client link may already be loading when this file arrives: wait for its data, then add the box
  if (/^#client=/.test(location.hash)) { let n = 0; const iv = setInterval(() => { n++; if (window.CI && !document.getElementById('acc_cw')) { CWctx = { name: window.CN || '', pieces: window.CI.map((i) => Object.assign({ status: 'live' }, i)), tok: decodeURIComponent(location.hash.slice(8)), bid: null }; paintClient() } if (document.getElementById('acc_cw') || n > 100) clearInterval(iv) }, 300) }
  if (typeof window.bootClient === 'function') { const c0 = window.bootClient; window.bootClient = async function (tok) { const out = await c0.apply(this, arguments); try { if (window.CI) { CWctx = { name: window.CN || '', pieces: window.CI.map((i) => Object.assign({ status: 'live' }, i)), tok, bid: null }; paintClient() } } catch (e) {} return out } }

  /* when the section opens and there is no plan yet on a working day, make it (like the 07:00 timer does) */
  let autoTried = ''
  async function autoPlan() {
    if (U.plan || !U.res || autoTried === today()) return; autoTried = today()
    const hr = +A.hhmm(Date.now(), set().tz_min).slice(0, 2); if (hr < 7 || hr >= 19) return
    if (U.res.items.length) await makePlan(true)
  }

  /* ---------- the brand page box ---------- */
  function brandBox(bid) {
    if (!staff()) return ''
    if (!U.data) { if (U.err) return ''; loadAll().then(() => { if (ST.bid === bid) redraw() }); return '<div class="cb acc-box"><b>Accountability</b> <span class="s">loading…</span></div>' }
    // fresh numbers while the brand page is open (links pasted by the team show up here)
    if (Date.now() - (U.bbAt || 0) > 60000 && !U.bbBusy) { U.bbAt = Date.now(); U.bbBusy = true; loadAll(true).then(() => { U.bbBusy = false; U.resAll = null; if (ST.bid === bid && ST.tab === 'brands' && !(document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName))) draw(true) }, () => { U.bbBusy = false }) }
    // progress is shown for every brand with targets, also brands left out of the daily plan (e.g. a team member works it from the brand page)
    if (!U.resAll || U.resAllFor !== U.data) { try { const inp = input(); inp.choices = null; inp.set = Object.assign({}, inp.set, { plan_choices: null }); U.resAll = A.build(inp); U.resAllFor = U.data } catch (e) { U.resAll = U.res } }
    const w = (U.resAll && U.resAll.brands || []).find((b) => b.brand.id === bid) || (U.res && U.res.brands || []).find((b) => b.brand.id === bid)
    if (!w) return ''
    let o = '<div class="cb acc-box"><div class="row" style="margin:0;align-items:center">' + dot(w.none ? 'none' : w.status) + '<b>Accountability</b><span class="s">' + h(w.reason) + '</span><span style="flex:1"></span><button class="sm" onclick="ACU.editT(\'' + bid + '\',1)">' + (w.none ? 'Set weekly targets' : 'Edit targets') + '</button><button class="sm" onclick="ST.tab=\'acc\';ST.bid=null;draw()">Open Accountability partner</button></div>'
    if (!w.none) o += '<div class="acc-gs">' + A.TYPES.filter((k) => w.q[k].target).map((k) => bar(w.q[k], TL[k], '')).join('') + '</div>'
    if (false) o += '<div class="acc-mini">' + A.TYPES.filter((k) => w.q[k].target).map((k) => { const q = w.q[k]; return '<div><b>' + TL[k] + '</b><span>target ' + q.target + ' · with buffer ' + q.bt + ' · <b>done ' + q.live + '</b> · deleted ' + q.deleted + ' · left ' + q.leftTarget + '</span></div>' }).join('') + '</div>'
    try { const D = U.data, c = A.past7(D.pieces, A.taskMap(D.tasks, D.pieces), bid, Date.now()); o += '<div class="s" style="margin-top:6px"><b>Past 7 days:</b> ' + c.total.live + ' live · ' + c.total.pending + ' being confirmed · ' + c.total.deleted + ' deleted</div>' } catch (e) {}
    { const its = U.items.filter((x) => x.brand_id === bid), q = (k) => its.filter((x) => x.type === k).length
      o += '<div class="acc-bplan"><div class="row" style="margin:0;align-items:center"><b>Plan</b><span class="s">' + (U.plan ? (its.length ? its.length + ' item' + (its.length === 1 ? '' : 's') + " in today's plan" + (U.plan.status === 'pushed' ? ' (pushed)' : '') + ': ' + A.TYPES.filter(q).map((k) => q(k) + ' ' + A.TNAME[k]).join(', ') : "nothing for this brand in today's plan") : 'no plan for today yet') + '</span><span style="flex:1"></span>'
        + '<button class="sm" onclick="ACU.brandPlan(\'' + bid + '\',1)">' + "Add to today's plan</button>" + (!U.plan || U.plan.status === 'ready' ? '<button class="sm" onclick="ACU.brandPlan(\'' + bid + '\')">' + "Make today's plan for this brand</button>" : '') + '</div>'
        + (its.length ? '<ol class="acc-bpl">' + its.slice(0, 8).map((x) => '<li><span class="s">' + (x.at ? new Date(x.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) + ' · ' : '') + '</span>' + h(A.head(x)) + '</li>').join('') + (its.length > 8 ? '<li class="s">and ' + (its.length - 8) + ' more</li>' : '') + '</ol>' : '') + '</div>' }
    if (U.tg === bid) o += targetHtml(bid)
    return o + '</div>'
  }


  /* ---------- team hand-off: a part goes to one person; they see it on their own page ---------- */
  async function assign(part, uid) {
    const ids = U.items.filter((x) => x.part === part).map((x) => x.id); if (!ids.length) return
    const r = await sb.from('acc_items').update({ assignee: uid || null }).in('id', ids); if (r.error) return alert('Could not hand it over: ' + r.error.message)
    U.items.forEach((x) => { if (x.part === part) x.assignee = uid || null })
    const pn = (((U.data && U.data.profiles) || []).find((x) => x.id === uid) || {}).name
    toast(uid ? 'Part ' + part + ' handed to ' + (pn || 'the team member') + '. They see it on their page.' : 'Part ' + part + ' is not handed to anyone now'); redraw()
  }
  const partText = (part) => { const L = itemsAll(), xs = L.filter((x) => x.part === part), f = xs.length ? L.find((x) => bOf(x) === bOf(xs[0])) : null; return A.planText(xs, Object.assign({}, set(), { notes: f && f.part === part ? notes() : [] }), planTitle() + ' — part ' + part) }
  /* ---------- how long each brand's ready work lasts at today's pace ---------- */
  function workLeft() {
    const D = U.data, r = U.res; if (!D || !r) return []
    const tm = A.taskMap(D.tasks, D.pieces), out = []
    ;(r.brands || []).filter((b) => !b.none && b.q).forEach((b) => {
      const per = A.TYPES.reduce((a, k) => a + (b.q[k].base || 0), 0); if (!per) return
      const ready = A.units({ brandId: b.brand.id, tasks: D.tasks, pieces: D.pieces, drafts: D.drafts, tm }).reduce((a, u) => a + 1 + (u.type === 'post' ? (u.coms || []).length : 0), 0)
      out.push({ id: b.brand.id, name: b.brand.name, ready, per, days: Math.floor(ready / per) })
    })
    return out.sort((a, b) => a.days - b.days)
  }
  /* ---------- the Today box on the overview: everything that needs the owner today, with one button each ---------- */
  function todayBox() {
    if (!staff()) return ''
    if (!U.data) { if (!U.err) loadAll().then(redraw); return '<div class="cb acc-today"><b>Today</b> <span class="s">loading…</span></div>' }
    const p = U.plan, r = U.res, its = itemsAll(), rows = []
    const prog = its.length ? A.progress(its, piecesById(), Date.now(), set()) : null
    const add = (lvl, txt, btn) => rows.push('<li class="acc-td acc-td-' + lvl + '"><span>' + txt + '</span>' + (btn || '') + '</li>')
    const go = (label, js, p1) => '<button class="sm' + (p1 ? ' p' : '') + '" onclick="' + js + '">' + label + '</button>'
    if (!p) add('problem', "Today's plan is not made yet" + (r && r.items.length ? ' (' + r.items.length + ' items are ready)' : ''), go('Start my day', 'ACU.startDay()', 1))
    else if (p.status === 'ready') add('problem', "Today's plan is made (" + its.length + " items) but not pushed to the team", go('Open the plan', "ST.tab='acc';ST.bid=null;draw()", 1))
    else if (prog) add(prog.late.length ? 'warning' : 'ok', 'Plan pushed: ' + prog.live + ' of ' + its.length + ' live' + (prog.late.length ? ', <b>' + prog.late.length + ' late</b>' : ''), go('See the plan', "ST.tab='acc';ST.bid=null;draw()"))
    const nb = its.filter((x) => !x.assignee).length; if (p && its.length && nb && alertsOk()) add('warning', nb + ' plan item' + (nb === 1 ? ' is' : 's are') + ' not handed to anyone', go('Hand out parts', "ST.tab='acc';ST.bid=null;draw()"))
    const red = ((r && r.brands) || []).filter((b) => b.status === 'red'); if (red.length && alertsOk()) add('problem', 'Behind on ' + red.map((b) => h(b.brand.name)).join(', '), go('See why', "ST.tab='acc';ST.bid=null;draw()"))
    const low = workLeft().filter((x) => x.days < 2); if (low.length && alertsOk()) add('warning', 'Running out of ready work: ' + low.map((x) => h(x.name) + ' (' + (x.days ? x.days + ' day' : 'less than a day') + ')').join(', '), go('Find posts', "ST.tab='find';draw()"))
    const wait = Object.values((U.data && U.data.waiting) || {}).reduce((a, n) => a + (+n || 0), 0); if (wait) add('warning', wait + ' draft' + (wait === 1 ? ' is' : 's are') + ' waiting for approval', go('Approve drafts', "ST.tab='find';draw()"))
    try { const bp = (typeof BELLS !== 'undefined' && BELLS.rows || []).filter((a) => !a.resolved_at && a.level === 'problem' && !/^acc_/.test(a.key)); if (bp.length) add('problem', bp.length + ' problem' + (bp.length === 1 ? '' : 's') + ' in the bell: ' + bp.slice(0, 2).map((a) => h(a.title)).join('; '), go('Open the bell', 'bellOpen()')) } catch (e) {}
    try { const fx = typeof fixList === 'function' ? fixList().length : 0; if (fx) add('warning', fx + ' link' + (fx === 1 ? ' needs' : 's need') + ' fixing (broken, share link not opened, or wrong kind)', go('Fix links', 'ST.fixOpen=true;draw()')) } catch (e) {}
    try { if (typeof BAL !== 'undefined' && BAL.usd != null && BAL.usd < BAL_LOW) add('problem', 'AnyAPI balance is low: $' + BAL.usd.toFixed(2), go('Check', 'bellOpen()')) } catch (e) {}
    return '<section class="cb acc-today" aria-labelledby="acc_today_t"><div class="row" style="margin:0;align-items:center"><h3 id="acc_today_t" style="margin:0">What needs you today</h3><span style="flex:1"></span>' + (p ? '' : go('Start my day', 'ACU.startDay()', 1)) + '</div>'
      + (rows.length ? '<ul class="acc-tdl">' + rows.join('') + '</ul>' : '<p class="s" style="margin:8px 0 0">All clear. Nothing needs you right now.</p>') + '</section>'
  }
  // one click in the morning: the plan with your saved choices, then the plan opens with part 1 ready to copy
  async function startDay() {
    ST.tab = 'acc'; ST.bid = null; redraw()
    if (!U.plan) { U.choices = null; await makePlan(true) }
    setTimeout(() => { const e = document.getElementById('acc_plan'); if (e) e.scrollIntoView({ block: 'start', behavior: 'smooth' }) }, 80)
    if (U.items.length) toast("Today's plan is ready. Use Copy part or WhatsApp on each part, or hand parts to the team.")
  }
  /* ---------- a team member's own page: only their items for today ---------- */
  async function myItems() {
    if (U.mineAt && Date.now() - U.mineAt < 60000) return; U.mineAt = Date.now()
    try { const uid = me && me.id; if (!uid) return; const d = A.dayOf(Date.now()); const r = await sb.from('acc_items').select('*').eq('assignee', uid).eq('day', d).order('pos'); U.mine = r.error ? [] : (r.data || []).map(fromRow); redraw() } catch (e) {}
  }
  function mineHtml() {
    if (staff() || !me) return ''
    if (!U.mine) { myItems(); return '' }
    if (!U.mine.length) return ''
    const lines = U.mine.map((it) => '<li><b>' + it.pos + '.</b> ' + (it.at ? A.hhmm(it.at) + ' · ' : '') + h(A.head(it)) + '<pre class="acc-minet">' + h(A.itemText(Object.assign({}, it, { at: null })).split('\n').slice(1).join('\n').trim()) + '</pre></li>').join('')
    return '<section class="cb acc-mine" aria-labelledby="acc_mine_t"><h3 id="acc_mine_t" style="margin:0 0 6px">Your work for today (' + U.mine.length + ')</h3><p class="s">Handed to you in today\'s plan. Publish each one at its time, then paste its link on the task below.</p><ol class="acc-minel">' + lines + '</ol></section>'
  }

  /* ---------- paste all of today's links at once: each one is matched to its plan item ---------- */
  const pidOf = (u) => ((String(u || '').match(/\/comments\/([a-z0-9]+)/i) || [])[1] || '').toLowerCase()
  const subOfU = (u) => ((String(u || '').match(/\/r\/([^/]+)/i) || [])[1] || '').toLowerCase()
  const slugW = (u) => ((String(u || '').match(/\/comments\/[a-z0-9]+\/([^/?#]+)/i) || [])[1] || '').toLowerCase().split('_').filter((w) => w.length > 2)
  function matchLinks(text) {
    const byId = piecesById(), its = U.items.filter((x) => x.piece_id && !(byId[x.piece_id] || {}).url), taken = new Set(), out = [], miss = []
    const links = []; String(text || '').replace(/https?:\/\/[^\s<>"']+/g, (m) => { const u = typeof fullLink === 'function' ? fullLink(m) : m; if (/reddit\.com\/r\/[^/]+\/comments\//i.test(u) && !links.includes(u)) links.push(u); return m })
    const postUrl = (it) => { if (it.type !== 'post_comment') return it.thread || ''; const par = U.items.find((x) => x.pos === it.parent_pos); const pp = par && byId[par.piece_id]; return (pp && pp.url) || it.thread || '' }
    links.forEach((u) => {
      const isC = /\/comment\/[a-z0-9]+/i.test(u), pid = pidOf(u); let best = null
      if (isC) best = its.find((it) => !taken.has(it.id) && it.type !== 'post' && pidOf(postUrl(it)) === pid)
      else { const w = slugW(u); let sc = 0; its.filter((it) => !taken.has(it.id) && it.type === 'post' && (!subOfU(u) || String(it.sub || '').toLowerCase().split(/[ ,]+/).includes(subOfU(u)))).forEach((it) => { const tw = String(it.title || '').toLowerCase(), k = w.filter((x) => tw.includes(x)).length + 1; if (k > sc) { sc = k; best = it } }) }
      if (best) { taken.add(best.id); out.push({ it: best, url: u }) } else miss.push(u)
    })
    return { out, miss }
  }
  async function pasteLinks() {
    const box = document.getElementById('acc_pl'); const m = matchLinks(box ? box.value : ''); if (!m.out.length && !m.miss.length) return alert('Paste the Reddit links of today\'s published work first.')
    if (!confirm('Save ' + m.out.length + ' link' + (m.out.length === 1 ? '' : 's') + ' on their plan items?\n\n' + m.out.map((x) => '#' + x.it.pos + ' ← ' + x.url.replace('https://www.reddit.com', '')).join('\n').slice(0, 1500) + (m.miss.length ? '\n\n' + m.miss.length + ' link' + (m.miss.length === 1 ? '' : 's') + ' did not match any open item:\n' + m.miss.join('\n').slice(0, 600) : ''))) return
    let ok = 0, bad = []; for (const x of m.out) { const r = await sb.rpc('submit_link', { pid: x.it.piece_id, u: x.url }); if (r.error) bad.push('#' + x.it.pos + ': ' + r.error.message); else ok++ }
    try { await sb.rpc('acc_tick') } catch (e) {} try { if (typeof load === 'function') await load() } catch (e) {}
    U.plOpen = false; await loadAll(true); redraw(); toast(ok + ' link' + (ok === 1 ? '' : 's') + ' saved')
    if (bad.length) alert('Some links were not saved:\n\n' + bad.join('\n').slice(0, 1500))
  }
  /* ---------- the big reminder ---------- */
  function popup() {
    let el = document.getElementById('acc_pop')
    const show = alertsOk() && U.plan && A.needsPopup(U.plan, Date.now()) && !(ST.tab === 'acc' && document.getElementById('acc_plan'))
    if (!show) { if (el) el.remove(); return }
    const nB = new Set(U.items.map((x) => x.brand_id)).size
    const html = '<div class="acc-pop-in" role="alertdialog" aria-modal="true" aria-labelledby="acc_pop_t"><div class="acc-pop-ic" aria-hidden="true">!</div><h2 id="acc_pop_t">Today\'s work is ready: ' + U.plan.n_items + ' item' + (U.plan.n_items === 1 ? '' : 's') + ' across ' + nB + ' brand' + (nB === 1 ? '' : 's') + '.</h2><p>Push it to the team. This comes back on every page and every hour until you do.</p><div class="row" style="justify-content:center"><button class="p" onclick="ST.tab=\'acc\';ST.bid=null;document.getElementById(\'acc_pop\').remove();draw()">Open the plan</button><button onclick="ACU.push()">I\'ve pushed today\'s work</button><button onclick="ACU.snooze()">Snooze 1 hour</button></div></div>'
    if (!el) { el = document.createElement('div'); el.id = 'acc_pop'; el.className = 'acc-pop'; document.body.appendChild(el) }
    if (el.innerHTML !== html) el.innerHTML = html
  }
  async function tick() {
    if (!staff()) return
    try { if (!document.hidden && Date.now() - U.lastPlanCheck > 5 * MIN) { if (!U.data) await loadAll(); else { await loadPlan(); compute() } } } catch (e) {}
    popup()
  }
  setInterval(tick, MIN)

  /* ---------- hooking into the app ---------- */
  if (typeof window.navTabs === 'function') {
    const n0 = window.navTabs
    window.navTabs = function () { const t = n0.apply(this, arguments); if (staff()) { const i = t.findIndex((x) => x[0] === 'brands'); const lbl = 'Accountability partner' + (alertsOk() && U.plan && U.plan.status === 'ready' && U.plan.n_items ? ' (!)' : ''); t.splice(i + 1, 0, ['acc', lbl]) } return t }
  }
  if (typeof window.tabOk === 'function') { const t0 = window.tabOk; window.tabOk = function () { if (ST.tab === 'acc') return staff(); return t0.apply(this, arguments) } }
  if (typeof window.brandPage === 'function') {
    const b0 = window.brandPage
    window.brandPage = function () { const html = b0.apply(this, arguments); const b = ST.brands.find((x) => x.id === ST.bid); if (!b || b.status !== 'live' || b.archived_at) return html; const k = html.indexOf('<div class="cb strip">'); return k < 0 ? html + brandBox(b.id) : html.slice(0, k) + brandBox(b.id) + html.slice(k) }
  }
  if (typeof window.overviewView === 'function') { const o0 = window.overviewView; window.overviewView = function () { let t = ''; try { t = todayBox() + (typeof fixHtml === 'function' ? fixHtml() : '') } catch (e) {} return t + o0.apply(this, arguments) } }
  if (typeof window.workView === 'function') { const w0 = window.workView; window.workView = function () { let t = ''; try { t = mineHtml() } catch (e) {} return t + w0.apply(this, arguments) } }
  if (typeof window.draw === 'function') { const d0 = window.draw; window.draw = function () { const r = d0.apply(this, arguments); setTimeout(popup, 0); return r } }
  setTimeout(tick, 2500)

  /* ---------- the Viko assistant ---------- */
  if (window.VIKO && VIKO.tool) {
    const left = async () => { await loadAll(true); const rs = (U.res.brands || []).filter((b) => !b.none); if (!rs.length) return { done: 'No brand has weekly targets yet. Open Accountability partner and press Set targets.' }
      return { done: 'This week:\n' + rs.map((b) => '- ' + (b.status === 'green' ? '🟢' : b.status === 'yellow' ? '🟡' : '🔴') + ' **' + b.brand.name + '**: ' + A.TYPES.filter((k) => b.q[k].target).map((k) => b.q[k].leftTarget + ' ' + A.TNAME[k] + ' left (' + b.q[k].live + '/' + b.q[k].target + ' done)').join(', ')).join('\n') } }
    VIKO.tool('acc_left', "What is left this week for each brand's weekly targets (Accountability partner).", {}, [], { run: left })
    VIKO.tool('acc_make_plan', "Make today's work plan (Accountability partner). Replaces a plan that is not pushed yet. Optional choices in plain words, e.g. \"only comments, max 3 per brand, 20 in total\", \"Linguaschools only posts, cryptic-air only comments, everything for Close Collins\", \"at least 2 per brand\". Empty = the saved default.", { choices: { type: 'string', description: "The owner's choices in plain words, or empty" } }, [], { run: async (a) => { if (!U.data) await loadAll(); if (a && a.choices) U.choices = A.parseChoices(a.choices, planBrands()); await makePlan(true); const sm = (U.plan && U.plan.summary) || {}; return { done: U.msg + (sm.choices ? ' Choices used: ' + sm.choices + '.' : '') + ((sm.leftText || []).length ? ' Left out: ' + sm.leftText.join('; ') + '.' : '') + ' Open Accountability partner to check it.' } } })
    VIKO.tool('acc_push', "Mark today's planned work as pushed to the team (approved drafts in the plan become brand tasks).", {}, [], { write: true, about: () => "push today's work to the team (" + ((U.plan && U.plan.n_items) || 0) + ' items)', run: async () => { await loadAll(true); if (!U.plan) return { error: "There is no plan for today yet. Say \"make today's plan\" first." }; if (U.plan.status === 'pushed') return { done: 'Already pushed today.' }; const r = await sb.rpc('acc_push', { p_plan: U.plan.id }); if (r.error) return { error: r.error.message }; await loadAll(true); popup(); return { done: "Pushed today's work: " + U.items.length + ' items.' } } })
    VIKO.tool('acc_tell', 'Give the Accountability planner an instruction in plain words, e.g. "skip Dripify today", "Linguaschools first", "max 15 items a day", "start at 10:00", "avoid r/marketing".', { request: { type: 'string', description: 'The instruction' } }, ['request'], { write: true, admin: true, about: (a) => 'tell the planner: "' + String(a.request || '').slice(0, 120) + '"', run: async (a) => { const r = await addRule(a.request); return r ? { done: U.msg } : { error: 'Could not save it.' } } })
    VIKO.tool('acc_week_report', 'Open the weekly report (target vs live, every link) in the Accountability partner, ready to download as PDF, Word, Excel or Text.', { brand: { type: 'string', description: 'Brand name, or empty for all brands' }, last_week: { type: 'boolean', description: 'true for last week, false for this week' } }, [], { run: async (a) => { await loadAll(); const b = a.brand ? (U.data.brands || []).find((x) => x.name.toLowerCase().includes(String(a.brand).toLowerCase())) : null; U.rb = b ? b.id : ''; U.rw = a.last_week ? A.addDays(A.weekOf(today(), 1).start, -7) : ''; ST.tab = 'acc'; ST.bid = null; redraw(); setTimeout(() => { const e = document.getElementById('acc_rep'); if (e) e.scrollIntoView({ block: 'start', behavior: 'smooth' }) }, 300); const r = repData(); return { done: 'The weekly report is open (' + (b ? b.name : 'all brands') + ', week of ' + r.week.start + '): ' + r.live + ' live of ' + r.target + ' target. Press PDF, Word, Excel or Text to download it.' } } })
    // set a brand's targets from plain words or exact numbers; the person sees old and new before anything is saved
    const brandBy = (n) => { const bs = (U.data && U.data.brands) || [], t = String(n || '').toLowerCase().trim(); return t ? bs.find((b) => b.name.toLowerCase() === t) || bs.find((b) => b.name.toLowerCase().includes(t)) || A.findBrandIn(' ' + t + ' ', bs) : null }
    const newTarget = (a) => {
      const bs = (U.data && U.data.brands) || [], words = String(a.request || '')
      const p = words ? A.parseTarget(words + ' ' + (a.brand || ''), bs, today()) : {}
      const b = brandBy(a.brand) || (p.brand_id && bs.find((x) => x.id === p.brand_id)); if (!b) return { error: 'Which brand? I could not find "' + (a.brand || words) + '" among the live brands.' }
      const old = tmap()[b.id] || null, t = Object.assign({ period: 'week', posts: 0, cpp_min: 1, cpp_max: 2, comments: 0, replies: 0, days: [1, 2, 3, 4, 5, 6], week_start: 1, on: true }, old ? JSON.parse(JSON.stringify(old)) : {})
      ;['period', 'posts', 'cpp_min', 'cpp_max', 'comments', 'replies', 'start_on', 'end_on', 'buffer', 'on'].forEach((k) => { if (p[k] !== undefined) t[k] = p[k]; if (a[k] !== undefined && a[k] !== null && a[k] !== '') t[k] = a[k] })
      ;['posts', 'cpp_min', 'cpp_max', 'comments', 'replies'].forEach((k) => { t[k] = Math.max(0, Math.round(+t[k] || 0)) }); t.cpp_max = Math.max(t.cpp_min, t.cpp_max)
      if (!['week', 'month', 'total'].includes(t.period)) t.period = 'week'
      if (t.period === 'total') { t.start_on = t.start_on || today(); if (!t.end_on) t.end_on = A.addDays(t.start_on, 29) }
      if (old && ['period', 'posts', 'cpp_min', 'cpp_max', 'comments', 'replies', 'start_on', 'end_on', 'buffer', 'on'].every((k) => String(old[k] ?? '') === String(t[k] ?? ''))) return { error: 'That is already ' + b.name + "'s target: " + A.targetText(old) + '.' }
      return { b, old, t }
    }
    VIKO.tool('acc_set_target', "Set or change a brand's targets in the Accountability partner: per week, per month, or a total for a campaign with an end date. Give the brand and either a plain request (e.g. \"20 comments a month\", \"3 posts with 1-2 comments each a week\", \"40 comments total until 31 Dec\") or exact numbers. The person approves before it is saved.",
      { brand: { type: 'string', description: 'Brand name' }, request: { type: 'string', description: 'The target in plain words' }, period: { type: 'string', enum: ['week', 'month', 'total'] }, posts: { type: 'number' }, comments: { type: 'number', description: 'Comments on existing threads' }, cpp_min: { type: 'number', description: 'Comments under each new post, at least' }, cpp_max: { type: 'number', description: 'at most' }, replies: { type: 'number' }, start_on: { type: 'string', description: 'YYYY-MM-DD' }, end_on: { type: 'string', description: 'YYYY-MM-DD (needed for a total)' } }, ['brand'],
      { write: true, admin: true,
        about: (a) => { const x = newTarget(a); return x.error ? 'change targets (' + x.error + ')' : 'set ' + x.b.name + "'s targets to: " + A.targetText(x.t) + (x.old ? ' (now: ' + A.targetText(x.old) + ')' : ' (no targets yet)') },
        run: async (a) => { await loadAll(true); const x = newTarget(a); if (x.error) return { error: x.error }
          const row = { brand_id: x.b.id, period: x.t.period, on: x.t.on !== false, code: x.t.code || null, posts: x.t.posts, cpp_min: x.t.cpp_min, cpp_max: x.t.cpp_max, comments: x.t.comments, replies: x.t.replies, week_start: x.t.week_start ?? 1, days: x.t.days || [1, 2, 3, 4, 5, 6], start_on: x.t.start_on || null, end_on: x.t.end_on || null, buffer: x.t.buffer ?? null, updated_at: new Date().toISOString(), updated_by: me.id }
          const r = await sb.from('acc_targets').upsert(row); if (r.error) return { error: 'Could not save: ' + r.error.message }
          await loadAll(true); redraw(); return { done: 'Saved. ' + x.b.name + ': ' + A.targetText(x.t) + '. The next plan uses it; say "make today\'s plan" to plan with it now.' } } })
    // arrange today's plan a certain way (a post keeps its comments after it)
    VIKO.tool('acc_arrange', "Arrange today's plan in the Accountability partner: brands mixed, grouped by brand, posts first, comments first, or by subreddit; optionally put one brand's work at the top. The person approves first.",
      { how: { type: 'string', enum: Object.keys(A.ARRANGE) }, brand_first: { type: 'string', description: 'Brand whose work goes to the top (optional)' } }, [],
      { write: true,
        about: (a) => "arrange today's plan: " + (A.ARRANGE[a.how] || (a.brand_first ? 'keep the order' : A.ARRANGE.mix)) + (a.brand_first ? ', ' + ((brandBy(a.brand_first) || {}).name || a.brand_first) + ' first' : ''),
        run: async (a) => { await loadAll(true); if (!U.plan || !U.items.length) return { error: "There is no plan for today yet. Say \"make today's plan\" first." }
          const fb = a.brand_first ? brandBy(a.brand_first) : null; if (a.brand_first && !fb) return { error: 'I could not find the brand "' + a.brand_first + '".' }
          const how = A.ARRANGE[a.how] ? a.how : (fb ? 'keep' : 'mix')
          U.items = A.arrange(U.items, how, set(), fb ? fb.id : null)
          await saveOrder(); redraw()
          return { done: "Today's plan is arranged: " + (A.ARRANGE[how] || 'same order') + (fb ? ', ' + fb.name + ' first' : '') + '. ' + U.items.length + ' items, the gaps between them are kept. Open Accountability partner to see it.' } } })
    ;(VIKO.plans = VIKO.plans || []).push((q) => {
      const t = q.toLowerCase()
      if (/\bweekly report\b|\breport for (this|last) week\b/.test(t)) { const b = (U.data && U.data.brands || []).find((x) => t.includes(x.name.toLowerCase().split(' ')[0])); return { tool: 'acc_week_report', args: { brand: b ? b.name : '', last_week: /last week/.test(t) } } }
      if (/\b(arrange|order|sort|reorder|rearrange)\b.*\bplan\b|\bplan\b.*\b(posts first|comments first|by brand|by subreddit|mixed)\b|\b(first|at the top|top of)\b.*\bplan\b/.test(t)) {
        const how = /posts? first/.test(t) ? 'posts' : /comments? first/.test(t) ? 'comments' : /by brand|group/.test(t) ? 'brand' : /subreddit/.test(t) ? 'sub' : /mix/.test(t) ? 'mix' : ''
        const fm = t.match(/\b(?:put\s+)?([a-z0-9][\w .&'-]{1,40}?)\s+(?:first|at the top)\b/), fb = fm && !/^(posts?|comments?|the|brands?)$/.test(fm[1].trim()) ? brandBy(fm[1]) : null
        if (how || fb) return { tool: 'acc_arrange', args: { how: how || undefined, brand_first: fb ? fb.name : undefined } }
      }
      if (/\b(set|change|make|update)\b.*\btargets?\b|\btargets?\b.*\b(to|=)\s*\d|\b\d+\s*(new\s*)?(posts?|comments?|replies)\b.*\b(a|per|each|every|in)\s*(week|month|total)\b/.test(t)) {
        const p = A.parseTarget(q, (U.data && U.data.brands) || [], today()), b = p.brand_id && ((U.data && U.data.brands) || []).find((x) => x.id === p.brand_id)
        if (b) return { tool: 'acc_set_target', args: { brand: b.name, request: q } }
      }
      if (/^\s*(tell the planner|planner)\s*[:,-]?\s*/.test(t)) return { tool: 'acc_tell', args: { request: q.replace(/^\s*(tell the planner|planner)\s*[:,-]?\s*/i, '') } }
      if (/\bpush (today'?s|the|todays) (work|plan)\b/.test(t)) return { tool: 'acc_push', args: {} }
      if (/\b(make|build|create|regenerate|redo)\b.*\b(today'?s|todays|the daily|daily) plan\b|\bplan (for )?today\b/.test(t)) return { tool: 'acc_make_plan', args: {} }
      if (/\b(left|remaining|behind|on track)\b.*\b(this week|week)\b|\bweekly targets?\b/.test(t)) return { tool: 'acc_left', args: {} }
      return null
    })
  }

  /* ---------- styles ---------- */
  const css = document.createElement('style')
  css.textContent = [
    '.acc-dot{display:inline-block;width:12px;height:12px;border-radius:50%;margin-right:8px;flex:none;vertical-align:-1px}.acc-green{background:#1E8A5E}.acc-yellow{background:#E0A100}.acc-red{background:#C23B4E}.acc-none{background:#BAC6C3}',
    'span.acc-red{background:none;color:#C23B4E;font-weight:700}',
    '.acc-lights{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:10px;margin-top:12px}',
    '.acc-light{display:flex;align-items:flex-start;gap:6px;border:1px solid var(--ln);border-radius:12px;padding:10px 12px;border-left-width:5px}.acc-b-green{border-left-color:#1E8A5E}.acc-b-yellow{border-left-color:#E0A100}.acc-b-red{border-left-color:#C23B4E}.acc-b-none{border-left-color:#BAC6C3}',
    '.acc-push{display:flex;gap:14px;align-items:center;flex-wrap:wrap;justify-content:space-between;background:#FFF1E8;border:2px solid #FF5A1F;color:#5a2a10;border-radius:14px;padding:14px 18px;margin:14px 0;font-size:15px}',
    '.acc-msg{background:var(--blbg,#DDEDEE);border-radius:12px;padding:10px 14px;margin:12px 0}.acc-notes{background:#FBF0D6;color:#5C4010;border-radius:10px;padding:8px 12px;margin:8px 0}',
    '.acc-al{border-radius:12px;padding:10px 14px;margin:8px 0;border:1px solid var(--ln)}.acc-al-problem{background:#FBE3E6;border-color:#E9A9B3;color:#6b1622}.acc-al-warning{background:#FBF0D6;border-color:#EBCB85;color:#5C4010}.acc-al-info{background:#DDEDEE}',
    '.acc-al .sm{margin-top:6px}',
    '.acc-f{gap:12px;align-items:flex-end;flex-wrap:wrap}.acc-f label{display:flex;flex-direction:column;gap:4px}.acc-day div{display:flex;gap:6px;flex-wrap:wrap}.acc-day label{flex-direction:row;align-items:center;gap:3px}.acc-on{flex-direction:row!important;align-items:center}',
    '.acc-rules{display:flex;gap:6px;flex-wrap:wrap;margin-top:10px}.acc-x{border:0;background:none;padding:0 0 0 4px;font-size:15px;cursor:pointer;color:inherit;min-height:0}',
    '.acc-part{font-weight:800;color:#C2410C;margin:18px 0 6px;font-size:14px}',
    '.acc-it{border:1px solid var(--ln);border-radius:12px;padding:10px 12px;margin:6px 0;background:var(--surface,#fff);border-left:4px solid #93A3A0}.acc-ty-post{border-left-color:#FF5A1F}.acc-ty-post_comment{border-left-color:#1E6F78;margin-left:18px}.acc-ty-comment{border-left-color:#1E8A5E}.acc-ty-reply{border-left-color:#7a5cc2}',
    '.acc-it.drag{opacity:.4}.acc-grip{cursor:grab;color:#93A3A0;letter-spacing:-3px;padding-top:2px;user-select:none}',
    '.acc-body{white-space:pre-wrap;font-size:13.5px;margin:6px 0 0;max-height:4.4em;overflow:hidden;cursor:pointer;position:relative}.acc-body.on{max-height:none}',
    '.acc-btns{margin:6px 0 0;gap:6px}.acc-btns .sm{padding:4px 10px}',
    '.acc-more{position:relative;display:inline-block}.acc-more>summary{list-style:none;cursor:pointer}.acc-more>summary::-webkit-details-marker{display:none}.acc-more>summary::after{content:" \u25BE"}.acc-more-pop{position:absolute;right:0;top:calc(100% + 6px);z-index:30;min-width:260px;display:flex;flex-direction:column;gap:2px;background:var(--surface,#fff);border:1px solid var(--ln,#dfe5e3);border-radius:12px;box-shadow:0 12px 32px rgba(0,0,0,.16);padding:6px}.acc-more-pop>button,.acc-more-row>button{justify-content:flex-start!important;border:0!important;background:transparent!important;box-shadow:none!important;text-align:left;width:100%}.acc-more-pop button:hover{background:rgba(0,0,0,.05)!important}.acc-more-pop .dng{color:#C62828!important}.acc-more-row{display:flex;gap:2px}.acc-more-pop button{white-space:nowrap}html[data-ui=new] .acc-more-pop button{border:0!important;box-shadow:none!important;background:transparent!important;min-height:34px!important}html[data-ui=new] .acc-more-pop button:hover{background:var(--x-hover)!important}html[data-ui=new] .acc-more-pop .dng{color:var(--x-red)!important}',
    '.acc-folded>*:not(:first-child){display:none!important}.acc-folded{padding-bottom:12px!important}.acc-foldb{margin-left:auto!important;float:right}.row>.acc-foldb{float:none}',
    '.acc-box{border-left:5px solid #FF5A1F}.acc-mini{display:grid;gap:4px;margin-top:8px;font-size:13.5px}.acc-mini div{display:flex;gap:8px;flex-wrap:wrap}',
    '.acc-chart{width:100%;max-width:560px;height:auto;margin-top:8px}.acc-c-t{fill:#BAC6C3}.acc-c-d{fill:#1E8A5E}.acc-c-l{font-size:9px;fill:currentColor}.acc-sw{display:inline-block;width:10px;height:10px;border-radius:2px;vertical-align:0}i.acc-c-t{background:#BAC6C3}i.acc-c-d{background:#1E8A5E}',
    '.acc-gs{margin-top:12px}.acc-g{margin:8px 0}.acc-g-h{display:flex;gap:8px;align-items:baseline;flex-wrap:wrap}.acc-g-h b:last-child{margin-left:auto}.acc-g-big .acc-g-bar{height:20px}',
    '.acc-g-bar{position:relative;display:flex;height:12px;border-radius:99px;background:#EDF1F0;overflow:visible;margin:4px 0 2px}.acc-g-bar i{display:block;height:100%}.acc-g-bar i:first-child{border-radius:99px 0 0 99px}',
    '.g-done{background:#1E8A5E}.g-pend{background:#4FA3AC}.g-todo{background:#BAC6C3}.g-buf,.acc-sw-buf{background:repeating-linear-gradient(45deg,#D5DDDB 0 4px,#EDF1F0 4px 8px)}',
    '.g-exp{position:absolute;top:-4px;bottom:-4px;width:3px;background:#0E2A2E;border-radius:2px;margin-left:-1px}.g-tgt{position:absolute;top:-2px;bottom:-2px;width:2px;background:#FF5A1F;margin-left:-1px}',
    '.acc-g-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:12px;margin-top:12px}.acc-g-card{border:1px solid var(--ln);border-radius:12px;padding:8px 12px}.acc-g-card .acc-g:not(:first-child){padding-left:10px;font-size:13px}',
    '.acc-g-key{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-top:8px}',
    'html[data-theme=dark] .acc-g-bar{background:#272c2c}html[data-theme=dark] .g-exp{background:#e8f0ef}html[data-theme=dark] .acc-g-card{border-color:#3d4543}',
    '@media (max-width:640px){.acc-g-grid{grid-template-columns:1fr}}',
    '.acc-pv{border:1px dashed #93A3A0;border-radius:12px;padding:10px 12px;margin:10px 0}.acc-pv pre{white-space:pre-wrap;font:13px/1.45 inherit;font-family:inherit;max-height:420px;overflow:auto;margin:8px 0 0}',
    '.acc-cl{display:grid;gap:0;margin-top:12px;max-height:420px;overflow:auto;border-top:1px solid var(--ln)}.acc-clr{display:grid;grid-template-columns:64px 1fr auto;gap:12px;align-items:center;padding:10px 2px;border-bottom:1px solid var(--ln)}.acc-cld{font-variant-numeric:tabular-nums;color:var(--mu);font-size:13px}.acc-clt{min-width:0;font-size:14px}.acc-clr .btn{white-space:nowrap;text-decoration:none}',
    '@media(max-width:560px){.acc-clr{grid-template-columns:52px 1fr}.acc-clr .btn{grid-column:2;justify-self:start}}',
    '.acc-edit{padding:0!important;overflow:hidden}.acc-ehead{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:18px 22px;background:linear-gradient(135deg,var(--bl),var(--bl2));color:#fff}.acc-ehead h3{margin:2px 0 0;font-size:21px;font-weight:800;color:#fff}.acc-eyebrow{font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;opacity:.85}.acc-ehead .sm{background:rgba(255,255,255,.16);color:#fff;border-color:rgba(255,255,255,.35)}',
    '.acc-sec{padding:18px 22px;border-top:1px solid var(--ln)}.acc-sec:first-of-type{border-top:0}.acc-sec h4{display:flex;align-items:center;gap:10px;margin:0 0 14px;font-size:16px;font-weight:800;color:var(--tx)}.acc-step{display:inline-grid;place-items:center;width:26px;height:26px;border-radius:50%;background:var(--blbg);color:var(--bl2);font-size:13px;font-weight:800}',
    '.acc-tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:14px}.acc-grid2{display:grid;grid-template-columns:minmax(200px,280px) 1fr;gap:16px;align-items:end}.acc-num{display:flex;flex-direction:column;gap:6px;padding:12px 14px;border:1px solid var(--ln);border-radius:12px;background:var(--bg)}.acc-grid2 .acc-num{background:transparent;border:0;padding:0}',
    '.acc-lb{font-size:14px;font-weight:700;color:var(--tx)}.acc-lb i{font-style:normal;font-weight:500;color:var(--soft);font-size:12px;margin-left:4px}.acc-num input,.acc-num select{width:100%;box-sizing:border-box;min-height:44px;font-size:17px;font-weight:700;padding:8px 12px;border:1.5px solid var(--ln);border-radius:10px;background:#fff;color:var(--tx)}.acc-num input:focus,.acc-num select:focus{border-color:var(--bl);outline:3px solid var(--blbg);outline-offset:0}',
    '.acc-pair{grid-column:span 2}.acc-pairin{display:flex;align-items:flex-end;gap:10px}.acc-pairin label{flex:1;display:flex;flex-direction:column;gap:4px}.acc-dash{padding-bottom:12px;color:var(--soft);font-weight:700}.acc-perhint{margin:0;padding:12px 14px;border-radius:10px;background:var(--blbg);color:var(--bl2);font-size:14px;line-height:1.5}',
    '.acc-day{margin-bottom:14px}.acc-chips{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}.acc-chip{position:relative;cursor:pointer}.acc-chip input{position:absolute;opacity:0;width:1px;height:1px}.acc-chip span{display:inline-flex;align-items:center;justify-content:center;min-width:56px;min-height:44px;padding:0 14px;border:1.5px solid var(--ln);border-radius:999px;font-weight:700;color:var(--mu);background:#fff;transition:all .15s}.acc-chip input:checked+span{background:var(--bl);border-color:var(--bl);color:#fff}.acc-chip input:focus-visible+span{outline:3px solid var(--co);outline-offset:2px}',
    '.acc-switch{display:flex!important;flex-direction:row!important;align-items:center;gap:12px;padding:12px 14px;border:1px solid var(--ln);border-radius:12px;background:var(--bg);cursor:pointer}.acc-switch>span:last-child{display:flex;flex-direction:column}.acc-switch input{position:absolute;opacity:0;width:1px;height:1px}.acc-knob{flex:none;width:46px;height:26px;border-radius:999px;background:var(--ln);position:relative;transition:background .15s}.acc-knob:after{content:"";position:absolute;top:3px;left:3px;width:20px;height:20px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.25);transition:transform .15s}.acc-switch input:checked+.acc-knob{background:var(--gr)}.acc-switch input:checked+.acc-knob:after{transform:translateX(20px)}.acc-switch input:focus-visible+.acc-knob{outline:3px solid var(--co);outline-offset:2px}',
    '.acc-err{margin:8px 0 0;color:var(--rd);font-size:14px;font-weight:700}.acc-err[hidden]{display:none}.acc-efoot .p:disabled{opacity:.7;cursor:progress}.acc-efoot{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:16px 22px;border-top:1px solid var(--ln);background:var(--bg)}.acc-efoot p{margin:0;max-width:560px}.acc-efoot .p{min-height:46px;padding:0 26px;font-size:16px;font-weight:800}',
    '@media (max-width:640px){.acc-grid2{grid-template-columns:1fr}.acc-pair{grid-column:auto}.acc-efoot{flex-direction:column;align-items:stretch}.acc-sec,.acc-ehead{padding-left:16px;padding-right:16px}}',
    'html[data-theme=dark] .acc-num,html[data-theme=dark] .acc-switch,html[data-theme=dark] .acc-efoot{background:#0f181a}html[data-theme=dark] .acc-num input,html[data-theme=dark] .acc-num select,html[data-theme=dark] .acc-chip span{background:#18262a;color:#e6eeec;border-color:#33433f}html[data-theme=dark] .acc-lb,html[data-theme=dark] .acc-sec h4{color:#e6eeec}html[data-theme=dark] .acc-perhint{background:#14363a;color:#cfe9ea}html[data-theme=dark] .acc-step{background:#14363a;color:#9fd8dc}html[data-theme=dark] .acc-chip input:checked+span{background:#2a8f99;border-color:#2a8f99;color:#fff}',
    '.acc-rl{display:grid;gap:6px;margin-top:10px}.acc-ed{margin-top:8px;display:grid;gap:6px}.acc-ed label{display:grid;gap:4px}.acc-perhint{max-width:520px}',
    '.acc-mnu{position:relative}.acc-mnu>summary{list-style:none;cursor:pointer}.acc-mnu>summary::-webkit-details-marker{display:none}.acc-mnu>div{position:absolute;right:0;z-index:20;background:var(--surface,#fff);border:1px solid var(--ln);border-radius:12px;padding:6px;display:grid;gap:4px;min-width:250px;box-shadow:0 8px 24px rgba(0,0,0,.15)}.acc-mnu>div button{text-align:left}',
    'html[data-theme=dark] .acc-mnu>div{background:#141f22;border-color:#3d4543}',
    '.acc-t td{vertical-align:top}.acc-bar{display:flex;height:14px;border-radius:99px;overflow:hidden;background:#E3E9E7;margin:10px 0 6px}.acc-pb{display:flex;gap:14px;flex-wrap:wrap;margin-top:6px;font-size:13px}',
    '.acc-act{border:2px solid #C23B4E}html[data-theme=dark] .acc-bar{background:#272c2c}',
    '.acc-pop{position:fixed;inset:0;background:rgba(8,20,22,.55);z-index:9999;display:flex;align-items:center;justify-content:center;padding:16px}',
    '.acc-pop-in{background:#fff;color:#0E2A2E;max-width:520px;width:100%;border-radius:18px;padding:26px 24px;text-align:center;box-shadow:0 20px 60px rgba(0,0,0,.35);border-top:6px solid #FF5A1F}.acc-pop-in h2{margin:8px 0;font-size:21px}.acc-pop-in p{margin:0 0 16px}.acc-pop-in .row{gap:8px;flex-wrap:wrap}',
    '.acc-pop-ic{width:44px;height:44px;border-radius:50%;background:#FF5A1F;color:#fff;font-weight:900;font-size:26px;line-height:44px;margin:0 auto}',
    'html[data-theme=dark] .acc-push{background:#3a2214;color:#ffd9c2}html[data-theme=dark] .acc-it{background:#141f22}html[data-theme=dark] .acc-pop-in{background:#141f22;color:#e8f0ef}',
    'html[data-theme=dark] .acc-al-problem{background:#3b1820;color:#f6c9d0;border-color:#6d2a36}html[data-theme=dark] .acc-al-warning,html[data-theme=dark] .acc-notes{background:#3a2f16;color:#f2dab3;border-color:#715e35}html[data-theme=dark] .acc-msg,html[data-theme=dark] .acc-al-info{background:#16383D;color:#d5ecee}',
    'html[data-theme=dark] .acc-part{color:#ff9a6a}html[data-theme=dark] .acc-light{border-color:#3d4543}',
    '@media (max-width:640px){.acc-lights{grid-template-columns:1fr}.acc-ty-post_comment{margin-left:8px}.acc-push{font-size:14px}}',
    '.acc-whobar{display:flex;align-items:center;gap:14px;flex-wrap:wrap;border:2px solid #FF5A1F;background:#FFF4EE;border-radius:14px;padding:14px 18px;margin:12px 0}.acc-whobar>div{flex:1 1 360px}.acc-whobar-t{font-weight:800;font-size:16px;margin-bottom:2px}[data-theme=dark] .acc-whobar{background:#2A1A12}.acc-flash{outline:3px solid #FF5A1F;outline-offset:4px;border-radius:12px;transition:outline-color .6s}.acc-chbs{display:grid;gap:10px;margin-top:12px}.acc-chbs.all .acc-chb{display:none}.acc-chb{border:1px solid var(--ln,#d7e2e1);border-radius:12px;padding:12px 14px}.acc-chb.on{border-color:var(--bl)}.acc-chb-more{display:none;margin-top:6px}.acc-chb.on .acc-chb-more{display:block}.acc-chb-lim{display:flex;flex-wrap:wrap;gap:12px;margin-top:10px}.acc-chb-lim label{display:flex;flex-direction:column;gap:4px}.acc-chb-lim input{width:110px;min-height:44px}.acc-left ul{margin:6px 0 0 18px;padding:0}.acc-left li{margin:2px 0}#acc_ch .acc-efoot{display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between}@media (max-width:640px){.acc-chb-lim input{width:96px}#acc_ch .acc-efoot .row{width:100%}#acc_ch .acc-efoot .row button{flex:1}}html[data-theme=dark] .acc-chb{border-color:#2a3b3e}',
    '.acc-bplan{margin-top:10px;padding-top:10px;border-top:1px solid var(--ln,#e3ebea)}.acc-bpl{margin:6px 0 0 18px;padding:0}.acc-bpl li{margin:3px 0;font-size:14px}html[data-theme=dark] .acc-bplan{border-color:#2a3b3e}',
    '.acc-link{margin:8px 0 0;gap:6px;flex-wrap:nowrap}.acc-link input{flex:1;min-width:0;min-height:40px}.acc-undo{position:fixed;left:50%;bottom:20px;transform:translateX(-50%);z-index:9998;background:#0E2A2E;color:#fff;border-radius:12px;padding:10px 12px;display:flex;gap:10px;align-items:center;box-shadow:0 10px 30px rgba(0,0,0,.3);max-width:calc(100% - 24px)}.acc-undo button{background:#fff;color:#0E2A2E}',
    '.acc-part{display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between}.acc-partb{display:flex;gap:6px;align-items:center;flex-wrap:wrap}.acc-partb select{min-height:36px;font-size:14px}.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}',
    '.acc-today h3{font-size:18px}.acc-tdl{list-style:none;margin:10px 0 0;padding:0;display:grid;gap:8px}.acc-td{display:flex;gap:10px;align-items:center;justify-content:space-between;border-radius:10px;padding:10px 12px;border-left:4px solid #93A3A0;background:var(--surface,#f6f9f8)}.acc-td-problem{border-left-color:#d23c4b}.acc-td-warning{border-left-color:#e7a33e}.acc-td-ok{border-left-color:#2f9e6a}.acc-wl{margin:8px 0;display:flex;flex-wrap:wrap;gap:6px;align-items:center}',
    '.acc-mine{border-left:4px solid var(--bl)}.acc-minel{margin:6px 0 0 18px;padding:0}.acc-minel li{margin:8px 0}.acc-minet{white-space:pre-wrap;font:inherit;font-size:14px;background:var(--surface,#f6f9f8);border-radius:8px;padding:8px;margin:6px 0 0}',
    'html[data-theme=dark] .acc-td,html[data-theme=dark] .acc-minet{background:#18262a;color:#e8f0ef}@media (max-width:640px){.acc-td{flex-direction:column;align-items:flex-start}.acc-td button{width:100%}.acc-partb{width:100%}.acc-partb select{flex:1}}',
  ].join('')
  document.head.appendChild(css)

  /* ---------- buttons ---------- */
  let dragId = null
  Object.assign(U, {
    delIn, fixIn, skipIn, undoIn, chLink, nextBatch, whoPick, mvUp: (id) => U.mv(id, -1), mvDown: (id) => U.mv(id, 1),
    whoOpen: () => { chooser('set'); setTimeout(() => { const al = document.getElementById('acc_ch_all'); const w = document.getElementById('acc_who'); if (w) { w.scrollIntoView({ block: 'center', behavior: 'smooth' }); w.classList.add('acc-flash'); setTimeout(() => w.classList.remove('acc-flash'), 1600) } }, 150) }, bsToggle: () => { U.bsOpen = !U.bsOpen; redraw() }, ruleTxt: async (t) => { if (!confirm('Tell the planner: "' + t + '"?')) return false; await addRule(t); toast('The planner will ' + t); redraw(); return true }, RD, rdFile, rdRead, rdSet, rdApply, rdClear: () => { RD.rows = null; RD.text = ''; RD.loose = []; RD.err = ''; redraw() },
    pastToggle: () => { U.pastOpen = !U.pastOpen; if (U.pastOpen) U.past = null; redraw() }, pastView, pastDel, pastCopy: (n) => { const p = (U.past || []).find((x) => x.id === U.pastId); if (p) copy(pastPart(p, n), 'Part ' + n + ' copied') },
    view, brandBox, reload: async () => { U.data = null; U.err = ''; await loadAll(true); redraw() }, make: () => makePlan(false), chooser, chGo, rmBrand, clearBatch, pasteLinks, matchLinks, linkIn, undoRm, undoBar, assign, startDay, todayBox, workLeft, cpPart: (n) => copy(partText(n), 'Part ' + n + ' copied'), waPart: (n) => { window.open('https://wa.me/?text=' + encodeURIComponent(partText(n)).slice(0, 7000), '_blank', 'noopener') }, addTasks, addItems, brandPlan, addBrandPlan, chAll: (on) => { const w = document.getElementById('acc_who'); if (w) w.classList.toggle('all', on); const e = document.getElementById('acc_chbs'); if (e) { e.classList.toggle('all', on); if (!on) { const qp = document.querySelectorAll('#acc_ch input[name="acc_who"]:checked, #acc_ch input[name="acc_cl"]:checked').length; if (qp) U.whoPick(); else e.querySelectorAll('.acc-chb-on').forEach((x) => { x.checked = false; x.closest('.acc-chb').classList.remove('on') }); const n = document.getElementById('acc_who_n'); if (n && !qp) n.textContent = 'Tick the brands you want below, or use the quick pick above.' } } }, chReset: () => { U.chDraft = A.choicesOf({}); U.choices = null; redraw() }, push: pushToday, snooze, mv: move, rm: removeItem, swap: swapItem, dl,
    copy: () => copy(text(), 'Today\'s plan copied'), cp1: (id) => { const it = itemsAll().find((x) => x.id === id); if (it) copy(A.itemText(it, set().tz_min), 'Item ' + it.pos + ' copied') },
    editT: (bid, onBrand) => { U.tg = U.tg === bid ? null : bid; U.smode = null; redraw(); setTimeout(() => { const e = document.getElementById('acc_tg'); if (e) e.scrollIntoView({ block: 'center', behavior: 'smooth' }) }, 60) },
    preview: async (ch) => { U.msg = 'Making the preview…'; redraw(); try { await sb.functions.invoke('acc-plan', { body: { mode: 'preview', choices: ch || U.choices || null } }) } catch (e) {} const r = await sb.from('acc_settings').select('v').eq('k', 'preview').maybeSingle(); U.pv = r.data && r.data.v; U.msg = U.pv ? '' : 'Could not make the preview. Try again.'; redraw() },
    rep, rw: '', rb: '', rdel: false, dismiss, trashPlan, arrange: arrangePlan, saveEd: saveEdit, ed: null,
    edit: (id) => { U.ed = U.ed === id ? null : id; redraw() },
    smChange: (v) => { const t = tmap()[U.tg]; const g = (k) => document.getElementById('acct_' + k); if (t) { ;['posts', 'cpp_min', 'cpp_max', 'comments', 'replies', 'buffer'].forEach((k) => { const e = g(k); if (e) t[k] = e.value === '' ? null : +e.value }); const e = g('end_on'); if (e) t.end_on = e.value || null } U.smode = v; redraw() },
    perChange: (v) => { // keep what was typed, switch the period, draw the form again
      let t = tmap()[U.tg]; if (!t) { t = { brand_id: U.tg, _new: true }; U.data.targets = (U.data.targets || []).concat([t]) }
      const g = (k) => document.getElementById('acct_' + k)
      ;['posts', 'cpp_min', 'cpp_max', 'comments', 'replies', 'buffer'].forEach((k) => { const e = g(k); if (e) t[k] = e.value === '' ? null : +e.value })
      ;['start_on', 'end_on', 'code'].forEach((k) => { const e = g(k); if (e) t[k] = e.value || null })
      t.period = v; if (v === 'total' && !t.start_on) t.start_on = today(); if (v === 'total' && !t.end_on) t.end_on = A.addDays(t.start_on, 29)
      redraw() },
    cpPv: () => U.pv && copy(U.pv.text, 'Preview copied'),
    saveT: saveTarget, saveSet: saveSettings, rule: () => addRule(), dropRule, load: loadAll, popup, makePlan,
    dragS: (e) => { dragId = e.currentTarget.dataset.id; e.currentTarget.classList.add('drag'); try { e.dataTransfer.setData('text/plain', dragId) } catch (x) {} },
    dragD: (e) => { e.preventDefault(); const to = e.currentTarget.dataset.id; if (dragId && to) dropTo(dragId, to); dragId = null },
  })

  /* ---------- every button on this page: one press only, shows what it is doing, then what it did ---------- */
  const BL = {
    linkIn: ['Saving…', 'Saved ✓'], undoIn: ['Undoing…', 'Undone ✓'], nextBatch: ['Planning the next batch…', 'Added ✓'], ruleTxt: ['Saving…', 'Saved ✓'], chLink: [null, null], delIn: ['Marking…', 'Marked deleted ✓'], fixIn: ['Sending back…', 'Sent back ✓'], skipIn: ['Skipping…', 'Skipped ✓'],
    swap: ['Swapping…', 'Swapped ✓'], rm: ['Removing…', 'Removed ✓'], rmBrand: ['Taking out…', 'Taken out ✓'], clearBatch: ['Clearing…', 'Cleared ✓'], undoRm: ['Bringing back…', 'Brought back ✓'], mv: [null, null], arrange: ['Arranging…', 'Arranged ✓'],
    copy: [null, 'Copied ✓'], cp1: [null, 'Copied ✓'], cpPart: [null, 'Copied ✓'], cpPv: [null, 'Copied ✓'], pastCopy: [null, 'Copied ✓'], waPart: ['Opening…', 'Opened ✓'],
    dl: ['Preparing…', 'Downloaded ✓'], make: ['Making the plan…', 'Plan made ✓'], makePlan: ['Making the plan…', 'Plan made ✓'], push: ['Pushing…', 'Pushed ✓'], startDay: ['Starting…', 'Started ✓'],
    chGo: ['Saving…', 'Saved ✓'], chReset: [null, 'Reset ✓'], saveT: ['Saving…', 'Saved ✓'], saveSet: ['Saving…', 'Saved ✓'], saveEd: ['Saving…', 'Saved ✓'], rule: ['Adding…', 'Added ✓'], dropRule: ['Removing…', 'Removed ✓'],
    assign: ['Handing over…', 'Handed over ✓'], dismiss: ['Dismissing…', 'Dismissed ✓'], snooze: ['Snoozing…', 'Snoozed ✓'], trashPlan: ['Removing the plan…', 'Removed ✓'], preview: ['Making the preview…', 'Preview ready ✓'],
    reload: ['Refreshing…', 'Refreshed ✓'], rdRead: ['Reading…', 'Read ✓'], rdApply: ['Applying…', 'Applied ✓'], pasteLinks: ['Saving…', 'Saved ✓'], pastDel: ['Deleting…', 'Deleted ✓'], pastView: [null, null],
    brandPlan: ['Making…', 'Done ✓'], addItems: ['Adding…', 'Added ✓'], addTasks: ['Adding…', 'Added ✓'], addBrandPlan: ['Adding…', 'Added ✓'], rep: ['Working…', 'Done ✓'], again: ['Working…', 'Done ✓'],
  }
  const running = new Set()
  function flash(btn, txt, back) { if (!btn || !btn.isConnected) return; btn.textContent = txt; btn.classList.add('is-done'); setTimeout(() => { if (btn.isConnected) { btn.innerHTML = back; btn.classList.remove('is-done') } }, 1800) }
  Object.keys(BL).forEach((k) => {
    const fn = U[k]; if (typeof fn !== 'function' || fn._g) return
    const g = function (...args) {
      const ev = window.event, btn = ev && ev.target && ev.target.closest ? ev.target.closest('button,.btn') : null
      const key = k + ':' + args.filter((a) => a == null || typeof a !== 'object').join(',')
      if (running.has(key)) return // pressed again while still working: ignored
      const [work, done] = BL[k], back = btn ? btn.innerHTML : ''
      // watch for "cancel" in a question, or an error message, so "done" is only shown when it was really done
      let stopped = false; const oc = window.confirm, op = window.prompt, oa = window.alert
      window.confirm = (m) => { const r = oc.call(window, m); if (!r) stopped = true; return r }
      window.prompt = (m, d) => { const r = op.call(window, m, d); if (r === null) stopped = true; return r }
      window.alert = (m) => { stopped = true; return oa.call(window, m) }
      const undo = () => { window.confirm = oc; window.prompt = op; window.alert = oa }
      let res
      try { res = fn.apply(this, args) } catch (e) { undo(); toast('Something went wrong: ' + (e.message || e)); return }
      if (!res || typeof res.then !== 'function') { undo(); if (btn && done && !stopped && res !== false) flash(btn, done, back); return res }
      running.add(key)
      if (btn) { btn.disabled = true; btn.classList.add('is-busy'); btn.setAttribute('aria-busy', 'true'); if (work) btn.textContent = work }
      return res.then((v) => {
        undo(); running.delete(key)
        if (btn && btn.isConnected) { btn.disabled = false; btn.classList.remove('is-busy'); btn.removeAttribute('aria-busy'); if (done && !stopped && v !== false) flash(btn, done, back); else btn.innerHTML = back }
        return v
      }, (e) => {
        undo(); running.delete(key)
        if (btn && btn.isConnected) { btn.disabled = false; btn.classList.remove('is-busy'); btn.removeAttribute('aria-busy'); btn.innerHTML = back }
        toast('That did not work: ' + String((e && e.message) || e).slice(0, 140))
      })
    }
    g._g = 1; U[k] = g
  })
})()
