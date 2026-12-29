/* One place for "work in progress" and for making files.
   RMJ: a job (reading posts, making files) shows a moving bar while it runs, turns green when it has really finished,
        and then shows the download buttons. It is drawn next to the buttons that started it (RMJ.slot) and, when that
        place is not on the screen, in a small card at the bottom.
   The files themselves are made in filemaker.js (RMF). */
(function () {
  'use strict'
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';')

  /* ---------- jobs ---------- */
  const J = {}; let shown = '', hideT = 0
  const css = document.createElement('style')
  css.textContent = '.rmj{margin:10px 0 0;padding:12px 14px;border-radius:12px;border:1px solid var(--ln,#d7e2e1);background:var(--blbg,#eef4f4);color:var(--tx,#0E2A2E);font-size:14px}.rmj b{font-weight:700}.rmj .rmj-p{height:10px;border-radius:9px;background:rgba(128,140,140,.3);overflow:hidden;margin-top:8px}.rmj .rmj-p i{display:block;height:100%;min-width:4%;background:var(--accent,#FF5A1F);border-radius:9px;transition:width .25s}.rmj.ok{background:#e2f6ea;border-color:#1e8a5e;color:#0f4d33}.rmj.ok .rmj-p i{background:#1e8a5e}.rmj.bad{background:#fde7e7;border-color:#c0392b;color:#8a1c1c}.rmj-a{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}.rmj-a button{margin:0}'
    + 'html[data-theme=dark] .rmj{background:#17272b;border-color:#33433f;color:#e8f0ef}html[data-theme=dark] .rmj.ok{background:#10331f;border-color:#2fa873;color:#c9f3dc}html[data-theme=dark] .rmj.bad{background:#3a1616;border-color:#d05a4c;color:#ffd6d0}'
    + 'html body button.rmj-done.rmj-done.rmj-done{background:#1e8a5e!important;border-color:#1e8a5e!important;color:#fff!important}button.rmj-done::before{content:"\\2713\\00a0";font-weight:800}'
    + '#rmj-f{position:fixed;left:50%;transform:translateX(-50%);bottom:18px;z-index:960;width:460px;max-width:calc(100vw - 24px);box-shadow:0 14px 40px rgba(0,0,0,.28);margin:0}#rmj-f[hidden]{display:none}body.ui-hasbb #rmj-f{bottom:calc(84px + env(safe-area-inset-bottom))}'
  document.head.appendChild(css)
  const cls = (j) => 'rmj' + (j.st === 'ok' ? ' ok' : j.st === 'bad' ? ' bad' : '')
  function inner(j, float) {
    const k = esc(j.key), f = j.files, pct = j.st === 'ok' ? 100 : j.total ? Math.round((j.n / j.total) * 100) : 0
    return '<div role="status"><b>' + (j.st === 'ok' ? '&#10003; ' : '') + esc(j.text) + '</b>' + (j.st === 'run' ? ' <span>' + pct + '%. Please keep this page open.</span>' : '') + '</div>'
      + (j.st === 'bad' ? '' : '<div class="rmj-p" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + pct + '" aria-label="' + esc(j.text) + '"><i style="width:' + pct + '%"></i></div>')
      + (f || (float && j.st !== 'run') ? '<div class="rmj-a">' + (f ? '<button type="button" class="p sm" data-rmjk="' + k + '" data-get="pdf">Download PDF</button><button type="button" class="sm" data-rmjk="' + k + '" data-get="docx">Download Word</button><button type="button" class="sm" data-rmjk="' + k + '" data-get="txt">Download text (.txt)</button><button type="button" class="sm" data-rmjk="' + k + '" data-get="copy">Copy all the text</button>' : '') + (float && j.st !== 'run' ? '<button type="button" class="sm" data-get="hide">Close</button>' : '') + '</div>' : '')
  }
  const inView = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.bottom > 80 && r.top < innerHeight - 40 }
  function paint() {
    let vis = false
    document.querySelectorAll('[data-rmj]').forEach((e) => { const j = J[e.dataset.rmj]; e.hidden = !j; if (!j) return; const h = inner(j); if (e._h !== h) { e._h = h; e.className = cls(j); e.innerHTML = h } if (j.key === shown && inView(e)) vis = true })
    let f = document.getElementById('rmj-f'); const j = J[shown]
    if (!f) { if (!j) return; f = document.createElement('div'); f.id = 'rmj-f'; document.body.appendChild(f) }
    f.hidden = !j || vis; if (f.hidden) return
    const h = inner(j, true); if (f._h !== h) { f._h = h; f.className = cls(j); f.innerHTML = h }
  }
  function start(key, text) {
    const j = (J[key] = { key, st: 'run', n: 0, total: 0, text, files: null }); shown = key; clearTimeout(hideT); paint()
    const live = () => J[key] === j
    return {
      step(n, total, t) { j.n = n; j.total = total; if (t) j.text = t; if (live()) paint() },
      done(t, fl) { j.st = 'ok'; j.text = t; j.files = fl || null; if (live()) { paint(); if (!fl) hideT = setTimeout(() => { if (shown === key && J[key] === j) { shown = ''; paint() } }, 12000) } },
      fail(t) { j.st = 'bad'; j.text = t; if (live()) paint() },
    }
  }
  const slot = (key) => { const j = J[key]; return '<div data-rmj="' + esc(key) + '" class="' + (j ? cls(j) : 'rmj') + '"' + (j ? '' : ' hidden') + '>' + (j ? inner(j) : '') + '</div>' }
  const running = (key) => key ? !!(J[key] && J[key].st === 'run') : Object.values(J).some((j) => j.st === 'run')
  document.addEventListener('click', (e) => {
    const b = e.target && e.target.closest && e.target.closest('button[data-get]'); if (!b) return
    if (b.dataset.get === 'hide') { shown = ''; return paint() }
    const j = J[b.dataset.rmjk], f = j && j.files; if (!f) return
    if (b.dataset.get === 'copy') { (navigator.clipboard ? navigator.clipboard.writeText(f.text) : Promise.reject()).then(() => window.toast && window.toast('All the text is copied')).catch(() => alert('The browser did not allow copying. Download the text file instead.')); return }
    window.RMF.save(f.name + '.' + b.dataset.get, f[b.dataset.get])
  })
  let tm = 0; const soon = () => { if (!tm) tm = setTimeout(() => { tm = 0; if (Object.keys(J).length) paint() }, 80) }
  addEventListener('scroll', soon, { passive: true, capture: true }); addEventListener('resize', soon); addEventListener('rmj-drawn', soon)
  window.RMJ = { start, slot, running, paint, clear: (k) => { delete J[k]; if (shown === k) shown = ''; paint() }, get: (k) => J[k] || null }
})()
