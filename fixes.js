/* Safety for buttons that save things:
   - a second click while the first is still saving is ignored (no duplicate invoices, earnings, report jobs, imports...);
   - the button shows it is busy;
   - if something goes wrong, the "working..." state is cleared and a plain message says what to do. */
(function () {
  'use strict'
  const ONCE = ['addInvoice', 'bpDoAct', 'bpSave', 'bpPublish', 'rqGo', 'mkRepGo', 'addTask', 'doImport', 'gwPush', 'gwBatchMakeDrafts', 'gwBulk', 'wdApply', 'wdaApply',
    'addPay', 'addHours', 'addRate', 'addJob', 'tmAdd', 'gwConnDo', 'gwNbCreate', 'dupRemove', 'trBulk', 'selDo', 'msgSend', 'saveEd', 'gwNew']
  const running = new Set()
  window.__rmRunning = () => running.size > 0
  const unstick = () => { // clear the known "working..." flags so the screen does not stay stuck
    try { if (typeof WDA !== 'undefined' && WDA) WDA.busy = '' } catch (e) {}
    try { if (typeof FQ === 'function') { const q = FQ(); if (q) q.busy = false } } catch (e) {}
    try { if (typeof GWB === 'function') { const B = GWB(); if (B) B.busy = false } } catch (e) {}
  }
  for (const name of ONCE) {
    const fn = window[name]
    if (typeof fn !== 'function' || fn.__once) continue
    const wrapped = async function () {
      if (running.has(name)) { try { toast('Still working on it, one moment...') } catch (e) {} return }
      running.add(name)
      const btn = document.activeElement && document.activeElement.tagName === 'BUTTON' ? document.activeElement : null
      if (btn) { btn.setAttribute('aria-busy', 'true'); btn.disabled = true }
      try { return await fn.apply(this, arguments) }
      catch (e) {
        unstick()
        const m = String((e && e.message) || e || '')
        alert('Something went wrong, so it was stopped: ' + m.slice(0, 200) + (/fetch|network|Failed to/i.test(m) ? '\n\nCheck the internet connection, then try again.' : '\n\nNothing else was changed. Try again; if it happens again, tell your admin what you clicked.'))
        try { if (typeof draw === 'function') draw() } catch (x) {}
      } finally {
        running.delete(name)
        if (btn && btn.isConnected) { btn.disabled = false; btn.removeAttribute('aria-busy') }
      }
    }
    wrapped.__once = true
    window[name] = wrapped
  }
})()
