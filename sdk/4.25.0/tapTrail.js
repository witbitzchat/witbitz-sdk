// spaces/public/tapTrail.js — a device-only log of what happened to each tapped notification (2026-10-01).
//
// A tap crosses up to four hands — the service worker, the vault page, the app frame, the room opener — and every one
// of them failed SILENTLY: the owner's "I press it and it doesn't open the room" could be any of them, an iPhone push
// can't be reproduced off the device, and the only on-device log showed only when the app failed to boot. So each hand
// writes one line here, and the crash-trail view (Settings → five taps on the build line) shows them. The vault keeps
// its own copy under its own origin and hands it to the app on request. Never sent anywhere. Leaf: localStorage only.
export function makeTapTrail(key, max = 24) {
  const read = () => { try { const a = JSON.parse(localStorage.getItem(key) || '[]'); return Array.isArray(a) ? a : [] } catch { return [] } }
  // A REPEAT IS ONE LINE, COUNTED (the owner's boot log, 2026-10-20): "worker: index read: 7 rooms …" every few seconds filled
  // the vault's 24 lines, so the slow launch the log was opened to explain had already rotated out. The same line again is
  // folded into the last one — its first time kept, "×N, last <time>" appended — so what is different keeps its place.
  const STAMP = /^\S+(?: [AP]M)?  /
  const REPEAT = / \(×(\d+), last [^)]*\)$/
  const note = (line) => {
    try {
      const a = read()
      const now = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
      const msg = String(line).slice(0, 500) // 500: the boot line carries every mark of the open (bootReport) — at 200 the ones that explain a slow open (index sync, room entered, cache drawn) were cut off (2026-10-21)
      const prev = a.length ? a[a.length - 1] : ''
      const head = prev.match(STAMP)
      const body = head ? prev.slice(head[0].length) : ''
      if (head && body.replace(REPEAT, '') === msg) {
        const m = body.match(REPEAT)
        a[a.length - 1] = head[0] + msg + ` (×${m ? Number(m[1]) + 1 : 2}, last ${now})`
        localStorage.setItem(key, JSON.stringify(a))
        return
      }
      a.push(now + '  ' + msg)
      while (a.length > max) a.shift()
      localStorage.setItem(key, JSON.stringify(a))
    } catch { /* a diagnostic must never be the thing that breaks the tap */ }
  }
  const clear = () => { try { localStorage.removeItem(key) } catch { /* */ } }
  return { note, read, clear }
}

/** A room id as the trail shows it — enough to tell two rooms apart on a screenshot, not the whole id. */
export const roomTag = (r) => (r ? String(r).slice(0, 10) : '-')

/**
 * Keep looking for a tapped room for a while after a launch or a foreground, instead of at one instant.
 * On an iPhone, tapping a notification resumes the page (visibilitychange fires at once) and wakes the service worker in
 * parallel; the worker writes the tapped room only once it has booted, often a beat AFTER the page looked. A single look
 * missed it and the app stayed on its last room (the owner, 2026-10-01). `check()` resolves truthy once a tap was
 * routed, which ends the watch; `start()` (re)opens a window of `forMs`, looking every `everyMs`.
 */
export function watchForTap(check, { everyMs = 500, forMs = 15000, now = Date.now, setT = setTimeout } = {}) {
  let until = 0, running = false
  const tick = async () => {
    let hit = false
    try { hit = !!(await check()) } catch { /* a failed look is just a miss */ }
    if (hit) until = 0
    if (now() < until) setT(tick, everyMs); else running = false
  }
  const start = () => { until = now() + forMs; if (!running) { running = true; tick() } }
  return { start }
}
