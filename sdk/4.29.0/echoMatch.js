// echoMatch.js — WHICH STORED ENTRY IS MY PENDING SEND (space.js: the instant local echo learns its id, its ✓ and this device's key
// from the entry the room gives back). It matched on the caption and the attachment COUNTS alone, so another member's earlier photo
// with the same caption — their email unknown here, so not ruled out as someone else — was taken for my send: theirs was never
// drawn, mine was marked stored, and their signing key was learned as mine (side sweep: room-attachment-receipt-matches-counts).
// Now the attachments' NAMES are part of the signature (the server stores each attachment's name as sent — agent/attachmentBlobs.mjs
// carries every field but the bytes), and an entry stored well before the send cannot be it.
export const ECHO_SKEW_MS = 10 * 60_000 // the server's clock against this device's: an entry older than the send by more than this is not it

// A SEND'S NONCE (`cn`, round 8): random, made per send here and kept by the server on the stored entry (= agent/asyncTurn.mjs SEND_NONCE)
export const SEND_NONCE_RE = /^[A-Za-z0-9_-]{8,32}$/
const validNonce = (s) => typeof s === 'string' && SEND_NONCE_RE.test(s)
// A receipt is local presentation state. Keep it off the entry, which can be exported, mirrored or quoted.
const confirmed = new WeakSet()
export function confirmLocalSend(entry, nonce) {
  if (entry?.id && entry.verified !== true && !entry.self && !entry.sys && validNonce(nonce) && entry.cn === nonce) confirmed.add(entry)
}
export const sentOnThisDevice = (entry) => confirmed.has(entry)

/** A fresh nonce for one send (16 url-safe characters). */
export function sendNonce() {
  const b = new Uint8Array(12); crypto.getRandomValues(b)
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

// the first 120 characters of each, as the server keeps them (agent/spaceHandlerCommon.mjs parseMedia, agent/asyncTurn.mjs
// sanitizeMedia): a longer name never matched its own stored copy (side sweep: room-photo-receipt-misses-truncated-filename)
export const NAME_KEPT = 120
const names = (m) => [...(Array.isArray(m && m.images) ? m.images : []), ...(Array.isArray(m && m.files) ? m.files : [])].map((a) => String((a && a.name) || '').slice(0, NAME_KEPT)).join('/')
/** The signature a send and its stored entry share: caption, how many photos and files, and their names. */
export const echoSig = (m) => `${String((m && m.text) || '').trim()}|${(Array.isArray(m && m.images) ? m.images : []).length}|${(Array.isArray(m && m.files) ? m.files : []).length}|${names(m)}`

// …and each attachment's BYTE SIZE where both sides know it (67bea680d recheck: an iPhone names every photo "image.jpg", so a peer's
// uncaptioned photo stored just before my send still matched): the stored entry keeps `size` (agent/attachmentBlobs.mjs — the
// decoded length), an inline one its `b64`, and the send its `b64`. null = not known here; it never decides.
const b64Bytes = (s) => { const t = String(s).replace(/^data:[^,]*,/, '').replace(/\s+/g, '').replace(/=+$/, ''); return Math.floor((t.length * 3) / 4) }
/** Each attachment's size in bytes (photos, then files), null where not known. */
export const echoSizes = (m) => [...(Array.isArray(m && m.images) ? m.images : []), ...(Array.isArray(m && m.files) ? m.files : [])]
  .map((a) => (a && Number.isFinite(a.size) ? a.size : a && typeof a.b64 === 'string' && a.b64 ? b64Bytes(a.b64) : null))

/** Is stored entry `e` (signature `sig`) the pending echo `p` ({ sig, at, sizes? } — or an older bare signature string)? */
export function echoMatches(p, e, sig) {
  if (sig == null || !p) return false
  // THE SEND'S OWN NONCE DECIDES where both carry one (round 8: two different uncaptioned photos can share a name AND a size): the
  // server stores the nonce a send carries on its entry, and gives every other member's entry one of its own (agent/asyncTurn.mjs `cn`).
  // …BEFORE the words (sync sweep 2026-12-19 #5): the server may store a send with words of its own — a skill invocation sent with
  // none is stored with its label ("⚙ name · …") — and the words then never matched their own nonce. An entry with none was stored by
  // an older server: matched by the rules below, as before.
  if (typeof p === 'object' && validNonce(p.cn) && e && validNonce(e.cn)) return p.cn === e.cn
  if ((typeof p === 'string' ? p : p.sig) !== sig) return false
  if (typeof p === 'object' && Array.isArray(p.sizes)) {
    const es = echoSizes(e)
    if (es.length === p.sizes.length && p.sizes.some((s, i) => s != null && es[i] != null && s !== es[i])) return false // another photo or file
  }
  const at = typeof p === 'object' ? Number(p.at) : NaN, ts = Number(e && e.ts)
  return !(Number.isFinite(at) && Number.isFinite(ts) && ts < at - ECHO_SKEW_MS) // stored long before this send: someone else's
}

/** A member's entry that is THIS send, by its nonce alone (sync sweep 2026-12-19 #3): the SDK resends a cut-off send it cannot find, so
 *  what confirms it must be certain — the assistant's entries carry no nonce of the member's, and an entry of an older server none at
 *  all; both used to match on the words. Every member entry a current server stores carries a nonce (agent/asyncTurn.mjs sendNonceOf). */
export const isThisSend = (echo, e) => !!(e && !e.self && !e.sys && echo && validNonce(echo.cn) && e.cn === echo.cn)
/** The pending echo `echo` in stored entry `e`, as the app reads it: a member's entry that echoMatches it. */
const isEcho = (echo, e) => !!(e && !e.self && !e.sys && echoMatches(echo, e, echoSig(e)))

/** DID A SEND WHOSE BUBBLE A SWITCH DROPPED LAND? (side sweep: room-unsent-retry-lost-on-view-reset) Reads the room from where it stood
 *  at the send (`from`), every page (bounded), for an entry that is this echo. `read(since)` → a poll answer.
 *  → true (it is there) | false (the whole rest of the room was read: it is not) | null (could not tell). */
export async function landedSince(read, echo, from, { maxPages = 10, match = isEcho } = {}) { // match: isThisSend for the SDK's resend decision
  let since = Math.max(0, Number(from) || 0)
  for (let n = 0; n < maxPages; n++) {
    let r; try { r = await read(since) } catch { return null }
    if (!r || r.status !== 200 || !Array.isArray(r.entries)) return null
    if (r.entries.some((e) => match(echo, e))) return true
    const end = Number(r.version)
    if (!r.more || !Number.isFinite(end) || end <= since) return false
    since = end
  }
  return null
}
