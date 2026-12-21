// appleTokens.js — THE PERSON'S SIGN IN WITH APPLE, REVOKED WHEN THE ACCOUNT IS DELETED (App Review 5.1.1(v); the owner, 2026-12-06).
// A sign-in with Apple's sheet (spaceEmailGate.js nativeAppleToken) may bring back Apple's refresh token, handed once by the broker.
// It is kept here, on this device (sealed with the rest when "Encrypt saved data" is on — protectedLocal.js), and Delete my account
// asks the broker to revoke every one kept (it alone holds the Sign in with Apple key: /api/apple/revoke). The vault and the app's
// frame each keep and revoke their own (the vault on its erased sign-out, the frame in the erase's cleanups). Best effort: a token
// that cannot be revoked now stays for the next run; Apple also ends it when the person stops using Sign in with Apple for Witbitz.
const AUTH_BROKER = 'https://auth.witbitz.chat' // stamped at deploy (deploy.sh / build-vault.sh), as spaceEmailGate.js's

export const APPLE_KEY = 'space:apple-signin'
const MAX = 5
const read = () => { try { const a = JSON.parse(localStorage.getItem(APPLE_KEY) || '[]'); return Array.isArray(a) ? a.filter((x) => typeof x === 'string' && x) : [] } catch { return [] } }
const write = (a) => { try { if (a.length) localStorage.setItem(APPLE_KEY, JSON.stringify(a)); else localStorage.removeItem(APPLE_KEY) } catch { /* storage full: nothing kept */ } }

/** Keep one more refresh token (the newest few). */
export function keepAppleToken (rt) {
  if (typeof rt !== 'string' || !rt || rt.length > 2048) return
  write([rt, ...read().filter((x) => x !== rt)].slice(0, MAX))
}

/** Revoke every kept token at Apple, through the broker. → { ok, left } — `ok` when none is left. Nothing kept → ok. */
export async function revokeAppleTokens ({ broker = AUTH_BROKER, fetchImpl = (u, o) => fetch(u, o) } = {}) {
  const all = read()
  if (!all.length) return { ok: true, left: 0 }
  const base = String(broker || '').replace(/\/$/, '')
  if (!base || base.indexOf('__') === 0) return { ok: false, left: all.length, why: 'no sign-in broker' }
  const left = []
  for (const rt of all) {
    try {
      const r = await fetchImpl(base + '/api/apple/revoke', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rt }) })
      if (!r.ok) left.push(rt)
    } catch { left.push(rt) }
  }
  write(left)
  return left.length ? { ok: false, left: left.length, why: 'Sign in with Apple could not be ended just now' } : { ok: true, left: 0 }
}
