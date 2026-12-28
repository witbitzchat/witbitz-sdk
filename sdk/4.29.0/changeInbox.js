// changeInbox.js — this device's CHANGE INBOX (docs/change-inbox.md). Instead of polling the open room every second
// while you look at it, the page asks one cheap question every couple of seconds — "which of my rooms changed?" — and
// polls the room only when it is listed (or at least every CHANGES_SAFETY_MS). Standard tier: the Lambda answers from
// its own store; the enclave is never asked. A room is followed by the server when its first poll of a session carries
// this device's inbox id AND succeeds (the key, or the enclave's admission, is the proof).
//
// Safe to ship before the server: the first check against a server without the feature fails, and the page goes back
// to polling exactly as before for the rest of the session.

const KEY = 'space:changeInbox'
const ID_RE = /^[A-Za-z0-9_-]{16,64}$/
export const CHANGES_EVERY = 2000        // how often a watching page asks
export const CHANGES_SAFETY_MS = 30000   // …and it polls the open room at least this often regardless
export const CHANGES_PUSHED_EVERY = 30000 // …but only this often while the push socket is up (changePush.js): changes arrive by themselves
export const REFOLLOW_MS = 6 * 3600_000  // re-send the inbox on a room's poll after this long (a server that forgot, a restart)

// ONE INBOX PER ASKER (the owner, 2026-12-19: "First we need the sdk and its tests to match the app"): the app's page has ONE inbox (this
// device's, kept in localStorage — the module-level functions below); an SDK client makes its own with makeChangeInbox({ id }) — a process
// may hold many clients, and Node has no localStorage. The same rules for both.
// ONE CURSOR PER ASKER (2026-12-04, the owner: "why don't we use the change inbox for the unread sweep"): the open room's loop ('open')
// and the unread sweep ('sweep', unread.js) each keep the version of their last answer. The server's read is stateless — it lists the
// rooms changed since the version it is given — so one asker never takes a change the other was waiting for.
// A poll that carries the inbox follows the room only if it SUCCEEDS (state machines pass 7, T#3): a failed or refused read used
// to leave the room marked for REFOLLOW_MS — unfollowed for 6 h. The mark is provisional until confirmInboxFollow; unconfirmed,
// the room's poll carries the inbox again after this long.
export const PROVISIONAL_FOLLOW_MS = 60_000

function randomId (n = 24) {
  const a = new Uint8Array(n); crypto.getRandomValues(a)
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
  return [...a].map((b) => abc[b & 63]).join('')
}
export const newInboxId = () => randomId()
/** This device's inbox id, created once and kept. null when storage is unavailable (the feature then stays off). */
export function deviceInbox () {
  try {
    let v = localStorage.getItem(KEY)
    if (!v || !ID_RE.test(v)) { v = randomId(); localStorage.setItem(KEY, v) }
    return v
  } catch { return null }
}

/** An inbox: `id()` → its id (null: off). `forPoll(room)` → the id to put on THIS poll of `room` (only the first per REFOLLOW_MS),
 *  `confirm(room, inbox)` once that poll was answered 200, `check(client, who)` → { changed, live, reset } | null. */
export function makeChangeInbox ({ id = null, getId = null } = {}) {
  const idOf = () => (getId ? getId() : (id && ID_RE.test(id) ? id : null))
  let enabled = true
  const cursors = new Map()
  const followed = new Map() // room → when a poll last carried the inbox (a PROVISIONAL mark is back-dated: see forPoll)
  const on = () => enabled && !!idOf()
  const cursor = (who = 'open') => cursors.get(who) || 0
  const setCursor = (who, ver) => { if (Number.isFinite(ver) && ver > 0) cursors.set(who, ver) }
  return {
    id: idOf,
    enabled: on,
    cursor,
    setCursor,
    forPoll (room, now = Date.now()) {
      if (!on() || !room) return undefined
      if (now - (followed.get(room) || 0) < REFOLLOW_MS) return undefined
      followed.set(room, now - REFOLLOW_MS + PROVISIONAL_FOLLOW_MS) // provisional: eligible again in a minute unless confirmed
      return idOf()
    },
    confirm (room, inbox, now = Date.now()) { if (room && inbox && followed.has(room)) followed.set(room, now) },
    async check (client, who = 'open') {
      if (!on() || !client || typeof client.changes !== 'function') return null
      let r = null
      try { r = await client.changes(idOf(), cursor(who)) } catch (e) { if (e && e.code === 'vault_refused') enabled = false; return null } // a network blip: poll this time, try again next — but a vault that does not know the question (an older one: 'unknown call') switches it off, as a server without it does
      if (!r || r.status !== 200 || !Array.isArray(r.rooms)) { if (r && r.status >= 400) enabled = false; return null }
      if (r.reset) followed.clear() // the server does not know this inbox: every room's next poll registers it again
      setCursor(who, Number(r.ver))
      return { changed: new Set(r.rooms.map((x) => x.room)), live: new Set(r.rooms.filter((x) => x.live).map((x) => x.room)), reset: !!r.reset }
    },
    reset () { enabled = true; cursors.clear(); followed.clear() },
  }
}

// ── THE APP'S INBOX: this device's (localStorage) — the functions the page has always called
const DEVICE = makeChangeInbox({ getId: deviceInbox })
export const changesCursor = (who = 'open') => DEVICE.cursor(who)
export function setChangesCursor (who, ver) { DEVICE.setCursor(who, ver) }
export const changeInboxEnabled = () => DEVICE.enabled()
/** The inbox id to put on THIS poll of `room`, or undefined — only the first poll of a room per REFOLLOW_MS carries it. */
export const inboxForPoll = (room, now = Date.now()) => DEVICE.forPoll(room, now)
/** The poll that carried `inbox` (inboxForPoll's answer) for `room` was answered 200: the server follows the room — hold the
 *  mark for REFOLLOW_MS. A poll that carried no inbox confirms nothing. */
export const confirmInboxFollow = (room, inbox, now = Date.now()) => DEVICE.confirm(room, inbox, now)
/** Ask the server what changed. → { changed:Set, live:Set, reset } · null when it could not answer (the caller polls).
 *  A server without the feature (a 4xx/5xx or a malformed answer) switches it off for this session. */
export const checkChanges = (client, who = 'open') => DEVICE.check(client, who)
/** Test hook: back to a fresh session. */
export function _resetChangeInbox () { DEVICE.reset() }
