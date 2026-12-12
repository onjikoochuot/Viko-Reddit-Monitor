/* New design (preview) — page structure in the style of Linear, Attio, Notion and Frontify.
   Runs only when the new design is on. It reuses every existing function and saves nothing of its own,
   so the old design keeps working exactly as before.
   - Sticky page header: breadcrumbs, title, view switcher (List / Board / Grid), search, main action.
   - Brands: a data table with filter pills (status, client, who does the work), or a board, or a grid.
   - Brand page: the same header; the work as a list (as before) or as a board by status, with a side peek.
   - Side menu: workspace block on top and a short list of brands under Brands.
   - Loading text becomes a skeleton; empty pages get an empty-state card. */
(function () {
  'use strict'
  if (!(window.uiNext && window.uiNext.on())) return
  const G = (n) => { try { return (0, eval)(n) } catch (e) { return undefined } }
  const ST = () => G('typeof ST!=="undefined"?ST:null')
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
  const HUES = ['#E8590C', '#2F9E44', '#1C7ED6', '#AE3EC9', '#F08C00', '#0CA678', '#D6336C', '#5C7CFA', '#495057', '#E67700']
  const hue = (s) => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return HUES[h % HUES.length] }
  const mono = (s) => { const w = String(s || '?').split(/\s+/).filter(Boolean); return (w.length > 1 ? w[0][0] + w[1][0] : w[0].slice(0, 2)).toUpperCase() }
  const av = (name, size) => name ? '<span class="xav" style="--s:' + (size || 20) + 'px;background:' + hue(name) + '" title="' + esc(name) + '">' + esc(mono(name)) + '</span>' : '<span class="xav xav0" style="--s:' + (size || 20) + 'px" title="Nobody yet"></span>'
  const pname = (id) => { const s = ST(); const u = s && (s.profiles || []).find((x) => x.id === id); return u ? u.name : '' }
  const cname = (id) => { const s = ST(); const c = s && (s.clients || []).find((x) => x.id === id); return c ? c.name : '' }
  const counts = (bid) => { const o = { todo: 0, checking: 0, live: 0, removed: 0 }; (ST().pieces || []).forEach((p) => { if (p.brand_id === bid && !p._arc && o[p.status] != null) o[p.status]++ }); return o }
  const pill = (st) => { const m = { live: ['Live', 'live'], draft: ['Draft', 'todo'], todo: ['To do', 'todo'], checking: ['Confirming', 'checking'], removed: ['Deleted', 'removed'] }[st] || [st, '']; return '<span class="chip ' + m[1] + '">' + esc(m[0]) + '</span>' }
  const health = (c) => { const t = c.live + c.removed + c.checking + c.todo; if (!t) return '<span class="xbar xbar0"></span>'; return '<span class="xbar" title="' + c.live + ' live, ' + c.checking + ' confirming, ' + c.removed + ' deleted, ' + c.todo + ' to do">' + [[c.live, 'var(--x-green)'], [c.checking, 'var(--x-blue)'], [c.removed, 'var(--x-red)'], [c.todo, 'var(--x-amber)']].map(([v, col]) => v ? '<i style="flex:' + v + ';background:' + col + '"></i>' : '').join('') + '</span>' }
  const pct = (c) => c.live + c.removed ? Math.round(c.live / (c.live + c.removed) * 100) + '%' : '-'
  const by = (k, dir) => (a, b) => (a[k] < b[k] ? -1 : a[k] > b[k] ? 1 : 0) * (dir || 1)

  /* ---------- the page header ---------- */
  function head(o) {
    const crumbs = (o.crumbs || []).map((c, i, a) => (i ? '<span class="xsep" aria-hidden="true">/</span>' : '') + (c[1] && i < a.length - 1 ? '<button class="xcr" onclick="' + c[1] + '">' + esc(c[0]) + '</button>' : '<span class="xcr xcr-on">' + esc(c[0]) + '</span>')).join('')
    const views = o.views ? '<div class="xseg" role="tablist" aria-label="View">' + o.views.map(([k, l, ic]) => '<button role="tab" aria-selected="' + (o.view === k) + '" class="' + (o.view === k ? 'on' : '') + '" onclick="' + o.onView + "('" + k + "')" + '">' + (ic || '') + esc(l) + '</button>').join('') + '</div>' : ''
    const search = o.search ? '<label class="xsearch"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input id="' + o.search.id + '" placeholder="' + esc(o.search.ph) + '" value="' + esc(o.search.val || '') + '" oninput="' + o.search.oninput + '" aria-label="' + esc(o.search.ph) + '"><kbd>/</kbd></label>' : ''
    return '<div class="xph"><div class="xph1"><div class="xcrumbs" role="navigation" aria-label="Breadcrumb">' + crumbs + '</div><div class="xph-r">' + (o.right || '') + '</div></div>'
      + '<div class="xph2"><div class="xtitle"><h1>' + o.title + '</h1>' + (o.meta || '') + '</div><div class="xph-r">' + views + search + (o.actions || '') + '</div></div></div>'
  }
  const IC = {
    list: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/></svg>',
    board: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="4" width="5" height="16" rx="1"/><rect x="10" y="4" width="5" height="10" rx="1"/><rect x="17" y="4" width="4" height="13" rx="1"/></svg>',
    grid: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="3" width="8" height="8" rx="1"/><rect x="13" y="3" width="8" height="8" rx="1"/><rect x="3" y="13" width="8" height="8" rx="1"/><rect x="13" y="13" width="8" height="8" rx="1"/></svg>',
  }
  const strip = (html, drop) => { const d = document.createElement('div'); d.innerHTML = html; drop(d); return d }

  /* ---------- Brands page ---------- */
  const oBrandsView = window.brandsView, oBrandsList = window.brandsList
  window.xBV = (v) => { ST().xbv = v; try { localStorage.setItem('rm_xbv', v) } catch (e) {} G('draw')() }
  window.xBF = (k, v) => { ST()[k] = v; const e = document.getElementById('bgl'); if (e) e.innerHTML = window.brandsList(); else G('draw')() }
  window.xOpen = (id) => { const s = ST(); s.bid = id; s.panel = ''; s.q = ''; G('draw')(); window.scrollTo(0, 0) }
  window.xSort = (k) => { const s = ST(); s.xsort = s.xsort === k ? '-' + k : k; window.xBF('xsort', s.xsort) }
  function shown() {
    const s = ST(), base = typeof G('bsShown') === 'function' ? G('bsShown')() : s.brands
    const cls = xArr('xcl'), who = xArr('xas')
    return base.filter((b) => (!cls.length || cls.includes(b.client_id || '-')) && whoOk(b, who))
  }
  /* filters can hold several choices: clients, and who does the work (me, admins, managers, team members, nobody, or people) */
  function xArr(k) { const s = ST(), v = s[k]; if (Array.isArray(v)) return v; if (v) { s[k] = [v]; return s[k] } if (v == null) { try { const j = JSON.parse(localStorage.getItem('rm_' + k) || '[]'); s[k] = Array.isArray(j) ? j : [] } catch (e) { s[k] = [] } return s[k] } return [] }
  function whoOk(b, who) {
    if (!who.length) return true
    const s = ST(), me0 = G('typeof me!=="undefined"?me:null'), u = (s.profiles || []).find((x) => x.id === b.assignee), role = (u && u.role) || ''
    const mine = b.access !== 'member' || !b.assignee // brands not given to anyone are the admin's own
    return who.some((w) => (w === 'me' && me0 && (b.assignee === me0.id || (mine && b.access !== 'open' && /admin/.test(me0.role || '')))) || (w === 'admins' && (/admin/.test(role) || (mine && b.access !== 'open'))) || (w === 'managers' && /manager/.test(role)) || (w === 'members' && u && !/admin|manager/.test(role)) || (w === 'open' && b.access === 'open') || (w === '-' && mine) || w === b.assignee)
  }
  window.xMulti = (k, v, on) => { const a = xArr(k).slice(), i = a.indexOf(v); if (on && i < 0) a.push(v); if (!on && i >= 0) a.splice(i, 1); ST()[k] = a; try { localStorage.setItem('rm_' + k, JSON.stringify(a)) } catch (e) {} const e = document.getElementById('bgl'); if (e) e.innerHTML = window.brandsList(); const lb = document.getElementById('xml_' + k); if (lb) lb.textContent = xLbl(k); const w = document.getElementById('xmw_' + k); if (w) w.classList.toggle('on', a.length > 0) }
  window.xClear = () => { const s = ST(); s.xcl = []; s.xas = []; try { localStorage.removeItem('rm_xcl'); localStorage.removeItem('rm_xas') } catch (e) {} G('draw')() }
  const WHO0 = [['me', 'Me'], ['admins', 'Admins'], ['managers', 'Managers'], ['members', 'Team members'], ['open', 'Anyone with the work link'], ['-', 'Not given to anyone']]
  function xOpts(k) { const s = ST(); return k === 'xcl' ? (s.clients || []).filter((c) => !c.paused_at).slice().sort(by('name')).map((c) => [c.id, c.name]).concat([['-', 'No client']]) : WHO0.concat((s.profiles || []).filter((u) => u.status === 'active').sort(by('name')).map((u) => [u.id, u.name])) }
  function xLbl(k) { const a = xArr(k), o = xOpts(k); if (!a.length) return k === 'xcl' ? 'Any' : 'Anyone'; const n = a.map((v) => (o.find((x) => x[0] === v) || [v, '?'])[1]); return n.length > 2 ? n.slice(0, 2).join(', ') + ' +' + (n.length - 2) : n.join(', ') }
  function xMultiHtml(k, title) {
    const a = xArr(k)
    return '<details class="xmulti' + (a.length ? ' on' : '') + '" id="xmw_' + k + '"><summary><span>' + title + '</span><b id="xml_' + k + '">' + esc(xLbl(k)) + '</b></summary><div class="xmulti-pop">'
      + xOpts(k).map(([v, l], i) => (k === 'xas' && i === WHO0.length ? '<div class="xmulti-sep">People</div>' : '') + '<label><input type="checkbox"' + (a.includes(v) ? ' checked' : '') + ' onchange="xMulti(\'' + k + '\',\'' + v + '\',this.checked)"> ' + esc(l) + '</label>').join('')
      + '</div></details>'
  }
  window.brandsView = function () {
    const s = ST(); if (s.xbv == null) { try { s.xbv = localStorage.getItem('rm_xbv') || 'list' } catch (e) { s.xbv = 'list' } }
    const d = strip(oBrandsView(), (d) => { [...d.children].forEach((el) => { if (el.matches('.row') && (el.querySelector('h1') || el.querySelector('#bq'))) el.remove() }) })
    const nA = s.brands.filter((b) => b.archived_at).length
    const adm = typeof G('isAdminU') === 'function' && G('isAdminU')(), canAdd = typeof G('can') !== 'function' || G('can')('brand_add')
    const actions = (adm ? '<button onclick="wdaOpen()">Upload work done</button>' : '') + (canAdd ? '<button class="p" onclick="newBrand()">+ New brand</button>' : '')
    const seg = (key, opts) => '<div class="xseg xseg-sm">' + opts.map(([k, l]) => '<button class="' + ((s[key] || opts[0][0]) === k ? 'on' : '') + '" onclick="ST.' + key + "='" + k + "';draw()" + '">' + l + '</button>').join('') + '</div>'
    const clients = (s.clients || []).slice().sort(by('name'))
    const people = (s.profiles || []).filter((u) => u.status === 'active').sort(by('name'))
    const filt = '<div class="xfilters">'
      + seg('bv', [['active', 'Active ' + (s.brands.length - nA)], ['archived', 'Archived ' + nA], ['trash', 'Trash ' + ((s.trashB || []).length)]])
      + ((s.pausedB || []).length ? '<button class="xfp" onclick="ST.tab=\'paused\';draw()">Paused ' + s.pausedB.length + '</button>' : '')
      + '<span class="xdiv"></span>'
      + seg('bf', [['all', 'All'], ['live', 'Live'], ['draft', 'Draft']])
      + xMultiHtml('xcl', 'Client') + xMultiHtml('xas', 'Done by') + '<label hidden class="xsel' + (s.xcl ? ' on' : '') + '"><span>Client</span><select onchange="xBF(\'xcl\',this.value)"><option value="">Any</option>' + clients.map((c) => '<option value="' + c.id + '"' + (s.xcl === c.id ? ' selected' : '') + '>' + esc(c.name) + '</option>').join('') + '</select></label>'
      + '<label hidden class="xsel' + (s.xas ? ' on' : '') + '"><span>Done by</span><select onchange="xBF(\'xas\',this.value)"><option value="">Anyone</option><option value="-"' + (s.xas === '-' ? ' selected' : '') + '>Nobody yet</option>' + people.map((u) => '<option value="' + u.id + '"' + (s.xas === u.id ? ' selected' : '') + '>' + esc(u.name) + '</option>').join('') + '</select></label>'
      + '<button class="xfp' + (s.bg ? ' on' : '') + '" onclick="ST.bg=ST.bg?0:1;draw()">Group by client</button>'
      + ((xArr('xcl').length || xArr('xas').length) ? '<button class="xfp xclear" onclick="xClear()">Clear filters</button>' : '')
      + '</div>'
    return head({
      crumbs: [['Viko workspace', "ST.tab='overview';ST.bid=null;draw()"], ['Brands']], title: 'Brands <span class="xcount">' + (s.brands.length - nA) + '</span>',
      views: [['list', 'List', IC.list], ['board', 'Board', IC.board], ['grid', 'Grid', IC.grid]], view: s.xbv, onView: 'xBV',
      search: { id: 'bq', ph: 'Search brands or clients', val: s.bq, oninput: "ST.bq=this.value;document.getElementById('bgl').innerHTML=brandsList()" },
      actions,
    }) + filt + d.innerHTML
  }
  window.brandsList = function () {
    const s = ST(); if (s.bv === 'trash') return oBrandsList()
    let bs = shown()
    if (!bs.length) return '<div class="xempty"><div class="xempty-i">' + IC.grid + '</div><h2>No brands match</h2><p>Try another filter or clear the search.</p><button onclick="ST.xcl=\'\';ST.xas=\'\';ST.bq=\'\';ST.bf=\'all\';draw()">Clear filters</button></div>'
    const sk = s.xsort || 'name', dir = sk[0] === '-' ? -1 : 1, key = sk.replace('-', '')
    const rows = bs.map((b) => { const c = counts(b.id); return { b, c, name: b.name.toLowerCase(), client: cname(b.client_id).toLowerCase(), who: pname(b.assignee).toLowerCase(), live: c.live, todo: c.todo, removed: c.removed, pct: c.live + c.removed ? c.live / (c.live + c.removed) : -1, due: b.due_on || '9999' } })
    rows.sort(by(key, dir))
    const sel = s.bsel || {}, tick = typeof G('bsTick') === 'function'
    if (s.xbv === 'board') {
      const cols = [['draft', 'Draft'], ['live', 'Live']]
      return '<div class="xboard">' + cols.map(([k, l]) => { const xs = rows.filter((r) => (r.b.status || 'draft') === k); return '<section class="xcol"><div class="xch">' + pill(k) + '<b>' + l + '</b><span>' + xs.length + '</span></div>' + xs.map((r) => card(r)).join('') + (xs.length ? '' : '<div class="xcol-e">Nothing here</div>') + '</section>' }).join('') + '</div>'
    }
    if (s.xbv === 'grid') return '<div class="xgrid">' + rows.map((r) => '<button class="xtile" onclick="xOpen(\'' + r.b.id + '\')"><span class="xtile-m" style="background:' + hue(r.b.name) + '">' + esc(mono(r.b.name)) + '</span><span class="xtile-t"><b>' + esc(r.b.name) + '</b><span>' + esc(cname(r.b.client_id) || 'No client') + '</span></span>' + health(r.c) + '<span class="xtile-n"><span><b>' + r.c.live + '</b> live</span><span><b>' + r.c.todo + '</b> to do</span><span><b>' + pct(r.c) + '</b> kept</span></span></button>').join('') + '</div>'
    const th = (k, l, cls) => '<th class="' + (cls || '') + '"><button class="xth' + (key === k ? ' on' : '') + '" onclick="xSort(\'' + k + '\')">' + l + (key === k ? (dir > 0 ? ' ↑' : ' ↓') : '') + '</button></th>'
    const tr = (r) => '<tr onclick="if(!event.target.closest(\'input,button,a,select\'))xOpen(\'' + r.b.id + '\')">'
      + (tick ? '<td class="xck"><input type="checkbox" aria-label="Tick ' + esc(r.b.name) + '"' + (sel[r.b.id] ? ' checked' : '') + ' onclick="event.stopPropagation()" onchange="bsTick(\'' + r.b.id + '\',this.checked)"></td>' : '')
      + '<td><span class="xname"><span class="xmono" style="background:' + hue(r.b.name) + '">' + esc(mono(r.b.name)) + '</span><b>' + esc(r.b.name) + '</b></span></td>'
      + '<td class="xmu">' + esc(cname(r.b.client_id) || '—') + '</td>'
      + '<td><span class="xwho">' + av(pname(r.b.assignee)) + '<span>' + esc(pname(r.b.assignee) || (r.b.access === 'open' ? 'Anyone with link' : 'Nobody yet')) + '</span></span></td>'
      + '<td>' + pill(r.b.status || 'draft') + '</td>'
      + '<td class="xn">' + r.c.live + '</td><td class="xn">' + r.c.todo + '</td><td class="xn">' + r.c.removed + '</td>'
      + '<td class="xh">' + health(r.c) + '<span class="xn">' + pct(r.c) + '</span></td>'
      + '<td class="xmu">' + (r.b.due_on ? esc(G('fd')(r.b.due_on)) : '') + '</td></tr>'
    let body = ''
    if (s.bg) {
      const groups = {}; rows.forEach((r) => { const k = cname(r.b.client_id) || 'No client'; (groups[k] = groups[k] || []).push(r) })
      Object.keys(groups).sort().forEach((g) => { body += '<tr class="xgrp"><td colspan="' + (tick ? 10 : 9) + '">' + av(g, 18) + '<b>' + esc(g) + '</b><span>' + groups[g].length + '</span></td></tr>' + groups[g].map(tr).join('') })
    } else body = rows.map(tr).join('')
    return '<div class="xtable-w"><table class="xtable"><thead><tr>' + (tick ? '<th class="xck"></th>' : '') + th('name', 'Brand') + th('client', 'Client') + th('who', 'Done by') + '<th>Status</th>' + th('live', 'Live', 'xn') + th('todo', 'To do', 'xn') + th('removed', 'Deleted', 'xn') + th('pct', 'Still live') + th('due', 'Due') + '</tr></thead><tbody>' + body + '</tbody></table></div>'
  }
  function card(r) { return '<button class="xcard" onclick="xOpen(\'' + r.b.id + '\')"><span class="xname"><span class="xmono" style="background:' + hue(r.b.name) + '">' + esc(mono(r.b.name)) + '</span><b>' + esc(r.b.name) + '</b></span><span class="xmu">' + esc(cname(r.b.client_id) || 'No client') + '</span>' + health(r.c) + '<span class="xcard-f"><span>' + r.c.live + ' live · ' + r.c.todo + ' to do</span>' + av(pname(r.b.assignee)) + '</span></button>' }

  /* ---------- Brand page ---------- */
  const oBrandPage = window.brandPage, oListHtml = window.listHtml
  window.xTV = (v) => { ST().xtv = v; try { localStorage.setItem('rm_xtv', v) } catch (e) {} G('draw')() }
  window.brandPage = function () {
    const s = ST(), b = s.brands.find((x) => x.id === s.bid); if (!b) return oBrandPage()
    if (s.xtv == null) { try { s.xtv = localStorage.getItem('rm_xtv') || 'list' } catch (e) { s.xtv = 'list' } }
    let acts = ''
    const d = strip(oBrandPage(), (d) => {
      const first = d.firstElementChild; if (first && first.tagName === 'BUTTON' && /All brands/.test(first.textContent)) first.remove()
      const hr = [...d.children].find((el) => el.matches('.row') && el.querySelector('h1'))
      if (hr) { hr.querySelector('h1').remove(); [...hr.children].forEach((el) => { if (el.matches('.chip') || (el.matches('.s') && !el.querySelector('button'))) el.remove() }); acts = hr.innerHTML; hr.remove() }
      const sr = d.querySelector('#tq'); if (sr) { const row = sr.closest('.row'); if (row) row.remove() }
    })
    const cl = cname(b.client_id), who = pname(b.assignee)
    const meta = pill(b.status === 'live' ? 'live' : 'draft') + '<span class="xmeta">' + av(who) + esc(who ? 'Done by ' + who : (b.access === 'open' ? 'Anyone with the work link' : 'Not given to anyone yet')) + '</span>' + (b.due_on ? '<span class="xmeta">Due ' + esc(G('fd')(b.due_on)) + '</span>' : '')
    return head({
      crumbs: [['Brands', "ST.bid=null;ST.panel='';draw()"]].concat(cl ? [[cl, "ST.bid=null;ST.panel='';ST.xcl=['" + b.client_id + "'];draw()"]] : []).concat([[b.name]]),
      title: '<span class="xmono xmono-l" style="background:' + hue(b.name) + '">' + esc(mono(b.name)) + '</span>' + esc(b.name), meta,
      right: acts, views: [['list', 'List', IC.list], ['board', 'Board', IC.board]], view: s.xtv, onView: 'xTV',
      search: { id: 'tq', ph: 'Search this brand', val: s.q, oninput: "ST.q=this.value;ST.lim=30;document.getElementById('bl').innerHTML=listHtml(ST.brands.find(x=>x.id===ST.bid))" },
    }) + d.innerHTML
  }
  window.listHtml = function (b) {
    const s = ST(); if (s.xtv !== 'board' || !b) return oListHtml.apply(this, arguments)
    const q = String(s.q || '').trim().toLowerCase()
    const ts = {}; (s.tasks || []).forEach((t) => { if (t.brand_id === b.id && !t.archived_at) ts[t.id] = t })
    const ps = (s.pieces || []).filter((p) => p.brand_id === b.id && !p._arc && ts[p.task_id] && (!q || ((p.ptitle || '') + ' ' + (p.body || '') + ' ' + (ts[p.task_id].sub || '') + ' ' + (p.url || '')).toLowerCase().includes(q)))
    const cols = [['todo', 'To do'], ['checking', 'Confirming'], ['live', 'Live'], ['removed', 'Deleted']]
    return '<div class="xboard xboard-4">' + cols.map(([k, l]) => { const xs = ps.filter((p) => p.status === k).sort((a, b) => String(b.published_at || b.created_at || '').localeCompare(String(a.published_at || a.created_at || ''))); return '<section class="xcol"><div class="xch">' + pill(k) + '<b>' + l + '</b><span>' + xs.length + '</span></div>' + xs.slice(0, 60).map((p) => { const t = ts[p.task_id]; return '<button class="xcard" onclick="xPeek(\'' + p.id + '\')"><span class="xk">' + (p.kind === 'post' ? 'Post' : 'Comment') + ' · r/' + esc(t.sub || '?') + (t.seq ? '<span class="xmu"> #' + t.seq + '</span>' : '') + '</span><span class="xtx">' + esc((p.ptitle ? p.ptitle + ' — ' : '') + (p.body || '')) + '</span>' + (p.published_at ? '<span class="xmu xsm">' + esc(new Date(p.published_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })) + '</span>' : '') + '</button>' }).join('') + (xs.length > 60 ? '<div class="xcol-e">+' + (xs.length - 60) + ' more: use the list view or search</div>' : '') + (xs.length ? '' : '<div class="xcol-e">Nothing here</div>') + '</section>' }).join('') + '</div>'
  }
  const safeU = (u) => (/^https?:\/\//i.test(String(u || '')) ? String(u) : '#')
  window.xPeek = function (pid) {
    const s = ST(), p = (s.pieces || []).find((x) => x.id === pid); if (!p) return
    const t = (s.tasks || []).find((x) => x.id === p.task_id) || {}
    let el = document.getElementById('xpeek'); if (!el) { el = document.createElement('aside'); el.id = 'xpeek'; el.setAttribute('aria-label', 'Details'); document.body.appendChild(el) }
    const link = p.url ? (typeof window.fullLink === 'function' ? window.fullLink(p.url) : p.url) : ''
    el.innerHTML = '<div class="xpk-h">' + pill(p.status) + '<b>' + (p.kind === 'post' ? 'Post' : 'Comment') + ' in r/' + esc(t.sub || '?') + '</b><button class="xpk-x" aria-label="Close" onclick="document.getElementById(\'xpeek\').classList.remove(\'on\')">✕</button></div><div class="xpk-b">'
      + (p.ptitle ? '<h2>' + esc(p.ptitle) + '</h2>' : '') + '<div class="xpk-text">' + esc(p.body || '') + '</div>'
      + (t.thread ? '<div class="xkv"><span>Thread</span><a href="' + esc(safeU(t.thread)) + '" target="_blank" rel="noopener">' + esc(t.thread) + '</a></div>' : '')
      + (link ? '<div class="xkv"><span>Our link</span><a href="' + esc(safeU(link)) + '" target="_blank" rel="noopener">' + esc(link) + '</a></div>' : '')
      + '<div class="row"><button class="p" id="xpk-cp">Copy text</button><button onclick="ST.xtv=\'list\';ST.q=' + (t.seq ? "'" + t.seq + "'" : "''") + ';document.getElementById(\'xpeek\').classList.remove(\'on\');draw()">Open in list to edit</button></div></div>'
    el.querySelector('#xpk-cp').onclick = () => { const c = G('copy'); if (typeof c === 'function') c(p.body || ''); else navigator.clipboard.writeText(p.body || '') }
    el.classList.add('on'); el.querySelector('.xpk-x').focus()
  }
  document.addEventListener('click', (e) => { document.querySelectorAll('details.xmulti[open]').forEach((d) => { if (!d.contains(e.target)) d.removeAttribute('open') }) })
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { const el = document.getElementById('xpeek'); if (el && el.classList.contains('on')) el.classList.remove('on') } })

  /* ---------- side menu: workspace block and brand shortcuts ---------- */
  function side() {
    const nv = document.getElementById('nv'), s = ST(); if (!nv || !s || !nv.children.length) return
    if (s.xbo == null) { try { s.xbo = !!localStorage.getItem('rm_xbo') } catch (e) { s.xbo = false } }
    if (!nv.querySelector('.xws')) {
      const w = document.createElement('div'); w.className = 'xws'
      w.innerHTML = '<span class="xws-l">V</span><span class="xws-t"><b>Viko Marketing</b><span>Reddit Monitor</span></span>'
      nv.insertBefore(w, nv.firstChild)
    }
    const old = nv.querySelector('.xbl'); const bb = [...nv.querySelectorAll(':scope>button')].find((x) => /^\s*Brands/.test(x.textContent))
    if (bb && !bb.dataset.xb) {
      bb.dataset.xb = '1'
      const tg = document.createElement('span'); tg.className = 'xbtg' + (s.xbo ? ' open' : ''); tg.setAttribute('aria-hidden', 'true'); tg.textContent = '▶'; bb.appendChild(tg)
      bb.setAttribute('aria-expanded', s.xbo ? 'true' : 'false')
      bb.addEventListener('click', () => { s.xbo = !s.xbo; try { localStorage.setItem('rm_xbo', s.xbo ? '1' : '') } catch (e) {} }, true)
    }
    const list = s.xbo ? s.brands.filter((b) => !b.archived_at && b.status === 'live').sort(by('name')) : []
    const sig = (s.xbo ? 'o' : 'c') + list.map((b) => b.id + (s.bid === b.id ? '*' : '')).join(',')
    if (old && old.dataset.sig === sig) return
    if (old) old.remove()
    if (!bb || !list.length) return
    const l = document.createElement('div'); l.className = 'xbl'; l.dataset.sig = sig
    l.innerHTML = list.map((b) => '<button type="button" class="xbl-i' + (s.bid === b.id ? ' on' : '') + '" onclick="ST.tab=\'brands\';xOpen(\'' + b.id + '\')"><span class="xdot" style="background:' + hue(b.name) + '"></span>' + esc(b.name) + '</button>').join('')
    bb.after(l)
  }
  /* ---------- skeletons for loading text ---------- */
  function skel(root) {
    root.querySelectorAll('.s,p,span.s,div.s').forEach((el) => { if (el.children.length === 0 && /^\s*(loading|loading\.\.\.|loading…)\s*$/i.test(el.textContent)) el.classList.add('xsk') })
  }
  let tmr = 0
  const mo = new MutationObserver(() => { if (tmr) return; tmr = setTimeout(() => { tmr = 0; mo.disconnect(); try { side(); const a = document.getElementById('app'); if (a) skel(a) } catch (e) {} watch() }, 120) })
  function watch() { const nv = document.getElementById('nv'), a = document.getElementById('app'); if (nv) mo.observe(nv, { childList: true }); if (a) mo.observe(a, { childList: true, subtree: true }) }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watch); else watch()
})()
