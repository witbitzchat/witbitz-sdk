// deviceKeyCore.js — THIS BROWSER'S DEVICE KEY, wherever it is kept: the regular app's page (devices.js, its idb) and the hosted
// app's VAULT (vault-loader.js, the vault origin's own store — docs/hosted-account-v2-plan.md: the new account service's client
// runs there, so its device key is the vault's). One P-256 signing key whose private half can never be exported; stored as a
// CryptoKey under `devkey:v1` (never sealed: sealing a non-extractable key protects nothing — idbSeal IDB_SHARED_NAMES).
// `store` = { get(key), set(key, value) } over raw IndexedDB values.
export const DEVKEY_IDB = 'devkey:v1'
const b64u = (u8) => btoa(String.fromCharCode(...u8)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

// Boot, pairing and another tab can all ask before the first key exists. Serialize the read and possible
// write together, including intentional replacements. Each caller reads its own store inside the lock.
let localWrites = Promise.resolve()
function withKeyLock(work) {
  const runHere = () => {
    const result = localWrites.then(work)
    localWrites = result.catch(() => {})
    return result
  }
  let locks
  try { locks = globalThis.navigator?.locks } catch { /* embedded without Web Locks */ }
  if (!locks) return runHere()
  let entered = false
  return locks.request('witbitz:device-key', () => { entered = true; return work() }).catch(e => {
    if (!entered && e?.name === 'SecurityError') return runHere()
    throw e
  })
}

export const validKeyRecord = rec => !!(rec?.spk && (typeof CryptoKey === 'undefined' || rec.priv instanceof CryptoKey))

// Start inside a readwrite transaction. Its completion, after the optional put, commits the returned winner.
export function keepKeyRequest(objectStore, key, candidate) {
  const kept = { result: candidate }
  const read = objectStore.get(key)
  read.onsuccess = () => {
    if (validKeyRecord(read.result)) kept.result = read.result
    else objectStore.put(candidate, key)
  }
  return kept
}

async function generateAndKeep(store, first = false) {
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']) // false ⇒ the PRIVATE half can never be exported
  const rec = { priv: kp.privateKey, pub: kp.publicKey, spk: b64u(new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey))), at: Date.now() }
  if (first && store.keep) return store.keep(DEVKEY_IDB, rec)
  await store.set(DEVKEY_IDB, rec) // CryptoKey is structured-cloneable → the non-extractable key persists as a key, never as bytes
  return rec
}

/** Explicit replacement, even if this device already has a key. */
export const newKeyRecord = (store) => withKeyLock(() => generateAndKeep(store))

/** The kept key, or a new one when there is none — or when what is kept is no key (sealed as JSON by an older protected-storage
 *  build → `{}`). → { priv, pub, spk, at } */
export async function ensureKeyRecord(store) {
  return withKeyLock(async () => {
    const rec = await store.get(DEVKEY_IDB)
    if (validKeyRecord(rec)) return rec
    return generateAndKeep(store, true)
  })
}

const KEY_RETRY_MS = [150, 400, 900]
/** A key store whose `get` THROWS on a read that keeps failing (never null) and whose `set` throws when not kept — so
 *  ensureKeyRecord never writes a new key over one it could not read (sync sweep 11-16 #2 in the vault; 10·Q#2 in the regular app). */
export function retryingKeyStore({ get, set, keep }, { wait = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  return {
    keep,
    get: async (k) => {
      let last = null
      for (let i = 0; i <= KEY_RETRY_MS.length; i++) {
        if (i) await wait(KEY_RETRY_MS[i - 1])
        try { return await get(k) } catch (e) { last = e }
      }
      throw Object.assign(new Error('the device key could not be read'), { code: 'device_key_unreadable', cause: last })
    },
    set: async (k, v) => { if ((await set(k, v)) === false) throw Object.assign(new Error('the device key could not be kept'), { code: 'device_key_unwritable' }) },
  }
}

