// A pretend Supabase for local tests: no network, no real data. Every query returns rows from window.MOCK_DB.
(function () {
  const now = Date.now(), iso = (ms) => new Date(ms).toISOString()
  const DB = window.MOCK_DB = window.MOCK_DB || {
    profiles: [{ id: 'u1', email: 'owner@example.test', name: 'Test Owner', role: 'admin', status: 'active', perms: {} }],
    brands: [{ id: 'b1', name: 'Acme Tools', status: 'live', access: 'team', created_at: iso(now - 9e8), archived_at: null, trashed_at: null }],
    tasks: [
      { id: 't1', brand_id: 'b1', kind: 'post', seq: 1, sub: 'woodworking', label: '', thread: '', created_at: iso(now - 5e8), archived_at: null, trashed_at: null },
      { id: 't2', brand_id: 'b1', kind: 'comment', seq: 2, sub: 'tools', label: '', thread: 'https://www.reddit.com/r/tools/comments/abc123/best_saw/', created_at: iso(now - 4e8), archived_at: null, trashed_at: null },
    ],
    pieces: [
      { id: 'p1', task_id: 't1', brand_id: 'b1', kind: 'post', sort: 0, ptitle: 'What saw do you trust for hardwood?', body: 'Looking for advice.', url: 'https://www.reddit.com/r/woodworking/comments/zz1/what_saw/', status: 'live', published_at: iso(now - 3e8), hist: [{ t: now - 3e8, s: 'live' }], created_at: iso(now - 5e8) },
      { id: 'p2', task_id: 't1', brand_id: 'b1', kind: 'comment', sort: 1, body: 'Comment one under our own post.', url: 'https://www.reddit.com/r/woodworking/comments/zz1/what_saw/c111/', status: 'live', published_at: iso(now - 2e8), hist: [{ t: now - 2e8, s: 'live' }], created_at: iso(now - 5e8) },
      { id: 'p3', task_id: 't1', brand_id: 'b1', kind: 'comment', sort: 2, body: 'Comment two, not posted yet.', url: null, status: 'todo', hist: [], created_at: iso(now - 5e8) },
      { id: 'p4', task_id: 't2', brand_id: 'b1', kind: 'comment', sort: 0, body: 'A reply on somebody else\'s post.', url: null, status: 'todo', hist: [], created_at: iso(now - 4e8) },
    ],
    clients: [], learned_rules: [], reddit_drafts: [], brand_profiles: [], find_jobs: [], report_jobs: [], messages: [], rm_alerts: [], app_settings: [], sessions: [],
  }
  window.MOCK_LOG = []
  const user = { id: 'u1', email: 'owner@example.test' }
  function builder(table) {
    const st = { table, single: false, maybe: false, op: 'select', filters: [] }
    const result = () => {
      let rows = (DB[table] || []).slice()
      for (const [k, v] of st.filters) rows = rows.filter((r) => String(r[k]) === String(v))
      for (const [k, v] of st.inf || []) rows = rows.filter((r) => v.map(String).includes(String(r[k])))
      if (st.op === 'select') (window.MOCK_READS = window.MOCK_READS || []).push({ table, ids: (st.inf || []).map((x) => x[1]).flat(), n: rows.length })
      if (st.op !== 'select') window.MOCK_LOG.push({ table, op: st.op, payload: st.payload })
      if (st.op === 'insert' && window.MOCK_FAIL === table) return { data: null, error: { message: 'test failure' } }
      // update and delete by id-like filters only (eq), so the screen sees its own changes; anything fancier is only logged
      if ((st.op === 'update' || st.op === 'delete') && st.wf && st.wf.length && !st.other && DB[table]) {
        const hit = (r) => st.wf.every(([c, v]) => String(r[c]) === String(v))
        if (st.op === 'update') DB[table].filter(hit).forEach((r) => Object.assign(r, st.payload)); else DB[table] = DB[table].filter((r) => !hit(r))
      }
      if (st.op === 'insert') { const ins = [].concat(st.payload).map((r, i) => ({ id: 'n' + Date.now() + i, created_at: iso(Date.now()), ...r })); (DB[table] = DB[table] || []).push(...ins); rows = ins }
      if (st.single || st.maybe) return { data: rows[0] || null, error: rows[0] || st.maybe ? null : { message: 'not found' } }
      return { data: rows, error: null, count: rows.length }
    }
    const b = new Proxy({}, {
      get(_, k) {
        if (k === 'then') return (res, rej) => Promise.resolve(result()).then(res, rej)
        if (k === 'single') return () => { st.single = true; return b }
        if (k === 'maybeSingle') return () => { st.maybe = true; return b }
        if (k === 'in' && st.op === 'select') return (c, v) => { (st.inf = st.inf || []).push([c, v]); return b }
        if (k === 'eq') return (c, v) => { if (st.op === 'select') st.filters.push([c, v]); else (st.wf = st.wf || []).push([c, v]); return b }
        if (['in', 'is', 'neq', 'not', 'or', 'gt', 'lt', 'gte', 'lte', 'like'].includes(k) && st.op !== 'select') { st.other = true; return () => b }
        if (['insert', 'update', 'upsert', 'delete'].includes(k)) return (p) => { st.op = k; st.payload = p; return b }
        return () => b
      },
    })
    return b
  }
  const client = {
    auth: {
      getSession: async () => ({ data: { session: { user, access_token: 'test' } }, error: null }),
      getUser: async () => ({ data: { user }, error: null }),
      onAuthStateChange: (cb) => { setTimeout(() => cb('SIGNED_IN', { user, access_token: 'test' }), 0); return { data: { subscription: { unsubscribe() {} } } } },
      signOut: async () => ({ error: null }), signInWithPassword: async () => ({ data: { user }, error: null }),
    },
    from: builder,
    rpc: async (fn, args) => { window.MOCK_LOG.push({ rpc: fn, args }); if (window.MOCK_RPC && fn in window.MOCK_RPC) { const v = window.MOCK_RPC[fn]; return typeof v === 'function' ? v(args) : { data: v, error: null } } return { data: fn === 'is_staff' ? true : fn === 'my_perms' ? {} : null, error: null } },
    functions: { invoke: async () => ({ data: { ok: false, code: 'offline', message: 'test mode' }, error: null }) },
    storage: { from: () => ({ upload: async () => ({ error: null }), createSignedUrl: async () => ({ data: { signedUrl: '#' } }), remove: async () => ({ error: null }), getPublicUrl: () => ({ data: { publicUrl: '#' } }) }) },
    channel: () => ({ on() { return this }, subscribe() { return this } }), removeChannel() {},
  }
  window.supabase = { createClient: () => client }
})()
