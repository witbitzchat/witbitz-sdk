// siriPq.js — THE SIRI INBOX KEYS' POST-QUANTUM HALF (docs/pq-remaining-plan.md, phase 2; docs/siri-inbox.md). Each Space's inbox
// keypair is DURABLE and shared by the account's devices (index2, the backup, a builder's vault keep), so it follows the invite key's
// rule (inviteEnroll.js): it gains an ML-KEM half only with Step B's switch on (pqUpgradePair), saved before anything is sent; two
// devices' halves converge (pqBox.mergePqKey — the lower ML-KEM public key wins, the other seed kept in `mlkdPrev`); and the half
// reaches the Sentinel's record only once CONFIRMED — `pqc: 1` on the Space's entry, set when a copy that came back over the account's
// own sync carries the same seed (pqConfirmedBy). With the switch off nothing here adds a byte: a key without a seed is as it was.
//
// WHAT IS STORED (the caps): a WHOLE entry ({ pub, priv }) keeps its seed in `priv` (`mlkd`, `mlkdPrev` — ~100 characters) and NO
// `pub.mlk` (1,579 characters): the record rides index2 and the backup for up to 64 Spaces, so the ML-KEM public key is derived from
// the seed when the record is built (siriPubFor). A HELD stub (the hosted app: the vault keeps the private half,
// vaultAcctSecrets.js) has no seed here, so its `pub` carries `mlk` and the vault says whether it is confirmed (`pqc`); stubs never
// leave the app's own storage (the vault fills them whole for index2 and the backup).
import { pubKeep, privKeep, mergePqKey, pqUpgradePair, pqPublic, pqLower, hasMlkem, mlkPublicOf, pqWriteOn } from './pqBox.js'

const SEED = /^[A-Za-z0-9_-]{86}$/ // a 64-byte ML-KEM seed, base64url
const isObj = (o) => !!o && typeof o === 'object' && !Array.isArray(o)
export const isWhole = (e) => isObj(e) && isObj(e.priv) && typeof e.priv.d === 'string'
const isHeld = (e) => isObj(e) && !isWhole(e) && (e.held === 1 || e.held === true)
/** The ML-KEM seed a whole entry holds, or ''. */
export const seedOf = (e) => (isWhole(e) && SEED.test(String(e.priv.mlkd || '')) ? e.priv.mlkd : '')
const sameEc = (a, b) => isObj(a) && isObj(b) && isObj(a.pub) && isObj(b.pub) && a.pub.x === b.pub.x && a.pub.y === b.pub.y
/** Two entries name the SAME key: one P-256 point — and, both whole, one private scalar. */
const sameKey = (a, b) => sameEc(a, b) && (!isWhole(a) || !isWhole(b) || a.priv.d === b.priv.d)
/** Any trace of a post-quantum half on an entry: a seed (or a replaced one), an ML-KEM public key, a confirmed mark. */
const hasPq = (e) => isObj(e) && (e.pqc !== undefined || (isObj(e.pub) && e.pub.mlk !== undefined) || (isObj(e.priv) && (e.priv.mlkd !== undefined || e.priv.mlkdPrev !== undefined)))

const _mlk = new Map() // seed → its ML-KEM public key (one keygen per seed, not per record built)
function mlkOfSeed (seed) {
  if (!SEED.test(String(seed || ''))) return null
  if (!_mlk.has(seed)) { if (_mlk.size > 512) _mlk.clear(); _mlk.set(seed, mlkPublicOf({ mlkd: seed })) }
  return _mlk.get(seed)
}

/** An entry with its pq fields as the store keeps them: whole → `pub` {x, y}, `priv` with its seeds; held → `pub` with a usable
 *  `mlk`; `pqc: 1` only beside a half it can name (a seed, or a held `mlk`). */
export function pqStored (e) {
  if (!isObj(e) || !isObj(e.pub)) return e
  const { pqc, ...rest } = e
  if (isWhole(e)) {
    const priv = privKeep({ ...e.priv, x: e.pub.x, y: e.pub.y })
    return { ...rest, pub: { x: e.pub.x, y: e.pub.y }, ...(priv ? { priv } : {}), ...(pqc === 1 && seedOf({ priv }) ? { pqc: 1 } : {}) }
  }
  const pub = pubKeep(e.pub) || { x: e.pub.x, y: e.pub.y }
  return { ...rest, pub, ...(pqc === 1 && pub.mlk ? { pqc: 1 } : {}) }
}

/** The inbox public key the record may SEND for this entry: its ML-KEM half only once confirmed (pqBox.pqPublic). */
export function siriPubFor (e) {
  if (!isObj(e) || !isObj(e.pub)) return null
  if (isWhole(e)) { const mlk = e.pqc === 1 ? mlkOfSeed(seedOf(e)) : null; return { x: e.pub.x, y: e.pub.y, ...(mlk ? { mlk } : {}) } }
  return pqPublic(e.pub, e.pqc === 1)
}

/** The entry without its pq fields — what two copies are compared by when an edit is checked (siri.js applyEdit): an upgrade or a
 *  confirmation is not an edit of the Space. */
export function siriRoomCore (e) {
  if (!isObj(e)) return e
  const { pqc: _c, ...rest } = e
  const out = { ...rest }
  if (isObj(e.pub)) out.pub = { x: e.pub.x, y: e.pub.y }
  if (isObj(e.priv)) { const { mlkd: _a, mlkdPrev: _b, ...p } = e.priv; out.priv = p }
  return out
}

/** ONE SPACE'S ENTRY `e`, CHOSEN BY THE MERGE, with the post-quantum halves of every copy of the same key converged: `mine` (this
 *  device's copy) and `theirs` (the copy read from the account — index2, the backup, the keep). Whole: mergePqKey over the two (one
 *  winner, the other seed in `mlkdPrev`); confirmed when the winner is the seed `theirs` carried (it came back from the account) or one
 *  `mine` already had confirmed. Held: the lower ML-KEM public key of the copies (pqLower, mergePqKey's rule — the vault converges its
 *  seeds the same way), confirmed as the copy carrying it says (the vault decides it, vaultAcctSecrets.js).
 *  `synced: false` — `theirs` is NOT from the account (another copy on this device): only the copies' own marks confirm. */
export function pqMergeRoom (e, mine, theirs, { synced = true } = {}) {
  if (!isObj(e) || !isObj(e.pub)) return e
  const copies = [mine, theirs].filter((c) => isObj(c) && sameKey(c, e))
  if (![e, ...copies].some(hasPq)) return e // no copy has a post-quantum half: the entry exactly as it was (the switch off)
  const { pqc: _c, ...base } = e
  if (isWhole(e)) {
    const whole = copies.filter(isWhole)
    let next = base
    if (whole.length === 2) {
      const m = mergePqKey({ publicJwk: whole[0].pub, privateJwk: { ...whole[0].priv, x: e.pub.x, y: e.pub.y } }, { publicJwk: whole[1].pub, privateJwk: { ...whole[1].priv, x: e.pub.x, y: e.pub.y } })
      if (SEED.test(String(m.privateJwk && m.privateJwk.mlkd))) next = { ...base, pub: { x: e.pub.x, y: e.pub.y }, priv: { ...e.priv, mlkd: m.privateJwk.mlkd, ...(m.privateJwk.mlkdPrev ? { mlkdPrev: m.privateJwk.mlkdPrev } : {}) } }
      if (!m.privateJwk.mlkdPrev && next.priv && next.priv.mlkdPrev) { const { mlkdPrev: _p, ...p } = next.priv; next = { ...next, priv: p } }
    }
    const seed = seedOf(next)
    const ok = !!seed && whole.some((c) => seedOf(c) === seed && (c.pqc === 1 || (synced && c === theirs)))
    return pqStored({ ...next, ...(ok ? { pqc: 1 } : {}) })
  }
  if (!isHeld(e)) return e
  const cands = copies.map((c) => ({ c, mlk: isWhole(c) ? mlkOfSeed(seedOf(c)) : (hasMlkem(c.pub) ? c.pub.mlk : null) })).filter((x) => x.mlk)
  if (!cands.length) return pqStored({ ...base, pub: { x: e.pub.x, y: e.pub.y } })
  const win = cands.reduce((a, x) => (pqLower(x.mlk, a.mlk) ? x : a)).mlk
  const ok = cands.some((x) => x.mlk === win && x.c.pqc === 1)
  return pqStored({ ...base, pub: { x: e.pub.x, y: e.pub.y, mlk: win }, ...(ok ? { pqc: 1 } : {}) })
}

/** Every Space of a merged record: pqMergeRoom against the two copies' rooms. → a new rooms map. */
export function pqMergeRooms (rooms, mineRooms, theirRooms, opts) {
  const out = {}
  for (const [r, e] of Object.entries(isObj(rooms) ? rooms : {})) out[r] = pqMergeRoom(e, (mineRooms || {})[r], (theirRooms || {})[r], opts)
  return out
}

/** THE UPGRADE, ONCE: with the switch on, each WHOLE entry with no seed gains one (pqUpgradePair — the same P-256 key). Held entries
 *  are the vault's to upgrade. Off: the same object. → { rooms, changed } — the caller SAVES a changed record before it sends one. */
export function pqUpgradeRooms (rooms) {
  let changed = false
  const out = {}
  for (const [r, e] of Object.entries(isObj(rooms) ? rooms : {})) {
    if (!isWhole(e) || seedOf(e)) { out[r] = e; continue }
    const up = pqUpgradePair({ publicJwk: { x: e.pub.x, y: e.pub.y }, privateJwk: { ...e.priv, x: e.pub.x, y: e.pub.y } })
    if (!up.changed) { out[r] = e; continue }
    const { pqc: _c, ...rest } = e
    out[r] = { ...rest, pub: { x: e.pub.x, y: e.pub.y }, priv: { ...e.priv, mlkd: up.privateJwk.mlkd } }
    changed = true
  }
  return { rooms: changed ? out : rooms, changed }
}
/** Would pqUpgradeRooms change anything — the switch on and a whole entry with no seed? (No key is made to find out.) */
export const pqUpgradeDue = (rooms) => pqWriteOn() && Object.values(isObj(rooms) ? rooms : {}).some((e) => isWhole(e) && !seedOf(e))
