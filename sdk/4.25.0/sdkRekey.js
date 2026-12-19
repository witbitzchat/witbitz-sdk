// sdkRekey.js — A VERIFIED ROOM CHANGES ITS MEMBERS IN PLACE, in a builder's app (https://witbitz.chat/docs/sdk-people.md#members;
// docs/key-rotation-design.md § (b)). The Spaces app's rule (rekeyMembers.js), with the key held by the Space itself:
//   • wb.invite — the account's INVITE KEY for this app: an ECDH box whose public half is in the directory under the app's own
//     scope ('app:<origin>', the sign-in's app — the server refuses any other app writing it). A member change seals the room's
//     new key to it. The builder keeps `wb.invite.state` as it keeps `wb.a2a.state` (it holds a private key) and hands it back
//     as `new Witbitz({ invite })`; a second device without it never takes over the slot (it would cut the first one off).
//   • space.changeMembers({ emails, … }) / space.rotateKey() — a new key, the config with the old key in its chain, one grant
//     per remaining member (spaceClient.rekey); the same room, link, history and lanes.
//   • a device holding the old key meets `stale_key` → fetches its grant (op 'grant'), opens it with the invite key, checks it
//     against the room's commitment, takes it → 'rekeyed'. No grant → 'removed'; on the list but nothing sealed → 'pending'.
// One scope per app: a member reached only in another app (or only in the Spaces app) gets 'pending' — "ask for a fresh link".
import { enroll, resolveHandle, pqMergeInvite, inviteSlot, pqPublishable, pqUpgradeInvite } from './inviteEnroll.js'
import { checkInbox } from './inviteReceive.js' // collect(): the same reading of the inbox as the Spaces app's
import { genRecipientKey, openBox, commit, combineShares } from './e2ee.js'
import { tokenApp, tokenClaims } from './accountScope.js'
import { GATE_DOMAIN } from './emailFork.js'
import { EMAIL, normalizeDomains, lc, hasOwnGrant, recipientsFor, membersAfter, unseenHidden, stillOnList, dropsForUsers } from './memberChange.js'
import { leaveAfter, soleOwner, splitBook, stayingAfter } from './memberLeave.js' // space.leave(): the list once this member is gone, and who stays
import { leaveAndMaybeDelete, leaveHandover, deleteHandedOver } from './roomDelete.js' // space.leave(): hand over, the last one out deletes
import { ROSTER_DOC } from './roomRoster.js'
import { hide } from './sdkRedact.js'
import { assertNotKept } from './sdkCloudDevice.js'
import { memberHash } from './rosterHash.js'
import { preferredAddresses } from './addPreferred.js' // "Add me to Spaces as @username" (docs/spaces-usernames.md § 13)
import { findInvitee } from './inviteSend.js'
import { rolesOf, roleFor, hasRoles, roleTagFor, roleTagHolders } from './roomRoles.js' // owners and admins by @username tag (docs/spaces-usernames.md § 13.1)

const sdkError = (message, code) => Object.assign(new Error(message), { code })

/** The directory scope a sign-in enrols under: 'app:<the app it speaks for>'; '' for a first-party sign-in (the Spaces app's own). */

/** collect(): a link a sender put in an invitation is used only when it is an https address of this room with its key (#mk= / #us=). */
export function inviteLinkFits (link, room) {
  try {
    const u = new URL(String(link))
    if (u.protocol !== 'https:' || u.username || u.password) return false
    if (u.searchParams.get('room') !== String(room)) return false
    return /(^|[#&])(mk|us)=/.test(u.hash)
  } catch { return false }
}
export function inviteScope (idToken) {
  const app = tokenApp(tokenClaims(idToken))
  return app == null ? '' : 'app:' + app
}

const validState = (s) => !!(s && typeof s === 'object' && s.boxPub && s.boxPriv && typeof s.inbox === 'string' && s.inbox)

export { inviteSlot } // (inviteEnroll.js — the app's enrolment applies the same rule)

/** wb.invite — this account's invite key for this app (see the header). */
export class InviteAccount {
  constructor (wb, { state = null } = {}) {
    this._wb = wb
    this._state = validState(state) ? { ...state } : null
    this._enrolling = null
    this._waiting = new Set() // Spaces told 'pending' for want of this key (adoptGrant) — woken by restore()
    this.status = this._state ? 'held' : 'none' // 'none' | 'held' | 'enrolled' | 'held_elsewhere' | 'failed'
    this._leftFrom = null // the account that signed out of this client (_signedOut), until the next sign-in
    hide(this, ['_wb', '_state', '_waiting', '_leftFrom'])
  }
  // the account copy SAVED (not this client's own) holds `state`'s post-quantum half (sdkBackup.js _inviteSaved)
  _savedHas (state) { const bk = this._wb && this._wb.backup; try { return !!(bk && typeof bk._inviteSaved === 'function' && bk._inviteSaved(state)) } catch { return false } }
  /** What to persist (it holds a private key — keep it as you keep the session), or null. */
  get state () { const k = this._key(); return k ? { ...k } : null }
  // the state handed in, else the account backup's (a restored device), else none
  // ONLY THE SIGNED-IN ACCOUNT'S KEY (side sweep: sdk-invite-collection-keeps-previous-account): a key that names another account or
  // app is not used — a reused client switched accounts and collect() opened the previous account's invitations.
  _key () {
    const b = this._wb && this._wb.backup && this._wb.backup.invite
    if (this._fits(this._state)) {
      // the SAME key in the account backup with another post-quantum half (another device upgraded it — pqBox.mergePqKey): converge
      let m = validState(b) && this._fits(b) && this._backupIsThisAccounts() ? pqMergeInvite(this._state, b) : null
      // …but the backup's copy is THIS client's until a save commits it: a half it carries is confirmed only when the saved account copy
      // holds it (sync sweep 2026-12-05 #9 — the local copy, set just before, confirmed a half no other copy had)
      if (m && m.pqConfirmed && !this._state.pqConfirmed && !this._savedHas(m)) { const { pqConfirmed: _c, ...rest } = m; m = JSON.stringify(rest) === JSON.stringify(this._state) ? null : rest }
      if (m) this._state = m
      return this._state
    }
    if (validState(b) && this._fits(b) && this._backupIsThisAccounts()) { this._state = { ...b }; this.status = 'held'; return this._state }
    return null
  }
  // THE BACKUP A REUSED CLIENT KEPT IS THE PREVIOUS ACCOUNT'S (side sweep round 2): its key may name nobody, so the backup's owner decides —
  // the account signed in when the client switched away from it (witbitz-sdk.js useSession), else the address its gate was made with
  _backupIsThisAccounts () {
    const wb = this._wb, s = wb && wb._session, st = wb && wb.backup && wb.backup._s
    if (!s || !s.email || !st) return true
    const owner = (wb._siriBackupOwners && wb._siriBackupOwners.get(st)) || st.email
    return !owner || lc(owner) === lc(s.email)
  }
  _fits (k) {
    if (!k) return false
    const s = this._wb && this._wb._session
    if (!s || !s.email) return true // nobody signed in: nothing to tell it apart from
    return (k.email == null || lc(k.email) === lc(s.email)) && (k.scope == null || k.scope === inviteScope(s.idToken))
  }
  // the client's account changed (wb.useSession): a key that names nobody cannot be told apart, so it is not carried into the next one
  _accountChanged () {
    this._leftFrom = null
    if (this._state && this._state.email == null) this._state = null
    this.status = this._key() ? 'held' : 'none'
  }
  // A SWITCH THROUGH SIGN-OUT (side sweep round 5): signed out, nothing tells a key that names nobody apart, so the account that left is
  // remembered and the next sign-in is compared with it — another account is a switch; the same one keeps its key. restore() clears it.
  _signedOut (s) { this._leftFrom = s && s.email ? { email: lc(s.email), scope: inviteScope(s.idToken) } : null }
  _signedIn (s) {
    const was = this._leftFrom
    this._leftFrom = null
    if (was && s && (lc(s.email) !== was.email || inviteScope(s.idToken) !== was.scope)) this._accountChanged()
  }
  /** Hand back a persisted state (also `new Witbitz({ invite })`). */
  restore (state) {
    if (!validState(state)) throw sdkError('witbitz: invite.restore needs a state from wb.invite.state', 'invalid_argument')
    this._state = { ...state }; this.status = 'held'; this._leftFrom = null // handed back while signed out: the next account's own
    for (const sp of [...this._waiting]) { this._waiting.delete(sp); try { sp._keyAt = 0; sp._keyMiss = null; sp._kick() } catch { /* */ } } // a Space waiting for a key it could not open tries at once — its grant backoff too (pass 6, K#5: the kicked poll's adoption was refused by it, up to 60 s)
    try { if (typeof this._onRestore === 'function') this._onRestore() } catch { /* the vault's */ }
    return this
  }
  /** Publish this account's invite key for this app (after signIn / refreshSession — the SDK runs it). Idempotent. A slot that
   *  already holds ANOTHER key (another device of this account, without this state) is left as it is: status 'held_elsewhere'
   *  — restore that device's state here, or from the account backup. → the status. */
  async enroll () {
    if (this._enrolling) return this._enrolling
    this._enrolling = this._enroll().finally(() => { this._enrolling = null })
    return this._enrolling
  }
  /** THE INVITATIONS DELIVERED TO THIS ACCOUNT, for this app (side sweep 2026-11-28: `resendInvite` and a member change's invite drop a
   *  sealed invitation in the recipient's inbox, and only the Spaces app read it). Opened with this device's invite key; the inbox
   *  keeps every invitation, so each call returns all of them — remember which rooms you already opened. An attested room's invite
   *  goes to its native app, never here. → [{ room, link, title, from, at }] (`link` for openSpace) */
  async collect () {
    const wb = this._wb, k = this._key()
    if (wb && wb.vault) throw sdkError('witbitz: in vault mode the vault keeps the invite key', 'vault_unsupported')
    if (!k) throw sdkError('witbitz: no invite key on this device — sign in (it publishes one) or invite.restore(state)', 'no_invite_key')
    const client = wb && wb._client
    if (!client || typeof client.inboxFetch !== 'function') throw sdkError('witbitz: this client cannot read an invite inbox', 'unsupported')
    const out = []
    // THE ACCOUNT THAT ASKED (sync sweep 11-29 #2): a sign-out or switch during the read must not hand the previous account's links on
    const whoNow = () => { const s = wb._session; return s && s.email ? lc(s.email) + '|' + inviteScope(s.idToken) : '' }
    const asked = whoNow()
    // a fetch that rejects before any answer is `unreachable` too, as the types say (side sweep: sdk-invite-collection-network-error)
    const n = await checkInbox({ client, inviteKey: k, onInvite: (inv) => {
      if (inv.kind || !inv.room) return false // an attested room's: its native app takes it
      const link = typeof inv.link === 'string' && inv.link ? inv.link : inv.mk ? `https://witbitz.chat/space?room=${encodeURIComponent(inv.room)}#mk=${encodeURIComponent(inv.mk)}${inv.gate ? '&gate=' + encodeURIComponent(inv.gate) : ''}` : ''
      // ANYONE WHO FINDS THE INBOX CAN DROP A BOX (review 11-28): only an https link naming this room and carrying its key is returned,
      // and an invitation cannot date itself into the future; `title` and `from` are the sender's words (untrusted, documented so)
      if (!inviteLinkFits(link, inv.room)) return false
      out.push({ room: String(inv.room), link, title: typeof inv.title === 'string' ? inv.title.slice(0, 200) : '', from: typeof inv.from === 'string' ? inv.from.slice(0, 320) : '', at: Math.min(Number(inv.at) || 0, Date.now()) })
      return true
    } }).catch(() => -1)
    if (whoNow() !== asked || this._key() !== k) throw sdkError('witbitz: the account changed while collecting invitations', 'account_changed')
    if (n < 0) throw sdkError('witbitz: the invite inbox could not be read', 'unreachable')
    const seen = new Set()
    return out.sort((a, b) => b.at - a.at).filter((x) => !seen.has(x.room) && seen.add(x.room)) // the newest invitation per room
  }
  async _enroll () {
    const wb = this._wb, s = wb && wb._session
    if (!s || !s.idToken || !s.email) return this.status
    const client = wb._client
    if (!client || typeof client.dirPut !== 'function' || typeof client.oprf !== 'function') return this.status
    const scope = inviteScope(s.idToken)
    const email = lc(s.email)
    try {
      // NEVER TAKE OVER ANOTHER DEVICE'S SLOT: the box published under this account's handle wins. This device publishes only when
      // the slot is empty or already holds the key this device holds (read AFTER the lookup: a restore may land meanwhile)
      const handle = await resolveHandle(email, client, scope)
      const g = handle ? await client.dirGet(handle, { idToken: s.idToken, ...(scope ? { scope } : {}) }) : null // as its owner: a slot hidden from lookups still answers
      const mine = this._key()
      const usable = mine && (mine.scope == null || mine.scope === scope) && (mine.email == null || lc(mine.email) === email)
      const published = g && g.status === 200 && g.entry && g.entry.boxPub
      // POST-QUANTUM (Step B): this device's key gains its ML-KEM half ONCE, kept (state + backup) before anything is published
      const up = usable ? pqUpgradeInvite(mine) : null
      if (up && up !== mine) { this._state = { ...up }; try { if (wb.backup) wb.backup.setInvite(this._state) } catch { /* */ } }
      const slot = inviteSlot(published ? g.entry.boxPub : null, up ? pqPublishable(up) : null)
      if (slot === 'elsewhere') { this.status = 'held_elsewhere'; return this.status }
      if (slot === 'leave') { this.status = 'held'; return this.status }
      if (!g || (g.status !== 200 && g.status !== 404)) throw new Error('directory_unavailable: ' + ((g && (g.error || g.status)) || 'no answer')) // unknown is not empty: never mint over a slot that may exist
      const keep = (v) => { this._state = { boxPub: v.boxPub, boxPriv: v.boxPriv, inbox: v.inbox, ...(v.handle ? { handle: v.handle } : {}), ...(v.pqConfirmed ? { pqConfirmed: true } : {}), scope, email }; try { if (wb.backup) wb.backup.setInvite(this._state) } catch { /* */ } }
      // the ML-KEM half is published once the account backup holds it (the copy a restore or another device reads)
      // …and only once THAT copy is known to hold this exact seed: save() can return without writing (another account meanwhile, a move
      // in progress, a half-made account) or write a state taken before the seed (sync sweep 2026-12-05 #9) — read back what it committed
      const confirm = async (v) => { if (!wb.backup || !wb.backup.enabled) return false; await wb.backup.save(); return this._savedHas(v) }
      const next = await enroll({ email, idToken: s.idToken, client, genRecipientKey, scope, load: () => (usable ? (up || mine) : null), save: (v) => keep(v), confirm })
      if (next) { keep(next); this.status = 'enrolled' }
      try { if (wb.backup && this._state) wb.backup.setInvite(this._state) } catch { /* the backup is best-effort */ }
    } catch (e) { this._error = String((e && e.message) || e); this.status = this._state ? 'held' : 'failed' }
    return this.status
  }
}

// THE LINK FOLLOWS THE KEY: `#mk=` (or a split room's `#us=…&spc=…`) is replaced; every other mark (gate, tier) stays.
export function relink (link, { mk = null, userShare = null, commit: spc = null } = {}) {
  const s = String(link || '')
  const i = s.indexOf('#')
  if (i < 0) return s
  const keep = s.slice(i + 1).split('&').filter((p) => p && !/^(mk|s|us|spc)=/.test(p))
  const key = userShare ? ['us=' + encodeURIComponent(userShare), ...(spc ? ['spc=' + encodeURIComponent(spc)] : [])] : mk ? ['mk=' + mk] : []
  return s.slice(0, i) + '#' + [...key, ...keep].join('&')
}
const fragParam = (link, k) => { const m = new RegExp('[#&]' + k + '=([^&]*)').exec(String(link)); return m ? decodeURIComponent(m[1]) : '' }

// ON THE LIST, BUT NO KEY THIS DEVICE CAN TAKE: 'pending' once per reason (the poll slows meanwhile) — send this member the link again
function waiting (space, reason) {
  const was = space._keyWait
  space._keyWait = reason
  try { if (space._wb && space._wb.invite) space._wb.invite._waiting.add(space) } catch { /* */ }
  if (was !== reason) space._emit('pending', { room: space.room, reason })
  try { if (typeof space._settleNoKey === 'function') space._settleNoKey('pending', reason) } catch { /* a Space without it */ }
  return null
}

/** The answer to op 'grant', opened with this account's invite key and checked against the room's commitment — one reading for a
 *  Space (below) and a vault (vault-core.js, whose worker holds the key). → { mk, epoch } | { userShare, commit, epoch } (a split
 *  room's new user half) | { removed:true } | { wait: reason } */
export async function openGrant (r, room, invite, { gated: markGated = true } = {}) {
  const gated = (r && r.gated === true) || markGated // the server says so (spaceRoom op grant, only ever true); else the link's mark
  // A LINK SPACE (not email-gated) changed in place seals its key to its members' SIGNING keys, which only the Spaces app holds
  // (rekeyMembers linkProof) — an account has no grant there, so "no grant" is not "removed": ask for the link again
  // (sweep 10-23 #17: the SDK and the vault said 'removed', or waited for ever)
  if (!gated && (!r || r.status === 404 || r.status === 401)) return { wait: 'link_changed' }
  // a VERIFIED room answering 401: the sign-in lapsed — say so (the app asks for one, rekeyMembers.js signInNeeded); it was a silent
  // 'grant_unavailable' (sync sweep 2026-11-14 #6)
  if (gated && r && r.status === 401) return { wait: 'sign_in_required' }
  if (!r || r.status !== 200 || !r.grant) return r && r.status === 404 ? { removed: true } : { wait: 'grant_unavailable' }
  if (r.grant === 'pending') return { wait: 'pending' }
  if (!invite || !invite.boxPriv) return { wait: 'no_invite_key' }
  let g = null
  try { g = JSON.parse(await openBox(JSON.parse(r.grant), invite.boxPriv)) } catch { g = null }
  if (!g || g.room !== room) return { wait: 'grant_unopenable' }
  const epoch = Number(r.epoch) || Number(g.epoch) || 0
  if (g.kind === 'room-split-key' && typeof g.userShare === 'string' && g.userShare && g.commit === r.commit) return { userShare: g.userShare, commit: g.commit, epoch }
  if (g.kind !== 'room-key' || typeof g.mk !== 'string' || (await commit(g.mk)) !== r.commit) return { wait: 'grant_not_current' }
  return { mk: g.mk, epoch }
}

/** This Space met its room's new key: fetch the grant sealed to this account, open it, take it. → { mk } | null (and 'removed' /
 *  'pending' is emitted). */
export async function adoptGrant (space) {
  const wb = space._wb
  const r = await space._client.grant(space.room).catch(() => null)
  const o = await openGrant(r, space.room, wb && wb.invite && wb.invite._key(), { gated: !!space._gated })
  if (o.removed) { if (space._keyWait !== 'removed') { space._keyWait = 'removed'; space._emit('removed', { room: space.room }) } try { if (typeof space._settleNoKey === 'function') space._settleNoKey('removed') } catch { /* */ } return null }
  if (o.wait) return o.wait === 'grant_unavailable' ? null : waiting(space, o.wait)
  if (o.userShare) {
    // a split room: the grant is the new USER half; the app's half did not change — mk ⊕ old user half
    const oldShare = fragParam(space.shareLink, 'us')
    const app = oldShare && space._mk ? combineShares(space._mk, oldShare) : null
    const mk = app ? combineShares(o.userShare, app) : null
    if (!mk || (await commit(mk)) !== o.commit) return waiting(space, 'split_unpaired')
    space._setKey(mk, o.epoch, { userShare: o.userShare, commit: o.commit })
    return { mk }
  }
  space._setKey(o.mk, o.epoch)
  return { mk: o.mk }
}

// Who the room has now: the advertised addresses, and the members whose email the guest book shows (a hidden address is only
// its hash in the config — the book is where a removed hidden member can still be named)
async function currentMembers (space, cfg) {
  const al = (cfg && cfg.allow) || {}
  // ⛔ A FAILED READ IS NOT AN EMPTY BOOK (state machines pass 7, F#6; the app's V#6): read as "nobody has joined", a member the
  //   book alone names (a hidden address, a domain, an @username) fell out of the list — a change removed them with no word, and
  //   rotateKey left them out of the new key while it reported success. The read failing fails the call; nothing changes.
  const book = await space._client.state(space.room, space._mk, ROSTER_DOC).catch(() => null)
  if (!book || (book.status !== undefined && book.status !== 200)) throw sdkError('witbitz: who has joined this Space could not be read — nothing has changed; try again', 'book_unavailable')
  const seen0 = Object.values(book.seen || {}).filter((x) => x && !x.left).map((x) => x.email).filter((e) => typeof e === 'string' && e)
  // a room changed in place keeps its guest book — those already removed are still in it; only the people on the list count
  // (the app's rule, memberChange.stillOnList; sweep 10-23 #5: the SDK gave them the new key back)
  const onList = await stillOnList(cfg, space.room, Object.values(book.seen || {}).filter((x) => x && x.email && !x.left)).catch(() => null) // the records: a person in by @username is on by the entry they came in by (sync sweep 11-23 #2)
  const seen = onList ? seen0.filter((e) => onList(e, '')) : seen0
  const emails = [...new Set([...(Array.isArray(al.emails) ? al.emails : []), ...seen].map(lc))]
  const rt = rolesOf(cfg) // ownerTags/adminTags: the roles held by @username tag (§ 13.1) — a change that does not touch them carries them
  return { book, emails, owners: ((cfg.owners && cfg.owners.emails) || []).map(lc), admins: ((cfg.admins && cfg.admins.emails) || []).map(lc), ownerTags: rt.ownerTags, adminTags: rt.adminTags }
}

/** This session's tag for the Space (its @username's, op user mode tag) — a role it holds by its tag (§ 13.1). → [tag] | [] */
async function ownTags (space) {
  const wb = space._wb
  const w = wb && wb.usernames ? await wb.usernames.mine().catch(() => null) : null
  if (!w || !w.username) return []
  const c = (wb && wb._client) || space._client
  const t = typeof c.userTag === 'function' ? await c.userTag(w.username, space.room).catch(() => null) : null
  return t && t.status === 200 && typeof t.tag === 'string' && t.tag ? [t.tag] : []
}

const epochOf = (cfg) => (Array.isArray(cfg && cfg.keyChain) ? cfg.keyChain.length : 0) // the epoch a config was read at (= the app's rekeyToWant)
async function rekeyNow (space, { members, stay, allowAfter, expectEpoch = null, book, extra = [] }) { // extra: grants at a tag (a member added as their @username — § 13)
  const me = lc(space._wb && space._wb._session && space._wb._session.email)
  const wb = space._wb
  const scope = inviteScope(wb._session.idToken)
  if (!wb.invite._key()) await wb.invite.enroll()
  const people = Object.values(book.seen || {})
  const retained = await stillOnList({ keyChain: [{ epoch: expectEpoch }], allow: allowAfter }, space.room, people)
  const domains = new Set(normalizeDomains(allowAfter?.domains))
  const joined = people.filter(p => p && !p.left && p.email && retained(p.email) &&
    (domains.has(lc(p.email).split('@')[1]) || p.entries?.some(e => typeof e === 'string' && e.startsWith('u:')))).map(p => lc(p.email))
  const found = await recipientsFor(space.room, [...stay, ...joined], wb._client || space._client, { scope, allow: allowAfter, people }) // include observed retained legacy handles, never arbitrary roster emails
  const recipients = [...found.recipients, ...extra.filter((x) => !found.recipients.some((r) => r.mh === x.mh))], { unreachable, pending } = found
  if (!await hasOwnGrant(recipients, space.room, me, () => ownTags(space))) throw sdkError('witbitz: this account has no invite key for this app yet (wb.invite.status: ' + wb.invite.status + ') — restore wb.invite.state from the device that has it', 'no_invite_key')
  const split = space._split ? { userShare: fragParam(space.shareLink, 'us') } : null
  if (space._split && !split.userShare) throw sdkError('witbitz: this split Space was not opened from its link — its user half is unknown here', 'invalid_argument')
  const r = await space._client.rekey(space.room, space._mk, { ...(members ? { members } : {}), recipients: recipients.map(({ mh, boxPub }) => ({ mh, boxPub })), pending: [...pending, ...unseenHidden(allowAfter, recipients, pending)], by: me, ...(split ? { split } : {}), ...(Number.isInteger(expectEpoch) ? { expectEpoch } : {}) }).catch(() => null) // ONE SNAPSHOT (docs/state-machines.md V#5, the SDK's twin K#1): the change was planned at this epoch — a key adopted on the way (the healing client's retry) must not apply it to another
  if (!r || r.status !== 200 || !(r.newMk || r.newShare)) { // a split room in a vault: the worker keeps the key and answers only the new share (sweep 10-23 #3; the app's rekeyMembers takes it too)
    if (!r || !r.status || r.status >= 500 || r.status === 200) throw sdkError('The service did not confirm the new key. Refresh this Space to check its current membership before trying again.', 'rekey_unknown')
    const code = r && r.error === 'stale_epoch' ? 'changed_meanwhile' : (r && r.error) || 'rekey_failed'
    throw Object.assign(new Error('witbitz: the key was not changed — nothing has changed' + (r && r.reason ? ` (${r.reason})` : '')), { code, status: r && r.status })
  }
  space._setKey(r.newMk || null, r.epoch, r.newShare ? { userShare: r.newShare, commit: r.newCommit } : null)
  return { epoch: r.epoch, unreachable: unreachable.filter((e) => e !== me) }
}

export async function sessionRole(space, cfg, email = space._wb?._session?.email) {
  if (!email) return ''
  const direct = roleFor(cfg, { email })
  if (direct === 'owner') return direct
  const roles = rolesOf(cfg)
  if (!roles.ownerTags.length && !roles.adminTags.length) return direct
  return roleFor(cfg, { email, tags: await ownTags(space) })
}

/** May this session change this Space (`what`: 'changeMembers' | 'rotateKey')? Throws the refusal; → { cfg, me }. Exported so a
 *  vault checks BEFORE it asks the person (sweep 10-23 #21). */
export async function changeable (space, what) {
  const wb = space._wb
  if (!wb || !wb._session || !wb._session.email) throw sdkError(`witbitz: ${what} needs a signed-in session (wb.signIn)`, 'sign_in_required')
  if (typeof space._client.rekey !== 'function' || typeof space._client.grant !== 'function') throw sdkError(`witbitz: ${what} is not available on this client`, 'not_supported')
  const read = () => space._client.getConfig(space.room, space._mk).catch(() => null)
  let cfg = await read()
  // A SLEEPING CONFIDENTIAL SPACE (sweep 10-24 #3): a config read does not wake its enclave, so it fails — wake it, read again
  if (!cfg && wb._enc && wb._enc.rooms && wb._enc.rooms.has(space.room) && typeof wb._encWake === 'function') {
    try { await wb._encWake(space.room, { tries: 8 }) } catch { /* the read below says it */ }
    cfg = await read()
  }
  if (!cfg) throw sdkError(`witbitz: couldn’t read this Space’s members — try ${what} again shortly`, 'config_unavailable')
  if (cfg.admission !== 'email') throw sdkError(`witbitz: only an email-gated Space changes ${what === 'rotateKey' ? 'its key' : 'its members'}`, 'invalid_argument')
  const me = lc(wb._session.email)
  if (!hasRoles(cfg)) throw sdkError('witbitz: this Space has no owners or admins — only the Spaces app can change it (its creator)', 'not_admin')
  // a role held by this account's @username tag (§ 13.1) counts as one held by its email
  if (!await sessionRole(space, cfg, me)) throw sdkError('witbitz: only an owner or an admin changes this Space', 'not_admin')
  return { cfg, me }
}

// the same people on the list (emails, hashes, domains, advertised usernames) — whatever the order
const sameList = (a, b) => { const k = (x) => JSON.stringify(['emails', 'mh', 'domains'].map((f) => [...((x && Array.isArray(x[f])) ? x[f] : [])].map(String).sort()).concat([((x && Array.isArray(x.users)) ? x.users : []).map((u) => String(u && u.handle)).sort()])); return k(a) === k(b) }
/** THE LIST A CHANGE ENDS WITH, in the config's own shape (the app's rule, rekeyMembers + memberChange; sweep 10-23 #6):
 *  membersAfter's list; someone removed who is also on it by @username loses exactly those entries — the ones the server
 *  recorded at their sign-in (roster_seen `entries`) and their tag; every other hashed entry stays (replacing `mh` with the
 *  stated emails' hashes dropped every member added by @username); a NEW hidden member (stated, not shown) is admitted by
 *  its hash. `book()` → the guest book read ({ seen }); `tagOf(username)` → its tag for this room. */
export async function listAfter (cfg, room, want, { book, tagOf } = {}) {
  // A tag-only member's email is visible in the guest book, but is not part of the SDK's email-list contract.
  // Keep them unless the caller can actually name their admission entry; do not silently drop their tag.
  const al = cfg.allow || {}, hashes = new Set(al.mh || [])
  const known = []
  for (const e of want.known || []) {
    if ((al.emails || []).map(lc).includes(lc(e)) || hashes.has(await memberHash(lc(e), room))) known.push(e)
  }
  want = { ...want, known }
  let m = await membersAfter(cfg, want, room)
  if (m.removed.length) {
    const b = typeof book === 'function' ? await book() : null
    const gone = new Set(m.removed.map(lc)), recs = Object.values((b && b.seen) || {}).filter((x) => x && gone.has(lc(x.email)))
    const drop = await dropsForUsers(room, recs.map((x) => x.user).filter(Boolean), { tagOf })
    for (const x of recs) for (const k of (Array.isArray(x.entries) ? x.entries : [])) if (typeof k === 'string' && k.startsWith('mh:')) drop.mh.push(k.slice(3))
    m = await membersAfter(cfg, { ...want, drop }, room)
  }
  const shownSet = new Set((m.allow.emails || []).map(lc))
  const newHidden = await Promise.all([...new Set([...(want.emails || []), ...(want.owners || []), ...(want.admins || [])].map(lc))].filter((e) => !shownSet.has(e)).map((e) => memberHash(e, room)))
  const mh = [...new Set([...(Array.isArray(m.allow.mh) ? m.allow.mh : []), ...newHidden])]
  if (mh.length) m.allow.mh = mh; else delete m.allow.mh
  return m
}

/** WHAT changeMembers(admission) WILL DO, before it does it: the list after (listAfter — hidden members counted) and `roles`, true
 *  when nobody's access changes (only who manages it; the key stays). One rule for the SDK's change and the vault's question
 *  (sync sweep 10-26 #3: the vault compared only the shown addresses). `cfg`: the config changeable() read, else it is read. */
export async function planMembers (space, admission = {}, cfg = null) {
  if (admission.domains !== undefined && (!Array.isArray(admission.domains) || admission.domains.some(d => typeof d !== 'string' || !GATE_DOMAIN.test(lc(d).replace(/^@/, ''))))) throw sdkError('witbitz: invalid admission domain', 'invalid_argument')
  if (!cfg) cfg = (await changeable(space, 'changeMembers')).cfg
  const emails = [...new Set((Array.isArray(admission.emails) ? admission.emails : []).map(lc).filter(Boolean))]
  if (!emails.length) throw sdkError('witbitz: changeMembers needs admission.emails (the whole list)', 'invalid_argument')
  // An @username is not an email: the SDK cannot add one (intended.md) — say so instead of reporting it unreachable (sync sweep 2026-11-23)
  const handle = [...emails, ...(Array.isArray(admission.owners) ? admission.owners : []), ...(Array.isArray(admission.admins) ? admission.admins : [])].find(e => !EMAIL.test(lc(e)))
  if (handle !== undefined) throw sdkError(`witbitz: changeMembers takes email addresses only (${handle})`, 'invalid_argument')
  const cur = await currentMembers(space, cfg)
  const want = {
    emails,
    ...(Array.isArray(admission.domains) ? { domains: admission.domains } : {}),
    owners: Array.isArray(admission.owners) ? admission.owners.map(lc) : cur.owners,
    admins: Array.isArray(admission.admins) ? admission.admins.map(lc) : cur.admins,
    shown: admission.advertise === true ? emails : admission.advertise === false ? [] : Array.isArray(admission.advertise) ? admission.advertise : ((cfg.allow && cfg.allow.emails) || []).map(lc).filter((e) => emails.includes(e)),
  }
  const c = (space._wb && space._wb._client) || space._client
  const tagOf = async (u) => { const t = typeof c.userTag === 'function' ? await c.userTag(u, space.room).catch(() => null) : null; return t && t.status === 200 ? t.tag : '' }
  const domains = normalizeDomains(want.domains ?? cfg.allow?.domains)
  const admitted = address => emails.includes(address) || domains.includes(address.split('@')[1])
  for (const role of ['owners', 'admins']) {
    if (Array.isArray(admission[role])) {
      const outside = want[role].find(address => !admitted(address))
      if (outside) throw sdkError('A manager must already be admitted by email or domain: ' + outside, 'invalid_argument')
    } else {
      const retained = []
      for (const address of want[role]) {
        if (admitted(address) || (!cur.emails.includes(address) && cfg.allow?.mh?.includes(await memberHash(address, space.room)))) retained.push(address)
      }
      want[role] = retained
    }
  }
  // ROLES BY @USERNAME TAG (docs/spaces-usernames.md § 13.1; the owner, 2026-11-29). `admission.ownerTags` / `adminTags` (members()'s) state
  // them in full; unstated, the room's are kept — but where `owners` / `admins` are stated, a tag whose holder the guest book names by an
  // email left out of that list is dropped (lowered), and an email stated for someone who holds the role by tag stays their tag.
  const roleTags = [...cur.ownerTags, ...cur.adminTags, ...(Array.isArray(admission.ownerTags) ? admission.ownerTags : []), ...(Array.isArray(admission.adminTags) ? admission.adminTags : [])]
  const held = roleTags.length ? await roleTagHolders(Object.values((cur.book && cur.book.seen) || {}), roleTags, { room: space.room, userTag: typeof c.userTag === 'function' ? (n, r) => c.userTag(n, r) : null }) : new Map()
  const holderEmail = (t) => (held.get(t) && held.get(t).email) || ''
  const roleUsers = Object.fromEntries([...held].filter(([, h]) => h.user).map(([t, h]) => [t, h.user]))
  const tagWant = {}
  for (const [role, key] of [['owners', 'ownerTags'], ['admins', 'adminTags']]) {
    if (admission[key] !== undefined) {
      if (!Array.isArray(admission[key]) || admission[key].some((t) => typeof t !== 'string' || !t)) throw sdkError(`witbitz: admission.${key} is a list of the tags members() reports`, 'invalid_argument')
      tagWant[key] = [...new Set(admission[key])]
    } else if (Array.isArray(admission[role])) { const stated = new Set(want[role]); tagWant[key] = cur[key].filter((t) => { const e = holderEmail(t); return !e || stated.has(e) }) } else tagWant[key] = [...cur[key]]
    const byTag = new Set(tagWant[key].map(holderEmail).filter(Boolean))
    want[role] = want[role].filter((e) => !byTag.has(e))
  }
  // SOMEONE MADE AN OWNER OR ADMIN NOW, as they prefer: by the room's tag for their @username (the email door names it, only where "find
  // me by email" is on), once the server takes tag roles (roleTagFor: `roles: true`); otherwise by the email, as before.
  {
    const granted = [...want.owners.filter((e) => !cur.owners.includes(e)).map((e) => ['owners', e]), ...want.admins.filter((e) => !cur.admins.includes(e) && !cur.owners.includes(e) && !want.owners.includes(e)).map((e) => ['admins', e])]
    const pref = granted.length ? await preferredAddresses([...new Set(granted.map(([, e]) => e))], { client: c }).catch(() => null) : null
    for (const { email, username } of (pref && pref.learned) || []) {
      const t = await roleTagFor(c, username, space.room)
      if (!t) continue
      roleUsers[t] = username
      for (const [role, e] of granted) if (e === email) { want[role] = want[role].filter((x) => x !== email); tagWant[role === 'owners' ? 'ownerTags' : 'adminTags'].push(t) }
    }
  }
  want.ownerTags = [...new Set(tagWant.ownerTags)]
  want.adminTags = [...new Set(tagWant.adminTags)].filter((t) => !want.ownerTags.includes(t))
  // HOW A NEW MEMBER IS ADDED IS THEIR PREFERENCE (docs/spaces-usernames.md § 13; owner, 2026-11-29): an address NEW to the list
  // (not shown, not a manager, not yours) whose person prefers their @username — the email door names it, only where "find me by
  // email" is on — goes on the list as the room's TAG for that name: the other members never get the email. Its grant is sealed at
  // the tag to the key the name's own door gives (the app's rekeyMembers usersToAdd). Any lookup that fails: the email, as before.
  const asUsers = []
  {
    const hiddenNow = new Set(Array.isArray(cfg.allow?.mh) ? cfg.allow.mh : [])
    const fresh = []
    for (const e of want.emails) {
      if (e === lc(space._wb?._session?.email) || cur.emails.includes(e) || want.owners.includes(e) || want.admins.includes(e) || (want.shown || []).map(lc).includes(e)) continue
      if (hiddenNow.has(await memberHash(e, space.room))) continue
      fresh.push(e)
    }
    const pref = fresh.length ? await preferredAddresses(fresh, { client: c }).catch(() => null) : null
    const scope = space._wb?._session?.idToken ? inviteScope(space._wb._session.idToken) : undefined
    for (const { email, username } of (pref && pref.learned) || []) {
      const tag = await tagOf(username)
      const f = tag ? await findInvitee({ username, ...(scope ? { scope } : {}) }, c).catch(() => null) : null
      if (tag && f && f.ok && f.entry && f.entry.boxPub) asUsers.push({ email, username, tag, boxPub: f.entry.boxPub })
    }
    if (asUsers.length) { const conv = new Set(asUsers.map((x) => x.email)); want.emails = want.emails.filter((e) => !conv.has(e)) }
  }
  const m0 = await listAfter(cfg, space.room, { ...want, known: cur.emails }, { book: () => cur.book, tagOf })
  const m = asUsers.length ? { ...m0, allow: { ...m0.allow, mh: [...new Set([...(Array.isArray(m0.allow.mh) ? m0.allow.mh : []), ...asUsers.map((x) => x.tag)])] } } : m0
  // a STATED role tag is one admission() reported (a role held now) or a tag on the new list — anything else names nobody, refused, never written
  { const known = new Set([...(Array.isArray(m.allow.mh) ? m.allow.mh : []), ...cur.ownerTags, ...cur.adminTags]); const stray = [...(Array.isArray(admission.ownerTags) ? admission.ownerTags : []), ...(Array.isArray(admission.adminTags) ? admission.adminTags : [])].find((t) => !known.has(t)); if (stray) throw sdkError('witbitz: a role tag must be one admission() reports, or name someone on the list (' + String(stray).slice(0, 8) + '…)', 'invalid_argument') }
  // ⛔ NOT YOURSELF, SILENTLY (second review, 2026-11-27): a manager the new list does not admit is dropped (545f3a97f, so a role cannot
  //   admit anyone) — a manager who leaves THEIR OWN address off the whole list would lose the Space with no word. Refused by name
  //   instead: they add it, or leave the Space. Asked of the change itself (`m.removed`), so a manager who stays by a domain, a
  //   hidden-member hash or an @username tag is not refused.
  const actor = lc(space._wb?._session?.email)
  if (actor && (cur.owners.includes(actor) || cur.admins.includes(actor)) && (m.removed || []).map(lc).includes(actor)) {
    throw sdkError('witbitz: your own address is not on the new list — add it, or leave the Space instead', 'invalid_argument')
  }
  return { emails, cur, want, m, asUsers, roleUsers, epoch: epochOf(cfg), actor: lc(space._wb?._session?.email), roles: !asUsers.length && !m.removed.length && sameList(cfg.allow, m.allow) }
}

/** space.changeMembers(admission) — `admission`: { emails, domains?, admins?, owners?, advertise? }, the list stated in FULL,
 *  as fork() takes it. → { inPlace:true, epoch, link, removed, added, unreachable } */
export async function changeMembers (space, admission = {}, approved = null) {
  await assertNotKept(space)
  const { cfg, me } = await changeable(space, 'changeMembers')
  const plan = await planMembers(space, admission, cfg)
  const approvalFields = p => {
    const { book, ...cur } = p.cur
    const admissions = Object.values(book?.seen || {}).filter(x => x && !x.left).map(x => JSON.stringify([lc(x.email), x.user || '', [...(x.entries || [])].sort()])).sort()
    return JSON.stringify({ ...p, cur, admissions })
  }
  if (approved && approvalFields(plan) !== approvalFields(approved)) throw sdkError('Space membership changed during confirmation. Review it again.', 'config_changed')
  const { emails, cur, want, m, roles, asUsers = [] } = plan
  // A ROLE CHANGE NEEDS NO NEW KEY (the app's decision 4, verifiedMove.js; sweep 10-23 #16): nobody's access changes, so the
  // room keeps its key and the config changes in place (op 'config'). A server that does not take it yet answers
  // config_immutable / not_enabled: then the change is made as before, by a re-key.
  if (roles && typeof space._client.setConfig === 'function') {
    const r = await space._client.setConfig(space.room, space._mk, { admins: m.admins, owners: m.owners }, space._who ? space._who() : 'An admin').catch(() => null)
    if (r && r.status === 200) return { inPlace: true, roles: true, epoch: space.epoch, link: space.shareLink, removed: [], added: [], unreachable: [] }
    if (!r || !r.status || r.status >= 500) throw sdkError('The service did not confirm the role change. Refresh the membership list before trying again.', 'config_unknown')
    if (!(r && (r.error === 'config_immutable' || r.error === 'not_enabled'))) throw Object.assign(new Error('witbitz: the roles were not changed — nothing has changed' + (r && r.reason ? ` (${r.reason})` : '')), { code: (r && r.error) || 'config_failed', status: r && r.status })
  }
  const stay = [...new Set([...want.emails, ...want.owners, ...want.admins, me])]
  const { epoch, unreachable } = await rekeyNow(space, { members: { allow: m.allow, owners: m.owners, admins: m.admins }, stay, allowAfter: m.allow, expectEpoch: epochOf(cfg), book: cur.book, extra: asUsers.map(({ email, tag, boxPub }) => ({ email, mh: tag, boxPub })) })
  // added = on neither list before: not an address the room showed or its book knew, and not a hidden address's hash — an address
  // added as its person's @username (§ 13) is reported by that name
  const hidden = new Set(Array.isArray(cfg.allow && cfg.allow.mh) ? cfg.allow.mh : [])
  const before = new Set(cur.emails)
  const byName = new Map(asUsers.map((x) => [x.email, '@' + x.username]))
  const added = []
  for (const e of emails) if (byName.has(e)) added.push(byName.get(e)); else if (!before.has(e) && !hidden.has(await memberHash(e, space.room))) added.push(e)
  return { inPlace: true, epoch, link: space.shareLink, removed: m.removed, added, unreachable }
}

/** space.rotateKey() — the same members, a new key (a lost phone, a link sent to the wrong place). → { inPlace:true, rotated:true, epoch, link, unreachable } */
export async function rotateKey (space) {
  const { cfg, me } = await changeable(space, 'rotateKey')
  const cur = await currentMembers(space, cfg)
  const stay = [...new Set([...cur.emails, ...cur.owners, ...cur.admins, me])]
  const { epoch, unreachable } = await rekeyNow(space, { members: null, stay, allowAfter: cfg.allow || {}, expectEpoch: epochOf(cfg), book: cur.book })
  return { inPlace: true, rotated: true, epoch, link: space.shareLink, unreachable }
}

/** space.leave() — THIS MEMBER LEAVES a verified Space (the app's ⋯ → Leave Space; the owner, 2026-12-07). Their marks and delete
 *  secrets handed over (op `leave`) — the last one out deletes the Space; otherwise the member change that takes only them off
 *  (agent/roomRekey.checkLeave), the new key sealed to everyone who stays and not to them.
 *  → { left: true, last?, deleted?, queued?, lapses? } | throws: 'sign_in_required', 'config_unavailable' (try again), 'not_verified',
 *  'book_unavailable', 'identity_unknown' (try again), 'last_owner', 'admitted_by_domain', 'enclave_warming' (try again),
 *  'leave_failed', 'not_removed' (left, but still on the list — try again). */
export async function leaveSpace (space) { // no assertNotKept: a Space the cloud device keeps has only you in it — leaving deletes it, and the device drops it at its next tick
  const wb = space._wb
  const me = lc(wb && wb._session && wb._session.email)
  if (!me) throw sdkError('witbitz: sign in to leave this Space', 'sign_in_required')
  const read = () => typeof space._client.getConfig === 'function' ? space._client.getConfig(space.room, space._mk).catch(() => null) : null
  let cfg = await read()
  // A SLEEPING CONFIDENTIAL SPACE (the 12-07 sync sweep #12; changeable()'s wake): its settings cannot be read until its enclave is up —
  // never "not verified" for a read that failed
  if (!cfg && wb._enc && wb._enc.rooms && wb._enc.rooms.has(space.room) && typeof wb._encWake === 'function') {
    try { await wb._encWake(space.room, { tries: 8 }) } catch { /* the read below says it */ }
    cfg = await read()
  }
  if (!cfg) throw sdkError('witbitz: couldn\u2019t read this Space\u2019s members — nothing has changed; try leave() again shortly', 'config_unavailable')
  if (cfg.admission !== 'email') throw sdkError('witbitz: only a verified Space is left this way — wb.account.forget(room) drops another Space from your list', 'not_verified')
  // A DIRECT CHAT IS DELETED, NOT LEFT (the owner, 2026-12-10; as the app, space.js canLeave): leaving would re-key a chat of two for the
  // other person alone. Refused before anything is sent; forgetting it drops it from the account's list, as the app's Delete does.
  if (cfg.direct === true) throw sdkError('witbitz: a direct chat is not left — delete it instead: wb.account.forget(room) drops it from your list', 'direct_chat')
  const book = await space._client.state(space.room, space._mk, ROSTER_DOC).catch(() => null)
  if (!book || (book.status !== undefined && book.status !== 200)) throw sdkError('witbitz: who has joined this Space could not be read — nothing has changed; try again', 'book_unavailable')
  const people = Object.values(book.seen || {})
  const tags0 = await ownTags(space)
  // THIS MEMBER'S RECORDS (the 12-07 sync sweep #7, #8): by email, or — in by @username alone, served without one — by the name or a tag
  const named = wb.usernames ? await wb.usernames.mine().catch(() => null) : null
  const sb = splitBook(people, { me, username: (named && named.username) || '', tags: tags0 })
  if (sb.unplaced) throw sdkError('witbitz: which of this Space\u2019s members you are could not be told — nothing has changed; try again', 'identity_unknown') // stop BEFORE the leave is recorded
  const entries = sb.mine.flatMap((p) => Array.isArray(p.entries) ? p.entries : [])
  const tags = [...new Set([...tags0, ...entries.filter((x) => typeof x === 'string' && x.startsWith('mh:')).map((x) => x.slice(3))])] // a tag the lookup missed is still the entry they came in by
  if (sb.othersIn && soleOwner(cfg, { me, tags })) throw sdkError('witbitz: you are this Space\u2019s only owner — make someone else an owner first (changeMembers), then leave', 'last_owner')
  const after = await leaveAfter(cfg, space.room, { me, tags, entries })
  if (after.error === 'admitted_by_domain') throw sdkError('witbitz: you are in this Space by your email\u2019s domain — an owner can take you off', 'admitted_by_domain')
  if (typeof space._client.leave !== 'function') throw sdkError('witbitz: this client cannot leave a Space', 'unsupported')
  // WHO STAYS, worked out before anything is sent (the 12-07 sync sweep #2): the guest book's members still on the list, as a rotation
  const stay = after.error ? [] : await stayingAfter(cfg, after, space.room, people, { me, stillOnList })
  const er = wb.erasure
  const key = er && typeof er._key === 'function' ? await er._key().catch(() => null) : null
  const dropKeys = er && typeof er._dropKeys === 'function' ? er._dropKeys() : []
  const out = await leaveAndMaybeDelete(space.room, {
    post: (h) => space._client.leave(space.room, space._mk, { ...h, self: true }),
    handover: (r) => leaveHandover(r, { keys: key ? [key] : [], dropKeys }),
    del: (r, h, opts) => deleteHandedOver(r, h, { ...opts, url: wb._roomDeleteEndpoint(), fetchImpl: (...a) => wb._fetch(...a) }),
  })
  if (out.warming) throw sdkError('witbitz: this confidential Space is waking up — nothing has changed; try again in a minute', 'enclave_warming')
  if (out.lastOwner) throw sdkError('witbitz: you are this Space\u2019s only owner — make someone else an owner first (changeMembers), then leave', 'last_owner') // the server's own count (sweep #7): nothing was recorded
  if (!out.left) throw sdkError('witbitz: could not leave this Space — nothing has changed; try again', 'leave_failed')
  if (out.last) return { left: true, last: true, deleted: !!out.deleted, ...(out.queued ? { queued: true } : {}), ...(out.lapses ? { lapses: true } : {}), ...(out.refused ? { refused: out.refused } : {}) } // lapses: an older Space with no delete commitment — it lapses when idle
  if (after.error) return { left: true }
  const scope = inviteScope(wb._session.idToken)
  const found = await recipientsFor(space.room, stay, wb._client || space._client, { scope, allow: after.allow, people })
  const own = new Set(after.ownHashes)
  const recipients = found.recipients.filter((x) => !own.has(x.mh))
  const pending = found.pending.filter((h) => !own.has(h))
  const split = space._split ? { userShare: fragParam(space.shareLink, 'us') } : null
  const members = { allow: after.allow, ...(after.owners !== undefined ? { owners: after.owners } : {}), ...(after.admins !== undefined ? { admins: after.admins } : {}) }
  const r = await space._client.rekey(space.room, space._mk, { members, expectEpoch: epochOf(cfg), recipients: recipients.map(({ mh, boxPub }) => ({ mh, boxPub })), pending: [...pending, ...unseenHidden(after.allow, recipients, pending)].filter((h) => !own.has(h)), by: (space._who ? space._who() : '') || me, leave: true, ...(split ? { split } : {}) }).catch(() => null)
  if (!r || r.status !== 200) throw Object.assign(new Error('witbitz: you left, but were not taken off the members' + (r && r.reason ? ` (${r.reason})` : '') + ' — call leave() again'), { code: 'not_removed', status: r && r.status })
  return { left: true }
}
