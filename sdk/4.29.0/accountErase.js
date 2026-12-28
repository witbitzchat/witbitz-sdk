// accountErase.js — DELETE MY ACCOUNT (docs/user-erasure.md). The account's own index is the list: every room, the lanes,
// the sync rooms. Rooms this account created that nobody else used are DELETED (roomDelete.js — the server checks the
// creator's secret); shared rooms are LEFT (what the person posted stays part of the others' conversation — the owner's
// rule); rooms created before deletion commitments existed cannot be deleted by their creator and lapse when idle.
// ORDER (sync sweep 11-09 #3, #15): the sign-in and the BACKUP come FIRST — the steps that can refuse (a protected backup
// asks its second factor, and the server's release lasts 120 s) are met before a single Space is deleted; then the rooms,
// the username, the directory entry and inboxes, the billing user; the index room LAST and only when every step before it
// worked, so a run that did not finish keeps the list it is run again from (every step is idempotent). Then this device is wiped.
// Pure over injected deps, so the order and the rules are tested without a browser.

import { deletionConfirmed, deletionRefused, refusalWords } from './roomDelete.js'
import { othersIn, ownAdmissionEntries } from './emptySpaces.js' // who else a Space's settings admit — Remove empty Spaces' check

const lc = (s) => String(s || '').trim().toLowerCase()

/** EVERY PAGE of a room's messages (sync sweep 2026-11-09, Unclear P3: a poll answers ONE page, bounded in bytes, so a long room
 *  was judged from its oldest messages and someone who wrote only later was never seen). `page(sinceCount)` → a poll answer
 *  { status?, entries, more?, version }. → the entries, or null when a page failed or the room did not end within `max` pages —
 *  the caller treats null as "could not check", i.e. shared: never deleted. */
// `onGone`: called when the room answers 410 — it is deleted (an earlier run's delete, or its creator's): nothing to check
// (side sweep: account-erase-retry-treats-deleted-room-as-shared). Still null, as every failed read.
export async function readAllEntries (page, { max = 200, onGone, emptyOk = false } = {}) {
  const out = []
  let since = 0
  for (let i = 0; i < max; i++) {
    const v = await page(since).catch(() => null)
    if (v && v.status === 410 && typeof onGone === 'function') { onGone(); return null }
    // `emptyOk` (Delete my account; the owner, 2026-12-28): a Space nobody wrote in, on the server's own word (agent/spacePoll.mjs `empty`) — an
    // enclave asleep, a failed read and an older server answer without it, and stay "could not check"
    if (emptyOk && i === 0 && v && v.status === 200 && v.empty === true && v.tier === undefined && !v.sealed && !Array.isArray(v.entries)) return []
    if (!v || (v.status != null && v.status !== 200) || !Array.isArray(v.entries)) return null
    out.push(...v.entries)
    if (!v.more) return out
    const next = Number(v.version)
    if (!Number.isFinite(next) || next <= since) return null
    since = next
  }
  return null
}

/** Did anyone besides this account use the room? Conservative: anyone else its settings admit, or any human entry not shown to be
 *  this account's, makes it SHARED — and a shared room is left, never deleted.
 *  ⛔ A NAME IS NOT AN IDENTITY (sync sweep 2026-12-14 P5): in a Space that does not verify who writes, anyone with its link can post
 *     under this account's display name — an entry that matches this account BY NAME ONLY is 'unclear': the room is kept.
 *  ⛔ NOR IS `verified` (sync sweep 2026-12-16 P5, still open 12-19): the server's badge says the writer signed in, not WHO — a member
 *     who chose this account's name counted as this account, and this account's own @username as someone else. A verified entry is
 *     placed by its SIGNING KEY in the room's guest book (`seen`, the server's roster_seen: key → the email it signed in with); a key
 *     the book does not place (or an unreadable book) is 'unclear', never mine. An address on the row itself is only ever "someone else".
 *  ⛔ WHO ELSE IT ADMITS, ALL OF IT (sync sweep 2026-12-17 P5): only `allow.emails` (and more than one hidden address) was read, so a
 *     Space with an invitee by @username, by domain, as an owner or admin who never opened it read as solo — and the server cannot see
 *     an invitee who never opened it. The settings are now judged with Remove empty Spaces' check (emptySpaces.othersIn, with this
 *     account's own hidden address `selfHash` and roster entries `selfEntries`), and settings that could not be read (`config` null,
 *     an error, the pre-sign-in "gated" answer) are 'unknown': kept. A plain room's reader passes `{ plain: true }` (getConfig plainMark).
 *  → 'shared' | 'unclear' | 'unknown' | 'solo' */
export function roomAuthorship ({ entries = [], config = null, me = {}, seen = null, selfHash = '', selfEntries = [] } = {}) {
  const email = lc(me.email)
  const names = new Set([...(me.names || []), me.email].filter(Boolean).map(lc))
  if (!config || typeof config !== 'object' || config.gated || config.error) return 'unknown'
  if (othersIn(config, email, selfHash || '', Array.isArray(selfEntries) ? selfEntries : [])) return 'shared'
  const book = seen && typeof seen === 'object' ? seen : {}
  if (!entries.length) { // nobody wrote: who OPENED it is all there is — someone else in its guest book, or no book where one is kept, keeps it
    if (Object.values(book).some((p) => p && lc(p.email) !== email)) return 'shared'
    if (config.admission === 'email' && !(seen && typeof seen === 'object')) return 'unknown'
  }
  let unclear = false
  for (const e of entries) {
    if (!e || e.self || e.sys || e.name === 'system' || e.kind === 'system') continue // the assistant and system lines are not people
    if (e.verified === true) {
      const key = e.vspk || e.spk, id = key && key.x && key.y ? key.x + '.' + key.y : ''
      const person = id && Object.prototype.hasOwnProperty.call(book, id) ? book[id] : null
      const stated = lc(typeof e.email === 'string' ? e.email : '') // an address ON the row is the writer's own word (a message's `email` is not stripped): it can say "someone else", never "me"
      if (stated && stated !== email) return 'shared'
      const who = lc(person && !person.swapped ? person.email : '') // the guest book's address for the key that signed it
      if (who) { if (!email || who !== email) return 'shared'; continue }
      unclear = true; continue // signed in, but nothing here says as whom: not proof of this account
    }
    const who = lc(e.email || e.from || e.name || e.by)
    if (who && !names.has(who)) return 'shared'
    if (who) unclear = true // this account's name, and nothing that says it was this account
  }
  return unclear ? 'unclear' : 'solo'
}
export function roomIsShared (o = {}) { return roomAuthorship(o) !== 'solo' }

/** DELETE SPACE ASKS THE SAME QUESTION (sync sweep 2026-12-14 #1): did anyone else use this room? `read()` → { entries, config } |
 *  { gone: true } | null, read while the key is still held. → 'solo' (erase it) · 'shared' (keep it on the server) · 'unclear' (a
 *  writer under this account's name could be anyone: kept — 2026-12-14 P5) · 'unknown' (could not read it: kept, never erased on a
 *  guess) · 'gone' (deleted already). */
export async function soloVerdict (read, me = {}) {
  const r = await Promise.resolve().then(read).catch(() => null)
  if (r && r.gone === true) return 'gone'
  if (!r || !Array.isArray(r.entries)) return 'unknown'
  return roomAuthorship({ entries: r.entries, config: r.config, me, seen: r.seen, selfHash: r.selfHash, selfEntries: r.selfEntries })
}
/** What a reader hands soloVerdict / eraseAccount beside the history: the room's settings as Remove empty Spaces reads them, its guest
 *  book (`seen`) and this account's own admissions in it. `config` → getConfig(room, { plainMark: true }) (null when unreadable);
 *  `roster()` → the roster doc's answer ({ status, seen }); `tags()` → this account's role tags in the room. Never throws. */
export async function membershipEvidence ({ config, email, room, roster, tags = async () => [], hash }) {
  const book = await Promise.resolve().then(roster).catch(() => null)
  const seen = book && book.status === 200 && book.seen && typeof book.seen === 'object' ? book.seen : null
  const selfEntries = config ? await ownAdmissionEntries(config, email, async () => book, tags).catch(() => []) : []
  const selfHash = email && hash ? await Promise.resolve().then(() => hash(email, room)).catch(() => '') : ''
  return { seen, selfEntries, selfHash: selfHash || '' }
}

/** ONE RULE for "this account step was done" (sync sweep 11-09 #14 — the app read any reply with no `ok` as done, so a 401/503
 *  `{ error }` wiped the device; the SDK read the status alone, so a `200 { ok:false }` passed). `r` is a client reply
 *  `{ status, ...body }` (spaceClient's shape). Done: a 2xx whose body does not say otherwise, or a 404 (nothing there).
 *  `nothing`: refusals that mean there is nothing to do here (e.g. `first_party_required` — an app's sign-in owns no @username).
 *  → { ok, why? } */
export function stepDone (r, { nothing = [] } = {}) {
  if (!r || typeof r !== 'object') return { ok: false, why: 'unreachable' }
  const err = typeof r.error === 'string' ? r.error : ''
  if (err && nothing.includes(err)) return { ok: true }
  const st = r.status
  if (st === 404) return { ok: true }
  const why = String(r.reason || err || 'refused') + (st ? ' (' + st + ')' : '')
  if (st !== undefined && !(Number(st) >= 200 && Number(st) < 300)) return { ok: false, why: st ? why : 'unreachable' }
  if (r.ok === false || err) return { ok: false, why }
  return { ok: true }
}

/** The BACKUP's delete for a device that holds its id (docs/user-erasure.md): asked plainly first (or with a release already in
 *  hand); only when the server answers `gated` — a protected backup with its gate enforced — the account's second factor runs,
 *  right then, and the delete is asked again with that fresh release (it lasts 120 s; sync sweep 11-09 #3: the regular app sent
 *  a token only a restore or a link leaves behind, so every protected backup refused after the rooms were gone).
 *  post(token|null) → { status, json }; factor() → release token | null. → { ok, status?, reason? } */
export async function deleteGatedBackup ({ post, factor, token = null }) {
  const verdict = ({ status, json }) => {
    if ((status === 200 && json?.deleted === true) || status === 404) return { ok: true } // 404: already gone
    return { ok: false, status, reason: (json && (json.reason === 'incomplete' ? 'some old copies could not be deleted yet — run it again' : (json.error || json.reason))) || ('backup ' + (status || 'unreachable')) }
  }
  const first = await post(token || null)
  if (!(first.status === 403 && first.json && (first.json.reason === 'gated' || first.json.error === 'gated'))) return verdict(first)
  const t = await Promise.resolve().then(factor).catch(() => null)
  if (!t) return { ok: false, status: 403, reason: 'verification is needed to delete your protected backup' }
  return verdict(await post(t))
}

// ⛔ QUEUED IS NOT DELETED (state machines pass 9, 9·S#1): the server answers a creator's delete on its one-row check —
//   `200 { queued: true }` — and deletes in the background, which can still end with the room whole (busy, shared, a failed
//   sweep). The run counted that answer as deleted, deleted the index and wiped the device — the account key the room's delete
//   secret derives from — so nothing could delete the room again. A queued room is now CONFIRMED: asked again (`confirmDeleted`,
//   a probe that queues nothing; else the delete itself, less often) until THIS secret's tombstone is down. Unconfirmed in time, it
//   is a failure: the index and the device are kept, and the next run asks again (a tombstoned room answers at once then).
// LEAVING (roomLeave.mjs, the owner 2026-11-17: "a verified room is deleted when its last member is gone"): leaveRoom may answer
// `{ deleted: true }` — this account was the last one who joined a verified room, and it deleted the room with what the others
// handed over. Then the room counts as deleted, not left.
async function leaveInto (d, room, rep, otherwise) {
  let r = null
  try { r = await d.leaveRoom(room) } catch { /* */ }
  if (r && r.warming) { rep.failed.push({ room, why: 'its confidential assistant did not wake up — run Delete my account again in a few minutes' }); return } // sweep 11-18 #1
  if (r?.lapses === true && r.left === true && r.last === true) { rep.lapsing.push(room); return }
  if (!r?.left && !r?.unverified) { rep.failed.push({ room, why: 'the server did not confirm leaving the room' }); return }
  if (r?.last && !r.deleted) { rep.failed.push({ room, why: r.refused ? 'the last member left, but the server did not delete it: ' + refusalWords(r.refused) : 'the last member left but server deletion has not been confirmed' }); return }
  ;(r && r.deleted ? rep.deleted : otherwise).push(room)
}

export const CONFIRM_EVERY_MS = 15_000, CONFIRM_WITHIN_MS = 5 * 60_000
const queuedOnly = (r) => !!(r && r.ok && r.body && r.body.queued === true && r.body.tombstoned !== true)
async function confirmQueued (d, rooms, rep, say, attempts = new Map()) { // attempts: room → the queued try's id (sync sweep 2026-12-17 #8)
  const ask = d.confirmDeleted || d.deleteRoom
  const sleep = d.sleep || ((ms) => new Promise((res) => setTimeout(res, ms)))
  const now = d.now || Date.now
  const every = d.confirmDeleted ? CONFIRM_EVERY_MS : 60_000 // the delete itself re-queues a whole-store walk: ask it seldom
  const until = now() + CONFIRM_WITHIN_MS
  let left = [...rooms]
  while (left.length && now() < until) {
    say('Waiting for the server to finish deleting ' + (left.length === 1 ? 'a Space' : left.length + ' Spaces') + ' (this can take a few minutes)…')
    await sleep(every)
    const still = []
    for (const room of left) {
      const c = await Promise.resolve().then(() => (d.confirmDeleted && attempts.get(room) ? ask(room, attempts.get(room)) : ask(room))).catch(() => null)
      const b = (c && c.body) || {}
      const refused = deletionRefused(c) // the background run's FINAL refusal, in a 200 (sync sweep 2026-12-17 #6): stop asking
      if (deletionConfirmed(c)) rep.deleted.push(room)
      else if ((c && c.status === 409 && b.error === 'shared') || refused === 'shared') await leaveInto(d, room, rep, rep.left) // the server's full check found another account
      else if (refused) rep.failed.push({ room, why: 'the server did not delete it: ' + refusalWords(refused) + ' — run Delete my account again' })
      else if (c && c.status === 404) await leaveInto(d, room, rep, rep.lapsing)
      else still.push(room)
    }
    left = still
  }
  for (const room of left) rep.failed.push({ room, why: 'still being deleted on the server — run Delete my account again in a few minutes' })
}

/**
 * deps: { rooms: { all: [room], account: [room] }  (account = index, pipes, lanes, usage sidecar holders),
 *         read(room) → { entries, config } | null, deleteRoom(room) → { ok, status, body }, leaveRoom(room),
 *         confirmDeleted(room)? → { ok, status, body } (the server's probe: is THIS secret's tombstone down — 9·S#1), sleep(ms)?, now()?,
 *         idToken() → string, releaseUsername(t), eraseDirectory(t), eraseBilling(t), deleteBackup() → { ok, status, reason },
 *         backupGone()? (the backup was deleted: stop writing it),
 *         cleanups?: [{ what, run(idToken) → { ok, why? }, needsBilling? }] (after the backup, before the rooms),
 *         signOutOthers()? → { ok, why? } (before the index; best effort),
 *         indexRoom: room | null, wipe(), me: { email, names }, onStep(text) }
 * → a report { deleted:[room], left:[room], lapsing:[room], failed:[{room|what, why}], account:{ username, directory, billing, backup } }
 */
export async function eraseAccount (d) {
  const say = (t) => { try { d.onStep && d.onStep(t) } catch { /* */ } }
  const rep = { deleted: [], left: [], lapsing: [], failed: [], account: {}, attestedLeft: [] }
  // FIRST, before anything is deleted: the sign-in the account steps need, then the backup (its gate may ask a second factor)
  say('Checking your sign-in…')
  const t = await Promise.resolve().then(() => d.idToken()).catch(() => '')
  if (!t) { rep.failed.push({ what: 'account', why: 'sign-in needed' }); rep.untouched = true; return rep }
  // ★ AN ACCOUNT ON THE NEW ACCOUNT SERVICE: ITS ERASE COMES LAST (the owner's iPhone, 2026-12-06: Delete my account stopped at
  //   "Checking your Spaces…" with "This device couldn't show that it is still signed in to your account"). There, deleting the backup
  //   IS erasing the account, which signs this device out at once — and every verified Space (the account's own rooms too) asks for a
  //   room pass the account service issues, so nothing after it could be read, left or deleted. So the account is erased after every
  //   room, the account details and the index, right before the wipe; a run that stops there keeps the device and re-runs.
  // NOT KNOWN which service (null — the hosted app's vault did not answer): nothing is deleted yet; guessing "the older one" erased the
  // account first (the 12-07 sync sweep #1)
  const svc = d.accountLast ? await Promise.resolve().then(() => d.accountLast()).catch(() => null) : false
  if (svc === null) { rep.failed.push({ what: 'account', why: 'this device could not tell which account service your account is on — nothing was deleted; run it again' }); rep.untouched = true; return rep }
  const last = !!svc
  const backupStep = async () => {
    say(last ? 'Deleting your account…' : 'Deleting your backup…')
    const b = await Promise.resolve().then(() => d.deleteBackup({ last })).catch(() => ({ ok: false, reason: 'unreachable' })) // last: the order this run took — the step refuses a mismatch (below)
    rep.account.backup = !!(b && b.ok)
    if (!rep.account.backup) { rep.failed.push({ what: last ? 'account' : 'backup', why: (b && (b.reason || b.status)) || 'failed' }); return false }
    // pass 7, F#2: the backup is gone — this device writes it no more, even when a later step fails and it is not wiped
    if (d.backupGone) { try { await d.backupGone() } catch { /* the server's 410 is the backstop */ } }
    return true
  }
  // ★ PROVE THE PERSON BEFORE ANYTHING GOES (the owner, 2026-12-07: "So a stolen device can delete the account permanently?" →
  //   "Check email and ubikey (if exist)"). On the new account service the account step is LAST (above), so without this an unlocked
  //   phone deleted every Space, connection and computer before anyone was asked for a code. The deletion request is proved and kept
  //   NOW — the email code and, on an Advanced account, a security key — and the account step sends it at the end. On the older
  //   service the backup step (with a protected backup's factor) is first, as before.
  if (last && typeof d.prepareAccount === 'function') {
    say('Confirming it’s you…')
    const p = await Promise.resolve().then(() => d.prepareAccount()).catch(() => ({ ok: false, reason: 'unreachable' }))
    if (!p || !p.ok) { rep.failed.push({ what: 'account', why: (p && p.reason) === 'cancelled' ? 'not confirmed — nothing was deleted' : ((p && p.reason) || 'not confirmed') + ' — nothing was deleted' }); rep.untouched = true; return rep }
  }
  // THE RUN STARTS DELETING here (the app marks the device so a stopped run is offered again — accountEraseUi.js; a run that ended
  // before this point deleted nothing and leaves no mark)
  if (typeof d.started === 'function') { try { d.started() } catch { /* the mark is a convenience */ } }
  if (!last && !(await backupStep())) { rep.untouched = true; return rep } // nothing deleted yet: verify and run it again
  // WHAT THE ACCOUNT LEFT OUTSIDE ITS ROOMS ("We should delete everything we can", the owner, 2026-11-17): connections at the
  // Sentinel, Siri, outside agents, mail addresses, room-funding grants, the cloud device. After the backup (the point of no
  // return), BEFORE any room goes: a mail address and Siri are ended through the message room, a grant through the billing
  // record. A failure is a failure like any other: the rest runs, the index and the device stay, a re-run finishes it.
  const holdBilling = [], holdMsgs = []
  for (const c of Array.isArray(d.cleanups) ? d.cleanups : []) {
    if (!c || typeof c.run !== 'function') continue
    say('Removing ' + c.what + '…')
    const r = await Promise.resolve().then(() => c.run(t)).catch((e) => ({ ok: false, why: String((e && e.message) || e) }))
    if (r && r.ok) (rep.account.cleaned = rep.account.cleaned || []).push(c.what)
    else { rep.failed.push({ what: c.what, why: (r && (r.why || r.error)) || 'failed' }); if (c.needsBilling) holdBilling.push(c.what); if (c.needsMsgs) holdMsgs.push(c.what) }
  }
  const account = new Set(d.rooms.account || [])
  const list = [...new Set([...(d.rooms.all || []), ...account])].filter((r) => r && r !== d.indexRoom)
  const queued = [], attempts = new Map()
  for (const room of list) {
    say('Checking your Spaces…')
    // the message room holds the mail-address and Siri registries a re-run needs to end them (side sweep): kept while either failed
    if (d.msgsRoom && room === d.msgsRoom && holdMsgs.length) { rep.failed.push({ room, why: 'kept until ' + holdMsgs.join(', ') + ' is removed — run Delete my account again' }); continue }
    let shared = false
    if (!account.has(room)) {
      const r = await d.read(room).catch(() => null)
      if (r && r.gone === true) { rep.deleted.push(room); continue } // already deleted (410): nothing to delete or leave — a re-run after an earlier delete
      shared = !r || roomIsShared({ entries: r.entries, config: r.config, me: d.me, seen: r.seen, selfHash: r.selfHash, selfEntries: r.selfEntries }) // unreadable ⇒ treat as shared: never delete what we could not check
    }
    if (shared) { await leaveInto(d, room, rep, rep.left); continue }
    const del = await d.deleteRoom(room).catch(() => ({ ok: false, status: 0 }))
    if (queuedOnly(del)) { queued.push(room); if (typeof del.body.attempt === 'string') attempts.set(room, del.body.attempt) } // answered, not deleted yet: confirmed below (9·S#1)
    else if (deletionConfirmed(del)) rep.deleted.push(room)
    else if (del.status === 409 && del.body && del.body.error === 'busy') rep.failed.push({ room, why: 'delete busy — the room is being changed just now; run Delete my account again' }) // NOT "shared" (pass 9, X#3): it is this account's room, still on the server
    else if (del.status === 409) await leaveInto(d, room, rep, rep.left) // the server saw another account's traces: shared after all
    else if (del.status === 404) await leaveInto(d, room, rep, rep.lapsing) // no commitment (an older room): it lapses when idle
    else rep.failed.push({ room, why: 'delete ' + (del.status || 'unreachable') })
  }
  if (queued.length) await confirmQueued(d, queued, rep, say, attempts)
  say('Removing your account details…')
  for (const [k, fn] of [['username', d.releaseUsername], ['directory', d.eraseDirectory], ['billing', d.eraseBilling]]) {
    if (k === 'billing' && holdBilling.length) { rep.account.billing = false; rep.failed.push({ what: 'billing', why: 'kept until ' + holdBilling.join(', ') + ' is removed — run Delete my account again' }); continue } // a grant is stopped through the billing record
    const r = await Promise.resolve().then(() => fn(t)).catch((e) => ({ ok: false, why: String((e && e.message) || e) }))
    rep.account[k] = !!(r && r.ok)
    if (k === 'billing' && r && r.ok && r.storePlus) rep.storePlus = r.storePlus // a store's Plus: the person cancels it there (accountEraseUi.js)
    if (!rep.account[k]) rep.failed.push({ what: k, why: (r && (r.why || r.error)) || 'failed' })
  }
  if (d.withdrawFiled) { const w = await d.withdrawFiled().catch(() => ({ ok: false })); if (!(w && w.ok)) rep.failed.push({ what: 'erase list', why: 'the app’s copy could not be withdrawn' + (w && w.why ? ' (' + w.why + ')' : '') }) } // E3: the Sentinel's copy for this app's tenant
  // THE ATTESTED BACKUPS (the owner, 2026-11-10: "new delete"): each kind's backup is deleted by its own attested app's proof
  // (attestedBackup.js erase → op attested-del). A kind this device cannot prove (its app is not here) cannot be deleted from here:
  // said in the report (`attestedLeft`), never a failure that would keep everything else — its blob stays sealed under the account
  // key just deleted, so nobody can read it. LAST, and only when every step before worked (pass 8, B#1): the server's tombstone is
  // final, so an account that lives on after a failed run keeps its attested backup, and the re-run deletes it.
  if (d.eraseAttested && !rep.failed.length) {
    say('Deleting your attested backups…')
    const out = await Promise.resolve().then(() => d.eraseAttested()).catch(() => [])
    for (const x of Array.isArray(out) ? out : []) {
      if (!x || !x.kind) continue
      if (x.ok) (rep.account.attested = rep.account.attested || []).push(x.kind)
      else if (x.here === false) rep.attestedLeft.push(x.kind)
      else rep.failed.push({ what: 'attested backup (' + x.kind + ')', why: x.reason || 'failed' })
    }
  }
  // THE OTHER DEVICES: signed out through the index (devices.js signOutOthersForErase, reason 'erased' — each wipes itself and says
  // why), written before the index goes, and only once every step worked. BEST EFFORT, never a failure: the index is deleted
  // seconds later, so only a device online then reads the stamp — it must not keep the account alive for the rest.
  if (d.signOutOthers && !rep.failed.length) {
    say('Signing out your other devices…')
    const r = await Promise.resolve().then(() => d.signOutOthers()).catch(() => null)
    rep.account.otherDevices = !!(r && r.ok)
  }
  if (d.indexRoom && !rep.failed.length) { // LAST, and only after everything else worked: a run that did not finish keeps the list it re-runs from
    const r = await d.deleteRoom(d.indexRoom).catch(() => ({ ok: false, status: 0 }))
    if (queuedOnly(r)) await confirmQueued(d, [d.indexRoom], rep, say, new Map(typeof r.body.attempt === 'string' ? [[d.indexRoom, r.body.attempt]] : [])) // the index holds the account key: confirmed before the wipe (9·S#1)
    else if (deletionConfirmed(r)) rep.deleted.push(d.indexRoom); else if (r.status === 404) rep.lapsing.push(d.indexRoom); else rep.failed.push({ room: d.indexRoom, why: 'delete ' + (r.status || 'unreachable') })
  }
  if (last && !rep.failed.length) await backupStep() // the account at the service, LAST (above): its failure keeps the device
  if (!rep.failed.length) {
    try {
      if (await d.wipe() === false) throw new Error('Device cleanup is pending. Close other Spaces windows to finish.')
      say('Done.')
    } catch (error) { rep.failed.push({ what: 'device cleanup', why: String(error.message || error) }) }
  }
  return rep
}
