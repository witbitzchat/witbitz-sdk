// sealShare.js — seal a bundle to an enclave's attested ECDH P-384 share key: the scheme the Sentinel's crypto.go
// `openShare` and the cloud computer's vm/crypto.go undo. One ephemeral P-384 key, ECDH → HKDF-SHA-256 (salt = the
// attest nonce, info "witbitz-cc share v1") → AES-GCM-256 with the nonce as AAD. Shared by codeCloud.js (a cloud
// computer's grant) and connections.js (a standing connection), so the wire has exactly one page-side writer.
//
// POST-QUANTUM (docs/TODO.md § 6, part 4): an enclave whose boot also holds an ML-KEM-768 key answers its attestation with that
// key (`mlk`) and a SECOND document over the same nonce and user_data, naming SHA-256("witbitz-mlkem-v1" ‖ 0 ‖ len(spki) ‖ spki ‖
// mlk). The site that verified the first document checks the second with shareMlkOf and records the key against the imported
// P-384 key (pairShareMlk); sealTo then seals the HYBRID: HKDF input ML-KEM secret ‖ ECDH secret, info "witbitz-cc share v2|" ‖
// SHA-256(epk ‖ kc), and the result carries `kc`. Without a recorded key: v1, exactly as before.
import { ml_kem768 } from './noble-mlkem.js'

const enc = new TextEncoder()
const b64 = (u8) => btoa(String.fromCharCode(...new Uint8Array(u8)))
const unb64 = (s) => Uint8Array.from(atob(String(s || '')), (c) => c.charCodeAt(0))
const MLKEM_PUBLIC_BYTES = 1184

// The verified ML-KEM keys, by the P-384 key they were attested beside. On the realm, not the module: this file is imported under
// more than one address (with and without ?v=), and each copy would otherwise keep its own map.
const MLK = (globalThis.__wbShareMlk = globalThis.__wbShareMlk || new WeakMap())
/** Record the verified ML-KEM key (bytes or base64) for an imported share key; returns the key. Nothing to record → unchanged. */
export function pairShareMlk(key, mlk) {
  const m = typeof mlk === 'string' ? unb64(mlk) : mlk
  if (key && m && m.length === MLKEM_PUBLIC_BYTES) MLK.set(key, m)
  return key
}
/** The ML-KEM key recorded for a share key, or null. */
export const shareMlkFor = (key) => (key && MLK.get(key)) || null

const sameMeasurement = (a, b) => {
  const ka = Object.keys(a || {}), kb = Object.keys(b || {})
  return ka.length > 0 && ka.length === kb.length && ka.every((k) => a[k] === b[k])
}
const sameBytes = (a, b) => !!(a && b) && a.length === b.length && a.every((x, i) => x === b[i])
const toBytes = (v) => (v instanceof Uint8Array ? v : v ? new Uint8Array(v) : new Uint8Array(0))

/** The ML-KEM key an attest answer carries, checked: `answer.mlk` + `answer.mlkDoc`; `doc` the first document, ALREADY verified;
 *  `verify(bytes)` → the second document verified the same way (the same root, nonce and freshness, PCR0 = the first's). Believed
 *  only when the second document measures exactly as the first, carries the same user_data and names the binding.
 *  → the key's bytes, or null. THROWS when the first document's user_data says `pq` (this boot has one) and no valid key came —
 *  a relay that drops it would otherwise turn every seal classical, unnoticed (as enclaveRoute.js does for the turn enclave). */
export async function shareMlkOf({ answer, doc, verify }) {
  let said = null
  try { said = JSON.parse(new TextDecoder().decode(toBytes(doc && doc.userData))) } catch { said = null }
  const promised = !!(said && said.pq === '1')
  let mlk = null
  try {
    if (answer && typeof answer.mlk === 'string' && typeof answer.mlkDoc === 'string' && typeof verify === 'function') {
      const raw = unb64(answer.mlk)
      const d2 = raw.length === MLKEM_PUBLIC_BYTES ? await verify(unb64(answer.mlkDoc)) : null
      if (d2 && sameMeasurement(doc.pcrs, d2.pcrs) && sameBytes(toBytes(doc.userData), toBytes(d2.userData))) {
        const spki = toBytes(doc.publicKey)
        const want = new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array([...enc.encode('witbitz-mlkem-v1\0'), spki.length >> 8, spki.length & 255, ...spki, ...raw])))
        if (sameBytes(toBytes(d2.publicKey), want)) mlk = raw
      }
    }
  } catch { mlk = null }
  if (!mlk && promised) throw new Error('the enclave promises a post-quantum key and none was attested')
  return mlk
}

/** @returns {{ epk: string, iv: string, ct: string, nonce: string, kc?: string }} — all standard base64; `kc` when hybrid */
export async function sealTo(enclaveKey, nonce, bundle) {
  const eph = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-384' }, true, ['deriveBits'])
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: enclaveKey }, eph.privateKey, 384))
  const epk = new Uint8Array(await crypto.subtle.exportKey('raw', eph.publicKey))
  const mlk = shareMlkFor(enclaveKey)
  let key, kc = null
  if (mlk) {
    const { cipherText, sharedSecret } = ml_kem768.encapsulate(mlk)
    kc = cipherText
    const both = new Uint8Array([...sharedSecret, ...shared])
    sharedSecret.fill(0)
    const th = new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array([...epk, ...kc])))
    const hk = await crypto.subtle.importKey('raw', both, 'HKDF', false, ['deriveKey']).finally(() => both.fill(0))
    key = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: nonce, info: new Uint8Array([...enc.encode('witbitz-cc share v2|'), ...th]) }, hk, { name: 'AES-GCM', length: 256 }, false, ['encrypt'])
  } else {
    const hk = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey'])
    key = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: nonce, info: enc.encode('witbitz-cc share v1') }, hk, { name: 'AES-GCM', length: 256 }, false, ['encrypt'])
  }
  shared.fill(0)
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: nonce }, key, enc.encode(JSON.stringify(bundle))))
  return { epk: b64(epk), iv: b64(iv), ct: b64(ct), nonce: b64(nonce), ...(kc ? { kc: b64(kc) } : {}) }
}
