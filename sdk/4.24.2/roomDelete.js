// roomDelete.js — an ACCOUNT can delete the rooms it created (docs/user-erasure.md). At create, the page sends
// `delCommit = sha256(delete secret)`; the secret is HMAC(account secret, 'witbitz-room-delete:' + room) and only this
// account's devices can derive it, so a member who joined can never delete someone else's room. The account secret is the
// usage key's (usageReceipts.js) — it rides the account index, and a key that lost a convergence race is kept as retired,
// so a deletion tries every kept key.
import { loadUsageKey, loadOldUsageKeys, ensureUsageKey, dropFor } from './usageReceipts.js'

const enc = new TextEncoder()
const b64u = (u8) => { let x = ''; for (const b of u8) x += String.fromCharCode(b); return btoa(x).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') }
const ub64u = (s) => Uint8Array.from(atob(String(s).replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
export const DELETE_URL = 'https://api.witbitz.chat/v1/spaces/rooms/delete'

export function deletionConfirmed(result) {
  const body = result?.body
  return !!result?.ok && (body?.tombstoned === true || (body?.deleted === true && !body.queued && !body.pending))
}

export async function delSecretFor (key, room) {
  const k = await crypto.subtle.importKey('raw', ub64u(key.secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return b64u(new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode('witbitz-room-delete:' + room))))
}
export async function accountRoomCreatorProofs(room) {
  const keys = [loadUsageKey(), ...loadOldUsageKeys()].filter(Boolean).slice(0, 16)
  return Promise.all(keys.map(key => delSecretFor(key, room)))
}
export async function delCommitOf (secret) { return b64u(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(secret)))) }

/** The commitment a create carries — minting the account key on the spot if this device has none yet (a brand-new
 *  account creates its index room before any sync). Never throws: a create without a commitment still goes. */
export async function delCommitFor (room, { load = loadUsageKey, mint = () => ensureUsageKey() } = {}) { // ONE mint at a time (usageReceipts.ensureUsageKey): the account sync may be making the key right now
  try { const key = load() || await mint(); return key ? await delCommitOf(await delSecretFor(key, room)) : null } catch { return null }
}

/** Delete a room this account created. Tries the current key, then retired ones. → { ok, status, body }
 *  A 200 may be `{ queued: true }` — the server answers on its one-row check and deletes in the background: NOT deleted yet.
 *  `check: true` asks only whether THIS account's tombstone is down (`{ deleted: true, tombstoned: true }`) and queues nothing —
 *  Delete my account confirms a queued room with it before it erases the account key (state machines pass 9, 9·S#1). */
export async function deleteOwnRoom (room, { keys = [loadUsageKey(), ...loadOldUsageKeys()].filter(Boolean), dropKeys = [], fetchImpl = (...a) => fetch(...a), check = false, reviewPolicy = false, reviewedPolicy, reviewedEtag, url = DELETE_URL } = {}) { // dropKeys: other keys this account leaves traces with (the SDK's usage key — sync sweep 11-08 #3)
  let last = { ok: false, status: 0, body: { error: 'no_account_key' } }
  // every drop this account holds in the room (current + retired keys): the server refuses only for OTHER accounts' traces
  const drops = []; for (const k of [...keys, ...dropKeys]) { try { const d = await dropFor(k, room); if (!drops.includes(d)) drops.push(d) } catch { /* */ } }
  for (const key of keys) {
    const delSecret = await delSecretFor(key, room)
    if (reviewedEtag !== undefined && !check) {
      const probe = await deleteOwnRoom(room, { keys: [key], dropKeys: [...keys, ...dropKeys], fetchImpl, check: true, reviewedEtag, url })
      if (probe.status === 404) { last = probe; continue }
      if (probe.body?.deleted === true) return probe
      if (probe.status !== 200 || !probe.body?.guardedCleanup || !reviewedPolicy || reviewedPolicy !== probe.body?.policyVersion) return { ok: false, status: probe.status === 200 ? 409 : probe.status, body: { error: 'cleanup_unconfirmed' } }
    }
    let r = null
    try { r = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ room, confirm: room, delSecret, drops, ...(reviewedEtag !== undefined ? { reviewedEtag, reviewedPolicy } : {}), ...(reviewPolicy ? { reviewPolicy: true } : {}), ...(check ? { check: true } : {}) }) }) } catch { return { ok: false, status: 0, body: { error: 'unreachable' } } }
    const body = await r.json().catch(() => ({}))
    last = { ok: r.status === 200, status: r.status, body }
    if (r.status !== 404) return last // 200 done · 207 partly (call again) · 409 shared (others used it: leave it) · anything else: stop and say so
  }
  return last
}

/** LEAVING A VERIFIED ROOM (agent/roomLeave.mjs): what this account hands over as it goes — its marks in the room (`drops`, every
 *  kept key's) and the room's delete secrets it can derive (`dels`; only the creator's matches the room's commitment). */
export async function leaveHandover (room, { keys = [loadUsageKey(), ...loadOldUsageKeys()].filter(Boolean), dropKeys = [] } = {}) {
  const drops = [], dels = []
  for (const k of [...keys, ...dropKeys]) { try { const d = await dropFor(k, room); if (!drops.includes(d)) drops.push(d) } catch { /* */ } }
  for (const k of keys) { try { const s = await delSecretFor(k, room); if (!dels.includes(s)) dels.push(s) } catch { /* */ } }
  return { drops: drops.slice(0, 16), dels: dels.slice(0, 8) }
}

/** The LAST ONE OUT deletes the room with what every leaver handed over (op `leave` answered `last`): each handed-over delete
 *  secret is tried with all the handed-over marks; the server's own checks still run (another account's mark → 409 shared). */
export async function deleteHandedOver (room, { drops = [], dels = [] } = {}, { fetchImpl = (...a) => fetch(...a), url = DELETE_URL, check = false } = {}) {
  let last = { ok: false, status: 0, body: { error: 'no_delete_secret' } }
  for (const delSecret of dels) {
    let r = null
    try { r = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ room, confirm: room, delSecret, drops, ...(check ? { check: true } : {}) }) }) } catch { return { ok: false, status: 0, body: { error: 'unreachable' } } }
    const body = await r.json().catch(() => ({}))
    last = { ok: r.status === 200, status: r.status, body }
    if (r.status !== 404) return last
  }
  return last
}

/** Leave a room on the way out of an account: `post(handover)` sends op `leave`; a verified room whose last member this was is then
 *  deleted. → { left, deleted?, last?, queued?, lastOwner? } — never throws (a room that is not verified, or a server without the op, just stays). */
// A CONFIDENTIAL Space's enclave may be asleep: `leave` wakes it (agent/enclaveRelay.mjs) and the answer is `enclave_warming` until
// it is up — asked again for up to LEAVE_WARM_TRIES × LEAVE_WARM_MS (an enclave wakes in 1–6 min; sweep 11-18 #1). Still asleep after
// that → `{ warming: true }`, which Delete my account reports as not finished (run it again), never as left.
export const LEAVE_WARM_TRIES = 40, LEAVE_WARM_MS = 10_000
const warmingAnswer = (r) => { const b = (r && (r.body || r)) || {}; return b.error === 'enclave_warming' || b.warming === true }
export async function leaveAndMaybeDelete (room, { post, handover = leaveHandover, del = deleteHandedOver, sleep = (ms) => new Promise((res) => setTimeout(res, ms)), tries = LEAVE_WARM_TRIES } = {}) {
  let r = null
  let h; try { h = await handover(room) } catch { return { left: false } }
  for (let i = 0; ; i++) {
    try { r = await post(h) } catch { return { left: false } }
    if (!warmingAnswer(r)) break
    if (i + 1 >= tries) return { left: false, warming: true }
    await sleep(LEAVE_WARM_MS)
  }
  const b = (r && (r.body || r)) || {}
  if (r?.status === 409 && b.error === 'not_verified_room') return { left: false, unverified: true }
  if (r?.status === 409 && b.error === 'last_owner') return { left: false, lastOwner: true } // Leave Space (`self`): the only owner while others are in it — nothing was recorded (the 12-07 sync sweep #7)
  if (r?.status !== 200 || b.left !== true) return { left: false }
  if (b.last !== true) return { left: true }
  if (b.lapses === true) return { left: true, last: true, lapses: true }
  const handed = { drops: b.drops || [], dels: b.dels || [] }
  let result = await Promise.resolve().then(() => del(room, handed)).catch(() => null)
  if (result?.ok && result.body?.queued && !deletionConfirmed(result)) {
    for (let i = 0; i < tries; i++) {
      await sleep(LEAVE_WARM_MS)
      result = await Promise.resolve().then(() => del(room, handed, { check: true })).catch(() => null)
      if (deletionConfirmed(result) || (result && ![0, 200, 503].includes(result.status))) break
    }
  }
  // QUEUED, FAILED OR DELETED (the 12-07 sync sweep #4): `queued` — the deletion service took it and deletes in the background, not
  // confirmed in time; neither — it failed outright (unreachable, refused): Leave Space keeps the Space so leaving again retries it.
  // Delete my account reads anything but `deleted` as not finished (accountErase.leaveInto).
  const deleted = deletionConfirmed(result)
  return { left: true, last: true, deleted, ...(!deleted && result?.ok && result.body?.queued === true ? { queued: true } : {}) }
}

/** DELETE SPACE ERASES WHAT ONLY YOU USED (the owner, 2026-12-13: 8 deleted Spaces were still stored whole — "Delete Space" removed only
 *  the key). After the device's delete, each Space it deleted (the Space, and its assistant room when the confirmation said that room
 *  goes too) is erased on the server through the account's delete commitment: the server erases only a room THIS account created and
 *  refuses one another account used (409 shared — it stays for them), or one this account did not create (404). Never throws; the
 *  device's delete stands whatever the server says. → [{ room, result: 'erased' | 'erasing' | 'shared' | 'not_yours' | 'failed' }]
 *  ⛔ KEPT UNTIL THE SERVER SAYS (sync sweep 2026-12-14 #15): the device forgets the Space BEFORE it asks, so a failed request
 *  (offline, a 5xx, the page closed) or a `queued` answer the background never finished left the Space stored whole, with nothing in
 *  the drawer to retry it from. Each room is now written to a durable list first (ERASE_PENDING_KEY) and leaves it only on a final
 *  answer (erased, shared, not this account's); `erasePending` asks again at the next launch. A 409 `busy` (the room being changed
 *  just then) is a retry, not "shared". */
export const ERASE_PENDING_KEY = 'space:erase-pending'
// NEVER GIVEN UP (sync sweep 2026-12-14 P4, still open 12-15): a room still not erased after 30 days was let go, while Help promises the
// device asks "until the servers confirm it". Past 30 days it is asked about at most once a day (ERASE_SLOW_MS), until a final answer.
export const ERASE_PENDING_MAX_MS = 30 * 86400000 // past this, asked at most once a day
export const ERASE_SLOW_MS = 86400000
export const ERASE_REQUEUE_MS = 15 * 60000 // a queued delete still not done this long after it was asked for is asked for again
const FINAL = new Set(['erased', 'shared', 'not_yours'])
const readPending = (ls) => { try { const o = JSON.parse((ls && ls.getItem(ERASE_PENDING_KEY)) || '{}'); return o && typeof o === 'object' && !Array.isArray(o) ? o : {} } catch { return {} } }
const writePending = (ls, o) => { try { if (Object.keys(o).length) ls.setItem(ERASE_PENDING_KEY, JSON.stringify(o)); else ls.removeItem(ERASE_PENDING_KEY) } catch { /* private mode: this run still asks once */ } }
// one room's entry, re-read and written back each time (two tabs, or a run beside a new delete, never drop each other's rooms)
const setPending = (ls, room, entry) => { const o = readPending(ls); const next = { ...o }; if (entry) next[room] = entry; else delete next[room]; writePending(ls, next) }
/** The Spaces this device deleted whose erasure the server has not confirmed: { room: { at, last, state } }. */
export const pendingErasures = ({ ls = globalThis.localStorage } = {}) => readPending(ls)
const eraseResult = (r) => !r ? 'failed' : r.ok ? (deletionConfirmed(r) ? 'erased' : 'erasing') : r.status === 409 ? (r.body && r.body.error === 'busy' ? 'failed' : 'shared') : r.status === 404 ? 'not_yours' : 'failed'
const settle = (ls, room, result, at, now) => setPending(ls, room, FINAL.has(result) ? null : { at, last: now, state: result })
const roomList = (rooms) => [...new Set((Array.isArray(rooms) ? rooms : []).filter((r) => typeof r === 'string' && r))]
/** THE OBLIGATION, SAVED FIRST (sync sweep 2026-12-14 P4): the rooms Delete Space will erase are written to the durable list BEFORE the
 *  device forgets the Space (deleteSpaceSteps) — a window closed during the forget no longer loses them; `erasePending` asks at the next launch. */
export function pledgeErasures (rooms, { ls = globalThis.localStorage, now = () => Date.now() } = {}) {
  for (const room of roomList(rooms)) { const had = readPending(ls)[room]; setPending(ls, room, { at: (had && had.at) || now(), last: now(), state: 'asking' }) }
}
export async function eraseOnDelete (rooms, { del = (room) => deleteOwnRoom(room), log = () => {}, ls = globalThis.localStorage, now = () => Date.now() } = {}) {
  const list = roomList(rooms)
  pledgeErasures(list, { ls, now }) // written BEFORE any request: a page closed mid-way keeps them
  const out = []
  for (const room of list) {
    let r = null; try { r = await del(room) } catch { r = null }
    const result = eraseResult(r)
    settle(ls, room, result, (readPending(ls)[room] || {}).at || now(), now())
    try { log(room, result, r) } catch { /* */ }
    out.push({ room, result })
  }
  return out
}
/** Ask again about every Space whose erasure is pending (at launch, and a few minutes after a delete): a queued one is CHECKED
 *  (`check` — queues nothing) and asked for again only when it is still not done ERASE_REQUEUE_MS after the last ask; a failed one is
 *  asked for again. Never throws. → [{ room, result }] — 'pending' for one still waiting. */
export async function erasePending ({ del = (room) => deleteOwnRoom(room), check = (room) => deleteOwnRoom(room, { check: true }), log = () => {}, ls = globalThis.localStorage, now = () => Date.now() } = {}) {
  const out = []
  for (const [room, e] of Object.entries(readPending(ls))) {
    const at = Number(e && e.at) || now(), last = Number(e && e.last) || 0
    if (now() - at > ERASE_PENDING_MAX_MS && now() - last < ERASE_SLOW_MS) { out.push({ room, result: 'pending' }); continue } // past 30 days: once a day, never given up (P4)
    if (e && e.state === 'erasing') {
      let c = null; try { c = await check(room) } catch { c = null }
      if (deletionConfirmed(c)) { settle(ls, room, 'erased', at, now()); try { log(room, 'erased', c) } catch { /* */ } out.push({ room, result: 'erased' }); continue }
      const cr = c && (c.status === 404 || (c.status === 409 && !(c.body && c.body.error === 'busy'))) ? eraseResult(c) : null // final answers to a check: not this account's (404), shared (409)
      if (cr) { settle(ls, room, cr, at, now()); try { log(room, cr, c) } catch { /* */ } out.push({ room, result: cr }); continue }
      if (now() - last < ERASE_REQUEUE_MS) { out.push({ room, result: 'pending' }); continue } // the background may still be on it
    }
    let r = null; try { r = await del(room) } catch { r = null }
    const result = eraseResult(r)
    settle(ls, room, result, at, now())
    try { log(room, result, r) } catch { /* */ }
    out.push({ room, result })
  }
  return out
}

/** DELETE SPACE, AFTER ITS CONFIRMATION — one sequence for both buttons (⋯ → Delete Space and the list's menu):
 *  ⛔ WHO USED IT IS READ BEFORE THE KEY GOES (sync sweep 2026-12-14 #1): the server refuses a room only on another account's usage
 *     receipt or membership mark, and someone in an OPEN Space can write without leaving either — the conversation was erased under
 *     them. `verdict(room)` reads the room while the key is still here, with Delete my account's rule (accountErase.soloVerdict):
 *     only 'solo' is erased; 'shared' and 'unknown' (unreadable, or too slow) are kept on the server. A lane is the account's own
 *     room (its mirror of the shared room names the others): it is not read, as Delete my account does not read it.
 *  ⛔ THE PLAN THAT RAN IS THE PLAN THAT IS ERASED (sync sweep 2026-12-14 #6): `settle` re-checks the lane at confirm time (one
 *     detached or re-minted while the card was open is only unlinked) and returns what it did — that plan, not the prompt's, names
 *     the assistant room the server erases. */
export async function deleteSpaceSteps (room, plan, { isLane = () => false, verdict, settle, forget, erase, gone = () => {}, pledge = pledgeErasures }) {
  const v = isLane(room) ? 'solo' : await Promise.resolve().then(() => verdict(room)).catch(() => 'unknown')
  const ran = settle(room, plan) || { unlink: false, deleteLane: false, lane: '' }
  const rooms = [...(v === 'solo' ? [room] : []), ...(ran.deleteLane && ran.lane ? [ran.lane] : [])]
  try { pledge(rooms) } catch { /* private mode: this run still asks once */ } // BEFORE the forget (sync sweep 2026-12-14 P4)
  await forget(room)
  try { erase(rooms, { room, verdict: v, plan: ran }) } catch { /* the device's delete stands */ }
  try { gone(room) } catch { /* */ }
  return { verdict: v, plan: ran, rooms }
}
