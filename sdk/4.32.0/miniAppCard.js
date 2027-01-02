// spaces/public/miniAppCard.js — a MINI-APP card's live half (docs/mini-apps-design.md § 4, § 7).
//
// The card (widgetCard.js, kind 'app') frames the mini-app host — a page of ours on a SITE OF ITS OWN (MINIAPP_HOST) — and
// this module feeds it: the app's code (the sealed `app-<id>` doc the assistant wrote) and its data (`appdata-<id>`, which
// every member and the assistant change). The host runs the code in a sandbox with no network and relays exactly one kind
// of message back: `update`, a list of change operations (miniAppOps.js). Nothing else the app says is listened to.
//
// ★ THE APP'S CODE NEVER RUNS HERE. This page only posts strings into a cross-site frame and reads operations out of it.
// ★ A CHANGE IS AN OPERATION, applied to the data AS STORED NOW: a write names the version it was built on (op 'state',
//   ifV); refused because someone else wrote first, the doc is read again and the same operations re-applied on it — two
//   people ticking different items at the same moment both land.
// Same face as mountSpaceWidget ({ kick, pushOutput, stop }), so the card parks and wakes it the same way.
import { applyOps, dataBytes, DATA_MAX_BYTES, OPS_MAX, withMe, checkMemberSlots, memberNames, rosterRows } from './miniAppOps.js'

export const MINIAPP_HOST = 'https://witbitz-apps.com' // a domain of its own that holds nothing else (the owner bought it, 2026-12-20; Pages project witbitz-miniapp)
// THE HOST PAGE'S OWN ADDRESS PER VERSION (the owner, 2026-12-20: "can we do that?" — a device keeps the page instead of asking for it on
// every card open, so Cloudflare sees a load once in a long while): the page is served immutable for a year (miniapp-site/_headers),
// and its address names the first 16 hex of its sha256. ⚑ Changing miniapp-site/index.html changes this value — spaces/test/miniApp.test.mjs
// fails until it does — and the host goes live BEFORE the app release that names it (miniapp-site/deploy.sh).
export const MINIAPP_PAGE_SHA = '7173c55a74f40132'
export const MINIAPP_SRC = MINIAPP_HOST + '/?h=' + MINIAPP_PAGE_SHA
export const dataDocOf = (name) => 'appdata-' + String(name).replace(/^app-/, '')
// WHAT THE APP THREW ON THIS SCREEN (the owner, 2026-12-25: "can it … correct?"), kept for the assistant (agent/miniApps.mjs errDoc,
// errorsFor): the last few, each counted, stamped with the version of the code that threw them — a fixed app's old errors are not shown
export const errDocOf = (name) => 'apperr-' + String(name).replace(/^app-/, '')
const ERRORS_KEPT = 5, ERROR_BATCH_MS = 3000, ERROR_WRITES_MAX = 3 // a batch every 3 s at most, three a load: an app that throws in a loop costs three writes
// A LINK OUT of an app (the owner, 2026-12-20: "Option 1"): the app's tap on a link reaches the card as an address, never opened by
// the app. Only an http(s) address with no user name or password in it, at most 2048 characters; the person sees all of it first.
export const LINK_MAX = 2048
export function appLink (s) {
  if (typeof s !== 'string' || !s || s.length > LINK_MAX) return ''
  let u; try { u = new URL(s) } catch { return '' }
  if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password || !u.hostname) return ''
  return u.href.length <= LINK_MAX ? u.href : ''
}

const clone = (v) => (v === undefined ? null : JSON.parse(JSON.stringify(v)))
const CODE_EVERY = 6 // the code doc (up to 150 KB) is read on every sixth poll, and at once when the room says it changed
// AN APP CANNOT FLOOD THE SPACE (security review 2026-12-20): its changes are taken at most UPDATES_PER_WINDOW times a window, the
// queue holds at most QUEUE_MAX operations, and the Space is written at most once every WRITE_GAP_MS — a tap still lands at once.
const UPDATES_PER_WINDOW = 20, WINDOW_MS = 2000, QUEUE_MAX = 500, WRITE_GAP_MS = 300

/** The Space's look, for the app: light or dark, the accent, the writing direction, the language. */
export function spaceTheme (doc = document) {
  let dark = false, accent = ''
  try {
    const cs = getComputedStyle(doc.documentElement)
    accent = cs.getPropertyValue('--accent').trim()
    const bg = getComputedStyle(doc.body).backgroundColor.match(/\d+(\.\d+)?/g)
    if (bg && bg.length >= 3) dark = (0.299 * bg[0] + 0.587 * bg[1] + 0.114 * bg[2]) < 128
  } catch { /* defaults */ }
  const lang = (doc.documentElement.lang || (typeof navigator !== 'undefined' && navigator.language) || 'en').slice(0, 16)
  const dir = /^(he|ar|fa|ur|yi)\b/i.test(lang) ? 'rtl' : (doc.documentElement.dir === 'rtl' ? 'rtl' : 'ltr')
  return { dark, accent, dir, lang }
}

export function mountMiniApp (opts) {
  const { iframe, client, room, mk, l1, name, cache, dataStore, onOpenLink, fast = 600, slowMax = 1e4, activeMs = 12e3, retryMs = 5e3, onSaveError, onGone, onTitle, onSize, onMadeBy, host = MINIAPP_HOST } = opts
  const slowCap = () => (typeof slowMax === 'function' ? slowMax() : slowMax)
  const dname = dataDocOf(name), ename = errDocOf(name)
  const madeBy = (s) => { try { if (onMadeBy) onMadeBy(s) } catch { /* */ } } // who made it, every time the code is read or drawn: the assistant, or a file a member brought in
  const st = (n, patch, ifV) => (l1 && l1.state) ? (patch === undefined ? l1.state(room, n) : l1.state(room, n, patch, undefined, 'member', ifV)) : client.state(room, mk, n, patch, undefined, patch === undefined ? undefined : 'member', ifV)
  // the data copy carries who I am and the members too (the owner, 2026-12-20: "When I reopen the app the vote is cleared" — an app
  // that reads witbitz.me once at start was started with nobody, and showed no vote until it was opened again)
  // `dataStore` = { get(), set(v) }: the device's copy of the data (the app: IndexedDB, none for a temporary or attested Space —
  // widgetCard.js); none given (the SDK by default) → kept in memory only
  const dataCache = {
    get: () => (dataStore ? Promise.resolve(dataStore.get()) : Promise.resolve(null)),
    set: (v) => (dataStore ? dataStore.set({ ...v, me: serverMe, members }) : undefined),
  }

  let stopped = false, hostReady = false
  let code = null, codeV = -1 // the app: { title, html, about }
  let data = null, dataV = -1 // the data as the room holds it (dataV: its version; -1 = not read yet)
  let queue = [] // operations made here and not yet stored, oldest first
  let view = null // what the app shows: data with the queue applied
  let writing = false, retryAt = 0, ticks = 0
  let timer = null, interval = fast, lastActivity = Date.now()
  let windowAt = 0, windowCount = 0, lastWriteAt = 0, lastLinkAt = 0
  let me = null, members = [] // who is using the app, and the Space's members — the server says (op 'state': `me`; the roster's `mid`)
  let serverMe = null
  // I am named as the list names me, so the app shows one name for one person (the server's `me` has only @username or the email's name part)
  const nameMe = () => { const mine = serverMe && members.find((x) => x.id === serverMe.id); me = serverMe ? { id: serverMe.id, name: mine ? mine.name : serverMe.name } : null }

  const post = (m) => { try { if (iframe.contentWindow) iframe.contentWindow.postMessage({ wbm: 1, ...m }, host) } catch { /* the frame is going */ } }
  let startedWithout = false // the app was started before the Space said who I am / who the members are
  // A FIRST START WAITS FOR THE DATA (the owner, 2026-12-20: "When I make a widget it is many times created empty until I leave and
  // come back"): a new app — nothing kept on this device — was started as soon as its code was read, with no data, and the data came a
  // moment later as a change; an app that reads witbitz.data ONCE, at start, stayed empty until the card was opened again. Now it starts
  // once the data has been read (or the read has failed: then without it, as before), or at once from the device's kept copy.
  let dataTried = false, started = false
  const loadApp = () => {
    if (!hostReady || !code || typeof code.html !== 'string' || !(dataTried || dataV >= 0 || view != null)) return
    const first = !started
    started = true
    startedWithout = !me || !members.length
    post({ t: 'load', html: code.html, data: view, theme: spaceTheme(), me, members })
    if (first) opts.onStarted?.(iframe)
  }
  // an app started without them is started again with them — many read witbitz.me once, at start; later changes go as a message
  const showMembers = () => { if (!hostReady || !code) return; if (startedWithout && me && members.length) { loadApp(); return } post({ t: 'members', me, members }) }
  const keepIdentity = () => { try { if (dataV >= 0 && !queue.length) dataCache.set({ v: dataV, state: data, at: Date.now() }) } catch { /* */ } }
  const showData = () => { if (hostReady && code) post({ t: 'data', data: view }) }
  const recompute = () => { view = queue.length ? applyOps(data, queue).data : clone(data) }
  const markActive = () => { lastActivity = Date.now(); interval = fast }

  // ── what the app sends: change operations, and nothing else ──
  const onMessage = (e) => {
    if (stopped || !e.source || e.source !== iframe.contentWindow || e.origin !== host) return
    const m = e.data
    if (!m || m.wbm !== 1) return
    if (m.t === 'ready') { hostReady = true; loadApp(); return }
    if (m.t === 'error') { noteError(m); return } // what the app threw (the host page caught it)
    if (m.t === 'open') { // a link the person tapped in the app — the page asks them before anything opens (none given: nothing opens)
      const url = appLink(m.url), now = Date.now()
      if (url && typeof onOpenLink === 'function' && now - lastLinkAt > 1000) { lastLinkAt = now; try { onOpenLink(url) } catch { /* */ } }
      return
    }
    if (m.t !== 'update' || !Array.isArray(m.ops) || !m.ops.length || m.ops.length > OPS_MAX) return
    const now = Date.now()
    if (now - windowAt > WINDOW_MS) { windowAt = now; windowCount = 0 }
    if (++windowCount > UPDATES_PER_WINDOW || queue.length + m.ops.length > QUEUE_MAX) { try { console.warn('mini-app: too many changes at once; this one was not kept') } catch { /* */ } showData(); return }
    // EACH MEMBER'S OWN ENTRY (byMember): `$me` is this person; a change to anyone else's entry is not sent — the Space would refuse it
    const ops = withMe(m.ops, me && me.id)
    if (!ops) { showData(); return }
    const { data: next, failed } = applyOps(view, ops)
    if (failed.length === ops.length) return
    if (checkMemberSlots(view, next, me && me.id)) { try { console.warn('mini-app: only its own member changes an entry; the change was not kept') } catch { /* */ } showData(); return }
    if (dataBytes(next) > DATA_MAX_BYTES) { try { console.warn('mini-app: its data would be over 32 KB; the change was not kept') } catch { /* */ } showData(); return }
    queue.push(...ops)
    view = next
    showData() // the app hears its own change back as the data — the same way it hears everyone else's
    markActive()
    try { dataCache.set({ v: dataV, state: view, at: Date.now(), unsaved: true }) } catch { /* */ }
    if (!writing) void flush()
  }
  if (typeof addEventListener === 'function') addEventListener('message', onMessage) // none outside a window (the SDK's surface test runs it in node)

  // ── what the app threw: kept for the assistant, a few at a time ──
  let errsWaiting = new Map(), errTimer = null, errWrites = 0
  function noteError (m) {
    if (stopped || codeV < 0 || typeof m.msg !== 'string' || !m.msg.trim()) return
    const msg = m.msg.slice(0, 300), had = errsWaiting.get(msg)
    if (had) had.n++
    else if (errsWaiting.size < ERRORS_KEPT) errsWaiting.set(msg, { msg, line: Number.isInteger(m.line) && m.line > 0 ? m.line : 0, n: 1 })
    if (!errTimer && errWrites < ERROR_WRITES_MAX) errTimer = setTimeout(() => { errTimer = null; void writeErrors() }, ERROR_BATCH_MS)
  }
  async function writeErrors () {
    if (stopped || !errsWaiting.size || codeV < 0) return
    errWrites++
    const batch = [...errsWaiting.values()], v = codeV
    errsWaiting = new Map()
    try {
      const r = await st(ename)
      if (!r || r.status !== 200) return
      const was = r.state && r.state.codeV === v && Array.isArray(r.state.errors) ? r.state.errors : [] // another version's: replaced
      const byMsg = new Map(was.filter((e) => e && typeof e.msg === 'string').map((e) => [e.msg, { ...e }]))
      for (const e of batch) {
        const had = byMsg.get(e.msg)
        if (had) { had.n = Math.min(999, (Number(had.n) || 1) + e.n); byMsg.delete(e.msg); byMsg.set(e.msg, had) } // the newest last
        else byMsg.set(e.msg, { msg: e.msg, ...(e.line ? { line: e.line } : {}), n: e.n })
      }
      await st(ename, { codeV: v, errors: [...byMsg.values()].slice(-ERRORS_KEPT), at: Date.now() }, typeof r.v === 'number' ? r.v : 0) // a write in between: this batch is dropped, the next one counts
    } catch { /* a report that could not be kept is not worth a retry */ }
  }

  // ── the room's copy: written one batch at a time, re-applied on a conflict ──
  // A RESET FORGETS THE BATCH ON ITS WAY TOO (forget(), the 12-27 sync sweep): `gen` moves with it. A batch taken from the queue before
  // that is the old app's — refused because the reset landed first, it was read again and written on top of the reset (a vote came back
  // after "Reset"); and when it did land, it was counted off a queue that by then held only taps made AFTER the reset, which were lost.
  let gen = 0
  async function flush () {
    writing = true
    try {
      while (queue.length && !stopped) {
        const ops = queue.slice(0, OPS_MAX), g = gen // one write carries at most what applyOps applies
        const wait = lastWriteAt + WRITE_GAP_MS - Date.now()
        if (wait > 0) await new Promise((r) => setTimeout(r, wait))
        if (stopped) return
        let done = false
        for (let attempt = 0; attempt < 6 && !done && !stopped; attempt++) {
          if (g !== gen) { done = true; break } // forgotten meanwhile: not sent (again); the queue is whatever was tapped since
          const next = applyOps(data, ops).data
          if (dataBytes(next) > DATA_MAX_BYTES) { queue = queue.slice(ops.length); done = true; break }
          let r = null
          lastWriteAt = Date.now()
          try { r = await st(dname, next, dataV >= 0 ? dataV : 0) } catch { r = null }
          if (stopped) return
          if (!r || !(r.status > 0)) { retryAt = Date.now() + retryMs; return } // offline: kept, sent again after a read succeeds
          // A BUSY OR WAKING SERVER IS NOT A REFUSAL (the 12-20 sync sweep, still open 12-21): a confidential Space answers 503 (store or
          // enclave not ready), 502/504 at the edge, 429 when rate-limited — the tap stays queued and goes again after the next read
          if (r.status === 429 || r.status >= 500) { retryAt = Date.now() + Math.max(retryMs, r.status === 429 ? 2 * retryMs : retryMs); return }
          if (r.status === 200 && typeof r.v === 'number') {
            data = next; dataV = r.v; if (g === gen) queue = queue.slice(ops.length); done = true // forgotten while on its way: it landed, and is not the queue's head any more
            try { dataCache.set({ v: dataV, state: data, at: Date.now() }) } catch { /* */ }
          } else if (r.status === 409) { // someone wrote first: their version, then ours on top of it (unless forgotten meanwhile — the loop's first line)
            const cur = await st(dname).catch(() => null)
            if (stopped) return
            if (cur && cur.status === 200 && typeof cur.v === 'number') { data = cur.state ?? null; dataV = cur.v } else { retryAt = Date.now() + retryMs; return }
          } else { // refused (too large, not allowed): dropped, and the room's copy shown again
            try { console.warn('mini-app: change refused', r.status, r.error); if (onSaveError) onSaveError(r) } catch { /* */ }
            if (g === gen) queue = queue.slice(ops.length); done = true
          }
        }
        if (!done) { retryAt = Date.now() + retryMs; return } // six conflicts in a row: the next poll tries again
        recompute(); showData()
      }
    } finally { writing = false }
  }

  // ── reading the room ──
  async function readCode () {
    const r = await st(name).catch(() => null)
    if (stopped || !r || r.status !== 200 || typeof r.v !== 'number' || r.v <= codeV) return
    const s = r.state
    if (s && s.kind === 'app' && s.deleted) { codeV = r.v; gone(s); void finishDelete(); try { if (cache) cache.set({ v: r.v, state: s, summary: r.summary, at: Date.now() }) } catch { /* */ } return } // deleted from its card's ⋯ menu
    if (!s || s.kind !== 'app' || typeof s.html !== 'string') return
    try { if (onSize) onSize(s.size === 'thumbnail') } catch { /* */ } // how the assistant set it to show first (miniApps.mjs `size`): the card's default, under the person's own choice
    try { if (onTitle && typeof s.title === 'string') onTitle(s.title) } catch { /* */ } // the app's own name, every time its code is read: the card shows it (a rename from any device, the SDK's included — the 12-21 sync sweep #9)
    madeBy(s)
    codeV = r.v; code = { title: s.title, about: s.about, html: s.html }
    try { if (cache) cache.set({ v: r.v, state: s, summary: r.summary, at: Date.now() }) } catch { /* */ }
    loadApp()
  }
  async function readData () {
    const r = await st(dname).catch(() => null)
    const first = !dataTried
    dataTried = true
    try { return applyRead(r) } finally { if (first && !stopped && !started) loadApp() }
  }
  function applyRead (r) {
    if (stopped || !r || r.status !== 200 || typeof r.v !== 'number') return false
    const nextMe = r.me && typeof r.me.id === 'string' ? { id: r.me.id, name: String(r.me.name || '') } : null
    if (JSON.stringify(nextMe) !== JSON.stringify(serverMe)) { serverMe = nextMe; nameMe(); showMembers(); keepIdentity() }
    if (r.v > dataV && !writing) {
      data = r.state ?? null; dataV = r.v
      recompute(); showData(); markActive()
      try { dataCache.set({ v: dataV, state: data, at: Date.now() }) } catch { /* */ }
    }
    return true
  }
  // THE SPACE'S MEMBERS as the app sees them: [{ id, name }] — the server's record of verified sign-ins (each with its member id,
  // never an email), named by @username, else by the name the member gave their row. An open Space has none.
  async function readMembers () {
    const r = await st('roster').catch(() => null)
    if (stopped || !r || r.status !== 200 || !r.seen || typeof r.seen !== 'object') return
    const next = memberNames(rosterRows(r.state), Object.entries(r.seen)) // miniAppOps.js: the one naming rule the server and a lane use too
    if (JSON.stringify(next) !== JSON.stringify(members)) { members = next; nameMe(); showMembers(); keepIdentity() }
  }
  const tick = async (withCode) => {
    timer = null
    if (stopped || (typeof document !== 'undefined' && document.hidden)) return
    try {
      if (withCode || code == null || ++ticks % CODE_EVERY === 0) { await readCode(); await readMembers() }
      const ok = await readData()
      if (ok && queue.length && !writing && Date.now() >= retryAt) void flush()
    } catch { /* the next tick */ }
    if (stopped) return
    interval = Date.now() - lastActivity < activeMs ? fast : Math.min(Math.round(interval * 1.7), slowCap())
    if (!(typeof document !== 'undefined' && document.hidden)) timer = setTimeout(() => tick(false), interval)
  }
  // A DELETED APP'S DATA GOES WITH IT, WHOEVER SEES IT FIRST (the 12-27 sync sweep): the server empties the data as it deletes the app and
  // the deleting card does again (miniAppActions.js) — when both failed the data stayed, and there was nothing left to finish it from: a
  // deleted app's card goes and its menu only says so. So a card that READS its app as deleted (from the Space, not from the device's
  // copy) empties what is left: one read, and a write only if the data is still there, on the version read. Where only an admin may
  // (others' own entries in a Space with admins) a member's is refused, and an admin's card does it.
  async function finishDelete () {
    try {
      const d = await st(dname)
      if (!d || d.status !== 200 || typeof d.v !== 'number' || d.state == null) return // emptied already, or not readable now: another card's turn
      const w = await st(dname, null, d.v)
      if (!w || (w.status !== 200 && w.status !== 409)) console.warn('mini-app: the deleted app\'s data could not be emptied here', w && w.status, w && w.error) // 409: someone else is at it
    } catch (e) { try { console.warn('mini-app: the deleted app\'s data could not be emptied here', e && e.message) } catch { /* */ } }
  }
  // THE APP WAS DELETED (miniAppMenu.js, on this device or another): nothing of it runs any more; the card says so
  function gone (s) {
    if (stopped) return
    stopped = true; clearTimeout(timer); clearTimeout(errTimer); queue = []
    if (typeof removeEventListener === 'function') removeEventListener('message', onMessage)
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVis)
    try { if (onGone) onGone(s) } catch { /* */ }
  }
  const kick = () => { if (stopped) return; markActive(); clearTimeout(timer); timer = null; tick(true) }
  const onVis = () => { if (document.hidden) { clearTimeout(timer); timer = null } else kick() }
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVis)

  // The last copies this device holds draw at once — and with no network at all — then the room is read.
  ;(async () => {
    try {
      const [c, d] = await Promise.all([cache ? cache.get().catch(() => null) : null, dataCache.get().catch(() => null)])
      if (!stopped && c && c.state && c.state.kind === 'app' && c.state.deleted) { gone(c.state); return }
      if (!stopped && c && c.state && c.state.kind === 'app' && typeof c.state.html === 'string' && codeV < 0) { madeBy(c.state); codeV = c.v || 0; code = { title: c.state.title, about: c.state.about, html: c.state.html }; try { if (onTitle && typeof c.state.title === 'string') onTitle(c.state.title) } catch { /* */ } try { if (onSize) onSize(c.state.size === 'thumbnail') } catch { /* */ } }
      if (!stopped && d && d.me && typeof d.me.id === 'string' && !serverMe) { serverMe = d.me; if (Array.isArray(d.members)) members = d.members; nameMe() } // who I am, as last read — before the app starts
      if (!stopped && d && dataV < 0) {
        if (d.unsaved === true) { data = null; view = clone(d.state) } else { data = d.state ?? null; dataV = d.v || 0; recompute() }
      }
      loadApp()
    } catch { /* nothing kept yet */ }
    kick()
  })()

  return {
    kick,
    forget: () => { queue = []; gen++ }, // reset from the menu: the taps not sent yet — and the one on its way (flush) — are not put back on top of it (the reset's newer version is read next)
    pushOutput: () => {},
    stop: () => {
      stopped = true
      clearTimeout(timer); clearTimeout(errTimer)
      if (typeof removeEventListener === 'function') removeEventListener('message', onMessage)
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVis)
    },
  }
}
