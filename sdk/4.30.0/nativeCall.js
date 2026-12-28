// nativeCall.js — A SLOW CALL INTO THE ANDROID APP DOES NOT HOLD THE PAGE (the owner, 2026-12-22: "the android app now takes a long time for
// the message box to be responsive after a cold start"). A call to an Android bridge (@JavascriptInterface) stops the page's script until
// it returns: Google Play's integrity answer alone takes seconds at a cold start, and meanwhile no tap was heard. The shell offers such
// a call as a job (Jobs.kt): `<name>Start(…)` → an id at once, `jobResult(id)` → '' while it runs, '=' + the answer once.
// The other shells have no `<name>Start` — the iPhone's and the Mac's answer with a promise — and are called as they were.
const FIRST_MS = 8, MOST_MS = 100
export const NATIVE_CALL_MAX_MS = 4 * 60_000 // past every wait of the shell's own (the longest: 120 s for the permission prompt)
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** `bridge[name](...args)`, without holding the page → the answer (a string). Throws when the shell never answers. */
export async function nativeCall (bridge, name, ...args) {
  if (typeof bridge[name + 'Start'] !== 'function') return bridge[name](...args)
  const id = String(bridge[name + 'Start'](...args) || '')
  const until = Date.now() + NATIVE_CALL_MAX_MS
  for (let ms = FIRST_MS; Date.now() < until; ms = Math.min(MOST_MS, ms * 1.5)) {
    await pause(ms)
    const r = String(bridge.jobResult(id) || '')
    if (r) return r[0] === '=' ? r.slice(1) : ''
  }
  throw new Error(name + ': the phone did not answer')
}
