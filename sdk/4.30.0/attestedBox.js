// attestedBox.js — THE ATTESTED BOX: how an attested room's key reaches a new member (docs/the-attested-client.md § The
// attested backup — "Invites go INTO the attested backup, never in a link"; docs/emulated-attested-rooms.md step 4). General
// over KINDS (attestedRooms.js): each kind has its own box — an ECDH key pair and an inbox — beside the account's ordinary
// invite box (inviteEnroll.js), published in the same directory row under its own APP slot (`spaces.<kind>`). Its PRIVATE half
// is kept on the device under its own name and travels only in that kind's attested backup — never in the regular backup or
// the room list (neither knows this key exists). An invite to an attested room is sealed to the invitee's box OF THAT KIND,
// carries no link, and is opened only by a device whose bridge serves the kind. A member with no such app gets nothing.

// POST-QUANTUM (docs/pq-remaining-plan.md phase 2; the invite key's pattern, inviteEnroll.js): with the switch on (pqBox.setPqWrite) a
// box gains an ML-KEM half ONCE — the same P-256 key and inbox — and is saved before anything is published. Its public half (`mlk`) is
// published only once CONFIRMED: the kind's attested backup — the ONE way a box reaches the account's other devices — was read back
// holding the same seed (adoptBackupBox). Two copies of one box converge (pqBox.mergePqKey). The directory slot is never overwritten
// with a lower half, nor stripped of one (inviteEnroll.inviteSlot). Off: every byte stored and published is what it was.
import { mergePqKey, mlkPublicOf, pqConfirmedBy, pqUpgradePair, pqWriteOn } from './pqBox.js'
import { inviteSlot } from './inviteEnroll.js'

export const boxApp = (kind) => 'spaces.' + kind // the directory slot (agent/spaceHandler.mjs dirSlot: one row, one slot per app)
const KEY = (kind) => 'space:attestedBox:' + kind
const b64u = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

export function loadBox (kind) { try { const b = JSON.parse(localStorage.getItem(KEY(kind)) || 'null'); return b && b.boxPub && (b.boxPriv || b.held) && b.inbox ? b : null } catch { return null } }
/** `pqConfirmed`: this device's mark that the box's ML-KEM half has reached the kind's backup — kept on the device only, never in the
 *  backup (backupBox) and written only when set, so a classical box is stored byte for byte as before. */
/** The hosted app: the vault's box, as a stub { boxPub, inbox, held, seed?, pqConfirmed? } (vaultAttested.js). */
export function saveBoxStub (kind, stub) { if (!stub || !stub.held || !stub.boxPub || !stub.inbox) return; try { localStorage.setItem(KEY(kind), JSON.stringify(stub)) } catch { /* the next answer */ } }
export function saveBox (kind, box) { try { localStorage.setItem(KEY(kind), JSON.stringify({ boxPub: box.boxPub, boxPriv: box.boxPriv, inbox: box.inbox, ...(box.pqConfirmed === true ? { pqConfirmed: true } : {}) })) } catch { /* private mode */ } }
/** The box as the kind's attested backup keeps it: the key pair (both halves, whole) and the inbox — no device-local mark. */
export const backupBox = (box) => (box ? { boxPub: box.boxPub, boxPriv: box.boxPriv, inbox: box.inbox } : null)

/** `box` upgraded once (pqBox.pqUpgradePair): the switch on and no ML-KEM half → the same key and inbox gain one (unconfirmed); a seed
 *  whose public half was lost gets it back. → { box, changed }. */
export function pqUpgradeBox (box) {
  if (!box || !box.boxPub || !box.boxPriv) return { box, changed: false }
  const u = pqUpgradePair({ publicJwk: box.boxPub, privateJwk: box.boxPriv })
  if (!u.changed) return { box, changed: false }
  const sameSeed = !!box.boxPriv.mlkd && box.boxPriv.mlkd === u.privateJwk.mlkd
  const { pqConfirmed: _c, ...rest } = box
  return { box: { ...rest, boxPub: u.publicJwk, boxPriv: u.privateJwk, ...(sameSeed && box.pqConfirmed ? { pqConfirmed: true } : {}) }, changed: true }
}

/** This device's box for `kind`: the one it has (upgraded once and saved when the switch is on), else a new one — post-quantum when
 *  the switch is on (the caller pulls the kind's backup FIRST, so every device of the account adopts one box instead of each minting
 *  its own). → the box. ensureBoxState says what happened. */
export async function ensureBox (kind, { genRecipientKey }) { return (await ensureBoxState(kind, { genRecipientKey })).box }
/** → { box, made, upgraded }: `made` — a new box; `upgraded` — the one here gained its ML-KEM half. Either is saved already and must
 *  reach the kind's backup (pushAttested) before its half is published. */
export async function ensureBoxState (kind, { genRecipientKey }) {
  const have = loadBox(kind)
  if (have) {
    const u = pqUpgradeBox(have)
    if (u.changed) saveBox(kind, u.box) // SAVED before anything is published (review 12-04, HIGH 1)
    return { box: u.box, made: false, upgraded: u.changed }
  }
  const kp = await genRecipientKey() // the switch decides (e2ee.genRecipientKey): a hybrid key only with it on
  const box = { boxPub: kp.publicJwk, boxPriv: kp.privateJwk, inbox: b64u(crypto.getRandomValues(new Uint8Array(18))) }
  saveBox(kind, box)
  return { box, made: true, upgraded: false }
}

/** The box the kind's backup holds (`remote`, from a push or a pull) meets this device's. Another inbox → the backup's box is the
 *  account's: adopted (as before) — confirmed when it carries a seed (it came from the backup). The same inbox and key → the two copies
 *  converge (pqBox.mergePqKey) and the half is CONFIRMED when the backup holds this device's seed. → { box, changed } (saved when
 *  changed). Nothing to merge (two classical copies, the switch never on) → unchanged, nothing written. */
export function adoptBackupBox (kind, remote) {
  if (!remote || !remote.boxPub || !remote.boxPriv || typeof remote.inbox !== 'string' || !remote.inbox) return { box: loadBox(kind), changed: false }
  const local = loadBox(kind)
  if (!local || local.inbox !== remote.inbox) {
    const mlk = remote.boxPriv.mlkd ? mlkPublicOf(remote.boxPriv) : null // a seed whose public half was lost on the way gets it back; nothing is ADDED here
    const box = { ...backupBox(remote), ...(mlk ? { boxPub: { ...remote.boxPub, mlk }, pqConfirmed: true } : {}) } // a seed read from the backup has left this device
    saveBox(kind, box)
    return { box, changed: true }
  }
  const m = mergePqKey({ publicJwk: local.boxPub, privateJwk: local.boxPriv }, { publicJwk: remote.boxPub, privateJwk: remote.boxPriv })
  const next = m.changed ? { ...local, boxPub: m.publicJwk, boxPriv: m.privateJwk } : local
  const kept = !!local.pqConfirmed && !!local.boxPriv.mlkd && local.boxPriv.mlkd === next.boxPriv.mlkd // a confirmed seed that is still the one kept
  const confirmed = kept || pqConfirmedBy(next.boxPriv, remote.boxPriv)
  if (!m.changed && confirmed === !!local.pqConfirmed) return { box: local, changed: false }
  const { pqConfirmed: _c, ...rest } = next
  const box = { ...rest, ...(confirmed ? { pqConfirmed: true } : {}) }
  saveBox(kind, box)
  return { box, changed: true }
}

/** The public key this device may PUBLISH for `box`: its ML-KEM half only once confirmed; else the key as it is minus `mlk`. A classical
 *  box → its boxPub itself (the bytes published before). */
export function publishablePub (box) {
  const pub = box && box.boxPub
  if (!pub || !pub.mlk || box.pqConfirmed === true) return pub
  const { mlk: _m, ...classical } = pub
  return classical
}
/** The device's "published" mark for `box`: its inbox, '|g' when the hosted app also published under the global handle, and the
 *  published ML-KEM half's first characters — a half confirmed later makes the box due again. A classical box: the mark as before. */
export const boxMark = (box, scope = '') => {
  const p = publishablePub(box)
  return box.inbox + (scope ? '|g' : '') + (p && p.mlk ? '|pq.' + p.mlk.slice(0, 16) : '')
}

/** Is `box` due for enroll (space.js `due`): none yet, an ML-KEM half to add (the switch on) or to restore, or a published mark that is
 *  not this box's (boxMark). A classical box with the switch off: the inbox mark alone, as before. */
const _mlkOf = new Map() // seed → its ML-KEM public key: boxDue runs on every poll and a derivation is a full ML-KEM keygen (review 12-04)
const mlkOfSeed = (priv) => {
  if (!_mlkOf.has(priv.mlkd)) { if (_mlkOf.size >= 8) _mlkOf.clear(); _mlkOf.set(priv.mlkd, mlkPublicOf(priv)) }
  return _mlkOf.get(priv.mlkd)
}
export function boxDue (box, scope, mark) {
  if (!box) return true
  const p = box.boxPub || {}, seed = box.boxPriv && box.boxPriv.mlkd
  if (box.held) { if (pqWriteOn() && !p.mlk) return true; return mark !== boxMark(box, scope) } // the vault adds or restores the half (box ask)
  if (seed ? p.mlk !== mlkOfSeed(box.boxPriv) : (pqWriteOn() && !p.mlk)) return true
  return mark !== boxMark(box, scope)
}

/** Publish the box in the account's directory row (the same proof as the ordinary slot: a sign-in whose blinded email IS the
 *  handle). → { ok } | { ok:true, left:true } (the slot already carries this key with a half that must stay — inviteSlot) |
 *  { ok:false, reason }. With the switch on or a box that has a seed, the slot is read first: never published over a lower ML-KEM half
 *  nor stripped of one, and an unreadable slot is not an empty one. A classical box with the switch off: one put, as before. */
export async function publishBox (kind, { box, handle, idToken, client, scope = '' }) {
  if (!box || !handle || !idToken || !client) return { ok: false, reason: 'bad_args' }
  const pub = publishablePub(box)
  if ((pqWriteOn() || !!(box.boxPriv && box.boxPriv.mlkd) || !!box.seed || !!(pub && pub.mlk)) && typeof client.dirGet === 'function') {
    let g = null
    try { g = await client.dirGet(handle, { idToken, ...(scope ? { scope } : {}), app: boxApp(kind) }) } catch { g = null }
    if (!g || (g.status !== 200 && g.status !== 404)) return { ok: false, reason: 'directory_unavailable:' + ((g && (g.error || g.status)) || 'net') }
    const theirs = g.status === 200 && g.entry && g.entry.inbox === box.inbox ? g.entry.boxPub : null
    if (theirs && inviteSlot(theirs, pub) === 'leave') return { ok: true, left: true }
  }
  const r = await client.dirPut(handle, { boxPub: pub, inbox: box.inbox }, idToken, scope, boxApp(kind))
  return r && r.status === 200 ? { ok: true } : { ok: false, reason: 'dir_put_failed:' + (r ? r.status : 'net') }
}
