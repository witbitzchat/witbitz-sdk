// nativePush.js — NOTIFICATIONS INSIDE THE ANDROID APP (docs/android-notifications.md). Its WebView has no Notification, no
// PushManager and no push on a service worker registration. The app's shell exposes `window.WitbitzPush` (PushBridge.kt): FCM
// for delivery, and the app's OWN Web Push keys (p256dh, auth), so the server encrypts exactly as for a browser. Here the three
// missing pieces are supplied from it, so every existing path — the permission check, subscribeRobust (pushCore.js), the
// subscription's toJSON to the app frame, unsubscribe — runs unchanged. Outside the app (no bridge) this does nothing.
// The Android / Windows / Mac bridges answer at once (a @JavascriptInterface); the iPhone app's answers with a PROMISE of the same
// string (PushBridge.swift, 2026-12-14: its synchronous prompt() paused every inline video — the scanner's camera). So every call
// here is AWAITED, which takes either; `permission()` alone is synchronous on every bridge (the iPhone shim keeps the last answer). The bridge is visible to EVERY frame of the WebView, so each call
// but permission() carries this launch's key, which the shell serves on the vault's own origin only (KEY_PATH, no CORS): the
// app this page frames, or any widget, cannot read it.
const b64 = (s) => { const t = String(s).replace(/-/g, '+').replace(/_/g, '/'); const bin = atob(t + '='.repeat((4 - (t.length % 4)) % 4)); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u.buffer }
import { nativeCall } from './nativeCall.js' // a call that waits (FCM, the permission's prompt) does not hold the page
import { carriedTailRecord, prefetchHashKey } from './prefetchPoll.js'
const parse = (s) => { try { return JSON.parse(s || 'null') } catch { return null } }

/** Install the shims on `w` (the window) when the app's bridge is there. → whether it did. */
export const KEY_PATH = '/__witbitz/push-key'
export function installNativePush (w = globalThis, { fetch: f = w && w.fetch ? w.fetch.bind(w) : null } = {}) {
  const B = w && w.WitbitzPush
  if (!B || typeof B.subscribe !== 'function') return false
  let _key = null
  const key = () => (_key = _key || Promise.resolve().then(async () => { const r = f && await f(KEY_PATH, { cache: 'no-store' }); return r && r.ok ? (await r.text()).trim() : '' }).catch(() => ''))
  const perm = () => { try { const p = String(B.permission()); return p === 'granted' || p === 'denied' ? p : 'default' } catch { return 'default' } }
  const subOf = (j) => {
    if (!j || typeof j.endpoint !== 'string' || !j.keys) return null
    const keys = { p256dh: String(j.keys.p256dh), auth: String(j.keys.auth) }
    return {
      endpoint: j.endpoint, expirationTime: null, options: { userVisibleOnly: true, applicationServerKey: null },
      toJSON: () => ({ endpoint: j.endpoint, expirationTime: null, keys: { ...keys } }),
      getKey: (name) => (keys[name] ? b64(keys[name]) : null),
      unsubscribe: async () => { try { const ok = String(await nativeCall(B, 'unsubscribe', await key())) === 'ok'; if (ok) forgotAll(); return ok } catch { return false } }, // the app forgot the Space keys too: send them again next time (the review)
    }
  }
  const pushManager = Object.freeze({
    getSubscription: async () => { const k = await key(); await raiseRotated(k); return subOf(parse(await nativeCall(B, 'subscription', k))) },
    subscribe: async () => {
      const j = parse(await nativeCall(B, 'subscribe', await key()))
      if (!j || j.error) { const e = new Error('notifications: ' + ((j && j.error) || 'unavailable')); e.name = j && j.error === 'permission' ? 'NotAllowedError' : 'AbortError'; throw e }
      sendFaceless() // notifications off forgot this device's picture rule (PushBridge unsubscribe): a new subscription carries it again
      return subOf(j)
    },
    permissionState: async () => (perm() === 'default' ? 'prompt' : perm()),
  })
  // ALWAYS replaced inside the app: a WebView may expose its own Notification / PushManager that can never be granted or
  // subscribe (APK 29: the vault saw "denied" and never subscribed — the shim had kept the WebView's)
  const def = (name, value) => { try { Object.defineProperty(w, name, { configurable: true, writable: true, value }) } catch { w[name] = value } }
  def('PushManager', function PushManager () {})
  {
    def('Notification', class Notification {
      static get permission () { return perm() }
      static async requestPermission () { try { const p = String(await nativeCall(B, 'requestPermission', await key())); return p === 'granted' || p === 'denied' ? p : 'default' } catch { return 'default' } }
    })
  }
  if (w.ServiceWorkerRegistration && w.ServiceWorkerRegistration.prototype) {
    const proto = w.ServiceWorkerRegistration.prototype
    Object.defineProperty(proto, 'pushManager', { configurable: true, get () { return pushManager } })
    // ── THE APP'S NOTIFICATIONS IN THE TRAY (docs/state-machines.md C#17 b): the app shows them itself (nm.notify), so every page
    //    path that reads reg.getNotifications() — the vault's trayQuery / trayClose, the close when a Space is opened — never saw
    //    them. They are merged in here, shaped like the worker's ({ tag, data: { room }, close() }), so those paths run unchanged.
    const orig = typeof proto.getNotifications === 'function' ? proto.getNotifications : null
    Object.defineProperty(proto, 'getNotifications', { configurable: true, writable: true, value: async function (opts) {
      let web = []
      try { web = orig ? (await orig.call(this, opts)) || [] : [] } catch { web = [] }
      let mine = []
      try { const k = await key(); const a = parse(await B.shown(k)); mine = Array.isArray(a) ? a.filter((x) => x && typeof x.room === 'string' && x.room) : [] } catch { mine = [] }
      const tagOf = (room) => 'native-' + room
      const want = opts && typeof opts.tag === 'string' ? opts.tag : null
      return [...web, ...mine.filter((x) => !want || want === tagOf(x.room)).map((x) => ({
        tag: tagOf(x.room), data: { room: x.room, native: true },
        close: () => { key().then((k) => B.close(k, x.room)).catch(() => {}) },
      }))]
    } })
  }
  // ── A TOKEN FCM REPLACED (S#16): its endpoint stays in every Space's subscriber list until FCM calls it dead — two notifications,
  //    the author's own phone tickled. Each look at the subscription raises the replaced endpoints (once while their drop runs);
  //    the vault files op pushdrop for them (dropRotatedEndpoints) and only then are they forgotten here.
  const raiseRotated = async (k) => {
    try {
      if (typeof B.rotated !== 'function' || typeof w.dispatchEvent !== 'function') return
      const a = parse(await B.rotated(k)); const fresh = Array.isArray(a) ? a.filter((e) => typeof e === 'string' && e && !_rotBusy.has(e)) : []
      if (!fresh.length) return
      for (const e of fresh) _rotBusy.add(e)
      const Ev = w.CustomEvent || (typeof CustomEvent !== 'undefined' ? CustomEvent : null)
      if (Ev) w.dispatchEvent(new Ev('wb-native-push-rotated', { detail: { endpoints: fresh } }))
    } catch { /* the next look raises them again */ }
  }
  // ── A REGISTRATION WITHOUT A SERVICE WORKER (the Windows app refuses them — windows/attested-client/bridge.go): the page's push
  //    paths ask for a registration first (pushCore.js swRegBounded) and only then for its pushManager. Inside an app this one
  //    answers: the bridge's pushManager and getNotifications, active from the start, nothing to update or show.
  const getN = w.ServiceWorkerRegistration && w.ServiceWorkerRegistration.prototype && w.ServiceWorkerRegistration.prototype.getNotifications
  const reg = Object.freeze({
    active: Object.freeze({ state: 'activated', postMessage () {} }), installing: null, waiting: null,
    scope: (w.location && w.location.origin ? w.location.origin : '') + '/', pushManager,
    getNotifications: async (opts) => { try { return getN ? await getN.call(reg, opts) : [] } catch { return [] } },
    showNotification: async () => {}, update: async () => {}, unregister: async () => false,
  })
  _native = { B, key, sent: new Map(), reg }
  return true
}

/** Inside the Android or Windows app: a registration for the push paths when no service worker is registered; null elsewhere. */
export function nativeRegistration () { return _native ? _native.reg : null }

// ── PREVIEWS (phase 3): the vault hands the app each Space's notification key (NK — opens a preview and nothing else) exactly
//    when it keeps that key in the clear itself, and the "Show message preview" switch. Write-only bridge calls; no-ops
//    outside the app. Repeats of the same key are not sent again.
let _native = null
const _rotBusy = new Set() // replaced endpoints whose drop is under way (raiseRotated)
export function nativeNotifKey (room, nk) {
  const n = _native; if (!n || !room || !nk || n.sent.get(room) === nk) return
  n.sent.set(room, nk)
  n.key().then(async (k) => { if (String(await n.B.setNotifKey(k, String(room), String(nk))) !== 'ok') n.sent.delete(room) }).catch(() => n.sent.delete(room))
}
/** room null = every Space's key. */
export function nativeForgetNotifKey (room = null) {
  const n = _native; if (!n) return
  if (room) n.sent.delete(room); else n.sent.clear()
  n.key().then((k) => n.B.forgetNotifKey(k, room ? String(room) : '')).catch(() => {})
}
export function nativePreviews (on) {
  const n = _native; if (!n) return
  n.key().then((k) => n.B.setPreviews(k, !!on)).catch(() => {})
}
/** A person's picture, sharp, for their notifications on the iPhone (ios FaceStore): the sender's key ("x.y") and the JPEG data URL the page
 *  verified; '' = they removed it (the app forgets its copy). Repeats are not sent again — until notifications go off, which empties the
 *  app's store (forgotAll); an older shell has no `setFace` and nothing happens. */
const _faceSent = new Map()
export function nativeFace (id, dataUrl) {
  const n = _native; if (!n || typeof n.B.setFace !== 'function') return
  if (!/^[A-Za-z0-9_-]{20,100}\.[A-Za-z0-9_-]{20,100}$/.test(String(id || ''))) return
  if (!dataUrl) { _faceSent.delete(id); n.key().then((k) => n.B.setFace(k, String(id), '')).catch(() => {}); return } // a removal: always told
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''))
  if (!m || m[1].length > 30000 || _faceSent.get(id) === m[1].length + m[1].slice(-24)) return
  const mark = m[1].length + m[1].slice(-24)
  _faceSent.set(id, mark)
  if (_faceSent.size > 200) _faceSent.delete(_faceSent.keys().next().value)
  n.key().then(async (k) => { if (String(await n.B.setFace(k, String(id), m[1])) !== 'ok') _faceSent.delete(id) }).catch(() => _faceSent.delete(id))
}
/** The Spaces whose notifications draw no sender picture on this device (profilePhoto.js facelessRooms: '*' = Strict file viewing, else
 *  the Safe media Spaces) — the iPhone app keeps it (PushBridge setFaceless) and its extension applies it. Kept here too, to be sent
 *  again after notifications come back on. An older shell has no `setFaceless`: nothing happens. */
let _facelessWant = null, _facelessSent = null
export function nativeFaceless (rooms) {
  const list = (Array.isArray(rooms) ? rooms : []).filter((r) => r === '*' || (typeof r === 'string' && /^[A-Za-z0-9_-]{4,64}$/.test(r))).slice(0, 500)
  _facelessWant = JSON.stringify([...new Set(list)])
  sendFaceless()
}
function sendFaceless () {
  const n = _native, want = _facelessWant
  if (!n || typeof n.B.setFaceless !== 'function' || want == null || _facelessSent === want) return
  _facelessSent = want
  n.key().then(async (k) => { if (String(await n.B.setFaceless(k, want)) !== 'ok' && _facelessSent === want) _facelessSent = null }).catch(() => { if (_facelessSent === want) _facelessSent = null })
}
// notifications off (or a sign-out): the app forgot every Space key, every picture and the picture rule — each is sent again when it next comes
function forgotAll () { if (_native) _native.sent.clear(); _faceSent.clear(); _facelessSent = null }
/** SIGN-OUT (vault-loader.js endNativePush): the app forgets its push keys, its Spaces' carried entries and its pictures even when it has no
 *  subscription now — they were kept from an earlier one, or handed while notifications were off (sync sweep 2026-12-19). → whether it did. */
export async function nativeEndPush () {
  const n = _native; if (!n || typeof n.B.unsubscribe !== 'function') return false
  try { const ok = String(await n.B.unsubscribe(await n.key())) === 'ok'; if (ok) forgotAll(); return ok } catch { return false }
}
/** Sender-proof hashes only, shared with the web notification worker. Older shells safely ignore this. */
export function nativeBlockTokens (tokens) {
  const n = _native; if (!n || typeof n.B.setBlocks !== 'function') return
  const list = Array.isArray(tokens) ? tokens.filter((x) => typeof x === 'string' && /^[0-9a-f]{32}$/.test(x)).slice(0, 5000) : []
  n.key().then((k) => n.B.setBlocks(k, JSON.stringify(list))).catch(() => { /* next sync retries */ })
}

// ── A TAPPED NOTIFICATION'S NEWEST ENTRY (2026-12-05, the owner: in the iPhone app a tapped message appeared ~3 s after the room
//    opened — the web's worker files the push's carried entry for the tap, the apps' notifications never did). The app keeps the
//    push's `tail` ({ count, box }: the newest entry, sealed under the Space's key — content-blind) with the notification and hands it
//    over ONCE, for the Space the tap opened. Filed exactly as the service worker files it (wbxStoreCarriedTail): the app's tapped open
//    draws them before any read (space.js startTapPrefetch); several notifications fill a gap together (carriedTailRecord). An older app has no tapTail: nothing changes.
/** → [{ count, box }] (empty when the app keeps none). An app that keeps several gives a list; an older one a single entry. */
export async function nativeTapTail (room) {
  const n = _native
  if (!n || typeof n.B.tapTail !== 'function' || !room) return []
  try {
    const t = parse(await n.B.tapTail(await n.key(), String(room)))
    const list = Array.isArray(t) ? t : (t && Array.isArray(t.entries) ? t.entries : (t ? [t] : []))
    return list.filter((e) => e && Number.isInteger(e.count) && e.count >= 1 && typeof e.box === 'string' && e.box && e.box.length <= 4000)
      .slice(-60).map((e) => ({ count: e.count, box: e.box }))
  } catch { return [] }
}
const idbPutRaw = (key, value) => new Promise((resolve) => {
  const t = setTimeout(() => resolve(false), 3000)
  try {
    const r = indexedDB.open('spaces', 1)
    r.onupgradeneeded = () => { try { r.result.createObjectStore('kv') } catch { /* already there */ } }
    r.onsuccess = () => { const db = r.result; db.onversionchange = () => db.close(); try { const tx = db.transaction('kv', 'readwrite'); tx.objectStore('kv').put(value, key); tx.oncomplete = () => { clearTimeout(t); resolve(true) }; tx.onerror = () => { clearTimeout(t); resolve(false) } } catch { clearTimeout(t); resolve(false) } }
    r.onerror = () => { clearTimeout(t); resolve(false) }
  } catch { clearTimeout(t); resolve(false) }
})
/** File the tapped Space's carried entry for its first poll. → a line for the tap trail, or '' when the app handed none. */
export async function fileNativeTapTail (room, { take = nativeTapTail, put = idbPutRaw, hand = null } = {}) {
  const rec = carriedTailRecord(await take(room))
  if (!rec) return ''
  if (typeof hand === 'function') { try { hand(room, rec) } catch { /* the stored copy below still serves a read */ } } // to the key worker's memory, for the tapped room's ask alone
  const ok = await put(await prefetchHashKey(room), rec)
  try { new BroadcastChannel('wb-prefetch').postMessage({ room }) } catch { /* the key worker looks on the room's first poll anyway */ }
  const n = JSON.parse(rec.r.sealed).boxes.length
  return ok ? 'the app handed ' + (n === 1 ? 'the carried entry (' + rec.r.count + ')' : n + ' carried entries (' + (rec.r.count - n + 1) + '–' + rec.r.count + ')') + ' — filed for the first read' : 'the app handed carried entries, and they COULD NOT be kept'
}

if (typeof window !== 'undefined') installNativePush(window)

/** The page's viewing record { room, at } (viewingBeacon.js): the app shows nothing for the Space on screen (C#17 b). */
export function nativeViewing (room, at) {
  const n = _native; if (!n || typeof n.B.setViewing !== 'function') return
  n.key().then((k) => n.B.setViewing(k, String(room || ''), Number(at) || Date.now())).catch(() => {})
}
/** The iPhone app shares the drawer's unread rooms with its notification extension. An empty list clears the icon. */
export async function nativeBadgeRooms (rooms) {
  const n = _native
  if (!n || typeof n.B.setBadgeRooms !== 'function') return false
  try { return (await n.B.setBadgeRooms(await n.key(), JSON.stringify(rooms))) === 'ok' } catch { return false }
}
/** Take a replaced token's endpoints off every Space this account holds (op pushdrop — keyless; the room's next turn removes a
 *  subscription whose address hashes the same, agent/pushDrop.mjs). `post(body)` → { status }. The app forgets an endpoint only when
 *  every drop for it was filed; else the next look raises it again. → how many drops were filed. */
export async function dropRotatedEndpoints (endpoints, rooms, post) {
  const n = _native
  const eps = (Array.isArray(endpoints) ? endpoints : []).filter((e) => typeof e === 'string' && e)
  const rs = [...new Set((Array.isArray(rooms) ? rooms : []).filter((r) => typeof r === 'string' && r))]
  let filed = 0; const done = []
  for (const e of eps) {
    let all = true
    for (const room of rs) {
      let r = null; try { r = await post({ op: 'pushdrop', room, subscription: { endpoint: e } }) } catch { r = null }
      if (r && r.status === 200) filed++; else all = false
    }
    if (all) done.push(e)
    _rotBusy.delete(e)
  }
  if (n && done.length && typeof n.B.rotatedDone === 'function') { try { const k = await n.key(); await n.B.rotatedDone(k, JSON.stringify(done)) } catch { /* */ } }
  return filed
}
