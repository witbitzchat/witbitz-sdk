// Tier-2 email-invite ENROLL (docs/spaces-email-invite.md). Runs once after email sign-in: mint (or reuse) a per-user
// invite identity — an ECDH "box" keypair + a random inbox id — derive THIS user's directory handle via the BLINDED
// OPRF (the email never leaves the device), and publish { boxPub, inbox } to the directory, authenticated by the login
// idToken (the server checks OPRF(email)==handle, so a slot can't be squatted). The box PRIVATE key is what opens
// invites sent to you; it is persisted AND backed up, so every device of yours shares ONE invite identity (restored via
// the recovery vault → an invite sealed to your boxPub opens on any of them, and they all poll the same inbox).
import { blind, finalize } from './oprf.js'
import { genRecipientKey as genBox } from './e2ee.js'
import { hasMlkem, mergePqKey, pqLower, pqWriteOn, withMlkem } from './pqBox.js' // the post-quantum (ML-KEM-768) half of the invite key — Step B only

// POST-QUANTUM (docs/TODO.md § 6, part 2 Step B): with the switch on, an invite key that has no ML-KEM key gains one — the SAME
// P-256 key and inbox, so nothing about where invites arrive changes; senders that see `mlk` seal the hybrid box. Off: unchanged.
/** The invite identity `id`, with an ML-KEM key added when the switch is on and it has none → a new object, or `id` itself. */
export function pqUpgradeInvite (id) {
  if (!pqWriteOn() || !id || !id.boxPub || !id.boxPriv || hasMlkem(id.boxPub)) return id
  const k = withMlkem({ publicJwk: id.boxPub, privateJwk: id.boxPriv })
  return { ...id, boxPub: k.publicJwk, boxPriv: k.privateJwk }
}
/** What this device does with the invite slot in the directory, given the public key published there (or null) and the public key
 *  it would publish (pqPublishable) → 'publish' | 'elsewhere' (another key: the SDK leaves it — status held_elsewhere) | 'leave' (this
 *  key, but the slot already carries a post-quantum half this device must not replace). The same P-256 key is this device's key
 *  whatever its ML-KEM half (pqBox.js); of two halves the lower ML-KEM public key is kept everywhere (pqBox.pqLower, as mergePqKey),
 *  so a slot holding a lower one — or any one while this device would publish none — is left as it is. */
export function inviteSlot (publishedPub, minePub) {
  if (!publishedPub) return 'publish'
  const ec = (k) => (k && k.x && k.y ? k.x + '.' + k.y : '')
  if (!minePub || ec(publishedPub) !== ec(minePub)) return 'elsewhere'
  const theirs = publishedPub.mlk, ours = minePub.mlk
  if (theirs && theirs !== ours && !pqLower(ours, theirs)) return 'leave'
  return 'publish'
}

/** The public key to publish for `id`: its ML-KEM half only once that half is CONFIRMED to have left this device (`pqConfirmed` — read
 *  back from the account's index, or the account backup saved), never before: a half published while its seed lived on one device
 *  alone would name a key nobody holds if that device were lost (review 12-04, HIGH 1). Until then the classical key is published. */
export function pqPublishable (id) {
  const pub = id && id.boxPub
  if (!pub || !pub.mlk || id.pqConfirmed) return pub
  const { mlk: _m, ...classical } = pub
  return classical
}

/** Two copies of the SAME invite identity (same inbox, same P-256 key) → the one both devices keep (pqBox.mergePqKey), or null
 *  when `local` already is it. Another inbox or key → null (the inbox rule, roomSync adoptsRemote, decides those). */
export function pqMergeInvite (local, remote) {
  // THE HOSTED APP's stubs (vaultIdKeys.js): the vault converged the two already, and the stub just read says what it holds now
  if (local && remote && remote.held && local.inbox === remote.inbox) {
    if (local.held && local.boxPub.mlk === remote.boxPub.mlk && !!local.pqConfirmed === !!remote.pqConfirmed) return null
    const { boxPriv: _p, pqConfirmed: _c, ...rest } = local
    return { ...rest, boxPub: remote.boxPub, held: 1, ...(remote.pqConfirmed ? { pqConfirmed: true } : {}) }
  }
  if (!local || !remote || local.inbox !== remote.inbox || !local.boxPriv || !remote.boxPriv) return null
  const m = mergePqKey({ publicJwk: local.boxPub, privateJwk: local.boxPriv }, { publicJwk: remote.boxPub, privateJwk: remote.boxPriv })
  const next = m.changed ? { ...local, boxPub: m.publicJwk, boxPriv: m.privateJwk } : local
  // `remote` came over the account's own sync (the index): a half it carries has left this device → confirmed (pqPublishable)
  const confirmed = !!(next.boxPriv.mlkd && next.boxPriv.mlkd === remote.boxPriv.mlkd)
  if (confirmed && !next.pqConfirmed) return { ...next, pqConfirmed: true }
  return m.changed ? next : null
}

const b64u = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const randInbox = () => b64u(crypto.getRandomValues(new Uint8Array(18))) // 24-char base64url mailbox id (high-entropy)
/** A fresh invite identity: { boxPub, boxPriv, inbox }. */
export async function newInvite (gen = genBox) { const kp = await gen(); return { boxPub: kp.publicJwk, boxPriv: kp.privateJwk, inbox: randInbox() } } // ECDH P-256 (e2ee.js)

// Resolve an email → its directory handle via the blinded OPRF round-trip. The email is blinded locally; the server
// only ever sees a uniform random point. Throws on a bad DLEQ or an unavailable service (caller treats as "can't
// resolve" — never fall back to an unverified handle).
// A tenant/app SCOPE (per-tenant account isolation). Default '' = the GLOBAL directory (standalone regular Spaces —
// byte-identical). A tenant vault/app sets a STABLE, origin-INDEPENDENT scope, so the SAME email is a DIFFERENT account
// per app: the handle derives from (scope · email), never colliding with — or resolving — the global one. The scope
// must be applied to BOTH blind() and finalize() (the DLEQ verify re-hashes the same input), so they stay consistent.
let _dirScope = ''
// `spaces` and `spaces.<kind>` are slot NAMES with their own writers (the regular app's slot, attestedBox.js boxApp) — never a
// scope: the username slot is written under the scope's name, so a link's `?dirscope=spaces.emulated` would put the regular
// invite box into the attested slot (sync sweep 2026-10-20 #3).
export const reservedScope = (s) => /^spaces(\.|$)/.test(String(s || ''))
export function setDirScope(scope) { _dirScope = reservedScope(scope) ? '' : String(scope || '') }
export const getDirScope = () => _dirScope // the same namespace for the email-discovery switch (usernameSettings.js)

export async function resolveHandle(email, client, scope = _dirScope) {
  const e = scope ? scope + '\x1f' + email : email
  const { b, r } = blind(e)
  const ev = await client.oprf(b)
  if (!ev || ev.status !== 200 || !ev.z || !ev.proof || !ev.kpub) throw new Error('oprf_unavailable')
  return finalize(e, ev.z, r, ev.proof, ev.kpub) // verifies the DLEQ, unblinds, hashes → the handle
}

// THE USERNAME DOOR OF A SCOPED APP (the owner, 2026-10-19: an invite sent in the hosted app by @username landed in the
// invitee's REGULAR app). A username names the GLOBAL handle, and a scoped app's own slot lives under its scoped one, so
// the lookup could only answer the regular app's inbox. A scoped app therefore ALSO keeps its slot under the global handle,
// named after its scope (agent/spaceHandler.mjs dirSlot — one row, one slot per app), and asks for that slot by name
// (inviteSend.js). The same "find me by email" switch covers it. Only first-party apps can write under the global handle
// (the server refuses a sign-in made on another website). → { ok } | { skip } | { ok:false, reason }.
export const usernameSlotApp = () => _dirScope || null
/** What the username slot holds for `id`: its inbox, and the post-quantum half it publishes (none until confirmed) — a confirmed half
 *  changes it, so the slot is published again (sync sweep 2026-12-05 #10: the mark was the inbox alone, and the slot kept the old key). */
export const usernameSlotMark = (id) => { const p = pqPublishable(id); return String((id && id.inbox) || '') + (p && p.mlk ? '|' + String(p.mlk).slice(0, 32) : '') }
export async function enrollUsernameSlot({ email, idToken, client, id }) {
  if (!_dirScope) return { skip: true }
  if (!email || !idToken || !client || !id || !id.boxPub || !id.inbox) return { ok: false, reason: 'bad_args' }
  const handle = await resolveHandle(email, client, '') // the GLOBAL handle — what a username names
  // the key the EMAIL slot publishes (pqPublishable): an ML-KEM half only once confirmed to have left this device — the raw key
  // advertised a half no saved copy held (sync sweep 2026-12-05 #10, still open 12-08)
  const pub = pqPublishable(id)
  // …and never over a post-quantum half this copy lacks or that orders before ours — the email slot's rule (enroll, inviteSlot): read
  // the slot first; unknown is not empty (sync sweep 2026-12-08, fork D's note on 12-05 #10)
  if (typeof client.dirGet === 'function') {
    let g = null
    try { g = await client.dirGet(handle, { idToken, app: _dirScope }) } catch { g = null }
    if (!g || (g.status !== 200 && g.status !== 404)) return { ok: false, reason: 'directory_unavailable' }
    if (g.status === 200 && g.entry && g.entry.boxPub && inviteSlot(g.entry.boxPub, pub) === 'leave') return { ok: true, left: true, published: usernameSlotMark(id) }
  }
  const r = await client.dirPut(handle, { boxPub: pub, inbox: id.inbox }, idToken, '', _dirScope)
  return r && r.status === 200 ? { ok: true, published: usernameSlotMark(id) } : { ok: false, reason: 'dir_put_failed:' + (r ? r.status : 'net') }
}

// Publish (or refresh) this user's invite slot. Idempotent by design: REUSES an existing invite identity when present
// (so all your devices — and a restored one — share one boxPub/inbox), otherwise mints a fresh keypair. `load`/`save`
// persist the identity; `save` is also where the caller queues a backup so boxPriv survives device loss.
// `scope`: the directory namespace (default: the one this page set) — the SDK passes its app's own, 'app:<origin>'.
// `confirm(id)` (optional, async → true when the identity has reached the account's other copies — the SDK: its backup saved): lets a
// post-quantum half be published on this call (pqPublishable); without it, the app's index sync confirms it later (roomSync).
// `mint` (the hosted app): the identity is made in the vault → its stub `{ boxPub, inbox, held: 1 }` (vaultIdKeys.js); this page never has the key.
export async function enroll({ email, idToken, client, genRecipientKey, load, save, confirm, mint, scope = _dirScope }) {
  if (!email || !idToken || !client || !genRecipientKey) return null
  let id = (load && load()) || null
  if (!id || !id.boxPub || !(id.boxPriv || id.held) || !id.inbox) {
    id = typeof mint === 'function' ? await mint() : await newInvite(genRecipientKey)
    if (id.held && save) save(id) // named by the app at once: the vault keeps what the app names
  }
  // POST-QUANTUM (Step B): the same key and inbox, plus an ML-KEM key — made ONCE and saved before anything is published (review
  // 12-04, HIGH 1 / MEDIUM 4), then published only once confirmed (pqPublishable)
  const up = pqUpgradeInvite(id)
  if (up !== id) { id = up; if (save) save(id) }
  if (id.boxPub.mlk && !id.pqConfirmed && typeof confirm === 'function') {
    let ok = false
    try { ok = !!(await confirm(id)) } catch { ok = false }
    if (ok) { id = { ...id, pqConfirmed: true }; if (save) save(id) }
  }
  const pub = pqPublishable(id)
  const handle = await resolveHandle(email, client, scope)
  // Never publish over a post-quantum half this copy lacks or that orders before ours (inviteSlot): a device whose copy has not
  // converged yet would strip it. An unknown slot (no answer, an error) is not an empty one (review 12-04, MEDIUM 3).
  if (typeof client.dirGet === 'function') {
    let g = null
    try { g = await client.dirGet(handle, { idToken, ...(scope ? { scope } : {}) }) } catch { g = null }
    if (!g || (g.status !== 200 && g.status !== 404)) throw new Error('directory_unavailable: ' + ((g && (g.error || g.status)) || 'no answer'))
    if (g.status === 200 && g.entry && g.entry.boxPub && inviteSlot(g.entry.boxPub, pub) === 'leave') {
      const kept = { ...id, handle }
      if (save) save(kept)
      return kept
    }
  }
  const r = await client.dirPut(handle, { boxPub: pub, inbox: id.inbox }, idToken, scope) // send the scope so the server re-derives OPRF(scope·email)==handle (a scoped account's put would otherwise 403 handle_mismatch)
  if (!r || r.status !== 200) throw new Error('dir_put_failed:' + (r ? r.status : 'net'))
  const next = { ...id, handle }
  if (save) save(next)
  return next
}
