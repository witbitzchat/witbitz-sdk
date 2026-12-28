// linkPreview.js — LINK PREVIEWS on the device (docs/link-previews.md; the owner, 2026-12-21: "Should we have a link preview?" →
// "Yes. Build it."). A link in a message shows the page's title, a short description and a picture. The preview is made ONCE, by
// the sender's device asking the tools enclave: the link goes sealed to the enclave's ATTESTED key through the Space server
// (op:'linkpreview', which sees ciphertext only), the enclave fetches the page and answers — sealed to this device's one-time key
// — with a STATEMENT (the address, where it ended, the title, the description, the site's name, the picture's hash), the
// hardware's attestation whose nonce is sha256(statement), and the picture as one JPEG the enclave encoded itself.
//
// Nobody who receives the message fetches anything. Their device checks the preview BEFORE it draws it: the attestation names an
// accepted tools-enclave build and the link reader (register 22), the statement's address is a link in THAT message, and the
// picture hashes to what the statement names. Anything else is drawn as the bare link card. So a sender cannot put a bank's name
// and logo on another site's link.
//
//   linksIn(text)                                         → the https links of a message's words (none from inside code)
//   makePreview(url, { client, idToken })                 → { statement, att, st, image?: { w, h, bytes } }       (the sender)
//   verifyPreview({ statement, att }, { text, imageBytes }) → { ok, why, st }                                     (every reader)
//   previewForMessage(made)                               → what a message carries: { statement, att, image?: { w, h, b64 } }
//
// No DOM here: the app's composer and card are linkPreviewRoom.js; the SDK uses this file as it is.
import { sealTo, openBox, genRecipientKey } from './e2ee.js'
import { verifyAttestation } from './nitroVerify.js'
import { LINK_PREVIEW_PINS } from './linkPreviewPins.js'
import { sealHybrid, pubKeep } from './pqBox.js' // unstamped, as e2ee.js imports it: one copy (post-quantum)
import { shareMlkOf } from './sealShare.js' // the enclave's ML-KEM key, checked against its second document
import { checkToolPaired } from './followImage.js' // the pins two at a time, then an image released since, by its release log

export const LINK_USER_DATA = 'witbitz-link-preview-v1' // infra/tools-enclave/app/linkjob.go linkUserData
export const LINK_REGISTER = 22 // infra/tools-enclave/build-blobs.sh PCR_link_meta
export const LINK_URL_MAX = 2000 // linkjob.go linkURLMax
export const LINK_TITLE_MAX = 200, LINK_DESC_MAX = 300, LINK_SITE_MAX = 80 // agent/linkMeta.mjs — a statement that says more is not one of ours
export const LINK_IMAGE_MAX = 400 * 1024 // one JPEG, longest edge 640: far under this; more is not what the enclave makes

const enc = new TextEncoder()
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
const sha256 = async (bytes) => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
const stdB64 = (bytes) => { let s = ''; const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes); for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s) }
const fromStdB64 = (s) => Uint8Array.from(atob(String(s || '')), (c) => c.charCodeAt(0))
const pinsOf = (pins) => { const p = pins || LINK_PREVIEW_PINS || {}; return { pcr0: Array.isArray(p.pcr0) ? p.pcr0 : [], register: Array.isArray(p.register) ? p.register : [] } }

// ── which links ───────────────────────────────────────────────────────────────────────────────────────────────────────
// The same reading of a message's words as its link cards (cards.js previewUrls — held equal by linkPreview.test): not from
// inside code, trailing punctuation trimmed, each once. Only https, no user name or password, at most LINK_URL_MAX characters.
const CODE = /```[\s\S]*?```|`[^`\n]+`/g
export function linksIn (text) {
  const prose = String(text || '').replace(CODE, ' ')
  return (prose.match(/https?:\/\/[^\s<]+/g) || []).map((u) => u.replace(/[.,;:!?)\]}'">]+$/, '')).filter((v, i, a) => a.indexOf(v) === i).filter(previewable)
}
/** May this address be asked about at all? — the enclave checks again (and each redirect); this only saves a request. */
export function previewable (url) {
  if (typeof url !== 'string' || url.length > LINK_URL_MAX) return false
  let u; try { u = new URL(url) } catch { return false }
  return u.protocol === 'https:' && !u.username && !u.password && !u.port && u.hostname.includes('.') && !/^[\d.]+$/.test(u.hostname) && !u.hostname.includes(':')
}
/** The link a message's preview is for: its first. */
export const firstLink = (text) => linksIn(text)[0] || ''

// ── reading ───────────────────────────────────────────────────────────────────────────────────────────────────────────
// lengths in CHARACTERS (code points), as the enclave bounds them (linkjob.go boundText counts runes): a title of emoji or of
// characters outside the basic plane is two UTF-16 units each, and must not be refused for it
const str = (v, max) => typeof v === 'string' && v.length <= max * 2 && (v.length <= max || Array.from(v).length <= max)
function statementOf (statement) {
  let st; try { st = JSON.parse(statement) } catch { return null }
  if (!st || typeof st !== 'object' || st.v !== 1 || st.tool !== 'link_meta' || st.kind !== 'link') return null
  if (!str(st.url, LINK_URL_MAX) || !st.url || !str(st.final, LINK_URL_MAX) || !str(st.title, LINK_TITLE_MAX) || !str(st.desc, LINK_DESC_MAX) || !str(st.site, LINK_SITE_MAX)) return null
  if (st.image !== null && !(st.image && typeof st.image === 'object' && Number.isInteger(st.image.w) && Number.isInteger(st.image.h) && st.image.w > 0 && st.image.h > 0 && /^[0-9a-f]{64}$/.test(String(st.image.sha256)))) return null
  return st
}

// One verified attestation per EXACT (statement, attestation) pair: a Space redrawn, a message scrolled back to, an echo then its
// stored entry. ⛔ The memo's key is a hash of BOTH whole strings. It was once the statement's LENGTH and the attestation (found by
// the security review of 2026-12-21, before any release): a forged statement of the same length then rode a genuine attestation
// past the nonce check — the whole point of the check. Only a PASS is remembered: a failure (the release log unreachable, a clock
// that is off) is tried again the next time the message is drawn.
const _seen = new Map() // key → { at } (the document's own time)
const _trust = new WeakMap(); let _trustN = 0
const trustId = (o) => { if (o === undefined) return 'u'; if (o === null) return 'n'; if (typeof o !== 'object' && typeof o !== 'function') return 'v'; if (!_trust.has(o)) _trust.set(o, ++_trustN); return 'o' + _trust.get(o) }
const SEEN_MAX = 300
async function attested (statement, att, { pins, root, follow }) {
  // …and of WHOSE trust said yes: a pass under one set of pins, root or release log is never an answer under another
  const key = hex(await sha256(enc.encode(statement.length + '\n' + statement + '\n' + att))) + '|' + trustId(pins) + trustId(root) + trustId(follow)
  if (key && _seen.has(key)) return { why: '', at: _seen.get(key).at }
  try {
    const nonce = await sha256(enc.encode(statement))
    const doc = await checkToolPaired((p0, reg) => verifyAttestation(fromStdB64(att), { root, nonce, expectedPCRs: { 0: p0, [LINK_REGISTER]: reg }, atDocTime: true }), pinsOf(pins), LINK_REGISTER, follow === undefined ? {} : { follow })
    if (!doc.userData || new TextDecoder().decode(doc.userData) !== LINK_USER_DATA) return { why: 'not a link-preview attestation' }
    const at = Number(doc.timestamp)
    if (key) { if (_seen.size >= SEEN_MAX) _seen.delete(_seen.keys().next().value); _seen.set(key, { at }) }
    if (_passed.size >= SEEN_MAX) _passed.delete(_passed.keys().next().value)
    _passed.set(passedKey(statement, att, { pins, root, follow }), at) // verifiedNow: the same pair, under the same trust
    return { why: '', at }
  } catch (e) { return { why: String((e && e.message) || e).split('\n')[0] || 'the attestation does not verify' } }
}

/** A preview as a message carries it → { ok, why, st }. `text` (when given): the message's words — the statement's address must
 *  be one of its links. `imageBytes` (when given) must hash to the statement's picture. `at` (when given): when the message was
 *  sent, by the server's clock — the preview must have been made in the day before it (PREVIEW_MAX_AGE_MS), by the hardware's
 *  own signed time: an old preview of a page that has since changed hands cannot be put on a new message. Checked as of the
 *  document's OWN time (a stored preview outlives the ~3-hour Nitro leaf, as a safe copy does). Never throws. */
export const PREVIEW_MAX_AGE_MS = 24 * 3600_000 // a device keeps a made preview ten minutes; a held message may go out later
export const PREVIEW_AHEAD_MS = 10 * 60_000 // clocks: the enclave's host and the Space server need not agree to the second
// what needs no key and no waiting: the statement is one of ours, about a link that gets a preview, and that link is in the words
function statementFor (statement, att, text) {
  if (typeof statement !== 'string' || typeof att !== 'string' || !statement || !att) return { why: 'no statement' }
  const st = statementOf(statement)
  if (!st) return { why: 'not a link-preview statement' }
  if (!previewable(st.url)) return { why: 'the statement is not about a link that gets a preview' }
  if (text !== undefined && !linksIn(text).includes(st.url)) return { why: 'the preview is of a link that is not in this message' }
  return { st }
}
function timeFits (made, at) {
  if (!(Number.isFinite(at) && at > 0)) return ''
  if (!Number.isFinite(made)) return 'the attestation carries no time'
  if (made < at - PREVIEW_MAX_AGE_MS) return 'the preview was made long before this message'
  if (made > at + PREVIEW_AHEAD_MS) return 'the preview was made after this message'
  return ''
}

/** WITHOUT WAITING: a preview whose exact statement and attestation THIS page already verified (under the app's own trust) →
 *  { ok, why, st }; one it has not verified yet → null (ask verifyPreview). The checks that belong to the MESSAGE — the link is
 *  in its words, it was made within a day of it — are made again here, for this message. It exists so a Space drawn again (a
 *  return to it, a redraw) puts the card in with the message, not a moment later: a card that arrives after the paint grows the
 *  page under a reader whose place was just restored (the owner's recording, 2026-12-21). */
const _passed = new Map() // statement + NUL + attestation, both whole, + whose trust → the document's own time
const passedKey = (statement, att, { pins, root, follow }) => statement + '\u0000' + att + '\u0000' + trustId(pins) + trustId(root) + trustId(follow)
export function verifiedNow (preview, opts) {
  const { statement, att } = preview || {}, { text, at, pins, root, follow } = opts || {}
  const s = statementFor(statement, att, text)
  if (!s.st) return { ok: false, why: s.why }
  const made = _passed.get(passedKey(statement, att, { pins, root, follow }))
  if (made === undefined) return null
  const why = timeFits(made, at)
  return why ? { ok: false, why } : { ok: true, why: '', st: s.st }
}

export async function verifyPreview (preview, opts) {
  const { statement, att } = preview || {}, { text, imageBytes, at, pins, root, follow } = opts || {}
  const s = statementFor(statement, att, text)
  if (!s.st) return { ok: false, why: s.why }
  const st = s.st
  const a = await attested(statement, att, { pins, root, follow })
  if (a.why) return { ok: false, why: a.why }
  { const why = timeFits(a.at, at); if (why) return { ok: false, why } }
  if (imageBytes) {
    if (!st.image) return { ok: false, why: 'the statement names no picture' }
    if (imageBytes.length > LINK_IMAGE_MAX || hex(await sha256(imageBytes)) !== st.image.sha256) return { ok: false, why: 'the picture is not the one the enclave made' }
  }
  return { ok: true, why: '', st }
}

// ── making ────────────────────────────────────────────────────────────────────────────────────────────────────────────
// The enclave's front key, from a FRESH attestation for our nonce (its image + the link reader's register) → its public JWK.
// The same steps as safeMedia.js frontKey, for the other door. Kept a few minutes: a boot's key does not change, and a preview
// asked for with a key the enclave no longer has simply fails to open and is asked again with a fresh one.
const KEY_KEEP_MS = 4 * 60_000
const _keys = new WeakMap() // client → { at, key }
async function frontKey (client, idToken, { pins, root, now, fresh = false } = {}) {
  const t = typeof now === 'number' ? now : Date.now()
  const kept = !fresh && !pins && !root ? _keys.get(client) : null
  if (kept && t - kept.at < KEY_KEEP_MS) return kept.key
  const nonce = crypto.getRandomValues(new Uint8Array(32))
  const r = await client.linkPreview(idToken, { step: 'attest', nonce: hex(nonce) })
  if (!r || r.status !== 200 || typeof r.cose !== 'string') throw unavailable((r && (r.reason || r.error)) || 'the link-preview enclave did not answer', r && r.status)
  let doc
  try { doc = await checkToolPaired((p0, reg) => verifyAttestation(fromStdB64(r.cose), { root, nonce, expectedPCRs: { 0: p0, [LINK_REGISTER]: reg }, maxAgeMs: 5 * 60_000, ...(now ? { now } : {}) }), pinsOf(pins), LINK_REGISTER) } catch (e) { throw unavailable(String((e && e.message) || e).split('\n')[0]) }
  if (!doc.publicKey) throw unavailable('the enclave named no key')
  const k = await crypto.subtle.importKey('spki', doc.publicKey, { name: 'ECDH', namedCurve: 'P-256' }, true, [])
  const jwk = await crypto.subtle.exportKey('jwk', k)
  const same = { 0: String(doc.pcrs[0]), [LINK_REGISTER]: String(doc.pcrs[LINK_REGISTER]) }
  const mlk = await shareMlkOf({ answer: r, doc, verify: (d2) => verifyAttestation(d2, { root, nonce, expectedPCRs: same, maxAgeMs: 5 * 60_000, ...(now ? { now } : {}) }) })
  const b64u = (u8) => btoa(String.fromCharCode(...u8)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  const key = { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, ...(mlk ? { mlk: b64u(mlk) } : {}) }
  if (!pins && !root) _keys.set(client, { at: t, key })
  return key
}
/** An error that means "previews cannot be made right now" (no such enclave build, the server does not know the op, signed
 *  out, over the hour's budget) — as against "this one link gives no preview". The composer backs off on the first kind. */
function unavailable (why, status) { const e = new Error(String(why || 'link previews are not available')); e.unavailable = true; if (status) e.status = status; return e }

/** Ask for one link's preview (the SENDING device) → { statement, att, st, image?: { w, h, bytes } } — verified here too, so a
 *  device never sends a preview the others would refuse. Throws with a reason; `e.unavailable` = do not ask again for a while. */
export async function makePreview (url, { client, idToken, pins, root, now } = {}) {
  if (!previewable(url)) throw new Error('only an https link gets a preview')
  if (!client || typeof client.linkPreview !== 'function') throw unavailable('this app cannot ask for link previews')
  if (!idToken) throw unavailable('a link preview needs a signed-in account')
  let lastErr = null
  for (const fresh of [false, true]) { // a kept key the enclave no longer has (it restarted): once more with a fresh one
    const to = await frontKey(client, idToken, { pins, root, now, fresh })
    const reply = await genRecipientKey({ pq: true }) // a ONE-TIME reply key, opened here alone
    const req = JSON.stringify({ v: 1, reply: to.mlk ? pubKeep(reply.publicJwk) : { x: reply.publicJwk.x, y: reply.publicJwk.y }, job: { kind: 'link', url } })
    const box = to.mlk ? await sealHybrid(req, to) : await sealTo(req, to)
    const r = await client.linkPreview(idToken, { step: 'make', box })
    if (!r || r.status !== 200 || !r.box) {
      const why = (r && (r.reason || r.error)) || 'the link-preview enclave did not answer'
      if (r && r.status === 400 && r.error === 'enclave_refused' && !fresh) { _keys.delete(client); lastErr = new Error(why); continue } // it could not open the box
      throw unavailable(why, r && r.status)
    }
    const plain = await openBox(r.box, reply.privateJwk)
    if (plain == null) throw new Error('the answer was not sealed to this device')
    let rep; try { rep = JSON.parse(plain) } catch { throw new Error('the answer is not readable') }
    if (!rep || rep.error) throw new Error((rep && rep.error) || 'no preview')
    const image = rep.image && typeof rep.image.jpeg === 'string' ? { w: rep.image.w, h: rep.image.h, bytes: fromStdB64(rep.image.jpeg) } : null
    const v = await verifyPreview({ statement: rep.statement, att: rep.att }, { text: url, imageBytes: image ? image.bytes : undefined, pins, root })
    if (!v.ok) throw new Error('the preview did not verify: ' + v.why)
    if (v.st.url !== url) throw new Error('the enclave answered for another link')
    if (!!v.st.image !== !!image) throw new Error('the picture and the statement do not agree')
    return { statement: rep.statement, att: rep.att, st: v.st, ...(image ? { image } : {}) }
  }
  throw lastErr || new Error('no preview')
}

/** What a message carries (agent/spaceHandlerCommon.mjs parsePreview): the statement and attestation as made, the picture inline
 *  — the server moves it out of line. */
export function previewForMessage (made) {
  if (!made || typeof made.statement !== 'string' || typeof made.att !== 'string') return null
  const im = made.image && made.image.bytes ? { w: made.image.w, h: made.image.h, b64: stdB64(made.image.bytes) } : null
  return { statement: made.statement, att: made.att, ...(im ? { image: im } : {}) }
}

/** A PRIVATE ASSISTANT'S COPY of a line (the lane's mirror; the owner, 2026-12-21: it carries the preview) → what the copy carries:
 *  the statement and attestation exactly as received (the member's device checks them in the lane as it does in the Space), and the
 *  picture as BYTES — the stored one is sealed to the shared Space's key and would not open in the lane; the lane's server stores
 *  them again under its own. `load(image)` → { b64 } reads the shared Space's picture. One that will not open crosses without its
 *  picture (the card is drawn without one) — never the shared Space's pointer, and never a reason the copy waits. */
export async function previewForCopy (pv, load) {
  if (!pv || typeof pv !== 'object' || typeof pv.statement !== 'string' || typeof pv.att !== 'string' || !pv.statement || !pv.att) return undefined
  const out = { statement: pv.statement, att: pv.att }
  const im = pv.image
  if (!im || typeof im !== 'object' || !Number.isInteger(im.w) || !Number.isInteger(im.h)) return out
  if (typeof im.b64 === 'string' && im.b64) return { ...out, image: { w: im.w, h: im.h, b64: im.b64 } }
  let r = null
  try { r = await load(im) } catch { r = null }
  return r && typeof r.b64 === 'string' && r.b64 ? { ...out, image: { w: im.w, h: im.h, b64: r.b64.replace(/^data:[^,]*;base64,/, '') } } : out
}

export { fromStdB64 as previewBytes }
