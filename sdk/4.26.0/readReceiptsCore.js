// readReceiptsCore.js — READ RECEIPTS' ARITHMETIC, no DOM and no storage (docs/read-receipts-plan.md): the app (readReceipts.js)
// and the SDK (witbitz-sdk.js space.readBy) both decide "who has read this message" here, from the Space's `reads` record (device
// keys → how far) and its sign-in record (keys → people; senderNames.seenFor / the roster doc's `seen`).
export const READS_DOC = 'reads' // = agent/spaceService.mjs READS_DOC

const lc = (s) => String(s || '').trim().toLowerCase()
const personOf = (p) => {
  if (!p || p.left || p.swapped) return '' // a key that changed hands is never named from this record (senderNames.js)
  const email = lc(p.email), user = lc(p.user).replace(/^@/, '')
  return email || (user ? '@' + user : '')
}
// WHO "I" AM IN THIS SPACE: my email, my @username — and the person the sign-in record names under MY signing key (`me.keyId`). A member
// the room knows by @username alone is served WITHOUT an email (agent/spaceService.mjs servedSeen), so an email alone never matched
// them and they counted themselves as another reader (sync sweep 2026-12-07 #16); the record's own word for my key does.
const mineIn = (seen, me = {}) => {
  const ids = new Set()
  if (me.email) ids.add(lc(me.email))
  if (me.user) ids.add('@' + lc(me.user).replace(/^@/, ''))
  if (me.keyId) { const id = personOf(seen && seen[me.keyId]); if (id) ids.add(id) }
  return ids
}

/** The other people who have opened the Space: the sign-in record's people, minus me (and anyone who left).
 *  `me`: { email, user, keyId } — any of them; keyId = this session's signing key id (what the record is keyed by). */
export function othersIn (seen, me = {}) {
  const out = new Set(), mine = mineIn(seen, me)
  for (const p of Object.values(seen || {})) { const id = personOf(p); if (id && !mine.has(id)) out.add(id) }
  return out
}

/** The record's keys → per person { ts, at }, the newest of their keys; me left out; keys the sign-in record does not name skipped. */
export function peopleReads (keys, seen, me = {}) {
  const out = new Map(), mine = mineIn(seen, me)
  for (const [kid, r] of Object.entries(keys || {})) {
    const id = personOf(seen && seen[kid])
    if (!id || mine.has(id) || !r || !Number.isFinite(r.ts)) continue
    const had = out.get(id)
    if (!had || r.ts > had.ts) out.set(id, { ts: r.ts, at: Number(r.at) || 0 })
  }
  return out
}

/** One message (its ts): who of `others` has read past it → { all, by: [{ id, at }] }; null when there is nobody else. */
export function readState (msgTs, others, reads) {
  if (!others || !others.size || !Number.isFinite(msgTs)) return null
  const by = []
  for (const id of others) { const r = reads.get(id); if (r && r.ts >= msgTs) by.push({ id, at: r.at }) }
  return { all: by.length === others.size, by, of: others.size }
}
