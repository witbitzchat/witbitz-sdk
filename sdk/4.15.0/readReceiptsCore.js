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
const isMe = (id, me) => !!id && ((me.email && id === lc(me.email)) || (me.user && id === '@' + lc(me.user).replace(/^@/, '')))

/** The other people who have opened the Space: the sign-in record's people, minus me (and anyone who left). */
export function othersIn (seen, me = {}) {
  const out = new Set()
  for (const p of Object.values(seen || {})) { const id = personOf(p); if (id && !isMe(id, me)) out.add(id) }
  return out
}

/** The record's keys → per person { ts, at }, the newest of their keys; me left out; keys the sign-in record does not name skipped. */
export function peopleReads (keys, seen, me = {}) {
  const out = new Map()
  for (const [kid, r] of Object.entries(keys || {})) {
    const id = personOf(seen && seen[kid])
    if (!id || isMe(id, me) || !r || !Number.isFinite(r.ts)) continue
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
