// spaces/public/idb.js — tiny IndexedDB key/value wrapper (single 'kv' store in the 'spaces' DB).
// Shared LEAF: the SW-visible mk mirror, the chat-ledger cache, and blob (image/PDF) caching all use it.
// Zero deps besides deviceSeal (through idbSeal.js) — only the indexedDB global otherwise.
//
// §PROTECT (docs/device-storage-protection.md, slice 3): the content caches (`chat:`, `wstate:`, `blob:`, `code:`) go
// through idbSeal.js — with device storage protection on they are sealed on write and opened on read; while the device is
// locked a protected key reads as absent and a write is dropped. Every other key, and every call while protection is off,
// is exactly what it was. `getRaw/setRaw/entriesRaw` bypass the layer for the migration itself.
import { DEVKEY_IDB, keepKeyRequest, validKeyRecord } from './deviceKeyCore.js'
import { wrapForStore, unwrapFromStore, unwrapStrict, migrateIdbProtection, unprotectIdb, idbNamingState, IDB_SHARED_NAMES } from './idbSeal.js'
import { seal, open as openSealed } from './deviceSeal.js'
import { isOpaqueName } from './sealedNames.js'

// §NAMES (docs/desktop-protection.md, phase 2): the naming state lives in idbSeal.js (set from the device key there and in the
// key worker); every get/set/del/entries below asks it.
const isNamed = (k) => { const n = idbNamingState(); return n.on && !IDB_SHARED_NAMES.includes(String(k)) && !isOpaqueName(String(k)) && !String(k).startsWith('nk:') } // nk: keeps its name: the worker writes it CLEAR (setRaw) only when previews are opted in, sealed under an opaque name otherwise
// ★ NO INDEXEDDB (the owner, 2026-10-12: an iPhone in Lockdown Mode — since iOS 17 it switches IndexedDB OFF, and an
//   installed web app cannot be exempted): every write here was dropped and every read was empty, so the chat cache and
//   Help's search copy held nothing ("0 messages from 0 of 152 Spaces") while the app itself worked from the network. With
//   no IndexedDB the same store lives in this page's MEMORY for the session — kept as a copy (structuredClone), as
//   IndexedDB keeps one — and is gone at the next launch, which is what Lockdown Mode asks for anyway.
export const idbMemory = { on: false }
// THE PAGE'S FIRST OPEN OF ITS DATABASE (2026-12-08, the owner's iPhone: the launch's first chat read was "db 1448 ms", the same read 2–7
// ms a moment later): `ms` once it has opened, null before — chatCache.js names it apart from the read
export const idbOpenInfo = { ms: null }
export const idb = (() => {
  let dbp, mem = null
  const memory = () => { if (!mem) { mem = new Map(); idbMemory.on = true } return mem }
  const copy = (v) => (v == null ? v : typeof structuredClone === 'function' ? structuredClone(v) : v)
  const open = () => dbp || (dbp = new Promise((res, rej) => {
    if (typeof indexedDB === 'undefined' || !indexedDB) { rej(Object.assign(new Error('no IndexedDB'), { noIdb: true })); return }
    let r
    const a0 = (typeof performance !== 'undefined' ? performance.now() : Date.now()) // how long THIS page's first open took (idbOpenInfo) — the launch's first read pays it
    const done = () => { try { idbOpenInfo.ms = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - a0) } catch { /* */ } }
    try { r = indexedDB.open('spaces', 1); r.addEventListener('success', done); r.addEventListener('error', done) } catch (e) { rej(Object.assign(e instanceof Error ? e : new Error(String(e)), { noIdb: true })); return }
    r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => { const db = r.result; db.onversionchange = () => { db.close(); dbp = null }; res(db) }; r.onerror = () => rej(Object.assign(r.error || new Error('open failed'), { noIdb: true }))
  }))
  // `fn` on IndexedDB, or `onMem(map)` when there is none (it never opened — a failed TRANSACTION stays a failure, as before)
  const tx = (mode, fn, onMem) => open().then((db) => new Promise((res, rej) => { const t = db.transaction('kv', mode), rq = fn(t.objectStore('kv')); t.oncomplete = () => res(rq && rq.result); t.onerror = t.onabort = () => rej(t.error || new Error('IndexedDB transaction aborted')) }),
    (e) => { if (e && e.noIdb && onMem) return onMem(memory()); throw e })
  const inRange = (k, pfx) => !pfx || String(k).startsWith(pfx)
  // §APP STORE (appStore.js; docs/hosted-app-design.md §6): in the hosted app every raw call below is the VAULT's — its store
  // under this app's address — and this frame keeps no database of its own. Set by the page's loader before the app runs.
  const vault = () => (typeof globalThis !== 'undefined' && typeof globalThis.__wbAppIdb === 'function' ? globalThis.__wbAppIdb : null)
  const getRaw = (k) => (vault() ? vault()('get', k).then((v) => (v === undefined ? null : v)) : tx('readonly', (s) => s.get(k), (m) => copy(m.get(k)))).catch(() => null)
  // MANY KEYS IN ONE TRANSACTION (2026-12-08): the key worker's unlock on a protected device read each room's sealed key (its opaque
  // `p:` name) with its own getRaw — one transaction per room, ~300 at every launch for the owner's 441 rooms, each a round trip to
  // WebKit's storage process, all ahead of the page's first read of the open room's messages. → the values in `keys`' order (null: none).
  const getRawMany = (keys) => (!keys.length ? Promise.resolve([]) : vault() ? Promise.all(keys.map(getRaw))
    : tx('readonly', (s) => { const rq = keys.map((k) => s.get(k)); return { get result () { return rq.map((r) => (r.result === undefined ? null : r.result)) } } }, (m) => keys.map((k) => { const v = copy(m.get(k)); return v === undefined ? null : v }))
      .catch(() => Promise.all(keys.map(getRaw)))) // a batch that failed: one by one, as before
  const setRawStrict = (k, v) => vault() ? vault()('set', k, v) : tx('readwrite', (s) => s.put(v, k), (m) => { m.set(k, copy(v)) })
  const setRaw = (k, v) => setRawStrict(k, v).catch(() => {})
  // ★★ A PREFIX READ LOADS ONLY THAT PREFIX (2026-10-06). Every key here is a string, so the keys under `pfx` are exactly the
  //    range [pfx, pfx + '\uffff'): IndexedDB answers it from the index without touching another prefix's VALUES. This used to be
  //    getAllKeys() + getAll() over the WHOLE store and a filter in JS — so the worker's `mk:` map at boot, its unseal/relock
  //    scans (three prefixes, on every unlock, i.e. on every load of a protected device) and the Code frame's session list each
  //    pulled every cached room's chat, widget state and attachment bytes into memory to keep a few hundred bytes of keys. On
  //    the owner's iPhone (204 rooms) that was the page's process being killed and restored moments after a Code open — the
  //    `back_forward` loads with no `leave` before them (docs/device-storage-protection.md § Memory).
  const range = (pfx) => (pfx ? IDBKeyRange.bound(pfx, pfx + '\uffff', false, true) : undefined)
  const entriesRaw = (pfx) => vault() ? vault()('entries', pfx || '').then((es) => (es || []).map(([k, v]) => [String(k), v])).catch(() => []) : open().then((db) => new Promise((res, rej) => {
    const t = db.transaction('kv', 'readonly'), s = t.objectStore('kv'), ks = s.getAllKeys(range(pfx)), vs = s.getAll(range(pfx))
    t.oncomplete = () => { const keys = ks.result || [], vals = vs.result || [], out = []; for (let i = 0; i < keys.length; i++) if (String(keys[i]).startsWith(pfx)) out.push([String(keys[i]), vals[i]]); res(out) }
    t.onerror = () => rej(t.error)
  }), (e) => { if (e && e.noIdb) return [...memory()].filter(([k]) => inRange(k, pfx)).map(([k, v]) => [String(k), copy(v)]); throw e }).catch(() => [])
  // Keys only — a scan over a prefix that never loads the values (the protection migration walks the content ONE entry at a
  // time with it: a getAll() of the values holds every cached room in memory at once, and that killed the page on an iPhone).
  const keysRaw = (pfx) => (vault() ? vault()('keys', pfx || '') : tx('readonly', (s) => s.getAllKeys(range(pfx)), (m) => [...m.keys()])).then((ks) => (ks || []).map(String).filter((k) => k.startsWith(pfx))).catch(() => [])
  const delRawStrict = (k) => vault() ? vault()('del', k) : tx('readwrite', (s) => s.delete(k), (m) => { m.delete(k) })
  const delRaw = (k) => delRawStrict(k).catch(() => {})
  const delStrict = async (k) => {
    if (isNamed(k)) {
      const namer = idbNamingState().namer
      if (!namer) throw new Error('cannot delete a protected key before unlocking')
      await delRawStrict(await namer.opaque(k))
    }
    await delRawStrict(k)
  }
  const delPrefixRaw = (pfx) => (vault() ? vault()('delPrefix', pfx || '') : tx('readwrite', (s) => { const rq = s.getAllKeys(range(pfx)); rq.onsuccess = () => { for (const k of (rq.result || [])) if (String(k).startsWith(pfx)) s.delete(k) } },
    (m) => { for (const k of [...m.keys()]) if (String(k).startsWith(pfx)) m.delete(k) })).catch(() => {})
  // §NAMES: the real names behind every opaque key (keys only — no value is read), [opaque, real] pairs.
  // ALL THE NAMES AT ONCE (2026-12-06, a cold tap on the owner's iPhone app waited for the key worker's unlock; WebKit makes each AWAITED
  // WebCrypto call a thread hop — the names were opened one by one, four passes per unlock): every name is asked in one batch
  const nameIndex = async () => { const nm = idbNamingState().namer; if (!nm) return []; const ks = await keysRaw('p:'); const ns = await Promise.all(ks.map((o) => nm.real(o))); const out = []; ks.forEach((o, i) => { if (ns[i] != null) out.push([o, ns[i]]) }); return out }
  // a value not yet moved under its opaque name (an unlock's migration runs in the background) still answers from its real name
  const legacyGet = (k) => getRaw(k).then((v) => (v == null ? v : unwrapFromStore(k, v)))
  // ⛔ A READ THAT FAILED IS NOT AN ABSENT VALUE (10·Q#2, pass 10): getRaw's catch answers null on a failed transaction (the iPhone's
  //   WebKit does fail one), and a caller that then WRITES a fresh value (the device key) destroys the one kept. getStrict throws
  //   instead; no database at all still answers from memory, as before.
  const getRawStrict = (k) => (vault() ? vault()('get', k).then((v) => (v === undefined ? null : v)) : tx('readonly', (s) => s.get(k), (m) => copy(m.get(k))))
  const self = {
    async keepDeviceKey(k, candidate, allowMemory = true) {
      if (k !== DEVKEY_IDB) throw new Error('not the device key')
      if (vault()) {
        try { return await vault()('keepDeviceKey', k, candidate) } catch (e) {
          if (e?.message !== 'unknown op keepDeviceKey') throw e
          // An older vault has only get/set. The caller holds the origin lock where supported.
          const existing = await getRawStrict(k)
          if (validKeyRecord(existing)) return existing
          await vault()('set', k, candidate)
          return candidate
        }
      }
      return tx('readwrite', s => keepKeyRequest(s, k, candidate), allowMemory && (m => {
        if (!validKeyRecord(m.get(k))) m.set(k, candidate)
        return copy(m.get(k))
      }))
    },
    // `t` (optional, diagnostics — chatCache.js): filled with each part's ms — name (the protected name), db (the read), unseal
    get: (k, t = null) => (!isNamed(k) ? (t ? (async () => { const a = performance.now(), fresh = !dbp; try { return await legacyGet(k) } finally { t.db = Math.round(performance.now() - a); if (fresh && idbOpenInfo.ms != null) t.open = idbOpenInfo.ms } })() : legacyGet(k)) : !idbNamingState().namer ? Promise.resolve(null)
      : (async () => {
        const at = () => performance.now(); let a = at()
        const o = await idbNamingState().namer.opaque(k); if (t) { t.name = Math.round(at() - a); a = at() }
        const fresh = !dbp; const v = await getRaw(o); if (t) { t.db = Math.round(at() - a); a = at(); if (fresh && idbOpenInfo.ms != null) t.open = idbOpenInfo.ms }
        if (v == null) return legacyGet(k)
        try { return await openSealed(idbNamingState().key, v) } finally { if (t) t.unseal = Math.round(at() - a) }
      })()).catch(() => null),
    set: (k, v) => (!isNamed(k) ? wrapForStore(k, v).then((stored) => (stored === undefined ? undefined : setRaw(k, stored)))
      : !idbNamingState().namer ? Promise.resolve(undefined) // locked or memory-only: dropped, never a write under a real name
        : (async () => { const nm = idbNamingState().namer, key = idbNamingState().key; const o = await nm.opaque(k); const stored = await seal(key, v); await setRaw(o, stored); await delRaw(k) })()).catch(() => {}),
    async clearStrict() {
      if (vault()) return vault()('delPrefix', '')
      if (typeof indexedDB === 'undefined' || !indexedDB) { memory().clear(); return }
      await tx('readwrite', store => store.clear())
      if (mem) mem.clear()
    },
    delStrict,
    del: (k) => (!isNamed(k) || !idbNamingState().namer ? delRaw(k) : idbNamingState().namer.opaque(k).then((o) => Promise.all([delRaw(o), delRaw(k)]))).catch(() => {}),
    delPrefix: (pfx) => (!idbNamingState().on || !idbNamingState().namer ? delPrefixRaw(pfx)
      : nameIndex().then((ix) => Promise.all([...ix.filter(([, n]) => n.startsWith(pfx)).map(([o]) => delRaw(o)), delPrefixRaw(pfx)]))).catch(() => {}),
    // All [key, value] pairs whose key starts with pfx. Used by the L1 worker to load its room→mk map.
    // `index`: a nameIndex() the caller already read (the key worker's unlock reads three prefixes: one pass over the names, not three)
    entries: (pfx, { index } = {}) => (async () => {
      const legacy = await entriesRaw(pfx).then((es) => Promise.all(es.map(async ([k, v]) => [k, await unwrapFromStore(k, v)])))
      if (!idbNamingState().on || pfx.startsWith('nk:') || IDB_SHARED_NAMES.some((n) => n.startsWith(pfx) || pfx.startsWith(n))) return legacy
      if (!idbNamingState().namer) return [] // locked: nothing readable
      const key = idbNamingState().key, seen = new Set(), out = []
      const picks = (Array.isArray(index) ? index : await nameIndex()).filter(([, n]) => n.startsWith(pfx)) // …and the values too: read and opened in one batch (not one by one)
      const vals = await getRawMany(picks.map(([o]) => o)) // one transaction for every value
      const opened = await Promise.all(picks.map(([, n], i) => (vals[i] == null ? null : openSealed(key, vals[i]).then((v) => [n, v], () => null /* another key's leftover */))))
      for (const e of opened) { if (!e) continue; out.push(e); seen.add(e[0]) }
      for (const [k, v] of legacy) if (!seen.has(k)) out.push([k, v])
      return out
    })().catch(() => []),
    // §NAMES: the real names under a prefix, values never read (the protection migration and listings).
    names: (pfx) => (idbNamingState().on && idbNamingState().namer ? nameIndex().then(async (ix) => [...ix.map(([, n]) => n).filter((n) => n.startsWith(pfx)), ...await keysRaw(pfx)]) : keysRaw(pfx)).catch(() => []),
    // Both room frames can boot while the privacy switch is being saved. Initialize only
    // an absent value, in one transaction with the read, so a late boot cannot undo it.
    // HIDE MY IP's push flag (`pushDirectAllowed`) is read by THIS origin's notification and key workers. In the hosted app
    // (vault()) the frame keeps no database: the vault's key worker writes the flag into the vault's own store (l1.js
    // mirrorPushPrivacy → l1relay), where the vault's workers read it — so both writes below are no-ops there.
    initPushDirect: () => vault() ? Promise.resolve() : tx('readwrite', store => {
      const read = store.getKey('pushDirectAllowed')
      read.onsuccess = () => { if (read.result === undefined) store.put(true, 'pushDirectAllowed') }
    }, m => { if (!m.has('pushDirectAllowed')) m.set('pushDirectAllowed', true) }),
    requireLocalDisk: async () => { if (vault()) throw Error('a local database is required'); await open() },
    setDeviceRaw: (k, v) => vault() ? Promise.resolve() : tx('readwrite', (s) => s.put(v, k)),
    getRaw, getRawMany, getRawStrict, setRaw, setRawStrict, delRaw, entriesRaw, keysRaw, nameIndex,
    /** A read that THROWS when it failed (never null for an error) — for a value that must not be replaced on a failed read. */
    async getStrict(k) {
      if (isNamed(k)) {
        const { namer, key } = idbNamingState()
        if (!namer) throw new Error('Unlock device storage to read this entry')
        const v = await getRawStrict(await namer.opaque(k))
        if (v != null) return openSealed(key, v)
      }
      return unwrapStrict(k, await getRawStrict(k))
    },
    // §PROTECT: switch on / unlock (seal the clear content in place) and switch off (write it back) — the lock hooks call these.
    protect: (rawKey) => migrateIdbProtection(self, rawKey),
    unprotect: (rawKey) => unprotectIdb(self, rawKey),
  }
  return self
})()
