// pqBox.js — the HYBRID sealed box: P-256 ECDH + ML-KEM-768 (FIPS 203), against "harvest now, decrypt later"
// (docs/TODO.md § 6, "Post-quantum key exchange"; owner, 2026-12-04: "Let's do it").
//
// The classical sealed box (e2ee.js sealTo / agent/envelope.mjs) derives its AES key from ONE ECDH secret, so a
// quantum computer that recovers the recipient's P-256 key opens every box recorded today. The hybrid box derives it
// from BOTH an ECDH secret and an ML-KEM-768 shared secret: an attacker must break P-256 AND ML-KEM. If ML-KEM is ever
// found weak, the box is still exactly as strong as the classical one.
//
//   { v: 1, alg: 'hbox', epk: { x, y }, kc, iv, ct }        (all bytes base64url; kc = the 1,088-byte ML-KEM ciphertext)
//   key = HKDF-SHA256( ikm  = kemSecret ‖ ecdhSecret,
//                      salt = empty,
//                      info = "witbitz-hbox-v1" ‖ 0x00 ‖ SHA-256( epk (65 bytes, 04‖x‖y) ‖ kc ) )  → AES-256-GCM
//   Binding epk and kc into the derivation ties the key to THIS box's two ciphertexts (the usual hybrid-combiner rule):
//   a box whose epk or kc was swapped derives another key and fails GCM's check.
//
// KEYS. A recipient's PUBLIC jwk carries its ML-KEM public key as one extra member, `mlk` (1,184 bytes); its PRIVATE
// jwk carries the 64-byte ML-KEM seed as `mlkd` (FIPS 203 keygen's d‖z — the secret key is re-derived from it, so a
// stored key is 64 bytes, not 2,400). WebCrypto's importKey IGNORES a JWK member it does not know, so an older app
// that receives a key with `mlk` imports it exactly as before and seals the classical box.
//
// ROLLOUT (readers first, writers later): recipient keys are SHARED across an account's devices (the invite key rides
// the backup; lane and intake keys are copied), so a device that cannot open a hybrid box must never be sealed one.
// Step A — this file in every app, the SDK and the server — teaches everyone to OPEN 'hbox'. Nothing seals one and no
// key gets an `mlk` until `setPqWrite(true)` (Step B), which is turned on only after Step A has reached Official, the
// native apps and an SDK release. Fails CLOSED: a box that does not open returns null, never throws.
//
// Uses WebCrypto + the vendored noble-mlkem.js only → runs in browsers, workers, Node (agent/envelope.mjs) and enclaves.
import { ml_kem768 } from './noble-mlkem.js'

const enc = new TextEncoder()
const dec = new TextDecoder()
const EC = { name: 'ECDH', namedCurve: 'P-256' }
const INFO = enc.encode('witbitz-hbox-v1')
export const HBOX_ALG = 'hbox'
export const MLKEM_PUBLIC_BYTES = 1184
export const MLKEM_SEED_BYTES = 64
export const MLKEM_CT_BYTES = 1088

// ── Step B's switch (ON since 2026-12-28; owner: "So let's switch it on") ────────────────────────────────────────
// A build default, not a call: every realm (page, key worker, vault, service worker, the SDK, the Lambda, the enclaves) carries
// its own copy of this file. Every reader since Step A (2026-12-04) opens 'hbox'; docs/pq-remaining-plan.md phase 4.
let writeOn = true
/** Turn hybrid SEALING and ML-KEM key generation on or off. On by default (Step B); opening works either way. */
export function setPqWrite(on) { writeOn = !!on }
export function pqWriteOn() { return writeOn }

// base64url ⇄ bytes (the same encoding as e2ee.js; no Buffer).
function b64(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  let s = ''
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i])
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
function ub64(str) {
  let s = String(str || '').replace(/-/g, '+').replace(/_/g, '/')
  s += '='.repeat((4 - (s.length % 4)) % 4)
  const bin = atob(s)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}
function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of parts) { out.set(p, o); o += p.length }
  return out
}
const isStr = (v) => typeof v === 'string' && v.length > 0

/** True if a value is a hybrid sealed box. */
export function isHybridBox(o) {
  return !!(o && typeof o === 'object' && o.v === 1 && o.alg === HBOX_ALG && o.epk && isStr(o.epk.x) && isStr(o.epk.y) &&
    isStr(o.kc) && isStr(o.iv) && isStr(o.ct))
}

/** True if a PUBLIC jwk names an ML-KEM key a hybrid box can be sealed to. */
export function hasMlkem(publicJwk) {
  if (!publicJwk || !isStr(publicJwk.mlk)) return false
  try { return ub64(publicJwk.mlk).length === MLKEM_PUBLIC_BYTES } catch { return false }
}

/** A fresh ML-KEM-768 key → { mlk (public, base64url), mlkd (the 64-byte seed, base64url) }. */
export function genMlkem(seed) {
  const d = seed || crypto.getRandomValues(new Uint8Array(MLKEM_SEED_BYTES))
  const { publicKey } = ml_kem768.keygen(d)
  return { mlk: b64(publicKey), mlkd: b64(d) }
}

/** Add an ML-KEM key to a classical key pair ({ publicJwk, privateJwk }) → a new pair; the inputs are not changed. The
 *  private half carries ONLY the 64-byte seed (`mlkd`, 86 characters): the 1,579-character public key is re-derived from it
 *  when needed (mlkPublicOf), so a stored private key grows by ~100 characters, not ~1,700 (backup and index caps). */
export function withMlkem({ publicJwk, privateJwk }, seed) {
  const { mlk, mlkd } = genMlkem(seed)
  return { publicJwk: { ...publicJwk, mlk }, privateJwk: { ...privateJwk, mlkd } }
}

/** True when ML-KEM public key `a` (base64url) orders before `b` — the one rule for which of two copies of a key is kept. */
export const pqLower = (a, b) => isStr(a) && (!isStr(b) || a < b)

/** The ML-KEM public key (`mlk`) a private jwk's seed makes, or null. */
export function mlkPublicOf(privateJwk) {
  try {
    const d = privateJwk && isStr(privateJwk.mlkd) ? ub64(privateJwk.mlkd) : null
    return d && d.length === MLKEM_SEED_BYTES ? genMlkem(d).mlk : null
  } catch { return null }
}

// The recipient's private half → { ec: a jwk or a CryptoKey, mlkd: base64url seed | null }. A non-extractable CryptoKey
// (the worker keeps some keys so) cannot carry a seed: pass { ec: <CryptoKey>, mlkd } for a hybrid box.
// `mlkdPrev`: seeds this key carried before (mergePqKey — two devices upgraded the same key at once); a box sealed to one of them
// still opens. Tried after `mlkd`, at most MLKD_PREV_MAX.
export const MLKD_PREV_MAX = 3
const seedsOf = (o) => [o.mlkd, ...(Array.isArray(o.mlkdPrev) ? o.mlkdPrev.slice(0, MLKD_PREV_MAX) : [])].filter(isStr)
function privParts(priv) {
  if (!priv) return { ec: null, seeds: [] }
  if (priv.kty) return { ec: priv, seeds: seedsOf(priv) }
  if (priv.ec) return { ec: priv.ec, seeds: seedsOf(priv) }
  return { ec: priv, seeds: [] } // a bare CryptoKey: classical only
}

/** Two copies of ONE key (same P-256 key) that may disagree on their ML-KEM seed — two devices of an account upgraded it at the
 *  same moment, or one has not upgraded → the copy every device converges to, whichever order they meet in: the one whose ML-KEM
 *  PUBLIC key orders first wins (pqLower — the rule a device also applies to the key published in a directory, which it can compare
 *  without the seed); the other seed is kept in `mlkdPrev` so a box already sealed to it still opens.
 *  → { publicJwk, privateJwk, changed } (changed: the result differs from `local`). Different P-256 keys → local, unchanged. */
export function mergePqKey(local, remote) {
  const same = (a, b) => a && b && a.x === b.x && a.y === b.y && a.d === b.d
  if (!local) return { publicJwk: remote && remote.publicJwk, privateJwk: remote && remote.privateJwk, changed: false }
  const keep = { publicJwk: local.publicJwk, privateJwk: local.privateJwk, changed: false }
  if (!remote || !same(local.privateJwk, remote.privateJwk)) return keep
  const lp = local.privateJwk, rp = remote.privateJwk
  const all = [...new Set([...seedsOf(lp), ...seedsOf(rp)])]
  if (!all.length) return keep
  const cands = [lp.mlkd, rp.mlkd].filter(isStr).map((s) => ({ s, mlk: mlkPublicOf({ mlkd: s }) })).filter((c) => c.mlk)
  if (!cands.length) return keep
  const win = cands.reduce((a, c) => (pqLower(c.mlk, a.mlk) ? c : a)).s
  const prev = all.filter((s) => s !== win).sort().slice(0, MLKD_PREV_MAX) // sorted: every device keeps the same list, whatever order they met in (review 12-04)
  const { mlk: _m, ...ecPub } = local.publicJwk || {}
  const pub = { ...ecPub, mlk: mlkPublicOf({ mlkd: win }) }
  const { mlkd: _a, mlkdPrev: _b, ...ecPriv } = lp
  const privateJwk = { ...ecPriv, mlkd: win, ...(prev.length ? { mlkdPrev: prev } : {}) }
  const changed = JSON.stringify(privateJwk) !== JSON.stringify(lp) || JSON.stringify(pub) !== JSON.stringify(local.publicJwk)
  return { publicJwk: pub, privateJwk, changed }
}

// ── Durable keys, phase 2 (docs/pq-remaining-plan.md): the pieces every stored key shares ─────────────────────────────────
// A durable key is copied FIELD BY FIELD into records, backups and requests ({ x, y } for its public half, { kty, crv, x, y, d } for its
// private half). Those copies dropped the ML-KEM half; these keep it — and never ADD one: a key gains it only through pqUpgradePair,
// with the switch on. The key's identity stays its P-256 point (`x.y`), whatever its ML-KEM half.
const seedOk = (s) => { try { return isStr(s) && ub64(s).length === MLKEM_SEED_BYTES } catch { return false } }
/** A PUBLIC key copied field by field → { x, y } plus its ML-KEM key when it carries a usable one; null when it is not a P-256 point. */
export function pubKeep(p) {
  if (!p || typeof p !== 'object' || !isStr(p.x) || !isStr(p.y)) return null
  return { x: p.x, y: p.y, ...(hasMlkem(p) ? { mlk: p.mlk } : {}) }
}
/** A PRIVATE P-256 jwk copied field by field → { kty, crv, x, y, d } plus its ML-KEM seeds (`mlkd`, `mlkdPrev`); null without `d`.
 *  `extra` (e.g. { ext: true }) is added as given. */
export function privKeep(k, extra = {}) {
  if (!k || typeof k !== 'object' || !isStr(k.d)) return null
  const prev = Array.isArray(k.mlkdPrev) ? k.mlkdPrev.filter(seedOk).slice(0, MLKD_PREV_MAX) : []
  return { kty: 'EC', crv: 'P-256', x: k.x, y: k.y, d: k.d, ...extra, ...(seedOk(k.mlkd) ? { mlkd: k.mlkd } : {}), ...(prev.length ? { mlkdPrev: prev } : {}) }
}
/** A stored key pair, upgraded ONCE: with the switch on and no ML-KEM half, the same P-256 key gains one (withMlkem). A private half
 *  that already has a seed while its public copy lost `mlk` gets it back (re-derived — never a new seed). Off: unchanged.
 *  → { publicJwk, privateJwk, changed }. The caller SAVES a changed pair before it publishes anything (pqPublic). */
export function pqUpgradePair({ publicJwk, privateJwk } = {}) {
  const same = { publicJwk, privateJwk, changed: false }
  if (!publicJwk || !privateJwk) return same
  if (seedOk(privateJwk.mlkd)) {
    const mlk = mlkPublicOf(privateJwk)
    return mlk && publicJwk.mlk !== mlk ? { publicJwk: { ...publicJwk, mlk }, privateJwk, changed: true } : same
  }
  if (!pqWriteOn() || hasMlkem(publicJwk)) return same
  return { ...withMlkem({ publicJwk, privateJwk }), changed: true }
}
/** The public key a device may SEND for a durable key: its ML-KEM half only once `confirmed` — the half has reached the copies the
 *  account keeps elsewhere (read back from its sync, or its backup saved). Before that the classical key: a half whose seed lived on
 *  one device alone would name a key nobody holds if that device were lost (review 12-04, HIGH 1). */
export function pqPublic(pub, confirmed) {
  const p = pubKeep(pub)
  if (!p || !p.mlk || confirmed) return p
  const { mlk: _m, ...classical } = p
  return classical
}
/** True when a copy that came back over the account's own sync (`remotePriv`) carries the seed this device holds (`localPriv`):
 *  the half has left this device. */
export const pqConfirmedBy = (localPriv, remotePriv) => !!(localPriv && remotePriv && seedOk(localPriv.mlkd) && localPriv.mlkd === remotePriv.mlkd)

async function ecdhBits(priv, pubJwk) {
  const privKey = priv && priv.kty ? await crypto.subtle.importKey('jwk', priv, EC, false, ['deriveBits']) : priv
  const pub = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: pubJwk.x, y: pubJwk.y }, EC, false, [])
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: pub }, privKey, 256))
}

async function hybridKey(ecdhSecret, kemSecret, epk, kc) {
  const epkRaw = concat(Uint8Array.of(4), ub64(epk.x), ub64(epk.y))
  const ikm = await crypto.subtle.importKey('raw', concat(kemSecret, ecdhSecret), 'HKDF', false, ['deriveKey'])
  const transcript = new Uint8Array(await crypto.subtle.digest('SHA-256', concat(epkRaw, kc))) // hashed: HKDF's info is capped at 1,024 bytes in Node, kc alone is 1,088
  const info = concat(INFO, Uint8Array.of(0), transcript)
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info }, ikm, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}

/** Seal a string to a PUBLIC jwk that carries `mlk` → a hybrid box. Throws when the key has no usable ML-KEM key
 *  (a caller that wants "hybrid if possible" asks hasMlkem first). Encrypt-only. Works whether or not the switch is on:
 *  the switch decides what sealTo CHOOSES, not what this function may do. */
export async function sealHybrid(plaintext, recipientPublicJwk) {
  if (!hasMlkem(recipientPublicJwk)) throw new Error('sealHybrid needs a recipient key with an ML-KEM key (mlk)')
  const { cipherText, sharedSecret } = ml_kem768.encapsulate(ub64(recipientPublicJwk.mlk))
  const eph = await crypto.subtle.generateKey(EC, true, ['deriveBits'])
  const epkJwk = await crypto.subtle.exportKey('jwk', eph.publicKey)
  const epk = { x: epkJwk.x, y: epkJwk.y }
  const ecdh = await ecdhBits(eph.privateKey, recipientPublicJwk)
  const key = await hybridKey(ecdh, sharedSecret, epk, cipherText)
  sharedSecret.fill(0); ecdh.fill(0)
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(String(plaintext))))
  return { v: 1, alg: HBOX_ALG, epk, kc: b64(cipherText), iv: b64(iv), ct: b64(ct) }
}

/** Open a hybrid box → plaintext string, or null (no ML-KEM seed, wrong key, tamper, malformed). Never throws. */
export async function openHybrid(box, recipientPrivate) {
  if (!isHybridBox(box)) return null
  const { ec, seeds } = privParts(recipientPrivate)
  if (!ec || !seeds.length) return null
  let kc, ecdh
  try {
    kc = ub64(box.kc)
    if (kc.length !== MLKEM_CT_BYTES) return null
    ecdh = await ecdhBits(ec, box.epk)
  } catch { return null }
  for (const s of seeds) { // the current seed, then any this key replaced (mergePqKey)
    try {
      const seed = ub64(s)
      if (seed.length !== MLKEM_SEED_BYTES) continue
      const { secretKey } = ml_kem768.keygen(seed)
      const kem = ml_kem768.decapsulate(kc, secretKey) // a wrong or altered kc yields a pseudo-random secret (implicit rejection) → GCM fails below
      secretKey.fill(0)
      const key = await hybridKey(ecdh, kem, box.epk, kc)
      kem.fill(0)
      const pt = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: ub64(box.iv) }, key, ub64(box.ct)))
      ecdh.fill(0)
      return dec.decode(pt)
    } catch { /* the next seed */ }
  }
  ecdh.fill(0)
  return null
}
