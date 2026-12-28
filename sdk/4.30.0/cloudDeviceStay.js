// cloudDeviceStay.js — THE CLOUD DEVICE STAYS THROUGH "SIGN OUT ALL OTHER DEVICES" AND A NEW RECOVERY CODE (owner, 2026-12-28: "How come sign
// out from all devices and making a new recovery code resets star?"). Both are the lost-phone tools, and the account's cloud device is no
// phone: signing it out wiped the account there and stopped Star. Three small parts, the same for the app, the hosted app's vault and the SDK:
//   · deviceToKeep — the cloud device's own key, asked from the device itself (never taken from a list; door `stay`): the app names it in the request
//     (`keep_spks`), and the account service keeps that one row signed in (control-plane/src/lib/acct/devices.mjs keepOf);
//   · rekeyDevice — a new code makes a new master, so a new cloud-device key (cloudDeviceKey.js): the key from before proves the request and
//     the device moves the account's record and Star's index under the new one (cloud-device/store.mjs rekey);
//   · a device that went out with the others all the same (an older app, no answer at that moment) pauses for a week and says so in its
//     hello (`signedOut`): the app offers to add it back (cloudDeviceSheet.js).
// `ask(t, body)` → the device's answer; a refusal THROWS with its `code` (cloudDeviceSheet.js ask, the vault's and the SDK's adapters).
import { deviceAccountKey } from './cloudDeviceKey.js'

export const STAY_ASK_MS = 8000 // a device that does not answer in this time is not named: it pauses, and is added back later
export const OUT_KEEP_DAYS = 7 // = cloud-device/service.mjs: how long a device signed out with the others keeps the account
const SPK = /^[A-Za-z0-9_-]{40,128}$/
const b64 = (u8) => { let s = ''; for (const c of u8) s += String.fromCharCode(c); return btoa(s) }

/** The cloud device's key, when it works for `email` and is one of the account's devices → [spk] ([] when it does not, or did not answer). */
export async function deviceToKeep (ask, email, { ms = STAY_ASK_MS } = {}) {
  const me = String(email || '').trim().toLowerCase()
  if (!me || typeof ask !== 'function') return []
  let timer = null
  const asked = (async () => {
    const h = await ask('hello')
    if (!h || String(h.email || '').toLowerCase() !== me || !h.registered) return []
    // `stay`: the device answers its key only to a device that is signed in to the account (this request carries its room pass), and from
    // then on takes requests only from such devices (cloud-device/doorGate.mjs) — so a device that is kept never keeps listening to a phone
    // that was signed out. A device from before this knows no `stay`: it is not named, and goes with the others as it always did.
    const k = await ask('stay')
    return k && typeof k.spk === 'string' && SPK.test(k.spk) ? [k.spk] : []
  })().catch(() => [])
  try { return await Promise.race([asked, new Promise((resolve) => { timer = setTimeout(() => resolve([]), ms) })]) } finally { clearTimeout(timer) }
}

/** Move the device's record under the key of `master`, proving with the key of one of `prevMasters` ([{ m: base64 }] — the masters before a
 *  new code, newest first). → 'moved' | 'none' (no earlier master's key is the record's). Any other refusal throws. */
export async function rekeyDevice (ask, master, prevMasters) {
  const key = await deviceAccountKey(master)
  try {
    for (const x of Array.isArray(prevMasters) ? prevMasters : []) {
      let old = null
      try { old = await deviceAccountKey(x && x.m) } catch { continue } // a malformed entry
      try { await ask('rekey', { old: b64(old), key: b64(key) }); return 'moved' } catch (e) { if (!e || e.code !== 'wrong_key') throw e } finally { old.fill(0) }
    }
    return 'none'
  } finally { key.fill(0) }
}

/** THE SIGN-OUT HAPPENED AND THE DEVICE STAYED: say hello with a pass made after it. A pass names the account's epoch, which the sign-out
 *  raised; the device's gate moves to the highest epoch a signed-in device shows it and refuses every pass from before — so a phone that took
 *  a ten-minute pass just before it was signed out is refused from this moment, not ten minutes on (cloud-device/doorGate.mjs).
 *  `renew()` → this device's pass, made anew; `ask` as above. Best effort: the device also learns the epoch from its own passes. */
export async function confirmStay (ask, renew) {
  try { await renew() } catch { /* the hello below then carries the pass this device has */ }
  try { await ask('hello'); return true } catch { return false }
}

// THE REGULAR APP'S PAGE says how it reaches its cloud device (cloudDeviceSheet.js, loaded with the app): the account screens (acctV2Wiring.js)
// ask through here, so they import nothing of the card.
let _here = null
export const setStayHere = (o) => { _here = o && typeof o.keep === 'function' ? o : null }
/** → [spk]: the cloud device to keep signed in, as this page reaches it ([] on a page that has none). */
export const keptDevicesHere = async () => { try { return _here ? ((await _here.keep()) || []) : [] } catch { return [] } }
/** The sign-out that kept it is done (confirmStay above). */
export const stayConfirmedHere = async () => { try { return _here && typeof _here.confirm === 'function' ? await _here.confirm() : false } catch { return false } }
