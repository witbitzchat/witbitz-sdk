// spaces/public/miniAppOps.js — the change operations of a mini-app's data (docs/mini-apps-design.md § 5).
//
// A mini-app's data is one JSON value, sealed in the Space as `appdata-<id>`. Members and the assistant change it with
// OPERATIONS, not by sending the whole value back: two people ticking different items at the same moment must both land.
// The writer applies its operations to the data AS STORED NOW (the card re-reads and re-applies after a version conflict;
// the server's tools apply them inside a compare-and-set), so an operation names WHAT it changes, never where it was.
//
// One pure module, imported by the server (agent/miniApps.mjs) and the card (miniAppCard.js), so both read an operation
// the same way.
//
//   { op: 'set',     path, value }          put value at path (objects on the way are made for named keys)
//   { op: 'merge',   path, value: {…} }     copy value's fields into the object at path
//   { op: 'insert',  path, value, at? }     add value to the array at path — at: an index, 'start' or 'end' (default)
//   { op: 'remove',  path }                 delete the key, or the array element, at path
//   { op: 'replace', value }                the whole data
//
// A path is a list of steps: a key ("items"), an array index (3), or a MATCH — an object such as { id: "milk-1" } picks
// the first array element whose fields equal it. A match keeps naming the same item when someone else inserted or removed
// one meanwhile; an index does not, so the assistant is told to prefer ids.

export const DATA_MAX_BYTES = 32_000 // the room's cap on a member's view write (agent/spaceService.mjs STATE_MAX_BYTES)
export const OPS_MAX = 100
const PATH_MAX = 12
const BAD_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)))

/** The size of a JSON value in bytes, as it would be stored. */
export const dataBytes = (v) => {
  try { return new TextEncoder().encode(JSON.stringify(v === undefined ? null : v)).length } catch { return Infinity }
}

const matches = (el, m) => isObj(el) && Object.keys(m).every((k) => el[k] === m[k])

// One step into `node`: the key or index it names, or null when there is nothing to step to.
function stepOf (node, seg) {
  if (Array.isArray(node)) {
    if (Number.isInteger(seg)) return seg >= 0 && seg < node.length ? seg : null
    if (isObj(seg)) { const i = node.findIndex((el) => matches(el, seg)); return i >= 0 ? i : null }
    return null
  }
  if (isObj(node) && typeof seg === 'string') return seg
  return null
}

function checkPath (path) {
  if (!Array.isArray(path)) return 'path must be a list'
  if (path.length > PATH_MAX) return 'path is too long'
  for (const s of path) {
    if (typeof s === 'string') { if (BAD_KEYS.has(s)) return 'that key is not allowed'; continue }
    if (Number.isInteger(s)) continue
    if (isObj(s) && Object.keys(s).length && Object.keys(s).every((k) => !BAD_KEYS.has(k))) continue
    return 'each path step is a key, an index or a match like {"id": "…"}'
  }
  return ''
}

// Walk to the PARENT of the path's last step, making objects for named keys when `make` is set.
function parentOf (root, path, make) {
  let node = root
  for (let i = 0; i < path.length - 1; i++) {
    const seg = path[i]
    const k = stepOf(node, seg)
    if (k === null) return null
    if (isObj(node) && !Object.prototype.hasOwnProperty.call(node, k)) {
      if (!make) return null
      node[k] = typeof path[i + 1] === 'number' ? [] : {}
    }
    node = node[k]
    if (node === null || typeof node !== 'object') return null
  }
  return node
}

function nodeAt (root, path) {
  if (!path.length) return root
  const parent = parentOf(root, path, false)
  if (!parent) return undefined
  const k = stepOf(parent, path[path.length - 1])
  return k === null ? undefined : parent[k]
}

function noBadKeys (v, depth = 0) {
  if (depth > 40) return false
  if (Array.isArray(v)) return v.every((x) => noBadKeys(x, depth + 1))
  if (isObj(v)) return Object.keys(v).every((k) => !BAD_KEYS.has(k) && noBadKeys(v[k], depth + 1))
  return true
}

/** Apply ONE operation to `root` in place; returns '' or what was wrong. */
function applyOne (root, op) {
  if (!isObj(op) || typeof op.op !== 'string') return 'an operation needs an "op"'
  if ('value' in op && !noBadKeys(op.value)) return 'that key is not allowed'
  if (op.op === 'replace') return 'replace' // handled by the caller (it swaps the root)
  const path = op.path === undefined ? [] : op.path
  const bad = checkPath(path); if (bad) return bad
  if (op.op === 'insert') {
    const arr = nodeAt(root, path)
    if (!Array.isArray(arr)) return 'insert needs the path of a list'
    const v = clone(op.value)
    const at = op.at === 'start' ? 0 : Number.isInteger(op.at) ? Math.max(0, Math.min(arr.length, op.at)) : arr.length
    arr.splice(at, 0, v)
    return ''
  }
  if (op.op === 'merge') {
    if (!isObj(op.value)) return 'merge needs an object value'
    const target = nodeAt(root, path)
    if (!isObj(target)) return 'merge needs the path of an object'
    Object.assign(target, clone(op.value))
    return ''
  }
  if (!path.length) return `${op.op} needs a path`
  if (op.op === 'set') {
    if (!('value' in op)) return 'set needs a value'
    const parent = parentOf(root, path, true)
    if (!parent) return 'nothing at that path'
    const last = path[path.length - 1]
    if (Array.isArray(parent)) {
      const k = stepOf(parent, last)
      if (k === null) return 'no such list element'
      parent[k] = clone(op.value)
      return ''
    }
    if (typeof last !== 'string') return 'set on an object needs a key'
    parent[last] = clone(op.value)
    return ''
  }
  if (op.op === 'remove') {
    const parent = parentOf(root, path, false)
    if (!parent) return 'nothing at that path'
    const k = stepOf(parent, path[path.length - 1])
    if (k === null) return 'nothing at that path'
    if (Array.isArray(parent)) parent.splice(k, 1)
    else if (Object.prototype.hasOwnProperty.call(parent, k)) delete parent[k]
    else return 'nothing at that path'
    return ''
  }
  return `unknown op "${op.op}"`
}

/**
 * Apply `ops` to a COPY of `data`. Never throws.
 * → { data, failed: [{ i, why }] } — an operation that names something no longer there (someone removed the item first)
 *   is skipped and listed, and the rest still apply.
 */
export function applyOps (data, ops) {
  let root = clone(data === undefined ? null : data)
  const failed = []
  if (!Array.isArray(ops)) return { data: root, failed: [{ i: -1, why: 'ops must be a list' }] }
  ops.slice(0, OPS_MAX).forEach((op, i) => {
    if (isObj(op) && op.op === 'replace') {
      if (!('value' in op)) { failed.push({ i, why: 'replace needs a value' }); return }
      if (!noBadKeys(op.value)) { failed.push({ i, why: 'that key is not allowed' }); return }
      root = clone(op.value); return
    }
    if (root === null || typeof root !== 'object') root = {}
    const why = applyOne(root, op)
    if (why) failed.push({ i, why })
  })
  if (ops.length > OPS_MAX) failed.push({ i: OPS_MAX, why: `at most ${OPS_MAX} operations at once` })
  return { data: root, failed }
}

// ── EACH MEMBER'S OWN ENTRY (docs/mini-apps-design.md § 11) ─────────────────────────────────────────────────────────────────
// data.byMember = { <member id>: … }: a write may change only the writer's own entry. The server checks it (agent/spaceService.mjs
// op 'state', agent/miniApps.mjs); the card checks the same before it sends, so an app's change that would be refused is not sent.
export const MEMBERS_KEY = 'byMember'
export const ME = '$me' // a path step the writer's own id stands for (`["byMember", "$me", "vote"]`)
const canon = (v) => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.keys(x).sort().reduce((o, key) => { o[key] = x[key]; return o }, Object.create(null)) : x)) // a prototype-less object: an own `__proto__` key (JSON.parse makes one) is kept as a key, never set as a prototype and dropped
const slotsOf = (d) => (d && typeof d === 'object' && !Array.isArray(d) && d[MEMBERS_KEY] && typeof d[MEMBERS_KEY] === 'object' && !Array.isArray(d[MEMBERS_KEY]) ? d[MEMBERS_KEY] : {})
/** '' when `next` changes no member's entry but `myId`'s; else why not. myId null = no verified writer: no entry may change. */
export function checkMemberSlots (prev, next, myId) {
  const a = slotsOf(prev), b = slotsOf(next)
  if (next && typeof next === 'object' && MEMBERS_KEY in next && slotsOf(next) !== next[MEMBERS_KEY]) return 'not_your_entry'
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (k === myId) continue
    if (canon(a[k]) !== canon(b[k])) return myId ? 'not_your_entry' : 'not_verified'
  }
  return ''
}
/** The path step `$me` → the writer's id; null when an op names `$me` and there is no verified writer. */
export function withMe (ops, myId) {
  let missing = false
  const out = (Array.isArray(ops) ? ops : []).map((op) => {
    if (!op || typeof op !== 'object' || !Array.isArray(op.path) || !op.path.includes(ME)) return op
    if (!myId) { missing = true; return op }
    return { ...op, path: op.path.map((s) => (s === ME ? myId : s)) }
  })
  return missing ? null : out
}

// ── A MEMBER MANAGES AN APP FROM ITS CARD (the owner, 2026-12-20: "the ⋯ menu on the app card … So let's do these") ─────────────
// The code doc `app-<id>` is the assistant's: a member may change it in exactly FOUR ways, each one a whole new state the server
// compares with the stored one (agent/spaceService.mjs op 'state'). Nothing else in the code can change, so the "Made by the
// assistant" label above the card still tells the truth: a member cannot write new code, only rename the app, bring back the
// design the assistant made before, or delete the app. And the data doc may be put back to the app's starting data (reset) or
// emptied once the app is deleted — the only member writes that may touch other members' own entries (byMember).
export const TITLE_MAX = 80
const HIDDEN = '[\\u0000-\\u001f\\u007f-\\u009f\\u200b-\\u200f\\u202a-\\u202e\\u2060-\\u2069\\ufeff]' // control and direction marks: a name that reads one way and is another
const HAS_HIDDEN = new RegExp(HIDDEN), HIDDEN_ALL = new RegExp(HIDDEN, 'g') // one to test (no /g: .test would remember where it stopped), one to strip
/** A name for an app: no hidden characters, one line, at most TITLE_MAX. */
export const cleanTitle = (t) => String(t == null ? '' : t).replace(HIDDEN_ALL, '').replace(/\s+/g, ' ').trim().slice(0, TITLE_MAX).trim()
const sameExcept = (a, b, skip) => { const keys = new Set([...Object.keys(a), ...Object.keys(b)]); for (const k of keys) { if (skip.includes(k)) continue; if (canon(a[k]) !== canon(b[k])) return false } return true }
const isApp = (s) => isObj(s) && s.kind === 'app' && typeof s.id === 'string'
/** The code a member may write: → 'rename' | 'revert' | 'delete', or '' (refused). `prev`/`next` are the code doc's state. */
export function manageChange (prev, next) {
  if (!isApp(prev) || !isApp(next) || prev.id !== next.id || prev.deleted) return ''
  if (next.deleted === true) return canon(next) === canon(deletedApp(prev)) ? 'delete' : ''
  const t = typeof next.title === 'string' ? next.title : ''
  if (t !== prev.title && !HAS_HIDDEN.test(t) && t.trim() === t && t.length >= 1 && t.length <= TITLE_MAX && sameExcept(prev, next, ['title'])) return 'rename'
  const back = Array.isArray(prev.prev) ? prev.prev : []
  if (back.length && next.html === back[back.length - 1].html && canon(next.prev) === canon(back.slice(0, -1)) && sameExcept(prev, next, ['html', 'prev'])) return 'revert'
  return ''
}
/** What a deleted app's code doc holds: its id and name, nothing that runs. */
export const deletedApp = (st) => ({ kind: 'app', id: st.id, title: st.title, deleted: true })
/** The app's code state after each action (the card builds the write; the server checks it with manageChange). */
export function managed (st, action, title) {
  if (!isApp(st) || st.deleted) return null
  if (action === 'rename') { const t = String(title || '').replace(HIDDEN_ALL, '').replace(/\s+/g, ' ').trim().slice(0, TITLE_MAX); return t && t !== st.title ? { ...st, title: t } : null }
  if (action === 'revert') { const back = Array.isArray(st.prev) ? st.prev : []; return back.length ? { ...st, html: back[back.length - 1].html, prev: back.slice(0, -1) } : null }
  if (action === 'delete') return deletedApp(st)
  return null
}
/** A member's write to the data that may change everyone's entries: the app's starting data (reset), or nothing once deleted. */
export function dataResetOk (code, next) {
  if (!isApp(code)) return false
  if (code.deleted) return next === null
  return code.initial !== undefined && canon(next) === canon(code.initial)
}
// THE CARD ASKS, THE SERVER APPLIES (the 12-21 sync sweep #5): an app's code may be up to 150 KB (miniApps.mjs HTML_MAX_BYTES) while a
// member's write is capped at 32 KB, so sending the whole new state made Rename and Previous design fail for most real apps. The card
// sends `{ manage: 'rename' | 'revert' | 'delete', title? }` and the server builds the new state from the stored one (managed above).
// A whole state (a card from before this) is still checked with manageChange.
export const MANAGE_ACTIONS = ['rename', 'revert', 'delete']
export const isManageRequest = (p) => isObj(p) && MANAGE_ACTIONS.includes(p.manage) && Object.keys(p).every((k) => k === 'manage' || k === 'title') && (p.title === undefined || typeof p.title === 'string')
/** The code state a member's write leads to, or null (refused): a request is applied to `stored`; a whole state must be one of the four. */
export function appStateAfter (stored, patch) {
  if (isManageRequest(patch)) return managed(stored, patch.manage, patch.title)
  return manageChange(stored, patch) ? patch : null
}

// BROUGHT IN FROM A FILE (docs/mini-apps-design.md § 13; the owner, 2026-12-21: "I want to export and import a mini app"): the one write that
// lets a member add an app — always a NEW one (`{ manage: 'import', app: { title, about, html, start?, data? } }` to an `app-<id>` that does
// not exist). It is not one of the four changes above: agent/miniApps.mjs importApp checks it and marks the app `imported: { by, at }`, which
// no later write by a member can take off, so the card never calls it the assistant's.
export const isImportRequest = (p) => isObj(p) && p.manage === 'import' && isObj(p.app) && Object.keys(p).every((k) => k === 'manage' || k === 'app')
/** The line above an app's frame: who made it. */
export const madeByLine = (st) => {
  const im = isObj(st) && isObj(st.imported) ? st.imported : null
  if (!im) return 'Made by the assistant · runs apart from your Space'
  return `Imported${cleanTitle(im.by) ? ' by ' + cleanTitle(im.by) : ''} · runs apart from your Space`
}

// ── ONE NAME PER MEMBER, EVERYWHERE (the 12-20 sync sweep: a voter without an @username was their Space name on the card and the
// first part of their email in the assistant's answer; a private lane got the ids alone) ─────────────────────────────────────────────
// The members as an app sees them, [{ id, name }]: @username, else the name the member gave their row in this Space's roster, else the
// part of their email before the @. `rows`: the roster doc's rows; `seen`: [[key, { mid, user, email, left }]] — the server's record of
// verified sign-ins, keyed by signing key (`x.y`), each with its member id. The card, the server (miniApps.mjs membersOf) and a private
// lane's summary (sharedViews.js) all name members with this.
const rowKey = (jwk) => (jwk && jwk.x && jwk.y ? `${jwk.x}.${jwk.y}` : '')
export function memberNames (rows, seen) {
  const nameByKey = new Map()
  // a row is keyed by its id — the signing key `x.y`, as roster_seen is (roomRoster.selfRow) — or, older rows, by the key itself
  for (const row of Array.isArray(rows) ? rows : []) { if (!row || !row.name) continue; for (const k of [row.id, rowKey(row.signPub), rowKey(row.grantSpk)]) if (k) nameByKey.set(String(k), String(row.name).slice(0, 60)) }
  const out = new Map()
  for (const [k, p] of Array.isArray(seen) ? seen : []) {
    if (!p || p.left || typeof p.mid !== 'string' || !p.mid || out.has(p.mid)) continue
    const own = nameByKey.get(String(k)) || (typeof p.email === 'string' && p.email.includes('@') ? p.email.split('@')[0] : '')
    out.set(p.mid, { id: p.mid, name: p.user ? '@' + String(p.user).replace(/^@/, '') : (own || 'Member') })
  }
  return [...out.values()]
}
/** The roster doc's rows, whichever shape it is stored in (an array, or { people }). */
export const rosterRows = (state) => (Array.isArray(state) ? state : (state && Array.isArray(state.people) ? state.people : []))
