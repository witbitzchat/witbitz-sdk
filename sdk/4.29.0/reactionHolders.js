// WHO HOLDS A REACTION — one rule for the server (agent/spaceService.mjs op 'react'), the app (messageActions.js) and the SDK
// (space.reactionsOf). Pure: no imports, no DOM (the server imports this file as it is).
//
// A message's reactions are stored as
//   reactions  { emoji: [names] }            — what every client has always read; one entry PER REACTOR. In a verified
//                                              room two members may share a display name, so a name can appear twice.
//   reactBy    { emoji: { keyId: name } }    — verified rooms (side sweep: reaction-ownership-by-display-name, 2026-11-28):
//                                              which verified key holds each reaction, under which name. One key holds an
//                                              emoji once; a rename replaces its name.
//   reactKeys  { emoji: { name: keyId } }    — the older verified-room record (2026-10-10), kept for older clients and an
//                                              older server: each name with ONE key that holds it.
// `reactions` is what is present: a key whose name is no longer in the list holds nothing (an older server took the name
// out). A message written before `reactBy` existed is read through `reactKeys`; a key it shows under two names (a member
// who reacted, was renamed, and reacted again) counts once, under the later name.
// keyId = `${x}.${y}` of the member's signing key (agent/spaceService.mjs keyIdOfJwk).

const obj = (o) => (o && typeof o === 'object' && !Array.isArray(o) ? o : {})
const strs = (a) => (Array.isArray(a) ? a.filter((n) => typeof n === 'string') : [])

/** The keys holding `emoji` on `e` as [[keyId, name]] (insertion order), and the names a key no longer holds (legacy). */
function keyedOf(e, emoji) {
  const by = Object.entries(obj(obj(e && e.reactBy)[emoji])).filter(([k, n]) => k && typeof n === 'string')
  if (by.length) return { keyed: by, stale: [] }
  const byKey = new Map(), stale = []
  for (const [name, key] of Object.entries(obj(obj(e && e.reactKeys)[emoji]))) {
    if (typeof key !== 'string' || !key) continue
    if (byKey.has(key)) stale.push(byKey.get(key))
    byKey.set(key, name)
  }
  return { keyed: [...byKey], stale }
}

/** One emoji's reactors on entry `e`, in the stored order: [{ name, key }] — `key` null for a name no verified key holds
 *  (an open room, or a reaction from before keys were recorded). */
export function reactorsOf(e, emoji) {
  const names = strs(obj(e && e.reactions)[emoji])
  const { keyed, stale } = keyedOf(e, emoji)
  const queue = new Map() // name → the keys still to place on it
  for (const [key, name] of keyed) { if (!queue.has(name)) queue.set(name, []); queue.get(name).push(key) }
  const skip = new Map() // name → how many legacy duplicates of a renamed key to leave out
  for (const n of stale) skip.set(n, (skip.get(n) || 0) + 1)
  const out = []
  for (const name of names) {
    const q = queue.get(name)
    if (q && q.length) { out.push({ name, key: q.shift() }); continue }
    if (skip.get(name)) { skip.set(name, skip.get(name) - 1); continue }
    out.push({ name, key: null })
  }
  return out
}

/** Every emoji's reactors: [[emoji, [{ name, key }]]], emoji nobody holds left out. */
export function allReactors(e) {
  const out = []
  for (const emoji of Object.keys(obj(e && e.reactions))) { const rows = reactorsOf(e, emoji); if (rows.length) out.push([emoji, rows]) }
  return out
}

/** The three stored fields for one emoji's rows: { names, by, keys } — `by`/`keys` empty when no row has a key. */
export function storedOf(rows) {
  const names = [], by = {}, keys = {}
  for (const r of rows) {
    names.push(r.name)
    if (r.key) { by[r.key] = r.name; if (keys[r.name] === undefined) keys[r.name] = r.key }
  }
  return { names, by, keys }
}

/** This device's key in the stored keyId form: accepts the app's / SDK's `kty:crv:x:y` (agentIdentity.keyIdOf), a JWK, or
 *  `x.y` as is. '' when none. */
export function reactKeyOf(k) {
  if (!k) return ''
  if (typeof k === 'object') return k.x && k.y ? `${k.x}.${k.y}` : ''
  const s = String(k)
  const p = s.split(':')
  if (p.length === 4 && p[2] && p[3]) return `${p[2]}.${p[3]}`
  return /^[^:]+\.[^:]+$/.test(s) ? s : ''
}

/** Is this row mine? A row a verified key holds is mine only when that key is this device's (`myKey`, when it is known);
 *  a row with no key — every row of an open room — is mine by name, as it always was. */
export function rowIsMine(row, me, myKey) {
  const mk = reactKeyOf(myKey)
  if (row && row.key && mk) return row.key === mk
  return !!(me && row && row.name === me)
}
