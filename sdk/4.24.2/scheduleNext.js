// scheduleNext.js — WHEN A DAILY SCHEDULE RUNS NEXT, for the always-on card and the SDK's schedules.list() (side sweep
// daily-schedule-display-omits-spring-gap-run-time). The cloud device runs a daily job at the first tick of a local day whose clock
// reads its time or later (schedulesDoc.js isDue): on the night the clocks skip that time, it becomes due the moment they jump.
// Computed from the time zone rules Intl holds on THIS device — display only. The turn enclave and the cloud device never read it.

const MIN = 60_000, DAY = 86_400_000, WINDOW = 48 * 3_600_000
const fmts = new Map()
const fmt = (tz) => {
  let f = fmts.get(tz)
  if (!f) { f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }); fmts.set(tz, f) }
  return f
}
function wall (ms, tz) {
  const p = Object.fromEntries(fmt(tz).formatToParts(new Date(ms)).map((x) => [x.type, x.value]))
  return { y: +p.year, mo: +p.month, d: +p.day, day: `${p.year}-${p.month}-${p.day}`, hm: `${p.hour}:${p.minute}`, h: +p.hour, mi: +p.minute }
}
/** The zone's offset at `ms` (wall clock − UTC, ms). */
const offset = (ms, tz) => { const w = wall(ms, tz), m = Math.floor(ms / MIN) * MIN; return Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi) - m }

/** The day's run: the first instant the local clock on that day reads `at` or later → { at (ms), skipped (the clocks jump past it),
 *  runsAt ('HH:MM' on the clock then) }, or null. */
function occurrence (y, mo, d, at, tz) {
  const [h, mi] = at.split(':').map(Number), t0 = Date.UTC(y, mo - 1, d, h, mi), w0 = new Date(t0)
  const day = `${w0.getUTCFullYear()}-${String(w0.getUTCMonth() + 1).padStart(2, '0')}-${String(w0.getUTCDate()).padStart(2, '0')}`
  const cands = [...new Set([t0 - offset(t0 - DAY, tz), t0 - offset(t0 + DAY, tz)])].sort((a, b) => a - b)
  const exact = cands.find((c) => { const w = wall(c, tz); return w.day === day && w.hm === at }) // the first, when the autumn clock repeats it
  if (exact !== undefined) return { at: exact, skipped: false, runsAt: at }
  const reached = (t) => { const w = wall(t, tz); return w.day > day || (w.day === day && w.hm >= at) }
  let lo = cands[0], hi = cands[cands.length - 1]
  if (lo === hi || reached(lo) || !reached(hi)) return null
  while (hi - lo > MIN) { const mid = lo + Math.floor((hi - lo) / MIN / 2) * MIN; if (reached(mid)) hi = mid; else lo = mid } // the minute the clocks jump
  return { at: hi, skipped: true, runsAt: wall(hi, tz).hm }
}
/** The runs of the next three local days still ahead of `now`, in order. */
function upcoming (when, now) {
  if (!when || typeof when.at !== 'string' || !/^\d\d:\d\d$/.test(when.at) || !when.tz) return []
  let today; try { today = wall(now, when.tz) } catch { return [] }
  const out = []
  for (let i = 0; i < 3; i++) {
    const o = occurrence(today.y, today.mo, today.d + i, when.at, when.tz)
    if (o && o.at > now) out.push({ ...o, i })
  }
  return out
}

/** When a daily job (`{ at, tz }`) runs next (ms), or null (not a daily job). */
export const nextDailyRun = (when, now = Date.now()) => { const u = upcoming(when, now); return u.length ? u[0].at : null }

/** The card's line when the clocks skip a daily job's time within the next 48 hours, else ''. */
export function skipNote (when, now = Date.now()) {
  const o = upcoming(when, now).find((x) => x.skipped && x.at - now <= WINDOW)
  if (!o) return ''
  const label = o.i === 0 ? 'Today' : o.i === 1 ? 'Tomorrow' : 'On ' + new Intl.DateTimeFormat('en-US', { timeZone: when.tz, weekday: 'long' }).format(new Date(o.at))
  return `${label} the clocks skip ${when.at} — it runs at ${o.runsAt}`
}

/** The SDK's list: each active daily job with its next run (`next`, ms) — new objects; anything else as it came. */
export const withNextRuns = (jobs, now = Date.now()) => (Array.isArray(jobs)
  ? jobs.map((j) => { if (!j || j.paused || !j.when) return j; const next = nextDailyRun(j.when, now); return next === null ? j : { ...j, next } })
  : jobs)
