// voiceAttest.js — THE PAGE CHECKS THE VOICE SERVICE ITSELF before it uses a press-to-talk or Play aloud key (docs/stt-cloud.md,
// 2026-10-17). op:'stt' / op:'tts' (agent/sttKey.mjs) mint the key only after the Lambda verified inference.tinfoil.sh's
// attestation, and the answer carries that evidence: `v3.bundleGz` (gzipped: Tinfoil's V3 attestation document — AMD's SEV-SNP
// report over a random nonce, the Sigstore-signed release, approvals no older than seven days, the enclave's TLS key) and the
// certificate made from it (`v3.cert`). The page used to take the Lambda's word. Now it verifies the evidence itself with Tinfoil's
// verifier (tinfoilVerifier.js, offline: AMD's root, Sigstore's trust root and Tinfoil's approval keys are compiled in; no network),
// against the REPO pinned here, and uses the key only when the evidence holds, is the certificate's own (same sha256) and names the
// certificate's TLS key. Fail closed: no microphone and no text to an endpoint the page could not check.
// (The answer's own `cert` / `bundleGz` are the format before V3, for apps installed before 2026-12-22; this page never reads them.)
// Honest scope (docs/turn-certificates.md): the document proves which code holds which TLS key; it does not name the host. The Lambda
// compares that key with the one the host serves (agent/sttAudit.mjs). A browser cannot pin its own websocket's TLS key, so the
// connection itself is ordinary TLS to that host; what this adds is that the PAGE, not only our server, saw the proof.
export const VOICE_HOST = 'inference.tinfoil.sh'
export const VOICE_REPO = 'tinfoilsh/confidential-model-router'

const HEX64 = /^[0-9a-f]{64}$/
const PROOF_MAX = 1_000_000 // unzipped; the document is ~90 KB
const refuse = (why) => Object.assign(new Error('the voice service did not prove what it runs (' + why + ') — not used'), { code: 'voice_unattested' })
let _verifier = null
const loadTinfoilVerifier = () => (_verifier = _verifier || import('./tinfoilVerifier.js').catch((e) => { _verifier = null; throw e }))
// WHEN the evidence is judged: its approvals are refused when they look more than five minutes in the future, so a device whose clock is
// a little slow would lose voice right after Tinfoil renews them. The server's time stands in while it is within a day of ours — a
// server that lies about it can stretch the seven days to eight, no further.
const DAY = 86400_000
function judgedAt (c, now) { const s = Date.parse(c.verifiedAt); return Number.isFinite(s) && Math.abs(s - now) <= DAY ? Math.max(s, now) : now }
const _verified = new Map() // evidence sha256 → { tls, until }: what it proved, and when that stops holding (this page's lifetime)

async function gunzipText (b64) {
  const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
  const rd = new Response(bin).body.pipeThrough(new DecompressionStream('gzip')).getReader()
  const parts = []; let n = 0
  for (;;) { // bounded while it unzips: a small answer must not become a huge one
    const { done, value } = await rd.read(); if (done) break
    n += value.length; if (n > PROOF_MAX) { rd.cancel().catch(() => {}); throw new Error('the evidence is too large') }
    parts.push(value)
  }
  return new Blob(parts).text()
}
async function sha256hex (text) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
  return [...d].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** Check a speech key's evidence. → the certificate, or throws { code: 'voice_unattested' }. */
export async function checkSpeechKey (k, { loadVerifier = loadTinfoilVerifier, cache = _verified, now = Date.now } = {}) {
  const p = k && k.v3, c = p && p.cert
  if (!c || typeof p.bundleGz !== 'string' || !p.bundleGz) throw refuse('no proof came with the key')
  if (c.host !== VOICE_HOST || c.repo !== VOICE_REPO) throw refuse('the certificate is for another service')
  const tls = String(c.tls || '').toLowerCase(), sum = String(c.bundle || '').toLowerCase()
  if (!HEX64.test(tls) || !HEX64.test(sum)) throw refuse('the certificate is incomplete')
  const seen = cache.get(sum)
  if (seen && seen.tls === tls && now() < seen.until) return c
  let text, nonce
  try {
    text = await gunzipText(p.bundleGz)
    if (await sha256hex(text) !== sum) throw new Error('the evidence is not the certificate\'s')
    nonce = JSON.parse(text).challenge.nonce
    if (!HEX64.test(nonce)) throw new Error('unreadable evidence')
  } catch (e) { throw refuse(String((e && e.message) || 'unreadable evidence')) }
  let facts
  try {
    const { Verifier, fromHex } = await loadVerifier()
    facts = (await (await Verifier.create()).verifyV3At(new TextEncoder().encode(text), fromHex(nonce), { repo: VOICE_REPO }, new Date(judgedAt(c, now())))).verifiedFacts
  } catch { throw refuse('the evidence does not verify') }
  if (String((facts && facts.tlsPublicKeyFP) || '').toLowerCase() !== tls) throw refuse('the evidence names another TLS key')
  cache.set(sum, { tls, until: facts.freshnessExpiresAt ? +new Date(facts.freshnessExpiresAt) : now() + 3600_000 })
  return c
}
