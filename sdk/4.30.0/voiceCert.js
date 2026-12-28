// voiceCert.js — the press-to-talk certificate on a dictated message (docs/turn-certificates.md § Press-to-talk).
//
// op:'stt' answers with { v3: { cert, bundleGz } }: Witbitz verified inference.tinfoil.sh's attestation (AMD root, the
// Sigstore-signed release, the TLS key) before it issued the key. A message the member dictated carries `voice` with
// that certificate. The raw evidence (`bundleGz`, ~52 KB: Tinfoil's V3 attestation document) rides only the FIRST dictated message per
// room per TLS KEY it proves — each document answers a fresh nonce, so two of them always differ, but the key is the same until
// Tinfoil's enclave restarts. The room keeps one proof per key rather than one per message; this device remembers which it sent.

const SENT_KEY = 'wbVoiceBundles'
const MAX_ROOMS = 200

function sentMap() {
  try { const m = JSON.parse(localStorage.getItem(SENT_KEY) || '{}'); return m && typeof m === 'object' ? m : {} } catch { return {} }
}

/** The proof in an op:'stt' answer → { cert, bundleGz } or null. Only the V3 one: the answer's own `cert` / `bundleGz` are for older apps. */
export const voiceProof = (r) => (r && r.v3 && r.v3.cert && r.v3.cert.bundle && r.v3.cert.tls ? { cert: r.v3.cert, bundleGz: r.v3.bundleGz } : null)

/** The `voice` field for a message about to be sent. `stt` = the op:'stt' answer the dictation used. */
export function voicePayload(room, stt) {
  const p = voiceProof(stt)
  if (!p) return null
  const m = sentMap()
  const had = Array.isArray(m[room]) && m[room].includes(p.cert.tls)
  if (!had) {
    m[room] = [...(Array.isArray(m[room]) ? m[room] : []), p.cert.tls].slice(-8)
    const rooms = Object.keys(m)
    for (const r of rooms.slice(0, Math.max(0, rooms.length - MAX_ROOMS))) delete m[r]
    try { localStorage.setItem(SENT_KEY, JSON.stringify(m)) } catch { /* the bundle simply rides again next time */ }
  }
  return { model: stt.model || undefined, cert: p.cert, ...(!had && p.bundleGz ? { bundleGz: p.bundleGz } : {}) }
}

const short = (h) => String(h || '').slice(0, 12)
const when = (iso) => { try { return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) } catch { return String(iso || '') } }

// What served the endpoint, and what Certificate Transparency says could have (agent/sttAudit.mjs).
function auditLine(a) {
  if (!a || !a.live) return []
  const live = `${a.live.addresses === 1 ? 'Its one live address serves' : `All ${a.live.addresses} live addresses serve`} the attested key`
  const ct = !a.ct || a.ct.error ? 'Certificate Transparency could not be read' : `${a.ct.valid} valid certificates for the host: ${a.ct.recentVerified} of ${a.ct.recent} issued in the last day verified, ${a.ct.older} older not verifiable`
  return [`${live}. ${ct} (checked ${when(a.checkedAt)}).`]
}

/** Readable lines for the long-press sheet. */
export function describeVoice(entry) {
  const v = entry && entry.voice
  if (!v || !v.cert) return []
  const c = v.cert
  return [
    '🎙 Dictated. Speech-to-text ran in Tinfoil’s confidential enclave' + (v.model ? ` (${v.model})` : '') + '.',
    `Verified by Witbitz before the key was issued, ${when(c.verifiedAt)}: ${c.host} runs ${c.repo}${c.release ? ' ' + c.release : ''} on AMD SEV-SNP.`,
    `Measurement ${short(c.measurement)}… · TLS key ${short(c.tls)}… · evidence ${short(c.bundle)}…`,
    ...auditLine(c.audit),
  ]
}
