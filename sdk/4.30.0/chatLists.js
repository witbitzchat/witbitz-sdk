// chatLists.js — LISTS OF SPACES, AS WHATSAPP'S CHAT LISTS (the owner, 2026-12-15: "I want to add a list feature like WhatsApp - the lists
// should appear after pressing the search"; ready-made chips All · Unread · Locked, "Sync across devices"). A list is a name and the Spaces
// in it; a Space may be in several. They show as chips under the drawer's search (drawerLists.js). Pure: no DOM, no network.
//
// The synced doc `chat-lists` (sealed in the account's index room like every account doc — chatListStore.js):
//   { v: 1, lists: { <listId>: { name, nameAt, order, orderAt, rooms: { <room>: { at, in } } } | { at, gone: true } } }
// Every part has its own clock, so two devices that edit at once both keep their edits: the name and the place by their clocks, each
// Space's membership by its own (an add on one device and a removal of another Space on the other both hold). A deleted list is a
// tombstone, never brought back by an older copy; an edit made after the delete does not revive it either (a delete is final).
export const CHAT_LISTS_DOC = 'chat-lists'
export const LISTS_MAX = 50
export const LIST_ROOMS_MAX = 1000
export const NAME_MAX = 40
const LIST_ID = /^ls_[A-Za-z0-9_-]{16,32}$/
const ROOM = /^(sp|tmp)-[A-Za-z0-9_-]{1,160}$/
const okAt = (n) => Number.isSafeInteger(n) && n >= 0
const b64 = (u8) => { let s = ''; for (const b of u8) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') }

export const isListId = (s) => typeof s === 'string' && LIST_ID.test(s)
export const newListId = () => 'ls_' + b64(crypto.getRandomValues(new Uint8Array(15)))
/** A list's name as kept: trimmed, one line, at most NAME_MAX characters; '' when nothing is left. */
export const cleanName = (s) => (typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX) : '')

function cleanList (e) {
  if (!e || typeof e !== 'object') return null
  if (e.gone === true) return okAt(e.at) ? { at: e.at, gone: true } : null
  const name = cleanName(e.name)
  if (!name || !okAt(e.nameAt) || !Number.isFinite(e.order) || !okAt(e.orderAt)) return null
  const rooms = {}
  let n = 0
  for (const [room, m] of Object.entries(e.rooms && typeof e.rooms === 'object' ? e.rooms : {})) {
    if (n >= LIST_ROOMS_MAX * 2) break // members and tombstones together
    if (!ROOM.test(room) || !m || typeof m !== 'object' || !okAt(m.at) || typeof m.in !== 'boolean') continue
    rooms[room] = { at: m.at, in: m.in }; n++
  }
  return { name, nameAt: e.nameAt, order: e.order, orderAt: e.orderAt, rooms }
}
const KEPT_MAX = LISTS_MAX * 4 // lists and deletions together
/** The doc as kept, or null (not a lists doc). Unknown fields and malformed entries are dropped.
 *  ⛔ THE LIVE LISTS FIRST (sync sweep 2026-12-16 #13): the bound used to keep the first KEPT_MAX records in the doc's order, deletions
 *  included — after enough deletions a list just made came last and was dropped as Save closed the editor. Now every live list is kept
 *  (up to the bound), and only the room left is filled with deletions, the newest first: the oldest deletions are the ones forgotten. */
export function cleanChatLists (doc) {
  if (!doc || typeof doc !== 'object' || doc.v !== 1 || !doc.lists || typeof doc.lists !== 'object') return null
  const live = [], gone = []
  for (const [id, e] of Object.entries(doc.lists)) {
    if (!isListId(id)) continue
    const c = cleanList(e); if (!c) continue
    ;(c.gone ? gone : live).push([id, c])
  }
  gone.sort(([ia, a], [ib, b]) => b.at - a.at || (ia < ib ? -1 : 1))
  const kept = live.slice(0, KEPT_MAX)
  return { v: 1, lists: Object.fromEntries(kept.concat(gone.slice(0, KEPT_MAX - kept.length))) }
}
const lastEdit = (l) => Math.max(l.nameAt, l.orderAt, ...Object.values(l.rooms).map((m) => m.at))
function mergeList (a, b) {
  if (!a) return b; if (!b) return a
  if (a.gone || b.gone) { // a delete is final: the later tombstone kept
    if (a.gone && b.gone) return a.at >= b.at ? a : b
    return a.gone ? a : b
  }
  const pick = (k, at) => (a[at] > b[at] ? a : a[at] < b[at] ? b : JSON.stringify(a[k]) >= JSON.stringify(b[k]) ? a : b)
  const n = pick('name', 'nameAt'), o = pick('order', 'orderAt')
  const rooms = { ...a.rooms }
  for (const [room, m] of Object.entries(b.rooms)) { const x = rooms[room]; if (!x || m.at > x.at || (m.at === x.at && m.in && !x.in)) rooms[room] = m }
  return { name: n.name, nameAt: n.nameAt, order: o.order, orderAt: o.orderAt, rooms }
}
/** Two copies → one: per list, per part, the later edit wins (see the top). */
export function mergeChatLists (a, b) {
  a = cleanChatLists(a); b = cleanChatLists(b)
  if (!a) return b; if (!b) return a
  const lists = {}
  for (const id of new Set([...Object.keys(a.lists), ...Object.keys(b.lists)])) lists[id] = mergeList(a.lists[id], b.lists[id])
  return { v: 1, lists }
}

// ── reading ──
/** The live lists, in their order: [{ id, name, rooms: [room…] }] (only the Spaces in it). */
export function liveLists (doc) {
  const d = cleanChatLists(doc); if (!d) return []
  return Object.entries(d.lists).filter(([, l]) => !l.gone)
    .sort(([ia, a], [ib, b]) => a.order - b.order || (ia < ib ? -1 : 1))
    .map(([id, l]) => ({ id, name: l.name, rooms: Object.entries(l.rooms).filter(([, m]) => m.in).map(([r]) => r) }))
}
export const listOf = (doc, id) => liveLists(doc).find((l) => l.id === id) || null
/** The lists a Space is in. */
export const listsWith = (doc, room) => liveLists(doc).filter((l) => l.rooms.includes(room))

// ── editing (each returns a NEW doc; `now` = the edit's clock, above every clock the list already has) ──
const base = (doc) => cleanChatLists(doc) || { v: 1, lists: {} }
const clockAbove = (l, now) => (l ? Math.max(now, lastEdit(l) + 1) : now)
const fail = (code, msg) => Object.assign(new Error(msg), { code })

/** A new list with these Spaces → { doc, id }. Refuses an empty name, a name another live list has, and past LISTS_MAX. */
export function createList (doc, { name, rooms = [] }, now = Date.now(), id = newListId()) {
  const d = base(doc), nm = cleanName(name)
  if (!nm) throw fail('invalid_name', 'A list needs a name.')
  const live = liveLists(d)
  if (live.length >= LISTS_MAX) throw fail('too_many_lists', `You can have up to ${LISTS_MAX} lists.`)
  if (live.some((l) => l.name.toLowerCase() === nm.toLowerCase())) throw fail('name_taken', 'You already have a list with that name.')
  const order = live.length ? Math.max(...Object.values(d.lists).filter((l) => !l.gone).map((l) => l.order)) + 1 : 0
  const members = {}
  for (const r of [...new Set(rooms)].filter((x) => ROOM.test(x)).slice(0, LIST_ROOMS_MAX)) members[r] = { at: now, in: true }
  return { doc: { v: 1, lists: { ...d.lists, [id]: { name: nm, nameAt: now, order, orderAt: now, rooms: members } } }, id }
}
export function renameList (doc, id, name, now = Date.now()) {
  const d = base(doc), l = d.lists[id], nm = cleanName(name)
  if (!l || l.gone) throw fail('no_list', 'That list is gone.')
  if (!nm) throw fail('invalid_name', 'A list needs a name.')
  if (liveLists(d).some((x) => x.id !== id && x.name.toLowerCase() === nm.toLowerCase())) throw fail('name_taken', 'You already have a list with that name.')
  return { v: 1, lists: { ...d.lists, [id]: { ...l, name: nm, nameAt: clockAbove(l, now) } } }
}
/** Put Spaces in or take them out: `changes` = { [room]: true | false }. */
export function setRooms (doc, id, changes, now = Date.now()) {
  const d = base(doc), l = d.lists[id]
  if (!l || l.gone) throw fail('no_list', 'That list is gone.')
  const at = clockAbove(l, now), rooms = { ...l.rooms }
  for (const [r, on] of Object.entries(changes || {})) if (ROOM.test(r) && typeof on === 'boolean' && (!!(rooms[r] && rooms[r].in) !== on)) rooms[r] = { at, in: on }
  if (Object.values(rooms).filter((m) => m.in).length > LIST_ROOMS_MAX) throw fail('list_full', `A list holds up to ${LIST_ROOMS_MAX} Spaces.`)
  return { v: 1, lists: { ...d.lists, [id]: { ...l, rooms } } }
}
export function deleteList (doc, id, now = Date.now()) {
  const d = base(doc), l = d.lists[id]
  if (!l || l.gone) return d
  return { v: 1, lists: { ...d.lists, [id]: { at: clockAbove(l, now), gone: true } } }
}
/** Move a list to `index` among the live lists (0 = first). */
export function moveList (doc, id, index, now = Date.now()) {
  const d = base(doc), live = liveLists(d), from = live.findIndex((l) => l.id === id)
  if (from < 0) throw fail('no_list', 'That list is gone.')
  const ids = live.map((l) => l.id); ids.splice(from, 1); ids.splice(Math.max(0, Math.min(index, ids.length)), 0, id)
  const lists = { ...d.lists }
  ids.forEach((x, i) => { const l = lists[x]; if (l.order !== i) lists[x] = { ...l, order: i, orderAt: clockAbove(l, now) } })
  return { v: 1, lists }
}
/** Spaces deleted or left: taken out of every list (`gone` = rooms no longer on this account). */
export function dropRooms (doc, gone, now = Date.now()) {
  const d = base(doc), set = new Set(gone || []); let changed = false
  const lists = { ...d.lists }
  for (const [id, l] of Object.entries(lists)) {
    if (l.gone) continue
    const hit = Object.entries(l.rooms).filter(([r, m]) => m.in && set.has(r))
    if (!hit.length) continue
    const at = clockAbove(l, now), rooms = { ...l.rooms }
    for (const [r] of hit) rooms[r] = { at, in: false }
    lists[id] = { ...l, rooms }; changed = true
  }
  return changed ? { v: 1, lists } : d
}
