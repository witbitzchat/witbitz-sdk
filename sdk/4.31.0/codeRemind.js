// codeRemind.js — "CODE IS WAITING FOR YOUR APPROVAL" (docs/approval-reminders.md; the owner, 2026-10-13: "Maybe it can tickle
// the device that initiated the turn"). The device that sends a prompt gives its computer two things with it: a GRANT (this
// device's push address, signed by the server — op `remindgrant`) and a KEY of this device's own. When an approval waits a
// minute, then ten, the computer seals "waiting for your approval" under that key and asks the server to push it to the
// grant's address (op `coderemind`); this device's service worker opens it (sw-notif-core wbxCodeRemindOpen) — the server
// never reads it. The key is kept where that worker reads it: this app's idb, or — in the hosted app — the vault's.
export const REMIND_KEY = 'codeRemindKey'
const GRANT_REUSE_MS = 3 * 24 * 3600_000 // a grant lasts a week (approvalRemind.GRANT_TTL_MS); asked again after three days

const b64u = (b) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

/** This device's reminder key in `idb` (created once): 32 random bytes, base64url.
 * `clear: false` (a protected device with previews off — the owner, 2026-10-19): the key is kept in this page's MEMORY only and
 * any stored copy is removed, so a locked device's worker finds none and shows the generic reminder (it never holds the device
 * key, so a sealed copy could not help it). `clear: true` writes the key where the worker reads it, as before. */
let _memKey = null
export async function localRemindKey (idb, { clear = remindClear() } = {}) {
  let k = null
  try { k = await idb.getRaw(REMIND_KEY) } catch { k = null }
  if (!(typeof k === 'string' && k.length >= 40)) k = null
  if (!clear) {
    if (k) { _memKey = _memKey || k; await dropClearRemindKey(idb) }
    return (_memKey = _memKey || b64u(crypto.getRandomValues(new Uint8Array(32))))
  }
  if (k) return k
  k = _memKey || b64u(crypto.getRandomValues(new Uint8Array(32)))
  await idb.setRaw(REMIND_KEY, k)
  return k
}
/** Remove the stored (clear) key — protection on, or previews turned off. */
export async function dropClearRemindKey (idb) { try { await (idb.delRaw ? idb.delRaw(REMIND_KEY) : idb.setRaw(REMIND_KEY, null)) } catch { /* */ } }
// Who decides: space.js sets it from the lock (`!protectOn() || previewsOn()`); unset = clear, as before.
let _clearFn = () => true
export function setRemindPolicy (fn) { _clearFn = typeof fn === 'function' ? fn : () => true }
function remindClear () { try { return !!_clearFn() } catch { return true } }

/** → async () => { grant, key, url } | null. getSub() = this device's push subscription (JSON) or null; getKey() = its key;
 *  grant(sub, others) = the server's signed grant or null; url() = the endpoint the computer posts to.
 *  getOthers() = the account's OTHER devices' push subscriptions (the owner, 2026-11-16: "I think it should notify all devices"):
 *  the grant names them too, so the reminder reaches every device — the others show the plain notice (the text is sealed under
 *  THIS device's key). A change in that list asks for a new grant. */
export function makeCodeRemind ({ getSub, getKey, grant, url, getOthers = () => [], now = Date.now }) {
  let cached = null
  return async () => {
    try {
      const sub = await getSub()
      if (!sub || typeof sub.endpoint !== 'string') return null
      let others = []
      try { others = ((await getOthers()) || []).filter((o) => o && typeof o.endpoint === 'string' && o.endpoint !== sub.endpoint) } catch { others = [] }
      const who = [sub.endpoint, ...others.map((o) => o.endpoint)].join('|')
      if (cached && cached.who === who && now() - cached.at < GRANT_REUSE_MS) return cached.v
      const [key, g] = await Promise.all([getKey(), grant(sub, others)])
      const u = url()
      if (!key || !g || !/^https:\/\//.test(u || '')) return null
      cached = { who, at: now(), v: { grant: g, key, url: u } }
      return cached.v
    } catch { return null }
  }
}

/** In the hosted app the key lives in the VAULT (its worker shows the notification) and never comes here: this stands in its place, and the
 *  message that gives it to the computer is sealed by the vault (vault-loader `remindSeal`; codeTransport.js sendRemind). */
export const VAULT_REMIND = 'vault'
