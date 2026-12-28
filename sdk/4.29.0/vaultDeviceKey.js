// THE HOSTED VAULT'S DEVICE STORAGE KEY (docs/vault-at-rest-and-invites-plan.md § 1, phase 1). 32 random bytes made once per vault
// origin and kept WRAPPED (AES-GCM) under a NON-extractable key in this origin's IndexedDB — the builders' vault's pattern
// (vaultAtRest.deviceWrapKey). At every launch the vault unwraps it with no prompt and hands the bytes to the same three sealers
// passkey protection uses (protectedLocal, the key worker, idbSeal): a copy, sync or search of the saved data alone finds no room
// key. It does NOT stand against malware that copies the whole browser profile (the wrapping key is in it) — the passkey does.
//
// null when there is no IndexedDB (Lockdown Mode, some private windows): the vault stays as it is, clear — never a key lost for want
// of a seal (the builders' vault's rule). A wrapped key the wrapping key cannot open (IndexedDB half cleared) also answers null and
// `lost: true`: the sealed entries cannot be opened, and the caller treats the device as new.
const DB = 'wbvault-device-key'
const reqP = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) })

/** The sealing switch's clear marker (protectedLocal.js STAYS_CLEAR): set once this vault's storage was sealed by the device key, so
 *  the next launch's protectedLocal starts sealed (reads wait for the unlock) instead of passing through. */
export const AT_REST_MARK = 'vault:atrest'

// ⛔ A READ THAT FAILED IS NOT A KEY THAT IS GONE (the owner's iPhone, 2026-11-14 12:43:56Z: "My account was reset"). Any error here
//   answered null — the same answer as "this browser has no IndexedDB" — and the vault, finding its storage sealed, took it for a lost
//   key and dropped every sealed entry, the account record among them. iOS fails IndexedDB opens now and then (a page woken from the
//   background: "Connection to Indexed Database server lost"). So: a failed read is tried again (`tries`), and one that keeps failing
//   answers `{ raw: null, error }` — the caller deletes nothing on it. `made` is true only when THIS call wrote the key: an `add` that
//   lost to an existing one (a read that came back empty for a moment) is not a new key.
const RETRY_MS = [150, 400, 900]

// THE OS KEY STORE MAY WAIT FOR THE PERSON (the owner's WSL, 2026-11-22): a keyring never set up asks for a password in a window of its own
//   (GNOME Keyring's prompt — on WSL it can open behind the app), and the read waits for that answer. It used to wait in silence under the
//   loading screen until the boot watch said "didn't finish loading" and offered a Repair that cannot help. Now: the wait is marked
//   `data-unlocking` (the boot watch holds its verdict, vault-boot-guard.js), the loading screen says what it waits for, and a key store
//   that never answers ends in an error (the caller's "Couldn't open your saved data" — Try again), never a hang.
export const KEY_WAIT_MS = 180000
const KEY_WAIT_SAY_MS = 3000
export async function waitForKeyStore (call, ms = KEY_WAIT_MS) {
  const doc = typeof document !== 'undefined' ? document : null
  const root = doc && doc.documentElement
  let said = null, sayT = 0, endT = 0
  try { if (root) root.setAttribute('data-unlocking', 'keyring') } catch { /* */ }
  sayT = setTimeout(() => {
    try {
      const t = doc && doc.querySelector('#bootLoad .bl-txt')
      if (t) { said = t.textContent; t.textContent = 'Waiting for your keyring… If a window asks for a keyring password, answer it — it may be behind this one.' }
    } catch { /* */ }
  }, KEY_WAIT_SAY_MS)
  try {
    return await Promise.race([typeof call === 'function' ? call() : call, new Promise((resolve) => { endT = setTimeout(() => resolve({ error: 'the keyring did not answer in ' + Math.round(ms / 1000) + ' s' }), ms) })])
  } finally {
    clearTimeout(sayT); clearTimeout(endT)
    try { if (root && root.getAttribute('data-unlocking') === 'keyring') root.removeAttribute('data-unlocking') } catch { /* */ }
    try { const t = said != null && doc.querySelector('#bootLoad .bl-txt'); if (t) t.textContent = said } catch { /* */ }
  }
}
/** @returns {Promise<{ raw: Uint8Array, made: boolean, os?: true } | { raw: null, lost: true } | { raw: null, error: string } | null>} */
export async function deviceStorageKey ({ desktop = globalThis.WitbitzDesktop, idb = (typeof indexedDB !== 'undefined' ? indexedDB : null), subtle = (globalThis.crypto && crypto.subtle), tries = RETRY_MS.length + 1, wait = (ms) => new Promise((r) => setTimeout(r, ms)), keyWaitMs = KEY_WAIT_MS } = {}) {
  // THE DESKTOP APP (desktop/keyStore.mjs, Linux and the Mac): the key is kept by the operating system's key store (the Keychain, the
  // Secret Service), not beside the files it seals — a copy of the app's files opens nothing. Its `error` is this function's (the caller
  // deletes nothing); a desktop app with no usable key store (Linux without a keyring) falls back to this origin's own key below.
  if (desktop && typeof desktop.storageKey === 'function') {
    let r = null
    try { r = await waitForKeyStore(() => desktop.storageKey(), keyWaitMs) } catch (e) { r = { error: String((e && e.message) || e).slice(0, 200) } }
    if (r && typeof r.raw === 'string' && r.raw) {
      const raw = Uint8Array.from(atob(r.raw.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
      if (raw.length === 32) return { raw, made: !!r.made, os: true }
      return { raw: null, error: 'desktop key: bad length' }
    }
    // `refused`: the key store answered and would not open the key saved here (made under a keyring since replaced) — not "no keyring"
    if (!(r && /^no_(keystore|keyring)$/.test(String(r.error)))) return { raw: null, error: 'desktop key: ' + String((r && r.error) || 'no answer').slice(0, 160), ...(/^(keystore_refused|bad_key)/.test(String(r && r.error)) ? { refused: true } : {}) }
  }
  if (!idb || !subtle) return null
  let last = null
  for (let i = 0; i < tries; i++) {
    if (i) await wait(RETRY_MS[Math.min(i - 1, RETRY_MS.length - 1)])
    try { return await readOnce(idb, subtle) } catch (e) { last = e }
  }
  return { raw: null, error: String((last && (last.name ? last.name + ': ' : '') + (last.message || '')) || last || 'unknown').slice(0, 200) }
}

// A LOST STORAGE CONNECTION IS MENDED BY A NEW PAGE, NOT BY ANOTHER TRY (the owner's iPhone, 2026-12-23: the "Couldn't open your saved
//   data" card on returning from WhatsApp). WebKit's words for it: "Connection to Indexed Database server lost. Refresh the page to try
//   again." So before the person is asked, the page is loaded again ONCE by itself — remembered in sessionStorage, which a reload keeps;
//   where it cannot be remembered there is no reload (never a loop). Deletes nothing, like the card it precedes.
const RELOAD_MARK = 'wb:device-key-reload'
const RELOAD_AGAIN_MS = 60000
/** `dk`: what deviceStorageKey answered. true → the page is being reloaded (the caller stops there); false → ask the person.
 *  Not for a browser with no IndexedDB (null) nor the desktop app's key store: a reload mends neither. */
export async function reloadOnceForKey (dk, { store = safeSession(), doc = (typeof document !== 'undefined' ? document : null), now = Date.now, reload = () => location.reload() } = {}) {
  if (!dk || !dk.error || /^desktop key:/.test(dk.error) || !store) return false
  try {
    const t = now(), at = Number(store.getItem(RELOAD_MARK)) || 0
    if (at && t >= at && t - at < RELOAD_AGAIN_MS) return false
    store.setItem(RELOAD_MARK, String(t))
    if (store.getItem(RELOAD_MARK) !== String(t)) return false
  } catch { return false }
  // a page still in the background may lose the storage again: wait for the person to be back
  if (doc && doc.visibilityState === 'hidden') await new Promise((res) => { const seen = () => { if (doc.visibilityState !== 'hidden') { doc.removeEventListener('visibilitychange', seen); res() } }; doc.addEventListener('visibilitychange', seen) })
  reload()
  return true
}
function safeSession () { try { return typeof sessionStorage !== 'undefined' ? sessionStorage : null } catch { return null } }

async function readOnce (idb, subtle) {
  let db = null
  try {
    db = await new Promise((res, rej) => { const r = idb.open(DB, 1); r.onupgradeneeded = () => r.result.createObjectStore('k'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) })
    const get = (k) => reqP(db.transaction('k', 'readonly').objectStore('k').get(k)).then((v) => v || null)
    // `add`, never `put`: two tabs making it at once — the first wins, both read back the same one
    const add = (k, v) => new Promise((res) => { const t = db.transaction('k', 'readwrite'); t.objectStore('k').add(v, k); t.oncomplete = () => res(true); t.onabort = () => res(false); t.onerror = (e) => { try { e.preventDefault() } catch { /* */ } } }) // true: this call wrote it
    let wrap = await get('wrap')
    if (!wrap) { await add('wrap', await subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])); wrap = await get('wrap') }
    if (!wrap || wrap.type !== 'secret') return null
    let made = false, sealed = await get('sealed')
    if (!sealed) {
      const raw = crypto.getRandomValues(new Uint8Array(32)), iv = crypto.getRandomValues(new Uint8Array(12))
      made = await add('sealed', { iv, ct: new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, wrap, raw)) })
      sealed = await get('sealed')
      if (!sealed) throw new Error('the device key could not be read back')
    }
    try { return { raw: new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: sealed.iv }, wrap, sealed.ct)), made } } catch { return { raw: null, lost: true } }
  } finally { try { db && db.close() } catch { /* */ } }
}

// WHAT THE FAILED LAUNCH SAID, KEPT FOR THE NEXT ONE THAT OPENS (2026-12-23): the boot log and the tap trail are sealed, and a line written
//   while the storage is locked lives in memory only — so the one launch worth reading left nothing in the diagnostics. The error's
//   words and the time (no key, no room, no person) wait under a clear name (protectedLocal STAYS_CLEAR) and go into the log once it opens.
export const KEY_UNREAD = 'space:atrest-unread'
const KEY_UNREAD_CAP = 10
const localStore = () => { try { return typeof localStorage !== 'undefined' ? localStorage : null } catch { return null } }
const unreadList = (store) => { try { const a = JSON.parse(store.getItem(KEY_UNREAD) || '[]'); return Array.isArray(a) ? a : [] } catch { return [] } }
export function noteKeyUnread (error, { store = localStore(), now = Date.now } = {}) {
  if (!store) return
  try { store.setItem(KEY_UNREAD, JSON.stringify([...unreadList(store), { at: now(), e: String(error || 'no IndexedDB').slice(0, 200) }].slice(-KEY_UNREAD_CAP))) } catch { /* a full store: the log misses a line */ }
}
/** → the lines to log, oldest first; the note is taken off. */
export function takeKeyUnread ({ store = localStore() } = {}) {
  if (!store) return []
  const list = unreadList(store)
  if (list.length) { try { store.removeItem(KEY_UNREAD) } catch { /* said again next time */ } }
  return list.filter((x) => x && Number.isFinite(x.at)).map((x) => 'at rest — an earlier launch, ' + new Date(x.at).toISOString().slice(0, 19).replace('T', ' ') + ' UTC, could not read the device key (' + String(x.e).slice(0, 200) + ')')
}

// ⛔ WHEN THE KEY COULD NOT BE READ — WHAT THE PERSON IS TOLD (the owner, 2026-12-26, the iPhone app on the Mac mini with its disk 97%
//   full: "Couldn't open your saved data" with no reason, and "Start over on this device" — the one tap that clears the only copy — on
//   the first card → "How can we prevent this" → "Yes. Do the same in all apps"). Three things, for the regular app, the vault (the
//   hosted app and every native app), the Code page and the builders' vault:
//   1. PATIENCE: storage that went away (the page's web process restarted, a phone woken) often comes back within seconds, so after the
//      one reload the key is asked for again every few seconds for KEY_PATIENCE_MS before anyone is asked (`patientKey`).
//   2. SAY WHY: the card names what the device said, and a device that is almost full is told so — the app's own bridge knows the free
//      space where there is one (`freeSpace()` on WitbitzDeviceLock / WitbitzOrientation: the Mac, Windows, iPhone and Android apps);
//      a browser has only its storage estimate and the error's words (`deviceSpace`, `keyTrouble`).
//   3. START OVER IS A SECOND STEP: the first card offers Try again and Other options; only the second names Start over (`TROUBLE_*`).
export const KEY_PATIENCE_MS = 12000
const PATIENCE_EVERY_MS = 2000
/** `first`: the failed answer. Asks `keyOf` again until it answers a key (or a key that is gone), or `ms` pass. The desktop app's key
 *  store already waited (waitForKeyStore) and a browser with no IndexedDB never will: neither is asked again. */
export async function patientKey (keyOf, first, { ms = KEY_PATIENCE_MS, every = PATIENCE_EVERY_MS, wait = (t) => new Promise((r) => setTimeout(r, t)), now = Date.now, doc = (typeof document !== 'undefined' ? document : null) } = {}) {
  if (!first || !first.error || /^desktop key:/.test(first.error) || !(ms > 0)) return first
  // the boot watches (space.html, vault-boot-guard.js) hold their "didn't finish loading" verdict while `data-unlocking` is set
  const root = doc && doc.documentElement
  let said = null
  try { if (root && !root.hasAttribute('data-unlocking')) root.setAttribute('data-unlocking', 'storage') } catch { /* */ }
  try { const t = doc && doc.querySelector('#bootLoad .bl-txt'); if (t) { said = t.textContent; t.textContent = 'Opening your saved data…' } } catch { /* */ }
  let dk = first; const end = now() + ms
  try {
    while (now() < end) {
      await wait(Math.min(every, Math.max(0, end - now())))
      try { dk = await keyOf() } catch (e) { dk = { raw: null, error: String((e && e.message) || e).slice(0, 200) } }
      if (!dk || !dk.error) return dk
    }
    return dk
  } finally {
    try { if (root && root.getAttribute('data-unlocking') === 'storage') root.removeAttribute('data-unlocking') } catch { /* */ }
    try { const t = said != null && doc.querySelector('#bootLoad .bl-txt'); if (t) t.textContent = said } catch { /* */ }
  }
}

/** Free bytes, where they can be known: the app's bridge says the DEVICE's (from: 'device'); a browser says this site's share of its
 *  storage (from: 'browser'). null when nothing answers within a second and a half. */
export async function deviceSpace ({ bridges = [globalThis.WitbitzDeviceLock, globalThis.WitbitzOrientation], storage = (typeof navigator !== 'undefined' && navigator.storage) || null, ms = 1500 } = {}) {
  const within = (p) => Promise.race([Promise.resolve().then(p), new Promise((r) => setTimeout(() => r(null), ms))])
  for (const b of bridges) {
    if (!b || typeof b.freeSpace !== 'function') continue
    try { const v = await within(() => b.freeSpace()); const n = typeof v === 'string' ? Number(v) : v; if (Number.isFinite(n) && n >= 0) return { free: n, from: 'device' } } catch { /* an older app */ }
  }
  if (storage && typeof storage.estimate === 'function') {
    try { const e = await within(() => storage.estimate()); if (e && Number.isFinite(e.quota) && Number.isFinite(e.usage)) return { free: Math.max(0, e.quota - e.usage), from: 'browser' } } catch { /* */ }
  }
  return null
}

const LOW_DEVICE_BYTES = 2e9 // the device itself: under 2 GB free, WebKit and Chromium start refusing storage
const LOW_BROWSER_BYTES = 50e6 // this site's share of the browser's storage
const FULL_WORDS = /quota|disk is full|disk full|no space|not enough space|SQLITE_FULL|storage (is )?full/i
const gb = (n) => (n / 1e9 < 10 ? (Math.round(n / 1e8) / 10) : Math.round(n / 1e9)) + ' GB'
export const TROUBLE_TITLE = 'Couldn’t open your saved data'
export const TROUBLE_OK = 'Try again'
export const TROUBLE_MORE = 'Other options'
export const START_OVER_Q = { title: 'Start over on this device?', message: 'This device’s saved copy will be cleared. Only continue if you can open your Spaces on another device or restore them from a backup. Clearing the only copy permanently loses access to those Spaces.', ok: 'Start over', no: 'Cancel', danger: true }
/** → { low, message } — the card's words for a key that could not be read. `who`: 'Spaces' or 'Code'; `error`: what the read said. */
export function keyTrouble (error, space, { who = 'Spaces' } = {}) {
  const e = String(error || '').slice(0, 200)
  const low = FULL_WORDS.test(e) || !!(space && space.free < (space.from === 'device' ? LOW_DEVICE_BYTES : LOW_BROWSER_BYTES))
  const safe = who === 'Code' ? 'Nothing was deleted.' : 'Nothing was deleted — your Spaces are safe.'
  const head = low
    ? 'This device is almost out of storage' + (space && space.from === 'device' ? ' (' + gb(space.free) + ' free)' : '') + ', so ' + who + ' couldn’t open your saved data. Free some space, then try again. ' + safe
    : who + ' couldn’t read this device’s key to your saved data just now' + (who === 'Code' ? ', so your computers and sessions can’t show' : '') + '. ' + safe + ' Try again, or close Spaces and open it again.'
  return { low, message: head + (e ? '\n\nWhat this device said: ' + e : '') }
}
