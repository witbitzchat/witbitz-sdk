// sdkAccountSections.js — THE SPACES APP'S OPTIONAL ACCOUNT SECTIONS FOR A BUILDER (docs/sdk-account-format-plan.md phase 5,
// decision 7; the owner, 2026-11-13: "yes. Do 1-5" — no section named, so the plan's examples). `wb.account.contacts`, `.name`
// and `.roomDefaults`: each is read and written in the SAME doc, field and shape the Spaces app uses, in the account's index room
// (sdkAccount.js indexRoomOf), sealed under the app's account-store key (loc.app, as phase 3's `xindex`), and merged by the app's
// OWN rules — imported, never copied:
//   contacts      `xindex2.contacts`   store.js mergeContactLists (a row by its email / @username / agent id; a newer `at` wins;
//                                      a removal is a `deleted` row) + dedupePeople, at most 1000 — as saveContacts keeps them
//   name          `xindex.name`        the app's rule: one name for the account, trimmed to 24; an empty name never replaces one
//   roomDefaults  `xroom-defaults`     roomDefaultPrefs.js: writeRoomDefaults stamps each changed option, mergeRoomDefaults keeps
//                                      the later edit per option (temporary and private assistants never both on)
// OPT-IN: a section reads nothing until the app first uses it (get, a change, on('change')); a builder that never does sees no
// request and no change. Once used, every account sync (the stream, the minute poll — sdkAccount.js _sync) reads it again and
// fires 'change' when another device moved it. A write lands only over the version read (409 → read, merge, again), never after
// a read that was not definitive (the clobber rule), and keeps every other field of the doc as it was: the index sync (xindex)
// and the vault keep (xindex2) write these docs too, each carrying what it does not own (sdkAccountDoc.js toAppIndex, vaultKeep.js
// keepToApp). No SDK release before 3.24.0 reads or writes any of the three docs.
import { mergeContactLists, normContact, dedupePeople, contactKey } from './store.js'
import { cleanRoomDefaults, writeRoomDefaults, ROOM_DEFAULTS_DOC } from './roomDefaultPrefs.js'
import { sealDoc } from './accountSeal.js'
import { BLOCKS_DOC, cleanBlocks, mergeBlocks, isBlocked } from './blocks.js' // blocks: the app's list and its rules
import { CHAT_LOCKS_DOC, cleanChatLocks, mergeChatLocks, validPin, newSalt, saltsOf, newLockId, stretchPin, pinIdFor, addLock, dropLock, dropCodeSessionLock, codeTarget, lockOfTarget, liveLocks, accountTries, wrongTryIn, deleteLockedTargets } from './chatLock.js'

const fail = (code, msg, extra = {}) => Object.assign(new Error('witbitz: ' + msg), { code, ...extra })
const canon = (x) => JSON.stringify(x === undefined ? null : x)
const copy = (x) => (x === null || x === undefined ? null : JSON.parse(JSON.stringify(x)))
const obj = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? x : null)

class Section {
  /** @param {object} spec { doc, of(doc) → value, apply(doc, change) → the doc to write, or null when nothing moves, calls } */
  constructor (ix, spec) { this._ix = ix; this._spec = spec; this._calls = spec.calls; this._val = null; this._master = null; this._used = false; this._fns = new Set(); this._remote = false; this._have = false }
  /** What this device last read (null before the first read, and for another account). */
  get value () { if (this._remote) return copy(this._val); const s = this._ix._backup._s; return s && s.master === this._master ? copy(this._val) : null }
  /** Read it now. */
  async get () { return this._pass(null) }
  /** 'change': fn(value) when a read finds that another device changed it. */
  on (ev, fn) { if (ev === 'change' && typeof fn === 'function') { this._fns.add(fn); if (!this._used && this._ix.enabled) this._pass(null).catch(() => null) } return this }
  off (ev, fn) { this._fns.delete(fn); return this }
  _seen (v, fire = false) { const was = this._val; this._remote = true; this._val = v; if (fire && canon(was) !== canon(v)) this._fire(v) } // in a vault: what the vault read
  _fire (v) { for (const fn of [...this._fns]) { try { fn(copy(v)) } catch { /* the app's callback */ } } } // a copy of the set: a listener that rebinds itself must not hear this change twice
  async _pass (change) {
    const ix = this._ix, d = this._spec.doc
    if (!ix.enabled) throw fail('not_enabled', 'turn the account on first (wb.backup.enable or restore)')
    this._used = true
    const s0 = ix._backup._s, moved = () => { if (ix._backup._s !== s0) throw fail('account_changed', 'the account changed on this device during the call') }
    for (let i = 0; i < 5; i++) {
      const loc = await ix._where(); moved()
      if (this._master !== loc.master) { this._master = loc.master; this._val = null; this._have = false }
      if (!loc.made && !(s0.device && s0.device.made)) { await ix._ensureRoom(loc); moved() } // the index room, made once (as the sync does)
      const got = await ix._read(loc, d, loc.app); moved()
      if (!got.ok) throw fail(got.unopenable ? 'unopenable' : 'unreadable', `the account's ${d} could not be ${got.unopenable ? 'opened' : 'read'}`, { status: got.status })
      const next = change === null ? null : this._spec.apply(got.doc, change)
      if (next) {
        const sealed = await sealDoc(loc.app, next)
        // a dropped connection is a failed save too, with the same code as a refused one (side sweep 2026-11-28: it threw uncoded / vault_error)
        let w; try { w = await ix._client().state(loc.room, loc.mk, d, sealed, 'account ' + d, 'device', got.v) } catch (e) { moved(); if (e && e.code) throw e; throw fail('save_failed', `the account's ${d} could not be saved`, { status: 0 }) } // a coded refusal (sign_in_required, …) stays itself; only a dropped transport becomes save_failed
        moved()
        if (w && w.status === 409) { await new Promise((r) => setTimeout(r, 10 + Math.floor(Math.random() * 40) * (i + 1))); continue } // another device wrote: merge over it
        if (!w || w.status !== 200) throw fail('save_failed', `the account's ${d} could not be saved`, { status: w && w.status })
        this._val = this._spec.of(next); this._have = true; return copy(this._val)
      }
      const was = this._val, had = this._have, now = this._spec.of(got.doc)
      this._val = now; this._have = true
      // after a first read, even of an empty section (null), another device's first value is a change (side sweep 2026-11-28: it arrived silently)
      if (had && canon(was) !== canon(now)) this._fire(now)
      return copy(now)
    }
    throw fail('save_failed', `the account's ${d} kept changing under this device — try again`, { status: 409 })
  }
}

export function codeAgentPreference(ix, agent) {
  const pref = new Section(ix, {
    doc: 'xindex2',
    of: doc => String(doc?.code?.agent || ''),
    apply(doc, name) {
      const code = doc?.code || {}
      if ((code.agent || '') === name) return null
      return { ...doc, code: { ...code, agent: name, mod: Math.max(Date.now(), (Number(code.mod) || 0) + 1) } }
    },
  })
  return pref._pass(agent === undefined ? null : agent)
}

export function computerModelPreference(ix, computer, model) {
  const pref = new Section(ix, {
    doc: 'xindex2',
    of: doc => String(doc?.code?.models?.[computer] || ''),
    apply(doc, ref) {
      const code = doc?.code || {}, models = { ...code.models }
      if ((models[computer] || '') === ref) return null
      if (ref) {
        if (!(computer in models) && Object.keys(models).length >= 32) throw fail('too_many_models', 'the account already keeps 32 computer model choices')
        models[computer] = ref
      } else delete models[computer]
      return { ...doc, code: { ...code, models, mod: Math.max(Date.now(), (Number(code.mod) || 0) + 1) } }
    },
  })
  return pref._pass(model === undefined ? null : model)
}

// ── contacts: xindex2.contacts ──
const contactsOf = (doc) => dedupePeople(((obj(doc) && Array.isArray(doc.contacts)) ? doc.contacts : []).map(normContact).filter(Boolean))
const withContacts = (doc, rows) => {
  const cur = contactsOf(doc), next = dedupePeople(mergeContactLists(cur, rows).list).slice(0, 1000)
  return canon(next) === canon(cur) ? null : { v: 2, ...(obj(doc) || {}), contacts: next, at: Date.now() }
}
const live = (list) => list && list.filter((c) => !c.deleted).map(({ deleted: _d, ...c }) => c)
// one row, stamped against the list each try read: newer than any copy of it (the app's LWW), a removal its tombstone
// the same person by either address: a row keyed by its email is found by its @username too, as the app's forgetContact finds it
// (side sweep 2026-11-28: remove({ username }) of a row with an email wrote no tombstone)
const samePerson = (x, c) => contactKey(x) === contactKey(c) || (x.kind !== 'agent' && c.kind !== 'agent' && ((!!c.username && x.username === c.username) || (!!c.email && x.email === c.email)))
const stamped = (c, gone) => (cur) => {
  const ex = cur.find((x) => samePerson(x, c))
  if (gone && !ex) return []
  return [{ ...(gone ? ex : c), ...(gone ? { deleted: true } : {}), at: Math.max(Date.now(), ((ex && ex.at) || 0) + 1) }]
}
const oneContact = (contact) => { const c = normContact(contact); if (!c) throw fail('invalid_argument', 'a contact needs an email or an @username (a saved assistant: an id and a name)'); return c }
class Contacts extends Section {
  constructor (ix) { super(ix, { doc: 'xindex2', of: contactsOf, calls: ['get', 'set', 'remove', 'merge'], apply: (doc, rows) => withContacts(doc, typeof rows === 'function' ? rows(contactsOf(doc)) : rows) }) }
  get value () { return live(super.value) }
  async get () { return live(await super.get()) }
  _fire (v) { super._fire(live(v) || []) } // the app keeps a removal as a row; the builder sees the people (a sign-out: [] — side sweep 2026-11-28, it sent null)
  /** Add or edit one contact ({ email | username, fn?, tel? } or a saved assistant { kind: 'agent', id, fn, persona? }); it wins over older copies. */
  async set (contact) { return live(await this._pass(stamped(oneContact(contact), false))) }
  /** Remove one (by its email, @username or assistant id) on every device — the app's tombstone row. */
  async remove (contact) { return live(await this._pass(stamped(oneContact(contact), true))) }
  /** Fold in a list as the app does on a sync or a restore: each row by its own `at`. */
  async merge (list) { if (!Array.isArray(list)) throw fail('invalid_argument', 'contacts.merge takes a list'); return live(await this._pass(list)) }
}

// ── name: xindex.name ──
class Name extends Section {
  constructor (ix) { super(ix, { doc: 'xindex', of: (doc) => (obj(doc) && typeof doc.name === 'string' ? doc.name : ''), calls: ['get', 'set'],
    apply: (doc, name) => (obj(doc) && doc.name === name ? null : { v: 2, rooms: {}, devices: {}, signouts: {}, ...(obj(doc) || {}), name, nameAt: Date.now(), at: Date.now() }) }) } // nameAt: when the name was typed — the app keeps the newer name by it (side sweep: app-index-push-reverts-account-display-name)
  _fire (v) { super._fire(typeof v === 'string' ? v : '') } // a sign-out clears it to '' (side sweep 2026-11-28: null, which the type excludes)
  /** The person's name, for every device of the account (the app keeps 24 characters). An empty name is refused, as the app never writes one over a name. */
  async set (name) { const n = String(typeof name === 'string' ? name : '').trim().slice(0, 24); if (!n) throw fail('invalid_argument', 'a name is needed'); return this._pass(n) }
}

// ── roomDefaults: xroom-defaults ──
const memStore = (v) => { const m = new Map(v ? [['space:default-room', JSON.stringify(v)]] : []); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, x) => { m.set(k, String(x)) }, removeItem: (k) => { m.delete(k) } } }
const optionsOf = (doc) => { const c = cleanRoomDefaults(doc); if (!c) return null; const { v: _v, mods: _m, ...o } = c; return o }
class RoomDefaults extends Section {
  constructor (ix) { super(ix, { doc: 'x' + ROOM_DEFAULTS_DOC, of: optionsOf, calls: ['get', 'set'],
    apply: (doc, patch) => {
      const cur = cleanRoomDefaults(doc)
      // a doc this SDK cannot read (a newer app's version) is never replaced by the patch alone (side sweep 2026-11-28), as the app's sync refuses it
      // — nor one whose version is not 1 at all (0, a string): only a v:1 doc with no options is an empty one to fill
      if (!cur && obj(doc) && doc.v !== 1 && Object.keys(doc).length) throw fail('unreadable', "the account's room defaults are in a format this app cannot read — nothing was written")
      const next = writeRoomDefaults(patch, {}, memStore(cur), Date.now()); return next && canon(optionsOf(next)) !== canon(optionsOf(cur)) ? next : null } }) }
  /** Change some of the New-Space defaults ({ quick, enclave, verified, lanes, temporary }: booleans; { assistant, model }: strings).
   *  `verified` is kept for older apps: today's app makes every new Space verified and ignores it (sync sweep 11-21 #11). */
  async set (patch) {
    const p = obj(patch), c = p && cleanRoomDefaults({ v: 1, ...p })
    if (!p || !Object.keys(p).length || Object.keys(p).some((k) => k === 'v' || k === 'mods' || !c || !(k in c))) throw fail('invalid_argument', 'roomDefaults.set takes { quick, enclave, verified, lanes, temporary } (booleans) and { assistant, model } (strings)')
    return this._pass(p)
  }
}

// ── blocks: xblocks { v: 1, list } — the app's Block (blocks.js; docs/report-and-block.md §4; sync sweep 2026-11-13) ──
// One entry per person, keyed on what proves who they are (a verified email, an @username, the key that signed in one Space —
// space.blockIdentity); a newer `at` wins; an unblock is a `gone` tombstone that retires every older block it shares a proof with.
const blocksOf = (doc) => cleanBlocks(obj(doc) && Array.isArray(doc.list) ? doc.list : [])
const withBlocks = (doc, add) => { const cur = blocksOf(doc), next = mergeBlocks(cur, add); return canon(next) === canon(cur) ? null : { ...(obj(doc) || {}), v: 1, list: next } }
const liveBlocks = (list) => list && list.filter((b) => !b.gone)
const oneWho = (who) => { const w = obj(who), c = w && cleanBlocks([{ ...w, at: 1 }]); if (!c || !c.length) throw fail('invalid_argument', 'a block names a person by { email }, { user } or { room, sid } — space.blockIdentity(message)'); return { ...c[0], at: 0 } }
const nextAt = (cur) => Math.max(Date.now(), ...cur.map((b) => (b.at || 0) + 1))
class Blocks extends Section {
  constructor (ix) { super(ix, { doc: 'x' + BLOCKS_DOC, of: blocksOf, calls: ['get', 'block', 'unblock', 'merge'], apply: (doc, add) => withBlocks(doc, typeof add === 'function' ? add(blocksOf(doc)) : add) }) }
  get value () { return liveBlocks(super.value) }
  async get () { return liveBlocks(await super.get()) }
  _fire (v) { super._fire(liveBlocks(v) || []) } // the app keeps an unblock as a row; the builder sees who is blocked (a sign-out: [])
  /** Block a person on every device of the account ({ email?, user?, room?, sid?, name? } — space.blockIdentity(message), plus the name to show). */
  async block (who) { const w = oneWho(who); return liveBlocks(await this._pass((cur) => [{ ...w, at: nextAt(cur) }])) }
  /** Unblock: every live entry that names them by any proof goes, kept as a tombstone so another device does not bring them back. */
  async unblock (who) {
    const w = oneWho(who)
    return liveBlocks(await this._pass((cur) => { const at = nextAt(cur), gone = cur.filter((b) => isBlocked(w, [b])); return (gone.length ? gone : [w]).map((b) => ({ ...b, name: '', at, gone: true })) }))
  }
  /** Fold in a list (another store's, a restore) as the app does: per person the newer entry wins. */
  async merge (list) { if (!Array.isArray(list)) throw fail('invalid_argument', 'blocks.merge takes a list'); return liveBlocks(await this._pass(list)) }
  /** Is this writer blocked? Any one proof they share counts. From what this device last read — or from `list`, one of your own. */
  has (who, list) { return isBlocked(obj(who), list ? cleanBlocks(list) : (super.value || [])) }
}

// deleteAll's options, checked before anything is read or asked: a mistyped one fails, it never widens the deletion (sync sweep 2026-12-13 #3)
function _checkDeleteAllOptions (opts) {
  if (opts === undefined || opts === null) return
  if (typeof opts !== 'object' || Array.isArray(opts)) throw fail('invalid_argument', 'deleteAll takes { lockIds, includePrivateAssistants, privateAssistantRooms }')
  const { privateAssistantRooms, lockIds } = opts
  if (privateAssistantRooms !== undefined && (!Array.isArray(privateAssistantRooms) || !privateAssistantRooms.every(r => typeof r === 'string'))) throw fail('invalid_argument', 'privateAssistantRooms must contain room IDs')
  if (lockIds !== undefined && (!Array.isArray(lockIds) || !lockIds.every(id => typeof id === 'string'))) throw fail('invalid_argument', 'lockIds must contain lock IDs from previewDeleteAll')
}

/** Puts the sections on the account index (`ix.contacts`, `ix.name`, `ix.roomDefaults`, `ix.blocks`) and keeps them in `ix._sections`. */
class ChatLocks extends Section {
  constructor(ix) { super(ix, { doc: 'x' + CHAT_LOCKS_DOC, of: cleanChatLocks, calls: ['get', 'merge', 'set', 'remove', 'check', 'match', 'changePin', 'previewDeleteAll', 'deleteAll'], apply: (doc, incoming) => { const next = typeof incoming === 'function' ? incoming(cleanChatLocks(doc)) : mergeChatLocks(doc, incoming); return canon(next) === canon(cleanChatLocks(doc)) ? null : next } }) }
  async merge(doc) {
    const clean = cleanChatLocks(doc); if (!clean) throw fail('invalid_argument', 'chatLocks.merge needs a chat-locks document')
    return this._write(clean, { retryMarker: true }) // the presence mark retried at the next sync, as the removal does (side sweep 2026-11-28)
  }
  async set({ kind, target, pin, title } = {}) {
    if (!['room', 'code'].includes(kind) || typeof target !== 'string' || !target || target.length > 300 || !validPin(pin)) throw fail('invalid_argument', 'chatLocks.set needs kind, target and a PIN of 4–12 digits')
    const s0 = this._ix._backup._s, salt = saltsOf(await this.get())[0] || newSalt(), fingerprint = await pinIdFor(await stretchPin(pin, salt)), id = newLockId()
    if (this._ix._backup._s !== s0) throw fail('account_changed', 'the account changed during PIN setup')
    try {
      return await this._write((doc) => { if (lockOfTarget(doc, kind, target)) throw fail('locked', 'this chat is already locked'); return addLock(doc, id, { kind, target, salt, pin: fingerprint, title }) }, { retryMarker: true }) // a failed mark: retried at the next sync, not a failed setup that then says 'locked'
    } catch (error) {
      // ALREADY LOCKED: the presence mark is (re)written too (side sweep: sdk-first-chat-lock-marker-retry) — a lock an older release saved
      // without its mark, and with nothing pending, otherwise left every other device's sync skipping the lock document for good
      if (error && error.code === 'locked' && this._ix._backup._s === s0 && s0) {
        s0.chatLockMarkPending = Math.max(Date.now(), (s0.chatLockMarkPending || 0) + 1)
        this._ix._backup._changed?.()
        await this._mark(s0).catch(() => {}) // failed: retried at the next sync (refreshSections)
      }
      throw error
    }
  }
  async remove({ lockId } = {}) {
    if (typeof lockId !== 'string' || !/^lk_[A-Za-z0-9_-]{22}$/.test(lockId)) throw fail('invalid_argument', 'chatLocks.remove needs a lockId')
    return this._write((doc) => dropLock(doc, lockId))
  }
  async changePin({ lockId, pin, newPin } = {}) {
    if (!validPin(newPin)) throw fail('invalid_argument', 'a PIN is 4–12 digits')
    const s0 = this._ix._backup._s, doc = await this.get(), lock = liveLocks(doc).find((l) => l.lockId === lockId)
    if (!lock) throw fail('not_found', 'that display lock does not exist')
    const checked = await this.check({ lockId, pin })
    if (!checked.ok) throw fail('wrong_pin', 'the current PIN was not accepted', { next: checked.next })
    const fingerprint = await pinIdFor(await stretchPin(newPin, lock.salt))
    if (this._ix._backup._s !== s0) throw fail('account_changed', 'the account changed during PIN setup')
    return this._write((cur) => {
      const current = liveLocks(cur).find((l) => l.lockId === lockId)
      if (!current || current.pin !== lock.pin || current.salt !== lock.salt) throw fail('changed_meanwhile', 'the display lock changed; try again')
      return addLock(cur, lockId, { kind: current.kind, target: current.target, salt: current.salt, title: current.title, pin: fingerprint })
    }, { retryMarker: true })
  }
  _mintedAssistants(targets) {
    const parents = new Set(targets.filter(t => t.kind === 'room').map(t => t.target))
    return (this._ix._backup.rooms || []).filter(r => r.shared && parents.has(r.shared) && !r.detachedLane && r.laneOrigin === 'minted')
  }
  async previewDeleteAll() {
    const plan = await this._planDeleteAll()
    this._shown = { owner: this._ix._backup._s, lockIds: plan.targets.map(t => t.lockId) } // what the caller was shown (deleteAll below)
    return plan
  }
  async _planDeleteAll() {
    const owner = this._ix._backup._s
    if (!(await this._ix.sync())?.ok || this._ix._backup._s !== owner) throw fail('index_unavailable', 'the account could not be synced')
    const targets = liveLocks(await this.get()).map(({ kind, target, lockId }) => ({ kind, target, lockId }))
    if (this._ix._backup._s !== owner) throw fail('account_changed', 'the account changed')
    const locked = new Set(targets.filter(t => t.kind === 'room').map(t => t.target))
    const privateAssistants = this._mintedAssistants(targets).filter(r => !locked.has(r.room))
      .map(r => ({ room: r.room, parent: r.shared, title: r.label || '' }))
    return { targets, privateAssistants }
  }
  // `lockIds` (side sweep: sdk-bulk-preview): the locks previewDeleteAll showed — a lock added since (another device) is not deleted
  async deleteAll(opts = {}) {
    _checkDeleteAllOptions(opts)
    // A bare deleteAll() right after previewDeleteAll() on this handle: a lock added since (another device) was never shown, so
    // it is refused, not deleted (side sweep: sdk-bulk-preview) — preview again, or pass lockIds. The preview is used once; with
    // no preview, deleteAll() stays "every live lock", as documented.
    const { owner, plan } = await this._shownPlan(opts)
    const { targets, privateAssistants } = this._scopeDeleteAll(plan, opts)
    return this._deleteTargets(targets, owner, undefined, privateAssistants.map(r => r.room))
  }
  // THE PLAN A deleteAll MAY RUN, held to what previewDeleteAll showed — ONE rule for the SDK and the builders' vault (sync sweep
  // 2026-12-14 #7: the vault took a fresh preview at deleteAll, so a lock another device added after the caller's preview rode into a
  // count-based confirmation and was deleted). The preview is used once. → { owner, plan }
  async _shownPlan(opts = {}) {
    const shown = this._shown; this._shown = null
    const owner = this._ix._backup._s, plan = await this._planDeleteAll()
    if (!opts?.lockIds && shown && shown.owner === owner) {
      const added = plan.targets.filter(t => !shown.lockIds.includes(t.lockId))
      if (added.length) throw fail('changed_meanwhile', 'a display lock was added after previewDeleteAll; preview again or pass lockIds', { added: added.map(t => t.target) })
    }
    return { owner, plan }
  }
  // THE SCOPE OF A BULK DELETION, ONE RULE FOR THE SDK AND THE VAULT (sync sweep 2026-12-13 #3): the vault ran deleteAll with no
  // options — a page's `lockIds` (one locked chat) became a confirmation to delete EVERY locked Space and Code session. Both now narrow
  // the plan by the same options: `lockIds` keep only those locks; the private assistants of the Spaces kept are approved by
  // `privateAssistantRooms` (those rooms), else by `includePrivateAssistants`, else by `assistantsByDefault` — false here (the SDK
  // deletes an assistant only when asked), true in the vault (the person's confirmation names them).
  _scopeDeleteAll(plan, opts, { assistantsByDefault = false } = {}) {
    _checkDeleteAllOptions(opts)
    const { includePrivateAssistants, privateAssistantRooms, lockIds } = opts || {}
    const targets = lockIds ? plan.targets.filter(t => lockIds.includes(t.lockId)) : plan.targets
    const parents = new Set(targets.filter(t => t.kind === 'room').map(t => t.target))
    const approve = privateAssistantRooms ? (r) => privateAssistantRooms.includes(r.room) : () => (includePrivateAssistants === undefined || includePrivateAssistants === null ? assistantsByDefault : includePrivateAssistants === true)
    return { targets, privateAssistants: plan.privateAssistants.filter(r => parents.has(r.parent) && approve(r)) }
  }
  async _deleteTargets(targets, owner, afterRemoval, assistants = []) {
    const ix = this._ix
    const current = () => !!owner && ix._backup._s === owner
    const approved = new Set([...assistants, ...targets.filter(t => t.kind === 'room').map(t => t.target)])
    return deleteLockedTargets(targets, {
      stillLocked: async (id, kind, target) => {
        if (!current()) return false
        const lock = lockOfTarget(await this.get(), kind, target)
        return current() && lock?.lockId === id
      },
      removeTarget: async (kind, target) => {
        if (!current() || !await ix._deleteLockTarget(kind, target, current, approved, afterRemoval) || !current()) return false
        if (afterRemoval) await afterRemoval(kind, target)
        return current()
      },
      removeLock: async (id, kind, target) => {
        if (!current()) throw fail('account_changed', 'the account changed')
        await this._write(doc => lockOfTarget(doc, kind, target)?.lockId === id ? dropLock(doc, id) : doc, { retryMarker: true })
      },
    })
  }
  async match({ pin } = {}) {
    if (!validPin(pin)) throw fail('invalid_argument', 'a PIN is 4–12 digits')
    const owner = this._ix._backup._s, doc = await this.get(), dev = this._ix.deviceId
    if (!dev) throw fail('not_enabled', 'this account has no device id for synced PIN attempts')
    const before = accountTries(doc), salts = saltsOf(doc)
    if (before.next > Date.now() || !salts.length) return { ok: false, matches: [], next: before.next }
    const fingerprints = new Map()
    for (const salt of salts) fingerprints.set(salt, await pinIdFor(await stretchPin(pin, salt)))
    if (this._ix._backup._s !== owner) throw fail('account_changed', 'the account changed during PIN checking')
    let matches = [], next = 0
    const gone = this._goneRooms()
    await this._write(cur0 => {
      // a Space this account deleted — here (account.forget, space.leave) or on another device — is no PIN match: its lock is dropped
      // first, as the app sweeps the locks of deleted Spaces (space.js sweepGoneChatLocks; sync sweep 2026-12-13 #15)
      const cur = this._dropGone(cur0, gone)
      const now = Date.now(), tries = accountTries(cur), locks = liveLocks(cur)
      matches = []; next = tries.next
      if (next > now || !locks.length) return cur
      if (locks.some(l => !fingerprints.has(l.salt))) throw fail('changed_meanwhile', 'display locks changed; try again')
      matches = locks.filter(l => fingerprints.get(l.salt) === l.pin)
        .map(({ lockId, kind, target, title }) => ({ lockId, kind, target, title: title || '' }))
      const result = matches.length ? cur : wrongTryIn(cur, dev, now)
      next = accountTries(result, now).next
      return result
    })
    return { ok: !!matches.length, matches, next }
  }
  async check({ lockId, pin } = {}) {
    if (!validPin(pin)) throw fail('invalid_argument', 'a PIN is 4–12 digits')
    const s0 = this._ix._backup._s, doc = await this.get(), lock = liveLocks(doc).find((l) => l.lockId === lockId)
    if (!lock) throw fail('not_found', 'that display lock does not exist')
    const before = accountTries(doc)
    if (before.next > Date.now()) return { ok: false, next: before.next }
    const fingerprint = await pinIdFor(await stretchPin(pin, lock.salt))
    if (this._ix._backup._s !== s0) throw fail('account_changed', 'the account changed during PIN checking')
    let ok = false, next = 0
    const dev = this._ix.deviceId
    if (!dev) throw fail('not_enabled', 'this account has no device id for synced PIN attempts')
    await this._write((cur) => {
      ok = false
      const now = Date.now(), current = liveLocks(cur).find((l) => l.lockId === lockId), tries = accountTries(cur)
      if (!current || current.pin !== lock.pin || current.salt !== lock.salt) throw fail('changed_meanwhile', 'the display lock changed; try again')
      if (tries.next > now) { next = tries.next; return cur }
      ok = fingerprint === current.pin
      const result = ok ? cur : wrongTryIn(cur, dev, now)
      next = accountTries(result, now).next
      return result
    })
    return { ok, next }
  }
  // THE LOCKS OF DELETED SPACES (sync sweep 2026-12-13 #15): forget / leave removed the room but kept its lock, and match() still
  // answered its title and target for the PIN. The rooms this account deleted are its tombstones — here or synced from another
  // device — that no open brought back.
  _goneRooms() {
    const s = this._ix._backup._s
    if (!s) return new Set()
    const live = new Set((s.rooms || []).map((r) => r && r.room))
    return new Set((s.tomb || []).map((t) => t && t.room).filter((room) => room && !live.has(room)))
  }
  _dropGone(doc, gone = this._goneRooms()) {
    let d = doc
    for (const l of liveLocks(doc)) if (l.kind === 'room' && gone.has(l.target)) d = dropLock(d, l.lockId)
    return d
  }
  /** account.forget(room): its lock goes too, on every device (the lock doc syncs) — when this device uses chat locks; otherwise the
   *  next match() (or the app's launch sweep) drops it. */
  _forgotRoom(room) {
    if (!this._used || this._remote || !this._ix.enabled || !lockOfTarget(this._val, 'room', room)) return // no lock known here: nothing written
    this._write((doc) => { const l = lockOfTarget(doc, 'room', room); return l && this._goneRooms().has(room) ? dropLock(doc, l.lockId) : doc }, { retryMarker: true }).catch(() => { /* match() drops it later */ })
  }
  /** A Code session deleted through wb.computers (session remove): its display lock goes with it, on every device, by the Code page's
   *  own rule (chatLock.js dropCodeSessionLock — sync sweep 2026-12-19: Locked chats kept listing the deleted session). One read;
   *  a write only when that session was locked. In a vault the read and the removal are the vault's calls. */
  async _codeSessionDeleted(computer, sid) {
    const lock = lockOfTarget(await this.get(), 'code', codeTarget(computer, sid))
    if (!lock) return
    if (this._remote) { await this.remove({ lockId: lock.lockId }); return }
    await this._write((doc) => dropCodeSessionLock(doc, computer, sid).doc, { retryMarker: true })
  }
  async _write(change, { retryMarker = false } = {}) {
    const ix = this._ix, owner = ix._backup._s, merged = await this._pass(change)
    if (retryMarker && owner === ix._backup._s) {
      owner.chatLockMarkPending = Math.max(Date.now(), (owner.chatLockMarkPending || 0) + 1)
      ix._backup._changed?.()
    }
    try { await this._mark(owner) } catch (error) {
      if (!retryMarker || owner !== ix._backup._s) throw error
    }
    return merged
  }
  async _mark(s0) {
    const ix = this._ix, pending = s0.chatLockMarkPending
    for (let i = 0; i < 5; i++) {
      const loc = await ix._where(), got = await ix._read(loc, 'xindex', loc.app)
      if (ix._backup._s !== s0) throw fail('account_changed', 'the account changed during chatLocks.merge')
      if (!got.ok) throw fail('unreadable', 'the account index could not be read')
      const marks = ((got.doc || {}).signouts || {})
      const next = { ...(got.doc || {}), signouts: { ...marks, '@chatlocks': Math.max(Date.now(), (Number(marks['@chatlocks']) || 0) + 1) } }
      const r = await ix._client().state(loc.room, loc.mk, 'xindex', await sealDoc(loc.app, next), 'chat locks present', 'device', got.v)
      if (r && r.status === 409) continue
      if (!r || r.status !== 200) throw fail('save_failed', 'the chat-lock presence mark could not be saved')
      if (pending && ix._backup._s === s0 && s0.chatLockMarkPending === pending) { delete s0.chatLockMarkPending; ix._backup._changed?.() }
      return
    }
    throw fail('save_failed', 'the account index kept changing; retry chatLocks.merge')
  }
}

export function attachSections (ix) {
  const all = { contacts: new Contacts(ix), name: new Name(ix), roomDefaults: new RoomDefaults(ix), blocks: new Blocks(ix), chatLocks: new ChatLocks(ix) }
  Object.defineProperty(ix, '_sections', { value: all, enumerable: false })
  for (const [k, s] of Object.entries(all)) Object.defineProperty(ix, k, { value: s, enumerable: true, configurable: true })
}
/** After an account sync: the sections the app uses are read again (a change another device made fires 'change'). */
export async function refreshSections (ix) {
  for (const s of Object.values(ix._sections || {})) if (s._used && !s._remote) {
    await s._pass(null).catch(() => null)
  }
  const owner = ix._backup._s
  if (owner?.chatLockMarkPending && ix.chatLocks && !ix.chatLocks._remote) await ix.chatLocks._mark(owner).catch(() => {})
}
