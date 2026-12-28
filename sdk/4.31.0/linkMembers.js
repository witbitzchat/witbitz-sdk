// linkMembers.js — A LINK SPACE CHANGES ITS MEMBERS IN PLACE (the owner, 2026-10-23: "It should also move to in place").
// A link Space (the key-roster gate) has no accounts: its members are the signing keys in its roster, and its authority
// is the room's creator key (forkAuthority). So, in the same room (agent/roomRekey.mjs checkLinkRekey):
//   • the creator's device mints a NEW invite key (gk) — the old one's private half was never kept — and for each member
//     who stays a fresh grant under it; the new room key plus that grant are sealed to the member's signing key, keyed
//     by keyGrantId(spk, room); the creator signs the change (spaceClient.rekey `creatorPriv`);
//   • every other device meets the new key as `stale_key`, proves its signing key for its grant (linkProof), opens it
//     with that key and adopts the room key and its new grant (rekeyMembers.adoptGrant) — a removed key has no grant;
//   • a member ADDED here gets a key pair made on this device and a link of their own, as Manage members always gave.
// The move (a new room, every device following a notice) is gone for link Spaces too.
import { genKeypair, mintGrant, signEntry } from './entrySig.js'
import { openBox } from './e2ee.js'
import { hasMlkem, pqWriteOn, withMlkem, MLKD_PREV_MAX } from './pqBox.js' // ONE copy, unstamped like e2ee.js's: one switch for the page — phase 3 (docs/pq-remaining-plan.md): a member key's ML-KEM half

const GRANT_TTL_S = 400 * 24 * 3600 // a member grant, as the room's first ones (spaceFork.js)
const jk = (k) => (k && typeof k === 'object' ? String(k.x || '') + '.' + String(k.y || '') : '')
/** A signing key as an ECDH key (the same P-256 point): what a grant is sealed to and opened with (spaceFork.bareEC). A private
 *  half keeps its ML-KEM seeds (`mlkd`, `mlkdPrev`), so a grant sealed hybrid opens; a public one its `mlk`. */
export const bareEC = (jwk) => (jwk && jwk.x && jwk.y) ? { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, ...(jwk.d ? { d: jwk.d } : jwk.held ? { held: 1 } : {}), // held: the hosted app's vault has it (vaultSignIn.js)
  ...(jwk.d && typeof jwk.mlkd === 'string' ? { mlkd: jwk.mlkd } : {}), ...(jwk.d && Array.isArray(jwk.mlkdPrev) ? { mlkdPrev: jwk.mlkdPrev.slice(0, MLKD_PREV_MAX) } : {}),
  ...(!jwk.d && !jwk.held && hasMlkem(jwk) ? { mlk: jwk.mlk } : {}) } : null

// POST-QUANTUM, phase 3 (docs/pq-remaining-plan.md): a member key MADE with the switch on carries an ML-KEM half — a random seed
// (`mlkd`) inside its signing private jwk, so it travels in the member's link (`sk=` is the whole jwk) to every device that opens it,
// and its public half (`mlk`) beside `spk` in the roster the creator writes. ⛔ Never derived from the signing key's `d` (a quantum
// attacker who recovers `d` from `spk` would derive it too). An existing key is not upgraded: its link has no seed.
export const PQ_ROSTER_MAX = 32 // members whose roster entry carries `mlk` (~2.2 KB each sealed; the config's cap is 200 KB)
/** A member key pair just made ({ pub, priv }, entrySig.genKeypair) → with the switch on, the same key plus an ML-KEM half:
 *  { pub, priv (+ mlkd), mlk }; off → the pair unchanged. */
export function pqMemberKey (kp) {
  if (!pqWriteOn() || !kp || !kp.pub || !kp.priv) return kp
  const w = withMlkem({ publicJwk: kp.pub, privateJwk: kp.priv })
  return { pub: kp.pub, priv: w.privateJwk, mlk: w.publicJwk.mlk } // `spk` stays the bare signing key: grants and keyGrantId name it
}
const mlkOf = (m) => (m && hasMlkem({ mlk: m.mlk }) ? m.mlk : null)

/** The grant's key for a member: SHA-256('key' | spk | room), base64url — agent/roomRekey.mjs keyGrantId, byte for byte. */
export async function keyGrantId (spk, room) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('key|' + jk(spk) + '|' + String(room))))
  return btoa(String.fromCharCode(...d)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
/** This member key's proof for its grant (op 'grant'): a signature over { room, 'grant' }. */
export async function linkProof (room, sign) {
  if (!sign || !sign.priv || !sign.pub) return null
  return { spk: sign.pub, keySig: (await signEntry(sign.priv, { room, kind: 'grant', id: '', text: '', ts: 0, author: '' })).sig }
}

/** Who stays: the roster less the removed, plus the added and always the creator (the forkRoom rule). */
export function keepersOf (roster, { remove = [], add = [], self }) {
  const gone = new Set(remove.map((r) => jk(r && r.spk)).filter((k) => k !== '.'))
  const entry = (m) => ({ name: String(m.name || 'member').slice(0, 24), spk: m.spk, ...(mlkOf(m) ? { mlk: m.mlk } : {}) })
  const out = (roster || []).filter((m) => m && m.spk && !gone.has(jk(m.spk))).map(entry)
  for (const m of [self, ...add]) if (m && m.spk && !gone.has(jk(m.spk)) && !out.some((k) => jk(k.spk) === jk(m.spk))) out.push(entry(m))
  let n = 0 // at most PQ_ROSTER_MAX entries keep their half; the rest are sealed to classically
  return out.map((m) => (m.mlk && ++n > PQ_ROSTER_MAX ? (({ mlk: _m, ...rest }) => rest)(m) : m))
}

/**
 * Change a link Space's members in place. `rekey(room, opts)` = l1.rekey; `grant(room, proof)` = l1.grant. `self` = this
 * device's { name, spk, priv } (the creator key); `add` = [{ name, spk, priv }] made here. → { epoch, selfGrant, gk, adds:
 * [{ name, mk, grant, priv }] } — each add's key and grant, to build their link with — or throws { userMsg }.
 */
export async function changeLinkMembers ({ room, roster, remove = [], add = [], self, by = '', rekey, grant }) {
  const userErr = (msg) => Object.assign(new Error(msg), { userMsg: msg })
  if (!self || !self.spk || !self.priv) throw userErr('Only the person who made this Space can change its members.')
  const keepers = keepersOf(roster, { remove, add, self })
  const gk = await genKeypair()
  const exp = Math.floor(Date.now() / 1000) + GRANT_TTL_S
  let selfGrant = null
  const recipients = []
  for (const k of keepers) {
    const g = await mintGrant(gk.priv, { name: k.name, room, exp, spk: k.spk })
    if (jk(k.spk) === jk(self.spk)) selfGrant = g
    recipients.push({ id: await keyGrantId(k.spk, room), boxPub: { ...bareEC(k.spk), ...(k.mlk ? { mlk: k.mlk } : {}) }, extra: { gk: gk.pub, grant: g, name: k.name } })
  }
  const r = await rekey(room, { link: { roster: keepers, gk: gk.pub }, recipients, by, creatorPriv: self.priv })
  if (!r || r.status !== 200) {
    const why = r && r.reason ? r.reason : r && r.error === 'stale_epoch' ? 'someone changed it at the same time — reopen the Space and try again' : ''
    throw userErr('Couldn’t change the members' + (why ? ': ' + why : '') + '. Nothing has changed.')
  }
  // each ADDED member's key and grant, read back as their own device will (their key pair was made here)
  const adds = []
  for (const a of add) {
    const got = await grant(room, await linkProof(room, { pub: a.spk, priv: a.priv })).catch(() => null)
    let p = null
    try { p = got && got.status === 200 ? JSON.parse(await openBox(JSON.parse(got.grant), bareEC(a.priv))) : null } catch { p = null }
    if (p && p.mk && p.grant) adds.push({ name: a.name, mk: p.mk, grant: p.grant, gk: p.gk, priv: a.priv })
  }
  return { epoch: r.epoch, selfGrant, gk: gk.pub, adds, newMk: r.newMk || null }
}

/** A grant fetched for this member key, opened: { mk, gk, grant, epoch } of the room's CURRENT key, or null. */
export async function openLinkGrant (room, answer, sign) {
  if (!answer || answer.status !== 200 || typeof answer.grant !== 'string' || !sign || !sign.priv) return null
  try {
    const g = JSON.parse(await openBox(JSON.parse(answer.grant), bareEC(sign.priv)))
    return g && g.kind === 'room-key' && g.room === room && typeof g.mk === 'string' && g.gk && g.grant ? g : null
  } catch { return null }
}
