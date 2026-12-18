// offlineRestore.js — READ AN OFFLINE COPY BACK, AND COPY THE CHATS YOU CHOOSE INTO NEW SPACES (the owner, 2026-12-14: "Make an option
// to be able to restore only specific chats"; narrowed 2026-12-15 to a copy of chats, not a restore of the account; the offline-copy
// review of 2026-12-15 — docs/offline-copy-review.md — fixed throughout, its finding ids in the comments).
// An offline copy ("Back up & recovery" → "Download an offline copy", offlineBundle.js) is two files kept apart: the SEALED conversations
// (witbitz-spaces.json — each Space's ledger, sealed as the Space stores it, and its name card sealed under its own key) and the KEYS
// (witbitz-room-keys.txt, title<TAB>room<TAB>key).
//
// `readOfflineCopy(file, keysText)` opens every conversation the keys open — the decryptor's rules (a v3 ledger's boxes are bound to their
// Space and position; a key history sealed in the copy opens messages written under an earlier key; the stored photos and documents
// carried in the copy are opened, checked against their references and put back INLINE). `copyChatsCore` makes a NEW Space for each
// conversation chosen and writes its history into it (op mirror, in batches, each batch's answer counted): the copy's old room ids and
// keys are never reused — what was deleted stays deleted. Into the account you are in: its Spaces stay as they are, a chat whose Space is
// still in it is skipped (markInAccount). NOT a restore of the account: no members, settings, private-lane links or account rooms.
// Pure but for WebCrypto: the SDK (sdkExports.js), the app (offlineRestoreUi.js) and the hosted app's vault (vaultOfflineCopy.js) share it.
import { open, ledgerAad } from './e2ee.js'
import { readSpaceMeta, BUNDLE_KIND } from './offlineBundle.js'
// spaceExport.js's EXPORT_KIND, written here so the vault (which reads copies) does not load the app's export module — spaceExport.js
// holds the same value (offlineRestore.test: equal)
export const EXPORT_KIND = 'witbitz-space-export'

const KEY_RE = /[A-Za-z0-9_-]{40,64}/g
const isKey = (k) => typeof k === 'string' && /^[A-Za-z0-9_-]{40,64}$/.test(k)
/** Every candidate key in a pasted text or a keys file — a room key is 32 bytes, 43 base64url characters (as the decryptor reads them). */
export const keysFrom = (txt) => [...new Set(String(txt || '').match(KEY_RE) || [])]
/** The keys file's rows (title<TAB>room<TAB>key) → [{ title, room, key }]; any other text gives none. */
export function keyRowsFrom (txt) {
  const out = []
  for (const line of String(txt || '').split(/\r?\n/)) {
    const c = line.split('\t'); if (c.length < 3) continue
    const room = c[1].trim(), key = c[2].trim()
    if (room && isKey(key)) out.push({ title: c[0].trim(), room, key })
  }
  return out
}

/** The sealed file, as text or already parsed → the bundle, or throws `not_an_offline_copy`. */
export function parseOfflineCopy (file) {
  let b = file
  if (typeof b === 'string') { try { b = JSON.parse(b) } catch { b = null } }
  if (!b || typeof b !== 'object' || b.kind !== BUNDLE_KIND || !Array.isArray(b.spaces)) throw Object.assign(new Error('That file is not an offline copy of your Spaces (witbitz-spaces.json).'), { code: 'not_an_offline_copy' })
  return b
}

const parseBox = (x) => { if (typeof x !== 'string') return x; try { return JSON.parse(x) } catch { return null } }
const str = (x, max) => (typeof x === 'string' ? x.slice(0, max) : '')
const nat = (x) => (Number.isSafeInteger(x) && x >= 0 ? x : 0)

// AN ENTRY IS A MESSAGE RECORD, NEVER A KEY (B2): a box that opens to anything but a plain object, or to one with a key field (a key history
// put where a message belongs), is not an entry. Whether any VALUE in it is a key is checked once every key of the copy is known
// (`withoutKeys`, the second pass of readOfflineCopy — a key history read later in the file names keys an earlier chat may carry).
// An id that is not a short text or a finite number gets the entry's place (`copy:<n>`), so the server keeps it and it is counted (it was
// dropped before, unseen — round-2 review).
const KEYISH_FIELDS = new Set(['keys', 'mk', 'key', 'us', 'userShare', 'appShare'])
const okId = (id) => (typeof id === 'string' && id.length > 0 && id.length <= 200) || (typeof id === 'number' && Number.isFinite(id))
function entryOf (raw, place) {
  let e; try { e = typeof raw === 'string' ? JSON.parse(raw) : raw } catch { return null }
  if (!e || typeof e !== 'object' || Array.isArray(e)) return null
  if (Object.keys(e).some((k) => KEYISH_FIELDS.has(k))) return null
  return okId(e.id) ? e : { ...e, id: 'copy:' + place }
}
// THE SECOND PASS: no known key anywhere in an entry's values or in a conversation's name and room (B2, round 2). Attachment bytes
// (`b64` fields, checked to be standard base64 — a room key is base64url) are the person's stored files, not scanned.
const B64_RE = /^[A-Za-z0-9+/]*={0,2}$/
const textOf = (e) => JSON.stringify(e, (k, v) => (k === 'b64' && typeof v === 'string' && B64_RE.test(v) ? undefined : v))
const holdsKey = (text, keys) => { for (const k of keys) if (text.includes(k)) return true; return false }
const ROOM_RE = /^(sp|tmp)-[A-Za-z0-9_-]{1,160}$/

// One Space's ledger with one key → { entries, opened, total, base, room, keys } | null (this key opens nothing of it). The decryptor's
// rules (decrypt.html decryptLedger): v3 boxes bound to {room, index}; a sealed key history adds the keys of earlier versions (into
// `known`). `rooms`: the room ids the boxes may be bound to (the name card's, the keys file's row for this key — a real export's ledger
// does not name its room — and the ledger's own). Counts only boxes that open to an entry (M5).
// `others`: the keys the keys file names for the SAME room (an earlier version of it — sync sweep 2026-12-15 #23: the decryptor combines
// them, a copy kept only the best single key and lost the messages written under the other); a box opens only with its own key and room,
// so another room's key can add nothing.
async function openLedger (ledger, mk, rooms, known, others = []) {
  if (ledger && typeof ledger === 'object' && Array.isArray(ledger.boxes)) {
    const base = nat(ledger.from)
    const cands = [...new Set([typeof ledger.room === 'string' ? ledger.room : '', ...(rooms || [])].filter(Boolean))]
    const keys = [mk, ...others.filter((k) => k !== mk)]
    if (ledger.keyHistory) {
      const raw = await open(parseBox(ledger.keyHistory), { mk }).catch(() => null)
      if (raw) {
        try {
          const h = JSON.parse(raw)
          if (h && typeof h.room === 'string' && Array.isArray(h.keys)) {
            if (!cands.includes(h.room)) cands.push(h.room)
            for (const k of h.keys) if (isKey(k) && !keys.includes(k)) { keys.push(k); known.add(k) }
          }
        } catch { /* no history: this key's own messages */ }
      }
    }
    const entries = []; let opened = 0, room = null
    for (let j = 0; j < ledger.boxes.length; j++) {
      const env = parseBox(ledger.boxes[j]); if (!env || typeof env !== 'object') continue
      let s = null
      if (env.aad) {
        for (const r of (room ? [room] : cands)) {
          for (const k of keys) { s = await open(env, { mk: k, aad: ledgerAad(r, base + j) }).catch(() => null); if (s != null) break }
          if (s != null) { room = r; break }
        }
      } else for (const k of keys) { s = await open(env, { mk: k }).catch(() => null); if (s != null) break }
      if (s == null) continue
      const e = entryOf(s, base + j); if (!e) continue
      opened++; entries.push(e)
    }
    return opened ? { entries, opened, total: ledger.boxes.length, base, room, keys } : null
  }
  const s = await open(parseBox(ledger), { mk }).catch(() => null) // v1 / v2: the whole ledger sealed at once
  if (s == null) return null
  let p; try { p = JSON.parse(s) } catch { return null }
  const list = Array.isArray(p) ? p : (p && Array.isArray(p.entries) ? p.entries : null)
  if (!list) return null
  const entries = []; for (let j = 0; j < list.length; j++) { const e = entryOf(list[j], j); if (e) entries.push(e) }
  return entries.length ? { entries, opened: entries.length, total: list.length, base: 0, room: null, keys: [mk] } : null
}

// A key worth trying on a ledger: it opens the key history, or one of the first boxes (H3 — a wrong key is not tried on every message).
async function opensAny (ledger, mk, rooms) { // rooms: as openLedger's
  if (!ledger || typeof ledger !== 'object' || !Array.isArray(ledger.boxes)) return true // v1/v2: one open decides it anyway
  if (ledger.keyHistory && await open(parseBox(ledger.keyHistory), { mk }).catch(() => null) != null) return true
  const base = nat(ledger.from), cands = [...new Set([typeof ledger.room === 'string' ? ledger.room : '', ...(rooms || [])].filter(Boolean))]
  for (let j = 0; j < Math.min(3, ledger.boxes.length); j++) {
    const env = parseBox(ledger.boxes[j]); if (!env || typeof env !== 'object') continue
    if (env.aad) { for (const r of cands) if (await open(env, { mk, aad: ledgerAad(r, base + j) }).catch(() => null) != null) return true }
    else if (await open(env, { mk }).catch(() => null) != null) return true
  }
  return false
}

// THE STORED ATTACHMENTS (`blobs` = { ref: sealed }), opened and put back INLINE — a new Space has none of the old room's stored files.
// Each part is CHECKED against its reference (M6): a ref is HMAC(HKDF(room key, 'blobref'), sha256(bytes)) (agent/imageBlob.mjs blobRef),
// so bytes filed under another ref are not taken. One that is missing or does not match is taken off its message (the message stays) and
// counted.
const te = new TextEncoder()
const fromB64 = (b64) => { const bin = atob(b64); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u }
const toB64u = (u8) => { let s = ''; for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') }
export async function blobRefOf (mk, bytes) {
  const subtle = globalThis.crypto.subtle
  const ikm = await subtle.importKey('raw', te.encode(String(mk)), 'HKDF', false, ['deriveKey'])
  const key = await subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: te.encode('blobref') }, ikm, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const digest = new Uint8Array(await subtle.digest('SHA-256', bytes))
  return 'i_' + toB64u(new Uint8Array(await subtle.sign('HMAC', key, digest))).slice(0, 32)
}
const storedRefs = (a) => (a && !(typeof a.b64 === 'string' && a.b64)) ? (Array.isArray(a.parts) && a.parts.length ? a.parts : (typeof a.ref === 'string' && a.ref ? [a.ref] : [])) : []
async function inlineAttachments (entries, blobs, keys) {
  const have = blobs && typeof blobs === 'object' && !Array.isArray(blobs) ? blobs : {}
  const cache = new Map()
  const openBlob = async (ref) => {
    if (cache.has(ref)) return cache.get(ref)
    const env = Object.prototype.hasOwnProperty.call(have, ref) ? parseBox(have[ref]) : null
    let out = null
    if (env && typeof env === 'object') {
      for (const k of keys) {
        const s = await open(env, { mk: k }).catch(() => null); if (s == null) continue
        let o; try { o = JSON.parse(s) } catch { continue }
        if (!o || typeof o.b64 !== 'string' || !o.b64 || o.b64.length % 4 || !B64_RE.test(o.b64)) continue
        let bytes; try { bytes = fromB64(o.b64) } catch { continue }
        let match = false
        for (const kk of keys) { if (await blobRefOf(kk, bytes) === ref) { match = true; break } }
        if (match) { out = { b64: o.b64, mime: typeof o.mime === 'string' ? o.mime.slice(0, 120) : '' }; break }
      }
    }
    cache.set(ref, out); return out
  }
  let missing = 0
  const out = []
  for (const e of entries) {
    const next = { ...e }
    for (const kind of ['images', 'files']) {
      if (!Array.isArray(e[kind])) continue
      const list = []
      for (const a of e[kind]) {
        if (!a || typeof a !== 'object') continue
        const refs = storedRefs(a)
        if (!refs.length) { list.push(a); continue } // inline already, or nothing stored
        const parts = []
        for (const r of refs) { const o = typeof r === 'string' ? await openBlob(r) : null; if (!o) { parts.length = 0; break } parts.push(o) }
        if (!parts.length) { missing++; continue }
        const { ref: _r, parts: _p, ...rest } = a
        list.push({ ...rest, b64: parts.map((p) => p.b64).join(''), mime: (typeof a.mime === 'string' && a.mime) || parts[0].mime || 'application/octet-stream' })
      }
      if (list.length) next[kind] = list; else delete next[kind]
    }
    out.push(next)
  }
  return { entries: out, missing }
}

const isMessage = (e) => !!e && typeof e === 'object' && !e.sys && e.kind !== 'fork' && e.kind !== 'data' && e.kind !== 'title' && (typeof e.text === 'string' && e.text.trim() !== '' || (Array.isArray(e.images) && e.images.length) || (Array.isArray(e.files) && e.files.length))

// ONE conversation of the copy → a conversation (keys not yet checked — readOfflineCopy's second pass), or null (no key given opens it).
// Never throws (M5): a damaged record is null.
async function readConversation (s, i, keys, rows, known) {
  // the name card: the keys that open it are this conversation's (H3/H4 — tried first, and only they, when any opens it)
  const metaEnv = parseBox(s.meta)
  const metaHits = []
  if (metaEnv && typeof metaEnv === 'object') for (const k of keys) { const m = await readSpaceMeta(metaEnv, k); if (m) metaHits.push({ k, m }) }
  // A v1 copy wrote the room, name and count IN THE CLEAR beside the ledger (offlineBundle.js) — read them (M2)
  const legacy = !metaHits.length && (typeof s.room === 'string' || typeof s.title === 'string') ? { room: str(s.room, 120), title: str(s.title, 200), count: nat(s.count) } : null
  let meta = metaHits.length ? metaHits[0].m : legacy
  let cands
  if (metaHits.length) cands = metaHits.map((h) => h.k)
  else {
    const byRoom = legacy && legacy.room ? rows.filter((r) => r.room === legacy.room).map((r) => r.key) : []
    cands = [...byRoom, ...keys.filter((k) => !byRoom.includes(k))]
  }
  const ledger = parseBox(s.ledger)
  // the rooms a key's boxes may be bound to: the name card's, and the keys file's row for THAT key (a damaged name card: the row still
  // names the room the boxes are bound to — round 2)
  const roomsFor = (k) => [...new Set([meta && typeof meta.room === 'string' ? meta.room : '', ...rows.filter((r) => r.key === k).map((r) => r.room)].filter((r) => ROOM_RE.test(r)))]
  // the other keys the keys file names for one of those rooms (#23 — rows only: a bare pasted key is a candidate of its own, never tried on
  // every message of every Space — H3)
  const sameRoomKeys = (k) => { const rs = roomsFor(k); return [...new Set(rows.filter((r) => r.key !== k && rs.includes(r.room)).map((r) => r.key))] }
  // THE MOST COMPLETE OPENING (H4): every candidate key is tried (one that opens nothing on its first boxes is skipped — H3) and the
  // fullest result kept; a complete one ends the search
  let best = null, bestKey = null
  for (const k of cands) {
    if (!metaHits.length && !(await opensAny(ledger, k, roomsFor(k)))) continue
    const l = await openLedger(ledger, k, roomsFor(k), known, sameRoomKeys(k))
    if (l && (!best || l.opened > best.opened)) { best = l; bestKey = k }
    if (best && best.opened === best.total) break
  }
  if (!best) return null
  if (!meta || (!meta.room && !meta.title)) { const row = rows.find((r) => r.key === bestKey); meta = { room: (row && row.room) || best.room || '', title: (row && row.title) || '', count: 0 } }
  const { entries, missing } = await inlineAttachments(best.entries, ledger && ledger.blobs, best.keys)
  const room = str(meta.room, 120) || best.room || ''
  const row = rows.find((r) => r.room === room)
  const count = nat(meta.count)
  return {
    id: i, room, title: str(meta.title, 200) || (row && row.title.slice(0, 200)) || '',
    entries, attachmentsMissing: missing,
    // partial: boxes that did not open to an entry; a ledger that starts partway (`from` > 0 — its beginning is not in the copy); one
    // shorter than its sealed count (a truncated copy — M5)
    partial: best.opened < best.total || best.base > 0 || (count > 0 && count > best.base + best.total),
  }
}

/**
 * Open an offline copy with its keys.
 * → { exportedAt, conversations: [{ id, room, title, messages, entries, attachmentsMissing, partial }], unreadable }
 *   `id` is the conversation's place in the file (stable for `only`); `room` the Space it was (an id, never used again);
 *   `unreadable` = how many conversations no key given opens, or that are damaged. Nothing is sent anywhere.
 */
export async function readOfflineCopy (file, keysText) {
  const b = parseOfflineCopy(file)
  const rows = keyRowsFrom(keysText)
  const keys = [...new Set([...rows.map((r) => r.key), ...keysFrom(keysText)])]
  const known = new Set(keys) // + every key a key history names, wherever in the file it is read
  const read = []; let unreadable = 0
  for (let i = 0; i < b.spaces.length; i++) {
    const s = b.spaces[i]
    let c = null
    try { c = s && typeof s === 'object' ? await readConversation(s, i, keys, rows, known) : null } catch { c = null }
    if (c) read.push(c); else unreadable++
  }
  // THE SECOND PASS, with EVERY key of the copy known (B2, round 2): an entry whose values hold a key is left out (its chat is then
  // partial); a name or a room that holds one, or a room that is not a room id, is emptied. Nothing that leaves this function holds a key.
  const conversations = read.map((c) => {
    const entries = c.entries.filter((e) => !holdsKey(textOf(e), known))
    const title = holdsKey(c.title, known) ? '' : c.title
    const room = ROOM_RE.test(c.room) && !holdsKey(c.room, known) ? c.room : ''
    return { ...c, title, room, entries, messages: entries.filter(isMessage).length, partial: c.partial || entries.length < c.entries.length }
  })
  return { exportedAt: str(b.exportedAt, 40), conversations, unreadable }
}

/** A read conversation as a Space export (spaceExport.js), the shape a recreate takes: its messages, its name — no settings. */
export function conversationAsExport (c) {
  return { v: 1, kind: EXPORT_KIND, title: c.title || '', entries: (c.entries || []).filter((e) => e && typeof e === 'object' && e.kind !== 'fork'), config: {} }
}

/** Which of `conversations` `only` names — ids (whole numbers) or the rooms they were (strings); every one when `only` is undefined.
 *  Anything else is refused before any write (M1). */
export function chosen (conversations, only) {
  if (only === undefined) return conversations
  const bad = () => Object.assign(new Error('only: a list of conversation ids (whole numbers) or the rooms they were (text)'), { code: 'invalid_argument' })
  if (!Array.isArray(only) || only.length > 10000) throw bad()
  const ids = new Set(), rooms = new Set()
  for (const x of only) {
    if (typeof x === 'number' && Number.isSafeInteger(x) && x >= 0) ids.add(x)
    else if (typeof x === 'string' && x && x.length <= 160) rooms.add(x)
    else throw bad()
  }
  return conversations.filter((c) => ids.has(c.id) || (c.room && rooms.has(c.room)))
}

/**
 * CHATS ALREADY IN THE ACCOUNT ARE NOT COPIED AGAIN. A chat whose Space is still in the account's list is marked
 * (`inAccount: { room, why: 'same' }`) and skipped; the account's Spaces are never touched. Nothing else is guessed (a Space copied from
 * this chat before is a Space of its own). `rooms`: the account's Spaces, [{ room }]. → the conversations, each with `inAccount` set or null.
 */
export function markInAccount (conversations, { rooms = [] } = {}) {
  const have = new Set((Array.isArray(rooms) ? rooms : []).map((r) => r && r.room).filter((r) => typeof r === 'string' && r))
  return (conversations || []).map((c) => ({ ...c, inAccount: c.room && have.has(c.room) ? { room: c.room, why: 'same' } : null }))
}

/** What a conversation writes into its new Space — what the server's write keeps (agent/spaceService.mjs sanitizeMirrorEntry), so the
 *  count is the copy's real size: no "room moved" notice, no old room's NAME record (the new Space is named by its own rename), no system
 *  line, no removed mail's place, no deleted message's place, no tool-call record, no mail rows (one person's, never carried); data rows
 *  ride as data (`carry: 'fork'`). And the copy carries CONTENT ONLY (round 2): the fields the server reads as a lane's sync commands
 *  (an edit or removal of a source message, a restore, a zero-retention mark) or as proofs earned in the old room are taken off. */
const MAIL = new Set(['mail', 'mailfile'])
const CONTROL_FIELDS = ['sourceDeleted', 'sourceEdit', 'sourceRemoved', 'restoreSource', 'zdrOnly', 'sourceRoom', 'source', 'carriedBy', 'verified', 'spk', 'admin', 'owner', 'fr', 'frRoom', 'fpend', 'deleted', 'carry']
export function entriesToWrite (c) {
  return (c.entries || [])
    .filter((e) => e && typeof e === 'object' && okId(e.id) && !['fork', 'title', 'purged', 'mcp', 'deleted'].includes(e.kind) && !e.mcp && e.sys !== true)
    .map((e) => { const x = { ...e }; for (const f of CONTROL_FIELDS) delete x[f]; return x })
    .map((e) => (e.kind === 'data' && Array.isArray(e.ops) ? { ...e, carry: 'fork', ops: e.ops.filter((o) => !(o && MAIL.has(o.collection))) } : e))
    .filter((e) => !(e.kind === 'data' && Array.isArray(e.ops) && !e.ops.length))
}
/** How many of them the server keeps: once per id. */
export const keptCount = (list) => new Set(list.map((e) => String(e.id))).size
export const COPY_BATCH = 25

// A CHAT THAT DID NOT FINISH CONTINUES ONLY IN THE SPACE THIS COPY MADE FOR IT (round 2, blocker): a continuation is an object this module
// issued (a WeakSet brand — a caller cannot name a room), bound to its chat (the copy's room, place, and its entries' ids) and the tier it
// was made at. No key in it: the next write uses the one the device's key store holds for that Space.
const issued = new WeakSet()
const chatPrint = (c, list) => [c.room, c.id, list.length, list.length ? String(list[0].id) : '', list.length ? String(list[list.length - 1].id) : ''].join('|')
function continuation (c, list, tier, room, done, present, dropped, lost) {
  const x = Object.freeze({ print: chatPrint(c, list), tier, room, done, present: new Set(present), dropped, lost }) // lost: the batch whose answer never came (it may have landed)
  issued.add(x); return x
}

/**
 * COPY THE CHOSEN CONVERSATIONS, EACH INTO A NEW SPACE.
 *   create(conversation) → { room, mk? }      make the Space (the app's or the SDK's own creation path); an error may carry `.room`
 *                                              (a Space that was made, but not kept)
 *   mirror(room, mk, entries) → { status, added? }   write one batch (op mirror); `mk` null after a continuation — the key store's
 *   name(room, title) → warning text | nothing   name the Space (after its history is written)
 *   current() → false when the account changed: the copy STOPS there (H1) — checked before each create, write and name
 *   tier: what the Spaces are made as (a continuation made at another tier is refused, `tier_changed`)
 *   continued: Map conversation id → a continuation THIS module returned (`continuations`) — anything else is ignored
 *   onProgress({ chat, of, title, written, entries }) — before each chat and after each batch (M9)
 * → { restored: [{ id, from, title, room, carried, total, titleWarning? }], skipped: [{ id, from, title, room, why }],
 *     failed: [{ id, from, title, error, room? }], continuations: Map id → continuation, stopped?: 'account_changed' }
 *   carried = the messages the new Space holds of `total` (counted by id from the server's answers: a batch sent again after a lost
 *   answer is not counted twice, and what the server would not keep is counted out).
 */
export async function copyChatsCore (conversations, { only, create, mirror, name, current = () => true, tier = 'standard', continued, onProgress } = {}) {
  if (typeof create !== 'function' || typeof mirror !== 'function') throw new Error('copyChatsCore needs create() and mirror()')
  const picked = chosen(conversations || [], only)
  const skipped = picked.filter((c) => c.inAccount).map((c) => ({ id: c.id, from: c.room, title: c.title, room: c.inAccount.room, why: c.inAccount.why }))
  const list = picked.filter((c) => !c.inAccount)
  const restored = [], failed = [], continuations = new Map()
  const tell = (x) => { try { if (onProgress) onProgress(x) } catch { /* */ } }
  const why = (e) => String((e && (e.code || e.message)) || e || 'failed').slice(0, 200)
  let stopped = null
  for (let n = 0; n < list.length; n++) {
    const c = list[n]
    if (!current()) { stopped = 'account_changed'; break }
    let room = null, mk = null, toWrite = [], done = 0, present = new Set(), dropped = 0, error = null, lost = null, prevLost = null
    try { // EVERYTHING about one chat inside its own boundary (round 2: a malformed entry stopped every chat after it)
      toWrite = entriesToWrite(c)
      const total = keptCount(toWrite), print = chatPrint(c, toWrite)
      const prev = continued && typeof continued.get === 'function' ? continued.get(c.id) : null
      if (prev && issued.has(prev) && prev.print === print) {
        if (prev.tier !== tier) { failed.push({ id: c.id, from: c.room, title: c.title, error: 'tier_changed', room: prev.room }); continuations.set(c.id, prev); continue }
        room = prev.room; done = Math.min(prev.done, toWrite.length); present = new Set(prev.present); dropped = prev.dropped; prevLost = prev.lost
      }
      tell({ chat: n, of: list.length, title: c.title, written: done, entries: toWrite.length })
      if (!current()) { stopped = 'account_changed'; break } // checked again right before anything is made
      if (!room) {
        let made
        try { made = await create(c) } catch (e) { failed.push({ id: c.id, from: c.room, title: c.title, error: why(e), ...(e && typeof e.room === 'string' ? { room: e.room } : {}) }); if (!current()) { stopped = 'account_changed'; break } continue }
        room = made && typeof made.room === 'string' && made.room ? made.room : null; mk = (made && made.mk) || null
        if (!room) { failed.push({ id: c.id, from: c.room, title: c.title, error: 'create_failed' }); continue }
      }
      const sent = new Set(prevLost === null || prevLost === undefined ? [] : [prevLost]) // a batch whose answer was lost may have landed: on its resend the server's "added" is not a drop
      for (let i = done; i < toWrite.length; i += COPY_BATCH) {
        if (!current()) { error = 'account_changed'; break }
        const slice = toWrite.slice(i, i + COPY_BATCH), ids = [...new Set(slice.map((e) => String(e.id)))]
        let r; try { r = await mirror(room, mk, slice) } catch (e) { error = why(e); lost = i; break }
        if (!r || r.status !== 200) { error = 'write_refused' + (r && r.status ? ':' + r.status : '') + (r && r.error ? ':' + String(r.error).slice(0, 60) : ''); break }
        const fresh = ids.filter((id) => !present.has(id))
        if (Number.isSafeInteger(r.added) && r.added >= 0 && !sent.has(i)) dropped += Math.max(0, fresh.length - r.added) // the server kept fewer: counted out
        for (const id of fresh) present.add(id)
        sent.add(i); done = i + slice.length
        tell({ chat: n, of: list.length, title: c.title, written: done, entries: toWrite.length })
      }
      if (error) {
        failed.push({ id: c.id, from: c.room, title: c.title, error, room })
        continuations.set(c.id, continuation(c, toWrite, tier, room, done, present, dropped, lost))
        if (error === 'account_changed') { stopped = 'account_changed'; break }
        continue
      }
      if (!current()) { failed.push({ id: c.id, from: c.room, title: c.title, error: 'account_changed', room }); stopped = 'account_changed'; break } // never named after the account changed
      let titleWarning
      if (name && c.title) { try { const w = await name(room, c.title); if (w) titleWarning = String(w).slice(0, 200) } catch (e) { titleWarning = 'The name could not be saved (' + why(e) + ').' } }
      // THE ACCOUNT IS PINNED THROUGH THE RESULT TOO (sync sweep 2026-12-15 #2): a sign-out or another account while the name was being
      // saved reported the chat copied into the account now signed in — it went into the one that left. Said as stopped, with its room.
      if (!current()) { failed.push({ id: c.id, from: c.room, title: c.title, error: 'account_changed', room }); stopped = 'account_changed'; break }
      restored.push({ id: c.id, from: c.room, title: c.title, room, carried: Math.max(0, present.size - dropped), total, ...(titleWarning ? { titleWarning } : {}) })
    } catch (e) {
      failed.push({ id: c.id, from: c.room, title: c.title, error: why(e), ...(room ? { room } : {}) })
      if (room) continuations.set(c.id, continuation(c, toWrite, tier, room, done, present, dropped, lost))
    }
  }
  return { restored, skipped, failed, continuations, ...(stopped ? { stopped } : {}) }
}
