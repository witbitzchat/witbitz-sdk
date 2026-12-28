// memberLeave.js — A MEMBER LEAVES A VERIFIED SPACE: the list and roles once they are gone (agent/roomRekey.checkLeave accepts exactly
// this), and the only-owner rule. Pure; shared by the app (rekeyMembers.leaveThisSpace) and the SDK (sdkRekey.leaveSpace). Its own
// module, not memberChange.js: tests serve memberChange.js as a stub with a fixed list of exports.
import { memberHash } from './rosterHash.js'

const lc = (s) => String(s || '').trim().toLowerCase()
const norm = (u) => String(u || '').trim().replace(/^@/, '').toLowerCase()
// ── LEAVING (the owner, 2026-12-07: "Is there a way to self exit a group I am a member of" → "Yes. Build it.") ─────────────
/** The list and roles once THIS member has left: their email, its hash, their tags and the hashed entries the gate recorded at
 *  their sign-in (roster_seen `entries`: 'mh:…', 'u:…') off `allow`; their email and tags off the owners and admins; nothing else
 *  touched, each field kept in the shape it had. agent/roomRekey.checkLeave accepts exactly this.
 *  → { allow, owners, admins, ownHashes } | { error: 'admitted_by_domain' | 'not_a_member' } */
export async function leaveAfter (cfg, room, { me, tags = [], entries = [] } = {}) {
  const email = lc(me), allow = (cfg && cfg.allow) || {}
  if (!email) return { error: 'not_a_member' }
  const own = new Set([await memberHash(email, room), ...tags.filter(Boolean)])
  for (const id of entries) { const s = String(id || ''); if (s.startsWith('mh:')) own.add(s.slice(3)); else if (s.startsWith('u:')) { own.add(s.slice(2)); own.add(s.slice(2).toLowerCase()) } }
  const isOwn = (h) => typeof h === 'string' && (own.has(h) || own.has(h.toLowerCase()))
  const domains = (Array.isArray(allow.domains) ? allow.domains : []).map((d) => lc(d).replace(/^@/, ''))
  if (domains.includes(email.split('@')[1])) return { error: 'admitted_by_domain' }
  const next = { ...allow }
  if (Array.isArray(allow.emails)) next.emails = allow.emails.filter((e) => lc(e) !== email)
  if (Array.isArray(allow.mh)) next.mh = allow.mh.filter((h) => !isOwn(h))
  if (Array.isArray(allow.users)) next.users = allow.users.filter((u) => !isOwn(u && u.handle))
  const role = (r) => {
    if (!r || typeof r !== 'object') return r
    if (Array.isArray(r)) return r.filter((e) => lc(e) !== email)
    const out = { ...r }
    if (Array.isArray(r.emails)) out.emails = r.emails.filter((e) => lc(e) !== email)
    if (Array.isArray(r.tags)) out.tags = r.tags.filter((t) => !tags.includes(t))
    return out
  }
  const changed = JSON.stringify(next) !== JSON.stringify(allow) || JSON.stringify(role(cfg.owners)) !== JSON.stringify(cfg.owners) || JSON.stringify(role(cfg.admins)) !== JSON.stringify(cfg.admins)
  if (!changed) return { error: 'not_a_member' }
  return { allow: next, owners: role(cfg.owners), admins: role(cfg.admins), ownHashes: [...own] }
}

/** Is this member the Space's ONLY owner (by email or tag)? Then they cannot leave while anyone else is in it. */
export function soleOwner (cfg, { me, tags = [] } = {}) {
  const ids = (r) => (!r ? [] : Array.isArray(r) ? r.map(lc) : [...(Array.isArray(r.emails) ? r.emails.map(lc) : []), ...(Array.isArray(r.tags) ? r.tags.map((t) => 't:' + t) : [])])
  const o = ids(cfg && cfg.owners), mine = [lc(me), ...tags.map((t) => 't:' + t)]
  return o.length > 0 && o.every((x) => mine.includes(x))
}

/** THE GUEST BOOK: THIS MEMBER'S RECORDS, AND WHETHER ANYONE ELSE IS STILL IN (the 12-07 sync sweep #7, #8). A person in by @username
 *  alone is served WITHOUT an email (agent/spaceService servedSeen, docs/spaces-usernames.md § 13) — the caller's own record too, so an
 *  email match alone missed it: theirs is the one that names their @username or holds one of their room tags ('mh:<tag>'). Anyone else
 *  still in counts, with an email or without (an email-only count let the only owner leave while a member in by @username stayed).
 *  → { mine: [record], othersIn, unplaced } — `unplaced`: none of the caller's records was found, but records with no email were (one
 *  of them may be theirs — their entries unknown, the list after leaving cannot be worked out). */
export function splitBook (people, { me, username = '', tags = [] } = {}) {
  const email = lc(me), u = norm(username)
  const recs = (Array.isArray(people) ? people : []).filter((p) => p && typeof p === 'object')
  const isMine = (p) => p.email ? lc(p.email) === email : (!!u && norm(p.user) === u) || (Array.isArray(p.entries) && p.entries.some((x) => typeof x === 'string' && x.startsWith('mh:') && tags.includes(x.slice(3))))
  const mine = recs.filter(isMine)
  return { mine, othersIn: recs.some((p) => !p.left && !isMine(p)), unplaced: !mine.length && recs.some((p) => !p.email) }
}

/** WHO STAYS — the addresses the new key is sealed to (the 12-07 sync sweep #2). The list's own addresses and roles are not everyone:
 *  a member in by a hidden address, their email's domain or @username is on the list by an ENTRY, and only the guest book names their
 *  email. A rotation takes them from the book (verifiedMove.currentMembers, sdkRekey.currentMembers), so leaving does too — or they got
 *  no new key and lost the Space. `stillOnList`: memberChange's, passed in (tests serve memberChange.js as a stub); judged against the
 *  list AFTER leaving. → [email], never the leaver's */
export async function stayingAfter (cfg, after, room, people, { me, stillOnList } = {}) {
  const roleEmails = (r) => (!r ? [] : Array.isArray(r) ? r : Array.isArray(r.emails) ? r.emails : [])
  const seen = (Array.isArray(people) ? people : []).filter((p) => p && !p.left && p.email)
  const onList = typeof stillOnList === 'function' ? await stillOnList({ ...cfg, allow: after.allow, owners: after.owners, admins: after.admins, keyChain: [{ epoch: 0 }] }, room, seen) : null
  const joined = onList ? seen.map((p) => lc(p.email)).filter((e) => onList(e, '')) : []
  return [...new Set([...(after.allow.emails || []), ...roleEmails(after.owners), ...roleEmails(after.admins), ...joined].map(lc))].filter((e) => e && e !== lc(me))
}

/** WHO BECOMES OWNER WHEN THE ONLY ONE DELETES (the owner, 2026-12-26: "hand ownership to the member who joined longest ago"): among the
 *  guest book's OTHER members still in (not left, not a key that changed hands), the one first seen earliest (roster_seen `at` is
 *  kept from a key's first sighting; a person's earliest key counts). → { address: email | '@username', at } | null (nobody to name). */
export function heirOf (people, { me, username = '', tags = [] } = {}) {
  const { mine } = splitBook(people, { me, username, tags })
  const byPerson = new Map()
  for (const p of (Array.isArray(people) ? people : [])) {
    if (!p || typeof p !== 'object' || p.left || p.swapped || mine.includes(p)) continue
    const address = p.email ? lc(p.email) : p.user ? '@' + norm(p.user) : ''
    if (!address) continue
    const at = Number.isFinite(p.at) ? p.at : Infinity
    const was = byPerson.get(address)
    if (!was || at < was.at) byPerson.set(address, { address, at })
  }
  return [...byPerson.values()].sort((a, b) => a.at - b.at || (a.address < b.address ? -1 : 1))[0] || null
}
