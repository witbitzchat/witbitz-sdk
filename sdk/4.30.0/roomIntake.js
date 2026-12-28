// roomIntake.js — THE MESSAGE INTAKE, the account's side (docs/message-intake.md). Producers that do not hold the
// message room's key (the Sentinel's Siri and A2A doors, a cloud bot, a webhook's result) WRITE to it and never read it:
// each holds a drop address (a random token minted here) and the intake's PUBLIC key, seals a box and drops it
// (op 'intakedrop', keyless). A device of the account reads the waiting boxes, opens them with the intake's private key,
// and turns each into an ordinary room message (roomMail) — so handlers, claims, retries and purge are roomMail's.
//
// THE INTAKE KEY is generated once and kept IN the message room, as its state doc `intakekey` — only holders of the
// room's key read it (the account's devices; in the hosted app, through the vault's worker). Nothing new travels with the
// account: the message room's pointer already does. (The design first said "derived from the room key"; a key pair kept
// in the room gives the same property and needs no curve arithmetic in the page.)
//
// THE REGISTRY: the server keeps only token HASHES (op 'intakereg'); the labels, kinds and allowed targets live in the
// message room's state doc `intake`, which the server checks nothing against and devices check everything against.
//
// A BOX BECOMES A MESSAGE ONCE: its row id is `in.<hash 10>.<n>`; one atomic write puts the message AND a mark
// (collection `inmark`, same id), both ifVersion null — a second device gets 409, and the mark outlives the message
// (handled and deleted) until the box has left the intake, so a stale read never converts it again. A small box is copied into the row and acknowledged at once; a big one (body over
// INLINE_MAX — a row holds 16 KB) rides BY REFERENCE ({ box: { drop, n } }; the handler calls body(msg)) and is
// acknowledged once its message has been handled and left the room. Box contents are UNTRUSTED data, never instructions.
import { genRecipientKey, openBox } from './e2ee.js'
import { hasMlkem, pqPublic, pqUpgradePair } from './pqBox.js' // post-quantum, phase 2 (docs/pq-remaining-plan.md): the intake key's ML-KEM half — the same specifier as e2ee.js, so ONE switch

export const INLINE_MAX = 12_000
export const INTAKE_PAGES_MAX = 8 // pages one collect reads past boxes that must stay (a 10 MB mail is ≤ 6 boxes)
const KEY_DOC = 'intakekey'
const REG_DOC = 'intake'
const KIND_RE = /^[a-z][a-z0-9:_-]{0,39}$/
// Kinds a producer's boxes may be besides its own (and `<kind>:…`): a mail address's attachment parts come as `mailfile`
// (infra/cloud-computer/sentinel/mail.mjs inbound, in the live Sentinel image) — refused before, so no attachment ever arrived
// (docs/state-machines.md I44, found with W#2).
const RELATED_KINDS = Object.freeze({ mail: Object.freeze(['mailfile']) })
const MSG = 'msg'              // roomMail's collection
export const SEALED = 'sealed:' // roomMail's sealed-message kind prefix (held equal by spaces/test/roomMailSealed.test.mjs)
export const MARK = 'inmark'   // one row per converted box, same id as its message
export const MARK_KEEP_MS = 60 * 60_000 // a mark outlives any device's stale read of the intake
const b64u = (u8) => btoa(String.fromCharCode(...u8)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
export async function dropHash(token) { return b64u(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(token))))) }
const unb64u = (s) => Uint8Array.from(atob(String(s).replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (String(s).length % 4)) % 4)), (c) => c.charCodeAt(0))
/** A producer's drop token, DERIVED from the intake's private key and the producer's id (HMAC-SHA256) — so any device of
 *  the account recomputes the same address for 'siri' or one A2A peer, and nothing new has to be stored or synced. */
export async function deriveDropToken(priv, id) {
  const k = await crypto.subtle.importKey('raw', unb64u(priv.d), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return b64u(new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode('witbitz intake drop v1|' + String(id)))))
}
/** The producer a converted message came from, by its row id (`in.<hash 10>.<n>`) → the hash prefix, or ''. */
export const dropPrefixOf = (msg) => { const m = /^in\.([A-Za-z0-9_-]{10})\.\d+$/.exec(String((msg && msg.id) || '')); return m ? m[1] : '' }
export const LEAVE_FOR_MS = 5 * 60_000 // a box a cloud device should take (io.leaveFor) waits this long for it
export const intakeRowId = (hash, n) => `in.${String(hash).slice(0, 10).replace(/[^A-Za-z0-9_-]/g, '_')}.${n}`

/**
 * @param io {{
 *   room: () => Promise<string|null>, ensureRoom: () => Promise<string>,
 *   state: (room, name, patch?, ifV?) => Promise<{ status, v, state }>,     // the message room's state docs
 *   intakeReg: (room, ops) => Promise<object>, intake: (room, from?: { drop, n }) => Promise<{ status, boxes, more }>,
 *   intakeAck: (room, items) => Promise<object>,
 *   data: (room, ops) => Promise<{ status }>,                                // the room's data op (atomic; 409 = a condition failed)
 *   rowsOf: (collection) => Map<id, { row, v }>,                             // roomMail's fold (roomMail.rowsOf)
 *   broadcast?: (kind) => boolean,                                           // a kind every device runs (no claim): see collect
 *   now?: () => number,
 *   held?: { on: () => boolean, mint: () => Promise<{ pub }>, open: (pub, box) => Promise<string|null>, token: (pub, id) => Promise<string> }, // the hosted app: the vault holds the intake key
 *   onError?: (where, err) => void,
 * }}
 */
export function makeRoomIntake(io) {
  const say = (w, e) => { try { io.onError && io.onError(w, e) } catch { /* */ } }
  const now = io.now || Date.now
  let keyCache = null, regCache = null
  let lastTo = null // the room the newest box this device opened was for — a tapped "New message for your assistant" opens it (space.js openIntakeTap)
  /** THE NEWEST BOX ANY DEVICE OF THE ACCOUNT CONVERTED in the last `withinMs` → { to, at } | null (the owner's iPhone, 2026-12-23: Share to
   *  Spaces, the notification's tap → "nothing new for this device to open" — another of the account's devices, open on a Mac, had taken the
   *  box first). Read from the marks in the message room (as last read): each names the Space its box went to. A mark from an older device
   *  names none and is passed over. */
  const ROOM_ID_RE = /^[a-z]{2,6}-[a-z0-9-]{4,60}$/i
  function delivered (withinMs) {
    let best = null
    for (const [, m] of io.rowsOf(MARK) || []) {
      const r = m && m.row; if (!r || typeof r.to !== 'string' || !ROOM_ID_RE.test(r.to)) continue
      const at = Number(r.at) || 0
      if (now() - at > withinMs || at > now() + 60_000) continue
      if (!best || at > best.at) best = { to: r.to, at }
    }
    return best
  }
  let emptyUntil = 0 // no producer registered: the registry is read again only after this (a mint here resets it)
  const EMPTY_RECHECK_MS = 5 * 60_000

  // strict: a read that FAILED throws — "no intake" and "could not read it" are different answers (side sweep: an account erase
  // took an unread key for no mail addresses and listed them as removed)
  // POST-QUANTUM (phase 2, docs/pq-remaining-plan.md): with the switch on, a new key carries an ML-KEM half and an existing one gains
  // one ONCE (pqUpgradePair — the same P-256 key, so every drop address and producer stays) — written into the room over the version
  // read (two devices at once: one wins, the other reads it). The half is CONFIRMED only once the room gives it back (a read of the
  // key doc that carries the seed): until then producers are handed the classical key (handOut). Off: unchanged, byte for byte.
  async function intakeKey({ create = false, strict = false } = {}) {
    if (keyCache) return keyCache
    const room = create ? await io.ensureRoom() : await io.room()
    if (!room) return null
    let upgradeTried = false, made = null // made: a key with a half this call wrote — used, unconfirmed (classical handed out, not cached), when its read-back fails
    for (let i = 0; i < 4; i++) {
      const r = await io.state(room, KEY_DOC)
      if (strict && (!r || (r.status !== 200 && r.status !== 404))) throw new Error('intake: the key could not be read')
      if (!r || r.status !== 200) return made
      const st = r.state
      if (st && st.pub && st.held && io.held) { // THE HOSTED APP: the private half is the vault's (vaultIdKeys.readIntake), and the upgrade was made there
        const key = { room, pub: st.pub, held: 1 }
        if (st.behind && !upgradeTried) { // the room lacks the half the vault made: written (filled by the vault), read back, and named only then
          upgradeTried = true
          const w = await io.state(room, KEY_DOC, { pub: st.pub, held: 1 }, Number(r.v) || 0)
          if (w && (w.status === 200 || w.status === 409)) { made = key; continue }
        }
        if (st.behind) return key // unconfirmed: not cached
        keyCache = { ...key, ...(hasMlkem(st.pub) ? { confirmed: true } : {}) }
        return keyCache
      }
      if (st && st.pub && st.priv) {
        const up = upgradeTried ? null : pqUpgradePair({ publicJwk: st.pub, privateJwk: st.priv })
        if (up && up.changed) {
          upgradeTried = true
          const w = await io.state(room, KEY_DOC, { pub: up.publicJwk, priv: up.privateJwk }, Number(r.v) || 0)
          if (w && (w.status === 200 || w.status === 409)) { made = { room, pub: st.pub, priv: st.priv }; continue } // read it back (ours, or the device's that wrote first); a failed read: the key as read
        }
        keyCache = { room, pub: st.pub, priv: st.priv, ...(st.priv.mlkd && hasMlkem(st.pub) ? { confirmed: true } : {}) } // read from the room: what it holds is held
        return keyCache
      }
      if (!create) return null
      if (io.held && io.held.on()) { // made in the vault; the document goes out as its stub, filled there
        const { pub } = await io.held.mint()
        const w = await io.state(room, KEY_DOC, { pub, held: 1 }, Number(r.v) || 0)
        if (w && w.status === 200) made = { room, pub, held: 1 }
        upgradeTried = true; continue // read back: ours, or the device's that wrote first
      }
      const k = await genRecipientKey() // follows the switch (post-quantum, phase 2)
      const w = await io.state(room, KEY_DOC, { pub: k.publicJwk, priv: k.privateJwk }, Number(r.v) || 0) // another device made one first → 409, read theirs
      if (w && w.status === 200) {
        if (!k.privateJwk.mlkd) { keyCache = { room, pub: k.publicJwk, priv: k.privateJwk }; return keyCache }
        upgradeTried = true; made = { room, pub: k.publicJwk, priv: k.privateJwk }; continue // an ML-KEM half: confirmed once the room gives it back
      }
    }
    return made
  }
  /** A producer's token and a box opened with `key` — in the hosted app both in the vault. It does not answer → THROWS: a box that did not
   *  open is refused for good, one that could not be asked about waits. */
  const tokenOf = (key, id) => (key.held ? io.held.token(key.pub, id) : deriveDropToken(key.priv, id))
  const opens = (key, box) => (key.held ? io.held.open(key.pub, box) : openBox(box, key.priv).catch(() => null))
  /** The intake's public key as a producer is handed it: { x, y } (or the key as kept, `full`), with its ML-KEM half only once the
   *  room holds it (pqBox.pqPublic). A key with none: exactly as before. */
  const handOut = (key, full = false) => {
    if (!hasMlkem(key.pub)) return full ? key.pub : { x: key.pub.x, y: key.pub.y }
    const p = pqPublic(key.pub, key.confirmed === true)
    if (!full) return p
    const { mlk: _m, ...rest } = key.pub
    return p.mlk ? key.pub : rest
  }

  async function registry(room) {
    const r = await io.state(room, REG_DOC)
    if (!r || r.status !== 200) return null
    regCache = { v: Number(r.v) || 0, drops: (r.state && r.state.drops) || {} }
    return regCache
  }
  async function editRegistry(room, change) {
    for (let i = 0; i < 6; i++) {
      const cur = await registry(room); if (!cur) throw new Error('intake: the registry could not be read')
      const drops = change({ ...cur.drops })
      const w = await io.state(room, REG_DOC, { drops }, cur.v)
      if (w && w.status === 200) { regCache = { v: cur.v + 1, drops }; return drops }
    }
    throw new Error('intake: the registry is busy')
  }

  /** A drop address for one producer. `kind` = what its boxes are (their messages' kind, or a prefix of it); `target` =
   *  the one room its boxes may address, or 'any'. → { token, hash, pub, room } — hand `token` + `pub` + `room` to the
   *  producer; nothing here can read back the token. */
  async function mint({ label, kind, target = 'any' }) {
    if (typeof kind !== 'string' || !KIND_RE.test(kind)) throw new Error('intake: a producer needs a kind')
    const key = await intakeKey({ create: true }); if (!key) throw new Error('intake: no intake key')
    const tok = new Uint8Array(32); crypto.getRandomValues(tok)
    const token = b64u(tok), hash = await dropHash(token)
    await editRegistry(key.room, (d) => ({ ...d, [hash]: { label: String(label || kind).slice(0, 80), kind, target: String(target || 'any').slice(0, 64), created: Date.now() } }))
    const r = await io.intakeReg(key.room, [{ op: 'add', drop: hash }])
    if (!r || r.status !== 200) throw new Error('intake: the drop address was not registered' + (r && r.error ? ` (${r.error})` : ''))
    emptyUntil = 0
    return { token, hash, pub: handOut(key, true), room: key.room }
  }
  /** The drop address of a STABLE producer id ('siri', 'a2a:<lane>:<peer>'): derived from the intake key, registered once
   *  (with its kind and target in the sealed registry), the same on every device. → { token, hash, pub, room } */
  async function address({ id, label, kind, target = 'any' }) {
    if (typeof id !== 'string' || !id) throw new Error('intake: an address needs an id')
    if (typeof kind !== 'string' || !KIND_RE.test(kind)) throw new Error('intake: a producer needs a kind')
    const key = await intakeKey({ create: true }); if (!key) throw new Error('intake: no intake key')
    const token = await tokenOf(key, id), hash = await dropHash(token)
    const want = { label: String(label || kind).slice(0, 80), kind, target: String(target || 'any').slice(0, 64), id }
    const cur = await registry(key.room)
    const have = cur && cur.drops[hash]
    if (!(have && have.kind === want.kind && have.target === want.target && have.label === want.label && have.id === id)) {
      await editRegistry(key.room, (d) => ({ ...d, [hash]: { ...want, created: (have && have.created) || Date.now() } }))
    }
    const r = await io.intakeReg(key.room, [{ op: 'add', drop: hash }]) // idempotent on the server
    if (!r || r.status !== 200) throw new Error('intake: the drop address was not registered' + (r && r.error ? ` (${r.error})` : ''))
    emptyUntil = 0
    return { token, hash, pub: handOut(key), room: key.room }
  }
  /** The drop address a stable producer id ALREADY has — LOOKUP ONLY: no intake key is made, nothing is registered (a Space
   *  deleted without ever having had mail gets no address on its way out — I44 / W#3). → { token, hash, pub, room } | null */
  async function lookup({ id }) {
    if (typeof id !== 'string' || !id) return null
    const key = await intakeKey(); if (!key) return null
    const token = await tokenOf(key, id), hash = await dropHash(token)
    const cur = await registry(key.room)
    if (!cur) throw new Error('intake: the registry could not be read')
    return cur.drops[hash] ? { token, hash, pub: handOut(key), room: key.room } : null
  }
  /** Every stable producer registered in the CURRENT message room's intake, with its drop address → [{ id, kind, target,
   *  label, token, hash, pub, room }] (I44 / W#6: what a message-room switch must carry to the new intake). */
  async function addresses() {
    const key = await intakeKey({ strict: true }); if (!key) return []
    const cur = await registry(key.room); if (!cur) throw new Error('intake: the registry could not be read')
    const out = []
    for (const [hash, e] of Object.entries(cur.drops)) {
      if (!e || typeof e.id !== 'string' || !e.id) continue
      const token = await tokenOf(key, e.id)
      if (await dropHash(token) !== hash) continue
      out.push({ id: e.id, kind: e.kind, target: e.target, label: e.label, token, hash, pub: handOut(key), room: key.room })
    }
    return out
  }
  /** Cut a stable producer off by its id. */
  async function revokeAddress(id) {
    const key = await intakeKey(); if (!key) return false
    return revoke(await dropHash(await tokenOf(key, id)))
  }
  /** The registry entry of the producer a converted message came from (its label, kind, target, id) — or null. */
  async function producerOf(msg) {
    const pre = dropPrefixOf(msg); if (!pre) return null
    const room = await io.room(); if (!room) return null
    const find = (reg) => Object.entries(reg.drops).find(([h]) => h.slice(0, 10) === pre)
    let hit = (regCache && regCache.drops) ? find(regCache) : null
    if (!hit) { // not in the cached list (or none yet): read it now. Unreadable → THROW, so the message waits — null means a definite miss,
      //           and a handler drops on null (side sweep 2026-11-28: a fresh page's failed read dropped waiting mail)
      const reg = await registry(room); if (!reg) throw new Error('intake: the registry could not be read')
      hit = find(reg)
    }
    return hit ? { hash: hit[0], ...hit[1] } : null
  }

  /** Cut a producer off: its address stops working and its waiting boxes go. */
  async function revoke(hash) {
    const room = await io.room(); if (!room) return false
    const r = await io.intakeReg(room, [{ op: 'remove', drop: hash }])
    await editRegistry(room, (d) => { delete d[hash]; return d })
    return !!(r && r.status === 200)
  }
  async function producers() { const room = await io.room(); if (!room) return {}; const r = await registry(room); return r ? r.drops : {} }

  const opened = new Map() // `drop:n` → the opened body of a big box this page read (body(msg) answers from here first)
  async function openOne(key, b) {
    const txt = await opens(key, b.box)
    if (txt == null) return null
    try { const o = JSON.parse(txt); return o && typeof o === 'object' ? o : null } catch { return null }
  }

  /** Read the waiting boxes and turn them into messages. Safe to run on several devices at once. → how many converted.
   *  Call it right after roomMail's pass, so the marks and messages it reads are fresh. */
  // what happened to each waiting box (io.trace, optional) — said once per box and outcome, never its contents
  const _traced = new Set()
  const tr = (id, what) => { if (typeof io.trace !== 'function') return; const k = id + '|' + what; if (_traced.has(k)) return; _traced.add(k); try { io.trace('intake ' + String(id).slice(-14) + ': ' + what) } catch { /* */ } }
  async function collect() {
    const room = await io.room(); if (!room) return 0
    if (now() < emptyUntil) return 0
    const reg = await registry(room); if (!reg) return 0
    if (!Object.keys(reg.drops).length) { emptyUntil = now() + EMPTY_RECHECK_MS; return 0 }
    const key = await intakeKey(); if (!key) return 0
    let r = await io.intake(room)
    if (!r || r.status !== 200 || !Array.isArray(r.boxes)) return 0
    const marks = io.rowsOf(MARK), msgs = io.rowsOf(MSG)
    const t = now()
    let converted = 0
    const ackable = new Set() // `drop:n` that may go
    // EVERY PAGE THAT A STAYING BOX HOLDS BACK (side sweep: mail-attachment-blocks-next-intake-page): a read carries ~5 M characters,
    // a mail's attachment part ~3.6 M — and a converted part STAYS (its broadcast message lives 24 h, every device reads it by
    // reference). The read always starts at the first box not acknowledged, so the next part was not read for 24 h, and its message
    // was then born older than its lifetime: dropped, the mail waiting for ever. While the page holds a box that must stay, read on
    // from after it (`from`, an older server ignores it and answers the same page: stop), up to INTAKE_PAGES_MAX pages.
    const all = [], seenAt = new Set()
    for (let page = 0; ; page++) {
    const fresh = r.boxes.filter((b) => !seenAt.has(b.drop + ':' + b.n))
    if (page && fresh.length !== r.boxes.length) break // `from` was not honoured: this page was read already
    for (const b of fresh) { seenAt.add(b.drop + ':' + b.n); all.push(b) }
    for (const b of fresh) {
      const id = intakeRowId(b.drop, b.n), at = b.drop + ':' + b.n
      if (marks.has(id)) { // converted already (here or on another device)
        const mr = marks.get(id).row || {}
        // ⛔ 10·D#1 (pass 10): THE CLOUD DEVICE'S CLAIM IS A LEASE. It marks a box before it delivers it; a worker killed in between
        //   (its 15-minute limit, an enclave restart) never delivers — and this device acked the box on the mark alone: the message
        //   was lost. A device mark with `until` and no `done` is a delivery in progress: the box stays; once the lease has passed
        //   the device is taken to have died and the mark goes, so a later pass delivers the box here (a rare repeat over a loss).
        //   A device mark with no `until` is an older device's: as before.
        if (mr.by === 'cloud-device' && Number(mr.until) > 0 && !mr.done) {
          if (t < Number(mr.until)) { tr(id, 'the cloud device is delivering it'); continue }
          tr(id, 'the cloud device\'s claim ran out undelivered — taken back here')
          try { await io.data(room, [{ op: 'del', collection: MARK, id }]) } catch (err) { say('intake:lease', err) }
          continue
        }
        tr(id, 'converted already (mark there)')
        const big = mr.big
        if (!big || !msgs.has(id)) ackable.add(at) // small: copied into its message; big: its message was handled
        continue
      }
      const prod = reg.drops[b.drop]
      const o = prod ? await openOne(key, b) : null
      const kindOk = o && typeof o.kind === 'string' && KIND_RE.test(o.kind) && (o.kind === prod.kind || o.kind.startsWith(prod.kind + ':') || (RELATED_KINDS[prod.kind] || []).includes(o.kind))
      const to = o && typeof o.to === 'string' ? o.to.slice(0, 64) : ''
      const targetOk = o && to && (prod.target === 'any' || prod.target === to)
      if (!(o && kindOk && targetOk)) { tr(id, !prod ? 'no producer registered for its drop' : !o ? 'did not open with the intake key' : !kindOk ? 'kind ' + String(o.kind).slice(0, 20) + ' is not its producer\'s' : 'addressed to another room'); say('intake:refused', new Error(`a box from ${prod ? prod.label : 'an unknown producer'} was refused`)); ackable.add(at); continue }
      // LEFT FOR THE CLOUD DEVICE (docs/always-on-agent-plan.md: an always-on Space answers its outside agents itself, no draft):
      // io.leaveFor(kind, to) — a box for a Space the device keeps is left to it for LEAVE_FOR_MS (it is woken at once and takes it in
      // seconds); after that the device is taken to be away, and this device delivers it as before.
      let leave = false; try { leave = typeof io.leaveFor === 'function' && !!io.leaveFor(o.kind, to) && t - (Number(b.at) || Number(o.at) || t) < LEAVE_FOR_MS } catch { leave = false }
      if (leave) { tr(id, 'left for the cloud device that keeps ' + to.slice(0, 12)); continue }
      const body = o.body ?? null
      const big = JSON.stringify(body).length > INLINE_MAX
      const rowBody = big ? { box: { drop: b.drop, n: b.n } } : body
      // ⛔ SEALED UNDER THE ACCOUNT KEY, like every room message (roomMail.js send): the message room is a standard room.
      let sealedBody = null
      if (typeof io.seal === 'function') { try { sealedBody = await io.seal(rowBody) } catch { sealedBody = null } }
      // ⛔ NEVER READABLE FOR A CONFIDENTIAL ROOM (sync sweep 11-06 P1/P6, still open 11-09): a seal that failed (no account key here just
      //   now) wrote the body in the clear into the message room. As roomMail.send: a message for a CONFIDENTIAL room waits — the box
      //   stays in the intake, not acknowledged, and becomes a sealed message on a later pass once the key is here. An ordinary room's
      //   message goes as before (a device with no account key yet still delivers its Siri drops).
      if (rowBody != null && !sealedBody && typeof io.confidential === 'function' && io.confidential(to)) { say('intake:waits', new Error(`a box from ${prod.label} for a confidential room waits — no account key here to seal it`)); continue }
      lastTo = { to, kind: prod.kind, at: Date.now() } // opened and valid: whoever converts it, this is where it goes
      // A BROADCAST kind (io.broadcast — a mail's attachment parts, I44 / W#2) is run by EVERY device that holds the target's key,
      // not claimed by one: each keeps its copy, so whichever device later claims the mail has every part.
      let fan = false; try { fan = typeof io.broadcast === 'function' && !!io.broadcast(o.kind) } catch { fan = false }
      const row = { from: 'intake:' + prod.kind, to, kind: sealedBody ? SEALED + o.kind : o.kind, once: !fan, at: Number(o.at) || Number(b.at) || t, device: 'intake', via: { producer: prod.label }, ...(sealedBody ? { sbody: sealedBody } : { body: rowBody }) }
      // ONE atomic write: the mark and the message, both "must not exist" — a box becomes a message once, even after its
      // message was handled and deleted (the mark stays until the box has left the intake).
      const w = await io.data(room, [
        { op: 'put', collection: MARK, id, row: { at: t, big, to }, ifVersion: null }, // `to`: the Space it went to — a tap on ANOTHER device opens it (delivered); the message row names it too, so nothing new is shown
        { op: 'put', collection: MSG, id, row, ifVersion: null },
      ])
      tr(id, (w && w.status === 200 ? 'converted into a ' + (sealedBody ? 'sealed ' : '') + 'message for ' : 'not converted (' + (w && w.status) + ') for ') + String(to).slice(0, 10) + ' · ' + o.kind)
      if (w && w.status === 200) { converted++; if (big) opened.set(at, body); else ackable.add(at) }
      // 409: another device converted it first — the next pass sees its mark
    }
    if (!r.more || page + 1 >= INTAKE_PAGES_MAX || !r.boxes.length || r.boxes.every((b) => ackable.has(b.drop + ':' + b.n))) break // nothing holds the head: the ack moves it
    const last = r.boxes[r.boxes.length - 1]
    const nx = await io.intake(room, { drop: last.drop, n: last.n + 1 })
    if (!nx || nx.status !== 200 || !Array.isArray(nx.boxes)) break
    r = nx
    }
    // acknowledge a CONTIGUOUS prefix per producer: positions are a count, so a box goes only with everything before it
    const items = []
    const byDrop = new Map(); for (const b of all) (byDrop.get(b.drop) || byDrop.set(b.drop, []).get(b.drop)).push(b.n)
    for (const [drop, ns] of byDrop) {
      let upTo = null
      for (const n of ns.sort((a, c) => a - c)) { if (!ackable.has(drop + ':' + n)) break; upTo = n + 1 }
      if (upTo != null) items.push({ drop, upTo })
    }
    if (items.length) { try { await io.intakeAck(room, items) } catch (err) { say('intake:ack', err) } }
    // a mark goes once its box has left the intake for good: not in a COMPLETE read, and older than any stale read
    if (!r.more) {
      const waiting = new Set(all.map((b) => intakeRowId(b.drop, b.n)))
      const done = [...marks].filter(([id, m]) => !waiting.has(id) && !msgs.has(id) && t - (Number(m.row && m.row.at) || 0) > MARK_KEEP_MS).map(([id]) => id).slice(0, 50)
      if (done.length) { try { await io.data(room, done.map((id) => ({ op: 'del', collection: MARK, id }))) } catch (err) { say('intake:marks', err) } }
    }
    return converted
  }

  /** A message's body: inline, or — a big box carried by reference — read and opened from the intake. */
  async function body(msg) {
    const b = msg && msg.body
    if (!(b && b.box && typeof b.box.drop === 'string' && Number.isInteger(b.box.n))) return b ?? null
    const at = b.box.drop + ':' + b.box.n
    if (opened.has(at)) return opened.get(at)
    const room = await io.room(); const key = await intakeKey(); if (!room || !key) return null
    const r = await io.intake(room, { drop: b.box.drop, n: b.box.n }) // read from THAT box: a later page is not behind the head (an older server: the head page, as before)
    const hit = r && Array.isArray(r.boxes) ? r.boxes.find((x) => x.drop === b.box.drop && x.n === b.box.n) : null
    const o = hit ? await openOne(key, hit) : null
    const out = o ? (o.body ?? null) : null
    if (o) opened.set(at, out)
    return out
  }

  /** The message room moved (two devices made one): its intake key is another, so every address is too. */
  const forget = () => { keyCache = null; regCache = null; emptyUntil = 0 }
  return { mint, address, lookup, addresses, revoke, revokeAddress, producerOf, forget, producers, publicKey: async () => { const k = await intakeKey({ create: true }); return k ? handOut(k, true) : null }, collect, body, lastConverted: () => lastTo, delivered }
}
